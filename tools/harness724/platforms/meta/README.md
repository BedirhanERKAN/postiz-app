# Meta adapter: Instagram and Facebook, up to the last screen

`prepare(driver, input)` opens a composer in the owner's own Chrome through Browser Assistants, gives it one PNG or MP4,
goes on to the last screen, writes the caption and **stops there**. It never publishes, schedules or saves. The tab stays
open for the owner. There is no social API, Playwright, cookie or session copy involved.

Status on 23 December 2026: tested offline only, up to a real Browser Assistants gateway and session with jsdom instead of
Chrome. Not yet tried on a real account. See [Open points](#open-points).

| File | |
| --- | --- |
| `index.mjs` | The adapter, `prepare(driver, input)` |
| `pilot.mjs` | A real session, the lock for one approved scope and the command for a supervised pilot |

## Input

Any other field, for example `publish` or `scheduleAt`, is refused.

| Field | Rule |
| --- | --- |
| `test` | Must be `true`: the caller states that file and text are synthetic |
| `platform`, `kind` | `instagram` or `facebook`; `post` or `reel`. Instagram makes a Reel of every video, so an MP4 there needs `reel`. A `reel` needs an MP4 |
| `profile` | Exact Chrome profile name. This chooses the login: the adapter never switches accounts |
| `account` | Instagram: exact lowercase name without `@`. Facebook: exact page name |
| `pageId` | Facebook only: the page number, `asset_id` in Business Suite |
| `instagram` | Facebook only, optional: the Instagram name linked to the page |
| `file` | `{ name, type }`, `image/png` or `video/mp4`. Only the name goes to Harness, which reads the approved file itself |
| `caption` | Up to 2200 characters, tags included, or `''` |

## Driver

```js
const driver = {
  call(tool, args),      // required
  halted(),              // optional: null, 'CANCELLED_BY_PANEL' or 'CANCELLED_BY_OWNER'
  report(step),          // optional: ACCOUNT, COMPOSER, UPLOAD, EDITING, CAPTION, FINAL
  time,                  // optional: { settle, polls, mediaPolls }, default 750 ms, 20, 80
};
```

`call` sends one Browser Assistants tool without its `browser_` prefix and returns the `structuredContent`. If the tool answers
with an error, `call` **throws an error with that `code`**. It must never repeat a call: a timeout is thrown too. The tools are
`health`, `new_tab`, `navigate`, `scroll`, `snapshot`, `click`, `verify`, `fill`, `upload_file` and `close_tab`.
All calls of a job belong to one stdio session.

Any driver with this contract works, also the panel's `lockedDriver`. `pilot.mjs` has one of its own, see below.
`preview130/session.mjs` as released cannot be used: it holds an upload lease, which may neither write nor go on.

## Pilot

`openSession({ app })` starts the ordinary, unchanged `server/stdio.mjs` of the installed Browser Assistants as the desktop
user and returns `{ call, end }`. If the owner's policy grants no file, the session offers no upload tool and the job ends as
`UPLOAD_NOT_PERMITTED` before a tab is opened. `pilot({ scope, approval, session, uploads, halted, report })` then runs the
adapter with an input made from the scope alone.

```json
{ "platform": "facebook", "kind": "post", "profile": "Test", "origin": "https://business.facebook.com",
  "account": "Kurgu Kahve", "pageId": "100000000000001", "instagram": "kurgu.kahve",
  "file": { "name": "photo-1.png", "type": "image/png", "sha256": "<64 hex>" },
  "caption": "TEST #test", "expires": "2026-12-24T10:10:00.000Z" }
```

`pageId` and `instagram` are for Facebook. The origin of Instagram is `https://www.instagram.com`. `expires` is at most 10 minutes ahead.
`approval` is the digest of the whole scope, so a change of any value needs a new approval.

```sh
node tools/harness724/platforms/meta/pilot.mjs show scope.json                      # opens nothing
node tools/harness724/platforms/meta/pilot.mjs run scope.json --approve <digest>    # Node 24.2 or later
```

A scope file runs once: `run` leaves `scope.json.used` beside it. The tab stays open until the owner closes it.

The owner prepares the file and the rule as in `docs/LOCAL-UPLOAD.md` of Browser Assistants: the copy in `uploads/`, a
`localUploads` entry with this profile, origin and digest, and `traffic: "off"` for the profile. Nothing here writes them.
**That rule has no end of its own and counts for every local session, so the owner removes it after the pilot.**

What holds each value:

| Value | Browser Assistants, by the owner's rule | Lock in `pilot.mjs` |
| --- | --- | --- |
| Profile, origin | For the upload | For every call |
| File digest | Compared with the rule | The prepared copy is compared with the scope, right before the upload |
| Account, page | No | Read from the lock's own snapshot before every click, text and upload |
| Text, 10 minutes | No | Exact text, once. Wall and monotonic clock |
| Publishing | No | Only the names in `PRESS`, only in their phase. After the last screen only looking and closing |

The right column protects against mistakes of the adapter, not against another program of the same Mac user.

## Result

`prepare` does not throw for a failed job. The result holds no account, address, caption or file name.

| Field | Meaning |
| --- | --- |
| `outcome` | `READY`: last screen open and proven. `REFUSED` or `CANCELLED`: no file was given. `REVIEW`: a file was or may have been given, look at the tab first and never repeat automatically |
| `reason`, `diagnosis` | Code and a Turkish explanation (`DIAGNOSIS`). `null` for `READY` |
| `step` | Where it ended |
| `account` | `VERIFIED` once the signed-in account or page was read and matched |
| `attached` | `NO`, `YES`, `UNCERTAIN` |
| `media` | `ACCEPTED`: Instagram opened its crop step; Facebook switched on the button or showed media tools |
| `caption` | `PROVEN`: the exact text was read back twice. `NONE`, `NOT_FILLED`, `UNCERTAIN` |
| `counter` | Instagram's character counter: `MATCHES`, `DIFFERS` (never `READY`) or `NOT_SEEN` |
| `final` | `SEEN`: exactly one enabled publish button, still there on a second look. It is only read |
| `tab` | `tabId` and `OPEN`, `CLOSED`, `UNVERIFIED` or `NONE` |
| `presses` | Every kind of control that was pressed |

## Safety

- Every click goes through one function and the list `PRESS`: create, the post menu, the Facebook destination, Next and the exact Reels notice. No name for share, publish, schedule or draft is in it.
- An unproven account stops the job before the file. A login or security check is left to the owner.
- Before the file, a scroll of zero pixels asks whether the session may go on at all. A lease session answers `PREVIEW_ONLY`.
- File and text are sent once. A click is tried again only if Harness says that the reference was out of date, so nothing was pressed.
- Facebook: name, page number in the address and destination must agree. A linked Instagram account is unticked in this one post. If page and account cannot be told apart, it stops.
- An unknown window is never touched.

## Tests

```sh
node --test tools/harness724/platforms/meta/meta.test.mjs tools/harness724/platforms/meta/pilot.test.mjs
POSTIZ_HARNESS724_SCHEMA_ROOT=<1.3.0 or 1.4.0 checkout with node_modules> node --test tools/harness724/platforms/meta/contract.test.mjs
```

The first line uses a fictional site in memory. The second starts the real gateway, stdio session and page script from a private
copy, with a policy of its own. Only Chrome (jsdom) and the sites are doubles. The copies stay in the temporary folder.

## Open points

1. **Permission.** The owner's file rule above has to exist on the Mac. An upload lease does not replace it: such a session ends as `PREVIEW_ONLY` before the file.
2. **Instagram after the crop step** (edit, caption, counter) follows the known labels but was never observed through Harness. `fill` sets the text of the editor directly; if Instagram drops it, the result is `CAPTION_UNPROVEN`.
3. **Facebook.** The Business Suite home page follows the check in `managed724.mjs`. The composer, destination list, Reels steps and labels are assumptions. If the file field only appears after "add photo", the job stops with `FILE_INPUT_UNKNOWN`, because that button may open a system window.
4. Only Turkish and English labels. The Reels notice is known in Turkish only; another text ends as `UNEXPECTED_DIALOG`.
5. An MP4 is not proven to play here. `preview_video` belongs to lease sessions.
6. Facebook may keep an automatic draft of the test post. The adapter neither saves nor deletes one.
