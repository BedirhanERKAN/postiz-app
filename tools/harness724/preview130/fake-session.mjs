// Stands in for two real programs, with the fictional Instagram behind both:
//   fake-session.mjs serve <private folder> <files> <app>   like preview-session.mjs
//   fake-session.mjs upload-lease status                    like the browser-assistants command
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fakeInstagram } from './fake-instagram.mjs';
import { fakeSite } from './fake-sites.mjs';

const { H724_FAKE_STATE: state, H724_FAKE_SCENARIO: scenario, H724_FAKE_ACCOUNT: account, H724_FAKE_PROFILE: profile, H724_FAKE_LOG: log, H724_FAKE_FRONT: front, H724_FAKE_REQUEST: request } = process.env;
const [mode, folder] = process.argv.slice(2);
const fictional = request ? options => fakeSite({ ...options, request: JSON.parse(request) }) : fakeInstagram;
const store = {
  read: () => existsSync(state) ? JSON.parse(readFileSync(state, 'utf8')) : null,
  front: () => front && existsSync(front) ? Number(readFileSync(front, 'utf8')) : null,
  write(value) { writeFileSync(state + '.tmp', JSON.stringify({ ...value, holder: process.pid })); renameSync(state + '.tmp', state); },
};
const line = value => JSON.stringify(value) + '\n';

if (mode === 'upload-lease') {
  const fake = fictional({ scenario, account, profile, store }), now = store.read();
  // Harness ends a permission when the connection that holds it closes.
  if (now?.scope && now.scope.requestId !== 'another-request' && scenario !== 'permission-stuck') { try { process.kill(now.holder, 0); } catch { store.write({ state: 'none', last: { reason: 'holder_gone' } }); } }
  process.stdout.write(line(fake.status()));
} else {
  const note = value => { if (log) appendFileSync(log, line(value)); };
  const fake = fictional({ scenario, account, profile, store, log: note, die: () => process.kill(process.pid, 'SIGKILL') });
  createServer({ allowHalfOpen: true }, socket => {
    let text = ''; socket.on('error', () => {});
    socket.on('data', async chunk => {
      text += chunk; if (!text.endsWith('\n')) return;
      const { tool, args, end } = JSON.parse(text);
      let answer;
      if (end) { note({ tool: 'end' }); fake.revoke(); answer = { ended: { status: fake.status() } }; setTimeout(() => process.exit(0), 50); }
      else { try { answer = await fake.call(tool, args); } catch (error) { answer = { error: { code: error.code ?? 'FAKE_ERROR', message: String(error.message) } }; } }
      socket.end(line(answer));
    });
  }).listen(join(folder, 'control'), () => process.stdout.write('ready\n'));
}
