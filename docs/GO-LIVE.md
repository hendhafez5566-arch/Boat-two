# Go-live evidence

Status starts **PENDING**. Record a dated PASS with evidence and signer for each check. FAIL and SKIP keep the release open. Use restricted evidence links for restore reports and provider operations.

| Check | Evidence to record | Signer | Date | State |
| --- | --- | --- | --- | --- |
| Deployment verification | Target URL, expected build and migration, verifier output, and four healthy metric groups | Platform operator | — | PENDING |
| Two replicas and shutdown | CI run, provider call count, delivery states, SSE and lease results | Platform operator | — | PENDING |
| Anthropic | Workflow run URL, provider token-count and generation results, test tenant and widget reply IDs, and one completed reservation and billed reply | Platform operator | — | PENDING |
| Meta templates | Test template and Meta IDs, Graph approval, matching webhook audit ID, and test delivery message ID and status | Platform operator | — | PENDING |
| Stripe sandbox | Test tenant, selected plan, completion and cancellation webhook IDs, and evidence of the active paid and restored free plan | Billing operator | — | PENDING |
| Monitoring and backup alert | [Alert rules](RUNBOOK.md#alerts), configured recipients and timestamp of a received test page | On-call operator | — | PENDING |
| Real recovery rehearsal | Snapshot name, isolated cluster, counts, attachment integrity and elapsed time | Recovery operator and witness | — | PENDING |
| On-call walkthrough | Worker outage and restore walkthrough and independent reviewer | Independent reviewer | — | PENDING |
| Customer onboarding | Test workspace, first auto-reply and onboarding evidence | Platform operator and customer owner | — | PENDING |

## First-week readings

Record one dated set of [all eight indicators](RUNBOOK.md#first-week-scorecard) for each of the first seven UTC days. Link restricted evidence and mark any missing reading explicitly.

## Live preflight evidence

Run `node scripts/preflight-live.mjs` from a built checkout with Node.js and the deployment verifier's shell tools. The preflight reports PASS, FAIL or SKIP per check. A FAIL or a run with only SKIP results exits nonzero. A SKIP blocks go-live sign-off until the check has a dated PASS from the dedicated target.

- Deployment needs `LIVE_API_URL`, `LIVE_APP_URL`, `META_VERIFY_TOKEN`, `OPS_TOKEN`, `EXPECTED_COMMIT` and `EXPECTED_MIGRATION`. It also checks the build and group gauges in `/ops/status`.
- Live write checks need `LIVE_SMOKE_TEST_TARGET=yes` on a dedicated HTTPS test deployment. The Anthropic workflow runs on Mondays at 04:23 UTC once available on the default branch, and can also be dispatched manually. It takes `ANTHROPIC_API_KEY` from the `anthropic-live` environment for the direct provider check, while the API round trip needs the test deployment's Anthropic and embedding credentials and `AI_MAX_OUTPUT_TOKENS=8`. It creates a synthetic tenant and knowledge source for the run.
- Meta needs `META_SMOKE_API_TOKEN` for the test tenant, `META_SMOKE_GRAPH_TOKEN`, `META_SMOKE_DATABASE_URL` with read-only access to the evidence tables. Queries use a transaction-local tenant context so the role can remain under RLS. Set the designated `META_SMOKE_CHANNEL_ID`, `META_SMOKE_CONVERSATION_ID` and `META_SMOKE_RECIPIENT`. The operator must have opted in and be able to receive test messages. A template rejection or missing delivery callback fails the check.
- Stripe needs `STRIPE_SMOKE_TEST_KEY`, and the target must use Stripe test mode and a test-mode webhook. The script prints the verified Stripe test checkout link for an operator to complete with a test card. It then checks the two signed events and cancels the synthetic subscription. Run this check from a private operator terminal.
- Keep the synthetic tenant IDs and event evidence for review. Remove dedicated test data according to the environment's retention policy.
