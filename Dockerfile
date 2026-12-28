# syntax=docker/dockerfile:1
# Multi-stage build: compile everything in "build", ship only runtime files in the final image.

############################ build ############################
FROM node:26-slim AS build
# Prisma needs OpenSSL to pick the right query engine
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# Install dependencies first (better layer caching)
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci

# Build server (prisma generate + tsc) and client (vite)
COPY . .
RUN npm run build && npm prune --omit=dev

############################ runtime ############################
FROM node:26-slim
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    PORT=3000 \
    DATABASE_URL=file:/data/app.db
WORKDIR /app

COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/server/package.json ./server/
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/server/prisma/schema.prisma ./server/prisma/schema.prisma
COPY --from=build /app/server/prisma/migrations ./server/prisma/migrations
COPY --from=build /app/client/dist ./client/dist
COPY --from=build /app/docs/openapi.yaml ./docs/openapi.yaml

# SQLite lives on a volume; run as the unprivileged "node" user
RUN mkdir -p /data && chown -R node:node /data
USER node
WORKDIR /app/server
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://localhost:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Apply pending migrations, then start
CMD ["sh", "-c", "npx prisma migrate deploy && exec node dist/index.js"]
