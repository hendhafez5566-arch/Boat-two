# Commercial acceptance by route

Baseline: `28cd343c`, confirmed as the head of PR #48 and the active Railway Preview build for Web and API on 2026-12-04. See [release matrix](release-matrix.md) for earlier evidence.

The route status covers browser operations and visual checks at desktop and mobile widths in Arabic and English. Individual passes in the evidence column do not complete a route. For each completed route, record role, language, viewport, operation, result, deployed commit and fix when applicable. Include page tabs and dialogs, as well as supported create, read, edit, delete, search, filter, import and export actions.

| Route | Functional | Design | Usability | Mobile | Permissions | Post-deploy | Evidence or dependency |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `/accept-invitation` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Current four-way visual and functional coverage pending. |
| `/account-email` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Current four-way visual and functional coverage pending. |
| `/dashboard/account` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/agents` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Desktop render PASS in Arabic at 1363 px with no page-wide horizontal overflow. Remaining viewport and workflow checks pending. |
| `/dashboard/ai` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/audit` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/automations` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Desktop render PASS in Arabic at 1363 px with no page-wide horizontal overflow. Remaining viewport and workflow checks pending. |
| `/dashboard/billing` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/branding` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/campaigns` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Desktop render PASS in Arabic at 1363 px with no page-wide horizontal overflow. Remaining viewport and workflow checks pending. |
| `/dashboard/channels/[id]/templates` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/channels/connect/facebook` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/channels/connect/google` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/channels/connect/instagram` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/channels/connect/telegram` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/channels/connect/web` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/channels/connect/whatsapp` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/channels` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Desktop render PASS in Arabic and English at 1363 px with no page-wide horizontal overflow. Remaining viewport and workflow checks pending. |
| `/dashboard/commerce/assistant` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/commerce` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Desktop render PASS in Arabic and English at 1363 px with no page-wide horizontal overflow. Remaining viewport and workflow checks pending. |
| `/dashboard/crm/advanced` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/lists` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/notifications` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/overview` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/crm` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | PASS | Cloud Chrome reproduced misleading search copy on `28cd343c`; on `aa5b5a59`, a no-match search returned accurate Arabic and English copy, cleared correctly, and was retested after reload. |
| `/dashboard/crm/pipeline` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/reports` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/sales` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/segments` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/tasks` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/today` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Desktop render PASS in Arabic and English at 1363 px with no page-wide horizontal overflow. Remaining viewport and workflow checks pending. |
| `/dashboard/crm/tools` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/work` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/delivery` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/departments` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Desktop render PASS in Arabic at 1363 px with no page-wide horizontal overflow. Remaining viewport and workflow checks pending. |
| `/dashboard/developer` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/flows/[id]/input-report` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/flows/[id]` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/flows/[id]/workspace` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/flows/new` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/flows` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | PASS | Product Catalog tab passed 12 responsive edit and reload journeys on `aa5b5a59`. This covers the catalog tab only. See [raw results](preview-2026-12-04-catalog.json). |
| `/dashboard/inbox` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Desktop render PASS in Arabic and English at 1363 px with no page-wide horizontal overflow. Remaining viewport and workflow checks pending. |
| `/dashboard/inbox/settings` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/integrations` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/knowledge` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Desktop render PASS in Arabic at 1363 px with no page-wide horizontal overflow. Remaining viewport and workflow checks pending. |
| `/dashboard/onboarding` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Desktop render PASS in Arabic at 1363 px with no page-wide horizontal overflow. Remaining viewport and workflow checks pending. |
| `/dashboard/packages` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Desktop render PASS in Arabic and English at 1363 px with no page-wide horizontal overflow. Remaining viewport and workflow checks pending. |
| `/dashboard/pricing` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/reports` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Desktop render PASS in Arabic at 1363 px with no page-wide horizontal overflow. Remaining viewport and workflow checks pending. |
| `/dashboard/sequences` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | PASS | Level-one heading verified on deployed `28cd343c` in Arabic and English. Draft filter and Clear filters were exercised in cloud Chrome. The Clear filters button became disabled after reset. Full route coverage remains open. |
| `/dashboard/sessions` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/settings/attachments` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Desktop render PASS in Arabic at 1363 px with no page-wide horizontal overflow. Remaining viewport and workflow checks pending. |
| `/dashboard/settings` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Desktop render PASS in Arabic at 1363 px with no page-wide horizontal overflow. Remaining viewport and workflow checks pending. |
| `/dashboard/social/[format]/create` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/social/[format]` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/social` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Desktop render PASS in Arabic at 1363 px with no page-wide horizontal overflow. Remaining viewport and workflow checks pending. |
| `/dashboard/subscription` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Desktop render PASS in Arabic and English at 1363 px with no page-wide horizontal overflow. Remaining viewport and workflow checks pending. |
| `/dashboard/support` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/dashboard/team` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Desktop render PASS in Arabic and English at 1363 px with no page-wide horizontal overflow. Remaining viewport and workflow checks pending. |
| `/dashboard/templates` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Desktop render PASS in Arabic at 1363 px with no page-wide horizontal overflow. Remaining viewport and workflow checks pending. |
| `/login` | NOT TESTED | PASS | NOT TESTED | PASS | NOT TESTED | PASS | Responsive sign-in form and locale switching checked on `aa5b5a59`: 360, 390, 430, 768, 1366 and 1920 CSS px in Arabic and English, with two fields and zero document overflow in all 12 samples. Role and full auth journeys are open. |
| `/` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Current four-way visual and functional coverage pending. |
| `/platform/live` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/platform` | BLOCKED | NOT TESTED | NOT TESTED | NOT TESTED | BLOCKED | NOT TESTED | Authenticated test session and role evidence pending. |
| `/qa/whatsapp-template-viewport` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Preview QA fixture. |
| `/register` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Current four-way visual and functional coverage pending. |
| `/dashboard/marketing` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Review navigation, permissions and first-load state. |
| `/dashboard/marketing/ads` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Review OAuth, account selection, campaign list, draft creation, ad routing and status updates with authorized test assets. |
| `/dashboard/marketing/analytics` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Review date filters, conversion attribution, currency separation, CSV and absent provider metrics. |
| `/dashboard/marketing/comments` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Review inbox filters, public and private replies, rules, duplicate protection and handoff. |
| `/dashboard/marketing/posts` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Review draft editor, per-account media and captions, scheduling, calendar and publishing results. |
| `/qa/marketing-viewport` | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | NOT TESTED | Preview-only fixture for visual checks. See marketing acceptance for earlier viewport evidence. |

