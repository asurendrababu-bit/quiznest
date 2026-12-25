# QuizNest

A container-based assessment app for administrators, students, and employees. React/TypeScript, Express/Node.js, PostgreSQL, and Flyway. The initial Docker, AWS, and Playwright Excel banks are included as administrator-only import sources.

## Run locally

Prerequisites: Docker with Compose and PowerShell. No host Node.js, npm, PostgreSQL, Flyway, or browser-test installation is required.

```powershell
./scripts/start.ps1
```

This generates an untracked `.env` with random local credentials, allocates a build number, builds the app and test images, starts PostgreSQL, runs Flyway, and starts the app. Open **http://localhost:8090**. Administrator login uses `ADMIN_PHONE` and `ADMIN_PASSWORD` from `.env`. These credentials are only used to create the first administrator; changing them later does not reset an existing administrator's password.

If port 8090 is occupied, set both `APP_PORT` and `APP_ORIGIN` in `.env` to a free local port and its matching URL, then start again. The current review instance uses **http://localhost:8092** because another application already owns port 8090.

Each new build through `scripts/build.ps1` allocates `1.0.0-1001`, `1.0.0-1002`, and so on, stored in `.local/build-number`. The semantic version comes from `package.json`. UI and API receive the same immutable UTC build timestamp. The app image is tagged with that exact version as well as the Compose alias `quiznest-app:local`. Restarting an existing image retains its metadata. CI can pass a monotonically increasing number: `./scripts/build.ps1 -BuildNumber 1050`. Preserve the counter or supply a CI build number when moving to a different build machine. Production independently increments published ACR release tags; see [Azure release numbering](docs/AZURE_DEPLOYMENT.md#release-flow). Do not run `docker compose build` directly for a new release: it deliberately reuses previously allocated metadata.

Standard operations:

```powershell
docker compose --env-file .env -f compose.quiznest.yaml ps
docker compose --env-file .env -f compose.quiznest.yaml logs -f app
docker compose --env-file .env -f compose.quiznest.yaml down
```

Normal shutdown preserves the `quiznest_pgdata` volume. Do not remove volumes unless intentionally resetting all local accounts and assessments. PostgreSQL uses separate bootstrap, migration, and application roles. Local database clients can connect through `127.0.0.1:25432`; set `POSTGRES_HOST_PORT` to change that port. The application still connects through the private Compose network.

## First assessment

Subjects hold questions; **Q banks** are the tests learners take. A Q bank picks questions from one or more subjects and holds every assessment setting: time limit, questions per attempt, questions per topic, whether it is open, and who may take it.

1. Sign in as the administrator. Docker, AWS, and Playwright begin as empty subjects.
2. Open **Subjects & questions** and select a subject.
3. A subject has three tabs: **Questions**, **Import** and **Topics**. A new subject opens on **Import**. Drag an `.xlsx` file onto it or click **Choose Excel file** (**Download template** gives the layout). A subject named like a built-in bank, such as Docker, also offers **Use the built-in Docker questions**; other subjects list the sample banks under **No file? Try a built-in sample bank**. Review the preview, then confirm the import; the page then shows the **Questions** tab. You can also add questions one at a time there, with or without an import.
4. Open **Students** and add a learner with their phone number (a country code is optional) and a temporary password of at least 4 characters, or upload an Excel list of learners (see [Uploading learners](#uploading-learners)).
5. Back on the subject, click **Create a Q bank from …** beside the subject picker (or use **Q banks → + Create Q bank**). Set the time limit and questions per attempt, optionally how many come from each topic, and choose **All learners** or tick specific learners. Save.
6. Share the learner's credentials securely. The learner changes their password at first sign-in, sees the Q banks open to them under **Your assessments**, and starts one.
7. Review results under **Assessments**. **Allow retake** on the Students page grants one additional attempt at a Q bank while preserving previous results.

Phone numbers are sign-in identifiers. Spaces, dashes, dots and brackets are ignored, and sign-in compares digits only, so `+91 98765 43210` and `919876543210` are the same account, while `9876543210` (no country code) is a different one. Enter each learner's number the way they will type it. Passwords are 4–128 characters; short passwords are easier to guess, so sign-in is rate limited per app replica.

Tests have no pause. The deadline continues through refreshes, sign-out, browser closure, and connection loss. Only answers successfully saved before the server deadline count. The app indicates pending/failed saves, offers retry, and retries every 15 seconds or on reconnection. Correct answers and explanations remain restricted to administrators. Learners see scores and topic summaries after finalization.

Fullscreen is requested when a learner starts. In a Q bank that is not proctored, exiting fullscreen shows a warning, and off-screen time is displayed to the learner. Off-screen time counts time in another tab, and time focused on another window or app for more than 2 seconds (switching apps often leaves fullscreen and the tab untouched: a fullscreen browser stays fullscreen and visible behind the other app on Linux and Windows). Monitoring saves every 15 seconds (10 when proctored) and on transitions, with queued retries and duplicate-safe server persistence. Administrators see them on the **Monitoring** tab of an assessment's details: off-screen time, window or app switches, tab switches and fullscreen exits, then a UTC event log with the routine 10–15 second checkpoints hidden unless **Show checkpoints** is ticked. The tab label shows how many events are flagged. In a Q bank that is not proctored, these signals never automatically fail or lock anything; see [Proctoring](#proctoring) for the Q banks that are. Missing reports and sampling gaps over 30 seconds are excluded from off-screen time because browser closure or suspension cannot be measured reliably. The browser cannot lock a learner's own laptop.

## Excel import

Workbooks use the following sheets and column names. Headers may appear in the first 30 rows; columns may be reordered. The supplied workbooks require no reformatting. **Download template** on the subject's **Import** tab gives an empty workbook with both sheets; the tab also lists the columns each sheet needs.

- **Question Bank:** Question ID, Topic, Question, Option A, Option B, Option C, Option D.
- **Instructor Key:** Question ID, Correct answer, Explanation.

The key is joined by Question ID, scoped to the selected subject. Correct answer is A, B, C, or D. Questions may contain multiline code. Other sheets, including Selected Test, are ignored. Files must be `.xlsx`, at most 5 MB, with 1–5,000 questions. Formula cells are rejected. Required rows cannot be partial or have duplicate IDs/options.

Imports are previewed before commit and committed atomically. Replacing an existing bank requires an explicit checkbox. Replaced questions leave the Q banks that used them (the preview warns first); add the new questions to those Q banks afterward. Existing attempts use snapshots and remain unchanged. Preview tokens expire after 20 minutes; concurrent subject changes require a fresh preview.

## Uploading learners

**Students → Upload learners** adds many learners from one `.xlsx` file. Any worksheet works if it has a **Full Name** column and a **Phone** column within its first 30 rows, so an HR export with a title row above the headers needs no reformatting. **Emp ID**, **Designation** and **Email** are optional and are shown with the learner. Other columns, such as S.no, are ignored. Column names are matched loosely: Name, Mobile, Employee ID and E-mail work too. **Download template** gives an empty sheet with these columns.

The upload is previewed first. Each row is marked **New**, **Already added** (an existing account has its phone number or employee ID), or **Problem** (for example a missing phone, a one-letter name, an invalid email, or the same phone or employee ID as an earlier row). Only new rows are added; fix problem rows in the file and upload it again. Everyone added gets the same temporary password, **1234** unless you change it in the preview, and chooses their own password at first sign-in. Files must be at most 5 MB, with up to 1,000 learners. Employee IDs are unique, ignoring case.

## Q banks: the tests learners take

Open **Q banks** after your subjects have questions. **+ Create Q bank** opens an editor with four tabs, which can be filled in any order before saving. Each tab shows its state (learners assigned, proctoring on or off, questions selected); if saving finds a problem on another tab, that tab opens. **Create a Q bank from …** on a subject opens the same editor with that subject's questions already selected.

- **Assessment settings:** name, optional description, time limit, and **Questions per attempt**. Leave it blank to give every selected question, or set a number to give each learner a different random set. Tick **Set how many questions come from each topic** to fix the count per topic instead (the per-attempt total then follows those counts); **Spread in proportion** suggests counts from each topic's share of the selected questions. **Open to learners** controls visibility without losing any other setting.
- **Learners:** tick **All learners, including ones added later** to open it to everyone, or tick the learners who should take it. Learners see it under **Your assessments** on their home page.
- **Proctoring:** on by default. Set how many warnings learners get before their account locks (0–5, default 0), and whether answer options are shuffled. See [Proctoring](#proctoring).
- **Questions:** filter by subject, topic, or text, then tick questions or use **Select all shown**. Questions can come from several subjects; topics are then labelled with their subject, in the topic counts and in results.

Q banks reference the subject questions, so fixes made in a subject apply to new attempts. Deleting a question, or replacing a subject's bank by import, removes it from its Q banks (the import preview warns first). If fewer questions remain than the Q bank asks for, overall or in a topic, learners get what remains and the Q bank card says so; edit the Q bank to choose more. Started attempts keep their own snapshot. Each learner has one attempt per Q bank; **Allow retake** on the Students page grants another. A Q bank that learners have taken cannot be deleted, so its results stay available; close it instead. Learners keep their full history, including attempts at Q banks that have since closed.

Upgrading from a version where subjects had their own assessment settings: each subject that was available, had saved topic quotas, or had attempts becomes a Q bank with the same name, time limit, length, and topic quotas over all of its questions. Subjects that were available become **All learners** Q banks. Their attempts and granted retakes move with them.

## Administrator analytics

Open **Analytics** to analyze saved, completed assessments. Submitted and expired attempts are included; in-progress attempts are excluded. There are no sample values in this page, and its API is restricted to administrators.

- **Student assessment scores:** compare each student's exact percentage for each completed test. Automatic view shows comparison bars when students have one result and a timeline when results repeat. A timeline connects each student's successive assessments at their actual UTC completion times, including tests weeks apart. Select a point or bar for details and review, or use the paginated results table with name/date/percentage ordering. A subject filter recalculates the percentage from only that subject's questions; otherwise it is the whole-assessment score.
- **Subject scores over time:** one line per subject, with daily, Monday-based weekly, or monthly UTC periods. Each point averages per-attempt percentages for that subject, giving each attempt equal weight. A single period shows points; missing periods remain gaps rather than zero scores. An expandable data table provides exact values and attempt counts.
- **Topic accuracy:** lowest accuracy first, calculated as total correct answers divided by total questions presented in the topic. Unanswered questions remain in the denominator. Subjects with the same topic name stay separate.
- **Learners × topics:** shows each learner's correct/total counts and accuracy, with no-data cells shown as a dash. Stripes mark fewer than five questions; the 60% and 80% colour bands are guides rather than pass/fail decisions. Search learners, page through the results, and select a cell to open its latest relevant assessment.

Subject, Q bank, one student/a selected group/all students, UTC completion dates, and first/latest/all-attempt filters apply to every view. The page defaults to **all completed attempts** so repeated tests remain visible in the student timeline; choose first or latest per learner and Q bank **within the active filters** to compare a single attempt per test. The subject-average chart defaults to weekly periods; this grouping does not alter exact student assessment points. The API retains latest-attempt selection when its attempts parameter is omitted for compatibility. Counts show matching completed attempts separately from those included. Filters survive an assessment drill-down in the same browser tab. Group trends can reflect changes in learners or test difficulty; filter to comparable assessments when interpreting them.

Analytics scores use saved question/answer snapshots, so editing or deleting a bank question does not regrade history. New snapshots retain subject and original-topic identifiers. Older records use reliable question links, migrated subject-test IDs, or explicit subject prefixes; unresolved records remain visible as **Unmapped historical**. This change does not require rewriting old assessments or a database migration. The analytics query reads finalized history independently of the assessment list's 1,000-row display limit.

## Editing questions manually

The **Questions** tab under **Subjects & questions** lists the selected subject's bank with search and a topic filter. Administrators can add, edit, or delete one question at a time. Manual questions follow the import rules: a topic, question text, four distinct options, a correct answer of A–D, and an explanation. The Question ID is optional when adding; the next free number is assigned. IDs must be unique within the subject.

A deleted question leaves the Q banks that used it; a question moved to another topic counts toward that topic's quota in Q banks. Each change invalidates pending import previews. Past and in-progress assessments keep their own question snapshots, so edits only affect assessments started afterward.

**Download Excel** exports the current bank in the import layout (Question Bank and Instructor Key). Use it to keep an editable copy or to move a bank between subjects. Uploading it again with **Replace** restores exactly those questions. The download includes answer keys, so treat it like any other instructor copy.

## Proctoring

Each Q bank is proctored unless you untick **Proctored** in its editor. Q banks that existed before proctoring was added are proctored too. Attempts already in progress keep the rules they started with.

A proctored Q bank turns each rule on or off. All are on for new Q banks; **Select all** and **Clear all** help, and at least one must stay on. A rule that is off is never a rule break, and learners are only told about the rules that are on. Turning off **Leaving fullscreen** also lets learners start and answer without fullscreen; turning off **Split screen** or **Connecting a second screen** stops hiding the questions for those. With **Opening it in a second tab** off, a second tab still cannot show the questions while the first is open, but trying is not a rule break. The two protections, blocking copy/paste/print and the watermark, can be turned off too.

Before starting a proctored assessment, the learner reads the rules and ticks **I understand these rules**. With **Leaving fullscreen** on, starting puts the browser in fullscreen, and browsers that cannot go fullscreen (such as Safari on iPhone) cannot start. With **Connecting a second screen** on, devices with a second screen connected (detected in Chrome and Edge) cannot start. With every rule on, these break a rule during the attempt:

- Switching to another tab, or minimizing the browser.
- Switching to another window or app for more than 3 seconds.
- Leaving fullscreen, or using split screen.
- Connecting a second screen (Chrome and Edge).
- Opening the attempt in a second tab or on another device. Only the tab that holds the attempt sees its questions and can answer. A refresh hands it to the new page straight away. A tab that crashed can be taken over after 30 seconds.
- Closing the attempt and coming back more than a minute later.

Rule breaks within 5 seconds of each other count as one incident, because switching tabs also leaves fullscreen. Each incident uses up one of the Q bank's warnings, and the learner sees a warning dialog. The next incident after that locks the learner's account. Copying, cutting, pasting, right-click, select-all, printing and developer-tool shortcuts are blocked and logged but never lock anyone. The questions carry a faint watermark with the learner's name and phone number. The screen is kept awake so an idle display does not count as leaving. While QuizNest is not in fullscreen, or shares the screen, the questions are hidden.

A locked learner can still sign in. They see why they were locked, but cannot start, open, answer, or submit any assessment. **The attempt stays open and its timer keeps running.** If an administrator unlocks them before it ends, they continue where they left off. If not, it is submitted at the deadline with the answers saved so far. Use **Allow retake** to give a fresh attempt instead.

Administrators manage this in two places:

- **Live proctoring** lists every assessment in progress with what its tab last reported (connected, tab visible, fullscreen) and its rule breaks, plus every locked account with its reason. It refreshes every 5 seconds.
- **Students** shows **Locked** and the reason. **Unlock** shows the reason and earlier locks and takes an optional note. **Lock** locks a learner by hand, with a reason the learner sees.

The **Monitoring** tab of each assessment's details lists every rule break, when it happened, and whether it warned, locked, or was only recorded.

This is deterrence, not proof. A browser cannot see other tabs' contents, other devices, or a phone on the desk. A learner with developer tools can stop the page from reporting. Treat a lock as a reason to talk to the learner. Unlock when it was an accident: a notification, a battery warning, or a laptop lid closed by mistake all hide the page.

## Tests (inside containers)

For an isolated QA stack with its own database volume and synthetic records, run `./scripts/test.ps1 -Integration -Browser`. It uses project name `quiznest-qa`, app port 8091, and a dynamically allocated loopback PostgreSQL port, leaving the normal `quiznest` database untouched and avoiding its database-port binding. The commands below target the current local stack instead; never point them at production.

```powershell
# Unit tests: quotas, randomization, grading, timing, phone normalization, Excel parsing.
docker compose --env-file .env -f compose.quiznest.yaml --profile test run --rm test npm test

# Full API integration, including a real one-minute expiry and real-time proctoring rules (runs about a minute).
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
