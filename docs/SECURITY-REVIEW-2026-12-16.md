# Security review + remediation (2026-12-16)

Scope: diff `ac868cc..HEAD` on `dev`. Method: manual + automated scan against `/home/Git/PulseAgentArts`
(`/security-review` needs the cwd to be the repo; this session's cwd was `/home/dssr/AI`).

## Session changes — no blocking issues
- No hardcoded secrets; `.env`/`*.pem` not tracked; compose uses `${...}` env secrets.
- Images run as `USER node` (uid 1000). WhatsApp circle override is dev-only + membership-checked.

## HIGH (H-1..H-5) — remediated
- H-1 Swagger unauth → MITIGATED (`NODE_ENV !== 'production'` only).
- H-2 Log injection → FIXED (correlation headers validated; filter no longer reflects raw `x-trace-id`).
- H-3 Raw errors → FIXED (generic for non-HttpException; sanitized traceId).
- H-4 getBalance DoS → MITIGATED (groupBy/aggregate).
- H-5 Statement IDOR → MITIGATED (acceptItems checks `card.groupId === circleId`).

## MEDIUM (M-1..M-8) — remediated / verified
- M-1 Security headers → ADDED in NestJS middleware (`nosniff`, `X-Frame-Options: DENY`, `X-XSS-Protection`, `Referrer-Policy`, `Permissions-Policy`); nginx already added them.
- M-2 Version disclosure → `x-powered-by` disabled (NestJS) + `server_tokens off` / `proxy_hide_header X-Powered-By` (nginx-dev.conf).
- M-3 Null deref statement upload → ALREADY MITIGATED (`if (!file)` guard).
- M-4 Temp-file leak → `scripts/cleanup-previews.sh` + daily cron (04:30) removes previews > 7d.
- M-5 PDF.js handle leak → ALREADY MITIGATED (`try/finally { doc.destroy() }`).
- M-6 categoryId not circle-scoped → ALREADY MITIGATED (`findFirst({id, groupId})` on create/update).
- M-7 Stored XSS → VERIFIED: no `dangerouslySetInnerHTML` in web; React escapes.
- M-8 Prisma PII logging → ALREADY MITIGATED (log levels `warn`/`error`, no `query`).

## LOW / INFO — pending
- L-3/L-4/L-5, I-1..I-4 (TLS on DEV, JWT in localStorage, CSP, correlation headers). Recommend a full re-pentest after remediation.
