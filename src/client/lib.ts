import catalogData from '../shared/catalog.json'
import type { CatalogSpecies, CatchRecord, Trainer } from '../shared/types'

export const CATALOG = catalogData as CatalogSpecies[]
export const SPECIES_BY_DEX = new Map(CATALOG.map((entry) => [entry.dex, entry]))
export const TOTAL_SPECIES = CATALOG.length
export const TOTAL_FORMS = CATALOG.reduce((total, entry) => total + entry.forms.length, 0)
export const TOTAL_COSTUMES = CATALOG.reduce(
  (total, entry) => total + entry.forms.filter((form) => form.kind === 'costume').length,
  0,
)

export const GEN_NAMES = [
  'Kanto',
  'Johto',
  'Hoenn',
  'Sinnoh',
  'Unova',
  'Kalos',
  'Alola',
  'Galar',
  'Paldea',
] as const

export type Owned = { regular: boolean; shiny: boolean }
export type OwnedMap = Map<string, Owned>
export type Squad = 'squad'

export function formId(dex: number, code: string): string {
  return code ? `${dex}:${code}` : String(dex)
}

export function splitForm(id: string): { dex: number; code: string } {
  const index = id.indexOf(':')
  const dex = Number(index === -1 ? id : id.slice(0, index))
  return { dex, code: index === -1 ? '' : id.slice(index + 1) }
}

export function spriteUrl(id: string, shiny: boolean): string {
  const { dex, code } = splitForm(id)
  const stem = code ? `pm${dex}.${code}` : `pm${dex}`
  return `/sprites/${stem}${shiny ? '.s' : ''}.icon.webp`
}

/** "Halloween 2021" for a costume, "Standard" for the plain sprite. */
export function formLabel(id: string): string {
  const { dex, code } = splitForm(id)
  const species = SPECIES_BY_DEX.get(dex)
  const form = species?.forms.find((entry) => entry.code === code)
  return form?.label || code || 'Standard'
}

export function speciesName(id: string): string {
  return SPECIES_BY_DEX.get(splitForm(id).dex)?.name || `Pokémon #${splitForm(id).dex}`
}

export function catchTitle(id: string, shiny: boolean): string {
  const label = formLabel(id)
  const base = `${shiny ? 'Shiny ' : ''}${speciesName(id)}`
  return label === 'Standard' ? base : `${base} · ${label}`
}

export function buildOwned(catches: CatchRecord[], sub: string | Squad): OwnedMap {
  const owned: OwnedMap = new Map()
  for (const record of catches) {
    if (sub !== 'squad' && record.sub !== sub) continue
    const entry = owned.get(record.form) || { regular: false, shiny: false }
    if (record.shiny) entry.shiny = true
    else entry.regular = true
    owned.set(record.form, entry)
  }
  return owned
}

/** Mirrors the worker: a shiny catch always implies the plain form. */
export function applyToggle(
  catches: CatchRecord[],
  sub: string,
  form: string,
  shiny: boolean,
  caught: boolean,
): CatchRecord[] {
  const next = catches.filter(
    (record) => !(record.sub === sub && record.form === form && record.shiny === shiny),
  )
  if (!caught) return next
  const now = Date.now()
  next.push({ sub, form, shiny, at: now })
  if (shiny && !next.some((record) => record.sub === sub && record.form === form && !record.shiny))
    next.push({ sub, form, shiny: false, at: now })
  return next
}

export type Stats = {
  species: number
  shiny: number
  costumes: number
  forms: number
}

export function statsFor(owned: OwnedMap): Stats {
  let species = 0
  let shiny = 0
  let costumes = 0
  let forms = 0
  for (const entry of CATALOG) {
    let seen = false
    for (const form of entry.forms) {
      const state = owned.get(formId(entry.dex, form.code))
      if (!state) continue
      forms += 1
      if (state.regular) seen = true
      if (state.shiny) {
        shiny += 1
        seen = true
      }
      if (form.kind === 'costume' && (state.regular || state.shiny)) costumes += 1
    }
    if (seen) species += 1
  }
  return { species, shiny, costumes, forms }
}

export type SpeciesCounts = {
  species: boolean
  shiny: number
  costumes: number
  costumeTotal: number
  caught: number
}

export function countsFor(dex: number, forms: CatalogSpecies['forms'], owned: OwnedMap): SpeciesCounts {
  let caught = 0
  let shiny = 0
  let costumes = 0
  let costumeTotal = 0
  for (const form of forms) {
    const state = owned.get(formId(dex, form.code))
    if (state?.regular || state?.shiny) caught += 1
    if (state?.shiny) shiny += 1
    if (form.kind === 'costume') {
      costumeTotal += 1
      if (state?.regular || state?.shiny) costumes += 1
    }
  }
  return { species: caught > 0, shiny, costumes, costumeTotal, caught }
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).slice(0, 2)
  return parts.map((part) => part[0]?.toUpperCase() ?? '').join('') || 'T'
}

const AVATARS = [
  ['#5ee7ff', '#3b82f6'],
  ['#ffd166', '#f97316'],
  ['#a78bfa', '#6366f1'],
  ['#6ee7b7', '#0ea5e9'],
  ['#fb7185', '#a855f7'],
  ['#f0abfc', '#6366f1'],
]

export function avatarGradient(seed: string): string {
  let hash = 0
  for (let index = 0; index < seed.length; index += 1)
    hash = (hash * 31 + seed.charCodeAt(index)) % 997
  const [from, to] = AVATARS[hash % AVATARS.length]
  return `linear-gradient(135deg, ${from}, ${to})`
}

const RELATIVE = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
export function timeAgo(at: number, now = Date.now()): string {
  const seconds = Math.round((at - now) / 1000)
  if (Math.abs(seconds) < 45) return 'just now'
  const minutes = Math.round(seconds / 60)
  if (Math.abs(minutes) < 60) return RELATIVE.format(minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (Math.abs(hours) < 24) return RELATIVE.format(hours, 'hour')
  const days = Math.round(hours / 24)
  if (Math.abs(days) < 30) return RELATIVE.format(days, 'day')
  return RELATIVE.format(Math.round(days / 30), 'month')
}

export function trainerLabel(trainers: Trainer[], sub: string): string {
  return trainers.find((trainer) => trainer.sub === sub)?.name || 'Trainer'
}

export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const body = (await response.json().catch(() => {
    throw new Error('Could not reach the catch club. Please try again.')
  })) as T & { error?: string }
  if (!response.ok) throw new Error(body.error || 'The request failed. Please try again.')
  return body
}

export const dexLabel = (dex: number) => `#${String(dex).padStart(4, '0')}`
