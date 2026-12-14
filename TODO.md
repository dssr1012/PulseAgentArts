# TODO — Continuation backlog

Status snapshot (2026-12-15): local `dev` synced to `origin/dev` (`aa6e9f7`). DEV and UAT run as uid 1000 (`dssr`). UAT DB backed up under `/home/dssr/backups/pulseagentarts/`. Auto-deploy runs as the systemd service `pulse-auto-deploy` (user `dssr`).

## High priority

- [ ] Persist the rotated UAT Redis password in the server-side secret store / `.env`. It currently lives only in the live `pulseexpends-redis-sec` container config, which makes the container non-reproducible if recreated.
- [ ] Restore the UAT manual deploy path. `deploy-uat.sh` relied on `/opt/repo` inside the old `pulse-backend-sec` container, which was lost when that container was recreated as uid 1000. Either re-clone the repo inside the container or rework the script to deploy from the host clone at `/home/Git/PulseAgentArts`.
- [ ] Verify `aa6e9f7` builds and tests pass on this host: `cd backend && npx prisma generate && npm run build && npm test`, and `cd web && npm run build`. CI only runs for `main`/`master`, so `dev` is currently unverified.

## Maintenance / cleanup

- [ ] Update the local `master` ref (stale at `955055e`) to `origin/master` if it needs to be current on this host.
- [ ] Triage stale branches: `feature/whatsapp-photo-expense`, `fix/throttler-429-storm` (likely already merged into `aa6e9f7`; confirm and delete).
- [ ] Consider converting the hand-run `docker run` app containers (DEV/UAT) into committed compose files owned by `dssr` for reproducibility. Today only `docker-compose.yml` (Postgres + Redis) and `docker-compose.prod.yml` exist; the app tier is ad-hoc.
- [ ] Consider baking uid 1000 into the images (an unused `pulse-backend-nonroot` image exists) instead of passing `--user 1000:1000`.

## Quality / security

- [ ] Run `/security-review` on recent changes and track remediation of the `docs/PENTEST-REPORT*.md` findings.
- [ ] Increase test coverage for the newer feature modules: budget, debt, payroll, trip, savings-goal, funding-source, card-cycle, card-payment, comprobante.
- [ ] Add a periodic UAT `pg_dump` backup job (cron). Backups are manual today.

## Working constraints

- UAT deploys require an explicit user request — never auto-deploy UAT.
- Never commit secrets; all configuration is environment-based (gitignored `.env*`).
- App code and comments in English.
