# LinkedIn page and X: last screen before publishing

`prepare(driver, input)` in `index.mjs` fills one post (text, hashtags, pictures or one video) into the composer of a
LinkedIn company page or an X account, in the owner's own Chrome through Browser Assistants. It stops on the last screen
with the publish button visible and **not pressed**. The owner looks at the tab and decides.

It uses no social platform API, no Playwright, no cookies and no Postiz service, database or queue. `driver.mjs` connects it to the real
Browser Assistants, held to one approved job.

**Not tried on real LinkedIn or X.** The page addresses, labels and window structure below are assumptions until the
supervised Mac test. A page that looks different ends with a reason and is not guessed at.

## Input

```js
{ platform: 'linkedin', profile: '<Chrome profile>', account: '<company page number>', accountName: '<page name>',
  text: '…', hashtags: ['etiket'], files: [{ name: 'a.png', type: 'image/png', size: 1234, sha256: '<64 hex>' }] }
```

- `platform`: `linkedin` (company pages only) or `x`. For X, `account` is the handle without `@` and `accountName` is not used.
- `text` may not begin or end with a space or an empty line, because nothing is trimmed. Hashtags that are not in it yet follow after
  an empty line. A driver that compares the text with an approved one needs them in `text` already.
- LinkedIn company pages and personal profiles are kept apart: `account` has to be the page number, a profile name is refused, and the button
  that says who posts must carry exactly `accountName`. A page whose name only begins the same, or the admin's own profile, ends as `IDENTITY_UNKNOWN`.
- X: 280 weighted characters. LinkedIn: 2000, because Harness compares no more than that (LinkedIn itself allows 3000).
- Up to four PNG/JPEG, or one MP4, 5 MiB together. The names are those of the files staged for Harness.
- `sha256` is only checked for its form. Harness compares the file with the digest **in the owner's rule**, so the caller
  must make sure that both are the same.

## Real driver

```js
import { openDriver } from './driver.mjs';
const permit = { test: true, platform: 'x', profile: '…', origin: 'https://x.com', account: '…', text: '…', files: [ … ], expiresAt: '<ISO time, at most 10 minutes ahead>' };
const driver = await openDriver({ permit, app, node, signal });   // app: folder of Browser Assistants 1.3 or 1.4
try {
  const result = await prepare(driver, permit);                   // LinkedIn also needs accountName
  if (result.outcome === 'READY') { driver.seal(); /* the owner looks at the tab */ }
} finally { await driver.close(); }                               // { tabs: 'CLOSED' | 'UNVERIFIED' }
```

It starts the ordinary, unchanged `server/stdio.mjs`. The permit is copied once and any other field is refused. On top of what
Harness and the owner's policy allow, the driver holds every call to it, whatever the adapter asks for:

| Locked | How |
| --- | --- |
| Profile, tab | Only this Chrome profile and only tabs this job opened, with unchanged browser and connection |
| Origin | Only the few exact addresses of `addresses()` |
| Account | X: `/home` must have named the account before the text or a file, and another account blocks the job for good. LinkedIn: only below the admin address of this page number |
| File | Name, size and SHA-256 of the staged copy are compared right before it is given, once. Harness compares it with the owner's rule as well |
| Text | Exactly the approved text, once |
| Time | At most 10 minutes, also if the clock is changed. Then `APPROVAL_EXPIRED` for everything but closing |
| Last screen | Only the buttons listed below, from the last snapshot. After `seal()` only looking and closing |

`close()` closes every tab of the session, so call it when the owner has finished looking. `controls()` returns the names of the last window's controls,
to correct an unknown label after a pilot. They can hold account names: show them only on the owner's own screen.

The driver of the panel (`preview130/final.mjs`) can be used instead. `prepare` is the same for both.

## Driver contract

```js
{
  tools: ['health', 'new_tab', …],      // tools/list of this session, without "browser_"
  async call(tool, args) { … },         // browser_<tool>; returns structuredContent
  signal, time,                         // optional: AbortSignal, { settle, polls, media }
}
```

- `call` passes `args` on unchanged and once. It never retries.
- A tool error is thrown as an error with `code` set to the code from Harness (`structuredContent.error.code`). Without a code
  the outcome counts as uncertain.
- `tools` must be the real list. Harness offers `browser_upload_file` only while an owner's rule allows it, and without it a post
  with files ends as `UPLOAD_NOT_PERMITTED` before a page is opened.
