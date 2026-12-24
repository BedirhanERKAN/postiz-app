# Pilot: a real last screen, with the owner's approval

Brings one synthetic test post on Instagram, Facebook, LinkedIn, X, YouTube or TikTok to the last screen before publishing in the owner's own Chrome, shows it and closes
the tab. It never publishes, schedules or confirms. Works with an **unchanged** Browser Assistants 1.3.0.

**Open today: text alone, on X and LinkedIn. Closed: every post with a file (`MEDIA_PILOT_CLOSED`)**, and with it Instagram, Facebook, YouTube and TikTok, which take none
without one. The bridge and the owner's command both refuse it, and neither has a switch for it. See [Why media is closed](#why-media-is-closed).

**State: tested on the server only.** Real there: the 1.3.0 stdio client, gateway, owner rules and upload route, the bridge, the lock, the teams' adapters and the owner's
half. Chrome is a double with fictional sites. No real site, account or Mac has been used with it.

## How the permission works

The ten-minute lease of 1.3.0 can neither type nor press Next and covers Instagram alone. The pilot does not touch it. It uses the rule 1.3.0 already has for the owner,
`localUploads` in the root-owned `policy.json`, and adds what that rule lacks: an end, a single use, and a fixed text and account.

1. The bridge (ordinary user) writes a request and shows a `sudo … pilot-owner.mjs approve …` command and a code. Nothing is opened yet.
2. The owner runs it in another Terminal window. It shows platform, site, profile, account, file and digest, title, text and time. Only typing the same code goes on.
3. *(Media, closed)* It copies the file to `uploads/`, adds one rule for exactly this profile, site and digest, sets the profile's `traffic` to `off` and writes the approval as root.
4. The bridge compares the approval with its own request, then starts an ordinary local session and the adapter behind the lock.
5. While it runs, the owner's process renews a sign every second. The bridge checks approval, time and sign before every call and stops at the next step if the sign is older
   than 5 seconds (`APPROVAL_OWNER_GONE`). *(Media, closed)* Right after the one upload the rule is closed. When the tab is closed, after 10 minutes, or on Ctrl+C in the owner's window, the old `policy.json` comes back byte for byte.

Text alone needs the same approval, bound to the same target, and changes no rule. Its session is never offered the upload tool.

| Locked | Where |
| --- | --- |
| Site, profile, file digest *(media, closed)* | Browser Assistants itself, by the owner's rule, at every upload |
| Time, single use | The bridge checks the approval before every call, with two clocks. An approval names one request, so no other session or job can use it |
| Account, text, title, publish names | The lock in `../preview130/final.mjs`, bound to the approval by a digest over every field |

Without `--pilot`, without the approval, or with a different byte in it, the job ends before a page is opened.

## Before the Mac, only after the owner's separate decision

Needs macOS, an installed Browser Assistants 1.3.0 with its extension reloaded, a profile in interactive mode, and this checkout.

1. **Back up** the rules: `sudo cp -p "$BA/policy.json" "$BA/policy.json.before-pilot"`, with `BA='/Library/Application Support/BrowserAssistants'`.
2. **Install the reviewed owner file** where only root can change it. Root must never run the copy in the checkout.

   ```sh
   shasum -a 256 tools/harness724/pilot/pilot-owner.mjs      # compare with the reviewed revision
   sudo install -d -o root -g wheel -m 0755 "$BA/pilot724"
   sudo install -o root -g wheel -m 0644 tools/harness724/pilot/pilot-owner.mjs "$BA/pilot724/pilot-owner.mjs"
   shasum -a 256 "$BA/pilot724/pilot-owner.mjs"              # the same again
   ls -lde "$BA" "$BA/pilot724"; ls -le "$BA/pilot724" "$BA/app/runtime/node"     # root, no write right or ACL for others
   ```

3. **List the channel** in `cloud.json` on the server and `link.json` on the Mac with `"platform"`, see the [preview contract](../preview130/CONTRACT.md).
4. **Start** `node tools/harness724/preview130/bridge.mjs watch --dir <private folder> --session-script <reviewed preview-session.mjs> --pilot`, and the cloud link as before.
5. **One job at a time**, synthetic file and text only, the owner watching. Start with text on X. Stop at the first unexpected result.

With media closed no rule of the Mac is ever changed. Browser Assistants, its service, extension and keys stay as they are.

## Taking it back

- **During a job:** Ctrl+C in the owner's window. The bridge stops at its next step and closes the tab.
- **After a crash or power loss:** `sudo "$BA/app/runtime/node" "$BA/pilot724/pilot-owner.mjs" restore`. A new pilot is refused until then. `status` tells without a password.
- **Rules changed by somebody else meanwhile:** they are kept, only the pilot's entry goes, and the job ends as `LEASE_END_UNVERIFIED`. Check the profile's `traffic`.
- **Altogether:** stop the bridge, start it without `--pilot`, compare `policy.json` with the backup. The folder `pilot724` keeps request numbers, digests, a copy of the
  earlier rules and used test files, but no text. The owner can archive it.

## Why media is closed

A `localUploads` entry of 1.3.0 holds a profile, a site and file digests, and its schema refuses anything else. So it cannot be narrowed enough, and `gateway.test.mjs` shows it on the
real 1.3.0 gateway: after the owner's process was killed and the pilot's time was over, **another** local session still uploaded the file. Only taking the rule back ended it.

