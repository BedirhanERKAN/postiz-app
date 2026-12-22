import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException,
  Get, Header, NotFoundException, Param, Post, Req, ServiceUnavailableException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { isAbsolute } from 'node:path';
import { PrismaService } from '../../../../../libraries/nestjs-libraries/src/database/prisma/prisma.service';
import { fixtures } from '../../services/harness724/fixtures';
import { withLocalHarness, accounts } from '../../services/harness724/mcp';
import { ledger, profiles, publicRun } from '../../services/harness724/workflow';
import type { Asset } from '../../services/harness724/workflow';

type Session = Request & { org?: { id: string }; user?: { id: string } };

function eligible(org: string): Prisma.PostWhereInput {
  return {
    organizationId: org, state: 'DRAFT', deletedAt: null, parentPostId: null,
    releaseId: null, releaseURL: null, publishedAt: null, submittedForOrderId: null,
    childrenPost: { none: { deletedAt: null } },
    integration: { is: { organizationId: org, disabled: false, deletedAt: null,
      inBetweenSteps: false, providerIdentifier: { in: ['instagram', 'tiktok'] } } },
  };
}

@Controller('/harness724')
export class Harness724Controller {
  constructor(private readonly db: PrismaService) {}

  private async scope(req: Session) {
    if (process.env.POSTIZ_HARNESS724_MODE !== 'offline') throw new NotFoundException();
    const root = process.env.POSTIZ_HARNESS724_SCHEMA_ROOT;
    const file = process.env.POSTIZ_HARNESS724_LEDGER;
    const org = req.org?.id;
    const user = req.user?.id;
    if (!org || !user || req.cookies?.impersonate || req.headers.impersonate) throw new ForbiddenException();
    const membership = await this.db.userOrganization.findFirst({
      where: { userId: user, organizationId: org, disabled: false, role: { in: ['ADMIN', 'SUPERADMIN'] } },
      select: { id: true },
    });
    if (!membership) throw new ForbiddenException();
    if (!root || !file || !isAbsolute(root) || !isAbsolute(file)) throw new ServiceUnavailableException();
    return { org, root, file };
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
    const { org, root } = await this.scope(req);
    const drafts = await this.db.post.findMany({
      where: eligible(org), take: 100, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      select: { id: true, updatedAt: true, integration: { select: { name: true, providerIdentifier: true } } },
    });
    try {
      return { drafts, profiles: await withLocalHarness(root, profiles), pilotEnabled: false };
    } catch {
      throw new ServiceUnavailableException('Harness MCP schemas unavailable');
    }
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  async status(@Req() req: Session, @Param('id') id: string) {
    const { org, file } = await this.scope(req);
    await this.draft(org, id);
    const store = ledger(file);
    try {
      return { run: publicRun(store.status(org, id)) };
    } finally {
      store.close();
    }
  }

  @Post(':id/review')
  async review(@Req() req: Session, @Param('id') id: string) {
    const { org, file } = await this.scope(req);
    await this.draft(org, id);
    const store = ledger(file);
    try {
      return { run: publicRun(store.review(org, id)) };
    } finally {
      store.close();
    }
  }

  @Post(':id')
  async run(@Req() req: Session, @Param('id') id: string, @Body() body: unknown) {
    const { org, root, file } = await this.scope(req);
    const { profile, revision } = (body ?? {}) as { profile?: unknown; revision?: unknown };
    if (typeof profile !== 'string' || !accounts.has(profile) || typeof revision !== 'string') {
      throw new BadRequestException('Select an exact profile and draft revision');
    }
    const draft = await this.draft(org, id);
    if (revision !== draft.updatedAt.toISOString()) throw new ConflictException('Draft changed');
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
    if (draft.integration.providerIdentifier === 'tiktok' &&
      (media.length !== 1 || media[0].type !== 'video/mp4')) handoff = true;
    if (!draft.content.trim() && !media.length) handoff = true;

    const store = ledger(file);
    try {
      const run = await withLocalHarness(root, call => store.run({
        org, draft: id, integration: draft.integrationId, revision,
        profile, account: draft.integration.internalId, content: draft.content,
        media: handoff ? [] : media, handoff,
      }, call));
      return { run: publicRun(run) };
    } catch (error) {
      if (error instanceof Error && error.message === 'DRAFT_ALREADY_RESERVED') {
        throw new ConflictException('Draft already reserved for review');
      }
      throw new ServiceUnavailableException('Offline rehearsal unavailable');
    } finally {
      store.close();
    }
  }
}
