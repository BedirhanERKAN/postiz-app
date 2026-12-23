# Postiz Cloud staging — 2026-12-23

This is a pre-cutover production build for an isolated test tenant. The primary service remains on the Mac. See #1, #7–#11.

## Boundaries

- Bind to loopback only. Forward ports 4834 and 3834 over a dedicated authenticated SSH connection. Do not expose the API, database or inspector to the Internet.
- Use http://postizcloud.localhost:4834/auth/login. The old local hostname shares cookies across ports, so a different host is intentional. Confirm the browser resolves the name to loopback.
- Keep registration disabled after private initialization. Keep credentials, logs, media, backups, keys, client state and browser profiles outside source control. Never copy a signed-in browser to Cloud.
- Use separate PostgreSQL, Redis and Temporal data. No orchestrator, cron, delivery workers or imported queue. The rehearsal uses a standalone Temporal development server with persistence; replace it before production cutover.
- Browser Assistants runs only on the Mac. Cloud rehearsal uses offline mode. Do not enable remote jobs before owner binding, timeouts, replay protection, cancellation and cleanup have been tested. Retain the local approval and account checks.

## Build in a new checkout

Use Node 24 and pnpm 10.6.1 with the committed lockfile. Pin the revision. Provision independent database and Redis credentials, JWT secret, local upload directories and a dedicated Temporal address. Use the same public URLs at build and runtime.

```sh
export FRONTEND_URL=http://postizcloud.localhost:4834
export NEXT_PUBLIC_BACKEND_URL=http://postizcloud.localhost:3834
export BACKEND_INTERNAL_URL=http://127.0.0.1:3834
export NEXT_TELEMETRY_DISABLED=1 IS_GENERAL=true STORAGE_PROVIDER=local NEXT_PUBLIC_UPLOAD_DIRECTORY=/uploads
pnpm install --frozen-lockfile --ignore-scripts
pnpm run prisma-generate
export NODE_ENV=production
(cd apps/backend && ../../node_modules/.bin/nest build --path ../../tools/harness724/stack/tsconfig.backend.json)
(cd apps/frontend && ../../node_modules/.bin/next build --webpack)
```

Provision schema only on a new test database. Never run db push on an existing production database. Start the compiled backend under the loopback guard in tools/harness724/stack/guard.cjs with PORT=3834 and DISABLE_REGISTRATION=true. Run next start -H 127.0.0.1 -p 4834 under apps/frontend. Set POSTIZ_HARNESS724_MODE=offline and configure a trusted separate Harness checkout and private ledger per README. Use a disposable local test identity with no social credentials.

## Checks and rollback

Run `node tools/harness724/cloud-smoke.mjs` on the staging host. Verify login, authenticated /harness724, /harness724/inventory and /launches separately. Check registration disabled and origin isolation. Run pg_dump -Fc, restore to a new database with pg_restore --exit-on-error and compare all public table row counts.

The pilot uses five user systemd units with restricted permissions and restart on failure. The enabled web unit pulls in the API and all three data services. A service restart was tested, not a host reboot. The dedicated SSH forward is session-scoped. Before cutover verify boot persistence and reconnect, disk alerts, backup rotation and a production Temporal service. Resolve #7 explicitly and reconcile pending jobs with the owner before activating any worker. Never auto-submit a previous request. Require explicit owner approval to switch traffic or stop the original panel. Until then, rollback is to keep using the original panel and isolate only the candidate. After any writes, reconcile changes before rollback.
