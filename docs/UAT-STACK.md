# UAT stack — live layout (and compose gap)

Snapshot 2026-12-15. This documents the **actual running** UAT containers so they can be
reproduced. The app tier is **ad-hoc (`docker run`)** — it does NOT come from
`docker-compose.prod.yml`, which declares a different shape. Do **not** `docker compose up`
the prod file against the live stack as-is: it would create differently-named containers.

## Network
- All on docker network **`pulseagentarts_default`** (bridge).

## Containers
| Name | Image | Restart | Ports (host) | Mounts | Command |
|---|---|---|---|---|---|
| `pulse-backend-sec` | `node:22` | unless-stopped | `127.0.0.1:3000->3000` | bind `/home/Git/PulseAgentArts/backend -> /app` | `node dist/main.js` (workdir `/app`) |
| `pulse-web-sec` | `node:22` | unless-stopped | `127.0.0.1:3001->3001` | volume `pulseagentarts_uat_src -> /app` | `sh -c 'cd /app/web && npm run dev'` |
| `pulseexpends-postgres-sec` | `postgres:16-alpine` | unless-stopped | none (internal 5432) | volume `pulseagentarts_pgdata -> /var/lib/postgresql/data` | default |
| `pulseexpends-redis-sec` | `redis:7-alpine` | unless-stopped | none (internal 6379) | volume `pulseagentarts_redisdata -> /data` | `redis-server --requirepass ${REDIS_PASSWORD}` |

- Backend env comes from `/home/Git/PulseAgentArts/backend/.env` (gitignored): NODE_ENV, DATABASE_URL, REDIS_HOST, REDIS_PASSWORD, STATEMENT_PASSWORD_KEY, CORS_ORIGINS, COOKIE_SECURE.
- Web env: PORT, HOSTNAME, BACKEND_URL.
- Postgres/redis credentials come from container env (`POSTGRES_*`) and redis `--requirepass`.

## Gap vs `docker-compose.prod.yml`
Compose defines services `postgres`/`redis`/`backend`/`web` with `build:` from Dockerfiles,
service-name DNS and its own volumes — no `container_name`, no external network. So it is not a
faithful description of the live stack. To align (needs a decision, not done):
1. Add `container_name:` matching `pulseexpends-*-sec`, `networks: [pulseagentarts_default]` (external), and the real volumes; or
2. Migrate to built images and accept new container names (requires a controlled cutover).

## Backups
- `scripts/backup-uat-db.sh` → timestamped `pg_dump` under `/home/dssr/backups/pulseagentarts/`.
- Suggested cron (dssr): `15 3 * * * /home/dssr/scripts/backup-uat-db.sh >> /home/dssr/backups/pulseagentarts/backup.log 2>&1`.
