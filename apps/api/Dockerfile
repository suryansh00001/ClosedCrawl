FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY packages/storage/package.json packages/storage/
COPY packages/mcp-server/package.json packages/mcp-server/
COPY apps/api/package.json apps/api/
RUN pnpm install --filter @closedcrawl/api... --frozen-lockfile || pnpm install --filter @closedcrawl/api...

FROM deps AS build
COPY packages/shared packages/shared
COPY packages/db packages/db
COPY packages/storage packages/storage
COPY packages/mcp-server packages/mcp-server
COPY apps/api apps/api
RUN pnpm --filter @closedcrawl/shared build \
  && pnpm --filter @closedcrawl/db build \
  && pnpm --filter @closedcrawl/storage build \
  && pnpm --filter @closedcrawl/mcp-server build \
  && pnpm --filter @closedcrawl/api build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./
COPY --from=build /app/packages ./packages
COPY --from=build /app/apps/api ./apps/api
EXPOSE 4000
CMD ["node", "apps/api/dist/index.js"]
