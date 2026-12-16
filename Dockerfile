# One image for the API + admin console. The API is bundled with esbuild into a single file,
# so the runtime image needs no node_modules.
FROM node:22-slim AS build
WORKDIR /app
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/admin/package.json apps/admin/
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY packages/ingest/package.json packages/ingest/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @cas/admin build && pnpm --filter @cas/api build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080 ADMIN_DIST=/app/admin
COPY --from=build /app/apps/api/dist ./dist
COPY --from=build /app/apps/admin/dist ./admin
USER node
EXPOSE 8080
CMD ["node", "dist/server.mjs"]
