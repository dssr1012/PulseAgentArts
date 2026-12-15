# Security review + remediation (2026-12-16)

Scope: diff `ac868cc..HEAD` on `dev`. Method: manual + automated scan against `/home/Git/PulseAgentArts`
(the `/security-review` skill needs the cwd to be the repo; this session's cwd was `/home/dssr/AI`).

## Session changes — no blocking issues introduced
- **Secrets**: none hardcoded; `.env`/`*.pem` not tracked. Compose uses `${POSTGRES_PASSWORD}`/`${REDIS_PASSWORD}`.
- **Images**: backend/web Dockerfiles run as `USER node` (uid 1000).
- **WhatsApp circle override**: dev-only (`NODE_ENV !== 'production'`), membership-checked.

## HIGH severity (H-1..H-5) — remediated
- **H-1 Swagger unauth** — MITIGATED: mounted only when `NODE_ENV !== 'production'` (`main.ts`). UAT/prod run production → off.
- **H-2 Log injection** — FIXED: correlation headers validated (`logger.ts` `sanitizeHeader`: UUID/short-id only, else regenerated); `all-exceptions.filter` no longer reflects the raw `x-trace-id` (uses the sanitized context).
- **H-3 Raw error messages** — FIXED: non-`HttpException` → generic `Internal server error`; response `traceId` sanitized.
- **H-4 getBalance DoS** — MITIGATED: uses `transaction.groupBy` / `aggregate` (DB-side), no unbounded `findMany`.
- **H-5 Statement IDOR** — MITIGATED: `acceptItems` enforces `statement.card.groupId === circleId` before creating expenses.

## LOW (already fixed earlier this session)
- **L-2 CircleMembershipGuard** — deny non-membership, no silent fallback (comment clarified + regression test).
- **L-6 Auth rate limiting** — `@Throttle` on register/login/forgot-password/refresh.

## Pending (next priority)
- Medium: **M-1 security headers**, **M-8 Prisma PII logging**, **M-7 XSS**, M-2 version disclosure, M-6 query builders.
- Low/Info: L-3/L-4/L-5, I-1..I-4 (TLS dev, JWT localStorage, CSP).
- Recommend a full re-pentest after remediation.
