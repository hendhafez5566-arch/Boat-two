# Deploy Bot Two

Use Node 22, pnpm 9.12.0, PostgreSQL with pgvector, and Redis. Set configuration from `.env.example` through your host’s environment settings.

| Setting | Value |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string for the restricted `app_user` role |
| `DATABASE_ADMIN_URL` | PostgreSQL connection string with permission to run migrations |
| `JWT_SECRET` and `ENCRYPTION_KEY` | Generate separate values with `openssl rand -hex 32`. The encryption key requires 64 hex characters. Keep it across releases so stored credentials remain decryptable. |
| `REDIS_URL` | Redis connection string |
| `PUBLIC_API_URL` and `APP_URL` | Public HTTPS origins for the API and web app |
| `UPLOAD_DIR` | Persistent, writable attachment storage. The API image defaults to `/app/uploads`. |
| `META_*`, `ANTHROPIC_API_KEY`, `EMBEDDING_*`, `STRIPE_*` | Optional settings for the corresponding integrations |

Build both images from the repository root:

```sh
docker build -f apps/api/Dockerfile -t boat-api .
docker build -f apps/web/Dockerfile --build-arg NEXT_PUBLIC_API_URL=https://api.example.com -t boat-web .
```

Next.js embeds `NEXT_PUBLIC_API_URL` at build time. Rebuild the web image when the public API origin changes.

Before starting the new API image, run `pnpm migrate` from the matching release checkout with dependencies installed and a deployment-managed `.env` at its root. Wait for the command to succeed. Start the API on port 4000 and web on port 3000. Mount a persistent volume at `UPLOAD_DIR` with permissions for the container’s `node` user. The API image serves the widget from `/app/assets/widget.js` and requires `assets/` beside `dist/`.

Configure Meta webhooks at `<PUBLIC_API_URL>/webhooks/whatsapp` and `<PUBLIC_API_URL>/webhooks/meta`. Configure Stripe at `<PUBLIC_API_URL>/billing/webhook`.

## Provision PostgreSQL

Install pgvector on the PostgreSQL server. Connect with `psql` as a PostgreSQL administrator with permission to create roles and databases. For a fresh installation run:

```sql
CREATE ROLE app_user LOGIN NOSUPERUSER NOBYPASSRLS;
\password app_user
CREATE DATABASE chatbot;
GRANT CONNECT ON DATABASE chatbot TO app_user;
```

Set `DATABASE_URL` to the `app_user` connection string for `chatbot`. Set `DATABASE_ADMIN_URL` to the administrative connection string for the same database. The migration login needs permission to run `CREATE EXTENSION` for `vector` and `pgcrypto` and create schema objects. A standard self-hosted install can use the PostgreSQL administrator for migrations. On a managed service, ask the provider how to enable those extensions and provision the administrative migration role. The migrations grant the required table and schema permissions to `app_user`. Keep its `NOBYPASSRLS` setting and use its credentials for the running API.

## Verify the release and create the first workspace

```sh
curl --fail --silent --show-error https://api.example.com/health |
  jq -e '.status == "ok" and .db == "up"'
curl --fail --silent --show-error --output /dev/null https://app.example.com/login
```

Open `https://app.example.com/register` and submit the workspace name, your name, email and password. Registration creates the first tenant and grants the first account the workspace `owner` role. Sign in and confirm the workspace opens.

## Embed the webchat widget

Create an active Web channel in the dashboard and copy its widget snippet. Replace `YOUR_WEB_CHANNEL_KEY` with that channel’s key:

```html
<script src="https://api.example.com/widget.js" data-key="YOUR_WEB_CHANNEL_KEY" async></script>
```

As the workspace owner or an admin, send an authenticated `PATCH /channels/<channel-id>` with `{"settings":{"allowedOrigins":["https://www.example.com"]}}` to allow your site. Use the channel ID from `GET /channels` for that request. Use scheme, hostname and port when applicable, with no paths or trailing slash. An empty list allows every browser origin. The API checks the browser-supplied `Origin` header when present. Open the widget on an allowed website to verify it loads.

## Encrypted database and attachment backups

Run the backup under a dedicated operating-system account with read access to uploads. Install GNU coreutils, PostgreSQL client tools matching the source and restore server major version, and `age`. Mount private storage on a separate machine at `BACKUP_DIR`. Grant access only to the backup and recovery operators and disable public access. Use a separate encrypted retention copy if storage operators can remove snapshots. Keep the age private identity separately under recovery-operator control. Give the backup job only the public recipient.

