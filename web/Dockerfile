FROM node:22-alpine AS builder
WORKDIR /app

# NEXT_PUBLIC_* must be present at BUILD time (Next.js inlines them into the bundle).
ARG NEXT_PUBLIC_API_URL=/api/v1
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_GOOGLE_CLIENT_ID
ENV NEXT_PUBLIC_GOOGLE_CLIENT_ID=$NEXT_PUBLIC_GOOGLE_CLIENT_ID

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

RUN npm prune --production

FROM node:22-alpine AS runner
WORKDIR /app

COPY --from=builder --chown=node:node /app/.next ./.next
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/package.json ./

# Run as non-root (uid 1000) baked into the image instead of `--user 1000:1000`.
USER node

EXPOSE 3001

CMD ["npm", "start"]
