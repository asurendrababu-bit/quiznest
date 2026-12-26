# QuizNest Product Requirements Document

Version: 0.6  
Date: December 9, 2026  
Status: MVP implemented and verified locally on December 9, 2026. Initial policy defaults are recorded below for the pilot. Production deployment is pending.

## 1. Purpose

QuizNest helps a conducting team assess students and employees using timed, automatically graded multiple-choice tests. Administrators manage subjects, questions, accounts, and test settings. Learners sign in, choose an available subject, and take an assessment.

The first release should support the existing Docker, AWS, and Playwright question banks and allow administrators to add other subjects without code changes. Prioritize a small, dependable MVP that the team can use quickly.

## 2. Scope and decision status

Requirements explicitly requested by the product owner are marked **Required**. Additional safeguards and defaults discussed during requirements review are marked **Proposed** until agreed. An example does not establish a mandatory duration, score, question count, or retake policy.

### Required in Phase 1

- Administrator sign-in and subject setup.
- Subject-specific Excel (.xlsx) question import, including the prepared question banks.
- A topic associated with every question.
- Administrator configuration of maximum test duration, question count, and question quota per topic.
- Random question selection based on those topic quotas.
- Automatic assessment of single-answer MCQs.
- Individual learner accounts using phone number and an administrator-assigned password.
- Learner sign-in, subject selection, and test start.
- A test lock after its time limit, with start and submission/end timestamps recorded.
- Administrator access to each learner's assessments.
- A clean interface, with SocialFlow as the visual reference.

### Explicitly excluded from Phase 1

- Pausing a test. The product owner explicitly removed this feature on December 9, 2026. There must be no pause control, paused state, or stopped-clock allowance in Phase 1.
- Personalized recommendations describing weak areas and what to study next. This is a candidate for the next iteration, not a first-release commitment.

### Proposed essentials awaiting confirmation

- Automatic answer saving, refresh/reconnection recovery, and a fixed question set for each attempt.
- Server-enforced deadlines and automatic submission of saved answers at expiry.
- Import preview and validation before questions are committed.
- Administrator password reset and a required password change after a temporary password is issued.
- One attempt per subject by default, with administrator-authorized retakes.
- Immediate learner access to score and a topic breakdown, with correct answers and explanations hidden.
- Uniform marks per question, no negative marking, and zero marks for unanswered questions.

## 3. Users and access

| Role | Phase 1 capabilities |
| --- | --- |
| Administrator | Sign in; create subjects; import questions; configure tests; create learner accounts; view individual assessments. |
| Learner | Sign in with phone number and assigned password; choose an available subject; start and complete a test. |

Student and employee are both learner accounts. Separate instructor permissions, organizations, and department hierarchies are outside the initial scope unless requested.

Learners must not access another learner's attempts or administrator functions. Correct answers must remain server-side during an attempt and must not be included in question payloads sent to the learner.

## 4. Functional requirements

### FR-01: Authentication and accounts

**Required:** Administrators can sign in. Learners sign in using their phone number and an administrator-assigned password. Administrators can create the learner accounts needed to conduct tests.

**Proposed:** Store a learner's display name, normalized phone number, role, and active status. Require unique phone numbers. Use a country code or an agreed default country to avoid ambiguous phone numbers. Store password hashes, not plaintext passwords. Allow administrators to reset passwords; never display an existing password. Disabling an account prevents further sign-in while retaining its assessment history.

**Open:** Administrator login identifier, initial administrator provisioning, learner password-change policy, and supported phone-number country conventions.

**Decided after the MVP (product owner):** a country code is optional; phone numbers are matched on digits only and must be unique by digits. Passwords need 4–128 characters. Administrators can assign specific tests to specific learners through Q banks: hand-picked questions from any subjects, a time limit, an optional random per-attempt count, and an assignment list. See the README. Later decision: Q banks are the only tests. Subjects only hold questions; duration, question count, topic quotas, availability, and the audience (all learners or an assignment list) belong to the Q bank. Existing subject settings and attempts were migrated to equivalent Q banks. Sections below that describe subject-level configuration are superseded by this note.

### FR-02: Subjects and topics

**Required:** Administrators can create subjects and organize questions by topic. Every question belongs to one subject and one topic. Learners can choose an available subject to start a test.

Initial subjects are Docker, AWS, and Playwright, each with 50 existing questions. Adding a subject or topic must not require an application deployment.

**Proposed:** Allow administrators to mark a subject available or unavailable for new attempts. Historical attempts remain readable when a subject or question changes.

### FR-03: Question import

**Required:** An administrator selects or creates a subject, then uploads an Excel (.xlsx) workbook to import questions into that subject. Support the question banks prepared earlier without requiring the administrator to convert them to JSON or CSV. A question includes its text, topic, four answer options, one correct option, and an explanation for the instructor key.

