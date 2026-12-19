# Stage 1: Install dependencies and build frontend
FROM node:26-alpine AS build

RUN npm install -g pnpm@10.34.9

# better-sqlite3 has no Node 26 prebuilt: compiled on install
RUN apk add --no-cache python3 make g++

WORKDIR /app

# Copy workspace config and all package.json files first (for caching)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY types/package.json types/
COPY sdk/package.json sdk/
COPY server/package.json server/
COPY frontend/package.json frontend/
COPY brand/package.json brand/
COPY mock/package.json mock/
COPY mcp/package.json mcp/

RUN pnpm install --frozen-lockfile

# Copy source
COPY types/ types/
COPY sdk/ sdk/
COPY server/ server/
COPY frontend/ frontend/
COPY brand/ brand/
COPY mcp/ mcp/
COPY tsconfig.base.json ./
COPY turbo.json ./

# Build types package (server depends on it at runtime via dist/)
RUN pnpm --filter @bzr/bazaar-types run build

# Build the dashboard
RUN pnpm --filter @bzr/brand run build && pnpm --filter @bzr/bazaar-frontend run build

# Stage 2: Production runtime
FROM node:26-alpine

RUN npm install -g pnpm@10.34.9

# better-sqlite3 needs these at runtime
RUN apk add --no-cache python3 make g++

WORKDIR /app

# Copy workspace config
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY types/package.json types/
COPY sdk/package.json sdk/
COPY server/package.json server/
COPY frontend/package.json frontend/
COPY brand/package.json brand/
COPY mock/package.json mock/
COPY mcp/package.json mcp/
COPY tsconfig.base.json ./

# Install production dependencies only
RUN pnpm install --frozen-lockfile --prod

# Copy built types
COPY --from=build /app/types/dist types/dist
COPY --from=build /app/types/src types/src

# Copy server source (runs .ts directly via Node type stripping)
COPY server/ server/

# Copy SDK source (server imports from it)
COPY sdk/ sdk/

# Copy the MCP tools' source (server serves them at /mcp)
COPY mcp/src mcp/src

# Copy the built dashboard
COPY --from=build /app/frontend/dist frontend/dist

RUN addgroup -g 1001 -S bazaar && adduser -u 1001 -S bazaar -G bazaar
# Pre-create .db so a volume mounted at .db/sqlite doesn't leave it root-owned
RUN mkdir -p /app/.db/sqlite && chown -R bazaar:bazaar /app

USER bazaar

EXPOSE 3377

# Reported by /health and /version; the build passes the commit
ARG APP_VERSION
ENV APP_VERSION=$APP_VERSION

CMD ["node", "server/app.ts", "-f", "/app/frontend/dist"]
