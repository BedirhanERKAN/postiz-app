# Cloud link, version 1

Lets the owner's Postiz on a server ask for the same preview as [preview130](../preview130/CONTRACT.md) on the owner's Mac.
Off by default. `offline` and `local` mode are unchanged: local mode still needs macOS and a direct loopback request.

**State: this version was tested offline. An earlier one (`9a9eb3a`, before the panel page) passed a synthetic test over real SSH with a
simulated browser, see issue #9 of this repository. No real Chrome, Instagram, account or production server has been used with it.**

```
cloud: panel ── API ── private folder ── end.mjs  <══ SSH, opened by the Mac ══  link.mjs ── private folder ── bridge.mjs ── Chrome :Mac
```

- The Mac opens the only connection. It listens on no port, and the server cannot reach it.
- The link only moves files and states. The unchanged bridge reads the signed-in account, asks for the permission, shows the
  preview, discards it and ends the permission. Only the owner approves, in Terminal on the Mac, for each job.
- No cookie, browser session, Postiz token, Harness key or tab address crosses the link, in either direction.

## What each side checks

| Where | Check |
| --- | --- |
| Backend, mode `cloud` | The one named owner, `SUPERADMIN`, no impersonation. Only `GET /harness724` and the three `preview130` routes exist, all others answer 404 |
| Backend | The channel is active Instagram. Its name in Postiz, the requested `handle:` target and the owner's list agree exactly |
| Backend | Signs owner, organization, channel, profile, account, file names, sizes, SHA-256 and an end two minutes later (Ed25519) |
| Mac link | Signature, link name, owner, end, exact channel, profile and account in its own list, then size and SHA-256 of each file |
| Mac link | A job number is used once. Its folder stays, so a repeated job is `REQUEST_REPLAYED` |
| Bridge | Everything from preview130, first of all a fresh reading of the signed-in Instagram account |

The panel page shows only the preview form in this mode. Its choices are the answer of `GET /harness724`: listed channels that are active
Instagram and still carry the listed name, without internal ids or tokens. It does not load Postiz's own `/integrations/list`,
because that route can ask the social sites for missing permissions in the background.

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

| What happened | Reason on the server |
| --- | --- |
| The connection broke or the link was ended, and the link wrote the `cancel` | `LINK_LOST`. The bridge only saw a `cancel`, so its own record on the Mac keeps `CANCELLED_BY_PANEL` |
| The server had asked for the cancel, also if the connection broke after it | `CANCELLED_BY_PANEL` |
| Two minutes without news of the job, and the link is silent too | `LINK_LOST`, decided by the server |
| Two minutes without news of the job, but the link still reports | `BRIDGE_STOPPED` |

New reasons before a file is given: `SIGNATURE_INVALID`, `OWNER_MISMATCH`, `TARGET_NOT_ALLOWED`, `REQUEST_REPLAYED`, `JOB_NOT_WRITTEN`. `LINK_LOST` can come at any time.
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