The current workbooks contain a `Question Bank` sheet and a separate `Instructor Key` sheet. The importer must join those sheets by the original question ID, scoped to the selected subject. IDs may repeat across different subjects. A preselected test sheet is not an import source: the conducting team controls test composition. Ignore `Selected Test`, `Instructions`, and any test-position columns when importing questions.

The initial Excel import contract is:

| Worksheet | Required columns |
| --- | --- |
| Question Bank | Question ID, Topic, Question, Option A, Option B, Option C, Option D. |
| Instructor Key | Question ID, Correct answer, Explanation. |

Map columns by their header names rather than fixed positions. The prepared workbooks place headers in row 7 and questions from row 8, preceded by titles and notes; accept these layouts directly. Preserve line breaks in question text, code snippets, and answer options. Correct answers must resolve to one of A, B, C, or D. Do not execute spreadsheet formulas, macros, or embedded content; required question and answer cells are imported as literal data. Legacy .xls files, macro-enabled .xlsm files, and arbitrary workbook layouts are outside the initial import contract.

Topic names in the workbook become topics under the selected subject. Match an existing topic in that subject or create a missing topic as part of the confirmed import. The import must not create or modify another subject. Show the selected subject prominently so an administrator can verify the destination before confirming.

**Proposed:** Provide an import preview containing valid rows, errors with source row/question IDs, and the number of questions to add. Reject missing topics, blank questions/options, invalid answer keys, duplicate source IDs, unmatched question/key rows, and inconsistent records. Do not silently drop invalid questions. Use an agreed all-or-nothing import behavior for the MVP. Reimport behavior must be explicit rather than silently creating duplicates.

Show an import summary with the subject, questions added, and topics matched or created. Parsing and validation occur on the backend; answer keys are never included in public learner assets. Limit uploaded file size and accepted file types. Raw workbook retention is not required for the MVP.

Arbitrary spreadsheet formats and additional CSV/JSON import formats are not confirmed Phase 1 requirements. The initial workbook format above should remain the import contract unless the team requests otherwise.

Added after the initial MVP at the product owner's request: administrators can add, edit, and delete individual questions, and download a subject's bank as an `.xlsx` in the import format. Manual changes follow the same validation as imports, never alter existing attempt snapshots, and are refused if they would leave a topic below its configured quota. See the README for details.

### FR-04: Test configuration

**Required:** Administrators configure a maximum duration, total number of questions, and question count per topic for a subject. Configuration can be stored as JSON, with a usable administrator interface.

Example based on the existing Docker breakdown:

```json
{
  "subjectId": "docker",
  "durationMinutes": 45,
  "questionCount": 25,
  "topicCounts": {
    "Fundamentals": 3,
    "Container commands": 3,
    "Image building": 5,
    "Multi-stage builds": 3,
    "Volumes": 2,
    "Networking": 2,
    "Docker Compose": 5,
    "Troubleshooting and security": 2
  }
}
```

Topic labels in this example match the prepared bank. The implementation may use stable topic IDs internally, with display names in the interface.

Configuration validation must ensure:

- Duration and total question count are positive values.
- Topic quotas are whole numbers greater than or equal to zero.
- Quotas refer to topics belonging to the selected subject.
- The sum of topic quotas equals the configured total question count.
- Every topic has enough eligible questions to satisfy its quota.

The administrator should see available question counts while setting quotas. Do not silently reduce quotas or substitute questions from another topic when a configuration cannot be satisfied.

### FR-05: Random question selection

**Required:** At test start, select the configured number of questions randomly from each topic, without selecting the same question twice within an attempt. Random selection does not guarantee different learners receive different questions.

**Proposed:** Shuffle the combined selected questions, persist the selected IDs and order, and retain them for the entire attempt. Reopening a test must never redraw questions. Preserve the tested question content, answer options, answer key, configuration, and scoring rules so later edits do not change an existing attempt or its grade.

Answer-option shuffling is not required for Phase 1. If added later, it must preserve the correct-answer mapping.

### FR-06: Starting and taking a test

**Required:** An authenticated learner selects a subject and starts its test. Each question allows one selected answer.

**Proposed UX:** Before start, show subject, duration, question count, and rules. During the test, show a persistent countdown, current question number, answered/unanswered counts, question navigation, and clear answer selections. Support marking questions for review and changing an answer before submission or expiry. Show a final confirmation with the number of unanswered questions before voluntary submission.

**Proposed resilience:** Save an answer when the learner selects or changes it. Show saving/saved/error feedback. Do not imply an unsaved answer has reached the server. Refreshing or reconnecting restores the same attempt and its saved answers while time remains. This recovery is not a pause feature.

