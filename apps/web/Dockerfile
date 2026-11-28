FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
RUN pnpm install --filter @closedcrawl/web... --frozen-lockfile || pnpm install --filter @closedcrawl/web...

FROM deps AS build
COPY apps/web apps/web
ARG NEXT_PUBLIC_PUBLIC_URL=http://localhost:3000
ENV NEXT_PUBLIC_PUBLIC_URL=$NEXT_PUBLIC_PUBLIC_URL
ENV INTERNAL_API_URL=http://api:4000
ENV NEXT_OUTPUT_STANDALONE=1
RUN pnpm --filter @closedcrawl/web build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001
ENV HOSTNAME=0.0.0.0
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /app/apps/web/public ./apps/web/public
EXPOSE 3001
CMD ["node", "apps/web/server.js"]