Connect to the application database as a PostgreSQL administrator to provision the dedicated role:

```sql
CREATE ROLE backup_user LOGIN BYPASSRLS;
\password backup_user
GRANT CONNECT ON DATABASE chatbot TO backup_user;
GRANT USAGE ON SCHEMA public TO backup_user;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO backup_user;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO backup_user;
-- Run for each migration owner that creates objects in this schema.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO backup_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON SEQUENCES TO backup_user;
```

PostgreSQL requires an administrator authorized to grant `BYPASSRLS`. `pg_dump` requests access to every row. It fails on tables with forced RLS when the dump login cannot bypass it. `backup_user` has read access for dumping database contents and sequence values. Keep `BACKUP_DATABASE_URL` in the backup job environment only. The running API continues to use `app_user`.

Set `BACKUP_DIR`, `BACKUP_DATABASE_URL`, `BACKUP_AGE_RECIPIENT` and `UPLOAD_DIR` in a private file readable only by the backup account, with permissions `0600`. Use the public recipient emitted by `age-keygen -y`. Each backup streams the database dump and attachment tar through `age` before writing either file to the off-host mount. Before publishing the pair, the job decrypts the database file with a one-time age identity held in memory, lists the dump contents with `pg_restore --list`, and requires at least 20 public tables and a `TABLE DATA` entry for `public.tenants`. A failed check exits nonzero and leaves the pair unpublished. The threshold applies to this schema and should be reviewed after substantial schema changes. If attachment writes may overlap the dump, use a maintenance window or a filesystem snapshot consistent with the database backup.

The deployment operator installs the four units in `deploy/systemd/` on the backup host. The examples use the `boat-backup` OS account, repository at `/opt/boat-two`, private mount at `/mnt/boat-backups`, and root-owned `/etc/boat-two/backup.env` with permissions `0600`. If paths differ, update the unit paths and `BACKUP_DIR` together. Grant the service account read access to uploads and write access to the private mount.

```sh
sudo install -m 0644 deploy/systemd/boat-backup{,-freshness}.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start boat-backup.service
sudo systemctl enable --now boat-backup.timer boat-backup-freshness.timer
sudo systemctl list-timers 'boat-backup*'
```

The backup runs daily at 02:15 UTC. The hourly freshness check exits nonzero and logs an error when it finds no complete snapshot published in the preceding 24 hours. Configure monitoring for failures of both services. Read logs using `journalctl -u boat-backup.service -u boat-backup-freshness.service`.

The job keeps the latest complete snapshot for each of the 14 newest UTC dates with backups and the latest complete snapshot for each of the four newest UTC ISO weeks with backups. Overlapping snapshots count once. Multiple backups on the same date keep the newest for that date. The job prunes recognized complete pairs after successfully publishing a new pair and always preserves the just-published snapshot, including after a clock rollback. Configure storage-side retention separately. WAL archiving and point-in-time recovery depend on the hosting provider and remain outside this backup job.

## Restore drill

