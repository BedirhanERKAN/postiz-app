import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import type { Mcp } from './workflow';
import { origin } from './workflow';

export const accounts = new Map([
  ['Synthetic A', 'harness724-account-a'],
  ['Synthetic B', 'harness724-account-b'],
]);

type Peer = {
  connect(transport: unknown): Promise<void>;
  close(): Promise<void>;
};

type Client = Peer & {
  callTool(request: { name: string; arguments: Record<string, unknown> }, schema?: undefined,
    options?: { timeout: number }): Promise<{ isError?: boolean; structuredContent?: Record<string, unknown> }>;
};

// Each offline request loads the real schemas into an isolated in-memory session.
export async function withLocalHarness<T>(root: string, operation: (call: Mcp) => Promise<T>) {
  const local = createRequire(resolve(root, 'package.json'));
  const { Client } = local('@modelcontextprotocol/sdk/client/index.js') as {
    Client: new (info: { name: string; version: string }) => Client;
  };
  const { InMemoryTransport } = local('@modelcontextprotocol/sdk/inMemory.js') as {
    InMemoryTransport: { createLinkedPair(): [unknown, unknown] };
  };
  const { createMcpServer } = local('./server/tools.mjs') as {
    createMcpServer(handler: Mcp, options: { mode: string }): Peer;
  };
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  const connections = new Map([...accounts.keys()].map(name => [name, randomUUID()]));
  const tabs = new Map<string, number>();
  const server = createMcpServer(async (tool, args) => {
    if (tool === 'health') return { status: 'ready', profiles: [...accounts.keys()] };
    const profile = String(args.profile);
    if (!accounts.has(profile)) throw new Error('PROFILE_UNAVAILABLE');
    const url = origin + '/compose';
    const identity = { profile, browserId: 'fixture-' + profile, connectionId: connections.get(profile), url };
    if (tool === 'new_tab' && args.url === url && args.active === false && !tabs.has(profile)) {
      const tabId = tabs.size + 1;
      tabs.set(profile, tabId);
      return { ...identity, tabId, owned: true };
    }
    if (tool === 'snapshot' && args.tabId === tabs.get(profile) && tabs.has(profile)) {
      return { ...identity, tabId: args.tabId, complete: true, verifiedAccount: accounts.get(profile),
        uploadAllowed: profile === 'Synthetic A' };
    }
    throw new Error('FIXTURE_OPERATION_DENIED');
  }, { mode: 'salt-okuma' });
  const client = new Client({ name: 'postiz-harness724-offline', version: '1.0.0' });
  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    return await operation(async (tool, args) => {
      const result = await client.callTool({ name: 'browser_' + tool, arguments: args }, undefined, { timeout: 5000 });
      if (result.isError || !result.structuredContent) throw new Error('MCP_REFUSED');
      return result.structuredContent;
    });
  } finally {
    await Promise.allSettled([client.close(), server.close()]);
  }
}
