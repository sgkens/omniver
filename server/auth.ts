import crypto from 'node:crypto';
import type { UserRole } from '../src/lib/types.ts';
import {
  countUsersInDb,
  createUserInDb,
  deleteUserInDb,
  getUserByUsernameFromDb,
  listUsersFromDb,
  verifyWriteToken,
} from './db.ts';

const COOKIE_NAME = 'pkgpulse_session';
const SESSION_TTL_SEC = 7 * 24 * 3600;
const runtimeFallbackSecret = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return (process.env.PKGPULSE_SESSION_SECRET || '').trim() || runtimeFallbackSecret;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, hashHex] = storedHash.split(':');
  if (!salt || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function signSessionToken(username: string, role: UserRole): string {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const payload = Buffer.from(JSON.stringify({ u: username, r: role, exp }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string): { username: string; role: UserRole } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      u?: string;
      r?: UserRole;
      exp?: number;
    };
    if (!parsed.u || !parsed.r || !parsed.exp) return null;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return { username: parsed.u, role: parsed.r };
  } catch {
    return null;
  }
}

export function parseCookieHeader(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

export async function isMultiUserAuthEnabled(): Promise<boolean> {
  if ((process.env.PKGPULSE_AUTH_ENABLED || '').trim().toLowerCase() === 'true') {
    return true;
  }
  return (await countUsersInDb()) > 0;
}

export function getSessionFromRequest(cookieHeader?: string): { username: string; role: UserRole } | null {
  const cookies = parseCookieHeader(cookieHeader);
  const token = cookies[COOKIE_NAME];
  if (!token) return null;
  return verifySessionToken(token);
}

export function buildSessionCookie(token: string): string {
  const secure = process.env.NODE_ENV === 'production' && process.env.PKGPULSE_INSECURE_COOKIE !== '1'
    ? '; Secure'
    : '';
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SEC}${secure}`;
}

export function buildClearSessionCookie(): string {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export async function authorizeWriteRequest(
  authHeader?: string,
  cookieHeader?: string
): Promise<{ ok: boolean; reason?: string; session?: { username: string; role: UserRole } }> {
  const authEnabled = await isMultiUserAuthEnabled();
  if (!authEnabled) {
    if (!verifyWriteToken(authHeader)) {
      return { ok: false, reason: 'Write token required for server database updates.' };
    }
    return { ok: true };
  }

  const session = getSessionFromRequest(cookieHeader);
  if (!session) {
    if ((process.env.PKGPULSE_WRITE_TOKEN || '').trim() && verifyWriteToken(authHeader)) {
      return { ok: true };
    }
    return { ok: false, reason: 'Authentication required.' };
  }
  if (session.role === 'viewer') {
    return { ok: false, reason: 'Viewer role has read-only access.', session };
  }
  return { ok: true, session };
}

export {
  countUsersInDb,
  createUserInDb,
  deleteUserInDb,
  getUserByUsernameFromDb,
  listUsersFromDb,
};
