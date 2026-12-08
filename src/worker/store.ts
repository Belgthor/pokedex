import type { ActivityItem, CatchRecord, Trainer } from '../shared/types'

export type Identity = { sub: string; name?: string; email?: string }

export type Account = {
  sub: string
  email: string
  name: string
  /** PBKDF2 hash produced by `hashPassword`; never the password itself. */
  passwordHash: string
  createdAt: number
}

export type SessionRecord = {
  sub: string
  name: string
  email: string
  expiresAt: number
}

export type SetCatchInput = {
  sub: string
  form: string
  shiny: boolean
  caught: boolean
}

export type SetCatchResult = {
  changed: boolean
  latest: number
}

/** The storage contract: MongoDB implements it in production, memory in tests. */
export interface Store {
  /** Returns null when the email is already registered. */
  createAccount(account: Account): Promise<Account | null>
  findAccountByEmail(email: string): Promise<Account | null>
  createSession(id: string, session: SessionRecord): Promise<void>
  getSession(id: string): Promise<SessionRecord | null>
  deleteSession(id: string): Promise<void>
  ensureTrainer(identity: Identity): Promise<Trainer>
  renameTrainer(sub: string, name: string): Promise<Trainer>
  listTrainers(): Promise<Trainer[]>
  listCatches(): Promise<CatchRecord[]>
  setCatch(input: SetCatchInput): Promise<SetCatchResult>
  latestSeq(): Promise<number>
  listActivity(limit: number): Promise<ActivityItem[]>
  close(): Promise<void>
}

export type StoreEnv = { MONGODB_URI?: string; MONGODB_DB?: string }
export type StoreFactory = (env: StoreEnv) => Promise<Store>

export const DEFAULT_DB = 'catchclub'

export function cleanTrainerName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const name = value.replace(/\s+/g, ' ').trim()
  if (name.length < 2 || name.length > 24) return null
  if (!/^[\p{L}\p{N} ._-]+$/u.test(name)) return null
  return name
}

export function defaultTrainerName(identity: Identity): string {
  const raw = (identity.name || identity.email?.split('@')[0] || 'Trainer')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24)
  return cleanTrainerName(raw) || 'Trainer'
}

export function parseForm(
  value: unknown,
): { form: string; dex: number; code: string } | null {
  if (typeof value !== 'string') return null
  const match = /^(\d{1,4})(?::([A-Za-z0-9_.]{1,48}))?$/.exec(value)
  if (!match) return null
  const dex = Number(match[1])
  if (dex < 1 || dex > 9999) return null
  const code = match[2] ?? ''
  return { form: code ? `${dex}:${code}` : String(dex), dex, code }
}

/** Stable document id for one trainer's tick on one form. */
export function catchKey(sub: string, form: string, shiny: boolean): string {
  return `${sub}|${form}|${shiny ? 's' : 'n'}`
}
