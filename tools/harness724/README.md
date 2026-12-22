# Browser Harness 724 in Postiz

The authenticated Next route is `/harness724`. It lists up to 100 eligible
drafts for the selected organization and uses Postiz's authenticated API to
start a rehearsal, display byte progress and review saved evidence. Only active
organization admins and superadmins can use it. Impersonated sessions are refused.

## Local setup

Use Node 24, the Postiz workspace dependencies and a generated Prisma client.
Use an isolated Postiz development database with synthetic records. The
compatible Harness checkout must already have its locked dependencies installed.
Give the backend these settings in your local environment.

```sh
umask 077
export POSTIZ_HARNESS724_MODE=offline
export POSTIZ_HARNESS724_SCHEMA_ROOT=/absolute/path/to/trusted/Browser-Harness-724
export POSTIZ_HARNESS724_LEDGER=/absolute/path/in/private-directory/runs.sqlite
```

The ledger directory must already exist and be writable. Keep the schema path
operator-controlled because the backend loads its MCP tool module as code.
Distribute the same database file to successive runs of the single local backend
instance by keeping it in a persistent private directory. Keep it outside the
repository and web roots. The feature is unavailable when the mode is unset or
has any value other than `offline`. There is no live mode in this branch.

Seed a standalone `DRAFT` in the test organization with an active
`instagram` or `tiktok` integration and synthetic caption text. Use
`harness724-account-a` as the integration's `internalId` for `Synthetic A`.
Use `harness724-account-b` for `Synthetic B`, which exercises handoff. Create
these integration rows directly in the isolated database through Prisma with
an empty `token` field. The sandbox never uses integration credentials.
Choose `Synthetic A` and an unused draft to rehearse transfer. Choose an A
draft with profile B to exercise account mismatch or a B draft with profile B
to exercise unavailable upload.

The Post `image` column is a JSON string containing an array of media
descriptors. Supported fixture descriptors are
`[{"path":"harness724:pixel.png"}]` and
`[{"path":"harness724:clip.mp4"}]`. TikTok rehearsal requires a single MP4.
Instagram rehearsal also accepts an empty media array with a caption. The local
receiver checks the type signature, declared byte count, SHA-256 digest and
20 MiB combined limit. It does not decode media. Unknown paths require human
handoff. The backend does not open draft URLs or filesystem media paths.

## Evidence and operator handoff

The real Harness MCP tool schemas run in process over the SDK's in-memory
transport with a synthetic browser. Profile switching sends the exact listed
name in each scoped MCP call. The workflow compares the owned tab, connection,
profile, exact target URL and independent fixture account observation before it
begins a transfer. The receive path uses an in-process byte stream and writes a
receipt only after checking the bytes. Its permalinks use the reserved
`harness724.invalid` name.

A durable reservation is unique to the tenant and draft. Concurrent or repeated
requests for the same draft configuration return the stored outcome. A changed
configuration conflicts with the original reservation. Review reads the local
receipt and compares account, post identity, permalink and the content/media
fingerprint. When evidence is absent or mismatched, the result stays in review
and the workflow does not replay the transfer. Preserve that reservation if
the process exits during a run. Handoff asks an operator to resolve capability
or binding problems and leaves all external actions outside the rehearsal.

This branch stops at offline acceptance. It does not start the installed
Harness gateway, access Chrome profiles or social sites, or send a publication.
The live provider identity, permitted upload mechanism, and independently
retrieved provider receipt still need owner-approved pilot acceptance. Fixture
identity and receipt fields are supplied by the synthetic provider and cannot
serve as evidence from a live provider.

## Offline verification

```sh
pnpm exec tsc -p tools/harness724/tsconfig.json --noEmit
bash tools/harness724/test-offline.sh
node tools/harness724/contract.mjs "$POSTIZ_HARNESS724_SCHEMA_ROOT"
git log --oneline a8de3e4..HEAD
```

The offline suite exercises HTTP routing and authorization decisions with
synthetic request context and a Prisma fixture, static rendering of the Next
page, real MCP schemas, exact profile switching, binding failures, upload
integrity, durable idempotency, ambiguous outcomes and receipt mismatches. It
does not exercise the full Postiz sign-in flow or a PostgreSQL instance. The
runner leaves temporary build and ledger files in the OS temporary directory.

The branch starts at `a8de3e4`. Commit `f71a4c3` adds the authenticated
backend, MCP workflow, ledger and initial offline tests. The following
milestone adds the Next route, rendered-page coverage and operator setup.
MultiPost was a design reference only.

## Original standalone rehearsal

Run node --test bridge.test.mjs with Node 24. draft(prisma, route) selects one scoped Postiz draft. Caller must supply authorized account mapping. Run rehearsal(':memory:').run(job, fixture) only with synthetic fixtures. Persistent SQLite records job hashes and states. REVIEW requires reconciliation. AWAITING_APPROVAL is a simulated preflight only.
No live transport, account extraction, uploading, scheduling or submit. verifiedAccount is synthetic. Do not enable a live pilot without owner approval. No profile cookies leave Chrome.
Design reference: https://github.com/leaperone/MultiPost-Extension (no code copied).

Run node contract.mjs /path/to/Browser-Harness-724 with Harness dependencies installed. In-memory MCP transport exercises the real server schemas and routing arguments, with a simulated browser. No social account required.

Local operator preview (Node 24.22+, generated Postiz Prisma client, isolated development database only, existing matching integration):

    echo '{"id":"draft-id","org":"org-id","integration":"integration-id","platform":"instagram","profile":"Example","account":"@example"}' | node preview.mjs

Never expose this operator command as a public route. Profile and account are operator input, not identity proof. Only aggregate lengths and a fingerprint are displayed. No database writes. No scheduler registration. Test with fixtures only before pilot.
