// The Harness 724 panel without Next: the genuine component, bundled once in memory.
//   node tools/harness724/lite/lite.mjs demo     invented data on http://127.0.0.1:4735/, nothing else is contacted
//   createPage({ at: '/lite/' })                 the page for the process that serves the genuine Nest routes (README.md)
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDemo } from './demo.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const component = 'apps/frontend/src/components/harness724/inventory.component.tsx';
const need = createRequire(import.meta.url);

// The merged panel beside this checkout, or this checkout itself. It is only read.
export function panelSource() {
  const source = [process.env.H724_PANEL_SOURCE, join(root, '../integration'), root].find(item => item && existsSync(join(item, component)));
  if (!source || (process.env.H724_PANEL_SOURCE && source !== process.env.H724_PANEL_SOURCE)) throw new Error('The panel component was not found');
  return resolve(source);
}

export async function build(source = panelSource()) {
  const modules = join(root, 'node_modules');
  const esbuild = need('esbuild');
  const result = esbuild.buildSync({
    entryPoints: [join(here, 'entry.jsx')], bundle: true, write: false, metafile: true, minify: true, platform: 'browser', format: 'iife', target: 'es2022',
    charset: 'utf8', legalComments: 'none', logLevel: 'silent', absWorkingDir: root, define: { 'process.env.NODE_ENV': '"production"' },
    // One React for both checkouts. Any other @gitroom helper stops the build instead of being faked.
    alias: { '@gitroom/helpers/utils/custom.fetch': join(here, 'fetch.js'), '@gitroom/frontend': join(source, 'apps/frontend/src'),
      react: join(modules, 'react'), 'react-dom': join(modules, 'react-dom'), swr: join(modules, 'swr') },
    tsconfigRaw: { compilerOptions: { jsx: 'react-jsx' } },
  });
  // Its helper process would otherwise stay for as long as the panel runs.
  await esbuild.stop();
  const styles = await need('postcss')([need('tailwindcss')({ content: [join(source, component), join(here, 'entry.jsx')] })]).process(
    readFileSync(join(here, 'panel.css'), 'utf8'), { from: undefined });
  return { script: result.outputFiles[0].text, style: styles.css, inputs: Object.keys(result.metafile.inputs),
    component: { path: join(source, component), sha256: createHash('sha256').update(readFileSync(join(source, component))).digest('hex') } };
}

const policy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src blob:; media-src blob:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': policy };

// Answers only its own three addresses and returns false for everything else.
export async function createPage({ at = '/', demo = false, built } = {}) {
  const { script, style } = built ?? await build();
  const banner = demo ? `<p id="demo"><strong>DEMO. Everything here is invented.</strong> No backend, Chrome, Harness or website is contacted. Files stay in this browser and
in the memory of this demo, and no result is a real check. Only “Preview a post for a Postiz channel” answers; other buttons are refused.</p>` : '';
  const files = new Map([
    [at, ['text/html', `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${demo ? 'DEMO · ' : ''}Harness 724</title>
<link rel="stylesheet" href="panel.css"><body>${banner}<main><h1>Browser Harness 724</h1><div id="root"></div></main><script src="panel.js"></script></body></html>`]],
    [at + 'panel.js', ['text/javascript', script]],
    [at + 'panel.css', ['text/css', style]],
  ]);
  return (req, res) => {
    const file = req.method === 'GET' && files.get(req.url.split('?')[0]);
    if (!file) return false;
    res.writeHead(200, { ...headers, ...(demo ? { 'X-Harness724-Demo': 'synthetic' } : {}), 'Content-Type': file[0] + '; charset=utf-8' }).end(file[1]);
    return true;
  };
}

// Loopback only. Another site or a renamed host must not reach it through the browser.
export async function startDemo({ port = 4735, built } = {}) {
  const page = await createPage({ demo: true, built });
  const answer = createDemo();
  let host;
  const server = createServer((req, res) => {
    if (req.headers.host !== host || (req.method !== 'GET' && req.headers.origin !== 'http://' + host)) return void res.writeHead(403).end();
    if (!page(req, res)) void answer(req, res);
  });
  await new Promise((done, failed) => server.once('error', failed).listen(port, '127.0.0.1', done));
  host = '127.0.0.1:' + server.address().port;
  return { url: `http://${host}/`, close: () => new Promise(done => { server.close(done); server.closeAllConnections(); }) };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv[2] !== 'demo') throw new Error('Usage: lite.mjs demo');
    const built = await build();
    const { url, close } = await startDemo({ built });
    console.log(`DEMO with invented data: ${url}\nComponent: ${built.component.path}\nSHA-256: ${built.component.sha256}\nProcess ${process.pid}. Stop with Ctrl+C or SIGTERM.`);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void close().then(() => process.exit(0)));
  } catch (error) {
    console.error(error.code === 'EADDRINUSE' ? 'Port 4735 is in use. Nothing was started.' : 'Not started: ' + error.message);
    process.exitCode = 1;
  }
}
