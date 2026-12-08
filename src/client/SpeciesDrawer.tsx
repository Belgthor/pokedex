import { useEffect } from 'react'
import type { Trainer } from '../shared/types'
import {
  CATALOG,
  avatarGradient,
  dexLabel,
  formId,
  initials,
  spriteUrl,
  type OwnedMap,
} from './lib'

type Props = {
  dex: number
  owned: OwnedMap
  canEdit: boolean
  viewingLabel: string
  owners?: (form: string) => Trainer[]
  onToggle: (form: string, shiny: boolean, caught: boolean) => void
  onClose: () => void
}

export function SpeciesDrawer({
  dex,
  owned,
  canEdit,
  viewingLabel,
  owners,
  onToggle,
  onClose,
}: Props) {
  const species = CATALOG.find((entry) => entry.dex === dex)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
    }
  }, [onClose])

  if (!species) return null

  const standard = owned.get(formId(species.dex, ''))
  const caught = species.forms.filter((form) => {
    const state = owned.get(formId(species.dex, form.code))
    return state?.regular || state?.shiny
  }).length
  const shinyCaught = species.forms.filter(
    (form) => owned.get(formId(species.dex, form.code))?.shiny,
  ).length

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label={`${species.name} forms`}
        onClick={(event) => event.stopPropagation()}
      >
        <button className="drawer-close" onClick={onClose} aria-label="Close">
          ✕
        </button>
        <header className="drawer-head">
          <span className="drawer-sprite">
            <img
              src={spriteUrl(String(species.dex), Boolean(standard?.shiny))}
              alt=""
              width={128}
              height={128}
            />
          </span>
          <div>
            <span className="eyebrow">
              {dexLabel(species.dex)} · Region {species.gen}
            </span>
            <h2>{species.name}</h2>
            <p className="drawer-sub">
              {caught} of {species.forms.length} forms · {shinyCaught} shiny
            </p>
            <p className={canEdit ? 'drawer-hint' : 'drawer-hint is-readonly'}>
              {canEdit
                ? 'Tap the buttons to log what you have caught.'
                : `Viewing ${viewingLabel}'s collection — read only.`}
            </p>
          </div>
        </header>

        <ul className="form-list">
          {species.forms.map((form) => {
            const id = formId(species.dex, form.code)
            const state = owned.get(id) || { regular: false, shiny: false }
            const who = owners?.(id) ?? []
            return (
              <li className="form-row" key={form.code || 'standard'}>
                <span className="form-sprite">
                  <img
                    src={spriteUrl(id, state.shiny)}
                    alt=""
                    width={56}
                    height={56}
                    loading="lazy"
                  />
                </span>
                <div className="form-info">
                  <span className="form-name">{form.label}</span>
                  <span className="form-tags">
                    {form.kind === 'costume' && <em className="tag costume">Costume</em>}
                    {form.kind === 'form' && <em className="tag">Form</em>}
                    {!form.shiny && <em className="tag muted">No shiny yet</em>}
                    {who.length > 0 && (
                      <span className="owner-stack" title={`Caught by ${who.map((t) => t.name).join(', ')}`}>
                        {who.slice(0, 4).map((trainer) => (
                          <span
                            className="mini-avatar"
                            key={trainer.sub}
                            style={{ background: avatarGradient(trainer.sub) }}
                          >
                            {initials(trainer.name)}
                          </span>
                        ))}
                        {who.length > 4 && <span className="mini-more">+{who.length - 4}</span>}
                      </span>
                    )}
                  </span>
                </div>
                <div className="form-actions">
                  <button
                    className={state.regular ? 'toggle is-on' : 'toggle'}
                    aria-pressed={state.regular}
                    disabled={!canEdit}
                    onClick={() => onToggle(id, false, !state.regular)}
                    title={canEdit ? 'Toggle caught' : 'Pick your own trainer to edit'}
                  >
                    {state.regular ? '✓ Caught' : 'Caught'}
                  </button>
                  <button
                    className={state.shiny ? 'toggle shiny is-on' : 'toggle shiny'}
                    aria-pressed={state.shiny}
                    disabled={!canEdit || !form.shiny}
                    onClick={() => onToggle(id, true, !state.shiny)}
                    title={form.shiny ? 'Toggle shiny' : 'No shiny sprite for this form yet'}
                  >
                    ✦ {state.shiny ? 'Shiny' : 'Shiny?'}
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      </aside>
    </div>
  )
}
