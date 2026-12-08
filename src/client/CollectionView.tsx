import { useMemo, useState } from 'react'
import { CATALOG, GEN_NAMES, countsFor, dexLabel, formId, spriteUrl, type OwnedMap } from './lib'

type Focus = 'all' | 'shiny' | 'missing' | 'costumes'

type Props = {
  owned: OwnedMap
  query: string
  onOpenSpecies: (dex: number) => void
}

export function CollectionView({ owned, query, onOpenSpecies }: Props) {
  const [gen, setGen] = useState(0)
  const [focus, setFocus] = useState<Focus>('all')

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return CATALOG.filter((species) => {
      if (gen && species.gen !== gen) return false
      if (
        needle &&
        !species.name.toLowerCase().includes(needle) &&
        !String(species.dex).includes(needle) &&
        !species.forms.some((form) => form.label.toLowerCase().includes(needle))
      )
        return false
      const counts = countsFor(species.dex, species.forms, owned)
      if (focus === 'shiny' && counts.shiny === 0) return false
      if (focus === 'missing' && counts.caught > 0) return false
      if (focus === 'costumes' && counts.costumeTotal === 0) return false
      return true
    })
  }, [gen, focus, query, owned])

  return (
    <section className="collection" aria-label="Pokédex collection">
      <div className="filters">
        <div className="region-row" role="tablist" aria-label="Region">
          <button
            className={gen === 0 ? 'pill is-active' : 'pill'}
            onClick={() => setGen(0)}
            role="tab"
            aria-selected={gen === 0}
          >
            All regions
          </button>
          {GEN_NAMES.map((name, index) => (
            <button
              key={name}
              className={gen === index + 1 ? 'pill is-active' : 'pill'}
              onClick={() => setGen(index + 1)}
              role="tab"
              aria-selected={gen === index + 1}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="segmented" role="group" aria-label="Filter">
          {(
            [
              ['all', 'Everything'],
              ['missing', 'Still needed'],
              ['shiny', 'Shinies'],
              ['costumes', 'Costume dex'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              className={focus === value ? 'is-active' : undefined}
              onClick={() => setFocus(value)}
              aria-pressed={focus === value}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <p className="result-count">
        {visible.length} of {CATALOG.length} species
        {query.trim() && ` matching “${query.trim()}”`}
      </p>

      {visible.length === 0 ? (
        <div className="empty-state">
          <img src={spriteUrl('132', true)} alt="" width={72} height={72} />
          <h3>Nothing here yet</h3>
          <p>Try another region, clear the filter, or check the spelling.</p>
        </div>
      ) : (
        <div className="grid">
          {visible.map((species) => {
            const counts = countsFor(species.dex, species.forms, owned)
            const standard = owned.get(formId(species.dex, ''))
            const shiny = Boolean(standard?.shiny)
            return (
              <button
                key={species.dex}
                className={`card${counts.species ? ' is-owned' : ''}${shiny ? ' is-shiny' : ''}`}
                onClick={() => onOpenSpecies(species.dex)}
                aria-label={`${species.name}, ${counts.caught} of ${species.forms.length} forms caught`}
              >
                <span className="card-dex">{dexLabel(species.dex)}</span>
                {shiny && <span className="card-star" aria-hidden="true">✦</span>}
                <span className="card-sprite">
                  <img
                    src={spriteUrl(String(species.dex), shiny)}
                    alt=""
                    width={96}
                    height={96}
                    loading="lazy"
                    decoding="async"
                  />
                </span>
                <span className="card-name">{species.name}</span>
                <span className="card-meta">
                  {counts.shiny > 0 && <em className="tag shiny">✦ {counts.shiny}</em>}
                  {counts.costumeTotal > 0 && (
                    <em className={counts.costumes ? 'tag costume' : 'tag'}>
                      🎩 {counts.costumes}/{counts.costumeTotal}
                    </em>
                  )}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}
