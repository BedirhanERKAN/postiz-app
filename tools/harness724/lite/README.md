# Harness 724 panel without Next

Bundles the genuine `inventory.component.tsx` once with esbuild and Tailwind, in
memory. No Next, no `tsc`, no watcher. The component is read from
`H724_PANEL_SOURCE`, else from `../integration` beside this checkout, else from
this checkout. Only `useFetch` is replaced (`fetch.js`): same origin, only the
panel's own routes, no cookie reading, no auth header, no logging.

## Demo

```sh
node tools/harness724/lite/lite.mjs demo
```

Opens `http://127.0.0.1:4735/` and no other address. If the port is in use it
stops. All data is invented, a banner says so, and nothing is contacted. Only
the channel preview is played through. It ends as `REFUSED`, `DEMO_ONLY`, never
as a verified preview. Other actions are refused with `DEMO_ONLY`.

## With the genuine Nest routes

There is no backend address to set. The controller refuses proxied requests, so
the page has to come from the process that serves the routes:

```js
const { createPage } = await import('./lite/lite.mjs');
const page = await createPage({ at: '/lite/' });
app.use((req, res, next) => page(req, res) || next());
```

Put it after the host's own Host, Origin and session checks. The smallest such
host is `panel.cjs`, which needs no PostgreSQL. This connection is not wired or
tested here. The full Postiz backend also needs a signed-in session, and this
page has no login form.

## Test

```sh
node --test tools/harness724/lite/lite.test.mjs
```

It runs the real bundle in jsdom against the demo over HTTP. It does not cover
the look in a browser, video playback, or the genuine backend.
