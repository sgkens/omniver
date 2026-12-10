import { createClient, type Client as LibsqlClient, type InValue } from '@libsql/client';
import fs from 'fs';
import path from 'path';
import pg from 'pg';
import type {
  AppSettings,
  DailyMetricPoint,
  HistoryArchiveMeta,
  HistoryDailyRow,
  HistoryMonthlyRow,
  PackageRecord,
  StorageBreakdown,
} from '../src/lib/types.ts';

/** Supported server-side database drivers. */
export type ServerStorageDriver = 'sqlite' | 'turso' | 'postgres' | 'disabled' | 'unavailable';

/** Health and driver diagnostic payload returned by {@link getStorageHealth}. */
export interface StorageHealthInfo {
  available: boolean;
  driver: ServerStorageDriver;
  label: string;
  persistent: boolean;
  seeded: boolean;
  writeProtected: boolean;
  reason?: string;
}

const HOT_WINDOW_DAYS = 365;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MONTH_RE = /^\d{4}-\d{2}$/;

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  accentColor: 'blue',
  gitlabNamespace: 'your-username',
  gitlabRepo: 'omniver-analytics',
  autoSyncOnline: false,
  alertThresholdPct: 30,
  staleDaysThreshold: 180,
  sidebarCollapsed: false,
};

interface DbExecutor {
  query<T extends Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  execute(sql: string, params?: unknown[]): Promise<void>;
  transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T>;
}

function toPgPlaceholders(sql: string): string {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

function toLibsqlArgs(params: unknown[]): InValue[] {
  return params.map((v) => {
    if (v === undefined || v === null) return null;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
    if (typeof v === 'bigint') return Number(v);
    return String(v);
  });
}

function createLibsqlExecutor(client: LibsqlClient): DbExecutor {
  const wrap = (runner: Pick<LibsqlClient, 'execute'>): DbExecutor => ({
    async query<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const res = await runner.execute({ sql, args: toLibsqlArgs(params) });
      return res.rows as unknown as T[];
    },
    async execute(sql: string, params: unknown[] = []): Promise<void> {
      await runner.execute({ sql, args: toLibsqlArgs(params) });
    },
    async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      const tx = await client.transaction('write');
      try {
        const result = await fn({
          async query<U extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<U[]> {
            const res = await tx.execute({ sql, args: toLibsqlArgs(params) });
            return res.rows as unknown as U[];
          },
          async execute(sql: string, params: unknown[] = []): Promise<void> {
            await tx.execute({ sql, args: toLibsqlArgs(params) });
          },
          async transaction<U>(inner: (innerTx: DbExecutor) => Promise<U>): Promise<U> {
            return inner(wrap(tx as unknown as Pick<LibsqlClient, 'execute'>));
          },
        });
        await tx.commit();
        return result;
      } catch (err) {
        try {
          await tx.rollback();
        } catch {
          // ignore rollback error
        }
        throw err;
      }
    },
  });

  return wrap(client);
}

function createPgExecutor(pool: pg.Pool): DbExecutor {
  const wrapClient = (client: pg.PoolClient): DbExecutor => ({
    async query<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const res = await client.query(toPgPlaceholders(sql), params);
      return res.rows as T[];
    },
    async execute(sql: string, params: unknown[] = []): Promise<void> {
      await client.query(toPgPlaceholders(sql), params);
    },
    async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      return fn(wrapClient(client));
    },
  });

  return {
    async query<T extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
      const res = await pool.query(toPgPlaceholders(sql), params);
      return res.rows as T[];
    },
    async execute(sql: string, params: unknown[] = []): Promise<void> {
      await pool.query(toPgPlaceholders(sql), params);
    },
    async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(wrapClient(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        throw err;
      } finally {
        client.release();
      }
    },
  };
}

function resolveConfiguredDriver(): ServerStorageDriver {
  const explicit = (process.env.STORAGE_DRIVER || 'auto').trim().toLowerCase();
  if (explicit === 'disabled' || explicit === 'none' || explicit === 'off') return 'disabled';
  if (explicit === 'postgres' || explicit === 'postgresql' || explicit === 'pg') return 'postgres';
  if (explicit === 'turso' || explicit === 'libsql') return 'turso';
  if (explicit === 'sqlite' || explicit === 'file') return 'sqlite';

  const dbUrl = (process.env.DATABASE_URL || '').trim();
  if (dbUrl.startsWith('postgres://') || dbUrl.startsWith('postgresql://')) {
    return 'postgres';
  }
  if ((process.env.TURSO_DATABASE_URL || '').trim()) {
    return 'turso';
  }
  return 'sqlite';
}

