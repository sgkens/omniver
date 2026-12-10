import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { PackageRecord } from '../src/lib/types.ts';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pkgpulse-db-test-'));
process.env.STORAGE_DRIVER = 'sqlite';
process.env.ALLOW_EXTERNAL_SQLITE_PATH = '1';
process.env.SQLITE_PATH = path.join(tmpDir, 'test.db');

const db = await import('../server/db.ts');
db.resetDatabaseForTests();

function makePkg(index: number, ecosystem: PackageRecord['ecosystem'] = 'javascript'): PackageRecord {
  const dailySeries = Array.from({ length: 60 }, (_, dayIdx) => ({
    date: `2026-01-${String((dayIdx % 28) + 1).padStart(2, '0')}`,
    npm: 100 + index + dayIdx,
  }));
  return {
    id: `pkg-${ecosystem}-${index}`,
    name: `@test/pkg-${index}`,
    ecosystem,
    scope: index % 2 === 0 ? 'core' : 'ui',
    description: `Test package ${index}`,
    channels: ecosystem === 'javascript' ? { npm: `@test/pkg-${index}` } : { pypi: `pkg-${index}` },
    latestVersion: '1.0.0',
    releases: [
      { id: 'r1', version: '1.0.0', date: '2026-01-15', channel: 'npm' },
      { id: 'r2', version: '0.9.0', date: '2026-01-01', channel: 'npm' },
    ],
    dailySeries,
    versionBreakdown: [{ version: '1.0.0', hits: 1000, sharePct: 100, channel: 'npm' }],
    lastSyncedAt: '2026-01-15T00:00:00.000Z',
    pinned: index === 1,
  };
}

describe('server/db batch & paginated queries', () => {
  before(async () => {
    await db.initDatabase();
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('upserts batches and counts packages accurately', async () => {
    const batch = [
      makePkg(1, 'javascript'),
      makePkg(2, 'javascript'),
      makePkg(3, 'python'),
      makePkg(4, 'python'),
      makePkg(5, 'javascript'),
    ];
    const res = await db.upsertPackagesBatchInDb(batch, 2);
    assert.equal(res.upserted, 5);
    assert.equal(await db.countPackagesInDb(), 5);
  });

  it('supports paginated queries, filters, and summaryOnly trimming', async () => {
    const page1 = await db.queryPackagesFromDb({
      limit: 2,
      offset: 0,
      ecosystem: 'javascript',
      summaryOnly: true,
    });
    assert.equal(page1.total, 3);
    assert.equal(page1.items.length, 2);
    assert.equal(page1.items[0].id, 'pkg-javascript-1'); // pinned first
    assert.ok(page1.items[0].dailySeries.length <= 30);
    assert.equal(page1.items[0].releases.length, 1);
    assert.equal(page1.items[0].versionBreakdown, undefined);

    const search = await db.queryPackagesFromDb({ q: 'pkg-3' });
    assert.equal(search.total, 1);
    assert.equal(search.items[0].id, 'pkg-python-3');
  });

  it('loads full package detail by id and estimates storage breakdown', async () => {
    const full = await db.loadPackageByIdFromDb('pkg-javascript-1');
    assert.ok(full);
    assert.equal(full.dailySeries.length, 60);
    assert.equal(full.releases.length, 2);

    const breakdown = await db.estimateStorageBreakdownFromDb();
    assert.equal(breakdown.packageCount, 5);
    assert.ok(breakdown.hotKb >= 1);
  });

  it('finds exact package names and packages shared by a project', async () => {
    const record = makePkg(1);
    await db.upsertPackageInDb({
      ...record,
      usedIn: [{ repoName: '@test/web', pinnedVersion: '^1.0', file: 'package.json' }],
    });
    await db.upsertPackageInDb({ ...makePkg(11), latestVersion: '' });

    const byName = await db.queryPackagesFromDb({ names: ['@TEST/PKG-1'] });
    assert.deepEqual(byName.items.map((pkg) => pkg.id), [record.id]);
    const byProject = await db.queryPackagesFromDb({ scope: '@test/web' });
    assert.deepEqual(byProject.items.map((pkg) => pkg.id), [record.id]);
    assert.equal((await db.loadPackageByIdFromDb('pkg-javascript-11'))?.latestVersion, '');
  });
});
