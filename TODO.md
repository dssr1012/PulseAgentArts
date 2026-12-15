# TODO — Continuation backlog

Status snapshot (2026-12-16): `dev` = `origin/dev`. DEV auto-deploys from `origin/dev`. Backend tests 225/225; web build OK. UAT deployed to `bfbfaf9` (backend+web). UAT stack reproducible via `docker-compose.uat.yml` (validated, not applied). Security review (scoped) in `docs/SECURITY-REVIEW-2026-12-16.md`.

## High priority (DONE)
- [x] Persist rotated UAT Redis password in `.env` + compose; backend reconnected.
- [x] Restore UAT manual deploy path: `scripts/deploy-uat.sh`.
- [x] Verify builds/tests: backend 225/225, web build OK.

## Maintenance / cleanup
- [x] Update local `master` ref to `origin/master`.
- [x] Align docker-compose with live stack (`docker-compose.uat.yml`, validated; not applied).
- [x] Migrate deploy scripts into repo `scripts/`. NOTE: systemd still runs `/home/dssr/scripts/auto-deploy.sh` (repoint needs sudo).
- [x] Triage stale branches: deleted local `feature/whatsapp-photo-expense`, `fix/throttler-429-storm`; deleted remote `feature/whatsapp-proxy-egress` (merged).
- [x] Bake uid 1000: Dockerfiles use `USER node` / `COPY --chown=node:node`. Applying to live = optional cutover (live already runs as 1000:1000 via --user).

## Quality / security
- [x] Model routing: `glm-5.2 -> glm-5.3` (DEV + UAT).
- [x] WhatsApp multi-circle: dev-only `WHATSAPP_DEFAULT_CIRCLE_ID` (DEV targets OcampoSacristan; UAT unaffected).
- [x] UAT `pg_dump` backup script + daily cron.
- [x] Security review run (scoped) — `docs/SECURITY-REVIEW-2026-12-16.md`. Remediated: High H-1..H-5, Medium M-1..M-8, Low L-1/L-2/L-5/L-6 (L-3/L-4 reviewed; Info noted).
- [x] Re-pentest run — `docs/PENTEST-REPORT-RETEST-2026-12-16.md`. DEV+UAT verified against 24 findings: 5/5 High, 7/8 Medium closed. Residual: M-2 `X-Powered-By: Next.js` — **remediated** 2026-12-16 (`poweredByHeader:false` in `web/next.config.js`; DEV nginx `location /` `proxy_hide_header X-Powered-By;`). H-1 open on DEV by design (NODE_ENV=development), closed in UAT.

## Working constraints
- UAT deploys require an explicit user request — never auto-deploy UAT.
- Never copy files between environments; every change goes through git, then deploy per environment.
- Never commit secrets; all configuration is environment-based (gitignored `.env*`).
- App code and comments in English.