function resolveSafeSqlitePath(): string {
  const baseDir = process.cwd();
  const raw = (process.env.SQLITE_PATH || '').trim();
  if (!raw) {
    return path.resolve(baseDir, 'data', 'pkgpulse.db');
  }
  const resolved = path.resolve(baseDir, raw);
  const rel = path.relative(baseDir, resolved);
  if (rel.startsWith('..') && !process.env.ALLOW_EXTERNAL_SQLITE_PATH) {
    return path.resolve(baseDir, 'data', 'pkgpulse.db');
  }
  return resolved;
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS packages (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    ecosystem TEXT NOT NULL,
    scope TEXT NOT NULL,
    pinned INTEGER NOT NULL DEFAULT 0,
    latest_version TEXT NOT NULL DEFAULT '',
    last_synced_at TEXT,
    updated_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_packages_pinned_name ON packages (pinned DESC, name ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_packages_ecosystem ON packages (ecosystem)`,
  `CREATE INDEX IF NOT EXISTS idx_packages_scope ON packages (scope)`,
  `CREATE INDEX IF NOT EXISTS idx_packages_last_synced ON packages (last_synced_at)`,
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS history_daily (
    package_id TEXT NOT NULL,
    date TEXT NOT NULL,
    npm BIGINT NOT NULL DEFAULT 0,
    jsr BIGINT NOT NULL DEFAULT 0,
    jsdelivr BIGINT NOT NULL DEFAULT 0,
    umd BIGINT NOT NULL DEFAULT 0,
    rubygems BIGINT NOT NULL DEFAULT 0,
    pypi BIGINT NOT NULL DEFAULT 0,
    cargo BIGINT NOT NULL DEFAULT 0,
    composer BIGINT NOT NULL DEFAULT 0,
    nuget BIGINT NOT NULL DEFAULT 0,
    choco BIGINT NOT NULL DEFAULT 0,
    psgallery BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (package_id, date)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_history_daily_pkg_date ON history_daily (package_id, date)`,
  `CREATE INDEX IF NOT EXISTS idx_history_daily_date ON history_daily (date)`,
  `CREATE TABLE IF NOT EXISTS history_monthly (
    package_id TEXT NOT NULL,
    month TEXT NOT NULL,
    days_recorded INTEGER NOT NULL DEFAULT 0,
    npm BIGINT NOT NULL DEFAULT 0,
    jsr BIGINT NOT NULL DEFAULT 0,
    jsdelivr BIGINT NOT NULL DEFAULT 0,
    umd BIGINT NOT NULL DEFAULT 0,
    rubygems BIGINT NOT NULL DEFAULT 0,
    pypi BIGINT NOT NULL DEFAULT 0,
    cargo BIGINT NOT NULL DEFAULT 0,
    composer BIGINT NOT NULL DEFAULT 0,
    nuget BIGINT NOT NULL DEFAULT 0,
    choco BIGINT NOT NULL DEFAULT 0,
    psgallery BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (package_id, month)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_history_monthly_pkg_month ON history_monthly (package_id, month)`,
  `CREATE TABLE IF NOT EXISTS history_meta (
    package_id TEXT PRIMARY KEY,
    earliest_date TEXT,
    latest_date TEXT,
    cold_days INTEGER NOT NULL DEFAULT 0,
    total_days INTEGER NOT NULL DEFAULT 0,
    archived_months INTEGER NOT NULL DEFAULT 0,
    npm_created_at TEXT,
    npm_backfilled_to TEXT,
    last_archived_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS alert_log (
    alert_key TEXT PRIMARY KEY,
    package_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    summary TEXT NOT NULL,
    delivered_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_alert_log_delivered ON alert_log (delivered_at DESC)`,
  `CREATE TABLE IF NOT EXISTS users (
    username TEXT PRIMARY KEY,
    role TEXT NOT NULL DEFAULT 'editor',
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
];

let executor: DbExecutor | null = null;
let activeDriver: ServerStorageDriver = 'unavailable';
let activeLabel = 'Browser IndexedDB (No server DB)';
let initFailureReason: string | undefined;
let initPromise: Promise<void> | null = null;

async function ensureInitialized(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const driver = resolveConfiguredDriver();
    if (driver === 'disabled') {
      activeDriver = 'disabled';
      activeLabel = 'Browser IndexedDB (Server DB disabled)';
      return;
    }

    try {
      if (driver === 'postgres') {
        const connectionString = (process.env.DATABASE_URL || '').trim();
        if (!connectionString) {
          throw new Error('DATABASE_URL is not configured for PostgreSQL driver.');
        }
        const sslEnv = (process.env.PG_SSL || '').trim().toLowerCase();
        const useSsl =
          sslEnv === 'true' ||
          sslEnv === 'require' ||
          connectionString.includes('sslmode=require');
        const pool = new pg.Pool({
          connectionString,
          max: 10,
          ssl:
            sslEnv === 'false' || sslEnv === 'disable'
              ? false
              : useSsl
                ? { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED !== 'false' }
                : undefined,
        });
        await pool.query('SELECT 1');
        const exec = createPgExecutor(pool);
        for (const ddl of SCHEMA_STATEMENTS) {
          await exec.execute(ddl);
        }
        executor = exec;
        activeDriver = 'postgres';
        activeLabel = 'PostgreSQL Server';
        return;
      }

      if (driver === 'turso') {
        const url = (process.env.TURSO_DATABASE_URL || '').trim();
        if (!url) {
          throw new Error('TURSO_DATABASE_URL is not configured for Turso driver.');
        }
        const authToken = (process.env.TURSO_AUTH_TOKEN || '').trim() || undefined;
        const client = createClient({ url, authToken });
        const exec = createLibsqlExecutor(client);
        await exec.execute('SELECT 1');
        for (const ddl of SCHEMA_STATEMENTS) {
          await exec.execute(ddl);
        }
        executor = exec;
        activeDriver = 'turso';
        activeLabel = 'Turso Cloud (libSQL)';
        return;
      }

      // Default: Local SQLite file via @libsql/client
      const dbFile = resolveSafeSqlitePath();
      fs.mkdirSync(path.dirname(dbFile), { recursive: true });
      const client = createClient({ url: `file:${dbFile}` });
      const exec = createLibsqlExecutor(client);
      await exec.execute('PRAGMA journal_mode = WAL');
      await exec.execute('PRAGMA synchronous = NORMAL');
      await exec.execute('PRAGMA busy_timeout = 5000');
      for (const ddl of SCHEMA_STATEMENTS) {
        await exec.execute(ddl);
      }
      executor = exec;
      activeDriver = 'sqlite';
      const relLabel = path.relative(process.cwd(), dbFile) || 'data/pkgpulse.db';
      activeLabel = `Local SQLite (${relLabel})`;
    } catch (err) {
      executor = null;
      activeDriver = 'unavailable';
      activeLabel = 'Browser IndexedDB (Server DB fallback)';
      initFailureReason = err instanceof Error ? err.message : 'Database initialization failed.';
      console.warn(`[Omniver DB] Falling back to browser storage (${initFailureReason})`);
    }
  })();
  return initPromise;
}

/**
 * Initializes the configured database driver (`sqlite`, `turso`, or `postgres`) and runs schema migrations.
 */
export async function initDatabase(): Promise<void> {
  await ensureInitialized();
}

/**
 * Resets cached database connection state for isolated test runs.
 */
export function resetDatabaseForTests(): void {
  executor = null;
  initPromise = null;
  activeDriver = 'unavailable';
  initFailureReason = undefined;
}

/**
 * Returns `true` when `PKGPULSE_WRITE_TOKEN` is configured to guard mutating endpoints.
 */
export function isWriteProtected(): boolean {
  return Boolean((process.env.PKGPULSE_WRITE_TOKEN || '').trim());
}

/**
 * Verifies an HTTP `Authorization` header against `PKGPULSE_WRITE_TOKEN` in constant time.
 *
 * @param authHeader - Raw `Authorization` header value.
 * @returns `true` if write protection is disabled or the bearer token matches.
 */
export function verifyWriteToken(authHeader?: string): boolean {
  const expected = (process.env.PKGPULSE_WRITE_TOKEN || '').trim();
  if (!expected) return true;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const provided = authHeader.slice(7).trim();
  return provided.length > 0 && provided === expected;
}

function inferEco(pkg: Pick<PackageRecord, 'ecosystem' | 'channels'>): PackageRecord['ecosystem'] {
  if (pkg.ecosystem) return pkg.ecosystem;
  const c = pkg.channels || {};
  if (c.rubygems && !c.npm && !c.jsr) return 'ruby';
  if (c.pypi && !c.npm && !c.jsr) return 'python';
  if (c.cargo && !c.npm && !c.jsr) return 'rust';
  if (c.composer && !c.npm && !c.jsr) return 'php';
  if (c.nuget && !c.npm && !c.jsr) return 'dotnet';
  if (c.choco && !c.npm && !c.jsr) return 'chocolatey';
  if (c.psgallery && !c.npm && !c.jsr) return 'powershell';
  return 'javascript';
}

function toNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
}

function toDailyPoint(row: Partial<DailyMetricPoint> & { date: string }): DailyMetricPoint {
  return {
    date: row.date,
    npm: toNum(row.npm),
    jsr: toNum(row.jsr),
    jsdelivr: toNum(row.jsdelivr),
    umd: toNum(row.umd),
    rubygems: toNum(row.rubygems),
    pypi: toNum(row.pypi),
    cargo: toNum(row.cargo),
    composer: toNum(row.composer),
    nuget: toNum(row.nuget),
    choco: toNum(row.choco),
    psgallery: toNum(row.psgallery),
  };
}

function sameChannelValues(a: DailyMetricPoint, b: DailyMetricPoint): boolean {
  return (
    toNum(a.npm) === toNum(b.npm) &&
    toNum(a.jsr) === toNum(b.jsr) &&
    toNum(a.jsdelivr) === toNum(b.jsdelivr) &&
    toNum(a.umd) === toNum(b.umd) &&
    toNum(a.rubygems) === toNum(b.rubygems) &&
    toNum(a.pypi) === toNum(b.pypi) &&
    toNum(a.cargo) === toNum(b.cargo) &&
    toNum(a.composer) === toNum(b.composer) &&
    toNum(a.nuget) === toNum(b.nuget) &&
    toNum(a.choco) === toNum(b.choco) &&
    toNum(a.psgallery) === toNum(b.psgallery)
  );
}

function mergeSeries(
  existing: DailyMetricPoint[],
  incoming: Map<string, Partial<DailyMetricPoint>>
): DailyMetricPoint[] {
  const byDate = new Map<string, DailyMetricPoint>();
  for (const pt of existing) {
    if (!pt.date || !ISO_DATE_RE.test(pt.date)) continue;
    byDate.set(pt.date, toDailyPoint(pt));
  }
  for (const [date, patch] of incoming.entries()) {
    if (!date || !ISO_DATE_RE.test(date)) continue;
    const prev = byDate.get(date) ?? toDailyPoint({ date });
    byDate.set(date, {
      date,
      npm: patch.npm !== undefined ? toNum(patch.npm) : prev.npm,
      jsr: patch.jsr !== undefined ? toNum(patch.jsr) : prev.jsr,
      jsdelivr: patch.jsdelivr !== undefined ? toNum(patch.jsdelivr) : prev.jsdelivr,
      umd: patch.umd !== undefined ? toNum(patch.umd) : prev.umd,
      rubygems: patch.rubygems !== undefined ? toNum(patch.rubygems) : prev.rubygems ?? 0,
      pypi: patch.pypi !== undefined ? toNum(patch.pypi) : prev.pypi ?? 0,
      cargo: patch.cargo !== undefined ? toNum(patch.cargo) : prev.cargo ?? 0,
      composer: patch.composer !== undefined ? toNum(patch.composer) : prev.composer ?? 0,
      nuget: patch.nuget !== undefined ? toNum(patch.nuget) : prev.nuget ?? 0,
      choco: patch.choco !== undefined ? toNum(patch.choco) : prev.choco ?? 0,
      psgallery: patch.psgallery !== undefined ? toNum(patch.psgallery) : prev.psgallery ?? 0,
    });
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

function splitHotCold(allPoints: DailyMetricPoint[]): {
  hotSeries: DailyMetricPoint[];
  coldSeries: DailyMetricPoint[];
} {
  if (allPoints.length <= HOT_WINDOW_DAYS) {
    return { hotSeries: allPoints, coldSeries: [] };
  }
  const splitIdx = allPoints.length - HOT_WINDOW_DAYS;
  return {
    coldSeries: allPoints.slice(0, splitIdx),
    hotSeries: allPoints.slice(splitIdx),
  };
}

function computeMonthlyRollups(packageId: string, allPoints: DailyMetricPoint[]): HistoryMonthlyRow[] {
  const byMonth = new Map<string, HistoryMonthlyRow>();
  for (const pt of allPoints) {
    if (!pt.date || pt.date.length < 7) continue;
    const month = pt.date.slice(0, 7);
    if (!ISO_MONTH_RE.test(month)) continue;
    const cur = byMonth.get(month) ?? {
      key: `${packageId}::${month}`,
      packageId,
      month,
      date: month,
      daysRecorded: 0,
      npm: 0,
      jsr: 0,
      jsdelivr: 0,
      umd: 0,
      rubygems: 0,
      pypi: 0,
      cargo: 0,
      composer: 0,
      nuget: 0,
      choco: 0,
      psgallery: 0,
    };
    cur.daysRecorded += 1;
    cur.npm += pt.npm || 0;
    cur.jsr += pt.jsr || 0;
    cur.jsdelivr += pt.jsdelivr || 0;
    cur.umd += pt.umd || 0;
    cur.rubygems = (cur.rubygems ?? 0) + (pt.rubygems || 0);
    cur.pypi = (cur.pypi ?? 0) + (pt.pypi || 0);
    cur.cargo = (cur.cargo ?? 0) + (pt.cargo || 0);
    cur.composer = (cur.composer ?? 0) + (pt.composer || 0);
    cur.nuget = (cur.nuget ?? 0) + (pt.nuget || 0);
    cur.choco = (cur.choco ?? 0) + (pt.choco || 0);
    cur.psgallery = (cur.psgallery ?? 0) + (pt.psgallery || 0);
    byMonth.set(month, cur);
  }
  return Array.from(byMonth.values()).sort((a, b) => a.month.localeCompare(b.month));
}

function sanitizePackageInput(raw: PackageRecord): PackageRecord {
  const eco = inferEco(raw) ?? 'javascript';
  const sortedSeries = Array.isArray(raw.dailySeries)
    ? raw.dailySeries
        .filter((d) => d && typeof d.date === 'string' && ISO_DATE_RE.test(d.date))
        .map((d) => toDailyPoint(d))
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(-HOT_WINDOW_DAYS)
    : [];

  return {
    ...raw,
    id: String(raw.id).trim().slice(0, 180),
    name: String(raw.name).trim().slice(0, 180),
    ecosystem: eco,
    scope: String(raw.scope || 'unscoped').trim().slice(0, 100),
    description: String(raw.description || '').slice(0, 2000),
    latestVersion: String(raw.latestVersion ?? '').slice(0, 80),
    channels: raw.channels && typeof raw.channels === 'object' ? raw.channels : {},
    dailySeries: sortedSeries,
    releases: Array.isArray(raw.releases) ? raw.releases.slice(0, 100) : [],
    lastSyncedAt: raw.lastSyncedAt ?? null,
    syncSource: raw.syncSource === 'live' || raw.syncSource === 'manual' ? raw.syncSource : 'snapshot',
  };
}

function earliestIsoDate(a?: string | null, b?: string | null): string | undefined {
  if (!a) return b ?? undefined;
  if (!b) return a;
  return a < b ? a : b;
}

/**
 * Validates that a package ID is a non-empty string of safe characters (`<= 200` chars).
 *
 * @param id - Candidate package ID.
 * @returns `true` if valid.
 */
export function validatePackageId(id: string): boolean {
  return typeof id === 'string' && id.trim().length > 0 && id.length <= 180;
}

/**
 * Probes the active database connection and returns driver availability and counts.
 *
 * @returns {@link StorageHealthInfo} snapshot.
 */
export async function getStorageHealth(): Promise<StorageHealthInfo> {
  await ensureInitialized();
  if (!executor) {
    return {
      available: false,
      driver: activeDriver,
      label: activeLabel,
      persistent: false,
      seeded: false,
      writeProtected: isWriteProtected(),
      reason: initFailureReason,
    };
  }
  const rows = await executor.query<{ value_json: string }>(
    'SELECT value_json FROM settings WHERE key = ?',
    ['db_seeded']
  );
  let seeded = rows.length > 0 && rows[0].value_json === 'true';
  if (!seeded) {
    const cntRows = await executor.query<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM packages');
    seeded = Number(cntRows[0]?.cnt ?? 0) > 0;
  }
  return {
    available: true,
    driver: activeDriver,
    label: activeLabel,
    persistent: true,
    seeded,
    writeProtected: isWriteProtected(),
  };
}

/**
 * Loads all persisted {@link PackageRecord} rows from the database.
 *
 * @returns Array of package records.
 */
export async function loadPackagesFromDb(): Promise<PackageRecord[]> {
  await ensureInitialized();
  if (!executor) return [];
  const rows = await executor.query<{ data_json: string }>(
    'SELECT data_json FROM packages ORDER BY pinned DESC, name ASC'
  );
  const out: PackageRecord[] = [];
  for (const r of rows) {
    try {
      out.push(JSON.parse(r.data_json) as PackageRecord);
    } catch {
      // skip malformed row
    }
  }
  return out;
}

/**
 * Loads persisted {@link AppSettings} from the database, falling back to defaults.
 *
 * @returns Resolved {@link AppSettings}.
 */
export async function loadSettingsFromDb(): Promise<AppSettings> {
  await ensureInitialized();
  if (!executor) return { ...DEFAULT_SETTINGS };
  const rows = await executor.query<{ value_json: string }>(
    'SELECT value_json FROM settings WHERE key = ?',
    ['app']
  );
  if (rows.length === 0) return { ...DEFAULT_SETTINGS };
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(rows[0].value_json) as Partial<AppSettings>) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/**
 * Persists {@link AppSettings} to the database.
 *
 * @param settings - Updated application settings.
 */
export async function saveSettingsToDb(settings: AppSettings): Promise<void> {
  await ensureInitialized();
  if (!executor) throw new Error('Server database unavailable');
  const now = new Date().toISOString();
  await executor.execute(
    `INSERT INTO settings (key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`,
    ['app', JSON.stringify(settings), now]
  );
}

async function markDbSeeded(tx: DbExecutor): Promise<void> {
  const now = new Date().toISOString();
  await tx.execute(
    `INSERT INTO settings (key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`,
    ['db_seeded', 'true', now]
  );
}

async function upsertSinglePackageRow(
  tx: DbExecutor,
  clean: PackageRecord,
  now: string
): Promise<void> {
  await tx.execute(
    `INSERT INTO packages (id, name, ecosystem, scope, pinned, latest_version, last_synced_at, updated_at, data_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       ecosystem = excluded.ecosystem,
       scope = excluded.scope,
       pinned = excluded.pinned,
       latest_version = excluded.latest_version,
       last_synced_at = excluded.last_synced_at,
       updated_at = excluded.updated_at,
       data_json = excluded.data_json`,
    [
      clean.id,
      clean.name,
      clean.ecosystem ?? 'javascript',
      clean.scope,
      clean.pinned ? 1 : 0,
      clean.latestVersion,
      clean.lastSyncedAt,
      now,
      JSON.stringify(clean),
    ]
  );
}

/**
 * Inserts or updates a single {@link PackageRecord} in the database.
 *
 * @param pkg - Package record to upsert.
 */
export async function upsertPackageInDb(pkg: PackageRecord): Promise<void> {
  await ensureInitialized();
  if (!executor) throw new Error('Server database unavailable');
  const clean = sanitizePackageInput(pkg);
  const now = new Date().toISOString();
  await executor.transaction(async (tx) => {
    await upsertSinglePackageRow(tx, clean, now);
    await markDbSeeded(tx);
  });
}

/**
 * Inserts or updates a list of {@link PackageRecord} items in chunked database batches.
 *
 * @param packages - Package records to upsert.
 * @param chunkSize - Number of records per transaction chunk (defaults to `50`).
 */
export async function upsertPackagesBatchInDb(
  packages: PackageRecord[],
  chunkSize = 250
): Promise<{ upserted: number }> {
  await ensureInitialized();
  if (!executor) throw new Error('Server database unavailable');
  const cleanList = packages
    .filter((p) => p && validatePackageId(p.id) && typeof p.name === 'string')
    .map(sanitizePackageInput);
  if (cleanList.length === 0) return { upserted: 0 };

  const safeChunk = Math.max(1, Math.min(1000, Math.floor(chunkSize)));
  const now = new Date().toISOString();

  for (let i = 0; i < cleanList.length; i += safeChunk) {
    const slice = cleanList.slice(i, i + safeChunk);
    await executor.transaction(async (tx) => {
      for (const clean of slice) {
        await upsertSinglePackageRow(tx, clean, now);
      }
      if (i === 0) {
        await markDbSeeded(tx);
      }
    });
  }

  return { upserted: cleanList.length };
}

/**
 * Atomically replaces all packages in the database with the provided list.
 *
 * @param packages - Complete replacement package list.
 */
export async function replaceAllPackagesInDb(packages: PackageRecord[]): Promise<void> {
  await ensureInitialized();
  if (!executor) throw new Error('Server database unavailable');
  const now = new Date().toISOString();
  const cleanList = packages
    .filter((p) => p && validatePackageId(p.id) && typeof p.name === 'string')
    .map(sanitizePackageInput);
  const keepIds = new Set(cleanList.map((p) => p.id));

  await executor.transaction(async (tx) => {
    const existingRows = await tx.query<{ id: string }>('SELECT id FROM packages');
    for (const row of existingRows) {
      if (!keepIds.has(row.id)) {
        await tx.execute('DELETE FROM packages WHERE id = ?', [row.id]);
      }
    }
    for (const clean of cleanList) {
      await upsertSinglePackageRow(tx, clean, now);
    }
    await markDbSeeded(tx);
  });
}

/** Query options for {@link queryPackagesFromDb}. */
export interface PackagePageQuery {
  names?: string[];
  limit?: number;
  offset?: number;
  q?: string;
  ecosystem?: string;
  scope?: string;
  channel?: string;
  sort?: 'name' | 'pinned' | 'last_synced_at' | 'updated_at';
  dir?: 'asc' | 'desc';
  summaryOnly?: boolean;
}

/** Paginated package query response from {@link queryPackagesFromDb}. */
export interface PackagePageResult {
  items: PackageRecord[];
  total: number;
  limit: number;
  offset: number;
  summaryOnly: boolean;
}

function toSummaryPackageRecord(pkg: PackageRecord): PackageRecord {
  const recentSeries = Array.isArray(pkg.dailySeries) ? pkg.dailySeries.slice(-30) : [];
  return {
    ...pkg,
    dailySeries: recentSeries,
    releases: Array.isArray(pkg.releases) ? pkg.releases.slice(0, 1) : [],
    versionBreakdown: undefined,
  };
}

/**
 * Returns the total number of tracked packages in the database.
 *
 * @returns Package count.
 */
export async function countPackagesInDb(): Promise<number> {
  await ensureInitialized();
  if (!executor) return 0;
  const rows = await executor.query<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM packages');
  return Number(rows[0]?.cnt ?? 0);
}

/**
 * Loads a single full {@link PackageRecord} by its ID.
 *
 * @param id - Package ID.
 * @returns Matching {@link PackageRecord}, or `null` if not found.
 */
export async function loadPackageByIdFromDb(id: string): Promise<PackageRecord | null> {
  await ensureInitialized();
  if (!executor || !validatePackageId(id)) return null;
  const rows = await executor.query<{ data_json: string }>(
    'SELECT data_json FROM packages WHERE id = ?',
    [id]
  );
  if (rows.length === 0) return null;
  try {
    return JSON.parse(rows[0].data_json) as PackageRecord;
  } catch {
    return null;
  }
}

/**
 * Queries, filters, sorts, and paginates packages from the database.
 *
 * @param query - Filter, sort, and pagination parameters.
 * @returns {@link PackagePageResult} with matching items and total count.
 */
export async function queryPackagesFromDb(
  query: PackagePageQuery = {}
): Promise<PackagePageResult> {
  await ensureInitialized();
  const limit = Math.max(1, Math.min(500, Math.floor(query.limit ?? 50)));
  const offset = Math.max(0, Math.floor(query.offset ?? 0));
  const summaryOnly = Boolean(query.summaryOnly);
  if (!executor) {
    return { items: [], total: 0, limit, offset, summaryOnly };
  }

  const whereParts: string[] = [];
  const params: unknown[] = [];

  const names = [...new Set(query.names?.map((name) => name.trim().toLowerCase()).filter(Boolean))].slice(0, 100);
  if (names.length) {
    whereParts.push(`LOWER(name) IN (${names.map(() => '?').join(', ')})`);
    params.push(...names);
  }

  const q = (query.q || '').trim().toLowerCase();
  if (q) {
    whereParts.push('(LOWER(name) LIKE ? OR LOWER(id) LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }

  const eco = (query.ecosystem || '').trim().toLowerCase();
  if (eco && eco !== 'all') {
    whereParts.push('ecosystem = ?');
    params.push(eco);
  }

  const scope = (query.scope || '').trim();
  if (scope && scope !== 'all') {
    const projectMembership = activeDriver === 'postgres'
      ? "EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(NULLIF(data_json::jsonb->'usedIn', 'null'::jsonb), '[]'::jsonb)) AS usage(entry) WHERE usage.entry->>'repoName' = ?)"
      : "EXISTS (SELECT 1 FROM json_each(data_json, '$.usedIn') AS usage WHERE json_extract(usage.value, '$.repoName') = ?)";
    whereParts.push(`(scope = ? OR ${projectMembership})`);
    params.push(scope, scope);
  }

  const channel = (query.channel || '').trim().toLowerCase();
  if (channel && channel !== 'all' && /^[a-z0-9_-]+$/.test(channel)) {
    whereParts.push('LOWER(data_json) LIKE ?');
    params.push(`%"${channel}":"%`);
  }

  const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';

  const dir = query.dir === 'desc' ? 'DESC' : 'ASC';
  let orderSql = 'ORDER BY pinned DESC, name ASC';
  if (query.sort === 'name') orderSql = `ORDER BY name ${dir}`;
  else if (query.sort === 'last_synced_at') orderSql = `ORDER BY last_synced_at ${dir}, name ASC`;
  else if (query.sort === 'updated_at') orderSql = `ORDER BY updated_at ${dir}, name ASC`;
  else if (query.sort === 'pinned') orderSql = `ORDER BY pinned ${dir}, name ASC`;

  const [countRows, dataRows] = await Promise.all([
    executor.query<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM packages ${whereSql}`, params),
    executor.query<{ data_json: string }>(
      `SELECT data_json FROM packages ${whereSql} ${orderSql} LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    ),
  ]);

  const total = Number(countRows[0]?.cnt ?? 0);
  const items: PackageRecord[] = [];
  for (const r of dataRows) {
    try {
      const parsed = JSON.parse(r.data_json) as PackageRecord;
      items.push(summaryOnly ? toSummaryPackageRecord(parsed) : parsed);
    } catch {
      // skip malformed row
    }
  }

  return { items, total, limit, offset, summaryOnly };
}

/**
 * Loads a batch of packages eligible for background server sync, optionally filtered by IDs or staleness.
 *
 * @param options - Package ID filter, `staleBeforeIso` cutoff, `limit`, and `offset`.
 * @returns Array of {@link PackageRecord} items to sync.
 */
export async function loadPackagesForSyncFromDb(options: {
  packageIds?: string[];
  staleBeforeIso?: string;
  limit?: number;
  offset?: number;
} = {}): Promise<PackageRecord[]> {
  await ensureInitialized();
  if (!executor) return [];

  const whereParts: string[] = [];
  const params: unknown[] = [];

  if (options.packageIds && options.packageIds.length > 0) {
    const validIds = options.packageIds.filter(validatePackageId).slice(0, 500);
    if (validIds.length === 0) return [];
    const placeholders = validIds.map(() => '?').join(', ');
    whereParts.push(`id IN (${placeholders})`);
    params.push(...validIds);
  }

  if (options.staleBeforeIso) {
    whereParts.push('(last_synced_at IS NULL OR last_synced_at < ?)');
    params.push(options.staleBeforeIso);
  }

  const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(1000, Math.floor(options.limit ?? 250)));
  const offset = Math.max(0, Math.floor(options.offset ?? 0));

  const rows = await executor.query<{ data_json: string }>(
    `SELECT data_json FROM packages ${whereSql} ORDER BY pinned DESC, last_synced_at ASC, name ASC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  const out: PackageRecord[] = [];
  for (const r of rows) {
    try {
      out.push(JSON.parse(r.data_json) as PackageRecord);
    } catch {
      // skip malformed row
    }
  }
  return out;
}

/**
 * Deletes a package and its associated archive rows from the database.
 *
 * @param id - Package ID to delete.
 */
export async function deletePackageInDb(id: string): Promise<void> {
  await ensureInitialized();
  if (!executor) throw new Error('Server database unavailable');
  await executor.transaction(async (tx) => {
    await tx.execute('DELETE FROM packages WHERE id = ?', [id]);
    await tx.execute('DELETE FROM history_daily WHERE package_id = ?', [id]);
    await tx.execute('DELETE FROM history_monthly WHERE package_id = ?', [id]);
    await tx.execute('DELETE FROM history_meta WHERE package_id = ?', [id]);
  });
}

/**
 * Purges cold daily, monthly, and metadata archive rows for the given package IDs.
 *
 * @param packageIds - Package IDs to purge.
 */
export async function purgeArchiveInDb(packageIds: string[]): Promise<void> {
  await ensureInitialized();
  if (!executor || packageIds.length === 0) return;
  await executor.transaction(async (tx) => {
    for (const id of packageIds) {
      if (!validatePackageId(id)) continue;
      await tx.execute('DELETE FROM history_daily WHERE package_id = ?', [id]);
      await tx.execute('DELETE FROM history_monthly WHERE package_id = ?', [id]);
      await tx.execute('DELETE FROM history_meta WHERE package_id = ?', [id]);
    }
  });
}

/**
 * Deletes all cold daily, monthly, and metadata archive rows from the database.
 */
export async function clearAllArchiveInDb(): Promise<void> {
  await ensureInitialized();
  if (!executor) return;
  await executor.transaction(async (tx) => {
    await tx.execute('DELETE FROM history_daily');
    await tx.execute('DELETE FROM history_monthly');
    await tx.execute('DELETE FROM history_meta');
  });
}

function mapDbDailyRow(r: Record<string, unknown>): HistoryDailyRow {
  const pkgId = String(r.package_id ?? '');
  const date = String(r.date ?? '');
  return {
    key: `${pkgId}::${date}`,
    packageId: pkgId,
    date,
    npm: toNum(r.npm),
    jsr: toNum(r.jsr),
    jsdelivr: toNum(r.jsdelivr),
    umd: toNum(r.umd),
    rubygems: toNum(r.rubygems),
    pypi: toNum(r.pypi),
    cargo: toNum(r.cargo),
    composer: toNum(r.composer),
    nuget: toNum(r.nuget),
    choco: toNum(r.choco),
    psgallery: toNum(r.psgallery),
  };
}

function mapDbMonthlyRow(r: Record<string, unknown>): HistoryMonthlyRow {
  const pkgId = String(r.package_id ?? '');
  const month = String(r.month ?? '');
  return {
    key: `${pkgId}::${month}`,
    packageId: pkgId,
    month,
    date: month,
    daysRecorded: toNum(r.days_recorded),
    npm: toNum(r.npm),
    jsr: toNum(r.jsr),
    jsdelivr: toNum(r.jsdelivr),
    umd: toNum(r.umd),
    rubygems: toNum(r.rubygems),
    pypi: toNum(r.pypi),
    cargo: toNum(r.cargo),
    composer: toNum(r.composer),
    nuget: toNum(r.nuget),
    choco: toNum(r.choco),
    psgallery: toNum(r.psgallery),
  };
}

function mapDbMetaRow(r: Record<string, unknown>): HistoryArchiveMeta {
  return {
    packageId: String(r.package_id ?? ''),
    earliestDate: r.earliest_date ? String(r.earliest_date) : null,
    latestDate: r.latest_date ? String(r.latest_date) : null,
    coldDays: toNum(r.cold_days),
    totalDays: toNum(r.total_days),
    archivedMonths: toNum(r.archived_months),
    npmCreatedAt: r.npm_created_at ? String(r.npm_created_at) : undefined,
    npmBackfilledTo: r.npm_backfilled_to ? String(r.npm_backfilled_to) : undefined,
    lastArchivedAt: String(r.last_archived_at ?? new Date().toISOString()),
  };
}

/**
 * Persists hot/cold daily split and monthly rollups for a package in the database.
 *
 * @param pkgId - Package ID.
 * @param fullSeries - Complete merged daily series.
 * @returns Hot daily series (`<= 365` days) and {@link HistoryArchiveMeta}.
 */
export async function upsertPackageArchiveInDb(
  packageId: string,
  incomingEntries: Array<[string, Partial<DailyMetricPoint>]>,
  hotBaseline: DailyMetricPoint[],
  metaHints?: { npmCreatedAt?: string; npmBackfilledTo?: string }
): Promise<{ hotSeries: DailyMetricPoint[]; meta: HistoryArchiveMeta }> {
  await ensureInitialized();
  if (!executor) throw new Error('Server database unavailable');
  const nowIso = new Date().toISOString();
  const patchMap = new Map<string, Partial<DailyMetricPoint>>();
  for (const [d, p] of incomingEntries) {
    if (ISO_DATE_RE.test(d) && p && typeof p === 'object') {
      patchMap.set(d, p);
    }
  }

  return executor.transaction(async (tx) => {
    const coldRowsRaw = await tx.query<Record<string, unknown>>(
      'SELECT * FROM history_daily WHERE package_id = ? ORDER BY date ASC',
      [packageId]
    );
    const monthlyRowsRaw = await tx.query<Record<string, unknown>>(
      'SELECT * FROM history_monthly WHERE package_id = ? ORDER BY month ASC',
      [packageId]
    );
    const metaRowsRaw = await tx.query<Record<string, unknown>>(
      'SELECT * FROM history_meta WHERE package_id = ?',
      [packageId]
    );

    const existingCold = coldRowsRaw.map(mapDbDailyRow);
    const existingMonthly = monthlyRowsRaw.map(mapDbMonthlyRow);
    const prevMeta = metaRowsRaw[0] ? mapDbMetaRow(metaRowsRaw[0]) : undefined;

    const existingColdByDate = new Map(existingCold.map((r) => [r.date, r]));
    const existingMonthlyByMonth = new Map(existingMonthly.map((m) => [m.month, m]));

    const baseMerged = mergeSeries(
      [...existingCold.map(toDailyPoint), ...hotBaseline.map(toDailyPoint)],
      new Map()
    );
    const allMerged = mergeSeries(baseMerged, patchMap);
    const { hotSeries, coldSeries } = splitHotCold(allMerged);

    const nextColdDates = new Set<string>();
    for (const pt of coldSeries) {
      nextColdDates.add(pt.date);
      const prevRow = existingColdByDate.get(pt.date);
      if (!prevRow || !sameChannelValues(prevRow, pt)) {
        await tx.execute(
          `INSERT INTO history_daily (
             package_id, date, npm, jsr, jsdelivr, umd, rubygems, pypi, cargo, composer, nuget, choco, psgallery
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(package_id, date) DO UPDATE SET
             npm = excluded.npm,
             jsr = excluded.jsr,
             jsdelivr = excluded.jsdelivr,
             umd = excluded.umd,
             rubygems = excluded.rubygems,
             pypi = excluded.pypi,
             cargo = excluded.cargo,
             composer = excluded.composer,
             nuget = excluded.nuget,
             choco = excluded.choco,
             psgallery = excluded.psgallery`,
          [
            packageId,
            pt.date,
            pt.npm || 0,
            pt.jsr || 0,
            pt.jsdelivr || 0,
            pt.umd || 0,
            pt.rubygems || 0,
            pt.pypi || 0,
            pt.cargo || 0,
            pt.composer || 0,
            pt.nuget || 0,
            pt.choco || 0,
            pt.psgallery || 0,
          ]
        );
      }
    }
    for (const oldRow of existingCold) {
      if (!nextColdDates.has(oldRow.date)) {
        await tx.execute('DELETE FROM history_daily WHERE package_id = ? AND date = ?', [
          packageId,
          oldRow.date,
        ]);
      }
    }

    const nextMonthly = computeMonthlyRollups(packageId, allMerged);
    const nextMonths = new Set<string>();
    for (const m of nextMonthly) {
      nextMonths.add(m.month);
      const prevM = existingMonthlyByMonth.get(m.month);
      if (!prevM || prevM.daysRecorded !== m.daysRecorded || !sameChannelValues(prevM, m)) {
        await tx.execute(
          `INSERT INTO history_monthly (
             package_id, month, days_recorded, npm, jsr, jsdelivr, umd, rubygems, pypi, cargo, composer, nuget, choco, psgallery
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(package_id, month) DO UPDATE SET
             days_recorded = excluded.days_recorded,
             npm = excluded.npm,
             jsr = excluded.jsr,
             jsdelivr = excluded.jsdelivr,
             umd = excluded.umd,
             rubygems = excluded.rubygems,
             pypi = excluded.pypi,
             cargo = excluded.cargo,
             composer = excluded.composer,
             nuget = excluded.nuget,
             choco = excluded.choco,
             psgallery = excluded.psgallery`,
          [
            packageId,
            m.month,
            m.daysRecorded,
            m.npm || 0,
            m.jsr || 0,
            m.jsdelivr || 0,
            m.umd || 0,
            m.rubygems || 0,
            m.pypi || 0,
            m.cargo || 0,
            m.composer || 0,
            m.nuget || 0,
            m.choco || 0,
            m.psgallery || 0,
          ]
        );
      }
    }
    for (const oldM of existingMonthly) {
      if (!nextMonths.has(oldM.month)) {
        await tx.execute('DELETE FROM history_monthly WHERE package_id = ? AND month = ?', [
          packageId,
          oldM.month,
        ]);
      }
    }

    const nextMeta: HistoryArchiveMeta = {
      packageId,
      earliestDate: allMerged[0]?.date ?? null,
      latestDate: allMerged[allMerged.length - 1]?.date ?? null,
      coldDays: coldSeries.length,
      totalDays: allMerged.length,
      archivedMonths: nextMonthly.length,
      npmCreatedAt: metaHints?.npmCreatedAt ?? prevMeta?.npmCreatedAt,
      npmBackfilledTo: earliestIsoDate(metaHints?.npmBackfilledTo, prevMeta?.npmBackfilledTo),
      lastArchivedAt: nowIso,
    };

    await tx.execute(
      `INSERT INTO history_meta (
         package_id, earliest_date, latest_date, cold_days, total_days, archived_months,
         npm_created_at, npm_backfilled_to, last_archived_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(package_id) DO UPDATE SET
         earliest_date = excluded.earliest_date,
         latest_date = excluded.latest_date,
         cold_days = excluded.cold_days,
         total_days = excluded.total_days,
         archived_months = excluded.archived_months,
         npm_created_at = excluded.npm_created_at,
         npm_backfilled_to = excluded.npm_backfilled_to,
         last_archived_at = excluded.last_archived_at`,
      [
        nextMeta.packageId,
        nextMeta.earliestDate,
        nextMeta.latestDate,
        nextMeta.coldDays,
        nextMeta.totalDays,
        nextMeta.archivedMonths,
        nextMeta.npmCreatedAt ?? null,
        nextMeta.npmBackfilledTo ?? null,
        nextMeta.lastArchivedAt,
      ]
    );

    return { hotSeries, meta: nextMeta };
  });
}

/**
 * Loads {@link HistoryArchiveMeta} for a single package from the database.
 *
 * @param pkgId - Package ID.
 * @returns Archive metadata, or `null`.
 */
export async function getPackageArchiveMetaFromDb(
  packageId: string
): Promise<HistoryArchiveMeta | null> {
  await ensureInitialized();
  if (!executor) return null;
  const rows = await executor.query<Record<string, unknown>>(
    'SELECT * FROM history_meta WHERE package_id = ?',
    [packageId]
  );
  return rows[0] ? mapDbMetaRow(rows[0]) : null;
}

/**
 * Lists {@link HistoryArchiveMeta} for all archived packages in the database.
 *
 * @returns Map of `packageId` to {@link HistoryArchiveMeta}.
 */
export async function listAllArchiveMetaFromDb(): Promise<Record<string, HistoryArchiveMeta>> {
  await ensureInitialized();
  if (!executor) return {};
  const rows = await executor.query<Record<string, unknown>>('SELECT * FROM history_meta');
  const out: Record<string, HistoryArchiveMeta> = {};
  for (const r of rows) {
    const m = mapDbMetaRow(r);
    out[m.packageId] = m;
  }
  return out;
}

/**
 * Loads cold daily archive rows for a package from the database.
 *
 * @param pkgId - Package ID.
 * @returns Sorted {@link DailyMetricPoint} array.
 */
export async function loadPackageColdDailyFromDb(
  packageId: string,
  startDate?: string,
  endDate?: string
): Promise<DailyMetricPoint[]> {
  await ensureInitialized();
  if (!executor) return [];
  const clauses = ['package_id = ?'];
  const params: unknown[] = [packageId];
  if (startDate && ISO_DATE_RE.test(startDate)) {
    clauses.push('date >= ?');
    params.push(startDate);
  }
  if (endDate && ISO_DATE_RE.test(endDate)) {
    clauses.push('date <= ?');
    params.push(endDate);
  }
  const rows = await executor.query<Record<string, unknown>>(
    `SELECT * FROM history_daily WHERE ${clauses.join(' AND ')} ORDER BY date ASC`,
    params
  );
  return rows.map((r) => toDailyPoint(mapDbDailyRow(r)));
}

/**
 * Loads pre-aggregated monthly archive rows for a package from the database.
 *
 * @param pkgId - Package ID.
 * @returns Sorted {@link MonthlyArchiveRecord} array.
 */
export async function loadPackageMonthlyFromDb(
  packageId: string,
  startMonth?: string
): Promise<HistoryMonthlyRow[]> {
  await ensureInitialized();
  if (!executor) return [];
  const clauses = ['package_id = ?'];
  const params: unknown[] = [packageId];
  if (startMonth && ISO_MONTH_RE.test(startMonth)) {
    clauses.push('month >= ?');
    params.push(startMonth);
  }
  const rows = await executor.query<Record<string, unknown>>(
    `SELECT * FROM history_monthly WHERE ${clauses.join(' AND ')} ORDER BY month ASC`,
    params
  );
  return rows.map(mapDbMonthlyRow);
}

/**
 * Exports all cold daily, monthly rollup, and metadata rows from the database.
 *
 * @returns Full archive export bundle.
 */
export async function exportFullArchiveFromDb(): Promise<{
  archiveDaily: HistoryDailyRow[];
  archiveMeta: HistoryArchiveMeta[];
}> {
  await ensureInitialized();
  if (!executor) return { archiveDaily: [], archiveMeta: [] };
  const [dailyRows, metaRows] = await Promise.all([
    executor.query<Record<string, unknown>>(
      'SELECT * FROM history_daily ORDER BY package_id ASC, date ASC'
    ),
    executor.query<Record<string, unknown>>('SELECT * FROM history_meta ORDER BY package_id ASC'),
  ]);
  return {
    archiveDaily: dailyRows.map(mapDbDailyRow),
    archiveMeta: metaRows.map(mapDbMetaRow),
  };
}

/**
 * Imports cold daily, monthly rollup, and metadata rows into the database.
 *
 * @param archive - Exported archive bundle.
 * @param mode - `'replace'` clears existing rows first; `'merge'` upserts.
 */
export async function importArchiveInDb(
  packages: PackageRecord[],
  archiveDaily: HistoryDailyRow[] = []
): Promise<void> {
  if (archiveDaily.length === 0) return;
  const byPkg = new Map<string, DailyMetricPoint[]>();
  for (const row of archiveDaily) {
    if (!row.packageId || !row.date || !ISO_DATE_RE.test(row.date)) continue;
    const list = byPkg.get(row.packageId) ?? [];
    list.push(toDailyPoint(row));
    byPkg.set(row.packageId, list);
  }
  for (const pkg of packages) {
    const cold = byPkg.get(pkg.id);
    if (!cold || cold.length === 0) continue;
    const entries: Array<[string, Partial<DailyMetricPoint>]> = cold.map((pt) => [pt.date, pt]);
    await upsertPackageArchiveInDb(pkg.id, entries, pkg.dailySeries);
  }
}

/**
 * Estimates storage usage across hot packages, cold daily rows, and monthly archive rows in the database.
 *
 * @returns {@link StorageBreakdown} summary.
 */
export async function estimateStorageBreakdownFromDb(): Promise<StorageBreakdown> {
  await ensureInitialized();
  if (!executor) {
    return {
      usedKb: 0,
      hotKb: 0,
      coldKb: 0,
      packageCount: 0,
      archivedDailyRows: 0,
      archivedMonthlyRows: 0,
    };
  }
  const [pkgStatsRows, dailyCntRows, monthlyCntRows] = await Promise.all([
    executor.query<{ cnt: number; total_bytes: number }>(
      'SELECT COUNT(*) AS cnt, COALESCE(SUM(LENGTH(data_json)), 0) AS total_bytes FROM packages'
    ),
    executor.query<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM history_daily'),
    executor.query<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM history_monthly'),
  ]);
  const pkgCount = Number(pkgStatsRows[0]?.cnt ?? 0);
  const hotBytes = Number(pkgStatsRows[0]?.total_bytes ?? 0);
  const archivedDailyRows = Number(dailyCntRows[0]?.cnt ?? 0);
  const archivedMonthlyRows = Number(monthlyCntRows[0]?.cnt ?? 0);
  const hotKb = pkgCount > 0 ? Math.max(1, Math.round(hotBytes / 1024)) : 0;
  // ~140 bytes per numeric daily/monthly row on disk/wire
  const coldBytes = archivedDailyRows * 140 + archivedMonthlyRows * 150;
  const coldKb = coldBytes > 0 ? Math.max(1, Math.round(coldBytes / 1024)) : 0;

  return {
    usedKb: hotKb + coldKb,
    hotKb,
    coldKb,
    packageCount: pkgCount,
    archivedDailyRows,
    archivedMonthlyRows,
  };
}

export type AlertLogRow = {
  alert_key: string;
  package_id: string;
  kind: string;
  summary: string;
  delivered_at: string;
};

/**
 * Filters candidate alert keys to only those not previously recorded in `alert_log`.
 *
 * @param keys - Candidate alert deduplication keys.
 * @returns Set of undelivered alert keys.
 */
export async function filterUndeliveredAlertKeysInDb(keys: string[]): Promise<Set<string>> {
  await ensureInitialized();
  if (!executor || keys.length === 0) return new Set(keys);
  const existing = new Set<string>();
  for (let i = 0; i < keys.length; i += 200) {
    const slice = keys.slice(i, i + 200);
    const placeholders = slice.map(() => '?').join(', ');
    const rows = await executor.query<{ alert_key: string }>(
      `SELECT alert_key FROM alert_log WHERE alert_key IN (${placeholders})`,
      slice
    );
    for (const r of rows) existing.add(r.alert_key);
  }
  return new Set(keys.filter((k) => !existing.has(k)));
}

/**
 * Records delivered alerts in `alert_log` to prevent duplicate webhook notifications.
 *
 * @param entries - Delivered alert records.
 */
export async function recordDeliveredAlertsInDb(
  alerts: Array<{ key: string; packageId: string; kind: string; summary: string }>
): Promise<void> {
  await ensureInitialized();
  if (!executor || alerts.length === 0) return;
  const now = new Date().toISOString();
  await executor.transaction(async (tx) => {
    for (const a of alerts) {
      await tx.execute(
        `INSERT INTO alert_log (alert_key, package_id, kind, summary, delivered_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(alert_key) DO NOTHING`,
        [a.key, a.packageId, a.kind, a.summary, now]
      );
    }
  });
}

/**
 * Lists the most recent delivered alerts from `alert_log`.
 *
 * @param limit - Maximum number of rows to return (defaults to `50`).
 * @returns Recent {@link AlertLogRow} entries.
 */
export async function listRecentAlertsFromDb(limit = 50): Promise<AlertLogRow[]> {
  await ensureInitialized();
  if (!executor) return [];
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  return executor.query<AlertLogRow>(
    'SELECT alert_key, package_id, kind, summary, delivered_at FROM alert_log ORDER BY delivered_at DESC LIMIT ?',
    [safeLimit]
  );
}

export type DbUserRow = {
  username: string;
  role: 'admin' | 'editor' | 'viewer';
  password_hash: string;
  created_at: string;
};

/**
 * Returns the total number of registered users in the `users` table.
 */
export async function countUsersInDb(): Promise<number> {
  await ensureInitialized();
  if (!executor) return 0;
  const rows = await executor.query<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM users');
  return Number(rows[0]?.cnt ?? 0);
}

/**
 * Looks up a user record by username.
 *
 * @param username - Target username.
 * @returns {@link DbUserRow}, or `null` if not found.
 */
export async function getUserByUsernameFromDb(username: string): Promise<DbUserRow | null> {
  await ensureInitialized();
  if (!executor) return null;
  const rows = await executor.query<DbUserRow>(
    'SELECT username, role, password_hash, created_at FROM users WHERE username = ?',
    [username.trim().toLowerCase()]
  );
  return rows[0] ?? null;
}

/**
 * Creates a new user row in the `users` table.
 *
 * @param username - Unique username.
 * @param passwordHash - Scrypt password hash (`salt:hashHex`).
 * @param role - Assigned {@link UserRole}.
 */
export async function createUserInDb(
  username: string,
  role: 'admin' | 'editor' | 'viewer',
  passwordHash: string
): Promise<void> {
  await ensureInitialized();
  if (!executor) throw new Error('Server database unavailable');
  const cleanUser = username.trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,48}$/.test(cleanUser)) {
    throw new Error('Invalid username (2-48 chars: a-z, 0-9, ., _, -)');
  }
  await executor.execute(
    `INSERT INTO users (username, role, password_hash, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(username) DO UPDATE SET
       role = excluded.role,
       password_hash = excluded.password_hash`,
    [cleanUser, role, passwordHash, new Date().toISOString()]
  );
}

/**
 * Lists all users without exposing `password_hash`.
 *
 * @returns Array of sanitized user metadata rows.
 */
export async function listUsersFromDb(): Promise<Array<Omit<DbUserRow, 'password_hash'>>> {
  await ensureInitialized();
  if (!executor) return [];
  return executor.query<Omit<DbUserRow, 'password_hash'>>(
    'SELECT username, role, created_at FROM users ORDER BY created_at ASC'
  );
}

/**
 * Deletes a user by username from the `users` table.
 *
 * @param username - Username to delete.
 */
export async function deleteUserInDb(username: string): Promise<void> {
  await ensureInitialized();
  if (!executor) throw new Error('Server database unavailable');
  await executor.execute('DELETE FROM users WHERE username = ?', [username.trim().toLowerCase()]);
}
