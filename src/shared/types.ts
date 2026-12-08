export type Trainer = {
  sub: string
  name: string
  joinedAt: number
}

export type CatchRecord = {
  sub: string
  /** `dex` for the standard sprite, `dex:code` for a costume or alternate form. */
  form: string
  shiny: boolean
  at: number
}

export type CollectionResponse = {
  trainers: Trainer[]
  catches: CatchRecord[]
  /** Highest activity id, used by the live stream to resume exactly. */
  latest: number
}

export type ActivityItem = {
  id: number
  sub: string
  name: string
  form: string
  shiny: boolean
  caught: boolean
  at: number
}

export type Session = {
  user: { sub: string; name?: string; email?: string } | null
  mode: 'local' | 'freebuff' | 'setup'
  database: boolean
  trainer: Trainer | null
}

export type CatalogForm = {
  code: string
  label: string
  kind: 'standard' | 'costume' | 'form'
  shiny: boolean
}

export type CatalogSpecies = {
  dex: number
  name: string
  gen: number
  forms: CatalogForm[]
}