## Findings and dependencies

| Check | Status | Evidence or dependency | Fix |
| --- | --- | --- | --- |
| Expired Inbox session returns to sign-in | FAIL | Cloud Chrome at `b720d968` displayed the English API error in the Arabic workspace. Retry reached sign-in. | Dashboard now redirects when workspace authorization returns 401 and session refresh has cleared the local session. Preview verification pending. |
| Existing synthetic workspaces | BLOCKED | Secure sign-in opened the existing Hafez Travel workspace. Used read-only navigation there. The two earlier ephemeral synthetic owners and their role sessions are still unavailable. | Existing synthetic test access required. |
| Individual records and role operations, notifications, realtime and files | BLOCKED | Needs the identified synthetic workspaces and active role sessions. The earlier list results remain in the release matrix. | Pending. |
| Email, payment sandbox and live provider channels | BLOCKED | See the existing release matrix for provider and test-identity dependencies. | Pending. |
| Preview API runtime log sample | PASS | No error/fatal severity in the returned bounded sample at baseline. This check covers the sampled logs only. | None. |
| Hosted backup/isolated restore and concurrent functional performance | NOT TESTED | Local backup fixtures are recorded separately in the release matrix. | Pending. |

Repository ESLint reported 72 diagnostics for this working tree: 32 CommonJS imports, 25 explicit any types, 8 unused bindings, 3 intentional control-character patterns, 3 empty blocks and 1 prefer-const. Targeted ESLint passed for the session fix. The repository-wide lint check remains FAIL.

Session fix locally passed the web production build and a mocked expired-access/expired-refresh check that verified the final HTTP status and session cleanup. Baseline API health returned 200 with database up for all eight requests in two batches of four concurrent calls (114–5,798 ms). This sample is a health smoke check.

## Deployed browser evidence

Both Preview services reported SUCCESS on `6146706c`. A signed-out desktop dashboard visit redirected to sign-in. The expired-refresh branch passed a local mock and remains unverified with an expired signed-in browser session after deployment. The public sign-in language switch and password-visibility control worked in cloud Chrome.

After secure sign-in, the existing workspace rendered its dashboard in both languages. The dashboard metrics refresh control was exercised in English. The desktop route results above are layout smoke checks recorded on `6146706c`. Mobile, role and complete operation coverage remain open. No existing company records were changed.

### Continuation on `28cd343c`

- Repository-wide ESLint again returned 72 diagnostics with the same categories and counts. Targeted ESLint and the web TypeScript check passed for the CRM search-state correction.
- The isolated catalog fixture was seeded on Preview, including 23 test products. The first six-width run stopped before rendering because the Chromium launcher had no browser binary. No mobile or visual pass was recorded for that attempt.
- The tourism API smoke reached published Webchat, CRM capture, staff handoff and reply, fast replay deduplication, and signed-in agent roster access. The initial product setup request returned HTTP 400. The incomplete tourism-day scenario receives no overall pass.

### Deployed continuation evidence

- CRM regression PASS on `aa5b5a59`: after reloading in cloud Chrome, a search that matched no customers displayed the corrected message in Arabic and English. Clearing the search removed the message. Overall CRM workflow coverage is still open.
- Tourism sandbox API smoke PASS for these individual operations on `28cd343c`: create and sign in a test Agent, read its roster, persist and reread three service products, publish a Webchat flow, save a visitor name to CRM, transfer to staff, deliver a staff reply, and keep the internal note out of visitor history. A replay was deduplicated. A later batch of four simultaneous messages appeared once each in visitor history. HTTP response samples were 4,090 / 4,027 / 4,049 / 4,127 ms, and total time through the history check was 8,143 ms. These are transport timings for one synthetic chat. Bot latency, order and workflow journey, individual cross-tenant mutations, and capacity remain open.

- Railway Preview resource window (61 one-minute samples): API maximum reported CPU usage 0.0582 and memory 0.2153 GB. Web maximum reported CPU usage 0.0480 and memory 0.4754 GB. These are service-level samples during the session, without isolation of the QA traffic.
- The catalog retry completed on `aa5b5a59` after using a trusted network configuration and matching the product price format (insignificant trailing zero omitted). All 12 combinations of language and requested width passed. Each combination changed a different price, verified the green success toast, confirmed persistence after reload, moved between three result pages (10 / 10 / 3), toggled an empty category filter, and showed zero document overflow. Counted operations: 72 catalog actions (six per combination, excluding verification reloads), 12 other UI actions (six login locale switches, four CRM search/reset actions, and two Sequences filter actions).
