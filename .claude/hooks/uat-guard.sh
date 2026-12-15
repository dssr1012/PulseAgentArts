#!/usr/bin/env bash
# UAT guardrail: for destructive commands against the UAT/sec environment,
# force an explicit approval prompt ("ask"). Read-only commands pass through.
# Rule: UAT is deployed only from git and only on an explicit user request.
set -uo pipefail

payload="$(cat)"
cmd="$(printf '%s' "$payload" | python3 -c 'import sys,json
try:
    d=json.load(sys.stdin)
except Exception:
    d={}
ti=d.get("tool_input") or {}
print(ti.get("command","") if isinstance(ti,dict) else "")' 2>/dev/null)"

[ -z "$cmd" ] && exit 0

uat_re='(pulse-backend-sec|pulseexpends-[A-Za-z0-9_-]*-sec|/home/Git/PulseAgentArts|deploy-uat\.sh)'

# Destructive operations (only acted upon when a UAT target is also present).
docker_exec_destr='docker[[:space:]]+exec[^|]*(npm[[:space:]]+(run[[:space:]]+build|install|ci)|prisma|node[[:space:]]+-e|git[[:space:]][^|]*(reset|checkout|clean)|[[:space:]]rm[[:space:]])'
git_destr='git[[:space:]][^|]*(reset|clean|checkout|push|pull|merge|rebase)'
other_destr='docker[[:space:]]+(restart|stop|kill|rm|cp|commit|update|run)|npm[[:space:]]+run[[:space:]]+build|(^|[[:space:]])(rm|mv|cp|tee)[[:space:]][^|]*/home/Git/PulseAgentArts|>[[:space:]]*/home/Git/PulseAgentArts|(^|[[:space:]])(bash|sh)[[:space:]][^|]*deploy-uat\.sh'
destr_re="${docker_exec_destr}|${git_destr}|${other_destr}"

if printf '%s' "$cmd" | grep -Eq "$uat_re" && printf '%s' "$cmd" | grep -Eq "$destr_re"; then
  printf '%s\n' '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"ask","permissionDecisionReason":"Comando destructivo sobre UAT/sec detectado. Regla: UAT se despliega solo por git y con pedido explicito. Confirma para continuar."}}'
fi
exit 0
