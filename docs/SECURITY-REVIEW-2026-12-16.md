# Security review + remediation (2026-12-16)

Scope: diff `ac868cc..HEAD` on `dev`. Method: manual + automated scan against `/home/Git/PulseAgentArts`
(`/security-review` needs the cwd to be the repo; this session's cwd was `/home/dssr/AI`).

## Session changes — no blocking issues
- No hardcoded secrets; `.env`/`*.pem` not tracked; compose uses `${...}` env secrets.
- Images run as `USER node` (uid 1000). WhatsApp circle override is dev-only + membership-checked.

## HIGH (H-1..H-5) — remediated
- H-1 Swagger unauth → MITIGATED (`NODE_ENV !== 'production'` only).
- H-2 Log injection → FIXED (headers validated; filter no longer reflects raw `x-trace-id`).
- H-3 Raw errors → FIXED (generic for non-HttpException; sanitized traceId).
- H-4 getBalance DoS → MITIGATED (groupBy/aggregate).
- H-5 Statement IDOR → MITIGATED (acceptItems checks `card.groupId === circleId`).

## MEDIUM (M-1..M-8) — remediated / verified
- M-1 headers ADDED (NestJS middleware; nginx already had them). M-2 version disclosure off (x-powered-by + server_tokens).
- M-3 null-deref upload MITIGATED (`if (!file)`). M-4 preview leak FIXED (`cleanup-previews.sh` + daily cron).
- M-5 pdf handle leak MITIGATED (`try/finally doc.destroy()`). M-6 categoryId circle-scoped MITIGATED. M-7 no dangerouslySetInnerHTML. M-8 Prisma log `warn`/`error` (no `query`).

## LOW (L-1..L-6) — remediated / reviewed
- **L-1 FIXED**: Google OAuth callback now calls `validateGoogleUser()` and stores **application JWT tokens** (previously stored Google's undefined/app tokens).
- L-2 FIXED (guard denies non-membership; regression test).
- L-3 reviewed: `CurrentUser` uses optional chaining; low; unchanged.
- L-4 reviewed: `getJSON` returns null; callers (e.g. `/auth/exchange`) null-check; low.
- L-5 FIXED: empty `CORS_ORIGINS` no longer yields `[]` — falls back to default origin.
- L-6 FIXED (`@Throttle` on register/login/forgot-password/refresh).

## INFORMATIONAL — noted (no code change)
- I-1 no TLS on DEV (dev-only). I-2 "JWT in localStorage" appears STALE — app uses in-memory access token + HttpOnly refresh cookie. I-3 correlation headers exposed (intended for tracing). I-4 CSP — configure properly in Next/nginx (not added blindly to avoid breaking).

## Next
- Full re-pentest after this remediation round.
