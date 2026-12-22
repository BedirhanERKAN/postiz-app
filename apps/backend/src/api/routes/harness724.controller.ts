import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException,
  Get, Header, HttpException, NotFoundException, Param, Post, Query, Req, ServiceUnavailableException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { isAbsolute } from 'node:path';
import { PrismaService } from '../../../../../libraries/nestjs-libraries/src/database/prisma/prisma.service';
import { discover, socialSites } from '../../services/harness724/discovery';
import { fixtures } from '../../services/harness724/fixtures';
import { handoffs, publicHandoff, siteAccepts, sites } from '../../services/harness724/local';
import { inventory } from '../../services/harness724/inventory';
import { withLocalHarness, withMacHarness, accounts } from '../../services/harness724/mcp';
import { ledger, profiles, publicRun } from '../../services/harness724/workflow';
import type { Asset } from '../../services/harness724/workflow';

type Session = Request & { org?: { id: string }; user?: { id: string } };

const socialProviders = [...socialSites.values()].flatMap(site => site.providers);

function eligible(org: string, providers = [...sites.keys()]): Prisma.PostWhereInput {
  return {
    organizationId: org, state: 'DRAFT', deletedAt: null, parentPostId: null,
    releaseId: null, releaseURL: null, publishedAt: null, submittedForOrderId: null,
    childrenPost: { none: { deletedAt: null } },
    integration: { is: { organizationId: org, disabled: false, deletedAt: null,
      inBetweenSteps: false, providerIdentifier: { in: providers } } },
  };
}

// A proxied request does not come from the person at this Mac.
function direct(req: Session) {
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '') &&
    !req.headers.forwarded && !req.headers['x-forwarded-for'];
}

function mediaCount(image: string | null) {
  try {
    const items: unknown = JSON.parse(image ?? '[]');
    return Array.isArray(items) ? items.length : -1;
  } catch {
    return -1;
  }
}

function refused(error: unknown): HttpException {
  if (error instanceof HttpException) return error;
  const message = error instanceof Error ? error.message : '';
  if (message === 'DRAFT_ALREADY_RESERVED') return new ConflictException('Draft already reserved for review');
  if (message === 'RESET_REFUSED') return new ConflictException('This outcome cannot be reset');
  if (['MEDIA_INVALID', 'MEDIA_SIZE', 'MEDIA_CHECKSUM', 'MEDIA_LIMIT'].includes(message)) {
    return new BadRequestException(message);
  }
  if (['PROFILE_NOT_LISTED', 'BRAND_INVALID'].includes(message)) return new BadRequestException(message);
  if (['TARGET_UNKNOWN', 'BRAND_UNKNOWN'].includes(message)) return new NotFoundException(message);
  if (['REFRESH_RUNNING', 'ALIAS_IN_USE', 'TARGET_STALE', 'TARGET_HAS_BRAND', 'AMBIGUOUS_TARGET', 'TARGET_UNCONFIRMED',
    'PLATFORM_MISMATCH', 'CHANNEL_MISMATCH'].includes(message)) return new ConflictException(message);
  return new ServiceUnavailableException('Harness 724 unavailable');
}

@Controller('/harness724')
export class Harness724Controller {
  constructor(private readonly db: PrismaService) {}

  private async scope(req: Session) {
    const mode = process.env.POSTIZ_HARNESS724_MODE;
    if (mode !== 'offline' && mode !== 'local') throw new NotFoundException();
    const root = process.env.POSTIZ_HARNESS724_SCHEMA_ROOT;
    const file = process.env.POSTIZ_HARNESS724_LEDGER;
    const org = req.org?.id;
    const user = req.user?.id;
    if (!org || !user || req.cookies?.impersonate || req.headers.impersonate) throw new ForbiddenException();
    // Local mode drives the owner's own Chrome, so exactly one named user may reach it.
    if (mode === 'local' && (process.platform !== 'darwin' || user !== process.env.POSTIZ_HARNESS724_OWNER || !direct(req))) {
      throw new ForbiddenException();
    }
    const membership = await this.db.userOrganization.findFirst({
      where: { userId: user, organizationId: org, disabled: false, role: { in: mode === 'local' ? ['SUPERADMIN'] : ['ADMIN', 'SUPERADMIN'] } },
      select: { id: true },
    });
    if (!membership) throw new ForbiddenException();
    if (!root || !file || !isAbsolute(root) || !isAbsolute(file)) throw new ServiceUnavailableException();
    const directory = process.env.POSTIZ_HARNESS724_HANDOFF;
    if (mode === 'local' && (!directory || !isAbsolute(directory))) throw new ServiceUnavailableException();
    return { org, user, root, file, directory: mode === 'local' ? directory : undefined };
  }

