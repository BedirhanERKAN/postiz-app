import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import type { Mcp } from './workflow';
import { origin } from './workflow';
import { socialPage } from './fixtures';

export const accounts = new Map([
  ['Synthetic A', 'harness724-account-a'],
  ['Synthetic B', 'harness724-account-b'],
]);

type Peer = {
  connect(transport: unknown): Promise<void>;
  close(): Promise<void>;
};

type Client = Peer & {
  getServerVersion(): { name: string } | undefined;
  listTools(): Promise<{ tools: { name: string }[] }>;
  callTool(request: { name: string; arguments: Record<string, unknown> }, schema?: undefined,
    options?: { timeout: number }): Promise<{ isError?: boolean; structuredContent?: Record<string, unknown> & { error?: { code?: unknown } } }>;
};

async function withClient<T>(root: string, transport: unknown, timeout: number, operation: (call: Mcp) => Promise<T>) {
  const { Client } = createRequire(resolve(root, 'package.json'))('@modelcontextprotocol/sdk/client/index.js') as {
    Client: new (info: { name: string; version: string }) => Client;
  };
  const client = new Client({ name: 'postiz-harness724', version: '1.0.0' });
  try {
    await client.connect(transport);
    if (client.getServerVersion()?.name !== 'browser-assistants') throw new Error('HARNESS_IDENTITY');
    return await operation(async (tool, args) => {
      // Harness lists the upload tool only while the owner's policy grants a file.
      if (tool === 'upload_file' && !(await client.listTools()).tools.some(item => item.name === 'browser_upload_file')) {
        throw Object.assign(new Error('MCP_REFUSED'), { code: 'UPLOAD_UNAVAILABLE' });
      }
      const result = await client.callTool({ name: 'browser_' + tool, arguments: args }, undefined, { timeout });
      if (result.isError || !result.structuredContent) {
        // Keep only the Harness error code. Its message can quote page or profile data.
        const code = result.structuredContent?.error?.code;
        throw Object.assign(new Error('MCP_REFUSED'), { code: typeof code === 'string' ? code : undefined });
      }
      return result.structuredContent;
    });
  } finally {
    await client.close();
  }
}

// The Harness stdio client reads its own private client file on this Mac. The
// MCP SDK passes it HOME, PATH and similar basics, never the Postiz environment.
export async function withMacHarness<T>(root: string, operation: (call: Mcp) => Promise<T>) {
  const { StdioClientTransport } = createRequire(resolve(root, 'package.json'))('@modelcontextprotocol/sdk/client/stdio.js') as {
    StdioClientTransport: new (options: { command: string; args: string[]; cwd: string; stderr: 'ignore'; env?: Record<string, string> }) => unknown;
  };
  const transport = new StdioClientTransport({
    command: process.env.POSTIZ_HARNESS724_NODE || process.execPath,
    args: [resolve(root, 'server/stdio.mjs'), 'postiz'], cwd: root, stderr: 'ignore',
    // Only for a Harness that does not use its installed location, such as the test one.
    ...(process.env.POSTIZ_HARNESS724_UPLOAD_SOCKET ? { env: { BROWSER_ASSISTANTS_UPLOAD_SOCKET: process.env.POSTIZ_HARNESS724_UPLOAD_SOCKET } } : {}),
  });
  // The stdio client itself gives up on the gateway after 70 seconds.
  return withClient(root, transport, 75000, call => operation(async (tool, args) => {
    const result = await call(tool, args);
    if (tool === 'health' && (result.server !== 'browser-assistants' || result.protocolVersion !== 1)) {
      throw new Error('HARNESS_IDENTITY');
    }
    return result;
  }));
}

// Each offline request loads the real schemas into an isolated in-memory session.
export async function withLocalHarness<T>(root: string, operation: (call: Mcp) => Promise<T>) {
  const local = createRequire(resolve(root, 'package.json'));
  const { InMemoryTransport } = local('@modelcontextprotocol/sdk/inMemory.js') as {
    InMemoryTransport: { createLinkedPair(): [unknown, unknown] };
  };
  const { createMcpServer } = local('./server/tools.mjs') as {
    createMcpServer(handler: Mcp, options: { mode: string }): Peer;
  };
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  const connections = new Map([...accounts.keys()].map(name => [name, randomUUID()]));
  const tabs = new Map<string, number>();
  const pages = new Map<unknown, { profile: string; address: unknown; closed?: boolean; page: NonNullable<ReturnType<typeof socialPage>> }>();
  const server = createMcpServer(async (tool, args) => {
    if (tool === 'health') return { status: 'ready', profiles: [...accounts.keys()], accessMode: 'etkileşim' };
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
    const page = tool === 'new_tab' && args.active === false ? socialPage(profile, String(args.url)) : undefined;
    if (page) {
      const tabId = 100 + pages.size;
      pages.set(tabId, { profile, address: args.url, page });
      return { ...identity, url: page.url, tabId, owned: true };
    }
    const open = pages.get(args.tabId);
    if (open?.profile === profile && !open.closed && tool === 'close_tab') {
      open.closed = true;
      return { ...identity, closed: true, tabId: args.tabId };
    }
    if (open?.profile === profile && !open.closed && tool === 'scroll') return { ...identity, scrolled: true };
    if (open?.profile === profile && !open.closed && tool === 'click' && args.ref === 'expand') {
      open.page = socialPage(profile, String(open.address), true)!;
      return { ...identity, clicked: true };
    }
    if (open?.profile === profile && !open.closed && tool === 'snapshot') {
      const text = open.page.lines.join('\n');
      return { ...identity, url: open.page.url, snapshotId: randomUUID(), text: text.slice(0, Number(args.maxChars)), textOffset: 0,
        hasMoreText: text.length > Number(args.maxChars), canContinue: false, elements: open.page.elements, limitations: {} };
    }
    throw new Error('FIXTURE_OPERATION_DENIED');
  }, { mode: 'etkileşim' });
  try {
    await server.connect(serverTransport);
    return await withClient(root, clientTransport, 5000, operation);
  } finally {
    await server.close();
  }
}
