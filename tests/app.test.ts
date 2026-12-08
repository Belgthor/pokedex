import { expect, test } from 'bun:test'
import { createApp } from '../src/worker/app'
import { currentUser, type Env } from '../src/worker/auth'
import { createMemoryStore } from './memory-store'

function makeApp() {
  const store = createMemoryStore()
  const app = createApp(
    async (request) => {
      const sub = request.headers.get('test-user')
      return sub ? { sub } : null
    },
    async () => store,
  )
  return { app, store }
}

const env = {
  APP_ORIGIN: 'https://app.example.test',
  ASSETS: { fetch: async () => new Response('public page') },
} as unknown as Env

const { app } = makeApp()

const call = (
  path: string,
  user?: string,
  method = 'GET',
  body?: unknown,
  origin: string | null = env.APP_ORIGIN!,
) =>
  app.request(
    `https://app.example.test${path}`,
    {
      method,
      headers: {
        ...(user ? { 'test-user': user } : {}),
        ...(origin ? { Origin: origin } : {}),
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  )

const json = async <T,>(response: Response) => (await response.json()) as T

test('signed-out data routes refuse access while assets and health stay public', async () => {
  for (const [path, method] of [
    ['/api/collection', 'GET'],
    ['/api/activity', 'GET'],
    ['/api/catches', 'POST'],
    ['/api/trainer', 'POST'],
  ]) {
    const response = await call(path!, undefined, method)
    expect(response.status).toBe(401)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  }
  expect(await (await call('/')).text()).toBe('public page')
  expect((await call('/api/health')).status).toBe(200)
})

test('the squad shares one collection and a shiny catch implies the plain form', async () => {
  const alice = await json<{ trainer: { name: string; sub: string }; database: boolean }>(
    await call('/api/session', 'alice'),
  )
  expect(alice.trainer.sub).toBe('alice')
  expect(alice.database).toBe(true)
  await call('/api/session', 'bob')

  const saved = await call('/api/catches', 'alice', 'POST', {
    form: '25:cFALL_2019',
    shiny: true,
    caught: true,
  })
  expect(saved.status).toBe(200)

  const shared = await json<{
    trainers: { sub: string }[]
    catches: { sub: string; form: string; shiny: boolean }[]
    latest: number
  }>(await call('/api/collection', 'bob'))
  expect(shared.trainers.map((trainer) => trainer.sub).sort()).toEqual([
    'alice',
    'bob',
  ])
  const aliceCatches = shared.catches.filter((record) => record.sub === 'alice')
  expect(aliceCatches).toHaveLength(2)
  expect(aliceCatches.some((record) => record.shiny)).toBe(true)
  expect(
    aliceCatches.some(
      (record) => !record.shiny && record.form === '25:cFALL_2019',
    ),
  ).toBe(true)
  expect(shared.catches.filter((record) => record.sub === 'bob')).toHaveLength(0)
  expect(shared.latest).toBeGreaterThan(0)

  const renamed = await json<{ trainer: { name: string } }>(
    await call('/api/trainer', 'alice', 'POST', { name: '  Trainer Alice  ' }),
  )
  expect(renamed.trainer.name).toBe('Trainer Alice')

  const feed = await json<{ activity: { sub: string; caught: boolean; name: string }[] }>(
    await call('/api/activity', 'bob'),
  )
  expect(feed.activity[0]).toMatchObject({
    sub: 'alice',
    caught: true,
    name: 'Trainer Alice',
  })

  // Unmarking removes the shiny row and records the removal in the feed.
  await call('/api/catches', 'alice', 'POST', {
    form: '25:cFALL_2019',
    shiny: true,
    caught: false,
  })
  const after = await json<{ catches: unknown[] }>(
    await call('/api/collection', 'alice'),
  )
  expect(after.catches).toHaveLength(1) // the implied plain form stays
  const removal = await json<{ activity: { caught: boolean }[] }>(
    await call('/api/activity', 'bob'),
  )
  expect(removal.activity[0].caught).toBe(false)
})

test('toggling twice is idempotent so repeat taps do not spam the feed', async () => {
  const { app: fresh } = makeApp()
  const post = (body: unknown) =>
    fresh.request(
      'https://app.example.test/api/catches',
      {
        method: 'POST',
        headers: {
          'test-user': 'sam',
          Origin: env.APP_ORIGIN!,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      },
      env,
    )
  await post({ form: '1', shiny: false, caught: true })
  const second = (await (await post({ form: '1', shiny: false, caught: true })).json()) as {
    changed: boolean
  }
  expect(second.changed).toBe(false)
  const feed = (await (
    await fresh.request(
      'https://app.example.test/api/activity',
      { headers: { 'test-user': 'sam' } },
      env,
    )
  ).json()) as { activity: unknown[] }
  expect(feed.activity).toHaveLength(1)
})

test('rejects foreign origins, malformed catches and invalid trainer names', async () => {
  const foreign = await call(
    '/api/catches',
    'alice',
    'POST',
    { form: '25', shiny: false, caught: true },
    'https://foreign.example',
  )
  expect(foreign.status).toBe(403)
  const missing = await call(
    '/api/catches',
    'alice',
    'POST',
    { form: '25', shiny: false, caught: true },
    null,
  )
  expect(missing.status).toBe(403)
  for (const body of [
    { form: 'nope', shiny: false, caught: true },
    { form: '25:cFALL_2019', shiny: 'yes', caught: true },
    { form: 25, shiny: false, caught: true },
    { form: '25', caught: true },
  ]) {
    expect((await call('/api/catches', 'alice', 'POST', body)).status).toBe(400)
  }
  for (const name of ['', 'a', 'x'.repeat(25), '<script>']) {
    expect((await call('/api/trainer', 'alice', 'POST', { name })).status).toBe(
      400,
    )
  }
})

test('missing MongoDB reports setup instead of leaking data', async () => {
  // The real factory is used here: no MONGODB_URI is configured.
  const unconfigured = createApp(async () => ({ sub: 'alice' }))
  const collection = await unconfigured.request(
    'https://app.example.test/api/collection',
    { headers: { Origin: env.APP_ORIGIN! } },
    env,
  )
  expect(collection.status).toBe(503)
  const session = (await (
    await unconfigured.request(
      'https://app.example.test/api/session',
      {},
      env,
    )
  ).json()) as { database: boolean; trainer: unknown; user: unknown }
  expect(session.database).toBe(false)
  expect(session.trainer).toBeNull()
  expect(session.user).toMatchObject({ sub: 'alice' })
})

test('local preview identity never activates on hosted origins', async () => {
  expect(
    await currentUser(new Request('https://app.example.test/'), {} as Env),
  ).toBeNull()
  expect(
    await currentUser(new Request('http://localhost:5000/'), {
      APP_ORIGIN: 'https://app.example.test',
    } as Env),
  ).toBeNull()
  expect(
    await currentUser(new Request('http://localhost:5000/'), {} as Env),
  ).toMatchObject({ sub: 'local-preview' })
})
