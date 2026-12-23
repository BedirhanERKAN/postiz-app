# Cloud link, version 1

Lets the owner's Postiz on a server ask for the same preview as [preview130](../preview130/CONTRACT.md) on the owner's Mac.
Off by default. `offline` and `local` mode are unchanged: local mode still needs macOS and a direct loopback request.

**State: tested offline only. No real SSH connection, server, Chrome or Instagram has been used with it.**

```
cloud: panel API ── private folder ── end.mjs  <══ SSH, opened by the Mac ══  link.mjs ── private folder ── bridge.mjs ── Chrome :Mac
```

- The Mac opens the only connection. It listens on no port, and the server cannot reach it.
- The link only moves files and states. The unchanged bridge reads the signed-in account, asks for the permission, shows the
  preview, discards it and ends the permission. Only the owner approves, in Terminal on the Mac, for each job.
- No cookie, browser session, Postiz token, Harness key or tab address crosses the link, in either direction.

## What each side checks

| Where | Check |
| --- | --- |
| Backend, mode `cloud` | The one named owner, `SUPERADMIN`, no impersonation. Only the three `preview130` routes exist, all others answer 404 |
| Backend | The channel is active Instagram. Its name in Postiz, the requested `handle:` target and the owner's list agree exactly |
| Backend | Signs owner, organization, channel, profile, account, file names, sizes, SHA-256 and an end two minutes later (Ed25519) |
| Mac link | Signature, link name, owner, end, exact channel, profile and account in its own list, then size and SHA-256 of each file |
| Mac link | A job number is used once. Its folder stays, so a repeated job is `REQUEST_REPLAYED` |
| Bridge | Everything from preview130, first of all a fresh reading of the signed-in Instagram account |

Postiz's channel name comes from its own database. It can be old, so it is only the expectation. The reading on the Mac decides.

## Questions on the wire

One JSON object per line. The Mac asks, the cloud answers, one at a time, at most 64 KiB up and 8 MiB down, 20 s for each answer.

| Question | Answer |
| --- | --- |
| `hello` | `{version, link}` |
| `next {bridge}` | `{job: null}` or `{job, sealed}`. A job is handed out once, and only while the bridge is `READY` |
| `file {job, name}` | `{data}`, base64, only a file of a job that was handed out |
| `status {job, status, bridge}` | `{cancel}`. A final status never changes again |

There is no question for an address, command, path, tool, click, text, `Next`, draft or post.
Only known words, codes, numbers and times of a status leave the Mac.

## Lost connection

The link writes `cancel` for its open job as soon as it notices, at the latest after 20 s without an answer. The bridge then
discards the preview, closes its tabs and ends the permission. After reconnecting, the link reports the result and does not
continue the job. A job lost before it arrived is never sent again and blocks new ones for up to 10 minutes.

New reasons, all before a file is given: `SIGNATURE_INVALID`, `OWNER_MISMATCH`, `TARGET_NOT_ALLOWED`, `REQUEST_REPLAYED`, `LINK_LOST`, `JOB_NOT_WRITTEN`.
`<dir>/cloud-link.jsonl` on the Mac records time, event, job number and code, no account, file name or key.

## Setup, only after the owner's separate approval

Server, as the user that runs the backend (both read each other's `0600` files):

```sh
node tools/harness724/cloud-link/end.mjs keygen --key /private/folder/preview.pem   # prints the public key
```

`cloud.json`, mode 0600: `{"version":1,"link":"pilot","key":"/private/folder/preview.pem","channels":[{"integration":"<Postiz channel id>","profile":"<Chrome profile>","account":"<instagram name>"}]}`

```sh
POSTIZ_HARNESS724_MODE=cloud
POSTIZ_HARNESS724_OWNER=<Postiz user id>
POSTIZ_HARNESS724_CLOUD_LINK=/private/folder/cloud.json
POSTIZ_HARNESS724_LEDGER, POSTIZ_HARNESS724_HANDOFF, POSTIZ_HARNESS724_PREVIEW130_DIR   # as in local mode, folders 0700
```

`authorized_keys`, one line for a new key that is used for nothing else:

```
restrict,command="/path/to/node /path/to/tools/harness724/cloud-link/end.mjs serve --link pilot --dir /private/folder/preview130" ssh-ed25519 AAAA...
```

Mac, `link.json`, mode 0600. `dir` is a new private folder, not the one of a local panel:

```json
{ "version": 1, "link": "pilot", "dir": "/Users/me/private/cloud-previews", "operator": "<Postiz user id>", "key": "<public key from keygen>",
  "channels": [{ "integration": "<Postiz channel id>", "profile": "<Chrome profile>", "account": "<instagram name>" }],
  "ssh": { "host": "server.example", "port": 22, "user": "postiz", "identity": "/Users/me/.ssh/preview130", "knownHosts": "/Users/me/private/known_hosts" } }
```

The key has no passphrase prompt (`BatchMode`), so it is protected only by the Mac account and by the forced command. `knownHosts`
must hold the server's key, compared by the owner beforehand. An unknown or changed one is refused.

```sh
node tools/harness724/cloud-link/link.mjs check --config /private/link.json    # reads the file only
node tools/harness724/preview130/bridge.mjs watch --dir <dir> --session-script <reviewed copy>
node tools/harness724/cloud-link/link.mjs run --config /private/link.json      # in a second window, Ctrl+C ends it
```

- **Pause:** Ctrl+C. Nothing starts by itself.
- **New signing key:** `keygen` with a new file name, change `key` in both files, restart both. Older jobs are then refused.
- **End the pairing:** take the line out of `authorized_keys` and set the mode back.

## Limits

- **The panel page is not connected yet.** It loads the inventory, which this mode does not have. Only the API works.
- A server that is taken over can sign jobs. It can then show the owner approval requests for the listed accounts with files of its
  choice, but not approve them. The owner compares account and files before every approval.
- If `link.mjs` itself is killed (`kill -9`), nobody writes `cancel` until it is started again. The bridge still ends the preview
  after its normal time, and the permission ends after at most 10 minutes.
- Postiz in a container needs the folder, the key and `end.mjs` under the same user id as its backend. Not tried.
- Media stays in the private folders on both sides. Nothing is deleted.
- Some notices still say "this Mac" where the owner's Mac is meant.
- Instagram only, one PNG and one MP4, 5 MiB, one job at a time, as in preview130.
