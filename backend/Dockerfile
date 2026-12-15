FROM node:22-alpine AS builder
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY prisma ./prisma
RUN npx prisma generate

COPY . .
RUN npm run build

RUN npm prune --production

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV SERVICE_NAME=pulse-backend
ENV SERVICE_VERSION=1.0.0
ENV LOG_LEVEL=info

COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/prisma ./prisma
COPY --from=builder --chown=node:node /app/package.json ./

# Run as non-root (uid 1000) baked into the image instead of `--user 1000:1000`.
USER node

EXPOSE 3000

CMD ["node", "--enable-source-maps", "dist/main"]
