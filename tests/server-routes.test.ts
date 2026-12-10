import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { PackageRecord } from '../src/lib/types.ts';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pkgpulse-routes-test-'));
process.env.STORAGE_DRIVER = 'sqlite';
process.env.ALLOW_EXTERNAL_SQLITE_PATH = '1';
process.env.SQLITE_PATH = path.join(tmpDir, 'routes.db');

const db = await import('../server/db.ts');
db.resetDatabaseForTests();
const { createApp } = await import('../server.ts');
const { dispatchPendingAlerts } = await import('../server/alerts.ts');

let server: http.Server;
let baseUrl = '';

function makePkg(id = 'route-pkg-1'): PackageRecord {
  return {
    id,
    name: 'vite',
    ecosystem: 'javascript',
    scope: 'build',
    description: 'Vite bundler',
    channels: { npm: 'vite' },
    latestVersion: '8.3.0',
    dailySeries: [
      { date: '2026-12-01', npm: 500000, jsr: 0, jsdelivr: 1000, umd: 0 },
      { date: '2026-12-02', npm: 520000, jsr: 0, jsdelivr: 1200, umd: 0 },
    ],
    releases: [],
    advisories: [{ id: 'GHSA-route-1', severity: 'HIGH', summary: 'Sample CVE', url: 'https://osv.dev' }],
    lastSyncedAt: '2026-12-02T00:00:00.000Z',
    syncSource: 'live',
  };
}

describe('Express storage, proxy, sync, scheduler, and alert routes', () => {
  beforeAll(async () => {
    const app = await createApp({ attachFrontend: false });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr !== 'string') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects private/disallowed hosts on /api/proxy (SSRF guard)', async () => {
    const missing = await fetch(`${baseUrl}/api/proxy`);
    expect(missing.status).toBe(403);

    const localhostBlocked = await fetch(
      `${baseUrl}/api/proxy?url=${encodeURIComponent('http://127.0.0.1:3000/api/storage/health')}`
    );
    expect(localhostBlocked.status).toBe(403);

    const disallowedHost = await fetch(
      `${baseUrl}/api/proxy?url=${encodeURIComponent('https://evil.example.com/secret')}`
    );
    expect(disallowedHost.status).toBe(403);
  });

  it('handles settings, package CRUD, breakdown, and archive export/import routes', async () => {
    const pkg = makePkg();
    const putPkg = await fetch(`${baseUrl}/api/storage/packages/${pkg.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(pkg),
    });
    expect(putPkg.status).toBe(200);

    const getPkg = await fetch(`${baseUrl}/api/storage/packages/${pkg.id}`);
    expect(getPkg.status).toBe(200);
    const detail = (await getPkg.json()) as { package: PackageRecord };
    expect(detail.package.name).toBe('vite');

    const settingsPut = await fetch(`${baseUrl}/api/storage/settings`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        theme: 'dark',
        gitlabNamespace: 'sgkens',
        gitlabRepo: 'pkgpulse',
        autoSyncOnline: true,
      }),
    });
    expect(settingsPut.status).toBe(200);

    const settingsGet = await fetch(`${baseUrl}/api/storage/settings`);
    expect(settingsGet.status).toBe(200);
    const settingsBody = (await settingsGet.json()) as { settings: { theme: string } };
    expect(settingsBody.settings.theme).toBe('dark');

    const breakdownRes = await fetch(`${baseUrl}/api/storage/breakdown`);
    expect(breakdownRes.status).toBe(200);
    const breakdown = (await breakdownRes.json()) as { packageCount: number };
    expect(breakdown.packageCount).toBe(1);

    const exportRes = await fetch(`${baseUrl}/api/storage/archive/export`);
    expect(exportRes.status).toBe(200);
    const exported = (await exportRes.json()) as { archiveDaily: unknown[]; archiveMeta: unknown[] };
    expect(Array.isArray(exported.archiveDaily)).toBe(true);

    const importRes = await fetch(`${baseUrl}/api/storage/archive/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        packages: [pkg],
        archiveDaily: exported.archiveDaily,
        archiveMeta: exported.archiveMeta,
        mode: 'merge',
      }),
    });
    expect(importRes.status).toBe(200);

    const delRes = await fetch(`${baseUrl}/api/storage/packages/${pkg.id}`, { method: 'DELETE' });
    expect(delRes.status).toBe(200);
  });

  it('serves sync status, scheduler update, alert history, and webhook dispatch', async () => {
    const syncStatus = await fetch(`${baseUrl}/api/sync/status`);
    expect(syncStatus.status).toBe(200);

    const schedRes = await fetch(`${baseUrl}/api/sync/schedule`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ intervalHours: 0 }),
    });
    expect(schedRes.status).toBe(200);

    const alertsHist = await fetch(`${baseUrl}/api/alerts/recent`);
    expect(alertsHist.status).toBe(200);

    // Test dispatchPendingAlerts against a local HTTP webhook receiver
    let receivedPayload: unknown = null;
    const webhookServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        receivedPayload = JSON.parse(body);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"ok":true}');
      });
    });

    await new Promise<void>((resolve) => webhookServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = webhookServer.address();
    const webhookUrl =
      addr && typeof addr !== 'string' ? `http://127.0.0.1:${addr.port}/hook` : '';

    try {
      const dispatchRes = await dispatchPendingAlerts([makePkg()], webhookUrl);
      expect(dispatchRes.webhookConfigured).toBe(true);
      expect(dispatchRes.evaluated).toBeGreaterThan(0);
      expect(dispatchRes.dispatched).toBeGreaterThan(0);
      expect(receivedPayload).toBeTruthy();
    } finally {
      await new Promise<void>((resolve) => webhookServer.close(() => resolve()));
    }
  });
});
