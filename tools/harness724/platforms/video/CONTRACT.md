# Video adapter: YouTube channel and TikTok, up to the last screen

`index.mjs` exports `prepare(driver, input)`. It puts one MP4, its title and its description into the real upload page
and stops at the last screen before publishing, where the tab stays open for the owner. It uses only Browser Assistants
tools. No platform API, no other browser automation, no cookies or sessions.

**Never used on a real site.** Page names and addresses below come from public knowledge of both sites and must be confirmed in a pilot.

## What it can press

| Site | Clicks | Never |
| --- | --- | --- |
| YouTube | `Next` / `İleri` / `Sonraki`, at most 6 times, and the owner's answer about content for children | `Save`, `Publish`, `Schedule`, a visibility, a dialog, a channel switch |
| TikTok | nothing | `Post`, `Save draft`, `Discard`, a dialog, an account switch |

The last screen is proven by its controls. YouTube: all three visibilities, a save or publish button, and no `Next`.
TikTok: exactly one enabled `Post` / `Yayınla` button. The control is only looked at.

## driver

| Member | Meaning |
| --- | --- |
| `call(tool, args)` | Required. Calls `browser_<tool>` in one session and resolves to its `structuredContent`. A tool error must reject with the Harness code in `error.code`. It must never repeat a call by itself |
| `wait(ms)` | Optional. Pause between two looks at the page. Default `setTimeout` |
| `halted()` | Optional, may be async. Truthy stops before the next action (`CANCELLED`) |

Tools used: `health`, `new_tab`, `snapshot`, `upload_file`, `fill`, `set_checked`, `click`, `verify`, `close_tab`.
Arguments and answers are those of 1.3.0. `call` of `withMacHarness` in `apps/backend/src/services/harness724/mcp.ts` has this shape.

The driver of the Instagram preview (`preview130/session.mjs`) does **not** fit. It has no `fill`, and a session that asked for an
`upload_lease` is preview only: Harness refuses typing and `Next` there, and gives leases for Instagram only. This adapter never asks for one.

## input

| Field | Rule |
| --- | --- |
| `platform` | `youtube` or `tiktok` |
| `profile` | Exact Chrome profile name, 1–60 characters |
| `account` | YouTube: channel id, `UC` and 22 characters. TikTok: lowercase handle without `@` |
| `title` | One line. YouTube: required, at most 100 characters. TikTok: optional, first line of the caption |
| `description` | YouTube: no `<` or `>`. Each text at most 2000 characters, the longest `browser_verify` can compare. On TikTok title and description share this |
| `files` | `[{name, type, size}]`. One MP4, at most 5 MiB. YouTube also takes one PNG or JPEG as thumbnail, at most 2 MB |
| `madeForKids` | YouTube only: `true` or `false`. The owner's declaration, so there is no default |
| `allowDraft` | Must be `true`. YouTube saves a draft as soon as a file is chosen, and TikTok may. Nothing here removes it |

Pictures without a video are `IMAGE_UNSUPPORTED`, a cover for TikTok is `COVER_UNSUPPORTED`. Harness reads the owner's staged copy by name,
so the caller has to compare its digest first, like `checkStaged` in `composer.ts`.

## Result

`{status, reason, tab, video, cover, text, finalScreen}`. It holds no page text, address, account or tab number. `prepare` does not throw.

| `status` | Meaning |
| --- | --- |
| `PREPARED` | `FINAL_SCREEN`. Account proven again, text compared in the live page, last screen seen. The tab is open and nothing is published |
| `REFUSED` | Stopped before a file reached the page, and own tabs are closed |
| `REVIEW` | A file reached or may have reached the page, or a tab may be open. The owner looks at Chrome first. Never call `prepare` again automatically |

| Field | Values |
| --- | --- |
| `tab` | `NONE`, `OPEN`, `CLOSED` |
| `video`, `cover` | `NO`, `YES` (Harness saw the assignment), `UNCERTAIN`. `cover` is `null` without one. Neither proves that the site accepted the file |
| `text` | `PROVEN`, `NOT_PROVEN` |

| `reason` | |
| --- | --- |
| Input, nothing opened | `PLATFORM_UNSUPPORTED`, `PROFILE_INVALID`, `ACCOUNT_INVALID`, `MEDIA_INVALID`, `IMAGE_UNSUPPORTED`, `COVER_UNSUPPORTED`, `TEXT_INVALID`, `AUDIENCE_REQUIRED`, `DRAFT_AUTOSAVE` |
| Harness, nothing opened | `HARNESS_UNAVAILABLE`, `HARNESS_VERSION`, `PROFILE_NOT_LISTED`, `PROFILE_READ_ONLY`, `UPLOAD_NOT_PERMITTED` |
| Account and page | `LOGIN_REQUIRED`, `IDENTITY_UNKNOWN`, `IDENTITY_MISMATCH`, `TARGET_PAGE_MISMATCH`, `PAGE_TOO_LARGE`, `FILE_INPUT_UNKNOWN`, `UNEXPECTED_DIALOG`, `TAB_UNVERIFIED`, `TAB_OUTCOME_UNCERTAIN`, `TAB_LEFT_OPEN` |
| After the file | `UPLOAD_UNCERTAIN`, `EDITOR_UNKNOWN`, `TEXT_UNPROVEN`, `COVER_INPUT_UNKNOWN`, `AUDIENCE_UNKNOWN`, `STEP_UNKNOWN`, `STEP_UNCERTAIN`, `FINAL_NOT_READY` |

Codes of Harness itself, such as `UPLOAD_DENIED` or `FILL_NOT_CONFIRMED`, are passed on.

## How the account is proven

- **YouTube**: the upload address contains the channel id. Every Studio link on the page must name that channel, and the link to its public page must exist.
- **TikTok**: a fresh home page in its own tab must have the site's `Profile` link to exactly this handle, before the file and again at the end.

## Tests

```sh
node --test tools/harness724/platforms/video/video.test.mjs
POSTIZ_HARNESS724_SCHEMA_ROOT=<1.3.0 checkout with node_modules> node --test tools/harness724/platforms/video/real.test.mjs
```

The first uses `fake-driver.mjs`. The second uses the real page script, tool schemas and field rules on fictional pages in jsdom.
Neither is evidence for the real sites.

## Before a pilot on the Mac

1. The owner's policy must already allow these staged test files (`localUploads`) for `https://studio.youtube.com` or `https://www.tiktok.com`, with
   `traffic: "off"` for the profile. Without it the result is `UPLOAD_NOT_PERMITTED`, `UPLOAD_UNAVAILABLE` or `UPLOAD_DENIED`. The adapter cannot change it.
2. Synthetic files and text only, one attempt, with the owner watching.
3. To confirm there: the address with `d=ud` opens the upload dialog, the field names in the interface language, that TikTok's editor keeps text set by
   `browser_fill`, and that both pages work in a background tab. If one is different, the result is `REFUSED` or `REVIEW`, not a guess.