**Open:** Whether all active subjects are available to all learners or access is restricted through assignment.

### FR-07: Timing and expiry

**Required:** Record test start and submission/end timestamps. Lock the test after its configured maximum duration. Phase 1 has no pause support.

**Proposed enforcement:** The server records the start time and derives a fixed expiry time. The deadline continues while the browser is closed, the learner is disconnected, or the page is refreshed. The client countdown displays server-derived remaining time. Changing the device clock must not extend the test.

At expiry, saved answers become final and late answer writes are rejected. Automatically finalize the attempt even if the browser is not open. Store the submission reason as learner-submitted or time-expired. For an expired attempt, distinguish the effective end time (the deadline) from the later processing time if finalization is processed afterward. Record timestamps consistently in UTC and display them in the user's relevant local time zone.

### FR-08: Assessment and results

**Required:** Grade selected answers automatically against the answer key and make each learner's assessment available to the administrator.

**Proposed scoring:** Each correct answer earns the same configured or agreed mark value. Incorrect and unanswered questions earn zero; no negative marking. Display correct, incorrect, and unanswered counts, score, maximum score, and percentage. Scoring must occur server-side and only once per finalized attempt. Repeated submission requests must not create duplicate attempts or conflicting grades.

**Open:** Mark value, pass/fail threshold if any, and what results learners may see immediately. Correct answers and explanations should remain hidden from learners until an explicit release policy is agreed.

### FR-09: Administrator assessment review

**Required:** An administrator can find a learner and view that learner's assessments.

**Proposed review fields:** Learner name and phone number; subject; attempt status; start, expiry, and submission/end times; submission reason; score; and per-question selected versus correct answers. Show the instructor explanations when reviewing answers. A topic-level correct/total breakdown would support the next iteration's weak-area analysis.

Filtering by subject/learner/status is useful for a small assessment list. CSV/Excel export, advanced charts, cohort comparisons, and ranking are optional follow-ups rather than confirmed MVP requirements.

## 5. Attempt lifecycle

Proposed persistent lifecycle:

1. **In progress:** The server has created the attempt, selected its questions, and started the deadline.
2. **Submitted:** The learner submitted before expiry; answers are locked and graded.
3. **Expired:** The time limit ended; saved answers are locked and graded.

There is no paused state. Resume/recovery refers only to reopening an existing in-progress attempt before its original deadline. Prevent simultaneous start requests from creating multiple unintended attempts.

**Open:** Retakes and whether an administrator can void an invalid attempt. These policies must be agreed before enforcing an attempt limit.

## 6. UX and visual reference

Use a clean, responsive design with readable typography, clear hierarchy, restrained color, and accessible forms and controls. The test view should emphasize the current question, answer selection, progress, and remaining time. Confirmation and validation messages should explain what the user can do next.

Reference: SocialFlow at `http://127.0.0.1:8080/`, with source at `C:\Users\sappalaneni\src\other\socialflow`. Review the running interface during design to align typography, color, spacing, navigation, and control styling. This is a visual reference, not a requirement to copy SocialFlow's features or architecture. Do not place its review credentials in this repository.

## 7. Core data concepts

These are conceptual records, not an approved database schema:

| Concept | Minimum information |
| --- | --- |
| Account | ID, display name, login phone/identifier, password hash, role, active status. |
| Subject | ID, name, availability. |
| Topic | ID, subject ID, name. |
| Question | ID, subject/topic IDs, text, four options, correct option, instructor explanation, source question ID. |
| Test configuration | Subject, duration, question count, topic quotas, revision. |
| Attempt | Learner, subject, configuration snapshot, status, question snapshots/order, timestamps, score, submission reason. |
| Attempt answer | Attempt, question, selected option or unanswered state, save timestamp. |

## 8. Reliability and access requirements

- Authenticate access and authorize administrator/learner operations on the server.
- Keep answer keys and explanations out of in-progress learner responses and public frontend assets.
- Protect passwords and sessions, validate incoming data, and limit repeated login attempts.
- Persist accounts, question banks, attempts, and saved answers across application restarts.
- Preserve historical results when question banks or test settings change.
- Reject answer changes after finalization or expiry, including delayed network requests.
- Report import, save, and submission failures clearly; prevent duplicate actions from corrupting records.
- Support keyboard navigation and appropriately labeled form controls.
- Agree an initial learner count and expected simultaneous test starts before setting performance targets.

## 9. Phase 2 candidates

- Personalized weak-area recommendations based on topic-level results, with sample counts shown so a few questions do not imply a definitive skill judgment.
- Learning resources and suggested next steps for topics needing practice.
- Assessment history and progress across repeated attempts.
- Result export and cohort summaries if requested.

