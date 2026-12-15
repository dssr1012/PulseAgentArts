# Security review — session changes (2026-12-16)

Scope: diff `ac868cc..c168ddd` on `dev` (this work session). Method: manual + automated scan.
Note: the `/security-review` skill requires the working directory to be the git repo; this
session's cwd was `/home/dssr/AI`, so the review was run against `/home/Git/PulseAgentArts` via git.

## Result: no blocking issues introduced
- **Secrets**: none hardcoded; `.env` / `*.pem` not tracked (`git ls-files` clean). Compose uses
  `${POSTGRES_PASSWORD}` / `${REDIS_PASSWORD}` from the gitignored `.env`. Backup script uses an
  env-derived `$PGPASSWORD` (no literal).
- **Container privileges (improved)**: backend/web Dockerfiles now `COPY --chown=node:node` +
  `USER node` (uid 1000) — no reliance on `--user 1000:1000`.
- **WhatsApp circle override (dev-only) — low**: `WHATSAPP_DEFAULT_CIRCLE_ID` is applied only when
  `NODE_ENV !== 'production'` and the user is a member; no privilege escalation. (Consider an
  explicit `WHATSAPP_ALLOW_CIRCLE_OVERRIDE` flag for defense-in-depth.)
- **Debug logging (info)**: handler logs `rawKeys=...` at debug level (not emitted in prod, LOG_LEVEL=info).
- **Statement accept (`acceptItems`)**: validates `statement.card.groupId === circleId` → mitigates
  IDOR on that path (PENTEST H-5).

## PENTEST findings — status (needs re-verification; not re-tested here)
Reference `docs/PENTEST-REPORT.md` (DEV) and `docs/PENTEST-REPORT-UAT.md`. Priority to review:
- H-1 Swagger unauth (only non-prod; ensure `NODE_ENV=production` in UAT — it is)
- H-2 log injection (correlation headers) · H-3 raw error messages · H-4 getBalance DoS · H-5 IDOR (appears mitigated on acceptItems)
- M-1 security headers · M-2 version disclosure · M-6 input→query builders · M-7 XSS · M-8 Prisma PII logging
- L-2 **CircleMembershipGuard falls back to `memberships[0]` — STILL PRESENT** (the dev-only change fixed the WhatsApp handler only; the guard fallback remains)
- L-6 no rate limiting on auth endpoints

## Recommendations (next)
1. Align `CircleMembershipGuard` with the documented fallback / PENTEST L-2.
2. Add rate limiting on auth (L-6).
3. Verify security headers and disable Prisma query logging of PII in production.
4. Run a full re-pentest after remediation.