1. On a separate PostgreSQL instance, install the same extension packages including pgvector, use the same major version and prepare `app_user`, `backup_user` and `boat_metrics` before restoring. The dump preserves ACLs that reference these roles. Use `app_user` with its existing restricted settings and a `NOLOGIN` placeholder for `backup_user` if the target will not run backups, and create a fresh database from `template0`, for example `boat_restore_drill`. Use an administrative restore connection permitted to install the extensions and own the restored functions. Keep this connection in the recovery operator environment.
2. Mount the private backup store, set `BACKUP_DIR`, select a complete UTC snapshot directory, and set `BACKUP_AGE_IDENTITY_FILE` to the recovery key path. Set `LIVE_DATABASE_NAME` to the real production database name, `RESTORE_DATABASE_URL` to the fresh database and `RESTORE_UPLOAD_DIR` to a new directory with an existing parent.
3. Before `pg_restore`, run `psql "$RESTORE_DATABASE_URL" -X -v restore_placeholder=1 -f deploy/sql/create-metrics-role.sql` to create the `boat_metrics` ACL grantee as NOLOGIN.
4. Run `scripts/restore.sh YYYY-MM-DD-HHMM`. It checks the database name and requires a fresh database and a new upload path. `--force` overrides the name check for an isolated server with a matching database name. The freshness check still applies.
5. Before serving the restored database, provision the metrics login with the recovery password using `psql "$RESTORE_DATABASE_URL" -X -v metrics_password="$BOAT_METRICS_PASSWORD" -f deploy/sql/create-metrics-role.sql`. Update `METRICS_DATABASE_URL` with that password. Keep the placeholder as NOLOGIN on isolated drills that do not serve metrics.
6. Compare `SELECT (SELECT count(*) FROM tenants), (SELECT count(*) FROM conversations), (SELECT count(*) FROM messages);` against counts captured at backup time. Compare recovered attachment bytes or checksums to known originals. Open the restored application only in the isolated environment, with external integrations disabled. Verify a sample of each tenant’s messages and attachments. Record the snapshot timestamp, counts, attachment checks and any differences.
7. The 2026-12-18 Phase 2 restore drill runs `scripts/phase2-restore-drill.sh` in the [CI job](https://github.com/hendhafez5566-arch/Boat-two/pull/52/checks) after seeding two sample tenants and one conversation with one message. It tests a failed backup source, a refusal to target the live database name, an incomplete dump rejection, clock rollback retention, 24-hour freshness checks, and a real encrypted dump/restore to a separate PostgreSQL cluster. The drill runs twice and allocates a new scratch database per run. Connection URLs are supplied through the environment. The source and target PostgreSQL system identifiers must differ.

CSV exports are available from Inbox Settings for workspace owners and admins. Exports include archived channel history. For the messages endpoint, `from` is inclusive and `to` is exclusive. Dates without times represent UTC midnight. CSV uses a UTF-8 BOM and quotes each cell. Spreadsheet formula-like strings receive an apostrophe prefix. Channel purge permanently removes related records and is available to the workspace owner only via explicit `DELETE /channels/<id>?purge=true` after soft deletion.

### Timed Phase 8 rehearsal

Run `scripts/phase8-restore-rehearsal.sh YYYY-MM-DD-HHMM` as a recovery operator. Prepare a fresh database on an isolated cluster, with the restricted `app_user` and the archived backup grantees. Supply `LIVE_CLUSTER_SYSTEM_ID` from the production DBA's inventory. The script rejects that system identifier and `LIVE_DATABASE_NAME` before restoring. Use an internal Docker network containing only the scratch cluster and rehearsal containers. Set `REHEARSAL_NETWORK`, `REHEARSAL_API_IMAGE` to the version under test, and `REHEARSAL_NETWORK_ADMIN_URL` and `REHEARSAL_API_DATABASE_URL` to the same isolated database as reached inside the network. The latter must use `app_user`. Rehearsal mode disables background workers and needs `NODE_ENV=test`; no provider credentials or host ports are passed.

The isolated rehearsal stops at `/health/ready`. Full `verify-deployment.sh` requires `OPS_TOKEN` and is a separate deployment check. The rehearsal produces its evidence without enabling the metrics connection or provider credentials.

Keep the private report written under `docs/restore-drills/` in the restricted operator evidence store. Supply `REHEARSAL_BASELINE_FILE` to compare source row counts and the first three SHA-256 digests of files sorted by relative path, with counts in the order tenants, conversations, messages, users and audit events, using `name=value` lines followed by the digests. A rehearsal without a baseline records observed values only.

## Account, widget and callback settings

Configure `CORS_ORIGINS` with the exact deployed dashboard origins. Public widget paths use their channel's `allowedOrigins` setting so customers can embed widgets independently. Production rejects an empty or absent CORS list. CORS is a browser policy. It does not authenticate requests or protect the API from direct callers. Configure `TRUST_PROXY_ALLOWLIST` as comma-separated proxy addresses or CIDR networks. The API rejects forwarded addresses from untrusted peers. Configure the trusted proxy to overwrite forwarding headers.

For web sign-in, configure `API_INTERNAL_URL` and set the same strong `AUTH_BRIDGE_SECRET` on the web server and API. Use HTTPS. Set `WEB_TRUST_PROXY_ALLOWLIST` to the addresses or CIDRs of the web proxies that overwrite `X-Forwarded-For`. The web listener rejects forwarding headers from other peers. The web bridge authenticates the forwarded client IP to the API for auth rate limits. Production requires the shared bridge secret on both services and an explicit web proxy allowlist. Both services must use the same secret so the API can identify the original client. An unverifiable peer address falls back to the web server’s IP bucket. The dashboard stores the refresh token in a same-site HttpOnly cookie, with Secure enabled in production. The access token only lives in the active page's memory. Sign in again after upgrading from browser-stored dashboard sessions.

Set `WIDGET_TOKEN_SECRET` to a dedicated key of at least 32 characters. Production startup requires that configuration and rejects a key equal to `JWT_SECRET`. Only explicit `NODE_ENV=development` allows the warning and temporary fallback to `JWT_SECRET`. Widget tokens last 12 hours and can be renewed with their prior proof during a further 12-hour grace period. Widget proof lives in tab-scoped session storage. The first session after this upgrade starts with a new visitor identity because older visitor IDs have no compatible proof.

The API limits requests per process in one-minute windows. The limits are 30 failed sign-ins, 120 session refreshes, 30 registrations, and 10 other auth requests per IP. Logout and profile reads each allow 120 requests per minute per IP. Workspace switching allows 60 per minute per IP. Each of these routes uses its own bucket. The remaining limits are 6,000 widget requests per IP, 60 widget session requests per channel and IP, 120 widget requests per channel visitor, and 60 other requests per IP. The widget script, signed provider callback routes and CORS preflight requests are exempt. Account failures are counted in PostgreSQL independently of IP. Ten failures within 15 minutes make subsequent incorrect attempts return 429 until the window expires. A correct password clears the account counter if the request reaches password verification. After 30 failed sign-ins from an IP, a correct password still succeeds at the boundary. The next incorrect attempt returns 429 and subsequent sign-ins from that IP are blocked until the window resets. Registration also clears the counter.

The channel identifier is unique across the system for channels that have not been deleted. Provider webhooks route using channel type and external ID before any tenant context is available. A soft-deleted channel keeps its history and releases the identifier for reconnection.

On the backup host, install `deploy/systemd/boat-backup-alert@.service` alongside the backup units. Put `BACKUP_ALERT_URL=https://...` in a separate root-owned `/etc/boat-two/backup-alert.env` with mode `0600`. Both units trigger the alert service on failure. The endpoint receives an HTTPS form POST with the failed unit in the `unit` field. Configure an endpoint your operations team monitors, reload systemd and use `sudo systemctl start boat-backup-alert@boat-backup.service` to verify alert delivery.

## AI reply quotas

A request creates a tenant-scoped reservation before retrieval or a provider call. A successful response consumes that reservation and writes monthly usage in the same transaction. A crashed worker leaves a reservation that expires after five minutes. The API sweeps expired reservations at startup and every minute. An expired or released reservation cannot later charge the tenant or deliver a provider reply.

A workspace owner or admin can call `POST /ai/reservations/release` with a JSON `reason` to release all pending reservations for their own workspace. The operation records the actor, reason, released reservation IDs, and timestamp in the same transaction. Owners and admins can review the last 50 entries with `GET /ai/reservations/audit`. Completed charges stay in usage.

Each plan defines `ai_daily_replies` and `ai_conversation_daily_replies` in `plans.limits`, plus matching `_max` keys. Defaults are 10% of monthly credit rounded up with a minimum of 50 for the tenant, and 20 per conversation. A zero monthly allowance still blocks AI calls. Owners can change their limits on the AI page within the plan maxima. Pending reservations count toward both UTC ceilings. The playground shares the tenant ceiling. Unlimited monthly plans retain daily safeguards.

### AI token budgets and platform corrections

The plan limit keys are `ai_tokens_per_reply` and `ai_tokens_monthly`. Defaults are 12,000 tokens per reply and 12,000 times the monthly reply allocation per company, with a finite monthly cap of 12 million for an unlimited reply plan. The monthly period is UTC. The service uses the Anthropic token count endpoint for the full prompt and tools, adds a margin of 10% (at least 32 tokens), and reserves that amount plus the maximum output of 600 before asking the model to generate. Concurrent requests share the same quota. Anthropic describes the count as an estimate. Settlement charges at most the remaining company budget and per-reply cap, including tokens on a successful but empty response. It records the overrun and unbilled tokens separately. An estimate overrun is recorded without blocking generation while monthly headroom remains. A monthly budget exhaustion blocks generation. A corrector can lift the current UTC month’s block with a reason once headroom has been restored. The unblock is audited. Tenant usage includes each distinct rejection reason per UTC day over the last 30 days. The provider does not retry generation requests, including timeouts. When a prompt exceeds the per-reply cap, the service first drops older history and lower-ranked documents and counts the reduced prompt again.

Set `PLATFORM_AI_ADMIN_IDS` to the comma-separated user UUIDs that may view company usage and audit records. Set `PLATFORM_AI_CORRECTOR_IDS` independently for permission to correct token totals. Give a user both permissions to use the correction form in the platform screen. Configure the API's `DATABASE_ADMIN_URL` for cross-company reads. Its active PostgreSQL role must be a superuser or have `BYPASSRLS`, and must have permission to invoke `ai_usage_admin_page`. The API reports a configuration or empty-result error rather than showing an empty list. The app database role cannot execute the listing function. Corrections preserve the reply count, stay within the current monthly plan cap and the 100 million token input guard, require a reason, and record the before and after values and actor. A change of at least 10% of the monthly cap or 10,000 tokens, whichever is smaller, requires an explicit second confirmation recorded in the audit. If totals change while the form is open, reload before submitting.

Run the opt-in Anthropic smoke with `pnpm --filter api build` followed by `node scripts/anthropic-live-smoke.mjs`. The script skips when `ANTHROPIC_API_KEY` is absent. A configured key sends a synthetic prompt to `api.anthropic.com` and requests a maximum of 8 output tokens. Override the model with `AI_MODEL` if needed. In GitHub Actions, run **Anthropic live smoke** manually with the secret set in the `anthropic-live` environment.

### Messaging workers and Redis

Every API replica polls the PostgreSQL webhook inbox, pending flow messages and outbound messages. A signed webhook returns HTTP 200 after its parsed events commit. PostgreSQL owns retries and deduplication. The worker recovers queued messages after interruption. The flow checkpoint and its outbound messages commit together.

Outbound dispatch uses a stable UUID. The inbox sends it as `Idempotency-Key` when retrying the same request, and WhatsApp sends it as `biz_opaque_callback_data` for webhook reconciliation. Explicit HTTP 429 rejections retry with exponential backoff. An interrupted or ambiguous provider send is marked delivery-uncertain rather than sent a second time. If WhatsApp later reports a matching status, it reconciles that message. For Messenger/Instagram, provider acceptance without a saved response may remain uncertain and staff must verify it before initiating a deliberate resend. The local key and WhatsApp callback metadata do not imply provider-side idempotency.

Set `REDIS_URL` for production and point all API replicas at the same private Redis instance. Redis publishes inbox SSE updates across instances and holds renewable per-conversation locks. In local development, leave `REDIS_URL` empty to use the in-process SSE bus and conversation serialization. Run a single API process in this fallback mode. PostgreSQL recovery still runs. No process falls back silently from a configured Redis connection in production.

Use a PostgreSQL superuser or a role with BYPASSRLS and the necessary DDL privileges for migrations. Migration 017 adds message columns separately from the concurrent index builds in 018–020. Flow jobs stop after six failed attempts, and webhook jobs stop after eight. Completed and dead-letter webhook rows are retained for 30 days. Messenger and Instagram do not send a provider receipt correlation key. A confirmed manual resend records the original message ID and the acting user in the new message row.

For installations that recorded the original migration 017, 017a reconciles the old schema before concurrent index migrations. No database reset is needed. Completed webhook events expire after 30 days, with hourly cleanup coordinated across replicas. Tenant-scoped dead letters appear in Inbox. The Inbox also allows a single confirmed resend per failed outbound attempt and records the actor.

### Team accounts and audit log

The team page shows seats from the active plan. A seat is used by each member and each unexpired invitation. The free plan has one seat, occupied by the owner. Invitations expire after seven days and can be revoked from the team page. Copy the link when creating it. Only its hash is stored, so an earlier invitation must be revoked and reissued if its URL was lost.

Owners and admins see the workspace audit log. It records membership and invitation changes, channel changes, settings and quotas, releases, canned replies, flow publication and exports. Removing a member revokes workspace access, clears assignments, and keeps their historical work and attribution.

Migration 024 adds columns and the append-only audit table. Building the partial invitation index briefly locks the invitations table. To roll back the application, revert this PR and redeploy the previous API and Web images. The rollback drill verifies that the previous API boots and can register an owner and read the team on a restored test database with migration 024 applied.

A code rollback leaves the `invitations_pending_email` unique index in place. The previous API can return HTTP 500 when an otherwise eligible invite duplicates an existing pending invitation for the same email. If the previous invitation behavior is required during rollback, remove only the index with `DROP INDEX CONCURRENTLY IF EXISTS public.invitations_pending_email;` outside a transaction. Before rolling forward again, reconcile duplicate pending invitations and recreate the partial unique index from migration 024. A database that already recorded 024 will skip that migration, so recreating the index requires a separate operation.

### WhatsApp templates

Enter the WABA ID when connecting a WhatsApp channel, or add it to the existing channel under Channels. The API uses the stored channel token to verify with Meta that the phone number belongs to the account before saving. Channels without it continue to handle regular messages, and template submission requires a verified WABA ID. Set `META_GRAPH_VERSION` to select the shared version for message delivery and template management.

Owners and admins create and submit text-body and authentication templates from the templates page. Failed submissions remain drafts and show Meta's reason. The webhook queues a sync with Meta, and only a successful provider read can mark a template approved. Use Meta to disable submitted templates and then sync. After the customer service window closes, the inbox lists approved templates for that conversation's channel. Text headers, text bodies, and static footers are supported. The composer shows a reason when a template needs a component it cannot send, such as buttons or media headers.

### Plans and pricing

`GET /plans` returns active prices and the catalogue of enforced limits. Before a price change, run `node scripts/check-plan-prices.mjs` with `DATABASE_ADMIN_URL` or `DATABASE_URL` and `STRIPE_SECRET_KEY`. Checkout rejects mismatches in amount, currency or billing interval.

A decrease blocks additional creates while leaving existing records accessible. Paid plans keep their purchased limits through the current billing period. For paid subscriptions already active when migration 025 runs, the current catalogue supplies the initial snapshot. Trial and free plans use the live catalogue. Outbound messages use a UTC-calendar-month allowance. Inbound messages and internal notes do not consume it. At the cap, agents receive `PLAN_LIMIT` and suppressed bot output is recorded internally. Inbound messages can still create contacts above the cap. The cap applies when staff add contacts manually. The dashboard shows any overage in red with the current plan name.

Migration 025 adds template storage and nullable subscription limit snapshots. Migration 026 removes retired flags from plan data and preserves additional Meta template states. A code rollback leaves the schema and template records available for a later roll forward.

## Tagged Compose deployment

### First install

1. Copy `deploy/compose` and `deploy/proxy` to sibling directories under the operator's deployment directory. Replace `api.example.com` and `app.example.com` in the copied nginx config. Point both DNS names at the host and provide a certificate that covers both names. Mount its chain and private key as `fullchain.pem` and `privkey.pem`. The host publishes only ports 80 and 443.
2. Create four separate mode-0600 files outside the checkout with `umask 077`. Export their absolute paths as `BOAT_POSTGRES_ENV`, `BOAT_MIGRATE_ENV`, `BOAT_API_ENV` and `BOAT_WEB_ENV`. Set `BOAT_TLS_DIR` to the directory containing the certificate. Keep these files on the operator host.

   | File | Contents |
   | --- | --- |
   | Postgres | `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `BOAT_APP_DATABASE_PASSWORD`. The first startup creates the restricted `app_user`. |
   | Migrations | `DATABASE_ADMIN_URL` for the migration role at host `postgres:5432`. It must be a superuser or have BYPASSRLS and the permissions documented above, including extension creation. |
   | API | `DATABASE_URL` for `app_user` at `postgres:5432`, `REDIS_URL=redis://redis:6379`, `TRUST_PROXY_ALLOWLIST=172.29.67.2/32`, `AUTH_BRIDGE_SECRET`, `WIDGET_TOKEN_SECRET`, `JWT_SECRET`, `ENCRYPTION_KEY`, `CORS_ORIGINS` set to the web HTTPS origin, `APP_URL`, `PUBLIC_API_URL`, and enabled provider variables. Keep `API_PORT=4000` and `UPLOAD_DIR=/app/uploads`. |
   | Web | `PORT=3000`, `API_INTERNAL_URL=http://api:4000`, `WEB_TRUST_PROXY_ALLOWLIST=172.29.67.2/32`, and the same `AUTH_BRIDGE_SECRET`. |

   The migration URL is used only by the one-shot service in this layout. Global AI usage administration, which requires its own privileged database connection in the current code, is unavailable in this deployment layout. The per-company AI paths use the normal application connection.
3. Set `BOAT_API_IMAGE` and `BOAT_WEB_IMAGE` to explicit release tags. Run `docker compose -f deploy/compose/docker-compose.prod.yml config -q`, then `docker compose -f deploy/compose/docker-compose.prod.yml up -d`. The migration service exits 0 after applying migrations. Postgres, Redis, API and web should show healthy in `docker compose -f deploy/compose/docker-compose.prod.yml ps`.

4. On the backup host, install the timer, freshness timer and alert service following [Encrypted database and attachment backups](#encrypted-database-and-attachment-backups). Run the first backup and the alert test before onboarding. Check that both timers are active and that the recipient confirms the test alert.

### Environment reference

Required settings are needed for the production layout. Feature settings are needed when their feature is enabled. Optional settings use the listed defaults.

| Variable | Requirement | Effect when omitted |
| --- | --- | --- |
| `NODE_ENV` | Required | Runtime images set `production`. An unset value outside the image selects development defaults, with widget key fallback still disabled. |
| `BUILD_COMMIT` | Required | The API reports `unknown`; the deployment verifier rejects the build identity. Set through the image build argument. |
| `BUILD_IMAGE_TAG` | Required | The API reports `local`; use an explicit image build tag for a traceable release. |
| `RESTORE_REHEARSAL` | Optional | Defaults to 0. Value 1 requires test mode and disables background workers for the isolated restore probe. |
| `API_PORT` | Optional | Defaults to 4000, the port assumed by the Compose healthcheck and proxy. |
| `APP_URL` | Required | URLs for invitations and Stripe redirects point to localhost:3000. Set the real web origin. |
| `DATABASE_URL` | Required | API startup fails. Use the restricted `app_user` role. |
| `DATABASE_ADMIN_URL` | Feature | Required on the migration job and for the existing global AI administration on deployments that enable it. Compose strips it from the running API. |
| `REDIS_URL` | Required | Production startup fails. Development can use process-local locks and events. |
| `JWT_SECRET` | Required | Startup fails. Provide at least 32 characters. |
| `WIDGET_TOKEN_SECRET` | Required | Startup fails in production. The widget needs a separate signing key. |
| `TRUST_PROXY_ALLOWLIST` | Required | The API rejects forwarded requests from the Compose proxy. Use `172.29.67.2/32` in this layout. |
| `TRUST_PROXY` | Optional | Unset is correct. The legacy setting is checked only to reject hop-based configurations without an allowlist. |
| `CORS_ORIGINS` | Required | Production startup fails. Provide a comma-separated list of dashboard origins. |
| `AUTH_BRIDGE_SECRET` | Required | Production API and web startup fail. Use the same value in both services. |
| `JWT_ACCESS_TTL_SECONDS` | Optional | Access JWT lifetime defaults to 900 seconds. |
| `REFRESH_TTL_DAYS` | Optional | Session refresh lifetime defaults to 30 days. |
| `TRIAL_DAYS` | Optional | Workspace trials default to 14 days. |
| `PUBLIC_API_URL` | Required | Public URLs such as the widget snippet point to localhost:4000. |
| `ENCRYPTION_KEY` | Required | Startup fails. Use the existing 64-hex-character key to retain access to encrypted provider credentials. |
| `META_GRAPH_VERSION` | Optional | Uses v21.0. Applies to Graph messaging and templates. |
| `META_APP_SECRET` | Feature | Signed Meta webhook events are rejected when this is absent. |
| `META_VERIFY_TOKEN` | Feature | Meta's webhook setup challenge and the deployment verifier fail. |
| `UPLOAD_DIR` | Required | The runtime image uses `/app/uploads`; standalone runs use `./uploads`. Readiness fails if the chosen path is unwritable. |
| `PLATFORM_AI_ADMIN_IDS` | Feature | No operators are authorized to view platform-wide AI usage. |
| `PLATFORM_AI_CORRECTOR_IDS` | Feature | No operators can correct platform AI usage or lift usage blocks. |
| `ANTHROPIC_API_KEY` | Feature | AI generation is unavailable. |
| `AI_MAX_OUTPUT_TOKENS` | Optional | Defaults to 600. Set to 8 on the dedicated live-smoke target to bound the Anthropic round trip. |
| `AI_MODEL` | Optional | Uses `claude-haiku-5-5`. |
| `EMBEDDING_API_KEY` | Feature | Falls back to `OPENAI_API_KEY`; without either key, knowledge embeddings are unavailable. |
| `OPENAI_API_KEY` | Feature | No fallback embedding credential when `EMBEDDING_API_KEY` is absent. |
| `EMBEDDING_BASE_URL` | Optional | Uses `https://api.openai.com/v1`. |
| `EMBEDDING_MODEL` | Optional | Uses `text-embedding-3-small`. |
| `STRIPE_SECRET_KEY` | Feature | Stripe checkout and API operations are unavailable. |
| `STRIPE_WEBHOOK_SECRET` | Feature | Stripe events cannot be verified and applied. |
| `METRICS_DATABASE_URL` | Feature | Operator metrics return unavailable for a valid token. Use a dedicated `boat_metrics` login. |
| `OPS_TOKEN` | Required | Production startup fails. Provide at least 32 characters. |
| `WEB_TRUST_PROXY_ALLOWLIST` | Required | Production web startup fails. Use `172.29.67.2/32` for the proxy in this layout. |
| `WEB_TRUST_PROXY` | Optional | Leave unset. If set, the web server also requires the allowlist in development. |
| `PORT` | Optional | The web listener defaults to 3000. |
| `API_INTERNAL_URL` | Required | The web auth bridge falls back to the public API address or localhost. Set `http://api:4000` for Compose. |
| `NEXT_PUBLIC_API_URL` | Required | The browser bundle defaults to localhost:4000. Set the public HTTPS origin at build time. |

#### Operator metrics access

After migrations, run the provisioning script as the database administrator. It creates or updates the restricted login and grants execution of the aggregate function.

```bash
psql "$DATABASE_ADMIN_URL" -X -v metrics_password="$BOAT_METRICS_PASSWORD" -f deploy/sql/create-metrics-role.sql
```

On an isolated restore target, run the same script with `-v restore_placeholder=1` and omit the password. This creates a NOLOGIN grantee for the archived ACL.

Use a dedicated password from the operator's secret store. Rerun the script to rotate it or reconcile grants. The application login and the metrics login must remain separate.

Put its connection string in `METRICS_DATABASE_URL` and a separate secret of at least 32 characters in `OPS_TOKEN`. Send the secret as the `X-Ops-Token` header. Both `/metrics` and `/ops/status` use the dedicated connection. A role or query failure returns 503. The catalogue exposes four database groups plus per-replica provider counters and build information. Each database statement has a three-second timeout. Authenticated `/metrics` serves successful groups alongside `boat_metrics_group_up_*` gauges, with 0 for a failed group. It returns 503 if all groups fail. `/ops/status` returns 503 with the failing group. Historical queue, send and failure records without event timestamps use the existing available or creation time.

### Every release

1. CI builds the API with `docker build -f apps/api/Dockerfile --build-arg BUILD_COMMIT="$commit" --build-arg BUILD_IMAGE_TAG="$tag" -t "$BOAT_API_IMAGE" .`. Build the web with `docker build -f apps/web/Dockerfile --build-arg NEXT_PUBLIC_API_URL="$public_api_url" -t "$BOAT_WEB_IMAGE" .`. Use a full Git SHA, unique image tags and the public HTTPS API origin. Record the tags in the release notes.
2. Save the current tags and confirm a recent restorable backup. For the first upgrade to migration 027, run `docker compose -f deploy/compose/docker-compose.prod.yml stop api` to drain all old workers. Update the two image variables and run `docker compose -f deploy/compose/docker-compose.prod.yml pull` then `docker compose -f deploy/compose/docker-compose.prod.yml up -d`. Check the migration logs for `Migrations up to date`.

### Verification

1. In the operator shell, set `META_VERIFY_TOKEN`, `EXPECTED_COMMIT` `EXPECTED_MIGRATION` and `OPS_TOKEN`. Run `bash scripts/verify-deployment.sh https://api.example.com https://app.example.com`. Expect seven PASS lines covering liveness, readiness with version, login, pricing, the inbox authorization boundary, the Meta handshake and operator metrics.
2. Check `/health/ready` for the recorded build and migration. If Redis reports `down`, investigate immediately and keep at most one API replica. PostgreSQL keeps the message queue. Cross-replica SSE and conversation locks depend on Redis.

### Shutdown

The application drains in-flight work for up to **50 seconds**. Compose has a **55-second** `stop_grace_period` so the process can report a timeout before forced termination. Provider calls already in progress are allowed to finish. A flow can run embeddings, token counts and chat in sequence and exceed the application deadline. See [worker stalled or restart loop](RUNBOOK.md#worker-stalled-or-restart-loop).

### Rollback

1. Check the compatibility of the prior image with the applied schema. Stop all old API replicas before starting replicas that use migration 027 so an old worker cannot quarantine a send leased by a newer worker. The Compose API healthcheck uses the compatible `/health` endpoint. A previous Phase 8 image with a strict migration manifest may still reject `/health/ready` on a newer schema. Use `/health` and the baseline release checks for versions that lack `/health/ready`. Use a forward fix when preserving writes on a newer schema. A database restore requires its own recovery procedure and loss assessment.
2. For a schema-compatible release, restore the previous `BOAT_API_IMAGE` and `BOAT_WEB_IMAGE` tags, run `docker compose -f deploy/compose/docker-compose.prod.yml up -d` and rerun verification with the previous commit. A code rollback leaves applied migrations, delivered messages, submitted Meta templates and Stripe objects in place. Reconcile provider state separately through the operator account.
