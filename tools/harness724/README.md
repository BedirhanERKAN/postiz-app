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
with synthetic pages written for this repository. Three of them follow the page
structure an operator reported from a pilot in December 2026. The corrected
recipes have not been run on a live site.

### What one refresh does

A refresh covers one platform in one exact profile from `browser_health`. It
opens its own background tab at a fixed address, reads bounded snapshots, and
closes the tab. It never clicks, types, navigates, switches accounts or follows
an address found on a page. Every snapshot must carry the same profile, browser
and connection as the tab, the exact origin, and the expected path or the one the
site is known to redirect to. Otherwise its contents are dropped. The one exception to "never clicks" is the
[full LinkedIn list](#full-linkedin-list), which has to be asked for each time.

| Platform | Page | What counts as a target | Stable key |
| --- | --- | --- | --- |
| Facebook | `/pages/?category=your_pages` | Page link under "Pages you manage" with page controls such as `Gönderi oluştur` after it | Page id, else address name |
| YouTube | `/channel_switcher`, redirects to `/account` | Channel name with its `@handle` line in the switcher | Channel or `pageid` id, else handle |
| LinkedIn | `/feed/`, redirects to `/feed/foryou/` | Company link in the `Manage` section, never in the feed | Company id, else address name |
| Instagram | `/` | The site's own `Profile` link | Handle |
| TikTok | `/` | The site's own `Profile` link | Handle |

Facebook's sidebar repeats some managed pages under a numeric address. A managed
entry only takes the link that is followed by its own page controls, so the
shortcut never replaces it. Two ids are never merged because their names agree.
If no link can be tied to an entry, it is left out as ambiguous. Harness does not
report where a link sits. A managed row without a link of its own, directly after an
icon link to another page with the same name, could therefore still get the wrong
id. Compare the id before confirming a brand.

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
stay unread unless the owner asks for the full list. Being listed under `Manage` does not prove a role, so every LinkedIn
read is `PARTIAL` with `ROLE_UNPROVEN` and no admin rights are claimed. Instagram and TikTok show only the signed-in account because the
switcher is closed. Login, verification, missing permission and Harness site
rules each have their own message. Sign in or complete a verification yourself
in Chrome, then refresh.

### Full LinkedIn list

Tick `For the next refresh, press “Show all (20)” once` and refresh LinkedIn. The
reader presses one button, and only if all of this holds:

- the request asked for it, and Harness reports `etkileşim` for the profile
- the `Manage` section ends with exactly `Show all (20)` or `Tümünü göster (20)`.
  Another number or wording is not pressed. The rule is `expand` in `discovery.ts`
- the page has one such button. A link is never pressed

It then reads the dialog, whose text starts with `Yönet (20)` or `Manage (20)`. Below
that title the company names and the `/company/<slug>/` links must follow each other in the
same order, with nothing but notification counts between them. Two companies with the
same name stay apart, and repeated links to one company count once. The dialog is
accepted only with exactly 20 companies that include every entry the section showed.
Otherwise the visible entries are kept with
`EXPAND_UNPROVEN`. An unclear press is not repeated.

### Getting a complete list

No page address is known that shows the full LinkedIn list without a click. The supported read-only sources are the official APIs, each with
the account owner's OAuth consent:

- LinkedIn: [`organizationAcls?q=roleAssignee`](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/organization-access-control-by-role?view=li-lms-2026-04)
  returns organization, role and state in pages. It is also the only source here
  that proves an admin role. Postiz calls its older form when a LinkedIn Page is
  connected, but reads only the first response page.
- Facebook: `/me/accounts`, which Postiz already reads page by page when a channel
  is connected. It returns the Pages shared in the consent dialog.
- YouTube: [`channels.list`](https://developers.google.com/youtube/v3/docs/channels/list)
  with `mine` returns the channels of the authorized identity. `managedByMe` is
  for content partners only.

The inventory does not call these APIs or use Postiz tokens.

### When the tab is lost

If Harness reports that the tab is no longer ours, for example because it was
pinned or moved to another group, the contents are dropped and the tab is left
alone (`TAB_NOT_OWNED`). After a browser or connection mismatch the tab is closed
only if `browser_get_state` shows the same browser and ownership. If opening the
tab gave no clear answer, only tabs owned by this one session are closed.
Anything that could not be confirmed as closed is reported as `TAB_NOT_CLOSED`.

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
| `POST /harness724/inventory/refresh` | `{profile, platform, expand}`, where `expand` is optional |
| `POST /harness724/compose` | `{key, target, checked, files}`, local mode only |
| `POST /harness724/compose/preview` | `{profile, platform, handle, checked, files}`, local mode only |
| `POST /harness724/compose/clear` | `{id, reviewed}`, local mode only |
| `POST /harness724/inventory/brands` | `{name, aliases}` |
| `POST /harness724/inventory/decide` | `{key, brand, decision, checked}` |
| `POST /harness724/:id/target` | `{key, revision}` |

## Instagram preview before sharing

`Preview a file before sharing` puts one image or MP4 into the real Instagram composer and
stops at the first preview, the crop step. It works in local mode only. It never presses
`Next`, `Share` or `Save draft`, types nothing and never switches accounts. It has been
tested with a fictional page only, so the first use on the real site is a pilot.

The owner selects a Chrome profile, types the exact account name, chooses one file and
ticks the confirmation. No account name is stored in the code. Then:

1. A background tab opens `/accounts/edit/`. The page's own `Profile` link must lead to the
   typed account. The tab is closed. Nothing is ever given to the profile picture field there.
2. Another tab opens the home page, where the same link is checked again.
3. `Create` is pressed once and, if the menu appears, `Post` once. Each must be the only
   such control. Turkish and English names are known.
4. The dialog must be `Create new post` or `Yeni gönderi oluştur`. Its file field must take
   pictures and videos and be the only file field on the whole page in two looks. The page
   must have had none before step 3 (`OTHER_FILE_FIELD`), so a chat field cannot get the file.
5. The account is checked beside the dialog. If the dialog hides the link,
   `/accounts/edit/` is loaded and checked again just before the file is given.
6. After the upload call the dialog must show `Crop` or `Kırp` with `Next` or `İleri`. The tab
   stays open for the owner. Any other result is `PREVIEW_UNVERIFIED` or `UPLOAD_UNCERTAIN`.

Harness gives the file to Instagram's page, and the page can read or send it from that
moment. No network request is watched, so this does not prove that nothing left the Mac
before sharing. Use a file that may become known. Afterwards close the composer yourself
and choose `Discard`, not `Save draft`.

## Preview for a Postiz channel with Browser Assistants 1.3.0

`Preview a post for a Postiz channel` shows one PNG, one MP4 or both for one Instagram channel,
checks what the page shows and discards it again. It needs no permanent upload rule: the owner
approves each preview, for this account and these files only, and that permission ends after the
preview or after 10 minutes. There is no way from here to `Next`, a draft, a schedule or a post.

```
panel ── backend ── private folder ── bridge.mjs (owner's Terminal) ── Browser Assistants 1.3.0 ── Chrome
```

The backend starts nothing and cannot approve anything. It writes a job, and the bridge that the owner
started picks it up. Both must run as the same Mac user. The files between them, every state and every
reason are in [preview130/CONTRACT.md](preview130/CONTRACT.md).

| Setting of the backend | Meaning |
| --- | --- |
| `POSTIZ_HARNESS724_PREVIEW130_DIR` | The shared folder. Absolute, owned by this user, mode 0700. Without it the routes answer 503 |

| Route | Body |
| --- | --- |
| `POST /harness724/preview130/media?name&type&size&sha256` | The bytes of one file |
| `POST /harness724/preview130` | `{integrationId, profile, target, files}`, answers at once with `{id, status}` |
| `GET /harness724/preview130/:id` | `{id, status, reason?, imageVerified?, videoVerified?, notice?}` |

`target` must have been read in this profile in the last 15 minutes and must be the account of the
channel by id or by exact name. One run can be open on the Mac at a time.

| Status | Meaning |
| --- | --- |
| `WAITING` | No file was given to the page. The bridge checks the account or waits for the owner |
| `RUNNING` | A file may have been given |
| `VERIFIED` | Every file was seen in the crop step, a clip was proven to play, all was discarded, the tabs are closed and the permission is over |
| `REFUSED` | Ended before any file was given |
| `FAILED` | Anything that is not proven. The owner looks at Chrome. Nothing is repeated |

A clip is proven by its colours. The panel measures them in the chosen file, never on Instagram's page,
in the way Browser Assistants measures them later. A clip without two clearly different pictures in its
first five seconds is shown but ends as `FAILED` with `VIDEO_COLORS_UNKNOWN`. Chrome loads no video in a
tab that was never in front, and nothing here brings a tab to the front. The owner has 90 seconds to open it.

### Try it without Instagram

`test-e2e.sh` runs all of this on this computer: page server, controller, bridge, the real 1.3.0 gateway,
client and extension, and a throwaway headless Chrome. Only Instagram is a local page, and the test
plays the owner. It needs macOS, Google Chrome and a Browser Assistants 1.3.0 checkout.

```sh
export POSTIZ_HARNESS724_SCHEMA_ROOT=/absolute/path/to/browser-assistants-1.3.0
export POSTIZ_HARNESS724_NODE=/absolute/path/to/node-26/bin/node
bash tools/harness724/test-e2e.sh
```

To click through it yourself, start `node tools/harness724/rig130.mjs <new private folder>`, then the panel
and the bridge with the `HOME` and the socket that `rig.json` names. The page names every control, so
any browser tool that can read a page, select, upload and click can use it.

### The full Postiz panel with disposable services

`stack/stack.sh` starts PostgreSQL, Redis, Temporal, the backend and the frontend on `127.0.0.1`, with one
local user and one Instagram channel that has no token. Backend and frontend cannot reach another computer.

```sh
export H724_STACK_HOME=/absolute/new/private/folder H724_TOOLS=/folder/with/tools/temporal
export H724_RIG=/folder/of/rig130            # leave it out to use the installed Browser Assistants
bash tools/harness724/stack/stack.sh up kurgu.kahve
bash tools/harness724/stack/stack.sh open    # signs in and opens the panel in Orca's isolated browser
bash tools/harness724/stack/stack.sh down
```

While it runs, `stack.sh connect <instagram name>` starts only the backend again with the settings of now, for
example to change from the rig to the installed Browser Assistants.

Real and fictional targets stay apart. The rig uses `ledger/rig.sqlite` and `preview130-rig`, the installed Browser
Assistants `ledger/live.sqlite` and `preview130`. The channel you do not connect to is switched off in the disposable
database and shown as "Not in use: <name>".

Build the backend first, from `apps/backend`:
`nest build --path ../../tools/harness724/stack/tsconfig.backend.json`. Next.js takes about 3 GB of memory.
Nothing is deleted. The data stays in `H724_STACK_HOME` and the compiled pages in `apps/frontend/.next`.

### Live preview on the owner's Mac

Only after the owner has approved this one run, with an account and files they named. In the first run on
23 December 2026 the picture was confirmed. The clip reached the crop step, but its tab was not brought to the
front within 90 seconds, so its playback is not proven on the real site. Both were discarded, the tabs were
closed and the permission ended. A second run the same day, with the clip alone and `--foreground`, brought its tab to
the front once and proved the playback by time, frames and both colours. It was discarded, its tabs were closed and the
permission ended. The Reels notice was absent in both runs.

1. `browser-assistants status` must show 1.3.0 and the Chrome profile, `browser-assistants upload-lease status`
   must show `none`, and Chrome must be signed in to the intended account.
2. Start the panel with the installed app as `POSTIZ_HARNESS724_SCHEMA_ROOT` and its `runtime/node` as
   `POSTIZ_HARNESS724_NODE`: `stack.sh up <instagram name>` without `H724_RIG`, or `panel.sh local` with
   `POSTIZ_HARNESS724_PANEL_INSTAGRAM` and `POSTIZ_HARNESS724_PREVIEW130_DIR`.
3. Start the bridge in a Terminal window as in CONTRACT.md, with the reviewed `preview-session.mjs`. With `--foreground`
   it shows the tab of an MP4 by itself, once.
4. In the panel read the Instagram account, select channel, profile, account and files, compare and tick.
5. Compare the command the bridge prints with the panel and run it in a second window within 3 minutes.
6. Stay in Chrome. Without `--foreground`, when the panel asks for it, about a minute after the approval, open the new tab in the `Browser Assistants` group.
7. The panel must show `confirmed` for every file. Check that no composer, draft or tab is left, and that
   `browser-assistants upload-lease status` shows `none` again. After any other result stop and do not repeat.

### From Postiz on a server

`POSTIZ_HARNESS724_MODE=cloud` with [cloud-link](cloud-link/CONTRACT.md) hands the same preview to the owner's Mac over an SSH
connection that the Mac opens. It is a separate, explicit choice, covers only this preview and has never been used with a real account.
`panel.sh cloud` is its rehearsal on a staging server, with one fictional account and a test bridge.

## Preparing a post for a chosen target

`Prepare a post for a target` works in local mode for Facebook Pages, YouTube
channels and LinkedIn Pages. The owner selects one target that was read in the
last 15 minutes and ticks that they compared its id. The backend checks owner, id
and age again and stores the preparation before it uses the browser. An open one
blocks the same account in every profile until the owner clears it.

| Where | What happens |
| --- | --- |
| Facebook, LinkedIn | The target's own page opens in a background tab and its address is checked. No file is given to it (`COMPOSER_UNKNOWN`) |
| YouTube | The same. YouTube saves a draft as soon as a file is chosen, so no file is given to it (`DRAFT_AUTOSAVE`) |
| Fictional composer on this computer | Files are attached with `browser_upload_file` after the checks below |

The composers of these three sites have not been observed. Which account would post,
and what a chosen file starts there, are unknown. Files are therefore never given
to them, even if the Harness policy would allow it.

The test composer gets the files only if the page names exactly one active account,
its name and address are those of the target, and exactly one file field takes these
types. Afterwards the page must show one preview for each file. Nothing here
publishes, submits, schedules, types, saves a draft or switches an account. An
upload without a clear answer is `UPLOAD_UNCERTAIN` and is never repeated.

`browser_upload_file` needs Browser Assistants 1.1.0 and the owner's grant. Harness
reads its own staged copy by name, and the backend first checks that this copy is
the file chosen in the panel. The limits are four files and 5 MiB together, PNG,
JPEG or MP4, with names made of letters, digits, `-` and `_`.

### Test on a Mac

All accounts in this test are fictional and every page is on `127.0.0.1`. It uses the
installed Harness service and Chrome, so use a separate Chrome profile named `Test`.

Set up once:

1. Install Browser Assistants 1.1.0, which adds the upload tool, and reload its extension
   in the `Test` profile. `browser-assistants status` must list `Test`.
2. Run `pnpm install` in this repository. The Harness checkout needs `npm ci`.
3. Take a small image and a small video without private content, named `photo-1.png` and
   `clip-1.mp4`. Place copies in the Harness uploads folder. This is the owner's
   approval for these two files and needs the Mac password:

   ```sh
   ba='/Library/Application Support/BrowserAssistants'
   sudo install -d -o root -g wheel -m 0755 "$ba/uploads"
   sudo install -o root -g wheel -m 0600 ./photo-1.png ./clip-1.mp4 "$ba/uploads/"
   sudo chmod +a "$(id -un) allow read" "$ba/uploads/photo-1.png" "$ba/uploads/clip-1.mp4"
   shasum -a 256 ./photo-1.png ./clip-1.mp4
   sudoedit "$ba/policy.json"
   ```

4. Add these entries to the policy with the two printed digests. Keep your other rules.
   Without `traffic: "off"` Harness offers no upload.

   ```json
   {
     "version": 1,
     "profiles": { "Test": { "traffic": "off" } },
     "localUploads": [{
       "profile": "Test",
       "origin": "http://127.0.0.1:4725",
       "files": { "photo-1.png": "<sha256>", "clip-1.mp4": "<sha256>" }
     }]
   }
   ```

Then test:

1. Start the panel and open the private link it prints. The other address it prints is
   the test site, where you choose the active accounts.

   ```sh
   export POSTIZ_HARNESS724_SCHEMA_ROOT=/absolute/path/to/browser-assistants-1.1.0
   bash tools/harness724/panel.sh composer
   ```

2. Under profile `Test`, refresh Facebook, YouTube and LinkedIn. Expected: 9 read, 22
   read and 4 of 20 read.
3. Tick the `Show all (20)` box and refresh LinkedIn. Expected: 20 of 20 read, `Örnek
   Kahve` twice with different ids, and "Admin rights are not confirmed".
4. Select LinkedIn `Örnek Kahve` with `handle:ornekkahve`. Choose your two original
   files, tick the confirmation and press `Attach in the test composer`. Expected: "The
   files are attached". A background tab in the `Test` profile shows both previews and
   has no publish button.
5. Select the same target and attach again. Expected: refused until you clear the first
   result.
6. Select `handle:ornekkahve-2` and attach. Expected: "A different account is active".
   Make it active on the test site and attach again. Expected: "The files are attached".
7. Clear the results, then choose a file that is not staged or was changed. Expected:
   refused, and no tab opens.
8. Wait 15 minutes and reload. Expected: no target can be selected until its list is
   refreshed.
9. Under `Preview a file before sharing`, select profile `Test`, enter `kurgu.kahve`, choose
    `photo-1.png`, tick and press `Open preview, do not share`. Expected: "its preview is open
    in Chrome", and a tab with the dialog `Kırp` and the picture.
10. Clear the result and repeat with `clip-1.mp4`. Expected: the same with a video.
11. Enter `kurgu.cicek`. Expected: "A different account is active", and no composer opens.

12. Remove the `localUploads` entry and attach again. Refresh the list first if it is
   too old. Expected: "Harness offers no upload
   to this client".

13. Open `/self-test` on the test site in any tab. It needs no Harness, grant or staged file.
    Expected: `PASS · image/png · 1 × 1` and `PASS · video/mp4 · 16 × 16`. You can also choose
    your own files there and see their previews. Use this step if the upload tool is off.

If a result is unclear, look at the tab before you clear it. When you are done, remove
the policy entry and the two staged files.

### Instagram pilot on a Mac

Do this only after the fictional test passed, with the owner present, and with one image
and one video that may be public.

1. In the Chrome profile to use, sign in to Instagram and switch to the intended account by
   hand. Close any dialog on the home page.
2. Stage both files as in step 3 of the setup above. In the policy, set `"traffic": "off"` for
   this Chrome profile and add a grant with its exact name, the origin
   `https://www.instagram.com`, and the two digests. An allowlist must include `instagram.com`.
3. Run `bash tools/harness724/panel.sh local` and open the private link. The panel must say
   `Uses the real site in your Chrome`.
4. Enter a different account name first. Expected: "A different account is active". This
   proves the check before any file is used.
5. Enter the active account, choose the image, tick and press `Open preview, do not share`.
   Expected: "its preview is open in Chrome". Look at the tab. Do not press `Next`.
6. Close the composer, choose `Discard`, and clear the result. Repeat with the MP4.
7. Check in Instagram that there is no new post, story, reel or draft.
8. Remove the grant and the staged files.

If the panel reports `OTHER_FILE_FIELD`, `COMPOSER_UNKNOWN` or `FILE_INPUT_UNKNOWN`, nothing was attached. Note
the visible names of the controls and the dialog, without account names. They belong to
`composer` in `discovery.ts`. If it reports `PREVIEW_UNVERIFIED`, the file is probably in
the composer. Look at the tab, discard it by hand and note what the dialog is called.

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

## Standalone panel on a Mac

`panel.sh` runs the real page and controller on `127.0.0.1` without PostgreSQL,
Redis, Temporal or a Postiz account. Use Node 24 or later. Install the workspace
once with `pnpm install`, which also generates the Prisma client. The Harness
checkout needs its own locked dependencies.

```sh
export POSTIZ_HARNESS724_SCHEMA_ROOT=/absolute/path/to/trusted/Browser-Harness-724
bash tools/harness724/panel.sh offline
```

1. Open the private link it prints. Anyone with the link can use the panel until it stops.
2. Press `Refresh all profiles`. `Synthetic A` shows 9 Facebook Pages with an unknown
   total, 22 YouTube channels with an unknown total and 4 of 20 LinkedIn Pages.
3. Press it again. The counts stay the same.
4. Stop with Ctrl+C and start again. The saved lists are still there.

`panel.sh local` reads the owner's own Chrome through the installed Harness and
works only on macOS. Run it only when the owner has approved a pilot. It has no
drafts, so it can read lists, save brands and open a chosen target, but it cannot prepare a draft handoff. The Harness
service must be running and the Chrome profile connected. `browser-assistants status` shows both.

| Setting | Default |
| --- | --- |
| `POSTIZ_HARNESS724_PANEL_PORT` | `4724` |
| `POSTIZ_HARNESS724_TEST_COMPOSER_PORT` | `4725`, must match the origin in the Harness policy |
| `POSTIZ_HARNESS724_PANEL_HOME` | `~/.postiz-harness724`, with separate files for each mode |

The page at `/lite/` of the same address has Postiz's styles, also without Next. See [lite/README.md](lite/README.md).

This panel has its own sign-in and plain styling. It does not test the Postiz
login. For that, use [Local setup](#local-setup) in a full development instance.

## Offline verification

```sh
pnpm exec tsc -p tools/harness724/tsconfig.json --noEmit
bash tools/harness724/test-offline.sh
bash tools/harness724/test-e2e.sh        # a Mac with Google Chrome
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
`panel.test.cjs` starts the standalone panel and checks its sign-in and refresh.
`composer.test.cjs` runs lists, target choice and upload through the real controller,
Harness 1.1.0 client, gateway, policy and page script. jsdom replaces Chrome. It is skipped
with an older Harness checkout, and leaves a small folder `~/.cache/pz724-…`.

`preview130-api.test.cjs`, `preview130-ui.test.cjs` and `preview130/*.test.mjs` cover the channel preview: routes and
stored results, the panel, and the bridge with a fictional and with the real 1.3.0 session script.
`test-e2e.sh` joins all of them with a real Chrome and is separate because it takes about two minutes.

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
