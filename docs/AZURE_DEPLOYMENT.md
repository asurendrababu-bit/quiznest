# Azure deployment

The application image includes both `src/web` and `src/server`. The migration image includes Flyway and `db/migrations`. CI builds release images. For local development, rebuild from the repository root using existing release metadata:

```powershell
./scripts/build.ps1
```

`Dockerfile.flyway` defaults to `flyway migrate`. It contains no database credentials. Connection settings and secret references are supplied to its Azure Container Apps Job at runtime. CI packages both tested images with one assigned release version. Deployment consumes those artifacts. Production does not run a PostgreSQL container or use the local Compose port 25432.

## One-time Azure preparation

1. On the existing PostgreSQL server, create a dedicated `quiznest` database and separate login roles `quiznest_migrator` and `quiznest_app`. Create schema `quiznest` owned by `quiznest_migrator`, grant both roles CONNECT to the database, and grant `quiznest_app` USAGE on the schema. Use `db/init.sh` as a reference for the grants, not as a production startup script. Do not run the app with the server administrator account. Flyway migrations grant the application table privileges.
2. Create or select an Azure Container Registry and a Container Apps environment. Ensure the app and job can reach PostgreSQL, including private DNS/VNet routing if the server uses private networking. The GitHub runner does not need direct database access.
3. Create one Container App with one container, HTTPS ingress on target port 3000, **Single** revision mode, at least one minimum replica, and HTTP readiness/liveness probes at `/health` on port 3000. Configure its runtime settings below. For the initial resource, use a bootstrap image if necessary; the workflow replaces it with the first published QuizNest image.
4. Create one Container Apps Job with one container and a **Manual** trigger. Use parallelism 1, completion count 1, retry limit 0, and replica timeout 600 seconds. Leave command/arguments overrides empty so the migration image's entrypoint and `migrate` command are used. Configure the Flyway settings below. Give the job access to the same database network. A bootstrap image can be used initially; do not execute it as a migration.
5. Configure managed identities for app/job registry pulls. Grant the appropriate registry pull permissions for your registry's RBAC/ABAC mode, and configure the registry identity on each resource. Image pushes from GitHub require the corresponding push permissions. For a standard RBAC registry these are `AcrPull` and `AcrPush` respectively.
6. Create an Azure deployment identity with GitHub OIDC federation restricted to this repository's `production` environment. Give it narrowly scoped permissions to read the registry, push images, update/read the Container App, and read/update/start/read-executions for the migration job. Avoid subscription-wide Owner access. Use Microsoft’s OIDC setup documentation linked below.

The workflow updates existing resources; it does not provision infrastructure, create the database, rotate passwords, change runtime secrets, or open firewall rules. Configure backups before the first production migration. Existing deployed schemas must match the committed Flyway history; do not enable automatic baseline/repair to bypass mismatches.

## Application runtime configuration

| Setting | Production value |
| --- | --- |
| `DB_HOST`, `DB_PORT`, `DB_NAME` | PostgreSQL hostname, `5432`, `quiznest` |
| `DB_USER` | `quiznest_app` |
| `DB_PASSWORD` | Azure secret reference |
| `DB_SSL_MODE` | `verify-full` |
| `DB_CA_CERT` | Trusted CA PEM, if required for the server certificate chain |
| `APP_ORIGIN` | Exact public HTTPS origin, including custom hostname if used |
| `SESSION_SECRET` | Stable randomly generated Azure secret; retain across releases |
| `SESSION_COOKIE_SECURE` | `true` |
| `TRUST_PROXY` | `1` for the single trusted Azure ingress proxy |
| `PORT` | `3000` |
| `ADMIN_PHONE`, `ADMIN_NAME`, `ADMIN_PASSWORD` | Initial administrator identity and secret password; bootstrap only |

Store passwords and session secrets as Container Apps secrets or Key Vault references. The pipeline deliberately preserves these settings and does not put database passwords into GitHub Actions. The database deadline is still enforced after inactivity/restarts; do not rely on an idle container's background timer as a precise external scheduler.

## Migration job runtime configuration

| Setting | Value |
| --- | --- |
| `FLYWAY_URL` | `jdbc:postgresql://<hostname>:5432/quiznest?sslmode=verify-full` |
| `FLYWAY_USER` | `quiznest_migrator` |
| `FLYWAY_PASSWORD` | Azure secret reference |
| `FLYWAY_PLACEHOLDERS_APPUSER` | `quiznest_app` (must match `DB_USER`) |
| `FLYWAY_DEFAULT_SCHEMA` | `quiznest` (also set in image) |
| `FLYWAY_CLEAN_DISABLED` | `true` (also set in image) |

The migration image copies its system CA bundle to `/root/.postgresql/root.crt`, pgJDBC's default trust file. This allows `sslmode=verify-full` to validate the Azure PostgreSQL certificate without a separate mount. If a custom CA bundle is required, append `&sslrootcert=/certificates/postgresql-root.crt` to the URL and mount that file on the job. Do not bypass TLS certificate or hostname verification. The Node API and Flyway JDBC connection have separate certificate configuration.