Do not add AI integration merely to generate recommendations. A simple rule-based topic summary may be sufficient; decide after observing real assessments.

## 10. Out of scope unless requested

- Pause and stopped-clock behavior.
- Camera monitoring, browser lockdown, or claims of preventing cheating. (Browser-based proctoring was requested after the MVP; see section 19.)
- SMS OTP, phone verification, public self-registration, and self-service SMS/email password recovery.
- Coding exercises, free-text grading, multiple-correct-answer questions, or adaptive testing.
- Payments, public course catalogs, certificates, leaderboards, and a full learning-management system.
- Multiple organizations, complex instructor roles, and elaborate approval workflows.
- Microservice decomposition, message queues, or AI services as product requirements.

## 11. Proposed MVP acceptance scenarios

1. An administrator signs in, creates or selects a subject, and imports its existing .xlsx workbook with all topics and answer keys correctly associated. The Docker, AWS, and Playwright workbooks each import their 50 questions without manual reformatting. Other subjects may reuse the same workbook structure. Imports ignore preselected tests, handle IDs independently per subject, and preserve multiline code snippets.
2. An invalid import reports the affected rows and does not leave an unexplained partial bank.
3. The administrator configures duration, total count, and topic quotas; invalid totals and insufficient questions are rejected before a learner starts.
4. A learner signs in with the assigned phone number and password and sees available subjects.
5. Starting a test creates one attempt with the exact topic quotas and no duplicate questions; correct answers are absent from the learner payload.
6. Selected answers are saved and recovered after refresh without changing the question set or extending the deadline.
7. There is no pause action. The deadline continues across navigation, browser closure, and connectivity interruptions.
8. At expiry the server rejects changes, locks saved answers, and records a time-expired result even when the browser is closed.
9. Voluntary submission locks and grades once, including when the submission request is repeated.
10. The administrator can review the individual assessment and its timing. One learner cannot access another learner's attempt.
11. Editing a question or duration after an attempt starts does not change that attempt's questions, deadline, or eventual grade.

Scenarios involving proposed essentials become release acceptance criteria when the corresponding behaviors are confirmed.

## 12. Decisions to finalize before implementation

| Decision | Current position |
| --- | --- |
| Pause | Confirmed: excluded from Phase 1. |
| Technology stack | Confirmed: React UI, Node.js backend, PostgreSQL database, Flyway migrations, and container-based execution. Supporting libraries proposed in Section 15. |
| Hosting | Likely application target: Azure Container Apps. Production uses a dedicated QuizNest database on the owner's existing PostgreSQL server; connectivity, roles, Azure resources, and release pipeline still to finalize. |
| Learner results | Proposed: immediate score and topic breakdown; hide correct answers/explanations. |
| Retakes | Proposed: one initial attempt per subject; administrator can authorize another. |
| Scoring and pass threshold | Equal marks and no negative marking proposed; pass threshold not requested. |
| Expiry finalization | Server deadline and automatic finalization proposed; test lock and timestamps required. |
| Account setup | Administrator-assigned learner password confirmed; reset/change policy and administrator identifier open. |
| Subject access | All available subjects versus learner assignment is open. |
| Import behavior | Confirmed: subject-specific .xlsx uploads supporting the prepared two-sheet format. Reimport/update behavior and validation/confirmation workflow still to agree. |
| Usage scale | Expected learner population and simultaneous test takers to confirm. |

## 13. Delivery sequence

1. Review this PRD and resolve the remaining product policies.
2. Confirm supporting libraries, remaining policies, and the Azure/container deployment approach against Section 15.
3. Implement only after the product owner gives the go-ahead.
4. Validate account access, import mapping, topic selection, saved answers, deadline enforcement, and grading.
5. Conduct a small team pilot before using the app for a live student or employee assessment.

## 14. Existing content

The initial bank contains 150 questions: Docker 50, AWS 50, and Playwright 50. Each workbook includes a question bank and a separate instructor key. The original workbooks are included in `data/banks` and can be previewed and imported by an administrator through the application. They are server-side resources and are not part of public frontend assets. Initial subjects are drafts until their banks are imported and test settings are saved.

The existing 25-question breakdowns are initial examples, not fixed product limits. Administrators should be able to select a different total and topic distribution subject to available questions.

