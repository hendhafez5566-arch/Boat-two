FROM node:22-bookworm-slim AS build
WORKDIR /workspace
COPY . .
RUN corepack enable \
    && pnpm install --frozen-lockfile \
    && pnpm --filter api build

FROM node:22-bookworm-slim AS dependencies
WORKDIR /workspace
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN corepack enable \
    && pnpm install --frozen-lockfile --prod --filter api --config.node-linker=hoisted

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production UPLOAD_DIR=/app/uploads
COPY --from=dependencies /workspace/node_modules ./node_modules
COPY --from=build /workspace/apps/api/dist ./dist
COPY --from=build /workspace/apps/api/assets ./assets
RUN mkdir -p /app/uploads && chown node:node /app/uploads
VOLUME ["/app/uploads"]
USER node
EXPOSE 4000
CMD ["node", "dist/main.js"]
