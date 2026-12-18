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
