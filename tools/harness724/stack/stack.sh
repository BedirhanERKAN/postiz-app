#!/usr/bin/env bash
# The real Postiz panel on this Mac with disposable services, all on 127.0.0.1:
#   stack.sh up <instagram name>   starts Postgres, Redis, Temporal, the backend and the frontend
#   stack.sh open                  signs in and opens the panel in Orca's own isolated browser (not Chrome, not Playwright)
#   stack.sh connect <instagram name>   while it runs: starts only the backend again, with the settings of now
#   stack.sh down                  stops only what this script started
# Settings: H724_STACK_HOME (new private folder), H724_TOOLS (folder with tools/temporal/temporal),
# POSTIZ_HARNESS724_SCHEMA_ROOT and POSTIZ_HARNESS724_NODE (Browser Assistants 1.3.0 and its Node).
# H724_RIG=<rig folder> uses the offline rig of rig130.mjs. Without it the owner's installed service and Chrome are used.
# The two never share a ledger or a bridge folder, and connecting to one switches off the test channel of the other.
# Nothing is deleted. Secrets are made here at random, stay in H724_STACK_HOME/secrets (0600) and are never printed.
set -euo pipefail
umask 077
: "${H724_STACK_HOME:?Set a private folder for the disposable data}" "${H724_TOOLS:?Set the folder with tools/temporal}"
D="$H724_STACK_HOME"; SRC="$(cd "$(dirname "$0")/../../.." && pwd)"
NODE="$(command -v node)"; PGBIN="${H724_PGBIN:-/opt/homebrew/opt/postgresql@17/bin}"; REDIS="${H724_REDIS:-/opt/homebrew/bin/redis-server}"
WEB="${H724_WEB_PORT:-4734}"; API=$((WEB - 1000)); PG=$((WEB + 51000)); RD=$((WEB + 52000)); TP=$((WEB + 53000)); SITE=postiz130.localhost
mkdir -p "$D"/{run,logs,secrets,cache,home,uploads,handoff,ledger,preview130,preview130-rig}
for name in pg redis jwt login; do [ -s "$D/secrets/$name" ] || /usr/bin/openssl rand -hex 24 > "$D/secrets/$name"; done

busy() { /usr/sbin/lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }
clean() { ${H724_EXEC:-} /usr/bin/env -i PATH="$PATH" TMPDIR="$D/cache" LANG=en_US.UTF-8 XDG_CACHE_HOME="$D/cache" NEXT_TELEMETRY_DISABLED=1 \
  CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1 DO_NOT_TRACK=1 "$@"; }
# No provider key, mail, storage, Sentry or payment setting is given to Postiz.
app() { clean TZ=UTC DATABASE_URL="postgresql://postiz:$(cat "$D/secrets/pg")@127.0.0.1:$PG/postiz" REDIS_URL="redis://:$(cat "$D/secrets/redis")@127.0.0.1:$RD" \
  JWT_SECRET="$(cat "$D/secrets/jwt")" FRONTEND_URL="http://$SITE:$WEB" NEXT_PUBLIC_BACKEND_URL="http://$SITE:$API" BACKEND_INTERNAL_URL="http://127.0.0.1:$API" \
  TEMPORAL_ADDRESS="127.0.0.1:$TP" IS_GENERAL=true STORAGE_PROVIDER=local UPLOAD_DIRECTORY="$D/uploads" NEXT_PUBLIC_UPLOAD_DIRECTORY=/uploads API_LIMIT=1000 "$@"; }
# exec, so that the noted process number is the service itself and not a shell around it.
spawn() { local name=$1 at=$2; shift 2; ( cd "$at"; H724_EXEC=exec; "$@" ) >"$D/logs/$name.log" 2>&1 </dev/null & echo $! >"$D/run/$name.pid"; }
wait_port() { for _ in $(seq 1 "$2"); do busy "$1" && return 0; sleep 1; done; echo "$3 did not start. See $D/logs/$3.log" >&2; down; exit 1; }
down() {
  for name in frontend backend temporal redis postgres; do
    local file="$D/run/$name.pid" pid; [ -s "$file" ] || continue; pid=$(cat "$file")
    # A reused process number belongs to someone else: every process started here works in this folder or this checkout.
    if /usr/sbin/lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | grep -qF -e "n$D" -e "n$SRC/apps/"; then
      pkill -TERM -P "$pid" 2>/dev/null || true
      kill -"$([ "$name" = postgres ] && echo INT || echo TERM)" "$pid" 2>/dev/null || true
      for _ in $(seq 1 20); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
    fi
    : >"$file"
  done
  for port in $WEB $API $PG $RD $TP; do busy "$port" && echo "Port $port is still in use." >&2; done
  echo "Stopped."
}

