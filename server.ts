/**
 * Omniver Express server entrypoint.
 * Serves `/api/proxy` (SSRF-guarded registry relay), `/api/storage/*` persistence routes,
 * `/api/auth/*` multi-user RBAC endpoints, `/api/sync/*` background sync controls,
 * and static Vite/Svelte assets in production (or Vite HMR middleware in development).
 */
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  authorizeWriteRequest,
  buildClearSessionCookie,
  buildSessionCookie,
  countUsersInDb,
  createUserInDb,
  deleteUserInDb,
  getSessionFromRequest,
  getUserByUsernameFromDb,
  hashPassword,
  isMultiUserAuthEnabled,
  listUsersFromDb,
  signSessionToken,
  verifyPassword,
} from './server/auth.ts';
import { dispatchPendingAlerts, listRecentAlertsFromDb } from './server/alerts.ts';
import {
  getSchedulerStatus,
  initScheduler,
  updateSchedulerInterval,
} from './server/scheduler.ts';
import {
  clearAllArchiveInDb,
  countPackagesInDb,
  deletePackageInDb,
  estimateStorageBreakdownFromDb,
  exportFullArchiveFromDb,
  getPackageArchiveMetaFromDb,
  getStorageHealth,
  importArchiveInDb,
  initDatabase,
  listAllArchiveMetaFromDb,
  loadPackageByIdFromDb,
  loadPackageColdDailyFromDb,
  loadPackageMonthlyFromDb,
  loadPackagesFromDb,
  loadSettingsFromDb,
  purgeArchiveInDb,
  queryPackagesFromDb,
  replaceAllPackagesInDb,
  saveSettingsToDb,
  upsertPackageArchiveInDb,
  upsertPackageInDb,
  upsertPackagesBatchInDb,
  validatePackageId,
  verifyWriteToken,
} from './server/db.ts';
import {
  cancelServerSyncJob,
  getServerSyncStatus,
  startServerSyncJob,
} from './server/syncQueue.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_PROXY_HOSTS = new Set<string>([
  'registry.npmjs.org',
  'api.npmjs.org',
  'data.jsdelivr.com',
  'jsr.io',
  'api.jsr.io',
  'unpkg.com',
  'bundlephobia.com',
  'rubygems.org',
  'bestgems.org',
  'pypi.org',
  'pypistats.org',
  'crates.io',
  'packagist.org',
  'repo.packagist.org',
  'azuresearch-usnc.nuget.org',
  'api.nuget.org',
  'community.chocolatey.org',
  'www.powershellgallery.com',
  'hex.pm',
  'aur.archlinux.org',
  'flathub.org',
  'api.snapcraft.io',
  'sources.debian.org',
  'src.fedoraproject.org',
  'hub.docker.com',
  'marketplace.visualstudio.com',
  'open-vsx.org',
  'api.github.com',
  'gitlab.com',
  'api.osv.dev',
]);

function validateRegistryTarget(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '443') return null;

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_PROXY_HOSTS.has(host)) return null;

  return parsed;
}

