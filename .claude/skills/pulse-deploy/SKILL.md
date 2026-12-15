---
name: pulse-deploy
description: Deploy/release the PulseAgentArts app (DEV auto-deploy, UAT manual). Use when deploying to DEV or UAT, releasing a change, or troubleshooting a deploy. Enforces git-first, no cross-environment file copying, and UAT manual-only with explicit request.
---

# PulseAgentArts — Deploy / Release

Repo: `github.com:dssr1012/PulseAgentArts`, working branch `dev`. Two Docker environments on this host.

## Hard rules
- **Git first.** Never hand-edit source or `dist` inside a running environment, and **never copy files between environments**. Always: change → `git commit` → `git push` → deploy.
- **DEV** auto-deploys from `origin/dev` via systemd `pulse-auto-deploy` (`/home/dssr/scripts/deploy-dev.sh`). Pushing to `dev` is enough.
- **UAT (`pulse-backend-sec`) is manual-only.** Deploy **only on an explicit user request**. `/app` is a bind mount of `/home/Git/PulseAgentArts/backend`.

## Deploy DEV
1. Commit and `git push origin dev`.
2. Wait ~30 s; confirm `journalctl -u pulse-auto-deploy.service --since "2 min ago"` shows `new dev <sha> — deploying DEV` then `DEV deployed OK`.
3. Verify: `docker logs pulse-backend-dev --since 2m | grep -iE 'successfully started|WhatsApp connected'`.

## Deploy UAT (only after the user explicitly asks)
1. `git -C /home/Git/PulseAgentArts fetch origin && git -C /home/Git/PulseAgentArts reset --hard origin/dev` (or the exact branch the user names).
2. `docker exec pulse-backend-sec bash -c 'cd /app && npm run build'`
3. `docker restart pulse-backend-sec`
4. Verify: `docker logs pulse-backend-sec --since 2m | grep -iE 'successfully started|WhatsApp connected'`.

## Guardrails
- **Never deploy UAT without an explicit request; never auto-deploy UAT.**
- Never commit secrets (`.env*` are gitignored; keys live only in env).
- If UAT must come from `master` instead of `dev`, confirm with the user first and go through `dev → master`.