# The stdio client finds its private client file through HOME: the rig's own, or the owner's.
harness() {
  if [ -n "${H724_RIG:-}" ]; then rig=(HOME="$H724_RIG" POSTIZ_HARNESS724_UPLOAD_SOCKET="$H724_RIG/run/s" ${H724_RIG_ENV:-}); ledger="$D/ledger/rig.sqlite"; bridge="$D/preview130-rig"
  else rig=(HOME="$HOME"); ledger="$D/ledger/live.sqlite"; bridge="$D/preview130"; fi
}
backend() { spawn backend "$SRC/apps/backend" app "${rig[@]}" USER="${USER:-}" LOGNAME="${USER:-}" PORT=$API DISABLE_REGISTRATION="$1" \
  POSTIZ_HARNESS724_MODE=local POSTIZ_HARNESS724_OWNER="$2" POSTIZ_HARNESS724_SCHEMA_ROOT="$POSTIZ_HARNESS724_SCHEMA_ROOT" \
  POSTIZ_HARNESS724_NODE="$POSTIZ_HARNESS724_NODE" POSTIZ_HARNESS724_LEDGER="$ledger" POSTIZ_HARNESS724_HANDOFF="$D/handoff" \
  POSTIZ_HARNESS724_PREVIEW130_DIR="$bridge" \
  "$NODE" --require "$SRC/tools/harness724/stack/guard.cjs" --experimental-require-module ./dist/apps/backend/src/main.js; wait_port $API 180 backend; }
# Adds the channel to the disposable database and starts the backend again for the Browser Assistants named now.
connect() {
  local owner; harness
  ( cd "$SRC"; app HOME="$D/home" "$NODE" tools/harness724/stack/seed.cjs "http://127.0.0.1:$API" "http://$SITE:$WEB" "$D/secrets/login" "$1" >"$D/run/owner.new" 2>"$D/logs/seed.log" ) \
    || { [ -s "$D/run/owner" ] || { echo "Seeding failed. See $D/logs/seed.log" >&2; down; exit 1; }; }
  owner=$(cat "$D/run/owner.new"); [ -n "$owner" ] || owner=$(cat "$D/run/owner"); printf %s "$owner" >"$D/run/owner"
  if busy $API; then kill "$(cat "$D/run/backend.pid")"; while busy $API; do sleep 0.5; done; fi
  backend true "$owner"
}

up() {
  local handle="${1:?Give the Instagram name of the test channel}"
  : "${POSTIZ_HARNESS724_SCHEMA_ROOT:?}" "${POSTIZ_HARNESS724_NODE:?}"
  for port in $WEB $API $PG $RD $TP; do busy "$port" && { echo "Port $port is in use." >&2; exit 1; }; done
  [ "$(df -k "$D" | awk 'END{print $4}')" -gt 3000000 ] || { echo "Less than 3 GB of disk are free. Not started." >&2; exit 1; }
  [ -f "$SRC/apps/backend/dist/apps/backend/src/main.js" ] || { echo "Build the backend first: cd apps/backend && NODE_ENV=production nest build" >&2; exit 1; }
  [ -s "$D/pgdata/PG_VERSION" ] || clean "$PGBIN/initdb" -D "$D/pgdata" -U postiz --pwfile="$D/secrets/pg" -A scram-sha-256 -E UTF8 --locale=C >"$D/logs/initdb.log" 2>&1
  spawn postgres "$D" clean "$PGBIN/postgres" -D "$D/pgdata" -c listen_addresses=127.0.0.1 -c port=$PG -c unix_socket_directories=
  printf 'bind 127.0.0.1\nport %s\nrequirepass %s\nsave ""\nappendonly no\ndir "%s"\n' "$RD" "$(cat "$D/secrets/redis")" "$D/run" >"$D/run/redis.conf"
  spawn redis "$D" clean "$REDIS" "$D/run/redis.conf"
  spawn temporal "$D" clean HOME="$D/home" "$H724_TOOLS/tools/temporal/temporal" server start-dev --headless --ip 127.0.0.1 --port $TP --log-level error
  wait_port $PG 60 postgres; wait_port $RD 30 redis; wait_port $TP 90 temporal
  until clean "$PGBIN/pg_isready" -q -h 127.0.0.1 -p $PG; do sleep 1; done
  clean PGPASSWORD="$(cat "$D/secrets/pg")" "$PGBIN/createdb" -h 127.0.0.1 -p $PG -U postiz postiz 2>/dev/null || true
  app HOME="$D/home" "$NODE" "$SRC/node_modules/prisma/build/index.js" db push --skip-generate \
    --schema "$SRC/libraries/nestjs-libraries/src/database/prisma/schema.prisma" >"$D/logs/db-push.log" 2>&1 || { echo "The database schema failed. See $D/logs/db-push.log" >&2; down; exit 1; }
  [ -s "$D/run/owner" ] || { harness; backend false ''; } # Registration is open only for this one step, on 127.0.0.1.
  connect "$handle"
  # Next.js refuses packages outside its root folder. If node_modules is a link to another checkout, the root is the disk.
  local top="$SRC"; [ -L "$SRC/node_modules" ] && top=/
  spawn frontend "$SRC/apps/frontend" app HOME="$D/home" NEXT_PRIVATE_OUTPUT_TRACE_ROOT="$top" NODE_OPTIONS="--require $SRC/tools/harness724/stack/guard.cjs" \
    "$NODE" "$SRC/node_modules/next/dist/bin/next" dev ${H724_NEXT_FLAGS:-} -H 127.0.0.1 -p $WEB
  wait_port $WEB 120 frontend
  echo "Ready: http://$SITE:$WEB/harness724 ($([ -n "${H724_RIG:-}" ] && echo "offline rig" || echo "installed Browser Assistants"))"
  echo "Bridge folder: $bridge"
}

