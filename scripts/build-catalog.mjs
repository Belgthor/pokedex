/**
 * Builds src/shared/catalog.json from the PokeMiners sprite list.
 *
 * Sprite files live in public/sprites and are named like:
 *   pm25.icon.png            regular
 *   pm25.s.icon.png          shiny
 *   pm25.cFALL_2019.icon.png costume (with a shiny twin)
 *   pm25.cFALL_2019.g2.icon.png female variant (ignored)
 *
 * Run with: node scripts/build-catalog.mjs
 * Species names come from PokéAPI and are cached in scripts/pokedex-names.json.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

const NAME_OVERRIDES = {
  'nidoran-f': 'Nidoran♀',
  'nidoran-m': 'Nidoran♂',
  farfetchd: "Farfetch'd",
  sirfetchd: "Sirfetch'd",
  'mr-mime': 'Mr. Mime',
  'mr-rime': 'Mr. Rime',
  'mime-jr': 'Mime Jr.',
  'type-null': 'Type: Null',
  flabebe: 'Flabébé',
  'ho-oh': 'Ho-Oh',
  'porygon-z': 'Porygon-Z',
  'jangmo-o': 'Jangmo-o',
  'hakamo-o': 'Hakamo-o',
  'kommo-o': 'Kommo-o',
  'tapu-koko': 'Tapu Koko',
  'tapu-lele': 'Tapu Lele',
  'tapu-bulu': 'Tapu Bulu',
  'tapu-fini': 'Tapu Fini',
}

const MONTHS = {
  JAN: 'January',
  FEB: 'February',
  MAR: 'March',
  APR: 'April',
  MAY: 'May',
  JUN: 'June',
  JUL: 'July',
  AUG: 'August',
  SEP: 'September',
  OCT: 'October',
  NOV: 'November',
  DEC: 'December',
}

const WORDS = {
  GOFEST: 'GO Fest',
  GOTOUR: 'GO Tour',
  WCS: 'World Championships',
  TCG: 'TCG',
  BB: 'Battle Box',
  PXP: 'Prize Pika',
  ALOLA: 'Alolan',
  GALARIAN: 'Galarian',
  HISUIAN: 'Hisuian',
  PALDEA: 'Paldean',
  MEGA: 'Mega',
  MEGA_X: 'Mega X',
  MEGA_Y: 'Mega Y',
  GIGANTAMAX: 'Gigantamax',
  PRIMAL: 'Primal',
  THERIAN: 'Therian',
  INCARNATE: 'Incarnate',
  ORIGIN: 'Origin',
  ETERNAMAX: 'Eternamax',
  NOEVOLVE: '',
  FEMALE: 'Female',
  MALE: 'Male',
}

function formLabel(code) {
  // Unown assets are per letter: fUNOWN_A → "Letter A".
  const unown = /^fUNOWN_(.+)$/.exec(code)
  if (unown) return `Letter ${unown[1].replace('EXCLAMATION_POINT', '!').replace('QUESTION_MARK', '?')}`

  const parts = code.replace(/^[cf]/, '').split('_')
  const out = []
  for (const part of parts) {
    if (WORDS[part] !== undefined) {
      if (WORDS[part]) out.push(WORDS[part])
    } else if (MONTHS[part]) {
      out.push(MONTHS[part])
    } else if (/^\d+$/.test(part)) {
      out.push(part)
    } else {
      out.push(part.charAt(0) + part.slice(1).toLowerCase())
    }
  }
  return out.join(' ') || 'Special'
}

function formKind(code) {
  if (/^(19|20)\d\d$/.test(code) || /(19|20)\d\d/.test(code)) return 'costume'
  return code.startsWith('c') ? 'costume' : 'form'
}

function generation(dex) {
  if (dex <= 151) return 1
  if (dex <= 251) return 2
  if (dex <= 386) return 3
  if (dex <= 493) return 4
  if (dex <= 649) return 5
  if (dex <= 721) return 6
  if (dex <= 809) return 7
  if (dex <= 905) return 8
  return 9
}

function titleCase(name) {
  if (NAME_OVERRIDES[name]) return NAME_OVERRIDES[name]
  return name
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

async function speciesNames() {
  const cache = 'scripts/pokedex-names.json'
  if (existsSync(cache)) return JSON.parse(readFileSync(cache, 'utf8'))
  const response = await fetch('https://pokeapi.co/api/v2/pokemon-species?limit=1100')
  if (!response.ok) throw new Error(`PokéAPI responded ${response.status}`)
  const body = await response.json()
  const names = body.results.map((entry, index) => [index + 1, entry.name])
  writeFileSync(cache, JSON.stringify(Object.fromEntries(names), null, 0))
  return Object.fromEntries(names)
}

const files = readFileSync('scripts/asset-names.txt', 'utf8')
  .split('\n')
  .map((line) => line.trim())
  .filter(Boolean)

const names = await speciesNames()
const species = new Map()

for (const file of files) {
  const match = /^pm(\d+)\.(?:(.+)\.)?icon\.png$/.exec(file)
  if (!match) throw new Error(`Unexpected sprite name: ${file}`)
  const dex = Number(match[1])
  const raw = match[2] || ''
  const shiny = raw.endsWith('.s') || raw === 's'
  let code = raw === 's' ? '' : raw.endsWith('.s') ? raw.slice(0, -2) : raw
  // `.g2` is the female sprite variant, not a separate catchable form.
  if (code.endsWith('.g2')) code = code.slice(0, -3)
  if (code === 'g2') code = '' // base female: same card as the base sprite

  let entry = species.get(dex)
  if (!entry) {
    entry = {
      dex,
      name: titleCase(names[dex] || `Pokémon #${dex}`),
      gen: generation(dex),
      forms: new Map(),
    }
    species.set(dex, entry)
  }
  let form = entry.forms.get(code)
  if (!form) {
    form = {
      code,
      label: code ? formLabel(code) : 'Standard',
      kind: code ? formKind(code) : 'standard',
      shiny: false,
    }
    entry.forms.set(code, form)
  }
  if (shiny) form.shiny = true
}

// Only keep species whose standard sprite exists.
const catalog = [...species.values()]
  .filter((entry) => entry.forms.has(''))
  .sort((a, b) => a.dex - b.dex)
  .map((entry) => ({
    dex: entry.dex,
    name: entry.name,
    gen: entry.gen,
    forms: [...entry.forms.values()]
      .filter((form) => form.code === '' || !form.code.endsWith('.g2'))
      .sort((a, b) => (a.code === '' ? -1 : b.code === '' ? 1 : a.label.localeCompare(b.label))),
  }))

const forms = catalog.reduce((total, entry) => total + entry.forms.length, 0)
writeFileSync('src/shared/catalog.json', JSON.stringify(catalog))
console.log(
  `catalog: ${catalog.length} species, ${forms} forms, ${catalog.reduce(
    (total, entry) => total + entry.forms.filter((form) => form.kind === 'costume').length,
    0,
  )} costumes`,
)
