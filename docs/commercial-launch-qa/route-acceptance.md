# Commercial acceptance by route

Source and Railway Preview baseline: `b720d968` on PR #48. Last observed in cloud Chrome on 2026-12-04. See [release matrix](release-matrix.md) for previously verified API and infrastructure evidence.

The route status covers browser operations and visual checks at desktop and mobile widths in Arabic and English. Individual passes in the evidence column do not complete a route. For each completed route, record role, language, viewport, operation, result, deployed commit and fix when applicable. Include page tabs and dialogs, as well as supported create, read, edit, delete, search, filter, import and export actions.

| Route | Acceptance | Evidence or dependency |
| --- | --- | --- |
| `/accept-invitation` | NOT TESTED | Current four-way visual and functional coverage pending. |
| `/account-email` | NOT TESTED | Current four-way visual and functional coverage pending. |
| `/dashboard/account` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/agents` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/ai` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/audit` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/automations` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/billing` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/branding` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/campaigns` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/channels/[id]/templates` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/channels/connect/facebook` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/channels/connect/google` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/channels/connect/instagram` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/channels/connect/telegram` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/channels/connect/web` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/channels/connect/whatsapp` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/channels` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/commerce/assistant` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/commerce` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/advanced` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/lists` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/notifications` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/overview` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/crm` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/pipeline` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/reports` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/sales` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/segments` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/tasks` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/today` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/tools` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/crm/work` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/delivery` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/departments` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/developer` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/flows/[id]/input-report` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/flows/[id]` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/flows/[id]/workspace` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/flows/new` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/flows` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/inbox` | BLOCKED | Existing cloud tab had an expired session. See session finding below. |
| `/dashboard/inbox/settings` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/integrations` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/knowledge` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/onboarding` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/packages` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/pricing` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/reports` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/sequences` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/sessions` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/settings/attachments` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/settings` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/social/[format]/create` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/social/[format]` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/social` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/subscription` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/support` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/team` | BLOCKED | Authenticated test session and role evidence pending. |
| `/dashboard/templates` | BLOCKED | Authenticated test session and role evidence pending. |
| `/login` | NOT TESTED | Arabic form rendered in cloud Chrome after Retry. |
| `/` | NOT TESTED | Current four-way visual and functional coverage pending. |
| `/platform/live` | BLOCKED | Authenticated test session and role evidence pending. |
| `/platform` | BLOCKED | Authenticated test session and role evidence pending. |
| `/qa/whatsapp-template-viewport` | NOT TESTED | Preview QA fixture. |
| `/register` | NOT TESTED | Current four-way visual and functional coverage pending. |

## Findings and dependencies

| Check | Status | Evidence or dependency | Fix |
| --- | --- | --- | --- |
| Expired Inbox session returns to sign-in | FAIL | Cloud Chrome at `b720d968` displayed the English API error in the Arabic workspace. Retry reached sign-in. | Dashboard now redirects when workspace authorization returns 401 and session refresh has cleared the local session. Preview verification pending. |
| Existing synthetic workspaces | BLOCKED | The cloud browser did not have an active authenticated session for either previous synthetic workspace. The credentials from the previous ephemeral API run were not retained. | Existing test sessions or authorized test-account access required. |
| Individual records and role operations, notifications, realtime and files | BLOCKED | Needs the identified synthetic workspaces and active role sessions. The earlier list results remain in the release matrix. | Pending. |
| Email, payment sandbox and live provider channels | BLOCKED | See the existing release matrix for provider and test-identity dependencies. | Pending. |
| Preview API runtime log sample | PASS | No error/fatal severity in the returned bounded sample at baseline. This check covers the sampled logs only. | None. |
| Hosted backup/isolated restore and concurrent functional performance | NOT TESTED | Local backup fixtures are recorded separately in the release matrix. | Pending. |

Repository ESLint reported 72 diagnostics for this working tree: 32 CommonJS imports, 25 explicit any types, 8 unused bindings, 3 intentional control-character patterns, 3 empty blocks and 1 prefer-const. Targeted ESLint passed for the session fix. The repository-wide lint check remains FAIL.

Session fix locally passed the web production build and a mocked expired-access/expired-refresh check that verified the final HTTP status and session cleanup. Baseline API health returned 200 with database up for all eight requests in two batches of four concurrent calls (114–5,798 ms). This sample is a health smoke check.
