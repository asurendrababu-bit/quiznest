# QuizNest

A container-based assessment app for administrators, students, and employees. React/TypeScript, Express/Node.js, PostgreSQL, and Flyway. The initial Docker, AWS, and Playwright Excel banks are included as administrator-only import sources.

## Run locally

Prerequisites: Docker with Compose and PowerShell. No host Node.js, npm, PostgreSQL, Flyway, or browser-test installation is required.

```powershell
./scripts/start.ps1
```

This generates an untracked `.env` with random local credentials, allocates a build number, builds the app and test images, starts PostgreSQL, runs Flyway, and starts the app. Open **http://localhost:8090**. Administrator login uses `ADMIN_PHONE` and `ADMIN_PASSWORD` from `.env`. These credentials are only used to create the first administrator; changing them later does not reset an existing administrator's password.

If port 8090 is occupied, set both `APP_PORT` and `APP_ORIGIN` in `.env` to a free local port and its matching URL, then start again. The current review instance uses **http://localhost:8092** because another application already owns port 8090.

Each new build through `scripts/build.ps1` allocates `1.0.0-1001`, `1.0.0-1002`, and so on, stored in `.local/build-number`. The semantic version comes from `package.json`. UI and API receive the same immutable UTC build timestamp. Restarting an existing image retains its metadata. CI can pass a monotonically increasing number: `./scripts/build.ps1 -BuildNumber 1050`. Preserve the counter or supply a CI build number when moving to a different build machine. Do not run `docker compose build` directly for a new release: it deliberately reuses previously allocated metadata.

Standard operations:

```powershell
docker compose --env-file .env -f compose.quiznest.yaml ps
docker compose --env-file .env -f compose.quiznest.yaml logs -f app
docker compose --env-file .env -f compose.quiznest.yaml down
```

Normal shutdown preserves the `quiznest_pgdata` volume. Do not remove volumes unless intentionally resetting all local accounts and assessments. PostgreSQL uses separate bootstrap, migration, and application roles. Local database clients can connect through `127.0.0.1:25432`; set `POSTGRES_HOST_PORT` to change that port. The application still connects through the private Compose network.

## First assessment

1. Sign in as the administrator. Docker, AWS, and Playwright begin as draft subjects.
2. Open **Subjects & questions** and select a subject.
3. Preview its prepared bank or upload an `.xlsx` file, then confirm the import.
4. Set the duration and question count. Use suggested quotas for the three supplied subjects, or enter your own topic counts. Make the subject available and save.
5. Open **Students** and add a learner with a full international phone number and a temporary password of at least 10 characters.
6. Share those credentials securely. The learner changes their password at first sign-in, selects a subject, and starts the assessment.
7. Review results under **Assessments**. **Allow retake** grants one additional attempt while preserving previous results.

Tests have no pause. The deadline continues through refreshes, sign-out, browser closure, and connection loss. Only answers successfully saved before the server deadline count. The app indicates pending/failed saves, offers retry, and retries every 15 seconds or on reconnection. Correct answers and explanations remain restricted to administrators. Learners see scores and topic summaries after finalization.

Fullscreen is requested when a learner starts. Exiting fullscreen shows a warning, and hidden-tab time is displayed to the learner. Monitoring saves every 15 seconds and on transitions, with queued retries and duplicate-safe server persistence. Administrators can view recorded off-screen time, fullscreen exits, and UTC event logs in assessment details. These signals never automatically fail a test. Missing reports and sampling gaps over 30 seconds are excluded from off-screen time because browser closure or suspension cannot be measured reliably. The browser cannot lock a learner's own laptop.

## Excel import

Workbooks use the following sheets and column names. Headers may appear in the first 30 rows; columns may be reordered. The supplied workbooks require no reformatting.

- **Question Bank:** Question ID, Topic, Question, Option A, Option B, Option C, Option D.
- **Instructor Key:** Question ID, Correct answer, Explanation.