- Needed: `health`, `new_tab`, `navigate`, `snapshot`, `verify`, `click`, `fill`, `close_tab`, and `upload_file` for files.
- One MCP session for the whole job, **kept open while the owner looks**. Harness ties tabs to the session, so another one
  cannot close them.
- An ordinary `server/stdio.mjs <label>` session of the `local` client. `scripts/preview-session.mjs` and `--upload-lease`
  do not work: they do not offer `verify` and `fill`, and a session that asked for a lease may not type.

`discard(driver, { profile, tabId })` closes the tab afterwards and returns whether that is confirmed.

## Result

`prepare` always resolves. The result holds no text, account, address or file name.

| `outcome` | Meaning |
| --- | --- |
| `READY` | Account, whole text, media and an enabled publish button were seen twice in a row. The tab `tabId` stays open |
| `STOPPED` | Nothing was given to the page. Own tabs are closed |
| `REVIEW` | Text or a file reached or may have reached the page, or a tab may still be open. Look in Chrome first. Never repeat automatically |

| Field | Values |
| --- | --- |
| `reason` | `null` only for `READY`, otherwise a code |
| `account` | `UNVERIFIED`, `VERIFIED` |
| `text` | `NONE`, `UNCERTAIN`, `EXACT` |
| `media` | `NONE`, `UNCERTAIN`, `GIVEN` (handed over), `SHOWN` (the composer shows its media controls) |
| `finalButton` | `NOT_SEEN`, `ENABLED_NOT_PRESSED` |
| `tabs` | `NONE`, `OPEN`, `CLOSED`, `UNVERIFIED` |

`SHOWN` does not prove that a video plays or that the picture is the right one. That is for the owner to see.

## What it does

**X.** Reads the handle from the profile link on a fresh `/home`, then closes that tab. Opens `x.com/intent/post?text=…`, X's own
share address, which fills the composer. Files go to the one file field inside the window. Then the handle is read again from
a fresh page. It presses and types nothing on X. The text is part of the address, so it can also be in the Chrome history.

**LinkedIn.** Opens `/company/<number>/admin/dashboard/`, which only admins of that page can. Follows the one "Create post" link to
the same page number, or presses "Start a post". The composer has to be empty and name the page. For files it presses "Add media",
gives the files once and presses "Next" once in the media step. The text comes last, with one `fill`.

The only buttons it can press are "Start a post", "Add media" and "Next", in English or Turkish. Publish, schedule and draft
buttons are never pressed, and `press` (keys) is not used.

## Owner's permission

This adapter asks for no permission and changes no rule. The 10-minute upload lease of Browser Assistants covers Instagram only.
A file for LinkedIn or X therefore needs a `localUploads` rule for exactly that profile, origin (`https://www.linkedin.com` or
`https://x.com`) and digest, with `traffic: "off"` for the profile. Only the owner can decide on it. Until then only text can work.

## Check first on the Mac

1. Does LinkedIn's "Add media" open the macOS file dialog? Harness cannot close it. If it does, stop: files on LinkedIn need another way.
2. Do LinkedIn's editor and its "Post" button accept the text from `fill`, with its line breaks?
3. Does `x.com/intent/post` show the text in a window with one editor and one file field?
4. The exact names of the buttons, also in Turkish. Unknown names end as `FILE_INPUT_UNKNOWN`, `MEDIA_UNVERIFIED` or `FINAL_SCREEN_UNVERIFIED`.
5. Does closing the tab leave a draft on LinkedIn or X?
6. Chrome may not load a video in a tab that was never in front, which would end as `MEDIA_UNVERIFIED`.

Start with text only, then one picture, then one video.

## Tests

```sh
node --test tools/harness724/platforms/pro/pro.test.mjs tools/harness724/platforms/pro/driver.test.mjs
POSTIZ_HARNESS724_SCHEMA_ROOT=<1.3.0 checkout with node_modules> node --test tools/harness724/platforms/pro/real.test.mjs tools/harness724/platforms/pro/gateway.test.mjs
```

The first two use `fake-driver.mjs` alone. `real.test.mjs` adds the real tool schemas and page script. `gateway.test.mjs` runs `openDriver` against a real
gateway process, stdio session, owner's rule file and staged file in a private folder. Chrome is always jsdom with fictional pages.
