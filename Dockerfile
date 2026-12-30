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
COPY packages/jobserve/package.json packages/jobserve/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @cas/admin build && pnpm --filter @cas/api build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080 ADMIN_DIST=/app/admin PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
# Headless Chromium for the crawler's browser fallback. Only the cas-renderer service (RENDERER_MODE=true,
# same image) and the cas-jobserve job (dist/jobserve.mjs, same image) start it; the API service never launches a browser. Keep the version in step with packages/ingest.
RUN npm init -y >/dev/null \
 && npm install --no-audit --no-fund --omit=dev playwright@1.66.0 \
 && npx playwright install --with-deps --only-shell chromium \
 && rm -rf /root/.npm /var/lib/apt/lists/* /tmp/*
COPY --from=build /app/apps/api/dist ./dist
COPY --from=build /app/apps/admin/dist ./admin
USER node
EXPOSE 8080
CMD ["node", "dist/server.mjs"]