  private async withStore<S extends { close(): void }, T>(open: () => S, operation: (store: S) => Promise<T> | T) {
    let store: S | undefined;
    try {
      store = open();
      return await operation(store);
    } catch (error) {
      throw refused(error);
    } finally {
      store?.close();
    }
  }

  private async draft(org: string, id: string) {
    const draft = await this.db.post.findFirst({
      where: { ...eligible(org), id },
      select: { id: true, updatedAt: true, integrationId: true, content: true, image: true,
        integration: { select: { internalId: true, providerIdentifier: true } } },
    });
    if (!draft) throw new NotFoundException();
    return draft;
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  async options(@Req() req: Session) {
    const { org, root, directory } = await this.scope(req);
    const drafts = await this.db.post.findMany({
      where: eligible(org), take: 100, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      select: { id: true, updatedAt: true, integration: { select: { name: true, providerIdentifier: true } } },
    });
    try {
      return {
        mode: directory ? 'local' : 'offline', drafts, pilotEnabled: false,
        // Saved handoffs stay readable while the owner's Chrome is disconnected.
        profiles: await (directory ? withMacHarness(root, profiles).catch((): string[] => []) : withLocalHarness(root, profiles)),
      };
    } catch {
      throw new ServiceUnavailableException('Harness MCP schemas unavailable');
    }
  }

  private async inventoryView(org: string, file: string) {
    const drafts = await this.db.post.findMany({
      where: eligible(org, socialProviders), take: 100, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      select: { id: true, updatedAt: true,
        integration: { select: { name: true, providerIdentifier: true, internalId: true, profile: true } } },
    });
    return this.withStore(() => inventory(file), store => ({
      ...store.view(org, drafts.map(({ id, updatedAt, integration }) => ({ id, revision: updatedAt.toISOString(),
        provider: integration.providerIdentifier, internalId: integration.internalId, handle: integration.profile }))),
      platforms: [...socialSites.keys()],
      drafts: drafts.map(({ id, updatedAt, integration }) => ({ id, updatedAt, name: integration.name,
        platform: [...socialSites].find(([, site]) => site.providers.includes(integration.providerIdentifier))?.[0] })),
    }));
  }

  // These routes come before ':id' so that 'inventory' is never read as a draft id.
  @Get('inventory')
  @Header('Cache-Control', 'no-store')
  async inventory(@Req() req: Session) {
    const { org, file } = await this.scope(req);
    return this.inventoryView(org, file);
  }

  // Reads one platform in one exact profile, so the panel can show progress.
  @Post('inventory/refresh')
  async refresh(@Req() req: Session, @Body() body: unknown) {
    const { org, root, file, directory } = await this.scope(req);
    const { profile, platform } = (body ?? {}) as { profile?: unknown; platform?: unknown };
    if (typeof profile !== 'string' || !profile || profile.length > 60 || typeof platform !== 'string' || !socialSites.has(platform)) {
      throw new BadRequestException('Select an exact profile and platform');
    }
    await this.withStore(() => inventory(file), async store => {
      const token = store.begin(org, profile, platform);
      try {
        const reading = await (directory ? withMacHarness : withLocalHarness)(root, call => discover(platform, profile, call));
        store.save(org, profile, platform, token, reading);
      } finally {
        store.release(token);
      }
    });
    return this.inventoryView(org, file);
  }

  @Post('inventory/brands')
  async brand(@Req() req: Session, @Body() body: unknown) {
    const { org, file } = await this.scope(req);
    const { name, aliases = [] } = (body ?? {}) as { name?: unknown; aliases?: unknown };
    if (typeof name !== 'string' || !Array.isArray(aliases) || aliases.some(item => typeof item !== 'string')) {
      throw new BadRequestException('BRAND_INVALID');
    }
    await this.withStore(() => inventory(file), store => store.addBrand(org, name, aliases));
    return this.inventoryView(org, file);
  }

  // Suggestions are never applied on their own. An operator decides each one.
  @Post('inventory/decide')
  async decide(@Req() req: Session, @Body() body: unknown) {
    const { org, user, file } = await this.scope(req);
    const { key, brand, decision, checked } = (body ?? {}) as Record<string, unknown>;
    if (typeof key !== 'string' || typeof brand !== 'string' || (decision !== 'confirm' && decision !== 'reject')) {
      throw new BadRequestException('Select a target, a brand and a decision');
    }
    await this.withStore(() => inventory(file), store => decision === 'confirm'
      ? store.confirm(org, key, brand, user, checked === true) : store.reject(org, key, brand, user));
    return this.inventoryView(org, file);
  }

  // Saves the intended target of a draft. It opens no page and sends nothing.
  @Post(':id/target')
  async target(@Req() req: Session, @Param('id') id: string, @Body() body: unknown) {
    const { org, user, file } = await this.scope(req);
    const { key, revision } = (body ?? {}) as { key?: unknown; revision?: unknown };
    if (typeof key !== 'string' || typeof revision !== 'string') throw new BadRequestException('Select a target and draft revision');
    const draft = await this.db.post.findFirst({
      where: { ...eligible(org, socialProviders), id },
      select: { updatedAt: true, integration: { select: { providerIdentifier: true, internalId: true, profile: true } } },
    });
    if (!draft) throw new NotFoundException();
    if (revision !== draft.updatedAt.toISOString()) throw new ConflictException('Draft changed');
    await this.withStore(() => inventory(file), store => store.associate(org, { id, revision,
      provider: draft.integration.providerIdentifier, internalId: draft.integration.internalId, handle: draft.integration.profile }, key, user));
    return this.inventoryView(org, file);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  async status(@Req() req: Session, @Param('id') id: string) {
    const { org, file, directory } = await this.scope(req);
    await this.draft(org, id);
    if (directory) return this.withStore(() => handoffs(file, directory), store => ({ run: publicHandoff(store.status(org, id)) }));
    return this.withStore(() => ledger(file), store => ({ run: publicRun(store.status(org, id)) }));
  }

  @Post(':id/review')
  async review(@Req() req: Session, @Param('id') id: string) {
    const { org, file, directory } = await this.scope(req);
    // Review reads synthetic receipts, which say nothing about a local run.
    if (directory) throw new NotFoundException();
    await this.draft(org, id);
    return this.withStore(() => ledger(file), store => ({ run: publicRun(store.review(org, id)) }));
  }

  // The operator names the outcome they reviewed. A different stored outcome is refused.
  @Post(':id/reset')
  async reset(@Req() req: Session, @Param('id') id: string, @Body() body: unknown) {
    const { org, user, file, directory } = await this.scope(req);
    const { reviewed } = (body ?? {}) as { reviewed?: unknown };
    if (typeof reviewed !== 'string') throw new BadRequestException('Name the outcome you reviewed');
    await this.draft(org, id);
    return this.withStore(() => directory ? handoffs(file, directory) : ledger(file), store => {
      store.reset(org, id, user, reviewed);
      return { run: null };
    });
  }

  // The raw bytes of one file the owner picked in the panel.
  @Post(':id/media')
  async media(@Req() req: Session, @Param('id') id: string,
    @Query('type') type: string, @Query('size') size: string, @Query('sha256') sha256: string) {
    const { org, file, directory } = await this.scope(req);
    if (!directory) throw new NotFoundException();
    if (req.headers['content-type'] !== 'application/octet-stream' || req.headers['content-length'] !== size ||
      typeof type !== 'string' || typeof sha256 !== 'string') throw new BadRequestException('MEDIA_INVALID');
    await this.draft(org, id);
    return this.withStore(() => handoffs(file, directory), async store => {
      await store.stage(org, id, { type, size: Number(size), sha256 }, req);
      return { sha256 };
    });
  }

  @Post(':id')
  async run(@Req() req: Session, @Param('id') id: string, @Body() body: unknown) {
    const { org, root, file, directory } = await this.scope(req);
    const { profile, revision, files } = (body ?? {}) as { profile?: unknown; revision?: unknown; files?: unknown };
    if (typeof profile !== 'string' || (!directory && !accounts.has(profile)) || typeof revision !== 'string') {
      throw new BadRequestException('Select an exact profile and draft revision');
    }
    const draft = await this.draft(org, id);
    if (revision !== draft.updatedAt.toISOString()) throw new ConflictException('Draft changed');
    if (directory) {
      if (!Array.isArray(files) || files.some(item => typeof item !== 'string') || files.length !== mediaCount(draft.image)) {
        throw new BadRequestException('Select one file for each media item in the draft');
      }
      return this.withStore(() => handoffs(file, directory), async store => ({
        run: publicHandoff(await withMacHarness(root, call => store.run({
          org, draft: id, integration: draft.integrationId, revision, provider: draft.integration.providerIdentifier,
          profile, account: draft.integration.internalId, content: draft.content, files,
        }, call))),
      }));
    }
    const media: Asset[] = [];
    let handoff = false;
    try {
      const items: unknown = JSON.parse(draft.image ?? '[]');
      if (!Array.isArray(items) || items.length > 10) throw new Error('MEDIA_INVALID');
      for (const item of items) {
        const fixture = fixtures.get(item?.path);
        if (!fixture) throw new Error('MEDIA_UNSUPPORTED');
        media.push(fixture);
      }
    } catch {
      handoff = true;
    }
    if (!siteAccepts(draft.integration.providerIdentifier, media)) handoff = true;

    return this.withStore(() => ledger(file), async store => ({
      run: publicRun(await withLocalHarness(root, call => store.run({
        org, draft: id, integration: draft.integrationId, revision,
        profile, account: draft.integration.internalId, content: draft.content,
        media: handoff ? [] : media, handoff,
      }, call))),
    }));
  }
}
