// Fills the disposable database: one local user, who becomes the Harness owner, and one Instagram channel without any
// credential. Prints the owner's id. Runs again without making a second copy. Any other test channel is switched off and
// named as such, so that a fictional account never stands next to a real one as an equal.
const { PrismaClient } = require('@prisma/client');
const { readFileSync } = require('node:fs');

const [api, origin, secret, handle] = process.argv.slice(2);
const email = 'pilot@example.com';
const db = new PrismaClient();
(async () => {
  if (!/^[a-z0-9_.]{1,30}$/.test(handle ?? '')) throw new Error('Give the Instagram name of the test channel');
  const member = () => db.userOrganization.findFirst({ where: { user: { email }, role: 'SUPERADMIN' }, select: { userId: true, organizationId: true } });
  let owner = await member();
  if (!owner) {
    const response = await fetch(api + '/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ provider: 'LOCAL', email, password: readFileSync(secret, 'utf8').trim(), company: 'Harness 724 test' }) });
    if (!response.ok) throw new Error('register ' + response.status);
    owner = await member();
  }
  // The empty token means that Postiz itself could not post with this channel, even if it reached the network.
  const channel = { name: handle, providerIdentifier: 'instagram', type: 'social', token: '', profile: handle, disabled: false, deletedAt: null };
  const internalId = 'harness724-' + handle;
  await db.integration.upsert({ where: { organizationId_internalId: { organizationId: owner.organizationId, internalId } },
    create: { ...channel, internalId, organizationId: owner.organizationId }, update: channel });
  const others = await db.integration.findMany({ where: { organizationId: owner.organizationId, internalId: { startsWith: 'harness724-', not: internalId } } });
  for (const { id, profile } of others) await db.integration.update({ where: { id }, data: { disabled: true, name: 'Not in use: ' + profile } });
  process.stdout.write(owner.userId);
})().catch(error => {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}).finally(() => db.$disconnect());