Try the [rehearsal](#rehearsal-over-real-ssh-with-the-fictional-account) first.

Mac, `link.json`, mode 0600. `dir` is a new private folder, not the one of a local panel:

```json
{ "version": 1, "link": "pilot", "dir": "/Users/me/private/cloud-previews", "operator": "<Postiz user id>", "key": "<public key from keygen>",
  "channels": [{ "integration": "<Postiz channel id>", "profile": "<Chrome profile>", "account": "<instagram name>" }],
  "ssh": { "host": "server.example", "port": 22, "user": "postiz", "identity": "/Users/me/.ssh/preview130", "knownHosts": "/Users/me/private/known_hosts" } }
```

The link offers this one key only. If its file is missing it stops, it never falls back to a key in `~/.ssh`.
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

## Rehearsal over real SSH with the fictional account

Tests the page over a real SSH connection with the restricted key, and nothing else. The server runs `panel.sh cloud`: the real page and routes without a Postiz database,
login or social account. It knows one channel, the fictional `kurgu.kahve` in the fictional profile `Test`, and accepts only a test
bridge. The Mac runs `bridge.mjs mock`. No Chrome, Browser Assistants, `sudo`, upload permission or Instagram is involved.
Use a staging server and a user of its own there, without other rights. Every key below is new and used for nothing else.

**1. Server, as the staging user.** Git, Node 24.2 or later and pnpm 10 are needed. Folder names must not contain spaces.

```sh
git clone --branch feat/postiz130-cloud-link --single-branch https://github.com/BedirhanERKAN/postiz-app.git postiz-rehearsal
cd postiz-rehearsal && pnpm install --frozen-lockfile
POSTIZ_HARNESS724_PANEL_HOME="$HOME/rehearsal-data" POSTIZ_HARNESS724_PANEL_PORT=4744 bash tools/harness724/panel.sh cloud
```

It listens on the server's `127.0.0.1` only and prints a private link, one line of JSON and the start of an `authorized_keys` line. Leave it running.
The private link is the sign-in of this panel. Do not share it.

**2. Mac, a new folder with a new key.** Replace `SERVER` with the server's name.

```sh
D="$HOME/postiz-rehearsal-mac"; mkdir -m 700 "$D" "$D/previews"
ssh-keygen -t ed25519 -N '' -C postiz-rehearsal -f "$D/id"
ssh-keyscan -t ed25519 SERVER > "$D/known_hosts"
ssh-keygen -lf "$D/known_hosts"     # compare with the server's console: ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

Stop if the two fingerprints differ.

**3. Server, second session.** Add one line to `~/.ssh/authorized_keys` of the staging user: the printed `restrict,command="…"`, a space, and
the content of the Mac's `id.pub`.

**4. Mac, the config.** Copy the printed line of JSON, then, with `SERVER` and `STAGING_USER` replaced:

```sh
(umask 077; pbpaste | sed -e "s|\"DIR\"|\"$D/previews\"|" -e 's|"HOST"|"SERVER"|' -e 's|"USER"|"STAGING_USER"|' \
  -e "s|\"IDENTITY\"|\"$D/id\"|" -e "s|\"KNOWN_HOSTS\"|\"$D/known_hosts\"|" > "$D/link.json")
node tools/harness724/cloud-link/link.mjs check --config "$D/link.json"
```

It must print exactly `Allowed: @kurgu.kahve in Chrome profile Test`. Change `"port":22` in the file if the server uses another one.

**5. Mac, the key can do nothing else.** This must not print a user id. No output is right:

```sh
ssh -F /dev/null -o IdentitiesOnly=yes -o IdentityAgent=none -o UserKnownHostsFile="$D/known_hosts" -i "$D/id" STAGING_USER@SERVER id </dev/null
```

**6. Mac, three Terminal windows**, in a checkout of this branch, with `D` set in each:

```sh
node tools/harness724/preview130/bridge.mjs mock --dir "$D/previews" --look 60
node tools/harness724/cloud-link/link.mjs run --config "$D/link.json"          # prints "Connected."
ssh -N -L 4744:127.0.0.1:4744 STAGING_USER@SERVER                              # your usual sign-in to the server, only to see the page
```

**7. Browser.** Open the private link from step 1. The page must say `Test mode`. Use a synthetic picture:

```sh
echo iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgYGAAAAAEAAGjChXjAAAAAElFTkSuQmCC | base64 -d > "$D/photo.png"
```

| Do | Expect |
| --- | --- |
| Preview the picture, wait about a minute | `Image preview: confirmed`, `Nothing was shared`, `Test run without Chrome` |
| Start another one, press Ctrl+C in the link window while the page says `Working in Chrome` | The bridge window ends the job as `CANCELLED_BY_PANEL (tabs CLOSED, permission ENDED)`. Start the link again within two minutes: the page says that the connection to your Mac broke or was ended there |
| Stop the link, wait 20 s, try once more | `Your Mac is not connected`, and no new folder in `previews` |
| Restart the bridge with `--scenario wrong-account`, start the link, try once more | `Refused. No file was given to the site.` |

**8. End.** Ctrl+C in every window and on the server. Take the line out of `authorized_keys`. The files stay until the owner removes them.

Stop at the first unexpected result, and never put a real account, `bridge.mjs watch` or a production server into this rehearsal.

## Limits

- The page was tested in jsdom, not in a browser or in a full Postiz with its own sign-in. `/lite/` does not know this mode.
- A server that is taken over can sign jobs. It can then show the owner approval requests for the listed accounts with files of its
  choice, but not approve them. The owner compares account and files before every approval.
- If `link.mjs` itself is killed (`kill -9`), nobody writes `cancel` until it is started again. The bridge still ends the preview
  after its normal time, and the permission ends after at most 10 minutes.
- Postiz in a container needs the folder, the key and `end.mjs` under the same user id as its backend. Not tried.
- Media stays in the private folders on both sides. Nothing is deleted.
- Instagram only, one PNG and one MP4, 5 MiB, one job at a time, as in preview130.
