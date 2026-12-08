import { expect, test } from 'bun:test'
import { createApp } from '../src/worker/app'
import type { Env } from '../src/worker/auth'
import { createMemoryStore } from './memory-store'

const env = {
  APP_ORIGIN: 'https://app.example.test',
  ASSETS: { fetch: async () => new Response('public page') },
} as unknown as Env

function makeApp() {
  const store = createMemoryStore()
  const app = createApp(async () => store)
  return { app, store }
}

type CallOptions = {
  cookie?: string | null
  method?: string
  body?: unknown
  origin?: string | null
  ip?: string
}

const cookieOf = (response: Response): string => {
  const header = response.headers.get('set-cookie') || ''
  return header.split(';')[0]!
}

const call = (app: ReturnType<typeof makeApp>['app'], path: string, options: CallOptions = {}) =>
  app.request(
    `https://app.example.test${path}`,
    {
      method: options.method ?? 'GET',
      headers: {
        ...(options.cookie ? { Cookie: options.cookie } : {}),
        ...(options.ip ? { 'X-Forwarded-For': options.ip } : {}),
        ...((options.origin ?? env.APP_ORIGIN) ? { Origin: options.origin ?? env.APP_ORIGIN! } : {}),
        'Content-Type': 'application/json',
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    },
    env,
  )

const json = async <T,>(response: Response) => (await response.json()) as T

async function register(
  app: ReturnType<typeof makeApp>['app'],
  email: string,
  password = 'correct horse battery',
  name?: string,
) {
  const response = await call(app, '/api/auth/register', {
    method: 'POST',
    body: { email, password, ...(name ? { name } : {}) },
  })
  expect(response.status).toBe(200)
  return cookieOf(response)
}

test('registering creates a trainer and stores only a password hash', async () => {
  const { app, store } = makeApp()
  const response = await call(app, '/api/auth/register', {
    method: 'POST',
    body: { email: 'Alice@Example.com ', password: 'correct horse battery', name: 'Alice' },
  })
  expect(response.status).toBe(200)
  const cookie = cookieOf(response)
  expect(response.headers.get('set-cookie')).toContain('HttpOnly')
  expect(response.headers.get('set-cookie')).toContain('SameSite=Lax')

  const body = await json<{ user: { sub: string; email: string }; trainer: { name: string } }>(
    response,
  )
  expect(body.user.email).toBe('alice@example.com')
  expect(body.trainer.name).toBe('Alice')

  const account = await store.findAccountByEmail('alice@example.com')
  expect(account?.passwordHash).toStartWith('pbkdf2$sha256$')
  expect(account?.passwordHash).not.toContain('correct horse battery')

  const session = await json<{ user: { email: string } | null; trainer: { name: string } | null }>(
    await call(app, '/api/session', { cookie }),
  )
  expect(session.user?.email).toBe('alice@example.com')
  expect(session.trainer?.name).toBe('Alice')

  const duplicate = await call(app, '/api/auth/register', {
    method: 'POST',
    body: { email: 'alice@example.com', password: 'another password' },
  })
  expect(duplicate.status).toBe(409)

  for (const body of [
    { email: 'not-an-email', password: 'long enough password' },
    { email: 'bob@example.com', password: 'short' },
  ]) {
    expect((await call(app, '/api/auth/register', { method: 'POST', body })).status).toBe(400)
  }
})

test('signing in needs the right password and signing out ends the session', async () => {
  const { app } = makeApp()
  const cookie = await register(app, 'bob@example.com', 'bobs super secret', 'Bob')

  const wrong = await call(app, '/api/auth/login', {
    method: 'POST',
    body: { email: 'bob@example.com', password: 'not the password' },
  })
  expect(wrong.status).toBe(401)

  const unknown = await call(app, '/api/auth/login', {
    method: 'POST',
    body: { email: 'nobody@example.com', password: 'whatever password' },
  })
  expect(unknown.status).toBe(401)

  const login = await call(app, '/api/auth/login', {
    method: 'POST',
    body: { email: 'BOB@example.com ', password: 'bobs super secret' },
  })
  expect(login.status).toBe(200)
  const fresh = cookieOf(login)
  expect(fresh).not.toBe(cookie)

  const logout = await call(app, '/api/auth/logout', { method: 'POST', cookie: fresh })
  expect(logout.status).toBe(200)
  expect(logout.headers.get('set-cookie')).toContain('Max-Age=0')

  expect((await call(app, '/api/collection', { cookie: fresh })).status).toBe(401)
  const session = await json<{ user: unknown }>(await call(app, '/api/session', { cookie: fresh }))
  expect(session.user).toBeNull()
})

test('data routes need a session and refuse foreign origins', async () => {
  const { app } = makeApp()
  const alice = await register(app, 'alice2@example.com', 'alice password 1', 'Alice')

  for (const [path, method] of [
    ['/api/collection', 'GET'],
    ['/api/activity', 'GET'],
    ['/api/catches', 'POST'],
    ['/api/trainer', 'POST'],
    ['/api/stream', 'GET'],
  ]) {
    const response = await call(app, path!, { method })
    expect(response.status).toBe(401)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  }
  expect(await (await call(app, '/')).text()).toBe('public page')
  expect((await call(app, '/api/health')).status).toBe(200)

  const foreign = await call(app, '/api/auth/login', {
    method: 'POST',
    body: { email: 'alice2@example.com', password: 'alice password 1' },
    origin: 'https://foreign.example',
  })
  expect(foreign.status).toBe(403)
  const crossOriginCatch = await call(app, '/api/catches', {
    method: 'POST',
    cookie: alice,
    body: { form: '25', shiny: false, caught: true },
    origin: 'https://foreign.example',
  })
  expect(crossOriginCatch.status).toBe(403)
})

test('trainers share one collection and a shiny catch implies the plain form', async () => {
  const { app } = makeApp()
  const alice = await register(app, 'alice3@example.com', 'alice password 1', 'Alice')
  const bob = await register(app, 'bob3@example.com', 'bob password 123', 'Bob')

  const saved = await call(app, '/api/catches', {
    cookie: alice,
    method: 'POST',
    body: { form: '25:cFALL_2019', shiny: true, caught: true },
  })
  expect(saved.status).toBe(200)

  const shared = await json<{
    trainers: { sub: string; name: string }[]
    catches: { sub: string; form: string; shiny: boolean }[]
    latest: number
  }>(await call(app, '/api/collection', { cookie: bob }))
  expect(shared.trainers.map((trainer) => trainer.name).sort()).toEqual(['Alice', 'Bob'])
  const aliceCatches = shared.catches.filter((record) => record.sub === shared.trainers[0]!.sub)
  expect(shared.catches.length).toBe(2)
  expect(shared.catches.some((record) => record.shiny)).toBe(true)
  expect(shared.catches.some((record) => !record.shiny && record.form === '25:cFALL_2019')).toBe(true)
  expect(shared.catches.filter((record) => record.shiny)).toHaveLength(1)
  expect(aliceCatches.length).toBeGreaterThan(0)
  expect(shared.latest).toBeGreaterThan(0)

  const renamed = await json<{ trainer: { name: string } }>(
    await call(app, '/api/trainer', {
      cookie: alice,
      method: 'POST',
      body: { name: '  Trainer Alice  ' },
    }),
  )
  expect(renamed.trainer.name).toBe('Trainer Alice')

  const feed = await json<{ activity: { name: string; caught: boolean }[] }>(
    await call(app, '/api/activity', { cookie: bob }),
  )
  expect(feed.activity[0]).toMatchObject({ caught: true, name: 'Trainer Alice' })

  // Unmarking removes the shiny row and records the removal in the feed.
  await call(app, '/api/catches', {
    cookie: alice,
    method: 'POST',
    body: { form: '25:cFALL_2019', shiny: true, caught: false },
  })
  const after = await json<{ catches: { sub: string }[] }>(
    await call(app, '/api/collection', { cookie: alice }),
  )
  expect(after.catches).toHaveLength(1) // the implied plain form stays
  const removal = await json<{ activity: { caught: boolean }[] }>(
    await call(app, '/api/activity', { cookie: bob }),
  )
  expect(removal.activity[0]!.caught).toBe(false)
})

test('toggling twice is idempotent and bad input is rejected', async () => {
  const { app } = makeApp()
  const cookie = await register(app, 'sam@example.com', 'sams password 42', 'Sam')

  const post = (body: unknown) =>
    call(app, '/api/catches', { cookie, method: 'POST', body })
  await post({ form: '1', shiny: false, caught: true })
  const second = await json<{ changed: boolean }>(await post({ form: '1', shiny: false, caught: true }))
  expect(second.changed).toBe(false)
  const feed = await json<{ activity: unknown[] }>(await call(app, '/api/activity', { cookie }))
  expect(feed.activity).toHaveLength(1)

  for (const body of [
    { form: 'nope', shiny: false, caught: true },
    { form: '25:cFALL_2019', shiny: 'yes', caught: true },
    { form: 25, shiny: false, caught: true },
    { form: '25', caught: true },
  ]) {
    expect((await post(body)).status).toBe(400)
  }
  for (const name of ['', 'a', 'x'.repeat(25), '<script>']) {
    expect((await call(app, '/api/trainer', { cookie, method: 'POST', body: { name } })).status).toBe(
      400,
    )
  }
})

test('missing MongoDB reports an unavailable database instead of leaking data', async () => {
  const app = createApp()
  const health = await json<{ ok: boolean; mongo: boolean; connected: boolean }>(
    await call(app, '/api/health'),
  )
  expect(health).toEqual({ ok: true, mongo: false, connected: false })
  expect((await call(app, '/api/session')).status).toBe(503)
  expect((await call(app, '/api/auth/register', { method: 'POST', body: { email: 'x@y.z', password: 'long enough' } })).status).toBe(503)
})

test('signups from one address only count when they fail', async () => {
  const { app } = makeApp()
  const signUp = (email: string) =>
    call(app, '/api/auth/register', {
      method: 'POST',
      ip: '203.0.113.9',
      body: { email, password: 'squad password 1' },
    })

  // A whole household registering is ten successes, not ten failures.
  for (let index = 0; index < 10; index += 1)
    expect((await signUp(`squad${index}@example.com`)).status).toBe(200)

  // Taken addresses are the failures that still count.
  for (let index = 0; index < 8; index += 1)
    expect((await signUp('squad0@example.com')).status).toBe(409)
  expect((await signUp('squad0@example.com')).status).toBe(429)
})

test('health says whether a configured database actually answers', async () => {
  const answers = createApp(async () => createMemoryStore())
  const envWithUri = { ...env, MONGODB_URI: 'mongodb://127.0.0.1:27017' } as Env
  const ok = await answers.request('https://app.example.test/api/health', {}, envWithUri)
  expect(ok.status).toBe(200)
  expect(await json(ok)).toEqual({ ok: true, mongo: true, connected: true })

  const broken = createApp(async () => {
    throw new Error('connection refused')
  })
  const down = await broken.request('https://app.example.test/api/health', {}, envWithUri)
  expect(down.status).toBe(200)
  expect(await json(down)).toEqual({ ok: true, mongo: true, connected: false })
})

test('writes pass behind a proxy that rewrites the host header', async () => {
  const { app } = makeApp()
  const credentials = { email: 'proxy@example.com', password: 'proxy password 1' }
  const post = (path: string, origin: string, site?: string, extraEnv = env) =>
    app.request(
      `http://127.0.0.1:3001${path}`,
      {
        method: 'POST',
        headers: {
          Origin: origin,
          ...(site ? { 'Sec-Fetch-Site': site } : {}),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(credentials),
      },
      extraEnv,
    )

  // nginx-style proxy_pass: Host is the upstream address, the browser says same-origin.
  const rewritten = await post('/api/auth/register', 'https://pokedex.netfamily.ca', 'same-origin')
  expect(rewritten.status).toBe(200)

  // Even without the browser hint, the configured public origin is accepted.
  const configured = await post('/api/auth/login', 'https://pokedex.netfamily.ca', undefined, {
    ...env,
    APP_ORIGIN: 'https://pokedex.netfamily.ca',
  })
  expect(configured.status).toBe(200)

  const foreign = await post('/api/auth/login', 'https://evil.example', 'cross-site', {
    ...env,
    APP_ORIGIN: 'https://pokedex.netfamily.ca',
  })
  expect(foreign.status).toBe(403)
})

test('the session cookie is Secure only when the browser used https', async () => {
  const { app } = makeApp()
  const body = { email: 'cookie@example.com', password: 'cookie tester 1' }
  const post = (url: string, headers: Record<string, string>) =>
    app.request(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
      },
      env,
    )

  // A plain-http LAN address while APP_ORIGIN is the public https site must still
  // get a cookie the browser can store (Secure cookies are dropped over http).
  // Its own caller address keeps it out of the earlier tests' signup throttle.
  const lan = await post('http://192.168.8.111:3001/api/auth/register', {
    Origin: 'http://192.168.8.111:3001',
    'X-Forwarded-For': '198.51.100.7',
  })
  expect(lan.status).toBe(200)
  expect(lan.headers.get('set-cookie')).not.toContain('Secure')

  // Behind a TLS-terminating proxy the browser used https, so mark it Secure.
  const proxied = await post('http://127.0.0.1:3001/api/auth/login', {
    Origin: 'https://app.example.test',
    'X-Forwarded-Proto': 'https',
    'X-Forwarded-Host': 'app.example.test',
    'X-Forwarded-For': '198.51.100.7',
  })
  expect(proxied.status).toBe(200)
  expect(proxied.headers.get('set-cookie')).toContain('Secure')
})