| Subject | Topic | Bank questions | Example test quota |
| --- | --- | ---: | ---: |
| Docker | Fundamentals | 6 | 3 |
| Docker | Container commands | 7 | 3 |
| Docker | Image building | 9 | 5 |
| Docker | Multi-stage builds | 5 | 3 |
| Docker | Volumes | 5 | 2 |
| Docker | Networking | 5 | 2 |
| Docker | Docker Compose | 9 | 5 |
| Docker | Troubleshooting and security | 4 | 2 |
| AWS | EC2 | 6 | 3 |
| AWS | S3 | 6 | 3 |
| AWS | SQS | 6 | 3 |
| AWS | Lambda | 6 | 3 |
| AWS | VPC | 6 | 3 |
| AWS | ECS, Fargate and ECR | 6 | 3 |
| AWS | Container jobs | 4 | 2 |
| AWS | IAM | 6 | 3 |
| AWS | Related basics | 4 | 2 |
| Playwright | Fundamentals and setup | 6 | 3 |
| Playwright | Locators | 8 | 4 |
| Playwright | Page actions | 6 | 3 |
| Playwright | Assertions and waiting | 8 | 4 |
| Playwright | Fixtures and isolation | 6 | 3 |
| Playwright | API and network basics | 4 | 2 |
| Playwright | Configuration and execution | 6 | 3 |
| Playwright | Debugging and reliability | 6 | 3 |

Each subject totals 50 bank questions and an example quota of 25 test questions.

## 15. Technology and deployment

### Confirmed technology choices

The product owner selected the following stack on December 9, 2026:

| Area | Choice |
| --- | --- |
| UI | React. |
| API/backend | Node.js. |
| Database | PostgreSQL. |
| Database migrations | Flyway with versioned SQL migrations, applied automatically as part of startup/release orchestration. |
| Runtime and development | Containers. Application tooling runs inside containers. |
| Local orchestration | Docker Compose, with a QuizNest-specific Compose filename and explicit environment configuration. |
| Likely production target | Azure Container Apps; final Azure resource and hosting decisions remain open. |

Do not require host installations of Node.js, npm, PostgreSQL, or Flyway. Developers need a working container runtime with Compose support; dependency installation, build, migrations, tests, and application commands run in containers. Editor and Git usage are separate from application runtime dependencies.

### Proposed supporting libraries and architecture

These refine the agreed stack and supersede the earlier NestJS/Prisma suggestion; they remain proposals until the product owner confirms them:

| Area | Proposal |
| --- | --- |
| Language and UI build | TypeScript for frontend/backend, with Vite for React development and production builds. |
| API framework | Express with REST endpoints. |
| Database access | The Node.js `pg` driver, using parameterized SQL and explicit transactions. |
| Authentication | Server-side sessions persisted in PostgreSQL and secure HTTP-only cookies. |
| Password storage | A suitable password-hashing library; never reversible or plaintext storage. |
| Excel parsing | A maintained backend .xlsx parser; select the library during implementation. |
| Tests | Automated checks for authentication, import mapping, selection, grading, and timing, plus Playwright for critical browser flows. |

Flyway is the sole owner of schema migrations. Do not introduce Prisma migrations or another competing schema-management system. Question-bank imports and operational data changes are application functions, not Flyway schema migrations.

Use one application backend and one database for the MVP. Redis, queues, GraphQL, microservices, and AI services are not required.

### Compose stack and local database

**Required:** Define the stack in `compose.quiznest.yaml`, with the Compose project name `quiznest`. Keep this filename explicit in documented commands because it is not a default Compose filename. Provide `.env.example` containing every supported configuration variable, its purpose, and safe development defaults where appropriate. Store actual local settings in an untracked `.env` file. Never commit real passwords or session secrets.

Proposed command contract, to be available once implementation is authorized:

```sh
docker compose --env-file .env -f compose.quiznest.yaml up --build -d
docker compose --env-file .env -f compose.quiznest.yaml logs -f
docker compose --env-file .env -f compose.quiznest.yaml down
```

**Recommended, pending confirmation:** The local stack owns a dedicated PostgreSQL service, a database named `quiznest`, its credentials, and a named volume such as `quiznest_pgdata`. Do not depend on or modify the SocialFlow database or another project's database. PostgreSQL is reached by its service name, such as `db`, from the API and Flyway containers, not by `localhost`.

Use Docker-managed persistent storage rather than a container's writable layer. Ordinary `down` must preserve database data. Removing volumes is an explicit destructive reset and must not be part of normal start/stop instructions. Do not publish the database port to the host by default; add an optional loopback-only mapping if administrative tooling needs it.

The API uses a dedicated application database role with the privileges it needs. Flyway uses migration credentials permitted to change the application schema. Keep application, migration, and PostgreSQL bootstrap credentials distinct; the API must not run with the PostgreSQL superuser credentials.

### Environment configuration contract

The following variable names define the proposed initial contract. Final implementation must keep the example environment file and actual configuration in sync, validate required values, and document any additions.

