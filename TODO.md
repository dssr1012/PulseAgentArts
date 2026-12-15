# TODO — Continuation backlog

Status snapshot (2026-12-15): `dev` = `origin/dev`. DEV auto-deploys from `origin/dev`. Backend tests 225/225 pass; web build OK. UAT live stack documented in `docs/UAT-STACK.md`.

## High priority (DONE)
- [x] Persist rotated UAT Redis password in `.env` + compose; backend reconnected.
- [x] Restore UAT manual deploy path: `scripts/deploy-uat.sh`.
- [x] Verify builds/tests: backend 225/225, web build OK.

## Maintenance / cleanup
- [x] Update local `master` ref to `origin/master` (`aa6e9f7`).
- [~] Align docker-compose with live stack — **documented** in `docs/UAT-STACK.md`; applying the change (container_name/external network or image migration) needs a controlled cutover decision.
- [x] Migrate deploy scripts into repo `scripts/` (auto-deploy.sh, deploy-dev.sh, ensure-dev-key.sh). NOTE: systemd `pulse-auto-deploy` still executes `/home/dssr/scripts/auto-deploy.sh` — repoint to the repo copy requires sudo.
- [ ] Triage stale branches `feature/whatsapp-photo-expense`, `fix/throttler-429-storm` (needs confirmation to delete remote).
- [ ] Bake uid 1000 into images instead of `--user 1000:1000`.

## Quality / security
- [x] Model routing: `glm-5.2 -> glm-5.3` (glm-5.2 returned 404 with the current key).
- [ ] WhatsApp multi-circle: handler uses `user.circleMemberships[0]`; make the target circle configurable (product decision: which circle is default).
- [ ] Run `/security-review` and track `docs/PENTEST-REPORT*.md` findings.
- [x] UAT `pg_dump` backup script (`scripts/backup-uat-db.sh`) + daily cron.

## Working constraints
- UAT deploys require an explicit user request — never auto-deploy UAT.
- Never copy files between environments; every change goes through git, then deploy per environment.
- Never commit secrets; all configuration is environment-based (gitignored `.env*`).
- App code and comments in English.
