# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Monorepo for PulseAgentArts, a family-expense platform. Four packages driven by root npm scripts
(a `pnpm-workspace.yaml` also lists them, but commands use `npm --prefix`):

- `backend/` — NestJS 10 REST API (`/api/v1`), Prisma + PostgreSQL 16, Redis, WhatsApp (Baileys), LLM.
- `web/` — Next.js 16 App Router frontend (port 3001).
- `mobile/` — Expo 57 / React Native 0.86 app.
- `mcp-server/` — Model Context Protocol agent server.

Node >= 22, npm >= 10. Deep reference: `docs/ARCHITECTURE.md`.

## Working rules (this repo)

- Write all application code and code comments in **English** (the only exception is locale/i18n data, which is intentionally ES/EN).
- **Never commit secrets**: no API keys, tokens, passwords, private keys, or other sensitive data. Secrets live only in gitignored `.env*` and key files.
- **Never deploy to UAT without an explicit user request.** DEV auto-deploy is allowed; UAT is manual-only.
- Treat the repository as the agent's own workspace: edit files and change data freely **without asking first**. Everything is version-controlled in git, so any change can be reviewed or rolled back via history.

## Commands

From repo root:
- Install all: `npm run install:all`
- Backend + web in dev: `npm run dev:all`
- Build (backend + web + mcp-server; mobile is built via EAS): `npm run build`
- Lint all: `npm run lint`

Backend (`cd backend`):
- Dev/watch: `npm run dev` · Build: `npm run build` (`nest build`) · Lint: `npm run lint` (eslint `--fix`; CI runs eslint without `--fix`)
- Unit tests: `npm test` (Jest, rootDir `src`, matches `*.spec.ts`)
- Single test: `npx jest src/<path>.spec.ts` (or `npm test -- <namePattern>`)
- Coverage: `npm run test:cov` · E2E: `npm run test:e2e` (config `test/jest-e2e.json`, `*.e2e-spec.ts`)
- DB: `npx prisma generate` · apply schema `npx prisma db push` · seed `npm run prisma:seed`

Web (`cd web`): `npm run dev` (:3001), `npm run build`, `npm run start`, `npm run lint` (no test script).
MCP (`cd mcp-server`): `npm run dev` (ts-node-dev `src/index.ts`), `npm run build` (tsc), `npm start`.
Mobile (`cd mobile`): `npm start`, `npm run android|ios`, `npm run lint`, `npm run typecheck`.

Docker:
- Local deps only (Postgres + Redis; apps run via npm): `docker compose up -d`
- Prod-equivalent stack: `docker compose -f docker-compose.prod.yml up -d`

Gotchas:
- Root `npm run test` also invokes `npm run test --prefix web`, but `web` has **no** `test` script — run backend tests directly in `backend/`.
- CI (`.github/workflows/ci.yml`) triggers only on pushes/PRs to `main` and `master`, **not** `dev`.
- `backend/prisma/migrations/` is gitignored; the schema is applied with `prisma db push` (what the deploy flow does), not `migrate deploy`.

## Backend architecture

Entry `backend/src/main.ts`. Startup loads `.env` then `../.env` and calls `decryptEnv()` (env values can be encrypted at rest), sets global prefix `api/v1` with URI versioning, a global `ValidationPipe` (whitelist + forbidNonWhitelisted + transform), cookie-parser, correlation middleware, and these global cross-cutters: `TransformInterceptor` (wraps every response as `{ success, data, timestamp }`), `AllExceptionsFilter` (errors `{ statusCode, errorCode, message[], traceId, timestamp }`), `LoggingInterceptor`. Swagger is mounted at `/api/docs` only when `NODE_ENV !== production`.

Global infra modules: `CommonModule` (`PrismaService` + `RedisService`), `LoggerModule` (Pino, AsyncLocalStorage correlation IDs), `AuthModule` (global). Feature modules live under `backend/src/`: auth, circle, transaction, category, card, card-cycle, card-payment, statement, recurring, budget, debt, payroll, trip, savings-goal, funding-source, comprobante, anomaly, privacy, exchange, notification, regex-dict, audit, projection, payment-plan, whatsapp, llm, stt.

Cross-cutting conventions:
- Guards: `JwtAuthGuard` (honors `@IsPublic()`), `CircleMembershipGuard` (resolves the active circle from the `X-Circle-Id` header or JWT claim and enriches `request.user`), `RolesGuard` (`@SetRoles`), `SensitiveDataGuard` (rejects PAN/CVV/card numbers).
- Decorators: `@CurrentUser`, `@CircleId`, `@SetRoles`, `@IsPublic`.
- Prisma: `PrismaService` extends `PrismaClient`; services call `this.prisma.<model>.*` directly (no separate repository layer). 28 models in `backend/prisma/schema.prisma`.
- Redis backs sessions, AI-dashboard cache, copilot job state, and the throttler.