| Variable | Purpose / development default |
| --- | --- |
| `COMPOSE_PROJECT_NAME` | `quiznest`; also set the Compose file's project name to `quiznest`. |
| `APP_PORT` | Host port for the application or UI development entry point; propose `8090` to avoid the SocialFlow reference on port 8080. |
| `APP_ORIGIN` | Browser origin used for routing and request-origin validation; propose `http://localhost:8090`. |
| `NODE_ENV` | Application runtime mode; `development` locally. |
| `POSTGRES_DB` | Local container's database name; `quiznest`. Not used to provision the existing production server. |
| `POSTGRES_USER` | Local database bootstrap/admin role; propose `quiznest_owner`. Local container initialization only. |
| `POSTGRES_PASSWORD` | Required local bootstrap password; no committed real value. Not passed to the production application. |
| `DB_HOST` | Database hostname from application containers; `db` locally, existing PostgreSQL server hostname in production. |
| `DB_PORT` | Database port within the container network; `5432`. |
| `DB_NAME` | Application database; `quiznest`. Derive from `POSTGRES_DB` locally; configure explicitly for the existing production server. |
| `DB_USER` | Application role; propose `quiznest_app`. |
| `DB_PASSWORD` | Required application-role password; separate from bootstrap credentials. |
| `DB_SSL_MODE` | `disable` for the private local Compose connection; configure certificate-validated TLS for the selected production database. |
| `FLYWAY_URL` | JDBC connection URL derived from the database host, port, and name. |
| `FLYWAY_USER` | Schema-migration role; propose `quiznest_migrator`. |
| `FLYWAY_PASSWORD` | Required migration-role password. |
| `SESSION_SECRET` | Required randomly generated application session secret; no committed real value. |
| `SESSION_COOKIE_SECURE` | `false` for local HTTP only; `true` for HTTPS production. |

Compose may derive container-specific variables such as `DB_NAME` and `FLYWAY_URL` from the shared database inputs instead of asking the operator to enter the same information twice. Do not expose database credentials or session secrets in React build variables or frontend assets. Set production values through the hosting platform's environment and secret configuration.

### Local container workflow

The initial Docker Compose stack uses:

1. An `app` service serving the built React UI and Node.js API together on one origin.
2. A `db` PostgreSQL service with persistent named storage and separate bootstrap, migration, and application roles.
3. A one-shot `migrate` Flyway service that waits for a healthy database and completes before the app starts.
4. Opt-in `tools`, `test`, and `e2e` profiles for build commands, unit/API tests, and containerized browser tests.

A separate `quiznest-qa` Compose project provides its own database volume for synthetic test accounts and assessments. It does not share the normal review database. A split UI/API hot-reload setup can be added later; the MVP uses the same combined app image locally and for production packaging.

Run install, build, and test commands through containers. Database migration failure must stop the dependent startup/release rather than allowing the new application to run against an incompatible schema. Re-running migrations must apply only pending versions.

### Production container deployment

Proposed first deployment:

- Build the React UI into static assets and serve them together with the API from one application container. A shared origin simplifies API routing and cookie-based sessions.
- Deploy that application container to Azure Container Apps if the proposed target is confirmed.
- Run Flyway as a separate, gated deployment step or container job before releasing a new app revision; do not independently migrate on startup in every scaled application replica.
- **Confirmed production database approach:** Create a dedicated database, proposed name `quiznest`, on the owner's existing PostgreSQL server. Reuse that server instead of provisioning or paying for a separate database server/resource. The application deployment must not start a production PostgreSQL container or modify another application's database.
- Provision the database and dedicated application/migration roles once using an authorized database administrator. Flyway then owns versioned schema migrations inside the QuizNest database; routine application startup must not require server-wide database-creation privileges.
- Configure the API and Flyway to target the same production host, database, and intended schema with separate credentials. Confirm PostgreSQL compatibility, available capacity, TLS, network access from the application and migration runner, and backup/restore coverage before the first production deployment. Do not assume the existing server is Azure-hosted or reachable from Azure Container Apps until verified.
- Configure environment-specific settings and secrets outside source code. Include health checks and application logs. Persist accounts, sessions, and assessments in PostgreSQL rather than local container files or process memory.
- Keep at least one application replica running for prompt background expiry finalization. On restart or any assessment access, enforce the original stored deadline before accepting answer changes.

Local implementation and local database migrations are authorized. Production database access, Azure provisioning, and production deployment remain separate deployment work.

### Environment database ownership summary

| Environment | PostgreSQL ownership |
| --- | --- |
| Local development | Proposed: a dedicated PostgreSQL service and persistent named volume owned by the QuizNest Compose stack. |
| Production | Confirmed: a dedicated QuizNest database on the owner's existing PostgreSQL server; no new database server/resource. |

Compose is the local orchestration contract. A future Azure Container Apps deployment will use the built container images, production environment settings, and a separately orchestrated Flyway step; choosing Compose does not imply running the entire Compose stack, including its local database, in production.

## 16. Testing approach

