# Preview 1.3.0 bridge contract, version 1

The panel backend writes a job folder. A CLI that the Mac owner starts (`bridge.mjs`) runs the job
through Browser Assistants 1.3.0 and writes back one status file. The two share only this folder:
no port, no token and no tool names. The panel can ask for one thing: show these files in the
Instagram composer of this account, then discard them.

There is no way to ask for Next, Share, scheduling, saving a draft, typing, another site or an address.

## Folder

`POSTIZ_HARNESS724_PREVIEW130_DIR` is an absolute path on the owner's Mac, used by both sides. It must
be a real folder (no symlink) of the same Mac user with mode `0700`. Files are `0600`, folders `0700`.

| Path | Written by | Meaning |
| --- | --- | --- |
| `<job>/files/<name>` | panel | The one or two files |
| `<job>/request.json` | panel, once | Written last: write `request.json.tmp`, then rename. Never changed afterwards |
| `<job>/cancel` | panel, optional | An empty file asks the bridge to stop, discard and end the permission |
| `<job>/claim` | bridge only | Marks the job as taken. The panel ignores it |
| `<job>/status.json` | bridge only | Replaced by rename, so a read is always complete |
| `bridge.json` | bridge only | `{version, state: "READY" \| "BUSY" \| "STOPPED", mock, job, updatedAt}`, renewed every 5 s |

`<job>` is a new lowercase UUID v4 from the panel. Other names are ignored. A job runs at most once.
A new attempt is always a new job. The bridge deletes nothing. The panel decides when to remove old jobs.

## request.json

All fields are required except `colors`. Any other field is refused. At most 16 KiB.

```json
{
  "version": 1,
  "job": "3f0c1f2e-6f0e-4c39-9d0e-0b7a3f6f2a11",
  "createdAt": "2026-12-23T10:00:00.000Z",
  "platform": "instagram",
  "profile": "Test",
  "account": "kurgu.kahve",
  "files": [
    { "name": "photo-1.png", "type": "image/png", "size": 1234, "sha256": "<64 hex>" },
    { "name": "clip-1.mp4", "type": "video/mp4", "size": 56789, "sha256": "<64 hex>", "colors": ["#209f40", "#2040c0"] }
  ]
}
```

| Field | Rule |
| --- | --- |
| `createdAt` | ISO time. A job not picked up within 10 minutes is refused (`REQUEST_EXPIRED`) |
| `profile` | Exact Chrome profile name, 1–60 characters |
| `account` | Exact lowercase Instagram name without `@`, `^[a-z0-9_](?:[a-z0-9_.]{0,28}[a-z0-9_])?$` |
| `files` | One PNG, one MP4, or one of each. Together at most 5 MiB. They run in this order |
| `files[].name` | `^[A-Za-z0-9][A-Za-z0-9_-]*\.(png\|mp4)$`, at most 100 characters, extension matches `type` |
| `files[].colors` | MP4 only: 2–4 clearly different `#rrggbb` colours that are known to appear in the clip |

The backend must have the owner's confirmation of the account before it writes the request.
Do not put a session, cookie, token, caption or draft text in the folder.

## status.json

Until the file exists, show the job as waiting for the bridge. If `bridge.json` is missing, `STOPPED`
or older than 20 s, the bridge is not running.

```json
{
  "version": 1, "job": "…", "seq": 9, "mock": false,
  "createdAt": "…", "updatedAt": "…",
  "state": "SHOWING", "file": 0, "until": "2026-12-23T10:03:20.000Z",
  "outcome": null, "reason": null,
  "files": [{ "name": "photo-1.png", "type": "image/png", "attached": "YES", "preview": "SHOWN",
              "notice": null, "playback": null, "playbackReason": null, "discarded": "NO" }],
  "cleanup": { "tabs": "OPEN", "lease": "OPEN" }
}
```

`seq` only grows. `updatedAt` is renewed at least every 5 s until `DONE`. `file` is the index of the
file being worked on, or `null`. `until` is the end of the current wait, or `null`.

