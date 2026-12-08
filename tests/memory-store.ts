import type { ActivityItem, CatchRecord, Trainer } from '../src/shared/types'
import {
  catchKey,
  defaultTrainerName,
  type Account,
  type Identity,
  type SessionRecord,
  type SetCatchInput,
  type Store,
} from '../src/worker/store'

/** In-memory Store used by the API tests. Mirrors the MongoDB semantics. */
export function createMemoryStore(): Store {
  const trainers = new Map<string, Trainer>()
  const catches = new Map<string, CatchRecord>()
  const accounts = new Map<string, Account>()
  const sessions = new Map<string, SessionRecord>()
  // Events store only the sub; trainer names are resolved at read time, as in MongoDB.
  const activity: Omit<ActivityItem, 'name'>[] = []
  let seq = 0

  return {
    async createAccount(account: Account) {
      for (const existing of accounts.values())
        if (existing.email === account.email) return null
      accounts.set(account.email, account)
      return account
    },

    async findAccountByEmail(email: string) {
      return accounts.get(email) ?? null
    },

    async createSession(id: string, session: SessionRecord) {
      sessions.set(id, session)
    },

    async getSession(id: string) {
      const session = sessions.get(id)
      if (!session) return null
      if (session.expiresAt <= Date.now()) {
        sessions.delete(id)
        return null
      }
      return session
    },

    async deleteSession(id: string) {
      sessions.delete(id)
    },

    async ensureTrainer(identity: Identity) {
      const existing = trainers.get(identity.sub)
      if (existing) return existing
      const trainer: Trainer = {
        sub: identity.sub,
        name: defaultTrainerName(identity),
        joinedAt: Date.now(),
      }
      trainers.set(identity.sub, trainer)
      return trainer
    },

    async renameTrainer(sub: string, name: string) {
      const existing = trainers.get(sub) ?? {
        sub,
        name,
        joinedAt: Date.now(),
      }
      const updated = { ...existing, name }
      trainers.set(sub, updated)
      return updated
    },

    async listTrainers() {
      return [...trainers.values()].sort((a, b) => a.joinedAt - b.joinedAt)
    },

    async listCatches() {
      return [...catches.values()]
    },

    async setCatch({ sub, form, shiny, caught }: SetCatchInput) {
      let changed = 0
      const key = catchKey(sub, form, shiny)
      const now = Date.now()
      if (caught) {
        if (!catches.has(key)) {
          catches.set(key, { sub, form, shiny, at: now })
          changed += 1
        }
        if (shiny) {
          const plain = catchKey(sub, form, false)
          if (!catches.has(plain)) {
            catches.set(plain, { sub, form, shiny: false, at: now })
            changed += 1
          }
        }
      } else if (catches.delete(key)) {
        changed += 1
      }
      if (changed) {
        seq += 1
        activity.unshift({ id: seq, sub, form, shiny, caught, at: now })
      }
      return { changed: changed > 0, latest: seq }
    },

    async latestSeq() {
      return seq
    },

    async listActivity(limit: number) {
      return activity
        .slice(0, limit)
        .map((item) => ({
          ...item,
          name: trainers.get(item.sub)?.name || 'Trainer',
        }))
    },

    async close() {
      // nothing to release
    },
  }
}