Auth: JWT RS256 via `JWT_PRIVATE_KEY_PATH`/`JWT_PUBLIC_KEY_PATH`; in-memory access token (24h) + opaque refresh token (32 bytes, SHA-256 hashed in DB) in an HttpOnly cookie with rotation; Argon2id hashing; account lockout; optional Google OAuth. `STATEMENT_PASSWORD_KEY` is the AES-256-GCM master key for at-rest encryption (`base64(iv):base64(tag):base64(cipher)`).

## AI / LLM

`LlmModule` is the single orchestration layer over Huawei Cloud MaaS (OpenAI-compatible, Bearer `HUAWEI_MASS_API_KEY`). `MODEL_ROUTING` maps tasks to models: fast `deepseek-v4.1-flash-1017` for message parsing and dashboard layout; heavier `glm-5.1`/`glm-5.2` for projection/payment/investment reasoning. Every LLM feature degrades gracefully to a deterministic fallback when `HuaweiCloudLlmService.isAvailable()` is false — preserve this pattern when adding AI endpoints.

- `projection`: 12-month projection, AI-dashboard spec (Redis-cached ~30d), and an async copilot (POST returns a `jobId`; client polls the result endpoint).
- `payment-plan`: plan generation + deviation analysis; payment strategies avalanche / snowball / proportional / minimum-only.
- `stt`: Groq Whisper (`GROQ_API_KEY`, default `whisper-large-v3-turbo`) transcribes WhatsApp voice notes (audio → ffmpeg → Groq → same parse path as text).

## WhatsApp

`whatsapp` module uses Baileys: QR connect, group scoping (`WhatsappGroup`), and text + voice-note ingestion. Parsing is regex-first with an LLM fallback; it also detects "copilot" questions and replies via WhatsApp. Session/auth artifacts live in `backend/whatsapp-auth/` (gitignored, runtime only).

## Web (Next.js 16 App Router)

`web/src/app` has public pages (login/register/invitation/google callback) and a protected `(authenticated)/` group whose `layout.tsx` is the auth guard. State: `AuthContext` (user, active circle, idle timeout, proactive refresh), `ToastContext`, and a singleton API client. The API client injects `Bearer`, `X-Circle-Id`, `X-Correlation-ID`, converts snake_case↔camelCase at the boundary, unwraps the `{ success, data, timestamp }` envelope, and on 401 refreshes (deduplicated) and retries. Custom ES/EN i18n: use `t()` keys, no hardcoded UI strings. Case convention: backend camelCase, frontend snake_case, translated by the API client.

## Mobile

Expo 57 / RN 0.86: React Navigation (auth stack → root stack → bottom tabs), Zustand stores (`useAuthStore`, etc.), tokens stored via `expo-secure-store`.

## MCP server

`mcp-server/src/index.ts` (single file) uses `@modelcontextprotocol/sdk` with `stdio` or SSE transport (`MCP_TRANSPORT`). In SSE mode it logs into the backend with `MCP_USER_EMAIL`/`MCP_USER_PASSWORD`, caches the JWT, and calls the REST API; listens on `MCP_PORT` (3002).

## Environments / deployment

Two isolated Docker environments share one ECS host:
- **DEV** — containers `*-dev`, branch `dev`, network `pulseagentarts_dev`, web at `:8080`.
- **UAT** — containers `*-sec`, branch `master`, network `pulseagentarts_default`, HTTPS `443`.

The app tier (backend/web/mcp) runs as uid 1000; Postgres/Redis/nginx use their own service users. The app tier is deployed as containers (not via compose): a `systemd` service `pulse-auto-deploy` polls `origin/dev` and redeploys DEV (git reset + build + restart); UAT deploys are manual. See `docs/ARCHITECTURE.md` §11 for the full container/nginx topology.

## Security

JWT RS256, Argon2id, AES-256-GCM at rest, Pino log redaction (password/token/authorization/cookie/apiKey), `SensitiveDataGuard`, CSP nonces via Next middleware, 2000 req/min throttler with trust-proxy. Secrets come only from env: the real `.env` is gitignored; templates are `*.example` (`CHANGE_ME` placeholders). Security audits: `docs/PENTEST-REPORT.md`, `docs/PENTEST-REPORT-UAT.md`; encryption details in `docs/SECRETS-ENCRYPTION-GUIDE.md`.
