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
