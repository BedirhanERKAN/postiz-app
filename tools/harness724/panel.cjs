// The real page and controller on loopback, without the Postiz database. Started by panel.sh.
// Whoever has the printed link is the panel's only user. Only offline mode has drafts.
// Cloud mode rehearses tools/harness724/cloud-link with one fictional account. It accepts only a test bridge.
// Composer mode uses the real Harness and Chrome, but every page is the fictional site of testsite.cjs.
require('reflect-metadata');
const { createPublicKey, generateKeyPairSync, randomBytes, timingSafeEqual } = require('node:crypto');
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { createRequire, isBuiltin } = require('node:module');
const { homedir } = require('node:os');
const { join, resolve } = require('node:path');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');

const output = process.env.H724_TEST_BUILD;
const mode = process.argv[2];
if (!output || !['offline', 'local', 'composer', 'cloud'].includes(mode)) throw new Error('Run through panel.sh');
const { Harness724Controller } = require(join(output, 'apps/backend/src/api/routes/harness724.controller.js'));
const { createTestSite } = require('./testsite.cjs');
const { PrismaService } = require(join(output, 'libraries/nestjs-libraries/src/database/prisma/prisma.service.js'));

const owner = 'panel-owner';
const org = 'panel';
const home = resolve(process.env.POSTIZ_HARNESS724_PANEL_HOME || join(homedir(), '.postiz-harness724'));
mkdirSync(join(home, 'handoff'), { recursive: true, mode: 0o700 });
Object.assign(process.env, {
  POSTIZ_HARNESS724_MODE: ['offline', 'cloud'].includes(mode) ? mode : 'local', POSTIZ_HARNESS724_OWNER: owner, POSTIZ_HARNESS724_HANDOFF: join(home, 'handoff'),
  // Fictional and real accounts never share a file.
  POSTIZ_HARNESS724_LEDGER: join(home, mode + '.sqlite'),
});

const draft = (id, providerIdentifier, internalId, image) => ({
  id, updatedAt: new Date('2026-01-01T00:00:00.000Z'), integrationId: 'channel-' + id, content: 'Synthetic draft', image,
  integration: { name: 'Synthetic ' + providerIdentifier, providerIdentifier, internalId, profile: null },
});
const drafts = mode !== 'offline' ? [] : [
  draft('panel-instagram', 'instagram', 'harness724-account-a', JSON.stringify([{ path: 'harness724:pixel.png' }])),
  draft('panel-facebook', 'facebook', '900000000001', '[]'),
];
// The preview needs a Postiz channel. This panel has no database, so the owner names the one Instagram account it may use.
const named = ['offline', 'cloud'].includes(mode) ? 'kurgu.kahve' : (process.env.POSTIZ_HARNESS724_PANEL_INSTAGRAM ?? '').replace(/^@/, '').toLowerCase();
if (named && !/^[a-z0-9_](?:[a-z0-9_.]{0,28}[a-z0-9_])?$/.test(named)) throw new Error('POSTIZ_HARNESS724_PANEL_INSTAGRAM is not an Instagram name');
const channels = named ? [{ id: 'panel-channel-instagram', organizationId: org, name: named, internalId: 'panel-' + named, providerIdentifier: 'instagram',
  profile: named, picture: null, type: 'social', token: '', disabled: false, inBetweenSteps: false, refreshNeeded: false, deletedAt: null }] : [];
// In cloud mode one fictional channel for each target of the panel, as the fictional sites of the teams know them.
if (mode === 'cloud') for (const [providerIdentifier, internalId, name, profile] of [['facebook', '100000000000001', 'Kurgu Kahve', null], ['linkedin-page', '4242', 'Kurgu Kahve', null],
  ['x', '77', 'Kurgu X', 'kurgu_x'], ['youtube', 'UC' + 'a'.repeat(22), 'Kurgu Kanal', '@kurgukanal'], ['tiktok', '88', 'Kurgu TikTok', 'test.hesabi']]) {
  channels.push({ ...channels[0], id: 'panel-channel-' + providerIdentifier, name, internalId, providerIdentifier, profile });
}
const visible = where => drafts.filter(item => where.organizationId === org && (!where.id || where.id === item.id) &&
  where.integration.is.providerIdentifier.in.includes(item.integration.providerIdentifier));