async function forwardUpstreamRequest(
  target: URL,
  method: 'GET' | 'POST',
  acceptHeader: string,
  jsonBody?: unknown
): Promise<{ status: number; contentType: string; body: Buffer } | { status: number; error: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9500);

  try {
    let currentTarget: URL = target;
    let upstream: globalThis.Response | null = null;

    for (let hop = 0; hop <= 3; hop++) {
      upstream = await fetch(currentTarget.toString(), {
        method,
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Omniver/1.0 (+https://github.com/sgkens/pkgpulse)',
          Accept: acceptHeader,
          ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
        },
        body: method === 'POST' && jsonBody !== undefined ? JSON.stringify(jsonBody) : undefined,
      });

      if (upstream.status >= 300 && upstream.status < 400) {
        const location = upstream.headers.get('location');
        if (!location) break;
        let resolved: URL;
        try {
          resolved = new URL(location, currentTarget);
        } catch {
          return { status: 403, error: 'Invalid upstream redirect URL.' };
        }
        const validatedRedirect = validateRegistryTarget(resolved.toString());
        if (!validatedRedirect) {
          return { status: 403, error: 'Upstream redirected outside allowed hosts.' };
        }
        currentTarget = validatedRedirect;
        continue;
      }
      break;
    }

    if (!upstream) {
      return { status: 502, error: 'Upstream registry request failed.' };
    }

    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    const body = Buffer.from(await upstream.arrayBuffer());
    return { status: upstream.status, contentType, body };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      status: isAbort ? 504 : 502,
      error: isAbort ? 'Upstream registry request timed out.' : 'Upstream registry request failed.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function createApp(options: { attachFrontend?: boolean } = {}): Promise<express.Express> {
  await initDatabase();

  const app = express();
  const isProd = process.env.NODE_ENV === 'production';
  const attachFrontend = options.attachFrontend ?? true;

  app.use('/api/proxy', express.json({ limit: '128kb' }));
  app.use('/api/storage', express.json({ limit: '16mb' }));
  app.use('/api/sync', express.json({ limit: '256kb' }));
  app.use('/api/auth', express.json({ limit: '64kb' }));
  app.use('/api/alerts', express.json({ limit: '64kb' }));

  const requireWriteAccess: express.RequestHandler = async (req, res, next) => {
    const auth = await authorizeWriteRequest(req.headers.authorization, req.headers.cookie);
    if (!auth.ok) {
      res.status(auth.session ? 403 : 401).json({ error: auth.reason || 'Unauthorized.' });
      return;
    }
    next();
  };

  const requireAdminAccess: express.RequestHandler = async (req, res, next) => {
    const authEnabled = await isMultiUserAuthEnabled();
    if (!authEnabled) {
      if (!verifyWriteToken(req.headers.authorization)) {
        res.status(401).json({ error: 'Write token required.' });
        return;
      }
      next();
      return;
    }
    const session = getSessionFromRequest(req.headers.cookie);
    if (!session) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (session.role !== 'admin') {
      res.status(403).json({ error: 'Admin role required.' });
      return;
    }
    next();
  };

  app.get('/api/auth/session', async (req, res) => {
    const authEnabled = await isMultiUserAuthEnabled();
    const userCount = await countUsersInDb();
    const session = getSessionFromRequest(req.headers.cookie);
    res.json({
      authEnabled,
      needsSetup: userCount === 0,
      authenticated: Boolean(session),
      username: session?.username,
      role: session?.role,
    });
  });

  app.post('/api/auth/setup', async (req, res) => {
    const count = await countUsersInDb();
    if (count > 0) {
      res.status(409).json({ error: 'Initial admin user already exists.' });
      return;
    }
    const body = (req.body || {}) as { username?: string; password?: string };
    const username = (body.username || '').trim().toLowerCase();
    const password = body.password || '';
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }
    try {
      await createUserInDb(username, 'admin', hashPassword(password));
      const token = signSessionToken(username, 'admin');
      res.setHeader('Set-Cookie', buildSessionCookie(token));
      res.json({ ok: true, username, role: 'admin' });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Setup failed.' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    const body = (req.body || {}) as { username?: string; password?: string };
    const username = (body.username || '').trim().toLowerCase();
    const password = body.password || '';
    const user = await getUserByUsernameFromDb(username);
    if (!user || !verifyPassword(password, user.password_hash)) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }
    const token = signSessionToken(user.username, user.role);
    res.setHeader('Set-Cookie', buildSessionCookie(token));
    res.json({ ok: true, username: user.username, role: user.role });
  });

  app.post('/api/auth/logout', (_req, res) => {
    res.setHeader('Set-Cookie', buildClearSessionCookie());
    res.json({ ok: true });
  });

  app.get('/api/auth/users', requireAdminAccess, async (_req, res) => {
    const users = await listUsersFromDb();
    res.json({ users });
  });

  app.post('/api/auth/users', requireAdminAccess, async (req, res) => {
    const body = (req.body || {}) as { username?: string; password?: string; role?: string };
    const username = (body.username || '').trim().toLowerCase();
    const password = body.password || '';
    const role = body.role === 'admin' || body.role === 'viewer' ? body.role : 'editor';
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }
    try {
      await createUserInDb(username, role, hashPassword(password));
      res.json({ ok: true, username, role });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid user.' });
    }
  });

  app.delete('/api/auth/users/:username', requireAdminAccess, async (req, res) => {
    const target = decodeURIComponent(req.params.username || '').trim().toLowerCase();
    if (!target) {
      res.status(400).json({ error: 'Username required.' });
      return;
    }
    await deleteUserInDb(target);
    res.json({ ok: true });
  });

  app.get('/api/alerts/recent', async (_req, res) => {
    const alerts = await listRecentAlertsFromDb(50);
    res.json({ alerts });
  });

  app.post('/api/alerts/test', requireWriteAccess, async (req, res) => {
    const body = (req.body || {}) as { webhookUrl?: string };
    const pkgs = await loadPackagesFromDb();
    const result = await dispatchPendingAlerts(pkgs, body.webhookUrl);
    res.json({ ok: true, ...result });
  });

  app.get('/api/sync/schedule', (_req, res) => {
    res.json(getSchedulerStatus());
  });

  app.post('/api/sync/schedule', requireWriteAccess, (req, res) => {
    const body = (req.body || {}) as { intervalHours?: number };
    const status = updateSchedulerInterval(Number(body.intervalHours ?? 0));
    res.json(status);
  });

  app.get('/api/storage/health', async (_req, res) => {
    const health = await getStorageHealth();
    res.json(health);
  });

  app.get('/api/storage/bootstrap', async (req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.json({ health, packages: [], settings: null, breakdown: null, totalCount: 0, paginated: false });
      return;
    }
    const totalCount = await countPackagesInDb();
    const forceSummary = req.query.summary === '1' || totalCount > 2000;
    const [packages, settings, breakdown] = await Promise.all([
      forceSummary
        ? queryPackagesFromDb({ limit: 250, offset: 0, summaryOnly: true }).then((r) => r.items)
        : loadPackagesFromDb(),
      loadSettingsFromDb(),
      estimateStorageBreakdownFromDb(),
    ]);
    res.json({
      health,
      packages,
      settings,
      breakdown,
      totalCount,
      paginated: forceSummary,
    });
  });

  app.get('/api/storage/packages', async (req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    const hasPaging =
      req.query.limit !== undefined ||
      req.query.offset !== undefined ||
      req.query.summary === '1' ||
      req.query.q !== undefined ||
      req.query.name !== undefined ||
      req.query.ecosystem !== undefined ||
      req.query.scope !== undefined ||
      req.query.channel !== undefined;

    if (hasPaging) {
      const sortParam = String(req.query.sort || '');
      const validSort =
        sortParam === 'name' ||
        sortParam === 'pinned' ||
        sortParam === 'last_synced_at' ||
        sortParam === 'updated_at'
          ? sortParam
          : undefined;
      const result = await queryPackagesFromDb({
        limit: req.query.limit ? Number(req.query.limit) : 50,
        offset: req.query.offset ? Number(req.query.offset) : 0,
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        names: typeof req.query.name === 'string'
          ? [req.query.name]
          : Array.isArray(req.query.name) ? req.query.name.filter((name): name is string => typeof name === 'string') : undefined,
        ecosystem: typeof req.query.ecosystem === 'string' ? req.query.ecosystem : undefined,
        scope: typeof req.query.scope === 'string' ? req.query.scope : undefined,
        channel: typeof req.query.channel === 'string' ? req.query.channel : undefined,
        sort: validSort,
        dir: req.query.dir === 'desc' ? 'desc' : 'asc',
        summaryOnly: req.query.summary === '1',
      });
      res.json(result);
      return;
    }

    const packages = await loadPackagesFromDb();
    res.json({ packages });
  });

  app.get('/api/storage/packages/:id', async (req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    const pkgId = decodeURIComponent(req.params.id || '');
    if (!validatePackageId(pkgId)) {
      res.status(400).json({ error: 'Invalid package id.' });
      return;
    }
    const pkg = await loadPackageByIdFromDb(pkgId);
    if (!pkg) {
      res.status(404).json({ error: 'Package not found.' });
      return;
    }
    res.json({ package: pkg });
  });

  app.post('/api/storage/packages/batch', requireWriteAccess, async (req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    const body = req.body as { packages?: unknown };
    if (!Array.isArray(body?.packages)) {
      res.status(400).json({ error: 'Expected packages array.' });
      return;
    }
    const result = await upsertPackagesBatchInDb(body.packages);
    res.json({ ok: true, ...result });
  });

  app.get('/api/sync/status', (_req, res) => {
    res.json(getServerSyncStatus());
  });

  app.post('/api/sync/start', requireWriteAccess, async (req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    const body = (req.body || {}) as {
      packageIds?: unknown;
      staleHours?: unknown;
      concurrency?: unknown;
      delayMs?: unknown;
    };
    const packageIds = Array.isArray(body.packageIds)
      ? body.packageIds.filter((id): id is string => typeof id === 'string' && validatePackageId(id))
      : undefined;
    const status = await startServerSyncJob({
      packageIds,
      staleHours: typeof body.staleHours === 'number' ? body.staleHours : undefined,
      concurrency: typeof body.concurrency === 'number' ? body.concurrency : undefined,
      delayMs: typeof body.delayMs === 'number' ? body.delayMs : undefined,
    });
    res.json(status);
  });

  app.post('/api/sync/cancel', requireWriteAccess, (_req, res) => {
    res.json(cancelServerSyncJob());
  });

  app.put('/api/storage/packages', requireWriteAccess, async (req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    const body = req.body as { packages?: unknown };
    if (!Array.isArray(body?.packages)) {
      res.status(400).json({ error: 'Expected packages array.' });
      return;
    }
    await replaceAllPackagesInDb(body.packages);
    res.json({ ok: true, count: body.packages.length });
  });

  app.put('/api/storage/packages/:id', requireWriteAccess, async (req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    const pkgId = decodeURIComponent(req.params.id || '');
    const pkg = req.body as { id?: string; name?: string };
    if (!validatePackageId(pkgId) || !pkg || typeof pkg.name !== 'string') {
      res.status(400).json({ error: 'Invalid package payload.' });
      return;
    }
    await upsertPackageInDb({ ...(req.body as Parameters<typeof upsertPackageInDb>[0]), id: pkgId });
    res.json({ ok: true });
  });

  app.delete('/api/storage/packages/:id', requireWriteAccess, async (req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    const pkgId = decodeURIComponent(req.params.id || '');
    if (!validatePackageId(pkgId)) {
      res.status(400).json({ error: 'Invalid package ID.' });
      return;
    }
    await deletePackageInDb(pkgId);
    res.json({ ok: true });
  });

  app.post('/api/storage/migrate', requireWriteAccess, async (req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    const body = req.body as {
      packages?: unknown;
      settings?: unknown;
      archiveDaily?: unknown;
    };
    if (!Array.isArray(body?.packages)) {
      res.status(400).json({ error: 'Expected packages array.' });
      return;
    }
    await replaceAllPackagesInDb(body.packages);
    if (body.settings && typeof body.settings === 'object') {
      await saveSettingsToDb(body.settings as Parameters<typeof saveSettingsToDb>[0]);
    }
    if (Array.isArray(body.archiveDaily) && body.archiveDaily.length > 0) {
      await importArchiveInDb(body.packages, body.archiveDaily);
    }
    res.json({ ok: true });
  });

  app.get('/api/storage/settings', async (_req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    const settings = await loadSettingsFromDb();
    res.json({ settings });
  });

  app.put('/api/storage/settings', requireWriteAccess, async (req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Invalid settings payload.' });
      return;
    }
    await saveSettingsToDb(req.body);
    res.json({ ok: true });
  });

  app.get('/api/storage/breakdown', async (_req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    const breakdown = await estimateStorageBreakdownFromDb();
    res.json(breakdown);
  });

  app.get('/api/storage/archive/meta', async (_req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    const meta = await listAllArchiveMetaFromDb();
    res.json({ meta });
  });

  app.get('/api/storage/archive/meta/:id', async (req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    const pkgId = decodeURIComponent(req.params.id || '');
    if (!validatePackageId(pkgId)) {
      res.status(400).json({ error: 'Invalid package ID.' });
      return;
    }
    const meta = await getPackageArchiveMetaFromDb(pkgId);
    res.json({ meta });
  });

  app.post('/api/storage/archive/upsert', requireWriteAccess, async (req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    const body = req.body as {
      packageId?: string;
      incomingEntries?: Array<[string, Record<string, unknown>]>;
      hotBaseline?: unknown[];
      metaHints?: { npmCreatedAt?: string; npmBackfilledTo?: string };
    };
    if (
      !body?.packageId ||
      !validatePackageId(body.packageId) ||
      !Array.isArray(body.incomingEntries) ||
      !Array.isArray(body.hotBaseline)
    ) {
      res.status(400).json({ error: 'Invalid archive upsert payload.' });
      return;
    }
    const result = await upsertPackageArchiveInDb(
      body.packageId,
      body.incomingEntries as Parameters<typeof upsertPackageArchiveInDb>[1],
      body.hotBaseline as Parameters<typeof upsertPackageArchiveInDb>[2],
      body.metaHints
    );
    res.json(result);
  });

  app.get('/api/storage/archive/daily/:id', async (req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    const pkgId = decodeURIComponent(req.params.id || '');
    if (!validatePackageId(pkgId)) {
      res.status(400).json({ error: 'Invalid package ID.' });
      return;
    }
    const startDate = typeof req.query.start === 'string' ? req.query.start : undefined;
    const endDate = typeof req.query.end === 'string' ? req.query.end : undefined;
    const rows = await loadPackageColdDailyFromDb(pkgId, startDate, endDate);
    res.json({ rows });
  });

  app.get('/api/storage/archive/monthly/:id', async (req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    const pkgId = decodeURIComponent(req.params.id || '');
    if (!validatePackageId(pkgId)) {
      res.status(400).json({ error: 'Invalid package ID.' });
      return;
    }
    const startMonth = typeof req.query.startMonth === 'string' ? req.query.startMonth : undefined;
    const rows = await loadPackageMonthlyFromDb(pkgId, startMonth);
    res.json({ rows });
  });

  app.post('/api/storage/archive/purge', requireWriteAccess, async (req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    const body = req.body as { packageIds?: unknown };
    if (!Array.isArray(body?.packageIds)) {
      res.status(400).json({ error: 'Expected packageIds array.' });
      return;
    }
    await purgeArchiveInDb(body.packageIds.filter((v): v is string => typeof v === 'string'));
    res.json({ ok: true });
  });

  app.delete('/api/storage/archive', requireWriteAccess, async (_req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    await clearAllArchiveInDb();
    res.json({ ok: true });
  });

  app.get('/api/storage/archive/export', async (_req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    const data = await exportFullArchiveFromDb();
    res.json(data);
  });

  app.post('/api/storage/archive/import', requireWriteAccess, async (req, res) => {
    const health = await getStorageHealth();
    if (!health.available) {
      res.status(503).json({ error: 'Server database unavailable.' });
      return;
    }
    const body = req.body as { packages?: unknown; archiveDaily?: unknown };
    if (!Array.isArray(body?.packages) || !Array.isArray(body?.archiveDaily)) {
      res.status(400).json({ error: 'Invalid archive import payload.' });
      return;
    }
    await importArchiveInDb(body.packages, body.archiveDaily);
    res.json({ ok: true });
  });

  app.get('/api/proxy', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const target = validateRegistryTarget(rawUrl);

    if (!target) {
      res.status(403).json({ error: 'Target URL is not in the allowed registry list.' });
      return;
    }

    const acceptHeader =
      typeof req.headers.accept === 'string' && req.headers.accept.length < 256
        ? req.headers.accept
        : 'application/json, application/atom+xml, text/xml, */*';

    const result = await forwardUpstreamRequest(target, 'GET', acceptHeader);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    res.status(result.status);
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.send(result.body);
  });

  app.post('/api/proxy', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const target = validateRegistryTarget(rawUrl);

    if (!target || target.hostname.toLowerCase() !== 'api.osv.dev') {
      res.status(403).json({ error: 'POST proxy is restricted to allowed vulnerability APIs.' });
      return;
    }

    const result = await forwardUpstreamRequest(target, 'POST', 'application/json', req.body);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    res.status(result.status);
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(result.body);
  });

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (attachFrontend) {
    if (!isProd) {
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distDir = path.resolve(__dirname, 'dist');
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        const indexFile = path.join(distDir, 'index.html');
        if (fs.existsSync(indexFile)) {
          res.sendFile(indexFile);
        } else {
          res.status(404).send('Build output not found.');
        }
      });
    }
  }

  return app;
}

async function startServer(): Promise<void> {
  const port = Number(process.env.PORT) || 3000;
  const app = await createApp({ attachFrontend: true });
  await initScheduler();

  app.listen(port, '0.0.0.0', () => {
    console.log(`Omniver server listening on http://0.0.0.0:${port}`);
  });
}

const isEntrypoint =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