| `state` | Meaning for the owner |
| --- | --- |
| `STARTING` | Files and the Harness connection are being checked |
| `CHECKING_ACCOUNT` | The signed-in Instagram account is being read |
| `AWAITING_APPROVAL` | The owner must approve in Terminal until `until`. The bridge's own window shows the command |
| `OPENING` | A new background tab and its composer are being opened |
| `ATTACHING` | The file is being given to the page, once |
| `AWAITING_TAB` | MP4 only: the owner must bring the Instagram tab to the front until `until` |
| `SHOWING` | The preview is open in Chrome until `until` |
| `DISCARDING` | The composer is being discarded and its tab closed |
| `CLEANING` | Remaining tabs are closed, the permission is ended and that is checked |
| `DONE` | Final. `outcome` is set and the file does not change again |

| `outcome` | Meaning |
| --- | --- |
| `PREVIEWED` | Every file was attached once and its preview seen, then discarded. All own tabs are closed and the end of the permission is verified |
| `REFUSED` | Stopped before any file reached the page. Correct the cause and create a new job |
| `CANCELLED` | Stopped by `cancel` or Ctrl+C, and cleaned up. `files` shows what had been attached |
| `REVIEW` | A file reached or may have reached the page without full proof, or the cleanup is not verified. The owner looks at Chrome first. Never create the next job automatically |

| Field | Values |
| --- | --- |
| `attached` | `NO`, `YES`, `UNCERTAIN` |
| `preview` | `NOT_SEEN`, `SHOWN` (the crop step is open with the right account) |
| `notice` | MP4 only: `absent`, `confirmed`, `still_open`. The one Reels notice `browser_preview_video` may confirm |
| `playback` | MP4 only: `PROVEN` (time, frames and all `colors`), `MOVING` (time and frames only), `NOT_PROVEN` |
| `playbackReason` | Harness reason for a playback that is not `PROVEN`, for example `tab_hidden` |
| `discarded` | `NO`, `CONFIRMED` (discarded in the composer and seen gone), `TAB_CLOSED` (only the tab was closed) |
| `cleanup.tabs` | `NONE`, `OPEN`, `CLOSED`, `UNVERIFIED` |
| `cleanup.lease` | `NOT_REQUESTED`, `OPEN`, `ENDED` (verified), `UNVERIFIED` |

Show `cleanup.lease: "UNVERIFIED"` prominently. The owner can check and end a permission without a
password: `browser-assistants upload-lease status` and `browser-assistants upload-lease revoke`.
A permission also ends by itself after 10 minutes.

## Reasons

`reason` is `null` only for `PREVIEWED`. It matches `^[A-Z][A-Z0-9_]{2,60}$`. Show an unknown code as it is.

| Before a file is given (`REFUSED`) | |
| --- | --- |
| `REQUEST_INVALID`, `REQUEST_EXPIRED`, `FILE_INVALID` | Wrong request, too old, or the file differs from the request |
| `HARNESS_UNAVAILABLE`, `HARNESS_VERSION` | No connection, or gateway or extension is not 1.3.0. The extension must be reloaded by hand after an update |
| `PROFILE_NOT_LISTED`, `PROFILE_READ_ONLY` | The Chrome profile is not connected, or the site policy forbids it |
| `FOREGROUND_UNAVAILABLE` | Only with `--foreground`: macOS could not find the bridge's own tab in Chrome or may not control Chrome |
| `LOGIN_REQUIRED`, `IDENTITY_UNKNOWN`, `IDENTITY_MISMATCH` | The signed-in account is missing, unclear or another one |
| `APPROVAL_NOT_GIVEN`, `APPROVAL_SCOPE`, `LEASE_BUSY` | Not approved in 3 minutes or refused, scope differs, another permission is open |
| `TARGET_PAGE_MISMATCH`, `COMPOSER_BLOCKED`, `COMPOSER_UNKNOWN`, `OTHER_FILE_FIELD`, `FILE_INPUT_UNKNOWN` | The page is not the expected one |

