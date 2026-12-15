# TODO — Continuation backlog

Status snapshot (2026-12-16): `dev` = `origin/dev`. DEV auto-deploys from `origin/dev`. Backend tests 225/225; web build OK. UAT deployed to `bfbfaf9` (backend + web). UAT stack reproducible via `docker-compose.uat.yml` (validated, not applied) and documented in `docs/UAT-STACK.md`.

## High priority (DONE)
- [x] Persist rotated UAT Redis password in `.env` + compose; backend reconnected.
- [x] Restore UAT manual deploy path: `scripts/deploy-uat.sh` (used to deploy UAT to `bfbfaf9`).
- [x] Verify builds/tests: backend 225/225, web build OK.

## Maintenance / cleanup
- [x] Update local `master` ref to `origin/master`.
- [x] Align docker-compose with live stack: added `docker-compose.uat.yml` (faithful to live names/aliases/external volumes/ports; validated with `docker compose config`). Applying = planned cutover only.
- [x] Migrate deploy scripts into repo `scripts/`. NOTE: systemd `pulse-auto-deploy` still runs `/home/dssr/scripts/auto-deploy.sh` — repointing to the repo copy needs sudo.
- [ ] Triage stale branches `feature/whatsapp-photo-expense`, `fix/throttler-429-storm` (needs confirmation to delete remote).
- [ ] Bake uid 1000 into images instead of `--user 1000:1000`.

## Quality / security
- [x] Model routing: `glm-5.2 -> glm-5.3` (deployed to DEV and UAT).
- [x] WhatsApp multi-circle: dev-only `WHATSAPP_DEFAULT_CIRCLE_ID` (DEV targets OcampoSacristan; UAT unaffected).
- [x] UAT `pg_dump` backup script + daily cron.
- [ ] Run `/security-review` and track `docs/PENTEST-REPORT*.md` findings.

## Working constraints
- UAT deploys require an explicit user request — never auto-deploy UAT.
- Never copy files between environments; every change goes through git, then deploy per environment.
- Never commit secrets; all configuration is environment-based (gitignored `.env*`).
- App code and comments in English.