The key is joined by Question ID, scoped to the selected subject. Correct answer is A, B, C, or D. Questions may contain multiline code. Other sheets, including Selected Test, are ignored. Files must be `.xlsx`, at most 5 MB, with 1–5,000 questions. Formula cells are rejected. Required rows cannot be partial or have duplicate IDs/options.

Imports are previewed before commit and committed atomically. Replacing an existing bank requires an explicit checkbox. It resets test quotas and unpublishes the subject so the administrator can review the new configuration. Existing attempts use snapshots and remain unchanged. Preview tokens expire after 20 minutes; concurrent subject changes require a fresh preview.

## Tests (inside containers)

For an isolated QA stack with its own database volume and synthetic records, run `./scripts/test.ps1 -Integration -Browser`. It uses project name `quiznest-qa`, app port 8091, and a dynamically allocated loopback PostgreSQL port, leaving the normal `quiznest` database untouched and avoiding its database-port binding. The commands below target the current local stack instead; never point them at production.

```powershell
# Unit tests: quotas, randomization, grading, timing, phone normalization, Excel parsing.
docker compose --env-file .env -f compose.quiznest.yaml --profile test run --rm test npm test

# Full API integration including a real one-minute expiry.
docker compose --env-file .env -f compose.quiznest.yaml --profile test run --rm test npm run test:integration

# Browser workflow in the isolated QA stack, with the matching internal browser origin.
./scripts/test.ps1 -Browser
```

Run integration/browser tests only against the local QuizNest stack or a dedicated test deployment. They intentionally add synthetic learners, subjects, and assessment records. They never connect to the production database. The Playwright image version must match the pinned `@playwright/test` version. Reports and failure traces are written to ignored directories.

## Configuration and production

See [Azure deployment setup](docs/AZURE_DEPLOYMENT.md) for the Flyway image, GitHub OIDC configuration, production settings, and automatic build → migrate → deploy workflow.

`.env.example` documents local configuration; real secrets stay in `.env` or the production secret store. Application variables include `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_SSL_MODE`, optional `DB_CA_CERT` (PEM), `APP_ORIGIN`, `SESSION_SECRET`, `SESSION_COOKIE_SECURE`, and optional `SESSION_TTL_HOURS`, `TRUST_PROXY`, `DB_POOL_MAX`, and `PORT`.

Production reuses a dedicated `quiznest` database on the existing PostgreSQL server. Do not run the local database service in Azure. A database administrator provisions separate roles and the `quiznest` schema once, using `db/init.sh` as the local example. Flyway owns all application schema migrations. Run the Flyway image against the production database as a gated release job, with `FLYWAY_DEFAULT_SCHEMA=quiznest` and the `appUser` placeholder set to the application role, before deploying the app image to Azure Container Apps.

The app image serves the built UI and REST API on port 3000. Enable HTTPS, `SESSION_COOKIE_SECURE=true`, `DB_SSL_MODE=verify-full`, trusted certificates, and `TRUST_PROXY=1` for a single trusted Azure ingress proxy. Configure `APP_ORIGIN` to the actual browser origin. Keep at least one application replica running so the background expiry sweep can finalize offline assessments promptly; deadlines are still enforced on requests after a restart. Restrict database networking and arrange backups. Production provisioning and deployment are not performed by local startup.

- `GET /health`: database readiness.
- `GET /info` or `/api/info`: API component, version, build number, UTC buildAt.
- `GET /ui-info`: UI component metadata; also available in **App information**.

The API uses hashed, expiring server-side sessions, HTTP-only cookies, CSRF tokens, request-origin checking, role checks, password hashing with Node's scrypt, and sign-in rate limiting. The rate limit is per app replica; configure ingress-level limits before horizontally scaling production. Public self-registration, SMS, proctoring, and AI recommendations are outside this MVP.

See [the PRD](docs/PRD.md) for requirements and recorded initial policy defaults.
