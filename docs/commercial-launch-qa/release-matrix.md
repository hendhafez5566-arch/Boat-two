# Bot Two commercial release matrix

Decision: **NOT READY FOR LAUNCH**.

Statuses apply to the named test and environment. Local component results and earlier Preview evidence do not certify current browser or provider journeys.

| Section and check | Environment | Status | Evidence or dependency |
| --- | --- | --- | --- |
| Build, TypeScript and API regression | Local | PASS | Workspace build, web TypeScript, and 327 passing API tests against the reviewed source |
| Repository Lint | Local | FAIL | 73 remaining diagnostics: 32 CommonJS import style, 25 explicit any, 8 unused code, 3 control regex, 3 empty blocks, 1 prefer-const, 1 triple-slash reference |
| Current membership and session revocation | Local | PASS | role-session, session-stream and related regression tests |
| Tenant scoping for CRM, dashboard, campaigns, catalog and templates | Local | PASS | SQL integration fixtures and the API regression suite |
| Roles across two companies, protected files and routes, suspension and platform administration | Preview authenticated browser and API | BLOCKED | Needs active isolated test accounts. Full role and tenancy coverage is open |
| Platform operator TOTP | Local | PASS | RFC vector and accepted-window tests |
| Platform operator TOTP and company account 2FA | Preview | NOT TESTED | Company sign-in has no TOTP challenge in the reviewed auth flow. Live operator enrollment and challenge are open |
| Registration and sign-in forms | Earlier Preview b37979b7 | PASS | Chrome displayed registration in Arabic and English |
| Registration, login and logout | Earlier Preview b37979b7 API | PASS | Synthetic workspace and session checks |
| Company dashboard navigation during initial load | Preview e9e0f01 | FAIL | Cloud Chrome briefly exposed the navigation shell before redirecting a guest to login. Fix at 7fc4eb5 |
| Company dashboard navigation after fix | Preview 7fc4eb5 | PASS | Both Railway services reported SUCCESS. Cloud Chrome showed loading only, then redirected the guest to sign-in. Local initial HTML check also passed. |
| Tourism and shop onboarding, team and daily manager/staff/customer journeys | Preview browser | BLOCKED | Test workspace login and role accounts needed. No API provisioning substituted for browser execution |
| Dashboard, Inbox, channels, Bot Manager and Flow Builder visual review | Preview desktop and mobile | NOT TESTED | Authenticated navigation and language/device review remain open |
| CRM, Commerce, orders, appointments, reports and workflows visual review | Preview desktop and mobile | NOT TESTED | Authenticated interaction and layout review remain open |
| Templates, campaigns, sequences, automation, AI, subscriptions and platform owner visual review | Preview desktop and mobile | NOT TESTED | Authenticated interaction and layout review remain open |
| AI knowledge and bot usage limits | Local | PASS | Runtime and usage-meter regression coverage. Live provider and full browser journeys remain open |
| Webchat bot, staff reply, catalog and CRM | Earlier Preview b37979b7 API and widget | PASS | Two synthetic companies. See prior follow-up |
| Order quote, concurrent stock and order history | Earlier Preview b37979b7 API | PASS | Synthetic checkout verification |
| WhatsApp live connection, send, receive, templates, handoff and reconnect | Preview provider | NOT TESTED | Needs a dedicated authorized Meta test number and recipient. Existing channels were untouched |
| Messenger, Instagram, Telegram and other live supported channels | Preview provider | NOT TESTED | Needs authorized test identities and provider connections |
| Subscription usage counters and invoice filters | Local | PASS | Usage-meter and invoice-list regression tests |
| Plans, upgrade, expiry and real sandbox payment | Preview | NOT TESTED | Needs test billing setup and sandbox verification |
| Password recovery token expiry, one-time use and session revocation | Local | PASS | Account-email database regression and abuse-counter tests |
| Password recovery actual delivery and end-to-end reset | Preview | BLOCKED | Account email status returned unavailable. Configure an approved gateway URL, its token and a controlled test inbox. The account-email and invitation workers use the same gateway |
| Load, bot response, concurrent messaging, network interruption and restart recovery | Preview | NOT TESTED | Single health calls do not establish latency percentiles or operating capacity |
| Database dump and isolated restore | Local embedded PostgreSQL | PASS | Existing backup script restored two synthetic companies into a separate database and verified tenant row isolation |
| Encrypted attachment restore | Local filesystem fixtures | PASS | Eight tests including exact file bytes and metadata in a separate destination |
| Railway database/attachment backup and isolated restore | Railway | NOT TESTED | Local fixtures do not certify the hosted recovery path |

Fixes: e9e0f01 corrects Node and browser lint globals, removes a dead QA helper, fixes the accessibility audit callback reference and resolves an unused binding in order replay. 7fc4eb5 gates dashboard rendering on workspace validation and keeps retry and sign-out available on load error. Both are on PR #48.