Write unit tests during implementation, rather than postponing them until the first build. Focus on business rules: quota validation and random selection without duplicates; correct/incorrect/unanswered grading; immutable deadlines and locking at expiry; and Excel header, ID, topic, answer-key, and invalid-row handling.

Use the first-build testing slot for integration and browser tests covering administrator login, subject creation, Excel import, test configuration, learner creation and login, answering and refresh recovery, submission/expiry, authorization, and administrator review. Use an isolated test database and synthetic accounts; do not modify production or other application databases. Run dependencies, builds, migrations, unit tests, integration tests, and Playwright through containers. Record the checks performed and any verification gaps in the handoff.

### Initial implementation defaults

Use phone-number sign-in for administrators and learners, administrator bootstrap from environment settings, required password change for newly issued learner passwords, all available subjects visible to active learners, one initial attempt per subject with administrator-authorized additional attempts, equal question weighting displayed as a percentage, no negative marking, and immediate learner score/topic summaries without answer keys. Imports are previewed and committed atomically; an explicit replace-bank option replaces the current question bank while preserving attempt snapshots. These defaults keep the MVP usable and are documented for review rather than blocking development.

## 17. Component information and build versions

Both UI and API must expose build information. The UI displays its full version in its application chrome and provides an information page. The API provides `GET /info` (also accessible through the same-origin API prefix when applicable). Include the component name, version, and immutable UTC `buildAt` timestamp.

Version format is `<major>.<minor>.<patch>-<buildnumber>`. The shared current baseline is `1.0.0-1015`. Only the GitHub **QuizNest checks** CI workflow assigns new numbers: workflow run 57 is the frozen baseline, run 58 assigns 1016, run 59 assigns 1017, and subsequent workflow runs continue the sequence. Push/PR runs each reserve a number and failures may leave gaps. A retry reuses its original number and UTC workflow creation timestamp. UI and API share that release number/time with distinct component names. Container restarts, local builds and Azure deployment never increment. Never infer release timestamps from request time or process startup.

CI retains release metadata and the tested main-push application/migration images as artifacts. Azure must validate their source commit, CI identity, assigned version and embedded metadata, then promote those same images without rebuilding. Publication retries verify existing tags rather than overwriting them. Registry reads are no longer counters. Local builds reuse published release metadata, preserving buildAt, or use saved/committed baseline metadata offline; an explicit CI metadata file is supported. Local development rebuilds may contain edits and must not be promoted as official CI images. The old local counter and build-number overrides are retired. Local and Azure remain on 1015 for the initial alignment; later running versions change only when deploying a CI-assigned release.

## 18. Fullscreen monitoring and frequent persistence

On learners' own laptops, request browser fullscreen when they explicitly start an assessment. If fullscreen is declined, unavailable, or exited, show a warning and an Enter fullscreen action. The timer keeps running. Monitoring must never automatically fail, disqualify, or submit an assessment; only the existing deadline causes automatic submission.

Record fullscreen entry/exit, unsupported or initially absent fullscreen, tab visibility changes, monitoring start, page departure, and 15-second checkpoints. Define **off-screen time** as browser-observed time while the assessment tab is hidden, not time outside fullscreen. Display the accumulating duration to the learner during the test and the stored duration after submission. Preserve the metric with the assessment, independently of grading. Administrators can review the stored duration, fullscreen exit count, last report time, and timestamped event log during and after a test. Log both browser observation time (UTC) and server receipt time (UTC).

These are browser-reported review signals, not proof of cheating. A browser cannot lock a personally owned laptop or detect a second device. Browser closure, suspension, connectivity loss, and absent reports must not be silently classified as off-screen time. Show the last received report and explain that records may be incomplete. Sampling gaps longer than 30 seconds are excluded from the duration rather than treated as continuously observed time. No focus/blur-based duration is used because system dialogs and browser controls can trigger it.

Answers and review flags already save immediately after each change; retain that behavior and refresh recovery. Save monitoring events immediately on transitions and at least every 15 seconds while the page can execute. Use keepalive requests on departure, a browser-local retry queue, stable event IDs, server-side deduplication, and retries on connectivity recovery. Flush monitoring before explicit submission; retain failed uploads for retries, accepting delayed reports only for events observed within the assessment. Timing cannot be guaranteed after browser termination or operating system suspension. No absolute guarantee of zero data loss is made. Server bounds recorded off-screen time to the elapsed assessment duration; client telemetry must not change answers, grading, or the immutable deadline.

Validate with focused unit tests, API authorization/deduplication/persistence tests, and browser checks for fullscreen warnings, event logs, visible duration, answer refresh recovery, and normal completion despite monitoring events.

**Decided after the MVP (product owner, December 10, 2026):** the advisory rule above now applies only to Q banks that are not proctored. Q banks are proctored by default (section 19).

