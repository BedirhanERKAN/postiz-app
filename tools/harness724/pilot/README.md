# Pilot: a real last screen, with the owner's approval

Brings one synthetic test post on Instagram, Facebook, LinkedIn, X, YouTube or TikTok to the last screen before publishing in the owner's own Chrome, shows it and closes
the tab. It never publishes, schedules or confirms. Works with an **unchanged** Browser Assistants 1.3.0.

**State: tested on the server only.** Real there: the 1.3.0 stdio client, gateway, owner rules and upload route, the bridge, the lock, the teams' adapters and the owner's
half. Chrome is a double with fictional sites. No real site, account or Mac has been used with it.

## How the permission works

The ten-minute lease of 1.3.0 can neither type nor press Next and covers Instagram alone. The pilot does not touch it. It uses the rule 1.3.0 already has for the owner,
`localUploads` in the root-owned `policy.json`, and adds what that rule lacks: an end, a single use, and a fixed text and account.

1. The bridge (ordinary user) writes a request and shows a `sudo … pilot-owner.mjs approve …` command and a code. Nothing is opened yet.
2. The owner runs it in another Terminal window. It shows platform, site, profile, account, file and digest, title, text and time. Only typing the same code goes on.
3. It copies the file to `uploads/`, adds one rule for exactly this profile, site and digest, sets the profile's `traffic` to `off` and writes the approval as root.
4. The bridge compares the approval with its own request, then starts an ordinary local session and the adapter behind the lock.
5. Right after the one upload the rule is closed. When the tab is closed, after 10 minutes, or on Ctrl+C in the owner's window, the old `policy.json` comes back byte for byte.

Text alone (X, LinkedIn) needs the same approval and changes no rule.

| Locked | Where |
| --- | --- |
| Site, profile, file digest | Browser Assistants itself, by the owner's rule, at every upload |
| Time, single use | The owner's process takes the rule back. The bridge checks the approval before every call, with two clocks |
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

The Mac's rules change only while a job with a file runs. Browser Assistants, its service, extension and keys stay as they are.

## Taking it back

- **During a job:** Ctrl+C in the owner's window. The bridge stops at its next step and closes the tab.
- **After a crash or power loss:** `sudo "$BA/app/runtime/node" "$BA/pilot724/pilot-owner.mjs" restore`. A new pilot is refused until then. `status` tells without a password.
- **Rules changed by somebody else meanwhile:** they are kept, only the pilot's entry goes, and the job ends as `LEASE_END_UNVERIFIED`. Check the profile's `traffic`.
- **Altogether:** stop the bridge, start it without `--pilot`, compare `policy.json` with the backup. The folder `pilot724` keeps request numbers, digests, a copy of the
  earlier rules and used test files, but no text. The owner can archive it.

## Limits

- 1.3.0 knows no limit per job for typing and pressing: any local program of the same Mac user with the interactive key can already do both. Account, text and publish names are
  held by our lock alone, not by the gateway. While the rule is open, another local session could upload the same test file to the same site.
- The lock knows Turkish and English names. A publish button with an unknown name is not recognised as one, but no adapter presses a name it does not know.
- Sites can read a file as soon as it is attached. Facebook, YouTube and TikTok may keep an automatic draft, which nobody deletes here.
- The teams' own `driver.mjs` and `pilot.mjs` are for their tests. The one live entrance is `bridge.mjs --pilot`.

## Tests

```sh
node --test tools/harness724/pilot/pilot.test.mjs
POSTIZ_HARNESS724_SCHEMA_ROOT=<1.3.0 checkout with node_modules> node --test tools/harness724/pilot/gateway.test.mjs
```
