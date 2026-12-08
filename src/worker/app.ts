import { Hono, type Context, type Handler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import {
  SESSION_TTL_MS,
  clearSessionCookie,
  hashPassword,
  isSameOrigin,
  isSecureRequest,
  newSessionToken,
  normalizeEmail,
  readSessionToken,
  sessionCookie,
  sessionId,
  validPassword,
  verifyPassword,
  type Env,
} from './auth'
import { openMongoStore } from './mongo'
import {
  cleanTrainerName,
  defaultTrainerName,
  parseForm,
  type Account,
  type Identity,
  type SessionRecord,
  type Store,
  type StoreFactory,
} from './store'

type AppContext = {
  Bindings: Env
  Variables: { user: Identity; store: Store }
}

const TRAINER_ROUTES = [
  '/api/trainer',
  '/api/collection',
  '/api/catches',
  '/api/activity',
]

const UNAVAILABLE = {
  error: 'The catch club database is not reachable right now.',
}

const WRONG_CREDENTIALS = { error: 'That email and password do not match.' }

/** Crude per-isolate throttle so a public login form is not a free oracle. */
const attempts = new Map<string, { count: number; resetAt: number }>()
const ATTEMPT_WINDOW = 5 * 60_000
const ATTEMPT_LIMIT = 8

function callerKey(c: Context<AppContext>): string {
  const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim()
  return c.req.header('cf-connecting-ip') || forwarded || 'local'
}

function throttled(key: string): boolean {
  const entry = attempts.get(key)
  if (attempts.size > 5000) attempts.clear()
  return Boolean(entry && entry.resetAt > Date.now() && entry.count >= ATTEMPT_LIMIT)
}

function recordFailure(key: string) {
  const now = Date.now()
  const entry = attempts.get(key)
  if (!entry || entry.resetAt <= now)
    attempts.set(key, { count: 1, resetAt: now + ATTEMPT_WINDOW })
  else entry.count += 1
}

/** Tests inject storage; production uses MongoDB. */
export function createApp(openStore: StoreFactory = openMongoStore) {
  const app = new Hono<AppContext>()

  /**
   * Answers whether the database is actually reachable, so a wrong URI or
   * password shows up here instead of as a mystery sign-in failure.
   */
  app.get('/api/health', async (c) => {
    if (!c.env.MONGODB_URI)
      return c.json({ ok: true, mongo: false, connected: false })
    try {
      const store = await openStore(c.env)
      await store.close()
      return c.json({ ok: true, mongo: true, connected: true })
    } catch (error) {
      console.error('health mongo error', error)
      return c.json({ ok: true, mongo: true, connected: false })
    }
  })

  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    await next()
  })
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: 8 * 1024,
      onError: (c) => c.json({ error: 'Request is too large.' }, 413),
    }),
  )

  /**
   * One MongoDB client per request, opened before the handlers and closed after
   * the response is built. The live stream manages its own client for its whole
   * lifetime, so it is skipped here.
   */
  app.use('/api/*', async (c, next) => {
    if (c.req.path === '/api/stream') return next()
    let store: Store
    try {
      store = await openStore(c.env)
    } catch (error) {
      console.error('mongo error', error)
      return c.json(UNAVAILABLE, 503)
    }
    c.set('store', store)
    try {
      await next()
    } finally {
      await store.close().catch(() => undefined)
    }
  })

  async function currentSession(
    c: Context<AppContext>,
    store: Store = c.get('store'),
  ): Promise<{ id: string; record: SessionRecord } | null> {
    const token = readSessionToken(c.req.raw)
    if (!token) return null
    const id = await sessionId(token)
    const record = await store.getSession(id)
    return record ? { id, record } : null
  }

  function publicUser(record: Pick<SessionRecord, 'sub' | 'name' | 'email'>) {
    return { sub: record.sub, name: record.name, email: record.email }
  }

  async function startSession(c: Context<AppContext>, account: Account) {
    const token = newSessionToken()
    await c.get('store').createSession(await sessionId(token), {
      sub: account.sub,
      name: account.name,
      email: account.email,
      expiresAt: Date.now() + SESSION_TTL_MS,
    })
    c.header('Set-Cookie', sessionCookie(token, isSecureRequest(c.req.raw)))
  }

  app.post('/api/auth/register', async (c) => {
    if (!isSameOrigin(c.req.raw, c.env))
      return c.json({ error: 'Cross-origin request refused.' }, 403)
    const key = `register:${callerKey(c)}`
    if (throttled(key))
      return c.json(
        { error: 'Too many attempts. Try again in a few minutes.' },
        429,
      )

    const body: unknown = await c.req.json().catch(() => null)
    const input =
      body && typeof body === 'object' && !Array.isArray(body)
        ? (body as { email?: unknown; name?: unknown; password?: unknown })
        : null
    const email = normalizeEmail(input?.email)
    const password = validPassword(input?.password)
    if (!email) return c.json({ error: 'Enter a valid email address.' }, 400)
    if (!password)
      return c.json({ error: 'Passwords need at least 8 characters.' }, 400)
    const name =
      cleanTrainerName(input?.name) || defaultTrainerName({ sub: '', email })

    const account = await c.get('store').createAccount({
      sub: crypto.randomUUID(),
      email,
      name,
      passwordHash: await hashPassword(password),
      createdAt: Date.now(),
    })
    if (!account) {
      recordFailure(key)
      return c.json(
        { error: 'An account with that email already exists.' },
        409,
      )
    }

    // A real new trainer, not a guess: the squad signing up from one house must
    // not lock itself out. Only taken addresses and repeated failures count.
    attempts.delete(key)
    await startSession(c, account)
    const trainer = await c.get('store').ensureTrainer(account)
    return c.json({ user: publicUser(account), trainer })
  })

  app.post('/api/auth/login', async (c) => {
    if (!isSameOrigin(c.req.raw, c.env))
      return c.json({ error: 'Cross-origin request refused.' }, 403)

    const body: unknown = await c.req.json().catch(() => null)
    const input =
      body && typeof body === 'object' && !Array.isArray(body)
        ? (body as { email?: unknown; password?: unknown })
        : null
    const email = normalizeEmail(input?.email)
    const password = typeof input?.password === 'string' ? input.password : ''
    if (!email || !password)
      return c.json({ error: 'Enter your email and password.' }, 400)

    const key = `login:${callerKey(c)}:${email}`
    if (throttled(key))
      return c.json(
        { error: 'Too many attempts. Try again in a few minutes.' },
        429,
      )

    const store = c.get('store')
    const account = await store.findAccountByEmail(email)
    if (!account) {
      // Spend the same time as a real check so timing does not reveal accounts.
      await hashPassword(password)
      recordFailure(key)
      return c.json(WRONG_CREDENTIALS, 401)
    }
    if (!(await verifyPassword(password, account.passwordHash))) {
      recordFailure(key)
      return c.json(WRONG_CREDENTIALS, 401)
    }

    attempts.delete(key)
    await startSession(c, account)
    const trainer = await store.ensureTrainer(account)
    return c.json({ user: publicUser(account), trainer })
  })

  app.post('/api/auth/logout', async (c) => {
    if (!isSameOrigin(c.req.raw, c.env))
      return c.json({ error: 'Cross-origin request refused.' }, 403)
    const token = readSessionToken(c.req.raw)
    if (token) await c.get('store').deleteSession(await sessionId(token))
    c.header('Set-Cookie', clearSessionCookie(isSecureRequest(c.req.raw)))
    return c.json({ ok: true })
  })

  app.get('/api/session', async (c) => {
    const found = await currentSession(c)
    if (!found) return c.json({ user: null, trainer: null })
    const trainer = await c.get('store').ensureTrainer(found.record)
    return c.json({ user: publicUser(found.record), trainer })
  })

  const guard: Handler<AppContext> = async (c, next) => {
    if (
      c.req.method !== 'GET' &&
      c.req.method !== 'HEAD' &&
      !isSameOrigin(c.req.raw, c.env)
    )
      return c.json({ error: 'Cross-origin request refused.' }, 403)
    const found = await currentSession(c)
    if (!found) return c.json({ error: 'Sign in required.' }, 401)
    c.set('user', publicUser(found.record))
    await next()
  }
  for (const path of TRAINER_ROUTES) app.use(path, guard)

  app.get('/api/collection', async (c) => {
    const store = c.get('store')
    const [trainers, catches, latest] = await Promise.all([
      store.listTrainers(),
      store.listCatches(),
      store.latestSeq(),
    ])
    return c.json({ trainers, catches, latest })
  })

  app.get('/api/activity', async (c) => {
    const store = c.get('store')
    const limit = Math.min(
      Math.max(Number(new URL(c.req.url).searchParams.get('limit')) || 24, 1),
      60,
    )
    return c.json({ activity: await store.listActivity(limit) })
  })

  app.post('/api/trainer', async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return c.json({ error: 'Enter a trainer name.' }, 400)
    const name = cleanTrainerName((body as { name?: unknown }).name)
    if (!name)
      return c.json(
        { error: 'Trainer names need 2–24 letters, numbers or spaces.' },
        400,
      )
    const store = c.get('store')
    const trainer = await store.renameTrainer(c.get('user').sub, name)
    // Keep the session's display name in step with the trainer name.
    return c.json({ trainer, latest: await store.latestSeq() })
  })

  app.post('/api/catches', async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    const input =
      body && typeof body === 'object' && !Array.isArray(body)
        ? (body as { form?: unknown; shiny?: unknown; caught?: unknown })
        : null
    const parsed = parseForm(input?.form)
    if (
      !input ||
      !parsed ||
      typeof input.shiny !== 'boolean' ||
      typeof input.caught !== 'boolean'
    )
      return c.json({ error: 'That catch is not valid.' }, 400)

    const result = await c.get('store').setCatch({
      sub: c.get('user').sub,
      form: parsed.form,
      shiny: input.shiny,
      caught: input.caught,
    })
    return c.json({
      changed: result.changed,
      caught: input.caught,
      shiny: input.shiny,
      form: parsed.form,
      latest: result.latest,
    })
  })

  /**
   * Server-sent events: the browser holds one connection and is told whenever
   * any trainer changes anything, so collections update live for the group.
   */
  app.get('/api/stream', async (c) => {
    let store: Store
    try {
      store = await openStore(c.env)
      const found = await currentSession(c, store)
      if (!found) {
        await store.close().catch(() => undefined)
        return c.json({ error: 'Sign in required.' }, 401)
      }
    } catch (error) {
      console.error('stream store error', error)
      return c.json(UNAVAILABLE, 503)
    }

    const closure = { closed: false }
    const shutdown = () => {
      if (closure.closed) return
      closure.closed = true
      void store.close().catch(() => undefined)
    }
    const since = Number(new URL(c.req.url).searchParams.get('since'))
    let last = Number.isFinite(since) && since > 0 ? since : await store.latestSeq()
    const encoder = new TextEncoder()

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let open = true
        const finish = () => {
          if (!open) return
          open = false
          shutdown()
          try {
            controller.close()
          } catch {
            // already closed by the runtime
          }
        }
        const send = (chunk: string) => {
          if (!open) return
          try {
            controller.enqueue(encoder.encode(chunk))
          } catch {
            finish()
          }
        }
        c.req.raw.signal.addEventListener('abort', finish)

        send(`retry: 2000\ndata: ${JSON.stringify({ latest: last })}\n\n`)
        const started = Date.now()
        let beat = Date.now()
        while (open && Date.now() - started < 4 * 60_000) {
          await new Promise((resolve) => setTimeout(resolve, 1200))
          if (!open) break
          try {
            const latest = await store.latestSeq()
            if (latest > last) {
              last = latest
              beat = Date.now()
              send(`data: ${JSON.stringify({ latest })}\n\n`)
            } else if (Date.now() - beat > 15_000) {
              beat = Date.now()
              send(': live\n\n')
            }
          } catch {
            finish()
          }
        }
        finish()
      },
      cancel() {
        shutdown()
      },
    })

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'private, no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    })
  })

  app.notFound((c) =>
    c.req.path === '/api' || c.req.path.startsWith('/api/')
      ? c.json({ error: 'Endpoint not found.' }, 404)
      : c.env.ASSETS.fetch(c.req.raw),
  )
  app.onError((error, c: Context<AppContext>) => {
    console.error('api error', error)
    return c.json({ error: 'Something went wrong. Please try again.' }, 500)
  })
  return app
}
