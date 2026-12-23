#!/usr/bin/env node
// One ordinary local session of an unchanged Browser Assistants 1.3.0 for one approved pilot, behind the same private socket
// as preview-session.mjs. It asks for no permission: what the owner's rules do not allow, the gateway refuses.
//   pilot-session.mjs serve <private folder> <unused> <app folder>
import { chmodSync, lstatSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const TOOLS = ['health', 'list_tabs', 'new_tab', 'navigate', 'get_state', 'snapshot', 'wait_for', 'verify', 'scroll', 'click', 'set_checked', 'fill', 'upload_file', 'close_tab'];
const CODE = /^[A-Z][A-Z0-9_]{2,60}$/;

async function serve(folder, app) {
  const info = lstatSync(folder);
  if (!info.isDirectory() || info.uid !== process.getuid() || info.mode & 0o077) throw new Error('FOLDER_NOT_PRIVATE');
  const from = createRequire(join(app, 'package.json')), load = name => import(pathToFileURL(from.resolve(name)));
  const [{ Client }, { StdioClientTransport }] = await Promise.all(['client/index.js', 'client/stdio.js'].map(name => load('@modelcontextprotocol/sdk/' + name)));
  const env = Object.fromEntries(['HOME', 'BROWSER_ASSISTANTS_CLIENT', 'BROWSER_ASSISTANTS_UPLOAD_SOCKET'].filter(name => process.env[name]).map(name => [name, process.env[name]]));
  const client = new Client({ name: 'pilot-session', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(app, 'server', 'stdio.mjs'), 'pilot'], env: { PATH: '/usr/bin:/bin', ...env } }));
  // The real list: 1.3.0 offers the upload only while an owner's rule allows one.
  const offered = (await client.listTools()).tools.map(tool => tool.name.replace(/^browser_/, '')).filter(name => TOOLS.includes(name));
  writeFileSync(join(folder, 'tools.json'), JSON.stringify(offered), { mode: 0o600, flag: 'wx' });
  const call = async (tool, args) => {
    if (!offered.includes(tool)) return { error: tool === 'upload_file' ? 'UPLOAD_NOT_PERMITTED' : 'TOOL_NOT_ALLOWED' };
    const result = await client.callTool({ name: 'browser_' + tool, arguments: args }, undefined, { timeout: 75_000 });
    const code = result.structuredContent?.error?.code;
    return result.isError ? { error: CODE.test(code ?? '') ? code : 'HARNESS_ERROR' } : result.structuredContent;
  };
  const stop = async () => { await client.close().catch(() => {}); process.exit(0); };
  const server = createServer({ allowHalfOpen: true }, socket => {
    let text = ''; socket.on('error', () => {});
    socket.on('data', async chunk => {
      text += chunk; if (!text.endsWith('\n')) return;
      let answer;
      try { const { tool, args, end } = JSON.parse(text); answer = end ? { ended: {} } : await call(tool, args); if (end) setTimeout(stop, 100); }
      catch { answer = { error: 'HARNESS_ERROR' }; }
      socket.end(JSON.stringify(answer) + '\n');
    });
  });
  const path = join(folder, 'control');
  server.listen(path, () => { chmodSync(path, 0o600); process.stdout.write('ready\n'); });
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(name, stop);
  setTimeout(stop, 15 * 60_000);
}
const [mode, folder, , app] = process.argv.slice(2);
if (mode === 'serve') await serve(folder, app).catch(() => { process.exitCode = 1; });
