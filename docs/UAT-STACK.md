# UAT stack — live layout (and reproducible compose)

Snapshot 2026-12-16. Documents the **actual running** UAT containers. The app tier is
ad-hoc (`docker run`); it is now reproducible from **`docker-compose.uat.yml`** (faithful to
the live names, aliases, external volumes and ports). That compose is **validated**
(`docker compose -f docker-compose.uat.yml config`) but **not applied** — applying it is a
planned cutover. `docker-compose.prod.yml` is the separate "build-from-source" definition.

## Network
- All on docker network **`pulseagentarts_default`** (bridge).

## Containers (live)
| Name | Image | Restart | Ports (host) | Mounts | Command | Net alias |
|---|---|---|---|---|---|---|
| `pulse-backend-sec` | `node:22` | unless-stopped | `127.0.0.1:3000->3000` | bind `/home/Git/PulseAgentArts/backend -> /app` | `node dist/main.js` | `pulse-backend` (in compose) |
| `pulse-web-sec` | `node:22` | unless-stopped | `127.0.0.1:3001->3001` | volume `pulseagentarts_uat_src -> /app` | `sh -c 'cd /app/web && npm run dev'` | `pulse-web` |
| `pulseexpends-postgres-sec` | `postgres:16-alpine` | unless-stopped | none (5432) | volume `pulseagentarts_pgdata -> /var/lib/postgresql/data` | default | `pulseexpends-postgres` |
| `pulseexpends-redis-sec` | `redis:7-alpine` | unless-stopped | none (6379) | volume `pulseagentarts_redisdata -> /data` | `redis-server --requirepass ${REDIS_PASSWORD}` | `pulseexpends-redis` |

- Backend env from `/home/Git/PulseAgentArts/backend/.env` (gitignored): NODE_ENV, DATABASE_URL (`@pulseexpends-postgres:5432`), REDIS_HOST (`pulseexpends-redis`), REDIS_PASSWORD, STATEMENT_PASSWORD_KEY, CORS_ORIGINS, COOKIE_SECURE.
- Web env: PORT=3001, HOSTNAME=0.0.0.0, BACKEND_URL=`http://pulse-backend:3000`.

## Backups
- `scripts/backup-uat-db.sh` → timestamped `pg_dump` under `/home/dssr/backups/pulseagentarts/` (daily cron 03:15 as dssr).