# Lets Next.js compile the three pages before a browser waits for them, one after another to spare memory.
warm() { "$NODE" -e '
const [api, web, host, file] = process.argv.slice(1), http = require("http");
const go = (base, path, options = {}, body) => new Promise((done, failed) => http.request(base + path, options, answer => { answer.resume().on("end", () => done(answer)); }).on("error", failed).end(body));
(async () => {
  const body = JSON.stringify({ provider: "LOCAL", email: "pilot@example.com", password: require("fs").readFileSync(file, "utf8").trim() });
  const signed = await go(api, "/auth/login", { method: "POST", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) } }, body);
  const cookie = signed.headers["set-cookie"].find(item => item.startsWith("auth=")).split(";")[0];
  for (const [path, headers] of [["/auth/login", { host }], ["/harness724", { host, cookie }], ["/launches", { host, cookie }]]) {
    const began = Date.now(), { statusCode } = await go(web, path, { headers });
    console.log(path, statusCode, Math.round((Date.now() - began) / 1000) + " s");
  }
})()' "http://127.0.0.1:$API" "http://127.0.0.1:$WEB" "$SITE:$WEB" "$D/secrets/login"; }

panel() {
  local orca="${H724_ORCA:-/Applications/Orca.app/Contents/Resources/bin/orca}" page profile at
  field() { "$NODE" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const f=(o,k)=>{if(o&&typeof o==="object"){if(typeof o[k]==="string")return o[k];for(const v of Object.values(o)){const x=f(v,k);if(x)return x}}};const x=f(JSON.parse(s).result,process.argv[1]);if(!x)process.exit(1);console.log(x)})' "$1"; }
  warm
  profile=$("$orca" tab profile list --json | "$NODE" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).result.profiles.find(p=>p.label==="postiz130"&&p.scope==="isolated")?.id??""))')
  [ -n "$profile" ] || profile=$("$orca" tab profile create --label postiz130 --scope isolated --json | field id)
  page=$("$orca" tab create --url "http://$SITE:$WEB/auth/login" --profile "$profile" --json | field browserPageId); echo "$page" >"$D/run/orca-page"
  # The isolated profile may still be signed in from an earlier run.
  "$orca" wait --page "$page" --fn "!location.pathname.startsWith('/auth')||!!document.querySelector('input[type=password]')" --timeout 60000 --json >/dev/null
  if "$orca" eval --page "$page" --expression "location.pathname.startsWith('/auth')" --json | grep -q '"result": *"*true'; then
    printf pilot@example.com | "$orca" fill --page "$page" --selector 'input[type=email]' --value-stdin --json >/dev/null
    tr -d '\n' <"$D/secrets/login" | "$orca" fill --page "$page" --selector 'input[type=password]' --value-stdin --json >/dev/null
    "$orca" click --page "$page" --selector 'button[type=submit]' --json >/dev/null
    "$orca" wait --page "$page" --fn "!location.pathname.startsWith('/auth')" --timeout 60000 --json >/dev/null
  fi
  "$orca" goto --page "$page" --url "http://$SITE:$WEB/harness724" --json >/dev/null
  "$orca" wait --page "$page" --text "Managed accounts" --timeout 60000 --json >/dev/null && echo "The panel is open in Orca, page $page"
}

case "${1:-}" in up) up "${2:-}";; connect) busy $PG && busy $API || { echo "Not running." >&2; exit 1; }; connect "${2:?Give the Instagram name of the test channel}"; echo "Connected to $([ -n "${H724_RIG:-}" ] && echo "the offline rig" || echo "the installed Browser Assistants"). Bridge folder: $bridge";; warm) warm;; open) panel;; down) down;; *) echo "Usage: stack.sh up <instagram name> | connect <instagram name> | open | down" >&2; exit 2;; esac
