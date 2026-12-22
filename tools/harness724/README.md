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
has any value other than `offline` or `local`. The rest of this section covers
`offline`. See [Local Mac handoff](#local-mac-handoff) for `local`.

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
Instagram rehearsal requires one to ten items. A draft without media goes to
human handoff. The local receiver checks the type signature, declared byte count, SHA-256 digest and
20 MiB combined limit. Unknown paths require human
handoff. The backend does not open draft URLs or filesystem media paths.

Media is checked past its signature before a draft is reserved. PNG and JPEG
files are decoded in full. MP4 files need complete boxes, one index, and a video
track whose chunks all point into media data. Fragmented MP4 is refused. Video
frames are not decoded, so a file with damaged frames can still pass.

Transfer progress is committed to the ledger once per MiB and at the end of each
file. On the development machine a 512 KiB rehearsal took 95.6 s with the earlier
256-byte commits and about 0.08 s now. A 20,000 KiB rehearsal took 0.43 s.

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

Offline mode stops at offline acceptance. It does not start the installed
Harness gateway, access Chrome profiles or social sites, or send a publication.
The live provider identity, permitted upload mechanism, and independently
retrieved provider receipt still need owner-approved pilot acceptance. Fixture
identity and receipt fields are supplied by the synthetic provider and cannot
serve as evidence from a live provider.

## Local Mac handoff

`local` mode opens the provider page in the owner's own Chrome and prepares
the selected media for the person to attach. It has been tested only with a
synthetic gateway. No live pilot has run, and using it needs the owner's go-ahead.

The Postiz backend must run on the same Mac as the installed Harness, as the
same desktop user. Add these settings to the ones above, with the mode changed:

```sh
umask 077
mkdir /absolute/path/to/private-handoff
export POSTIZ_HARNESS724_MODE=local
export POSTIZ_HARNESS724_OWNER=<Postiz user id>
export POSTIZ_HARNESS724_HANDOFF=/absolute/path/to/private-handoff
export POSTIZ_HARNESS724_NODE=/absolute/path/to/node24
```

Harness needs Node 24 or later and Postiz pins Node 22. `POSTIZ_HARNESS724_NODE`
selects the Node binary for the Harness client. Without it the backend's own Node is used.

Every request must come from the named owner, who must be a superadmin of the
organization, over a direct loopback connection on macOS. Impersonated and
proxied requests are refused. The handoff directory must belong to the backend
user with no group or other access.

1. The panel lists the exact names from `browser_health.profiles`. Nothing is opened.
2. The owner picks one local file per media item in the draft and puts them in
   order. PNG, JPEG and MP4 files up to 256 MiB are accepted. TikTok takes one MP4.
3. The page computes each SHA-256 and sends the bytes over loopback. The
   backend measures type signature, size and digest, and only then gives the
   file its final name. It measures the stored files again before the browser step.
4. The draft is reserved. The backend then calls `browser_new_tab` for the fixed
   Instagram or TikTok address and `browser_get_state` to check profile,
   connection, tab and origin. It calls no other tool and reads no page content.
5. The panel shows the file paths. Harness cannot fill file inputs, so the
   owner attaches the files, enters the caption, checks the account and posts by hand.

The backend starts the existing `server/stdio.mjs` client. That client reads its
own private client file. The child process gets `HOME`, `LOGNAME`, `PATH`, `SHELL`,
`TERM` and `USER`, and no Postiz settings or integration tokens.
The Harness site policy stays in charge, and a refusal ends the run.

### What is not verified

Harness does not report which account is signed in, whether a file was
attached, or the address of a published post. Postiz has no independent trusted
source for these in this mode. The panel always shows account, attached media
and permalink as `UNVERIFIED`, and no local run can become verified. Fields with
such names in a Harness reply are ignored. Synthetic receipts live in separate
tables and `Review evidence` does not exist in local mode. The digest check
proves that the backend holds the bytes the owner selected. It does not prove
they are the same media as in the Postiz draft.

### Reservations and retained files

A local run is never repeated automatically. If the tab call fails after the reservation, the
result stays `TAB_OUTCOME_UNCERTAIN` and the owner checks Chrome. Posting by hand
does not update the Postiz draft, so the owner must make sure it is not also scheduled.

Postiz never deletes staged media. Each draft has its own folder, limited to 20
files including interrupted `.part` files. Remove folders by hand after
posting. The same picture cannot be staged twice in one draft.

## Resetting a handoff

`Reset this draft` frees a draft after an operator has reviewed its outcome and
ticked the confirmation. The request names the reviewed outcome and is refused
if the stored one differs. The old row stays in the ledger under an archive key
with the time and operator id.

| Mode | Can be reset | Never reset |
| --- | --- | --- |
| Offline | `HANDOFF` with no bytes transferred and no receipt | `REVIEW`, `VERIFIED_SYNTHETIC` |
| Local | `SITE_POLICY_DENIED`, `TAB_UNVERIFIED` | `TAB_OUTCOME_UNCERTAIN`, `NATIVE_FILE_REQUIRED` |

`NATIVE_FILE_REQUIRED` is excluded because the operator already has the files and
may have posted them. File paths appear only for that outcome.

## Offline verification

```sh
pnpm exec tsc -p tools/harness724/tsconfig.json --noEmit
bash tools/harness724/test-offline.sh
bash tools/harness724/qa/run.sh
node tools/harness724/contract.mjs "$POSTIZ_HARNESS724_SCHEMA_ROOT"
git log --oneline a8de3e4..HEAD
```

The offline suite exercises HTTP routing and authorization decisions with
synthetic request context and a Prisma fixture, static rendering of the Next
page, real MCP schemas, exact profile switching, binding failures, upload
integrity, durable idempotency, ambiguous outcomes and receipt mismatches. It
does not exercise the full Postiz sign-in flow or a PostgreSQL instance. The
local suite starts the real Harness stdio client against a synthetic loopback
gateway with an isolated home directory, and simulates only the macOS check. The
runner leaves temporary build and ledger files in the OS temporary directory.

`qa/` is an independent suite. It blocks non-loopback connections and covers
process races, a killed transfer, tenant isolation, damaged media and resets.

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
