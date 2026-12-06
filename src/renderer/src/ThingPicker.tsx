import { useMemo, useState } from 'react'
import type { LifelineThing } from '../../shared/lifeline'

interface Props {
  things: LifelineThing[]
  placeholder: string
  onPick(thing: LifelineThing): void
  /** Called on Escape or when the field is emptied and blurred, if the picker should close. */
  onCancel?(): void
  autoFocus?: boolean
}

/** Search the World's things by name; each match shows what it is. */
export function ThingPicker({ things, placeholder, onPick, onCancel, autoFocus }: Props) {
  const [query, setQuery] = useState('')
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    return things
      .filter((t) => t.name.toLowerCase().includes(q))
      .sort(
        (a, b) =>
          Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)) ||
          a.name.localeCompare(b.name),
      )
      .slice(0, 12)
  }, [things, query])

  return (
    <div className="picker">
      <input
        type="search"
        value={query}
        autoFocus={autoFocus}
        placeholder={placeholder}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setQuery('')
            onCancel?.()
          }
          if (e.key === 'Enter' && matches[0]) {
            onPick(matches[0])
            setQuery('')
          }
        }}
      />
      {matches.length > 0 && (
        <ul className="picker-results">
          {matches.map((t) => (
            <li key={t.id}>
              <button
                onClick={() => {
                  onPick(t)
                  setQuery('')
                }}
              >
                <span>
                  {t.icon && <span className="thing-icon" aria-hidden>{t.icon}</span>}
                  {t.name}
                </span>
                {t.kind && <span className="status">{t.kind}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
