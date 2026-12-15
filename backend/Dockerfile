FROM node:24-slim AS build
# Prisma's query engine needs OpenSSL, which the slim image does not ship.
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
RUN npm ci
COPY backend backend
RUN npm run --workspace=backend prisma:generate
RUN npm run --workspace=backend build

FROM node:24-slim
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
# prisma (the CLI that applies migrations on boot) is a runtime dependency, so it is installed here too.
RUN npm ci --omit=dev
COPY --from=build /app/backend/dist backend/dist
COPY --from=build /app/node_modules/.prisma node_modules/.prisma
COPY backend/prisma backend/prisma
WORKDIR /app/backend

EXPOSE 4000
# Runs migrations on every boot, fine for a single-instance deploy; switch to a separate migrate
# step/job if this ever runs as more than one replica.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/server.js"]