## GitHub configuration

Create a GitHub environment named **production**. Optional required reviewers can be enabled if production releases should require approval; otherwise successful main builds deploy automatically once enabled.

Environment secrets:

- `AZURE_CLIENT_ID`: federated deployment identity client ID.
- `AZURE_TENANT_ID`: Azure tenant ID.
- `AZURE_SUBSCRIPTION_ID`: target subscription ID.

Environment variables:

- `AZURE_RESOURCE_GROUP`: resource group containing the app and job.
- `ACR_NAME`: registry resource name, not its `.azurecr.io` URL.
- `CONTAINER_APP_NAME`: existing application name.
- `MIGRATION_JOB_NAME`: existing manual migration job name.

Finally set the **repository variable** `AZURE_DEPLOY_ENABLED=true`. This opt-in variable must be repository-level because it is evaluated before the production environment is entered. Until enabled, the deployment job is skipped. No production secrets belong in the repository or `.env.example`.

## Release flow

`.github/workflows/deploy-azure.yml` runs after successful **QuizNest checks** for a push to `main`. It also supports Run workflow on `main`, provided that exact current commit already has successful push CI checks. Pull-request checks cannot trigger a production release. The deployment workflow must be merged onto the repository's default branch (`main`) before the `workflow_run` trigger works.

1. Require the current main commit, successful CI, and configured resource names.
2. Authenticate using Azure Login with OIDC.
3. Download **quiznest-metadata** and **quiznest-images** from the successful push CI run for that exact commit. Validate the source commit, CI run identity, version and timestamp. Load the image archive, verify embedded UI/API metadata and migration image labels, then publish `quiznest-app:<version>` and `quiznest-migrate:<version>` to ACR. Deployment never rebuilds or increments the version.
4. Update the migration job image, start it, and poll **that execution's** status. Failure or timeout stops the release before app deployment.
5. Update the app image with a unique revision suffix. Preserve runtime environment variables and secrets.
6. Wait for revision health, then check the public `/health`, `/info`, `/ui-info`, and `/` endpoints. Metadata must match the published release.

Production releases are serialized and are not automatically canceled while migrating. **GitHub CI is the sole allocator.** `release.json` freezes workflow run **57** at baseline build **1015**. The build is `1015 + (github.run_number - 57)`, so the next CI run is **1.0.0-1016**. The semantic version comes from `package.json`. Each push/PR CI run reserves one build number; failed runs can leave gaps. Retrying a run uses the same build number and the run's original `created_at` timestamp. Preserve the existing `ci.yml` workflow identity and numbering baseline; recreating the workflow requires a deliberate numbering migration. Invalid or pre-baseline run numbers fail closed.

The sequence survives fresh runners and semantic-version changes without registry counters or local mutable files. UI/API metadata includes the CI run ID, run number and source commit. Azure validates the artifact identities before publishing. A retry verifies and reuses existing tags instead of overwriting them. Registry query failures stop promotion. The legacy registry-based allocator is retired.

Metadata artifacts are retained for 90 days and main-push image archives for 30 days. If artifacts expired, rerun the successful main CI run to recreate them with its same version/time, then retry deployment. Do not rebuild images in the deployment workflow. Local `build.ps1` reads the published stamp or an explicit `-ReleaseFile`, retaining saved metadata/baseline 1015 offline. It never increments. Local rebuilds may contain development edits and are not promoted as official releases. The one-time alignment to 1015 reuses the existing reviewed app image; subsequent production releases must use CI artifacts.

Do not rebuild/reuse a published release tag for different contents. Re-running an older workflow is not a rollback mechanism: the current-main check rejects older commits. CI assigns versions to validation builds as well as main builds, but only a successful current-main push can deploy. Local builds reuse metadata and never modify the sequence.

The smoke checks require the app's HTTPS ingress to be reachable from the GitHub runner. If app ingress or ACR is private, use a suitably networked runner and adjust `runs-on` before enabling deployment.

## Failure and rollback

Check the exact migration execution and application revision printed in the Actions log. On migration timeout, inspect/stop any still-running execution before retrying. Do not start migrations manually alongside an in-progress deployment. Never use `flyway clean` in production.

There is no automatic database rollback. Use additive, backward-compatible migrations so the currently running app remains compatible while migration executes and an older app revision can be restored if necessary. Application rollback does not undo schema changes. If a health/version check fails, the workflow reports failure; it does not claim a successful release or automatically revert the database. Review Azure traffic/revision state before further action.

## References

- [Azure Container Apps GitHub Actions deployment](https://learn.microsoft.com/en-us/azure/container-apps/github-actions)
- [GitHub OIDC authentication to Azure](https://learn.microsoft.com/en-us/azure/developer/github/connect-from-azure-openid-connect)
- [Container Apps Jobs](https://learn.microsoft.com/en-us/azure/container-apps/jobs)
- [Flyway migrations](https://documentation.red-gate.com/flyway/flyway-concepts/migrations)