const database = {
  userOrganization: { findFirst: async ({ where }) => where.userId === owner && where.organizationId === org ? { id: 'panel' } : null },
  post: { findFirst: async ({ where }) => visible(where)[0] ?? null, findMany: async ({ where }) => visible(where) },
  integration: { findFirst: async ({ where }) => channels.find(item => item.id === where.id && item.organizationId === where.organizationId && (!where.providerIdentifier || where.providerIdentifier.in.includes(item.providerIdentifier))) ?? null,
    findMany: async ({ where }) => channels.filter(item => where.id.in.includes(item.id) && item.organizationId === where.organizationId && (!where.providerIdentifier || where.providerIdentifier.in.includes(item.providerIdentifier))) },
};

// The server's half of the pairing, made on the first start. The Mac gets its half from what is printed: no secret is in it.
function pair() {
  const [folder, key, file] = ['cloud-preview130', 'cloud-signing.pem', 'cloud.json'].map(name => join(home, name));
  const command = [process.execPath, join(__dirname, 'cloud-link/end.mjs'), 'serve', '--link', 'rehearsal', '--dir', folder];
  if (command.some(part => !/^[\w./+-]+$/.test(part))) throw new Error('This rehearsal needs folders without spaces');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const listed = channels.map(({ id, providerIdentifier, internalId }, index) => index
    ? { integration: id, profile: 'Test', account: ['x', 'tiktok'].includes(providerIdentifier) ? channels[index].profile : internalId, platform: providerIdentifier.split('-')[0] }
    : { integration: id, profile: 'Test', account: named });
  if (!existsSync(key)) writeFileSync(key, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  if (!existsSync(file)) writeFileSync(file, JSON.stringify({ version: 1, link: 'rehearsal', key, channels: listed }), { mode: 0o600, flag: 'wx' });
  Object.assign(process.env, { POSTIZ_HARNESS724_CLOUD_LINK: file, POSTIZ_HARNESS724_PREVIEW130_DIR: folder });
  const mac = { version: 1, link: 'rehearsal', dir: 'DIR', operator: owner, key: createPublicKey(readFileSync(key)).export({ type: 'spki', format: 'der' }).toString('base64'), channels: listed,
    ssh: { host: 'HOST', port: 22, user: 'USER', identity: 'IDENTITY', knownHosts: 'KNOWN_HOSTS' } };
  return `\nFor link.json on the Mac, with the words in capitals replaced:\n${JSON.stringify(mac)}\nFor authorized_keys on this server, before the Mac's new public key:\nrestrict,command="${command.join(' ')}"`;
}

// Joins the compiled page and its CommonJS dependencies into one script.
function bundle(entry) {
  const ids = new Map();
  const modules = [];
  const add = file => {
    if (ids.has(file)) return ids.get(file);
    const id = modules.length;
    ids.set(file, id);
    modules.push('');
    const source = readFileSync(file, 'utf8');
    const links = {};
    for (const [, name] of source.matchAll(/\brequire\(["']([^"']+)["']\)/g)) {
      // React picks its development or production file at run time. Only the second is sent.
      if (!/\.development(?:\.js)?$/.test(name)) links[name] = add(createRequire(file).resolve(isBuiltin(name) ? name + '/' : name)); // The npm package of that name, for a browser.
    }
    modules[id] = `[${JSON.stringify(links)},function(module,exports,require){${source}\n}]`;
    return id;
  };
  const [page, react, dom] = [entry, require.resolve('react'), require.resolve('react-dom/client')].map(add);
  return `(()=>{const process={env:{NODE_ENV:'production'}},list=[${modules.join(',')}],done={};
const load=id=>{if(!done[id]){const module=done[id]={exports:{}};list[id][1](module,module.exports,name=>load(list[id][0][name]))}return done[id].exports};
load(${dom}).createRoot(document.getElementById('root')).render(load(${react}).createElement(load(${page}).default))})();`;
}

const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Harness 724 · ${mode}</title><style>
body{font:15px/1.5 system-ui;max-width:52rem;margin:2rem auto;padding:0 1rem}section,label,li,details>div,.flex-col{display:flex;flex-direction:column;gap:.6rem}
li{border:1px solid #bbb;border-radius:6px;padding:.6rem}ul,ol{padding:0;display:grid;gap:.6rem}button{align-self:start;padding:.3rem .7rem}
[role=alert]{color:#b00020}</style><div id="root"></div><script src="/panel.js"></script></html>`;

async function start() {
  // Set in every mode, so an inherited address never turns local mode into something else.
  let site;
  delete process.env.POSTIZ_HARNESS724_TEST_COMPOSER;
  // Nothing listens there and nothing calls it. The setting alone keeps every bridge but the test one out.
  if (mode === 'cloud') Object.assign(process.env, { POSTIZ_HARNESS724_TEST_COMPOSER: 'http://127.0.0.1:4725', PZ724_DELIVERY: 'preview' });
  const pairing = mode === 'cloud' ? pair() : '';
  if (mode === 'composer') {
    site = await createTestSite(Number(process.env.POSTIZ_HARNESS724_TEST_COMPOSER_PORT ?? 4725));
    process.env.POSTIZ_HARNESS724_TEST_COMPOSER = site.origin;
  }
  const script = bundle(join(output, 'apps/frontend/src/app/(app)/(site)/harness724/page.js'));
  const launches = mode === 'cloud' ? bundle(join(output, 'apps/frontend/src/components/harness724/launch-preview.js')) : '';
  const key = randomBytes(32).toString('hex');
  const session = randomBytes(32).toString('hex');
  const same = (value, expected) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) && timingSafeEqual(Buffer.from(value), Buffer.from(expected));
  let host, lite;
  class PanelModule {}
  Module({ controllers: [Harness724Controller], providers: [{ provide: PrismaService, useValue: database }] })(PanelModule);
  const app = await NestFactory.create(PanelModule, { logger: false });
  app.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; style-src 'unsafe-inline'; img-src 'self' blob:; media-src 'self' blob:; frame-ancestors 'none'" });
    // Another site or a renamed host must not reach the panel through this browser.
    if (req.headers.host !== host || (req.method !== 'GET' && req.headers.origin !== 'http://' + host)) return res.status(403).end();
    if (req.path === '/' && same(req.query.key, key)) {
      return res.cookie('h724panel', session, { httpOnly: true, sameSite: 'strict' }).redirect(303, '/');
    }
    const cookie = (req.headers.cookie ?? '').split(';').map(item => item.trim()).find(item => item.startsWith('h724panel='));
    if (!same(cookie?.slice('h724panel='.length), session)) return res.status(401).type('text').send('Open the link printed by panel.sh.');
    if (req.method === 'GET' && req.path === '/') return res.type('html').send(html);
    // The page that /launches shows while PZ724_LAUNCHES is set.
    if (launches && req.method === 'GET' && req.path === '/launches') return res.type('html').send(html.replace('/panel.js', '/launches.js'));
    if (launches && req.method === 'GET' && req.path === '/launches.js') return res.type('js').send(launches);
    if (req.method === 'GET' && req.path === '/panel.js') return res.type('js').send(script);
    // The same component with Postiz's own styles, built when it is first opened.
    if (req.method === 'GET' && req.path.startsWith('/lite/')) {
      lite ??= import('./lite/lite.mjs').then(({ createPage }) => createPage({ at: '/lite/' }));
      return lite.then(page => page(req, res) || res.status(404).end(), next);
    }
    // The part of Postiz's own channel list that the preview reads.
    if (req.method === 'GET' && req.path === '/integrations/list') return res.json({ integrations: channels.map(item => ({ id: item.id, name: item.name,
      identifier: item.providerIdentifier, internalId: item.internalId, display: item.profile, picture: '/no-picture.jpg', type: item.type,
      disabled: false, inBetweenSteps: false, refreshNeeded: false })) });
    req.user = { id: owner };
    req.org = { id: org };
    next();
  });
  await app.listen(Number(process.env.POSTIZ_HARNESS724_PANEL_PORT ?? 4724), '127.0.0.1');
  host = '127.0.0.1:' + app.getHttpServer().address().port;
  console.log(`Harness 724 panel (${mode}). Open this private link in your browser:\nhttp://${host}/?key=${key}\nSaved lists: ${home}${site ? `\nTest site and its active accounts: ${site.origin}/` : ''}${pairing}\nStop with Ctrl+C.`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => Promise.all([app.close(), site?.close()]).then(() => process.exit(0)));
}
start().catch(error => {
  console.error('The panel could not start: ' + error.message);
  process.exitCode = 1;
});