| Usually after a file was given (`REVIEW`) | |
| --- | --- |
| `UPLOAD_UNCERTAIN` | No clear answer. It is never repeated |
| `PREVIEW_UNVERIFIED`, `PLAYBACK_NOT_PROVEN` | The preview or the playing video could not be proven |
| `DISCARD_UNVERIFIED`, `TAB_LEFT_OPEN`, `LEASE_END_UNVERIFIED` | The cleanup could not be proven |
| `BRIDGE_STOPPED` | The bridge was killed. What the cleanup still proved is in `cleanup` |

`CANCELLED_BY_PANEL` and `CANCELLED_BY_OWNER` belong to `CANCELLED`. Codes from Harness itself, such as
`DOMAIN_DENIED`, `ACCOUNT_NOT_VERIFIED` or `PREVIEW_ONLY`, are passed on without their message.

The status never contains page text, addresses, screenshots, tab or session ids, digests or paths.

## Owner side

```sh
mkdir -p -m 700 "$POSTIZ_HARNESS724_PREVIEW130_DIR"
node tools/harness724/preview130/bridge.mjs watch --dir "$POSTIZ_HARNESS724_PREVIEW130_DIR" \
  --session-script <Browser Assistants 1.3.0 checkout>/scripts/preview-session.mjs
```

Needs Node 24.2 or later. `run <job>` handles one job instead. `--look` sets how long a preview stays
open (0–120 s, default 20). The installed 1.3.0 app does **not** contain `preview-session.mjs`, so the
reviewed copy has to be named. Only the released version is accepted (SHA-256 in `session.mjs`).

With `--foreground` the bridge itself brings the tab of an MP4 to the front, see below. Without it the owner does.

1. The bridge reads the account from a fresh Instagram settings page, before it asks for anything.
2. It asks Harness for the 10-minute permission for exactly this profile, account and these files, and
   prints the `sudo browser-assistants upload-lease approve …` command. The owner runs it in another
   Terminal window. The bridge never runs `sudo`.
3. For each file it reads the account again, opens the composer in a new background tab, gives the file
   once and looks for the crop step. For an MP4 it calls `browser_preview_video`. Harness itself presses
   "Tamam" on the exact Reels notice, at most once, and checks the account link when it takes the file.
4. It discards the composer, closes the tab, ends the permission and asks Harness again whether it is over.

Step 4 runs after every outcome, a cancel, Ctrl+C and a closed Terminal window. If the bridge is killed,
a small guard process does it. If both are gone, the closed connection ends the permission within
Harness, at the latest after 10 minutes, and the next `watch` marks the job as `BRIDGE_STOPPED`.
An open permission of another session is never ended.

### `--foreground`

Harness 1.3.0 opens every tab in the background, also with `active: true`, unless the owner changes a setting for all
tabs. This option leaves that setting alone. macOS shows the one tab through Chrome's own AppleScript commands
(`foreground.applescript`): it makes the tab active, brings its window to the front and activates Chrome. It runs nothing in
a page, presses no key and opens, closes or reloads nothing.

- **Before the permission is asked for** the bridge lets macOS look for the settings tab it just opened, by its exact number
  and address. If that fails, or macOS does not allow it, the job ends as `REFUSED` with `FOREGROUND_UNAVAILABLE`.
- **Before the tab is shown** Harness has to confirm: the permission is active and has our request id, profile, site and account;
  the crop step is open under that account; the tab is ours, in this profile and connection, on the Instagram home page. macOS
  then needs exactly one tab with that number and the same address.
- **Once for each video**, whatever the answer. If it does not work, or the owner goes to another tab, the state becomes
  `AWAITING_TAB` as without the option. The proof stays the same: visible tab, time, frames and colours, measured by Harness.
- The first time, macOS may ask whether the program that runs the bridge may control Google Chrome. Only the owner can answer.

## Mock for the panel side

```sh
node tools/harness724/preview130/bridge.mjs mock --dir <private folder> [--scenario <name>] [--pace <ms>]
node tools/harness724/preview130/bridge.mjs mock --list
```

