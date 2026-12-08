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

/** `APP_ORIGIN` may hold several origins, comma separated (preview + public site). */
function configuredOrigins(env: Env): string[] {
  if (!env.APP_ORIGIN) return []
  const origins: string[] = []
  for (const part of env.APP_ORIGIN.split(',')) {
    try {
      origins.push(new URL(part.trim()).origin)
    } catch {
      // Ignore a malformed entry instead of refusing every request.
    }
  }
  return origins
}

/**
 * A cookie may only be marked `Secure` when the browser itself reached us over
 * https. A public https `APP_ORIGIN` does not count: the same app is often opened
 * on a plain-http LAN address, and browsers then throw the login cookie away.
 */
export function isSecureRequest(request: Request): boolean {
  const proto = forwarded(request, 'x-forwarded-proto')
  if (proto) return proto === 'https'
  // Cloudflare puts the visitor's scheme in a small JSON header.
  const visitor = request.headers.get('cf-visitor')
  if (visitor) {
    try {
      if ((JSON.parse(visitor) as { scheme?: string }).scheme === 'https') return true
    } catch {
      // ignore a malformed cf-visitor header
    }
  }
  return new URL(request.url).protocol === 'https:'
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

/** Every host this request could legitimately have been addressed as. */
function requestHosts(request: Request): string[] {
  const hosts: string[] = []
  for (const value of [
    forwarded(request, 'x-forwarded-host'),
    request.headers.get('host')?.trim().toLowerCase() ?? null,
    new URL(request.url).host.toLowerCase(),
  ])
    if (value && !hosts.includes(value)) hosts.push(value)
  return hosts
}

/**
 * SameSite=Lax plus a same-origin check on every write. Browsers set
 * `Sec-Fetch-Site` themselves, so it still reads `same-origin` when a reverse
 * proxy rewrites `Host` and `Origin` no longer matches the request URL. Otherwise
 * the origin must match `APP_ORIGIN` or a host the browser addressed directly.
 */
export function isSameOrigin(request: Request, env: Env): boolean {
  const site = request.headers.get('sec-fetch-site')
  if (site === 'same-origin') return true
  if (site === 'cross-site') return false

  const supplied = request.headers.get('Origin')
  if (!supplied) {
    // No Origin at all: a proxy stripped it, or a non-browser client called the
    // API. Browsers always send Origin on writes, so this is not cross-site.
    return true
  }

  let origin: URL
  try {
    origin = new URL(supplied)
  } catch {
    return false
  }
  if (origin.origin === 'null') return false

  if (configuredOrigins(env).includes(origin.origin)) return true
  if (requestHosts(request).includes(origin.host.toLowerCase())) return true

  console.warn(
    `refused cross-origin write: origin=${origin.origin} host=${requestHosts(request).join('|')}`,
  )
  return false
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
