import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type {
  ActivityItem,
  CollectionResponse,
  Session,
  Trainer,
} from '../shared/types'
import { ActivityRail } from './ActivityRail'
import { CollectionView } from './CollectionView'
import { SpeciesDrawer } from './SpeciesDrawer'
import { TrainersView } from './TrainersView'
import {
  CATALOG,
  TOTAL_COSTUMES,
  TOTAL_SPECIES,
  applyToggle,
  avatarGradient,
  buildOwned,
  initials,
  request,
  spriteUrl,
  statsFor,
} from './lib'
import './style.css'

type Sighting = { regular: Set<string>; shiny: Set<string> }

function PokeBall() {
  return (
    <svg viewBox="0 0 48 48" width="36" height="36" aria-hidden="true" className="pokeball">
      <circle cx="24" cy="24" r="20" fill="none" stroke="currentColor" strokeWidth="3.5" />
      <path d="M4 24h15M29 24h15" stroke="currentColor" strokeWidth="3.5" />
      <circle cx="24" cy="24" r="6.5" fill="#0b1020" stroke="currentColor" strokeWidth="3.5" />
    </svg>
  )
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <strong>
        {value}
        {note && <small>{note}</small>}
      </strong>
    </div>
  )
}

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [collection, setCollection] = useState<CollectionResponse | null>(null)
  const [activity, setActivity] = useState<ActivityItem[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<'collection' | 'trainers'>('collection')
  const [viewing, setViewing] = useState('squad')
  const [selected, setSelected] = useState<number | null>(null)
  const [query, setQuery] = useState('')
  const [live, setLive] = useState(false)
  const revRef = useRef(0)

  const refresh = useCallback(async () => {
    const [data, feed] = await Promise.all([
      request<CollectionResponse>('/api/collection'),
      request<{ activity: ActivityItem[] }>('/api/activity?limit=30'),
    ])
    revRef.current = Math.max(revRef.current, data.latest)
    setCollection(data)
    setActivity(feed.activity)
  }, [])

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const current = await request<Session>('/api/session')
        if (!active) return
        setSession(current)
        if (current.user) setViewing(current.user.sub)
        if (current.user && current.database) await refresh()
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Could not open the catch club.')
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [refresh])

  const signedIn = Boolean(session?.user && session.database)

  // One server-sent event connection per browser, shared by every view.
  useEffect(() => {
    if (!signedIn) return
    let timer: number | undefined
    const source = new EventSource(`/api/stream?since=${revRef.current}`)
    source.onopen = () => setLive(true)
    source.onerror = () => setLive(false)
    source.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data) as { latest?: number }
        if (typeof payload.latest === 'number' && payload.latest <= revRef.current) return
      } catch {
        // heartbeat or unknown frame: treat as a change
      }
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        void refresh().catch(() => undefined)
      }, 250)
    }
    return () => {
      source.close()
      window.clearTimeout(timer)
      setLive(false)
    }
  }, [signedIn, refresh])

  useEffect(() => {
    if (!signedIn) return
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh().catch(() => undefined)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [signedIn, refresh])

  const trainers = collection?.trainers ?? []
  const catches = collection?.catches ?? []
  const me = trainers.find((trainer) => trainer.sub === session?.user?.sub)
  const squad = viewing === 'squad'
  const owned = useMemo(() => buildOwned(catches, squad ? 'squad' : viewing), [catches, viewing, squad])
  const stats = useMemo(() => statsFor(owned), [owned])

  const orderedTrainers = useMemo(
    () =>
      [...trainers].sort((a, b) => {
        if (a.sub === session?.user?.sub) return -1
        if (b.sub === session?.user?.sub) return 1
        return a.name.localeCompare(b.name)
      }),
    [trainers, session?.user?.sub],
  )

  const viewingName = squad
    ? 'the squad'
    : orderedTrainers.find((trainer) => trainer.sub === viewing)?.name || 'this trainer'

  const sightings = useMemo(() => {
    const map = new Map<string, Sighting>()
    if (!squad) return map
    for (const record of catches) {
      const entry = map.get(record.form) || { regular: new Set<string>(), shiny: new Set<string>() }
      ;(record.shiny ? entry.shiny : entry.regular).add(record.sub)
      map.set(record.form, entry)
    }
    return map
  }, [catches, squad])

  const ownersFor = useCallback(
    (form: string) => {
      if (!squad) return []
      const entry = sightings.get(form)
      if (!entry) return []
      return orderedTrainers.filter(
        (trainer) => entry.regular.has(trainer.sub) || entry.shiny.has(trainer.sub),
      )
    },
    [squad, sightings, orderedTrainers],
  )

  const canEdit = Boolean(session?.user && viewing === session.user.sub)

  const toggle = useCallback(
    async (form: string, shiny: boolean, caught: boolean) => {
      if (!session?.user) return
      setError('')
      setCollection((previous) =>
        previous
          ? {
              ...previous,
              catches: applyToggle(previous.catches, session.user!.sub, form, shiny, caught),
            }
          : previous,
      )
      try {
        const result = await request<{ latest: number }>('/api/catches', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ form, shiny, caught }),
        })
        revRef.current = Math.max(revRef.current, result.latest)
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not save that catch.')
        void refresh().catch(() => undefined)
      }
    },
    [session?.user, refresh],
  )

  if (loading)
    return (
      <div className="splash">
        <PokeBall />
        <p>Loading the catch club…</p>
      </div>
    )

  if (session && !session.user)
    return (
      <div className="gate">
        <div className="gate-inner">
          <div className="gate-art" aria-hidden="true">
            {['25', '133', '150', '249'].map((dex) => (
              <img key={dex} src={spriteUrl(dex, true)} alt="" width={96} height={96} />
            ))}
          </div>
          <span className="eyebrow">Catch Club</span>
          <h1>The shiny dex your squad actually keeps up to date.</h1>
          <p>
            Track every shiny and costume you catch in Pokémon GO, and watch your friends fill in
            theirs live.
          </p>
          {session.mode === 'freebuff' ? (
            <a className="button large" href="/auth/freebuff/signin?returnTo=%2F">
              Sign in with Freebuff
            </a>
          ) : (
            <p className="notice">
              Sign-in is still being set up for this app. Please try again in a moment.
            </p>
          )}
          <p className="muted small">Each trainer signs in with their own account.</p>
        </div>
      </div>
    )

  if (session?.user && !session.database)
    return (
      <div className="gate">
        <div className="gate-inner">
          <PokeBall />
          <span className="eyebrow">Catch Club</span>
          <h1>Connect a MongoDB database.</h1>
          <p>
            Sign-in works, but this app has no MongoDB connection yet. Add your
            connection string as the <code>MONGODB_URI</code> secret for this site,
            then reload.
          </p>
          <p className="muted small">
            Trainers and every caught Pokémon are stored in MongoDB.
          </p>
        </div>
      </div>
    )

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="/">
          <PokeBall />
          <span>
            <strong>Catch Club</strong>
            <small>Pokémon GO collection</small>
          </span>
        </a>
        <div className="topbar-actions">
          {signedIn && (
            <span className={live ? 'live is-on' : 'live'}>
              <i />
              {live ? 'Live' : 'Offline'}
            </span>
          )}
          <label className="search">
            <span aria-hidden="true">⌕</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search species or costume"
              aria-label="Search the collection"
            />
          </label>
          {session?.user && (
            <div className="account">
              <span
                className="avatar"
                style={{ background: avatarGradient(session.user.sub) }}
                aria-hidden="true"
              >
                {initials(me?.name || session.user.name || 'Trainer')}
              </span>
              <span className="account-name">{me?.name || session.user.name || 'Trainer'}</span>
              {session.mode === 'local' ? (
                <em className="tag you">Local</em>
              ) : (
                <form method="post" action="/auth/freebuff/signout">
                  <button className="ghost small">Sign out</button>
                </form>
              )}
            </div>
          )}
        </div>
      </header>

      <main className="shell">
        <div className="main-column">
          <section className="hero">
            <div className="hero-copy">
              <span className="eyebrow">
                {squad ? 'Squad collection' : `${viewingName}’s collection`}
              </span>
              <h1>{squad ? 'One dex, the whole squad.' : 'Your living shiny dex.'}</h1>
              <p>
                {squad
                  ? 'Everything your friends have caught, merged into one tracker. Pick a trainer to log your own finds.'
                  : `Log shinies and costumes for ${viewingName}. New catches sync to everyone the moment they land.`}
              </p>
            </div>
            <div className="stats">
              <Stat label="Species" value={String(stats.species)} note={`/${TOTAL_SPECIES}`} />
              <Stat label="Shinies" value={String(stats.shiny)} />
              <Stat label="Costumes" value={String(stats.costumes)} note={`/${TOTAL_COSTUMES}`} />
              <Stat label="Trainers" value={String(trainers.length)} />
            </div>
          </section>

          {session?.mode === 'local' && (
            <p className="notice">
              Local preview: you are signed in as one trainer. Publish the app to invite your
              friends and see each other’s catches live.
            </p>
          )}

          <div className="viewbar">
            <div className="viewing" role="group" aria-label="Whose collection">
              <button
                className={squad ? 'chip is-active' : 'chip'}
                onClick={() => setViewing('squad')}
                aria-pressed={squad}
              >
                <span className="chip-avatar">✦</span>
                Squad
              </button>
              {orderedTrainers.map((trainer) => (
                <button
                  key={trainer.sub}
                  className={viewing === trainer.sub ? 'chip is-active' : 'chip'}
                  onClick={() => setViewing(trainer.sub)}
                  aria-pressed={viewing === trainer.sub}
                >
                  <span
                    className="chip-avatar"
                    style={{ background: avatarGradient(trainer.sub) }}
                    aria-hidden="true"
                  >
                    {initials(trainer.name)}
                  </span>
                  {trainer.name}
                  {trainer.sub === session?.user?.sub && <em className="tag you">You</em>}
                </button>
              ))}
            </div>
            <div className="tabs" role="tablist" aria-label="View">
              <button
                role="tab"
                aria-selected={tab === 'collection'}
                className={tab === 'collection' ? 'is-active' : undefined}
                onClick={() => setTab('collection')}
              >
                Collection
              </button>
              <button
                role="tab"
                aria-selected={tab === 'trainers'}
                className={tab === 'trainers' ? 'is-active' : undefined}
                onClick={() => setTab('trainers')}
              >
                Trainers
              </button>
            </div>
          </div>

          {error && (
            <p role="alert" className="error">
              {error}
              <button className="ghost small" onClick={() => setError('')}>
                Dismiss
              </button>
            </p>
          )}

          {tab === 'collection' ? (
            <CollectionView
              owned={owned}
              query={query}
              onOpenSpecies={(dex) => setSelected(dex)}
            />
          ) : (
            <TrainersView
              trainers={orderedTrainers}
              catches={catches}
              viewerSub={session?.user?.sub}
              onView={(sub) => {
                setViewing(sub)
                setTab('collection')
              }}
              onRenamed={(trainer: Trainer) =>
                setCollection((previous) =>
                  previous
                    ? {
                        ...previous,
                        trainers: previous.trainers.map((entry) =>
                          entry.sub === trainer.sub ? trainer : entry,
                        ),
                      }
                    : previous,
                )
              }
            />
          )}
        </div>

        <ActivityRail items={activity} live={live} />
      </main>

      {selected !== null && (
        <SpeciesDrawer
          dex={selected}
          owned={owned}
          canEdit={canEdit}
          viewingLabel={viewingName}
          owners={ownersFor}
          onToggle={(form, shiny, caught) => void toggle(form, shiny, caught)}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