The same bridge with a fictional Instagram in memory. It needs no Harness, Chrome, approval or network,
approves by itself and sets `mock: true`. `ipc.mjs` has a reference for the panel side: `createJob`,
`readStatus`, `readBridge` and `cancelJob`.

## Tests

```sh
node --test tools/harness724/preview130/bridge.test.mjs tools/harness724/preview130/foreground.test.mjs
POSTIZ_HARNESS724_SCHEMA_ROOT=<1.3.0 checkout with node_modules> node --test tools/harness724/preview130/real.test.mjs
```

The second one uses the real session script, stdio client, gateway, owner command and page script in a
private copy. jsdom stands in for Chrome, playback is simulated and the test user approves instead of root.

## Limits

- Tried on real Instagram twice, on 23 December 2026, with one account and a Turkish page. Other layouts and languages are not proven.
- Instagram can read or send a file from the moment it is attached, also if it is discarded afterwards.
- An MP4 is shown only while its tab is in front. Without `--foreground` the bridge never brings a tab to the front.
- Without `colors` a playing clip is only `MOVING`: some video moved, not proven to be this one.
- The panel gets no picture of the preview. The owner looks at the tab in Chrome.
- Panel backend and bridge must run as the same Mac user on the same Mac. Other processes of that user
  can write jobs too, but every job still needs the owner's approval in Terminal.
- PNG and MP4 only, one of each, together 5 MiB. Instagram only.

## Version 2: the last screen before publishing

Shows one filled-in post on the last screen of Instagram, Facebook, LinkedIn, X, YouTube or TikTok and closes it again. **Offline only so far:** outside
`mock` the bridge refuses every such job with `FINAL_NOT_PERMITTED` before a session is started, unless it runs with `--pilot`. Then text alone is possible, each job
needs the owner's own approval, and a file is refused with `MEDIA_PILOT_CLOSED`, see [../pilot/README.md](../pilot/README.md). Version 1 is unchanged.

`request.json` has `version: 2`, one of the six platforms, at most one file and four more required fields: `text`, `title` (YouTube, else `""`), `label` (the
channel's name in Postiz) and `kids` (YouTube's declaration, else `null`). `status.json` gets `final`: `text` (`NO`, `YES`, `UNCERTAIN`), `screen` (`NOT_SEEN`,
`SHOWN`) and `draft` (`NONE`, `POSSIBLE`: the site may keep an automatic draft). The state `WRITING` is new. The text never comes back in a status.

- `adapters.mjs` maps each platform to the `prepare(driver, input)` of a team in `../platforms/`. A platform without one ends as `ADAPTER_REQUIRED`.
- `final.mjs` is the driver and holds the **publish lock**. It refuses names that publish, schedule or save (`PUBLISH_LOCKED`), presses only what it saw in the last
  snapshot of the job's own tab, opens only the adapter's sites, writes only the text of the request and gives each file once. Keys, scripts and coordinates do not exist there.
  It also wants to see the approved account on a page itself before it gives file or text (`ACCOUNT_LOCKED`). One refused press ends the job, whatever the adapter reports. The lock reads accessible names in Turkish and English, so another language needs its own words first.
- An adapter's `READY` is not enough: the driver looks for the publishing button and the text itself.
- `mock` runs the real adapters against the fictional sites of the teams. That proves the way there, not the real sites.

On the server `POST /harness724/final724` plans up to six targets for now or a time (30 days ahead at most). The jobs are in `final724/jobs.sqlite` in the hand-off folder, or in
`final724.test` while the test composer is set, and never in Postiz's posts, queue or workflows. A job starts at most once. It waits while the Mac is away, expires 15 minutes after its
time, and an unclear start becomes `REVIEW`. While `PZ724_DELIVERY` is set, `PostsService` refuses to queue any post, also from the public API, agents and autopost.
In `cloud.json` and `link.json` a channel for another platform needs `"platform"`, with the handle (X, TikTok) or Postiz's own id (Facebook, LinkedIn, YouTube) as `account`.
