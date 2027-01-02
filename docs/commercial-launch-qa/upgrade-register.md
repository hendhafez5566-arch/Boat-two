# Bot Two commercial upgrade register

Commercial release decision: **NOT READY FOR LAUNCH**.

Use one row per independently verifiable function. Valid states are NOT STARTED, IN PROGRESS, IMPLEMENTED, TESTED, DEPLOYED, VERIFIED, BLOCKED and FAILED. A blank result means untested in this upgrade. The [release matrix](release-matrix.md), [route acceptance](route-acceptance.md) and [marketing acceptance](../marketing-acceptance.md) record earlier evidence and its scope.

## Baseline and rollback

- On December 14, Railway Preview showed successful API deployment `4c6437a8-1471-473f-9b0f-faf118c0c35d` and web deployment `81cc67fe-338f-4edf-ae74-b7ad788cea42`, both from `feature/social-media-marketing` at `6716b2af692c20ab1b2878eecf725db8048a3ed3`. GitHub branch `backup/railway-preview-20261214` preserves that revision. Use the recorded API and web deployment IDs together for application rollback.
- PR #49 head `216e6f50cd8689705ac1dd1b9e0806d798fb9a24` includes PR #48 head `9c0a40ad5641b107c9e976c41a6116e23c23b441` and the deployed commit. Its additional attribution change adds a partial index on messages in migration 139. The attribution integration test applies migration 139 and verifies isolated fixture behavior. Its runtime on the hosted messages table was not measured.
- Of 110 local remote refs, 14 had commits outside the selected baseline. PR #47 is among them. Review unique patches and their QA evidence before closing or integrating those branches. The mobile companion, platform preview and CRM variants require the same comparison.
- The Railway connector shows one environment, Preview, with web, API, pgvector and Redis. Five staged source settings affect the two app services and point them at `216e6f50`. The staged change contains no database or volume edits and was left pending. Both app services have application sleep enabled. Over the last 24 hours Railway reported peak memory of 0.493 GB for web and 0.210 GB for API. These are passive observations. Cold-start timing, load testing and a hosted database and attachments restoration drill remain open.

## Active checks

| Section | Page | Function | Finding | Severity | Required result | State | Software | Functional | Visual | Mobile | Permissions | Post-deploy | Commit / evidence |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Accounts | Sessions | Rotate refresh token | Old token was consumed before replacement was committed | High | Serialize rotation with account revocation and roll back on failure | VERIFIED | PostgreSQL fixture covers rollback on signing failure, simultaneous rotation and disabled account | Two simultaneous Preview refreshes returned 200 and 401. Replaced access failed. Logout invalidated the replacement. | | | Two synthetic owners could not switch into each other’s workspace | PASS | 11d72603 |
| Accounts | Recovery | Request and deliver a reset link | Preview status unavailable | Critical | Receive a test message and redeem a one-time reset link | BLOCKED | Earlier database action tests in release matrix | Delivered message pending | English screen showed disabled request | | | Preview API returned available=false on December 14 | 11d72603 and 6716b2af |
| Accounts | Recovery | Reset expiry and session revocation | Hosted completion unverified | High | Confirm expiry, single use and subsequent sign-in under the new password | NOT STARTED | Earlier database coverage | | | | | | Release matrix |
| Accounts | Sign-in and profile | Registration, sign-in, sign-out, email confirmation, change password, devices, 2FA | Current baseline acceptance open | High | Complete each account journey in isolated test workspaces | NOT STARTED | | | | | | | |
| Team and permissions | Team, protected routes and files | Role and workspace boundaries | Complete two-company matrix pending | Critical | Verify permissions and revocation using isolated tenants | NOT STARTED | Earlier regression evidence | | | | | | |
| Operations | Railway Preview | Release provenance | GitHub and live service revisions differ | High | Record service revisions and known rollback pair | VERIFIED | | | | | | Deployment metadata for API and web | 6716b2af |

## Section inventory

Each section below needs function-level rows for nested pages, actions, error states and permissions before acceptance.

| Section | Journeys to enumerate | State |
|---|---|---|
| Dashboard | Date ranges, totals, charts and linked reports | NOT STARTED |
| Inbox | Search, filters, assignment, attachments, message status, notes and handoff | NOT STARTED |
| CRM | Contacts, duplicates, custom fields, tags, lists, segments, tasks, pipeline, imports and exports | NOT STARTED |
| Commerce | Products, quotes, inventory, orders, payments, bookings, cancellation and returns | NOT STARTED |
| Bot Manager | Channels, keywords, default replies, rules and execution logs | NOT STARTED |
| Flow Builder | All node types, preview, persistence, versions, publish, errors and recovery | NOT STARTED |
| Channels | Provider verification, connect, reconnect, disconnect, expiry, media and webhooks | NOT STARTED |
| Templates | Categories, media, carousel, catalog, languages, provider status and reuse | NOT STARTED |
| Catalog | Independent catalog, quotes, interactive responses, optional Meta sync | NOT STARTED |
| Campaigns | Audience, consent, scheduling, delivery, retries, reports and opt-out | NOT STARTED |
| Sequences | Enrollment, timing, conditions, pause, resume and worker recovery | NOT STARTED |
| Automations | Triggers, conditions, actions, concurrent job deduplication and history | NOT STARTED |
| AI and knowledge | Retrieval, citations, escalation, tenant limits and provider errors | NOT STARTED |
| Social marketing and ads | Publishing, comments, provider OAuth, ads, attribution, audiences and insights | NOT STARTED |
| Reports | Totals, periods, time zones, currencies, filters and exports | NOT STARTED |
| Team | Invitations, assignment, teams, roles and activity | NOT STARTED |
| Billing | Plans, usage, renewal, expiry, invoices and sandbox payment | NOT STARTED |
| Settings and platform | Branding, privacy, configuration, company lifecycle and support | NOT STARTED |
| Quality and operations | Nine widths, RTL/LTR, load, P50/P95/P99, restart, backups and isolated restore | NOT STARTED |

## Verification for the session batch

- API TypeScript and the web production build passed. All 331 API tests passed, including migration 139, password reset actions, membership authorization and refresh rotation. Changed files passed ESLint. Repository ESLint remains FAILED with 72 diagnostics.
- Railway reported SUCCESS for both services at `11d72603ea9013d5e1f9e6a5b342ceeddd47335d`. API deployment: `18a94084-9713-4cd9-87da-6e58bdb16830`. Web deployment: `9b2509fc-4b66-47ad-93e0-a722a057fae4`.
- On Preview, two fresh synthetic workspaces registered and remained isolated for the workspace-selection operation. Login, session rotation, access invalidation and logout passed. Named roles beyond the two owners and end-to-end browser login remain open.
- Railway’s API startup log reported a log-ingestion rate limit and 34 dropped log entries. Web reported no error or fatal entries in the sampled startup log. Review API startup logging volume.
- A local embedded PostgreSQL fixture applied the full migration set and restored a backup into a separate database. Each of the two synthetic tenants saw only its own contact after restore. Hosted restoration remains open.
- The approved gateway URL and token variable names are absent from the Preview API service configuration. The English recovery form displayed the unavailable message and disabled the request button.

## External acceptance inputs

- Approved account email gateway and controlled recipient mailbox.
- Dedicated Meta test Page, professional Instagram account, WhatsApp number and recipients, Marketing API assets and permissions. A real Meta catalog is required for its live acceptance only.
- Approved Telegram and Google test connections, a payment sandbox, and operator access for isolated role testing.
