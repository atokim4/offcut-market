#!/bin/bash
# Starts the local Supabase parts and the app the way a Node host does (npm run build first), behind an HTTPS proxy, and runs
# test/walk.ts (or the script given) on it. Stops everything afterwards.
#   HOST_MODE=inside  the proxy hides the public name in x-forwarded-host     SLOW=1  the app may run about a tenth of the time
#   SERVER=worker     the packed Cloudflare Worker (npm run build:cloudflare first) instead, without the proxy
cd "$(dirname "$0")/.." || exit 1
T=$(mktemp -d); export WRANGLER_SEND_METRICS=false NEXT_TELEMETRY_DISABLED=1 STACK="$T/env.json"
node dev/local.ts "$STACK" > "$T/stack.log" 2>&1 & S=$!
trap 'kill $L $P 2>/dev/null; [ -n "$A" ] && { kill -CONT $A; kill $A; } 2>/dev/null; [ -n "$W" ] && kill -- -$W 2>/dev/null; kill $S 2>/dev/null; wait 2>/dev/null; rm -rf "$T"' EXIT
for i in $(seq 90); do [ -s "$STACK" ] && break; sleep 0.5; done
[ -s "$STACK" ] || { cat "$T/stack.log"; exit 1; }
free() { node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
setting() { node -p 'JSON.parse(require("fs").readFileSync(process.env.STACK))[process.argv[1]]' "$1"; }
PORT=$(free); t0=$(date +%s%N)
if [ "$SERVER" = worker ]; then
  mapfile -t B < <(node -e 'for (const [k,v] of Object.entries(JSON.parse(require("fs").readFileSync(process.env.STACK)))) console.log("--binding="+k+"="+v)')
  setsid npx wrangler pages dev dist --port $PORT --ip 127.0.0.1 --compatibility-date 2026-12-01 --compatibility-flag nodejs_compat --compatibility-flag global_fetch_strictly_public "${B[@]}" > "$T/app.log" 2>&1 & W=$!; export WORKER_GROUP=$W
  BASE=http://127.0.0.1:$PORT
else
  mapfile -t B < <(node -e 'for (const [k,v] of Object.entries(JSON.parse(require("fs").readFileSync(process.env.STACK)))) console.log(k+"="+v)')
  START=$(node -p 'require("./package.json").scripts.start')
  # Only what the host sets and what DEPLOY.md lists: a setting we forgot must fail here.
  env -i PATH="$PATH" HOME="$T" NODE_ENV=production PORT=$PORT "${B[@]}" $START > "$T/app.log" 2>&1 & A=$!; export APP_PID=$A
  if [ -n "$SLOW" ]; then ( while kill -0 $A 2>/dev/null; do kill -CONT $A; sleep 0.01; kill -STOP $A; sleep 0.09; done ) & L=$!; fi
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=localhost -keyout "$T/key" -out "$T/cert" 2>/dev/null
  OUTER=$(free); node dev/proxy.ts "$T/key" "$T/cert" $OUTER $PORT & P=$!
  BASE=https://localhost:$OUTER; export NODE_TLS_REJECT_UNAUTHORIZED=0 NODE_NO_WARNINGS=1 # our own certificate, made a second ago
fi
for i in $(seq 200); do curl -sk -m 60 -o /dev/null -w '%{http_code}' $BASE/en | grep -q 200 && break; sleep 0.2; done
echo "first page $(( ($(date +%s%N)-t0)/1000000 )) ms after the start"
node "${1:-test/walk.ts}" $BASE "$(setting SWEEP_SECRET)"; R=$?
[ -n "$A" ] && grep VmHWM /proc/$A/status
[ $R -ne 0 ] && grep -vE 'GET|POST|_next' "$T/app.log" | tail -${LOG:-30} | cut -c1-400
exit $R
