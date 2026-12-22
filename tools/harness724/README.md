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

## Managed account inventory

The panel can list the accounts each Chrome profile manages and match them to
brands across platforms. It works in both modes. Offline mode reads fictional
pages. Local mode reads the owner's Chrome under every condition listed in
[Local Mac handoff](#local-mac-handoff). The page recipes have only been tested
with synthetic pages written for this repository. No live site has been read,
so expect to adjust headings and links in `discovery.ts` during a pilot.

### What one refresh does

A refresh covers one platform in one exact profile from `browser_health`. It
opens its own background tab at a fixed address, reads bounded snapshots, and
closes the tab. It never clicks, types, navigates, switches accounts or follows
an address found on a page. Every snapshot must carry the same profile, browser
and connection as the tab, and the expected origin and path. Otherwise its
contents are dropped.

| Platform | Page | What counts as a target | Stable key |
| --- | --- | --- | --- |
| Facebook | `/pages/?category=your_pages` | Page link under "Pages you manage" with page controls below it | Page id, else address name |
| YouTube | `/channel_switcher` | Channel name with its `@handle` line in the switcher | Channel or `pageid` id, else handle |
| LinkedIn | `/feed/`, managed pages section only | Link to a page's admin address | Company id, else address name |
| Instagram | `/` | The site's own `Profile` link | Handle |
| TikTok | `/` | The site's own `Profile` link | Handle |

English and Turkish headings are recognised. Posts, suggestions and followed
pages are left out, and so are entries that cannot be told apart. If Harness
refuses the page while opening it, the panel warns that a tab may still be open. Long text is
read in up to four segments. Facebook and YouTube lists are scrolled at most ten times,
only when Harness reports `etkileşim` for the profile. The whole read stops after
90 seconds. An open Harness call can add up to 75 seconds, and closing the tab another 75.

### Counts and gaps

`COMPLETE` means the page stated a total and exactly that many targets were
read. Everything else is `PARTIAL` with its reasons, or `BLOCKED` when no list
or no entry could be read. YouTube states no total, so its list is `PARTIAL` even if every
channel was read. LinkedIn shows a collapsed list, for example 4 of 20, and the other 16
stay unread. Instagram and TikTok show only the signed-in account because the
switcher is closed. Login, verification, missing permission and Harness site
rules each have their own message. Sign in or complete a verification yourself
in Chrome, then refresh.

### Stored data

The inventory lives in the same private ledger file. Rows are separated by
organization, profile, platform, parent and target. The parent is a digest of the
Chrome installation id, because Harness does not report who is signed in. Only
names, public handles, ids, times, counts and gap codes are kept. Page text and
snapshots are never stored. A target missing from the latest read is marked and
kept. A list older than 24 hours, or one whose last refresh was blocked, is out of
date and must be refreshed before anyone decides on it.

### Brands and drafts

Names are compared without case, accents, spaces or the ı/i difference. A
suggestion states its reason: same name, alias, same handle, extra words such
as `Resmi` or `TR`, or similar spelling. Names with different numbers are never
similar. Suggestions are never applied automatically. An operator confirms or
rejects each one. Equal names on one platform, two brands that fit equally well,
and a second account of a brand on the same platform also need the
`I compared the id` tick.

A draft can be given a confirmed, current target on its own platform. A Postiz
channel with a different LinkedIn or YouTube id, or a different handle, is refused.
Facebook can show another id than the one Postiz stores, so a different Facebook
id counts as not comparable. When Postiz cannot
compare them, the panel says so. The saved target is marked as not authorized,
does not change the handoff above, opens no page and sends nothing.

| Route | Purpose |
| --- | --- |
| `GET /harness724/inventory` | Lists, counts, gaps, brands and saved draft targets |
| `POST /harness724/inventory/refresh` | `{profile, platform}` |
| `POST /harness724/inventory/brands` | `{name, aliases}` |
| `POST /harness724/inventory/decide` | `{key, brand, decision, checked}` |
| `POST /harness724/:id/target` | `{key, revision}` |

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
`inventory.test.cjs` covers the inventory routes, the real stdio client and the
rendered panel. `qa/inventory.test.cjs` covers page reading, matching and storage.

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
