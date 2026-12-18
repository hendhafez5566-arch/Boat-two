FROM node:22-bookworm-slim AS build
WORKDIR /workspace
COPY . .
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
RUN corepack enable \
    && pnpm install --frozen-lockfile \
    && pnpm --filter web build

FROM node:22-bookworm-slim AS runtime
WORKDIR /workspace/apps/web
ENV NODE_ENV=production
COPY --from=build /workspace/node_modules /workspace/node_modules
COPY --from=build /workspace/apps/web/node_modules ./node_modules
COPY --chown=node:node --from=build /workspace/apps/web/.next ./.next
COPY --from=build /workspace/apps/web/public ./public
COPY --from=build /workspace/apps/web/next.config.js /workspace/apps/web/package.json ./
USER node
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "3000"]
