# TODO — Continuation backlog

Status snapshot (2026-12-15): `dev` = `origin/dev` (`aff252e`). DEV and UAT run as uid 1000. Auto-deploy is systemd `pulse-auto-deploy` (polls `origin/dev`). Backend tests: **225/225 pass**; web `npm run build` OK (typecheck green).

## High priority

- [x] Persist the rotated UAT Redis password in `.env` + compose. Done: set in `backend/.env` and root `.env`; `docker-compose.prod.yml` runs redis with `--requirepass ${REDIS_PASSWORD}` + authenticated healthcheck; backend reconnected (`Redis connected`, PING/PONG).
- [x] Restore the UAT manual deploy path. Done: `scripts/deploy-uat.sh` deploys from the git clone at `/home/Git/PulseAgentArts` (fetch/reset + build + restart), no cross-env copying.
- [x] Verify builds/tests pass on this host. Done: backend `nest build` OK, `npm test` 225/225, web `npm run build` OK.

## Maintenance / cleanup

- [ ] Update local `master` ref (stale) and decide the `dev -> master` flow for UAT/prod.
- [ ] Align docker-compose with the live stack. Live app/DB/redis containers are ad-hoc (`pulse-backend-sec`, `pulseexpends-*-sec`) on network `pulseagentarts_default`; compose uses `postgres`/`redis`/`backend` service names, so recreating from compose as-is would NOT match the running containers.
- [ ] Migrate host deploy scripts (`auto-deploy.sh`, `deploy-dev.sh`, `ensure-dev-key.sh`) into the repo (today host-only in `/home/dssr/scripts`).
- [ ] Triage stale branches: `feature/whatsapp-photo-expense`, `fix/throttler-429-storm`.
- [ ] Bake uid 1000 into the images instead of `--user 1000:1000`.

## Quality / security

- [ ] Model routing: the valid Huawei key only exposes `deepseek-v4.1-flash-1017` and `glm-5.3`; `MODEL_ROUTING` still points several tasks at `glm-5.2` (404) — remap `glm-5.2` -> `glm-5.3` for projection/payment/investment.
- [ ] WhatsApp multi-circle: the handler uses `user.circleMemberships[0]`; make the target circle configurable (DEV currently books into "Demo Circle").
- [ ] Run `/security-review` and track remediation of `docs/PENTEST-REPORT*.md` findings.
- [ ] Add a periodic UAT `pg_dump` backup job (cron). Backups are manual today.

## Working constraints

- UAT deploys require an explicit user request — never auto-deploy UAT.
- Never copy files between environments; every change goes through git, then deploy per environment.
- Never commit secrets; all configuration is environment-based (gitignored `.env*`).
- App code and comments in English.
