import { useState } from 'react'
import type { CatchRecord, Trainer } from '../shared/types'
import {
  TOTAL_COSTUMES,
  TOTAL_SPECIES,
  avatarGradient,
  buildOwned,
  initials,
  request,
  statsFor,
} from './lib'

type Props = {
  trainers: Trainer[]
  catches: CatchRecord[]
  viewerSub?: string
  onView: (sub: string) => void
  onRenamed: (trainer: Trainer) => void
}

export function TrainersView({ trainers, catches, viewerSub, onView, onRenamed }: Props) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const me = trainers.find((trainer) => trainer.sub === viewerSub)

  async function save() {
    if (!me || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await request<{ trainer: Trainer }>('/api/trainer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: draft }),
      })
      onRenamed(result.trainer)
      setEditing(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save that name.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="trainers-view" aria-label="Trainers">
      <div className="trainer-grid">
        {trainers.map((trainer) => {
          const stats = statsFor(buildOwned(catches, trainer.sub))
          const isMe = trainer.sub === viewerSub
          return (
            <article className="trainer-card" key={trainer.sub}>
              <header>
                <span
                  className="avatar avatar-lg"
                  style={{ background: avatarGradient(trainer.sub) }}
                  aria-hidden="true"
                >
                  {initials(trainer.name)}
                </span>
                <div>
                  <h3>
                    {trainer.name}
                    {isMe && <em className="tag you">You</em>}
                  </h3>
                  <p className="muted small">
                    Training since{' '}
                    {new Date(trainer.joinedAt).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric',
                    })}
                  </p>
                </div>
              </header>

              <dl className="trainer-stats">
                <div>
                  <dt>Species</dt>
                  <dd>
                    {stats.species}
                    <span>/{TOTAL_SPECIES}</span>
                  </dd>
                </div>
                <div>
                  <dt>Shinies</dt>
                  <dd className="gold">{stats.shiny}</dd>
                </div>
                <div>
                  <dt>Costumes</dt>
                  <dd>
                    {stats.costumes}
                    <span>/{TOTAL_COSTUMES}</span>
                  </dd>
                </div>
              </dl>

              <div className="progress" aria-hidden="true">
                <span style={{ width: `${Math.round((stats.species / TOTAL_SPECIES) * 100)}%` }} />
              </div>

              <div className="trainer-actions">
                <button className="ghost" onClick={() => onView(trainer.sub)}>
                  View collection
                </button>
                {isMe && (
                  <button
                    className="ghost"
                    onClick={() => {
                      setDraft(trainer.name)
                      setEditing(true)
                    }}
                  >
                    Rename
                  </button>
                )}
              </div>

              {isMe && editing && (
                <form
                  className="rename"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void save()
                  }}
                >
                  <input
                    autoFocus
                    value={draft}
                    maxLength={24}
                    onChange={(event) => setDraft(event.target.value)}
                    aria-label="Trainer name"
                  />
                  <button className="button small" disabled={busy || draft.trim().length < 2}>
                    {busy ? 'Saving…' : 'Save'}
                  </button>
                  <button type="button" className="ghost" onClick={() => setEditing(false)}>
                    Cancel
                  </button>
                </form>
              )}
            </article>
          )
        })}
      </div>

      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}

      <p className="muted small footnote">
        Every trainer signs in with their own account. The squad shares one living collection,
        so everyone sees new catches the moment they land.
      </p>
    </section>
  )
}
