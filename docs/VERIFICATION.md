# QuizNest MVP verification

Date: December 9, 2026

Review instance: http://localhost:8092/  
Release: `1.0.0-1004`  
Build timestamp: `2026-12-09T11:50:59.979Z`

## Completed checks

| Check | Result |
| --- | --- |
| TypeScript checks for UI and API | Passed inside containers. |
| React and Node.js production builds | Passed inside the multi-stage Docker build. |
| Unit tests | 14 passed, none failed. |
| Existing question banks | Docker, AWS, and Playwright each parsed as 50 questions, with unique source IDs and associated topics/answer keys. |
| Flyway | V1 applied successfully to the dedicated local and QA databases; subsequent runs validated the existing schema. |
| API integration workflow | Passed, including actual one-minute deadline expiry. |
| Playwright administrator/learner workflow | Passed. |
| Playwright mobile sign-in check | Passed at 390 × 844, with no horizontal overflow. |
| Visual review | Sign-in, administrator overview, answer review, and mobile sign-in screenshots inspected. |
| Component information | UI and API report the same release and UTC timestamp, with distinct component names. |
| UI HTML caching | HTML returns `Cache-Control: no-cache` for fresh release loading. |
| Production dependency audit | No reported production dependency vulnerabilities at verification time. |
| Secret/build artifact exclusion | `.env`, generated build metadata, retired local counter files, and preview evidence are ignored by Git. The committed `release.json` contains only the public 1015 baseline and CI numbering configuration. |

## Unit test coverage

- Exact topic quotas, random selection without duplicates, and preservation of source bank ordering.
- Rejection of insufficient, fractional, negative, unknown, and inconsistent quotas.
- Correct/incorrect/unanswered grading and topic-level totals.
- Learner question payloads omit correct answers and explanations.
- Expiry at the deadline and phone-number normalization.
- All three prepared Excel banks; reordered headers; notes before headers; multiline text; duplicate IDs; missing topics; missing keys; invalid answer options; and rejection of formulas.
- Salted password hashing, failed password verification, and keyed session hashes.
- Build numbers starting at 1001 and incrementing, matching UI/API timestamps, and rejection of reused build numbers.

## API integration coverage

The workflow exercised administrator login, matching component metadata, real multipart Excel upload, prepared-bank import, one-time import confirmation, quota validation, learner creation and mandatory password change, role checks, CSRF rejection, concurrent start deduplication, answer validation/save/reload, immutable attempt deadlines, voluntary and repeated submission, post-submission write rejection, attempt limits, retake authorization, question snapshots after bank replacement, cross-learner access rejection, and answer locking/grading after a real one-minute expiry.

## Browser coverage

The successful desktop workflow created a subject, previewed and imported a bank, configured topic quotas and availability, created a learner, signed in as that learner, changed the temporary password, started an assessment, saved an answer, refreshed and recovered the same answer, submitted the test, and opened the administrator answer review. The mobile test verified sign-in layout and visible release version.

QA uses the Docker alias `quiznest-app`. The first browser attempt exposed Chromium's HTTPS upgrade for the hostname `app`; using the explicit alias resolved the test-environment navigation issue without disabling browser security checks.

## Environments and limits

- Tests ran against the separate `quiznest-qa` Compose project and its database volume. Synthetic learners, subjects, and attempts were not added to the normal review database.
- The normal review stack uses port 8092 because port 8090 was already occupied by another application. Its credentials are in the untracked local `.env`; passwords are not recorded in this document.
- The runtime dependency audit is clean. The development-only Excel fixture writer still brings five moderate transitive audit findings; it is excluded from the production runtime image.
- The GitHub Actions workflow is provided but has not been run on GitHub or pushed from this session.
- Azure provisioning, production database creation on the existing server, production TLS/network configuration, and production deployment have not been performed.
- Load testing and production-scale concurrency targets are outside this initial verification; conduct a small team pilot before live assessments.
