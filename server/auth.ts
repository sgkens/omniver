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

/**
 * Hashes a plaintext password using `crypto.scryptSync` with a random 16-byte salt.
 *
 * @param password - Plaintext password.
 * @returns Salt and derived key encoded as `salt:hashHex`.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

/**
 * Verifies a plaintext password against a stored `salt:hashHex` scrypt hash in constant time.
 *
 * @param password - Candidate plaintext password.
 * @param storedHash - Stored `salt:hashHex` password hash.
 * @returns `true` if the password matches.
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, hashHex] = storedHash.split(':');
  if (!salt || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

/**
 * Signs an HMAC-SHA256 session token valid for 7 days.
 *
 * @param username - Authenticated username.
 * @param role - Assigned {@link UserRole}.
 * @returns Signed `payload.signature` token string.
 */
export function signSessionToken(username: string, role: UserRole): string {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const payload = Buffer.from(JSON.stringify({ u: username, r: role, exp }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

/**
 * Verifies a signed session token's HMAC signature and expiration timestamp.
 *
 * @param token - Session token from the `pkgpulse_session` cookie.
 * @returns Decoded `{ username, role }` if valid and unexpired, otherwise `null`.
 */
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

/**
 * Parses an HTTP `Cookie` header into a key/value dictionary.
 *
 * @param header - Raw `Cookie` header string.
 * @returns Map of cookie names to decoded values.
 */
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

/**
 * Checks whether multi-user RBAC authentication is enabled via `PKGPULSE_AUTH_ENABLED`
 * or existing users in the database.
 *
 * @returns `true` if multi-user authentication is active.
 */
export async function isMultiUserAuthEnabled(): Promise<boolean> {
  if ((process.env.PKGPULSE_AUTH_ENABLED || '').trim().toLowerCase() === 'true') {
    return true;
  }
  return (await countUsersInDb()) > 0;
}

/**
 * Extracts and verifies the active user session from an HTTP `Cookie` header.
 *
 * @param cookieHeader - Raw `Cookie` header string.
 * @returns Verified session `{ username, role }`, or `null`.
 */
export function getSessionFromRequest(cookieHeader?: string): { username: string; role: UserRole } | null {
  const cookies = parseCookieHeader(cookieHeader);
  const token = cookies[COOKIE_NAME];
  if (!token) return null;
  return verifySessionToken(token);
}

/**
 * Builds the `Set-Cookie` header string for an authenticated session token.
 *
 * @param token - Signed session token.
 * @returns Formatted `Set-Cookie` attribute string.
 */
export function buildSessionCookie(token: string): string {
  const secure = process.env.NODE_ENV === 'production' && process.env.PKGPULSE_INSECURE_COOKIE !== '1'
    ? '; Secure'
    : '';
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SEC}${secure}`;
}

/**
 * Builds a `Set-Cookie` header string that clears the session cookie immediately.
 *
 * @returns Expired `Set-Cookie` attribute string.
 */
export function buildClearSessionCookie(): string {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

/**
 * Authorizes a mutating API request using either multi-user session cookies (requiring non-viewer role)
 * or the configured `PKGPULSE_WRITE_TOKEN` bearer token.
 *
 * @param authHeader - Optional `Authorization` header.
 * @param cookieHeader - Optional `Cookie` header.
 * @returns Authorization result with optional failure `reason` and active `session`.
 */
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
