import type { ActivityItem } from '../shared/types'
import { avatarGradient, catchTitle, initials, spriteUrl, timeAgo } from './lib'

type Props = {
  items: ActivityItem[]
  live: boolean
}

export function ActivityRail({ items, live }: Props) {
  return (
    <aside className="rail" aria-label="Live activity">
      <div className="rail-card">
        <header className="rail-head">
          <h2>Activity</h2>
          <span className={live ? 'live is-on' : 'live'}>
            <i />
            {live ? 'Live' : 'Offline'}
          </span>
        </header>
        {items.length === 0 ? (
          <p className="muted small rail-empty">
            No catches yet. Log your first shiny and it lands here instantly.
          </p>
        ) : (
          <ul className="activity">
            {items.map((item) => (
              <li key={item.id}>
                <span
                  className="avatar"
                  style={{ background: avatarGradient(item.sub) }}
                  aria-hidden="true"
                >
                  {initials(item.name)}
                </span>
                <div className="activity-body">
                  <p>
                    <strong>{item.name}</strong> {item.caught ? 'logged' : 'removed'}{' '}
                    <span className={item.shiny ? 'activity-form is-shiny' : 'activity-form'}>
                      {catchTitle(item.form, item.shiny)}
                    </span>
                  </p>
                  <time dateTime={new Date(item.at).toISOString()}>{timeAgo(item.at)}</time>
                </div>
                <img
                  className="activity-sprite"
                  src={spriteUrl(item.form, item.shiny)}
                  alt=""
                  width={44}
                  height={44}
                  loading="lazy"
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  )
}
