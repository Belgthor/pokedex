import { MongoClient, type Db } from 'mongodb'
import type { ActivityItem, CatchRecord, Trainer } from '../shared/types'
import {
  DEFAULT_DB,
  catchKey,
  defaultTrainerName,
  type Identity,
  type SetCatchInput,
  type SetCatchResult,
  type Store,
} from './store'

type TrainerDoc = {
  _id: string
  name: string
  createdAt: number
  seenAt: number
}

type CatchDoc = {
  _id: string
  sub: string
  form: string
  shiny: boolean
  at: number
}

type EventDoc = {
  seq: number
  sub: string
  form: string
  shiny: boolean
  caught: boolean
  at: number
}

type CounterDoc = { _id: string; seq: number }

/**
 * Index creation is idempotent but not free, so each isolate does it once per
 * cluster instead of on every request.
 */
const prepared = new Map<string, Promise<void>>()

async function ensureIndexes(client: MongoClient, db: Db): Promise<void> {
  const key = `${client.options.hosts?.map(String).join(',')}|${db.databaseName}`
  let pending = prepared.get(key)
  if (!pending) {
    pending = (async () => {
      await db.collection<TrainerDoc>('trainers').createIndex({ createdAt: 1 })
      await db.collection<CatchDoc>('catches').createIndex({ sub: 1 })
      await db.collection<EventDoc>('events').createIndex({ seq: -1 })
    })().catch((error) => {
      prepared.delete(key)
      throw error
    })
    prepared.set(key, pending)
  }
  return pending
}

export async function createMongoStore(
  uri: string,
  dbName: string = DEFAULT_DB,
): Promise<Store> {
  const client = new MongoClient(uri, {
    appName: 'catch-club',
    maxPoolSize: 1,
    minPoolSize: 0,
    maxIdleTimeMS: 20_000,
    serverSelectionTimeoutMS: 8_000,
  })
  await client.connect()
  const db = client.db(dbName)
  await ensureIndexes(client, db)

  const trainers = db.collection<TrainerDoc>('trainers')
  const catches = db.collection<CatchDoc>('catches')
  const events = db.collection<EventDoc>('events')
  const counters = db.collection<CounterDoc>('counters')

  const mapTrainer = (doc: TrainerDoc): Trainer => ({
    sub: doc._id,
    name: doc.name,
    joinedAt: doc.createdAt,
  })

  async function latestSeq(): Promise<number> {
    const counter = await counters.findOne({ _id: 'events' })
    return counter?.seq ?? 0
  }

  async function nextSeq(): Promise<number> {
    const counter = await counters.findOneAndUpdate(
      { _id: 'events' },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' },
    )
    return counter?.seq ?? 0
  }

  return {
    async ensureTrainer(identity: Identity): Promise<Trainer> {
      const now = Date.now()
      const existing = await trainers.findOne({ _id: identity.sub })
      if (existing) {
        await trainers.updateOne({ _id: identity.sub }, { $set: { seenAt: now } })
        return mapTrainer(existing)
      }
      const doc: TrainerDoc = {
        _id: identity.sub,
        name: defaultTrainerName(identity),
        createdAt: now,
        seenAt: now,
      }
      try {
        await trainers.insertOne(doc)
      } catch (error) {
        // Two tabs signing in at once: the other one won, reuse its document.
        if ((error as { code?: number }).code !== 11000) throw error
        const stored = await trainers.findOne({ _id: identity.sub })
        if (stored) return mapTrainer(stored)
      }
      return mapTrainer(doc)
    },

    async renameTrainer(sub: string, name: string): Promise<Trainer> {
      const updated = await trainers.findOneAndUpdate(
        { _id: sub },
        { $set: { name, seenAt: Date.now() } },
        { returnDocument: 'after' },
      )
      return updated ? mapTrainer(updated) : { sub, name, joinedAt: Date.now() }
    },

    async listTrainers(): Promise<Trainer[]> {
      const docs = await trainers.find().sort({ createdAt: 1, _id: 1 }).toArray()
      return docs.map(mapTrainer)
    },

    async listCatches(): Promise<CatchRecord[]> {
      const docs = await catches
        .find({}, { projection: { _id: 0, sub: 1, form: 1, shiny: 1, at: 1 } })
        .sort({ at: -1, _id: 1 })
        .toArray()
      return docs.map((doc) => ({
        sub: doc.sub,
        form: doc.form,
        shiny: doc.shiny,
        at: doc.at,
      }))
    },

    async setCatch({
      sub,
      form,
      shiny,
      caught,
    }: SetCatchInput): Promise<SetCatchResult> {
      const now = Date.now()
      let changed = 0

      if (caught) {
        const inserted = await catches.updateOne(
          { _id: catchKey(sub, form, shiny) },
          { $setOnInsert: { sub, form, shiny, at: now } },
          { upsert: true },
        )
        changed += inserted.upsertedCount ?? 0
        // A shiny catch always implies the plain form.
        if (shiny) {
          const plain = await catches.updateOne(
            { _id: catchKey(sub, form, false) },
            { $setOnInsert: { sub, form, shiny: false, at: now } },
            { upsert: true },
          )
          changed += plain.upsertedCount ?? 0
        }
      } else {
        const removed = await catches.deleteOne({ _id: catchKey(sub, form, shiny) })
        changed += removed.deletedCount ?? 0
      }

      let seq = await latestSeq()
      if (changed) {
        seq = await nextSeq()
        await events.insertOne({ seq, sub, form, shiny, caught, at: now })
      }
      return { changed: changed > 0, latest: seq }
    },

    latestSeq,

    async listActivity(limit: number): Promise<ActivityItem[]> {
      const [docs, people] = await Promise.all([
        events.find().sort({ seq: -1 }).limit(limit).toArray(),
        trainers.find({}, { projection: { name: 1 } }).toArray(),
      ])
      const names = new Map(people.map((person) => [person._id, person.name]))
      return docs.map((doc) => ({
        id: doc.seq,
        sub: doc.sub,
        name: names.get(doc.sub) || 'Trainer',
        form: doc.form,
        shiny: doc.shiny,
        caught: doc.caught,
        at: doc.at,
      }))
    },

    async close(): Promise<void> {
      await client.close()
    },
  }
}

export async function openMongoStore(env: {
  MONGODB_URI?: string
  MONGODB_DB?: string
}): Promise<Store> {
  if (!env.MONGODB_URI)
    throw new Error('MONGODB_URI is not configured for this app.')
  return createMongoStore(env.MONGODB_URI, env.MONGODB_DB || DEFAULT_DB)
}