## 19. Proctoring (added after the MVP)

At the product owner's request, a proctored Q bank enforces its rules instead of only logging them.

- **Rules:** stay in fullscreen and in the assessment tab; no other window or app for more than 3 seconds; no split screen; no second screen (detected where the browser supports it); one tab on one device; do not close the attempt for more than a minute.
- **Consequence:** each rule break, with breaks within 5 seconds counted as one incident, uses one of the Q bank's warnings (0–5, default 0). The next incident locks the learner's account. The lock keeps its reason.
- **Lock:** a locked learner signs in to a screen that shows why, and cannot start, open, answer, or submit any assessment. The open attempt stays open and its timer keeps running; there is still no pause. Administrators unlock from **Students** or **Live proctoring**. The learner then continues if time is left, or receives a retake. Administrators can also lock a learner by hand, with a reason.
- **Deterrents:** questions are hidden whenever QuizNest is not in fullscreen or shares the screen. Copying, pasting, right-click, printing and developer shortcuts are blocked and logged. A watermark shows the learner's name and phone. Answer options can be shuffled per learner; questions whose options refer to positions ("All of the above") keep their order.
- **Visibility:** administrators see live tab state, rule breaks, and locks. Each attempt's details list every rule break with its time and outcome. Learners see their warnings during the test and their rule breaks afterwards.

These are browser-reported signals. The PRD's earlier caveats still hold: a browser cannot inspect other tabs or devices, and a learner with developer tools can suppress reports. Locks are for follow-up by a person, not proof of cheating.

**Rule selection (follow-up request):** each proctored Q bank turns every rule, and the two protections (copy blocking and the watermark), on or off; all start on, and at least one must stay on. A rule that is off is never recorded as a rule break and is not shown to learners. Attempts keep the rules they started with.

## 20. Uploading learners (added after the MVP)

At the product owner's request, administrators add learners in bulk from an Excel staff list, in the layout of the team's HR export: a title row, then S.no, Emp ID, Full Name, Designation, Email and Phone. Only Full Name and Phone are required. The upload is previewed row by row (new, already added, or a problem) and adds only the new rows. Everyone added gets one temporary password, 1234 by default, and must choose their own password at first sign-in, as with learners added by hand. Accounts gain optional employee ID (unique), designation and email, which can also be entered by hand. PDF lists are not supported: their tables cannot be read reliably.

## 21. Administrator analytics

Analytics is an admin-only page with two tabs, **Test results** (default) and **Progress over time**, backed by saved finalized assessments. Include submitted and expired attempts, exclude in-progress attempts. Do not add production sample data.

Test results requires a selected subject. An optional Q bank narrows it to a single test. Its main visualization is a student/topic heatmap with each student's overall percentage for the selected subject. Default to the latest completed attempt per student and Q bank within the active filters. Overall percentages pool correct answers over presented questions across included assessments for that subject; unanswered questions remain in the denominator. If no Q bank is selected, label that aggregation clearly. Selecting a topic or overall cell reveals counts, the latest relevant assessment review, and an action to follow that student's progress. Missing topic exposure is a dash. Stripes mark fewer than five questions; colour bands below 60%, 60–79% and 80–100% are guides, not pass/fail decisions.

Progress over time defaults to all completed attempts and draws one timeline per student through exact UTC completion timestamps, including gaps of days or weeks between observed tests. Each point is an individual assessment score, not a daily average. A subject filter restricts the percentage to that subject's saved questions; without it, use the whole assessment. Single-result students have one point. Show Q bank, timestamp, percentage, correct/total counts and a review link on point selection. Explain that different tests need not have equivalent difficulty.

Keep three compact counts per tab: students, included assessments and Correct answers (%) — correct answers divided by questions presented. Remove the cohort subject-average graph, comparison bars, score-view selector and period controls. Collapse **Topic summary** under Test results and **View results table** in both tabs. The table supports date/name/percentage ordering, pagination and assessment review. Keep only subject, Q bank and student/group controls initially visible; dates and first/latest/all-attempt choices live under **More filters**. Tabs retain independent filter states, including after assessment review. The heatmap progress action carries the selected subject/Q bank/date scope and student to Progress, with all attempts enabled. Support keyboard tab navigation, mobile layout, loading/error/empty states, and light/dark themes.

Use original question and answer snapshots for scoring. Retain subject ID, subject name and original topic in new snapshots, without exposing answer keys to learners. Resolve older attribution from trustworthy existing links or saved subject prefixes and expose unresolved history as Unmapped historical. Do not rewrite historical grades or apply the assessment list's 1,000-row cap. The analytics API may retain cohort aggregates for compatibility even though the page no longer renders that chart.
