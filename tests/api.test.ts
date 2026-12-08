import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pkgpulse-api-test-'));
process.env.STORAGE_DRIVER = 'sqlite';
process.env.ALLOW_EXTERNAL_SQLITE_PATH = '1';
process.env.SQLITE_PATH = path.join(tmpDir, 'api.db');
process.env.PKGPULSE_INSECURE_COOKIE = '1';

const db = await import('../server/db.ts');
db.resetDatabaseForTests();
const { createApp } = await import('../server.ts');

let server: http.Server;
let baseUrl = '';

describe('Express API integration & RBAC', () => {
  before(async () => {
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

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('serves health, batch upserts, and paginated search', async () => {
    const healthRes = await fetch(`${baseUrl}/api/storage/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { available: boolean; driver: string };
    assert.equal(health.available, true);
    assert.equal(health.driver, 'sqlite');

    const batchRes = await fetch(`${baseUrl}/api/storage/packages/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        packages: [
          {
            id: 'svelte-1',
            name: 'svelte',
            ecosystem: 'javascript',
            scope: 'unscoped',
            description: 'Cybernetically enhanced web apps',
            channels: { npm: 'svelte' },
            latestVersion: '5.60.2',
            dailySeries: [],
            releases: [],
            lastSyncedAt: null,
            syncSource: 'manual',
          },
          {
            id: 'fastapi-1',
            name: 'fastapi',
            ecosystem: 'python',
            scope: 'python',
            description: 'FastAPI framework',
            channels: { pypi: 'fastapi' },
            latestVersion: '0.115.0',
            dailySeries: [],
            releases: [],
            lastSyncedAt: null,
            syncSource: 'manual',
          },
        ],
      }),
    });
    assert.equal(batchRes.status, 200);

    const searchRes = await fetch(`${baseUrl}/api/storage/packages?q=fast&ecosystem=python&summary=1`);
    assert.equal(searchRes.status, 200);
    const page = (await searchRes.json()) as { total: number; items: Array<{ name: string }> };
    assert.equal(page.total, 1);
    assert.equal(page.items[0].name, 'fastapi');
  });

  it('enforces multi-user RBAC once setup completes', async () => {
    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin-password-123' }),
    });
    assert.equal(setupRes.status, 200);
    const adminCookie = setupRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    assert.ok(adminCookie.includes('pkgpulse_session='));

    // Unauthenticated write is now blocked (401)
    const unauthWrite = await fetch(`${baseUrl}/api/storage/packages/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ packages: [] }),
    });
    assert.equal(unauthWrite.status, 401);

    // Admin creates a viewer user
    const createViewer = await fetch(`${baseUrl}/api/auth/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ username: 'bob', password: 'bob-password-123', role: 'viewer' }),
    });
    assert.equal(createViewer.status, 200);

    // Viewer logs in and gets 403 on write
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bob', password: 'bob-password-123' }),
    });
    assert.equal(loginRes.status, 200);
    const viewerCookie = loginRes.headers.get('set-cookie')?.split(';')[0] ?? '';

    const viewerWrite = await fetch(`${baseUrl}/api/storage/packages/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: viewerCookie },
      body: JSON.stringify({ packages: [] }),
    });
    assert.equal(viewerWrite.status, 403);
  });
});
