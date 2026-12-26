#!/bin/bash
# Starts the local Supabase parts and the packed Worker (dist/), runs test/walk.ts (or the script given) on it, stops both.
cd "$(dirname "$0")/.." || exit 1
T=$(mktemp -d); export WRANGLER_SEND_METRICS=false
node dev/local.ts "$T/env.json" > "$T/stack.log" 2>&1 & S=$!
trap 'kill $S 2>/dev/null; [ -n "$W" ] && kill -- -$W 2>/dev/null; rm -rf "$T"' EXIT
for i in $(seq 60); do [ -s "$T/env.json" ] && break; sleep 0.5; done
[ -s "$T/env.json" ] || { cat "$T/stack.log"; exit 1; }
PORT=${PORT:-$((8800 + RANDOM % 900))}; export STACK="$T/env.json"
mapfile -t B < <(node -e 'for (const [k,v] of Object.entries(JSON.parse(require("fs").readFileSync(process.argv[1])))) console.log("--binding="+k+"="+v)' "$T/env.json")
setsid npx wrangler pages dev dist --port $PORT --ip 127.0.0.1 --compatibility-date 2026-12-01 --compatibility-flag nodejs_compat --compatibility-flag global_fetch_strictly_public "${B[@]}" > "$T/worker.log" 2>&1 & W=$!; export WORKER_GROUP=$W
for i in $(seq 60); do curl -s -m 5 -o /dev/null 127.0.0.1:$PORT/en && break; sleep 0.5; done
node "${1:-test/walk.ts}" http://127.0.0.1:$PORT "$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1])).SWEEP_SECRET' "$T/env.json")"; R=$?
[ -n "$AFTER" ] && eval "$AFTER"
[ $R -ne 0 ] && grep -vE 'GET|POST|_next' "$T/worker.log" | tail -${LOG:-30} | cut -c1-400
exit $R
