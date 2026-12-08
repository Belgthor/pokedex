/**
 * Trainer accounts are ours: emails and PBKDF2 password hashes live in MongoDB,
 * and a signed-out browser carries nothing but an opaque session token.
 */

export type Env = {
  ASSETS: Fetcher
  MONGODB_URI?: string
  MONGODB_DB?: string
  /** Public origin for CSRF checks, e.g. https://pokedex.example */
  APP_ORIGIN?: string
}

export const SESSION_COOKIE = 'catchclub_session'
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** PBKDF2-HMAC-SHA256. Slow enough to make guessing expensive, fast enough for a login form. */
const ITERATIONS = 210_000
const KEY_BITS = 256
const SALT_BYTES = 16

const encoder = new TextEncoder()

function base64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function unbase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1)
    bytes[index] = binary.charCodeAt(index)
  return bytes
}

function hex(bytes: Uint8Array): string {
  let out = ''
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0')
  return out
}

async function derive(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    key,
    KEY_BITS,
  )
  return new Uint8Array(bits)
}

/** `pbkdf2$sha256$<iterations>$<salt>$<hash>`, all base64. */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES))
  const digest = await derive(password, salt, ITERATIONS)
  return `pbkdf2$sha256$${ITERATIONS}$${base64(salt)}$${base64(digest)}`
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false
  let diff = 0
  for (let index = 0; index < left.length; index += 1)
    diff |= left[index] ^ right[index]
  return diff === 0
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const [scheme, digest, iterations, salt, expected] = stored.split('$')
  const rounds = Number(iterations)
  if (scheme !== 'pbkdf2' || digest !== 'sha256' || !salt || !expected)
    return false
  if (!Number.isInteger(rounds) || rounds < 10_000 || rounds > 2_000_000)
    return false
  const actual = await derive(password, unbase64(salt), rounds)
  return equalBytes(actual, unbase64(expected))
}

export function newSessionToken(): string {
  return hex(crypto.getRandomValues(new Uint8Array(32)))
}

/** Only a hash of the token is stored, so a database dump cannot be replayed. */
export async function sessionId(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(token))
  return hex(new Uint8Array(digest))
}

export function readSessionToken(request: Request): string | null {
  const header = request.headers.get('Cookie')
  if (!header) return null
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index === -1) continue
    if (part.slice(0, index).trim() !== SESSION_COOKIE) continue
    const value = part.slice(index + 1).trim()
    return /^[a-f0-9]{64}$/.test(value) ? value : null
  }
  return null
}

/** Behind a tunnel the Worker still sees http://localhost, so trust the proxy's header. */
function forwarded(request: Request, name: string): string | null {
  const value = request.headers.get(name)?.split(',')[0]?.trim().toLowerCase()
  return value || null
}

export function isSecureRequest(request: Request, env: Env): boolean {
  if (env.APP_ORIGIN) return new URL(env.APP_ORIGIN).protocol === 'https:'
  return (
    (forwarded(request, 'x-forwarded-proto') ||
      new URL(request.url).protocol.replace(':', '')) === 'https'
  )
}

export function sessionCookie(token: string, secure: boolean): string {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000)
  return [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ')
}

export function clearSessionCookie(secure: boolean): string {
  return [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    ...(secure ? ['Secure'] : []),
  ].join('; ')
}

/**
 * SameSite=Lax plus a same-origin check on every write. With `APP_ORIGIN` set the
 * whole origin must match; behind a proxy that rewrites the request URL we fall
 * back to comparing the host the browser addressed.
 */
export function isSameOrigin(request: Request, env: Env): boolean {
  const origin = request.headers.get('Origin')
  if (!origin) return false
  let supplied: URL
  try {
    supplied = new URL(origin)
  } catch {
    return false
  }
  if (env.APP_ORIGIN) return supplied.origin === new URL(env.APP_ORIGIN).origin
  const host =
    forwarded(request, 'x-forwarded-host') ||
    request.headers.get('host') ||
    new URL(request.url).host
  return supplied.host.toLowerCase() === host.toLowerCase()
}

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const email = value.trim().toLowerCase()
  if (email.length < 3 || email.length > 254) return null
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null
  return email
}

/** Returns the password when it is acceptable, otherwise null. */
export function validPassword(value: unknown): string | null {
  if (typeof value !== 'string') return null
  if (value.length < 8 || value.length > 200) return null
  return value
}
