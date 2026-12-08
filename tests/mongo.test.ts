import { expect, test } from 'bun:test'
import { MongoClient } from 'mongodb'
import { createMongoStore } from '../src/worker/mongo'

/**
 * Runs against a real MongoDB when MONGODB_TEST_URI is set, e.g.
 *   MONGODB_TEST_URI=mongodb://127.0.0.1:27017 bun test
 * Skipped otherwise so `bun test` works offline.
 */
const uri = process.env.MONGODB_TEST_URI
const integration = uri ? test : test.skip

integration(
  'mongo store keeps trainers, catches and the live sequence',
  async () => {
    const dbName = `catchclub_test_${Date.now()}`
    const store = await createMongoStore(uri!, dbName)

    const account = await store.createAccount({
      sub: 'acct-1',
      email: 'alice@example.com',
      name: 'Alice',
      passwordHash: 'pbkdf2$sha256$210000$c2FsdA==$aGFzaA==',
      createdAt: Date.now(),
    })
    expect(account?.email).toBe('alice@example.com')
    expect(
      await store.createAccount({
        sub: 'acct-2',
        email: 'alice@example.com',
        name: 'Impostor',
        passwordHash: 'x',
        createdAt: Date.now(),
      }),
    ).toBeNull()
    expect((await store.findAccountByEmail('ALICE@example.com'.toLowerCase()))?.sub).toBe('acct-1')
    expect(await store.findAccountByEmail('nobody@example.com')).toBeNull()

    const session = {
      sub: 'acct-1',
      name: 'Alice',
      email: 'alice@example.com',
      expiresAt: Date.now() + 60_000,
    }
    await store.createSession('session-1', session)
    expect(await store.getSession('session-1')).toMatchObject({ sub: 'acct-1' })
    await store.createSession('session-expired', { ...session, expiresAt: Date.now() - 1 })
    expect(await store.getSession('session-expired')).toBeNull()
    await store.deleteSession('session-1')
    expect(await store.getSession('session-1')).toBeNull()

    const alice = await store.ensureTrainer({ sub: 'alice', name: 'Alice' })
    expect(alice).toMatchObject({ sub: 'alice', name: 'Alice' })
    await store.ensureTrainer({ sub: 'bob', name: 'Bob' })

    const first = await store.setCatch({
      sub: 'alice',
      form: '25:cFALL_2019',
      shiny: true,
      caught: true,
    })
    expect(first.changed).toBe(true)
    expect(first.latest).toBe(1)

    const catches = await store.listCatches()
    expect(catches).toHaveLength(2)
    expect(
      catches.some((record) => record.shiny && record.form === '25:cFALL_2019'),
    ).toBe(true)
    expect(
      catches.some(
        (record) => !record.shiny && record.form === '25:cFALL_2019',
      ),
    ).toBe(true)

    const repeat = await store.setCatch({
      sub: 'alice',
      form: '25:cFALL_2019',
      shiny: true,
      caught: true,
    })
    expect(repeat.changed).toBe(false)
    expect(repeat.latest).toBe(1)

    await store.renameTrainer('alice', 'Trainer Alice')
    await store.setCatch({
      sub: 'bob',
      form: '133',
      shiny: false,
      caught: true,
    })
    expect(await store.latestSeq()).toBe(2)

    const activity = await store.listActivity(10)
    expect(activity[0]).toMatchObject({
      name: 'Bob',
      form: '133',
      caught: true,
      id: 2,
    })

    await store.setCatch({
      sub: 'alice',
      form: '25:cFALL_2019',
      shiny: true,
      caught: false,
    })
    expect((await store.listCatches()).filter((r) => r.shiny)).toHaveLength(0)
    expect((await store.listActivity(1))[0]).toMatchObject({
      caught: false,
      name: 'Trainer Alice',
    })

    const trainers = await store.listTrainers()
    expect(trainers.map((trainer) => trainer.name)).toEqual([
      'Trainer Alice',
      'Bob',
    ])

    await store.close()
    const client = new MongoClient(uri!)
    await client.connect()
    await client.db(dbName).dropDatabase()
    await client.close()
  },
  30_000,
)
