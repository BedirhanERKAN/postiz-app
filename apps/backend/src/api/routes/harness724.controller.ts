import {queue as deliveryQueue, Item as DeliveryItem} from '../../services/harness724/delivery'
import {realpath as canonical,open as openFile} from 'node:fs/promises'
import {createHash as hashFile} from 'node:crypto'
import {sep as pathSeparator} from 'node:path'
import {
  BadRequestException, Body, ConflictException, Controller, ForbiddenException,
  Get, Header, HttpException, NotFoundException, Param, Post, Query, Req, ServiceUnavailableException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { Prisma } from '@prisma/client';
import { isAbsolute, join, resolve } from 'node:path';
import { PrismaService } from '../../../../../libraries/nestjs-libraries/src/database/prisma/prisma.service';
import { cloudAccount, cloudChannels, cloudLink, cloudTarget, seal } from '../../services/harness724/cloud';
import type { CloudLink } from '../../services/harness724/cloud';
import { checkStaged, choices, onLoopback, prepare, preview, testComposer } from '../../services/harness724/composer';
import { discover, socialSites } from '../../services/harness724/discovery';
import { fixtures } from '../../services/harness724/fixtures';
import { handoffs, privateFolder, publicHandoff, siteAccepts, sites } from '../../services/harness724/local';
import { inventory } from '../../services/harness724/inventory';
import { withLocalHarness, withMacHarness, accounts } from '../../services/harness724/mcp';
import { previewFiles, previews, stagePreview } from '../../services/harness724/preview130';
import { finalPosts, finalTargets, schedule } from '../../services/harness724/schedule';
import type { FinalPost } from '../../services/harness724/schedule';
import { keyFor, ledger, profiles, publicRun } from '../../services/harness724/workflow';
import type { Asset, Mcp } from '../../services/harness724/workflow';

type Session = Request & { org?: { id: string }; user?: { id: string } };

const cloudProviders = socialSites.get('instagram')?.providers ?? [];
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
  if (['MEDIA_INVALID', 'MEDIA_SIZE', 'MEDIA_CHECKSUM', 'MEDIA_LIMIT', 'FILE_NOT_STAGED', 'FILE_DIFFERENT', 'UPLOAD_UNSUPPORTED', 'ONE_FILE',
    'POST_INVALID', 'TEXT_TOO_LONG', 'TITLE_REQUIRED', 'AUDIENCE_REQUIRED', 'MEDIA_REQUIRED', 'MEDIA_UNSUPPORTED', 'TIME_INVALID'].includes(message)) {
    return new BadRequestException(message);
  }
  if (['PROFILE_NOT_LISTED', 'BRAND_INVALID'].includes(message)) return new BadRequestException(message);
  if (['TARGET_UNKNOWN', 'BRAND_UNKNOWN', 'PREVIEW_UNKNOWN'].includes(message)) return new NotFoundException(message);
  if (['REFRESH_RUNNING', 'ALIAS_IN_USE', 'TARGET_STALE', 'TARGET_HAS_BRAND', 'AMBIGUOUS_TARGET', 'TARGET_UNCONFIRMED',
    'PLATFORM_MISMATCH', 'CHANNEL_MISMATCH', 'CHANNEL_UNPROVEN', 'TARGET_CHANGED', 'PREPARATION_OPEN',
    'UPLOAD_RUNNING', 'BRIDGE_NOT_RUNNING', 'BRIDGE_MODE', 'BATCH_DIFFERENT', 'SCHEDULE_FULL', 'CANCEL_REFUSED',
    'FINAL_SUPPORT_UNKNOWN', 'FINAL_NOT_PERMITTED', 'HARNESS_VERSION', 'FINAL_GATEWAY_MISSING', 'FINAL_EXTENSION_MISSING', 'COMPOSE_GATEWAY_MISSING', 'COMPOSE_EXTENSION_MISSING', 'MEDIA_PILOT_CLOSED'].includes(message)) return new ConflictException(message);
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
    // Fictional accounts of the test composer never share a file with real ones.
    const test = mode === 'local' ? testComposer() : undefined;
    return { org, user, root, file: test ? file + '.loopback' : file, directory: mode === 'local' ? directory : undefined, test,
      harness: <T>(operation: (call: Mcp) => Promise<T>) => mode === 'local'
        ? withMacHarness(root, call => operation(test ? onLoopback(test, call) : call)) : withLocalHarness(root, operation) };
  }

  // Postiz on a server, the owner's Chrome on their Mac. Only the list of allowed channels and the three preview routes
  // exist in this mode, for the one named owner. Nothing here reaches the Mac: it collects signed jobs itself, see tools/harness724/cloud-link.
  private async cloudScope(req: Session) {
    const org = req.org?.id;
    const user = req.user?.id;
    if (!org || !user || req.cookies?.impersonate || req.headers.impersonate || user !== process.env.POSTIZ_HARNESS724_OWNER) throw new ForbiddenException();
    return this.checkedScope(org,user)
  }
  private async checkedScope(org:string,user:string){
    if(!user || user!==process.env.POSTIZ_HARNESS724_OWNER)throw new ForbiddenException()
    const membership = await this.db.userOrganization.findFirst({
      where: { userId: user, organizationId: org, disabled: false, role: { in: ['SUPERADMIN'] } }, select: { id: true },
    });
    if (!membership) throw new ForbiddenException();
    const file = process.env.POSTIZ_HARNESS724_LEDGER;
    const directory = process.env.POSTIZ_HARNESS724_HANDOFF;
    if (!file || !directory || !isAbsolute(file) || !isAbsolute(directory)) throw new ServiceUnavailableException();
    let link: CloudLink;
    try {
      link = cloudLink(process.env.POSTIZ_HARNESS724_CLOUD_LINK);
    } catch {
      throw new ServiceUnavailableException('PREVIEW_UNAVAILABLE');
    }
    const test = testComposer();
    return { org, user, file: file + (test ? '.cloud.loopback' : '.cloud'), directory, test, link };
  }

  private previewAccess(req: Session): Promise<{ org: string; user: string; file: string; directory?: string; test?: string; link?: CloudLink }> {
    return process.env.POSTIZ_HARNESS724_MODE === 'cloud' ? this.cloudScope(req) : this.scope(req);
  }

  // The panel's whole choice in cloud mode. It comes from the owner's list and this database alone. Postiz's own channel
  // list is not used, because loading that one can ask the social sites for permissions in the background.
  private async cloudOptions({ org, link, test }: { org: string; link: CloudLink; test?: string }) {
    const rows = await this.db.integration.findMany({
      where: { id: { in: link.channels.map(item => item.integration) }, organizationId: org, disabled: false, deletedAt: null,
        inBetweenSteps: false, refreshNeeded: false, providerIdentifier: { in: cloudProviders } },
      select: { id: true, name: true, profile: true },
    });
    return { mode: 'cloud', ...(process.env.PZ724_DELIVERY==='preview' ? { delivery: true, targets: await this.finalOptions(org, link) } : {}), drafts: [] as never[], pilotEnabled: false, profiles: [] as never[], test: Boolean(test), channels: cloudChannels(link, rows) };
  }

  // The targets of the panel: every platform once, with the listed channels that can be proven there.
  private async finalOptions(org: string, link: CloudLink) {
    const rows = await this.db.integration.findMany({
      where: { id: { in: link.channels.map(item => item.integration) }, organizationId: org, disabled: false, deletedAt: null, inBetweenSteps: false, refreshNeeded: false },
      select: { id: true, name: true, profile: true, internalId: true, providerIdentifier: true },
    });
    return [...finalTargets].map(([platform, { providers, ...rules }]) => ({ platform, ...rules, channels: rows.filter(row => providers.includes(row.providerIdentifier)).flatMap(row => {
      const found = cloudTarget(link, platform, row);
      return found ? [{ id: row.id, name: row.name, ...found }] : [];
    }) }));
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
    if (process.env.POSTIZ_HARNESS724_MODE === 'cloud') return this.cloudOptions(await this.cloudScope(req));
    const { org, directory, harness } = await this.scope(req);
    const drafts = await this.db.post.findMany({
      where: eligible(org), take: 100, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      select: { id: true, updatedAt: true, integration: { select: { name: true, providerIdentifier: true } } },
    });
    try {
      return {
        mode: directory ? 'local' : 'offline', drafts, pilotEnabled: false,
        // Saved handoffs stay readable while the owner's Chrome is disconnected.
        profiles: await (directory ? harness(profiles).catch((): string[] => []) : harness(profiles)),
      };
    } catch {
      throw new ServiceUnavailableException('Harness MCP schemas unavailable');
    }
  }

  private async inventoryView({ org, file, directory, test }: { org: string; file: string; directory?: string; test?: string }) {
    const drafts = await this.db.post.findMany({
      where: eligible(org, socialProviders), take: 100, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      select: { id: true, updatedAt: true,
        integration: { select: { name: true, providerIdentifier: true, internalId: true, profile: true } } },
    });
    return this.withStore(() => inventory(file), store => ({
      ...store.view(org, drafts.map(({ id, updatedAt, integration }) => ({ id, revision: updatedAt.toISOString(),
        provider: integration.providerIdentifier, internalId: integration.internalId, handle: integration.profile }))),
      platforms: [...socialSites.keys()],
      expandable: [...socialSites].filter(([, site]) => site.expand).map(([platform]) => platform),
      enterable: directory ? [...socialSites].filter(([, site]) => site.composer).map(([platform]) => platform) : [],
      composer: test ? 'test' : directory ? 'open' : null,
      drafts: drafts.map(({ id, updatedAt, integration }) => ({ id, updatedAt, name: integration.name,
        platform: [...socialSites].find(([, site]) => site.providers.includes(integration.providerIdentifier))?.[0] })),
    }));
  }

  // These routes come before ':id' so that 'inventory' is never read as a draft id.
  @Get('inventory')
  @Header('Cache-Control', 'no-store')
  async inventory(@Req() req: Session) {
    return this.inventoryView(await this.scope(req));
  }

  // Reads one platform in one exact profile, so the panel can show progress.
  @Post('inventory/refresh')
  async refresh(@Req() req: Session, @Body() body: unknown) {
    const scope = await this.scope(req);
    const { org, file, harness } = scope;
    const { profile, platform, expand = false } = (body ?? {}) as { profile?: unknown; platform?: unknown; expand?: unknown };
    if (typeof profile !== 'string' || !profile || profile.length > 60 || typeof platform !== 'string' || !socialSites.has(platform)) {
      throw new BadRequestException('Select an exact profile and platform');
    }
    // The one press is a separate choice for this read. It is never assumed or remembered.
    if (typeof expand !== 'boolean' || (expand && !socialSites.get(platform)!.expand)) throw new BadRequestException('This list cannot be expanded');
    await this.withStore(() => inventory(file), async store => {
      const token = store.begin(org, profile, platform);
      try {
        const reading = await harness(call => discover(platform, profile, call, undefined, expand));
        store.save(org, profile, platform, token, reading);
      } finally {
        store.release(token);
      }
    });
    return this.inventoryView(scope);
  }

  // One file in the composer of an account the owner typed, up to the preview before sharing.
  @Post('compose/preview')
  async preview(@Req() req: Session, @Body() body: unknown) {
    const scope = await this.scope(req);
    if (!scope.directory) throw new NotFoundException();
    const { profile, platform, handle, checked, files } = (body ?? {}) as Record<string, unknown>;
    const site = typeof platform === 'string' ? socialSites.get(platform) : undefined;
    const name = typeof handle === 'string' ? handle.replace(/^@/, '').toLowerCase() : '';
    if (!site?.composer || typeof profile !== 'string' || !profile || profile.length > 60 || checked !== true || !name ||
      site.identify(new URL('/' + encodeURIComponent(name) + '/', site.url))?.handle !== name) {
      throw new BadRequestException('HANDLE_INVALID');
    }
    await this.withStore(() => inventory(scope.file), async store => {
      const chosen = choices(files);
      // The preview shows one file at a time, so only one can be proven.
      if (chosen.length !== 1) throw new Error('ONE_FILE');
      await checkStaged(chosen);
      const { run, target } = store.reserveEntered(scope.org, profile, platform as string, name, chosen, scope.user);
      store.settle(run, await scope.harness(call => preview(target, chosen, call))
        .catch(() => ({ status: 'REVIEW' as const, reason: 'OUTCOME_UNCERTAIN', tab: 'OPEN' as const })));
    });
    return this.inventoryView(scope);
  }

  // Opens the target the owner chose. Files only reach the test composer here.
  @Post('compose')
  async compose(@Req() req: Session, @Body() body: unknown) {
    const scope = await this.scope(req);
    const { org, user, file, directory, test, harness } = scope;
    if (!directory) throw new NotFoundException();
    const { key, target: id, checked, files = [] } = (body ?? {}) as { key?: unknown; target?: unknown; checked?: unknown; files?: unknown };
    if (typeof key !== 'string' || typeof id !== 'string' || checked !== true) throw new BadRequestException('Select a target and compare its id');
    await this.withStore(() => inventory(file), async store => {
      if (!test && (!Array.isArray(files) || files.length)) throw new Error('UPLOAD_UNSUPPORTED');
      const chosen = test ? choices(files) : [];
      await checkStaged(chosen);
      const { run, target } = store.reserve(org, key, id, chosen, user);
      // Without an answer the stored outcome stays uncertain.
      store.settle(run, await harness(call => prepare(target, chosen, call, test))
        .catch(() => ({ status: 'REVIEW' as const, reason: 'OUTCOME_UNCERTAIN', tab: 'OPEN' as const })));
    });
    return this.inventoryView(scope);
  }

  @Post('compose/clear')
  async clearPreparation(@Req() req: Session, @Body() body: unknown) {
    const scope = await this.scope(req);
    const { id, reviewed } = (body ?? {}) as { id?: unknown; reviewed?: unknown };
    if (!scope.directory) throw new NotFoundException();
    if (typeof id !== 'string' || typeof reviewed !== 'string') throw new BadRequestException('Name the outcome you reviewed');
    await this.withStore(() => inventory(scope.file), store => store.clear(scope.org, id, reviewed, scope.user));
    return this.inventoryView(scope);
  }

  // Previews run in the bridge that the owner starts on this Mac. Files wait in a private folder of their own.
  private previewScope({ org, user, file, directory, test, link }: { org: string; user: string; file: string; directory?: string; test?: string; link?: CloudLink }) {
    if (!directory) throw new NotFoundException();
    const shared = process.env.POSTIZ_HARNESS724_PREVIEW130_DIR;
    if (!shared || !isAbsolute(shared)) throw new ServiceUnavailableException('PREVIEW_UNAVAILABLE');
    return { staged: join(directory, 'preview130', keyFor(org, user)), open: () => {
      privateFolder(directory);
      return previews(file, resolve(shared), Boolean(test), undefined, link && ((who, request) => seal(link, who, request)));
    } };
  }

  // The raw bytes of one file for a preview. Its name is checked but never becomes a path here.
  @Post('preview130/media')
  async previewMedia(@Req() req: Session, @Query('name') name: string, @Query('type') type: string,
    @Query('size') size: string, @Query('sha256') sha256: string, @Query('final') final?: string) {
    const { staged, open } = this.previewScope(await this.previewAccess(req));
    // A file for the last screen of these profiles is refused before its bytes are read.
    if (final !== undefined) await this.finalReady(open, String(final).split('\n'));
    if (req.headers['content-type'] !== 'application/octet-stream' || req.headers['content-length'] !== size) throw new BadRequestException('MEDIA_INVALID');
    return this.withStore(open, async () => {
      const [media] = previewFiles([{ name, type, size: Number(size), sha256 }]);
      await stagePreview(staged, media, req);
      return { sha256 };
    });
  }

  // Asks for one preview of the account behind a Postiz channel. It answers at once and never publishes.

  private timer724?:ReturnType<typeof setInterval>
  private ticking=false
  onModuleInit(){
    if(process.env.PZ724_DELIVERY==='preview'&&process.env.POSTIZ_HARNESS724_MODE==='cloud'){
      this.timer724=setInterval(()=>{void this.tick724().catch(()=>console.error('724 delivery paused'))},2000)
      this.timer724.unref()
    }
  }
  onModuleDestroy(){clearInterval(this.timer724)}
  @Get('delivery724')
  async deliveryStatus(@Req() req:Session){
    if(process.env.PZ724_DELIVERY!=='preview'||process.env.POSTIZ_HARNESS724_MODE!=='cloud')throw new NotFoundException()
    const {org,user,directory}=await this.cloudScope(req)
    const q=deliveryQueue(directory)
    try{return q.list(org,user)}finally{q.close()}
  }
  private async tick724(){
    if(this.ticking)return
    this.ticking=true
    try{
      const directory=process.env.POSTIZ_HARNESS724_HANDOFF||''
      if(isAbsolute(directory)){
        // One preview is open at a time, so the older queue waits while one of these runs.
        const store=schedule(directory,Boolean(testComposer()))
        try{await this.finalStep(store);if(store.busy())return}finally{store.close()}
      }
      const q=deliveryQueue(directory)
      try{await q.step(async job=>this.prepare724(job),async(job,ref)=>{
        const scope=await this.checkedScope(job.org,job.user)
        const status=await this.withStore(this.previewScope(scope).open,store=>store.status(job.org,job.user,ref))
        return status.status
      })}finally{q.close()}
    }finally{this.ticking=false}
  }
  private async prepare724(job:DeliveryItem){
    const scope=await this.checkedScope(job.org,job.user)
    const target=scope.link.channels.find(c=>c.integration===job.channel)
    if(!target||!['instagram','instagram-standalone'].includes(job.provider)||!job.media.length||job.media.length>2)throw Error('ADAPTER_REQUIRED')
    const base=process.env.UPLOAD_DIRECTORY
    if(!base||!isAbsolute(base))throw Error('LOCAL_MEDIA_REQUIRED')
    const root=await canonical(base)
    const {staged}=this.previewScope(scope)
    const files=[]
    for(const id of job.media){
      const row=await this.db.media.findFirst({where:{id,organizationId:job.org,deletedAt:null},select:{path:true}})
      if(!row)throw Error('MISSING')
      const path=await canonical(row.path)
      if(!path.startsWith(root+pathSeparator))throw Error('OUTSIDE')
      const ext=path.split('.').pop()?.toLowerCase()||''
      const type=({png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',mp4:'video/mp4'} as Record<string,string>)[ext]
      if(!type)throw Error('FORMAT')
      const handle=await openFile(path,'r')
      try{
        const info=await handle.stat()
        if(!info.isFile()||info.size>5242880)throw Error('SIZE')
        const bytes=await handle.readFile()
        const sha256=hashFile('sha256').update(bytes).digest('hex')
        const file={name:'preview-'+sha256.slice(0,16)+'.'+ext,size:bytes.length,type,sha256}
        await stagePreview(staged,file,(async function*(){yield bytes})())
        files.push(file)
      }finally{await handle.close()}
    }
    const result=await this.runPreview(scope,{integrationId:job.channel,profile:target.profile,target:'handle:'+target.account,files})
    return result.id
  }
  // Posts for the last screen before publishing, now or at a time. They stay in a store of their own: no Postiz post, queue or
  // workflow is written, and the bridge that shows them cannot publish.
  private async finalScope(req: Session) {
    if (process.env.PZ724_DELIVERY !== 'preview' || process.env.POSTIZ_HARNESS724_MODE !== 'cloud') throw new NotFoundException();
    const scope = await this.cloudScope(req);
    return { ...scope, open: () => schedule(scope.directory, Boolean(scope.test)) };
  }

  @Get('final724')
  @Header('Cache-Control', 'no-store')
  async finalStatus(@Req() req: Session) {
    const { org, user, open } = await this.finalScope(req);
    return this.withStore(open, store => store.list(org, user));
  }

  // What the Mac can do for each listed profile, so the panel can say why before a file leaves the browser.
  @Get('final724/ready')
  @Header('Cache-Control', 'no-store')
  async finalSupport(@Req() req: Session) {
    const scope = await this.finalScope(req);
    return this.withStore(this.previewScope(scope).open, async runs => {
      const profiles = [...new Set(scope.link.channels.map(item => item.profile))];
      return Object.fromEntries(await Promise.all(profiles.map(async profile => [profile, await runs.support(profile)] as const)));
    });
  }

  private finalReady(open: () => ReturnType<typeof previews>, profiles: string[]) {
    return this.withStore(open, async runs => {
      for (const profile of profiles) {
        const { reason } = await runs.support(profile);
        if (reason) throw new Error(reason);
      }
    });
  }

  @Post('final724')
  async finalPlan(@Req() req: Session, @Body() body: unknown) {
    const scope = await this.finalScope(req);
    const { org, user, link, open } = scope;
    const { batch, at, posts } = (body ?? {}) as Record<string, unknown>;
    if (Object.keys(body ?? {}).sort().join() !== 'at,batch,posts' || typeof batch !== 'string' || !/^[0-9a-f-]{36}$/.test(batch) ||
      (at !== null && (typeof at !== 'string' || !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(at) || !Number.isFinite(Date.parse(at))))) throw new BadRequestException('POST_INVALID');
    return this.withStore(open, async store => {
      const chosen = finalPosts(posts);
      for (const post of chosen) await this.finalChannel(org, link, post);
      const withFile = chosen.filter(post => post.files.length).map(post => post.profile);
      if (withFile.length) await this.finalReady(this.previewScope(scope).open, withFile);
      // Without a time a batch is due at once. Its id then stands for the press, so a repeated press finds it again.
      const known = store.list(org, user).find(item => item.batch === batch);
      await store.add(org, user, batch, at === null ? known?.due ?? Date.now() : Date.parse(at as string), chosen, this.previewScope(scope).staged);
      return store.list(org, user).filter(item => item.batch === batch);
    });
  }

  @Post('final724/cancel')
  async finalCancel(@Req() req: Session, @Body() body: unknown) {
    const scope = await this.finalScope(req);
    const { org, user, open } = scope;
    const { id } = (body ?? {}) as { id?: unknown };
    if (typeof id !== 'string') throw new BadRequestException('POST_INVALID');
    return this.withStore(open, async store => {
      const ref = store.cancel(org, user, id);
      if (ref) await this.withStore(this.previewScope(scope).open, runs => runs.cancel(org, user, ref));
      return store.list(org, user);
    });
  }

  // Read again when the job starts: a channel can be removed, renamed or taken off the list while a post waits.
  private async finalChannel(org: string, link: CloudLink, post: FinalPost) {
    const row = await this.db.integration.findFirst({
      where: { id: post.integration, organizationId: org, disabled: false, deletedAt: null, inBetweenSteps: false, refreshNeeded: false, providerIdentifier: { in: finalTargets.get(post.platform)!.providers } },
      select: { id: true, name: true, profile: true, internalId: true },
    });
    if (!row) throw new NotFoundException('CHANNEL_UNKNOWN');
    const found = cloudTarget(link, post.platform, row);
    if (!found || found.profile !== post.profile || found.target !== post.target) throw new ConflictException('TARGET_UNCONFIRMED');
    return { account: found.account, label: row.name.slice(0, 100) };
  }

  private async finalStep(store: ReturnType<typeof schedule>) {
    await store.step(async (post, { org, operator }) => {
      const scope = await this.checkedScope(org, operator);
      const { account, label } = await this.finalChannel(org, scope.link, post);
      const { staged, open } = this.previewScope(scope);
      // Asked again: it can have changed while the post waited.
      if (post.files.length) await this.finalReady(open, [post.profile]);
      return this.withStore(open, async runs => {
        for (const file of post.files) {
          const bytes = await store.bytes(file);
          await stagePreview(staged, file, (async function* () { yield bytes; })());
        }
        return (await runs.start({ org, operator, integration: post.integration, platform: post.platform, profile: post.profile, account, files: post.files,
          post: { text: post.text, title: post.title, label, kids: post.kids } }, staged)).id;
      });
    }, async ({ org, operator }, ref) => this.withStore(this.previewScope(await this.checkedScope(org, operator)).open, runs => runs.status(org, operator, ref)));
  }

  @Post('preview130')
  async startPreview(@Req() req: Session, @Body() body: unknown) {
    const scope = await this.previewAccess(req);
    return this.runPreview(scope,body)
  }
  private async runPreview(scope:Awaited<ReturnType<Harness724Controller['previewAccess']>>,body:unknown){
    const { org, user, file, link } = scope;
    const { staged, open } = this.previewScope(scope);
    const { integrationId, profile, target: id, files } = (body ?? {}) as Record<string, unknown>;
    if (Object.keys(body ?? {}).sort().join() !== 'files,integrationId,profile,target' || typeof integrationId !== 'string' || !integrationId ||
      typeof profile !== 'string' || !profile || profile.length > 60 || typeof id !== 'string') throw new BadRequestException('PREVIEW_INVALID');
    return this.withStore(open, async store => {
      const chosen = previewFiles(files);
      const channel = await this.db.integration.findFirst({
        where: { id: integrationId, organizationId: org, disabled: false, deletedAt: null, inBetweenSteps: false, ...(link && { refreshNeeded: false }) },
        select: { providerIdentifier: true, internalId: true, profile: true },
      });
      if (!channel) throw new NotFoundException('CHANNEL_UNKNOWN');
      const [platform, site] = [...socialSites].find(([, item]) => item.providers.includes(channel.providerIdentifier)) ?? [];
      if (!platform || !site?.composer) throw new ConflictException(site?.autosaves ? 'DRAFT_AUTOSAVE' : 'COMPOSER_UNKNOWN');
      if (link) {
        // No page can be read from here. The bridge on the Mac reads the signed-in account before it asks for anything.
        if (platform !== 'instagram') throw new Error('PLATFORM_MISMATCH');
        const account = cloudAccount(link, integrationId, profile, id, channel.profile);
        return store.start({ org, operator: user, integration: integrationId, platform, profile, account, files: chosen }, staged);
      }
      const target = await this.withStore(() => inventory(file), accounts => accounts.channelTarget(org, profile, id,
        { provider: channel.providerIdentifier, internalId: channel.internalId, handle: channel.profile }));
      return store.start({ org, operator: user, integration: integrationId, platform, profile, account: target.handle, files: chosen }, staged);
    });
  }

  @Get('preview130/:id')
  @Header('Cache-Control', 'no-store')
  async previewStatus(@Req() req: Session, @Param('id') id: string) {
    const scope = await this.previewAccess(req);
    return this.withStore(this.previewScope(scope).open, store => store.status(scope.org, scope.user, id));
  }

  @Post('inventory/brands')
  async brand(@Req() req: Session, @Body() body: unknown) {
    const scope = await this.scope(req);
    const { org, file } = scope;
    const { name, aliases = [] } = (body ?? {}) as { name?: unknown; aliases?: unknown };
    if (typeof name !== 'string' || !Array.isArray(aliases) || aliases.some(item => typeof item !== 'string')) {
      throw new BadRequestException('BRAND_INVALID');
    }
    await this.withStore(() => inventory(file), store => store.addBrand(org, name, aliases));
    return this.inventoryView(scope);
  }

  // Suggestions are never applied on their own. An operator decides each one.
  @Post('inventory/decide')
  async decide(@Req() req: Session, @Body() body: unknown) {
    const scope = await this.scope(req);
    const { org, user, file } = scope;
    const { key, brand, decision, checked } = (body ?? {}) as Record<string, unknown>;
    if (typeof key !== 'string' || typeof brand !== 'string' || (decision !== 'confirm' && decision !== 'reject')) {
      throw new BadRequestException('Select a target, a brand and a decision');
    }
    await this.withStore(() => inventory(file), store => decision === 'confirm'
      ? store.confirm(org, key, brand, user, checked === true) : store.reject(org, key, brand, user));
    return this.inventoryView(scope);
  }

  // Saves the intended target of a draft. It opens no page and sends nothing.
  @Post(':id/target')
  async target(@Req() req: Session, @Param('id') id: string, @Body() body: unknown) {
    const scope = await this.scope(req);
    const { org, user, file } = scope;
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
    return this.inventoryView(scope);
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
    const { org, file, directory, test, harness } = await this.scope(req);
    // Draft handoffs open real pages, which do not exist beside a test composer.
    if (test) throw new ConflictException('Drafts are not used with the test composer');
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
        run: publicHandoff(await harness(call => store.run({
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
      run: publicRun(await harness(call => store.run({
        org, draft: id, integration: draft.integrationId, revision,
        profile, account: draft.integration.internalId, content: draft.content,
        media: handoff ? [] : media, handoff,
      }, call))),
    }));
  }
}