| Needed | `localUploads` rule | Upload lease (`server/lease.mjs`) |
| --- | --- | --- |
| Only the approved session | No. Every interactive `local` session. The session name is chosen by the client and is no proof | Yes, a random secret held by one open connection |
| Ends by itself, also after a crash | No. It stays in the file, also over a restart | Yes: time, lost connection, restart |
| Each file once | No | Yes |
| Sites beside Instagram, typing, Next | Yes | No, by design |

Our side cannot close this gap: whatever it checks, another session does not ask it.

**The smallest official ability that would do**, as a change of Browser Assistants by its own project and with its own release: a second purpose of the existing lease for
preparing a post. We call it `compose-lease-v1` here. **That name and contract are our proposal**; no Browser Assistants is known to have it, and nothing here assumes it.

It is not `final-screen-v1`. That one only reads and checks the last screen. It allows no file, no text and no press, so Postiz never takes it for a permission and never asks for a
permit with it.

1. The approved scope also has `purpose` and the SHA-256 of the text and title. Approval by root, secret, 10 minutes, one use for each file and every way it ends stay as they are.
2. The site list has the five other origins, each with its own proof of the signed-in account, like `profileUrl` for Instagram.
3. For this purpose alone, the session may also `fill` a value with the approved digest, press names from a fixed Next list and open addresses of the approved site. Publishing,
   scheduling and saving stay refused by the gateway **and** by the page script. Sessions without this purpose stay preview only.

Then the pilot asks for that lease, changes no `policy.json`, and media could be opened, by a decision of its own, once the bridge sees both abilities. Points 1 and 2 alone would close the gap for the upload. Point 3 is
needed because a session that asked for a lease may otherwise neither type nor go on.

### What Postiz already checks

`final-screen.mjs` holds Postiz's side, tested against a fictional session. It opens nothing: on a real Mac a file stays refused with `MEDIA_PILOT_CLOSED` even if every check passes.

- **Support, gateway and extension apart.** `browser_health` has to report a version after 1.3.x and both words, `final-screen-v1` for reading the last screen and
  `compose-lease-v1` for writing up to it, in `gatewayCapabilities` and again in the `capabilities` of the extension of this very Chrome profile. Each of the four is asked and shown on its
  own; one never stands for another, nor one profile for another. That entry has to have the same `profile` and `browserName`, `connected: true`, `versionMatchesServer: true` and the gateway's own
  `extensionVersion`, and its name has to be in `profiles` once. A second entry that could be meant, also in another spelling, counts as none. Versions have to be text and times numbers. The bridge asks at its start, every five minutes and before each job with a file. The link passes on the version
  and yes or no, for listed profiles only. A missing, old or unreadable answer counts as no.
- **Before a file leaves the browser** `/launches` shows all four answers, the version and the reason, and offers no start for a post with a file. The server refuses the bytes, the plan and
  the start of a waiting job by itself.
- **The permit.** `upload_lease` with `request` gets `purpose` (always `compose-lease-v1`), `profile`, `origin`, `account`, `minutes`, `files` (name to SHA-256) and `textSha256`, the SHA-256 of
  `JSON.stringify([text, title])`. `request` and `status` have to answer with the same fields in `scope`, plus `requestId` and `session`; `status` also with `state` and `remainingMs`. It is
  read again before the file and before every text.

| Difference | Reason, with nothing given to the page |
| --- | --- |
| No readable version | `HARNESS_VERSION` |
| The last screen cannot be read: gateway, extension | `FINAL_GATEWAY_MISSING`, `FINAL_EXTENSION_MISSING` |
| Nothing may be prepared, for example with read-only support alone: gateway, extension | `COMPOSE_GATEWAY_MISSING`, `COMPOSE_EXTENSION_MISSING` |
| A permit for reading or for anything else than preparing | `LEASE_PURPOSE` |
| Another request or session | `LEASE_OTHER_SESSION` |
| Another profile, site, account or file | `APPROVAL_SCOPE` |
| Another text or title | `TEXT_CHANGED` |
| Ended, over ten minutes or without a time | `APPROVAL_EXPIRED` |

Still open for such a release: the adapters of the teams accept only versions they know (video 1.3.0, meta 1.3.0 and 1.4.0), and `pilot-session.mjs` does not offer `upload_lease`.

## Limits

- 1.3.0 knows no limit per job for typing and pressing: any local program of the same Mac user with the interactive key can already do both. Account, text and publish names are
  held by our lock alone, not by the gateway. This is so with and without a pilot, which gives such a program nothing new.
- The lock knows Turkish and English names. A publish button with an unknown name is not recognised as one, but no adapter presses a name it does not know.
- Sites can read a file as soon as it is attached. Facebook, YouTube and TikTok may keep an automatic draft, which nobody deletes here.
- The teams' own `driver.mjs` and `pilot.mjs` are for their tests. The one live entrance is `bridge.mjs --pilot`.

## Tests

```sh
node --test tools/harness724/pilot/pilot.test.mjs
POSTIZ_HARNESS724_SCHEMA_ROOT=<1.3.0 checkout with node_modules> node --test tools/harness724/pilot/gateway.test.mjs
```
