import { isSameOriginRequest } from '@freebuff/auth'
import type { FreebuffUser } from '@freebuff/auth'
import { Hono, type Context, type Handler } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { appOrigin, currentUser, isLocalPreview, type Env } from './auth'
import { openMongoStore } from './mongo'
import {
  cleanTrainerName,
  parseForm,
  type Store,
  type StoreFactory,
} from './store'

type AppContext = {
  Bindings: Env
  Variables: { user: FreebuffUser }
}
type Authenticate = (request: Request, env: Env) => Promise<FreebuffUser | null>

const TRAINER_ROUTES = [
  '/api/trainer',
  '/api/collection',
  '/api/catches',
  '/api/activity',
]

const UNAVAILABLE = {
  error: 'The catch club database is not reachable right now.',
}

/** Tests inject identities and storage; production uses Freebuff auth + MongoDB. */
export function createApp(
  authenticate: Authenticate = currentUser,
  openStore: StoreFactory = openMongoStore,
) {
  const app = new Hono<AppContext>()

  app.get('/api/health', (c) =>
    c.json({ ok: true, mongo: Boolean(c.env.MONGODB_URI) }),
  )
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

  /** Opens one MongoDB client for the request and always closes it again. */
  async function withStore<T>(
    c: Context<AppContext>,
    run: (store: Store) => Promise<T>,
  ): Promise<T | Response> {
    let store: Store | null = null
    try {
      store = await openStore(c.env)
      return await run(store)
    } catch (error) {
      console.error('mongo error', error)
      return c.json(UNAVAILABLE, 503)
    } finally {
      if (store) await store.close().catch(() => undefined)
    }
  }

  app.get('/api/session', async (c) => {
    const user = await authenticate(c.req.raw, c.env)
    let trainer = null
    let database = false
    if (user) {
      let store: Store | null = null
      try {
        store = await openStore(c.env)
        database = true
        trainer = await store.ensureTrainer(user)
      } catch (error) {
        console.error('session store error', error)
      } finally {
        if (store) await store.close().catch(() => undefined)
      }
    } else {
      database = Boolean(c.env.MONGODB_URI)
    }
    return c.json({
      user,
      trainer,
      mode: isLocalPreview(c.req.raw, c.env)
        ? 'local'
        : c.env.FREEBUFF_CLIENT_ID && c.env.APP_ORIGIN
          ? 'freebuff'
          : 'setup',
      database,
    })
  })

  const guard: Handler<AppContext> = async (c, next) => {
    const user = await authenticate(c.req.raw, c.env)
    if (!user) return c.json({ error: 'Sign in required.' }, 401)
    if (!['GET', 'HEAD'].includes(c.req.method)) {
      const origin = appOrigin(c.req.raw, c.env)
      if (!origin || !isSameOriginRequest(c.req.raw, origin))
        return c.json({ error: 'Cross-origin request refused.' }, 403)
    }
    c.set('user', user)
    await next()
  }
  for (const path of TRAINER_ROUTES) app.use(path, guard)

  app.get('/api/collection', (c) =>
    withStore(c, async (store) => {
      const [trainers, catches, latest] = await Promise.all([
        store.listTrainers(),
        store.listCatches(),
        store.latestSeq(),
      ])
      return c.json({ trainers, catches, latest })
    }),
  )

  app.get('/api/activity', (c) =>
    withStore(c, async (store) => {
      const limit = Math.min(
        Math.max(Number(new URL(c.req.url).searchParams.get('limit')) || 24, 1),
        60,
      )
      return c.json({ activity: await store.listActivity(limit) })
    }),
  )

  app.post('/api/trainer', (c) =>
    withStore(c, async (store) => {
      const body: unknown = await c.req.json().catch(() => null)
      if (!body || typeof body !== 'object' || Array.isArray(body))
        return c.json({ error: 'Enter a trainer name.' }, 400)
      const name = cleanTrainerName((body as { name?: unknown }).name)
      if (!name)
        return c.json(
          { error: 'Trainer names need 2–24 letters, numbers or spaces.' },
          400,
        )
      const trainer = await store.renameTrainer(c.get('user').sub, name)
      return c.json({ trainer, latest: await store.latestSeq() })
    }),
  )

  app.post('/api/catches', (c) =>
    withStore(c, async (store) => {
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

      const result = await store.setCatch({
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
    }),
  )

  /**
   * Server-sent events: the browser holds one connection and is told whenever
   * any trainer changes anything, so collections update live for the group.
   */
  app.get('/api/stream', async (c) => {
    let store: Store
    try {
      store = await openStore(c.env)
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
