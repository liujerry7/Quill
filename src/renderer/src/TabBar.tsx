import { useState } from 'react'
import { keyOf, type TabItem } from './tabs'

/** What a tab says: its name, a word for what it is (pages get none), and its tooltip. */
export interface TabLabel {
  name: string
  kind?: 'MD' | 'Lifeline'
  title: string
}

interface Props {
  tabs: TabItem[]
  activeKey: string | null
  labelFor(item: TabItem): TabLabel
  onSelect(key: string): void
  onClose(key: string): void
  /** Dropped: the tab at `from` now sits at `to` (an index in the list without it). */
  onMove(from: number, to: number): void
}

/**
 * The strip of open pages and documents above the content window. Click one to switch, drag to
 * reorder, × or a middle click to close. Ctrl+Tab steps along it (App listens for that).
 */
export function TabBar({ tabs, activeKey, labelFor, onSelect, onClose, onMove }: Props) {
  const [dragging, setDragging] = useState<number | null>(null)
  // Where the dragged tab would land, as an index in the list as it stands.
  const [dropAt, setDropAt] = useState<number | null>(null)

  const end = () => {
    setDragging(null)
    setDropAt(null)
  }

  const drop = () => {
    if (dragging !== null && dropAt !== null) onMove(dragging, dropAt > dragging ? dropAt - 1 : dropAt)
    end()
  }

  return (
    <div className="tab-bar" role="tablist" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
      {tabs.map((item, i) => {
        const key = keyOf(item)
        const { name, kind, title } = labelFor(item)
        return (
          <div
            key={key}
            className={`tab${key === activeKey ? ' on' : ''}${dragging === i ? ' dragging' : ''}${
              dropAt === i ? ' drop-before' : dropAt === i + 1 ? ' drop-after' : ''
            }`}
            draggable
            onDragStart={(e) => {
              setDragging(i)
              e.dataTransfer.effectAllowed = 'move'
              // Firefox and Chromium both want something on the transfer for a drag to start.
              e.dataTransfer.setData('text/plain', key)
            }}
            onDragOver={(e) => {
              e.preventDefault()
              const box = e.currentTarget.getBoundingClientRect()
              setDropAt(e.clientX > box.left + box.width / 2 ? i + 1 : i)
            }}
            onDragEnd={end}
          >
            <button
              className="tab-name"
              role="tab"
              aria-selected={key === activeKey}
              title={title}
              onClick={() => onSelect(key)}
              onAuxClick={(e) => {
                if (e.button === 1) onClose(key) // middle click, as in a browser or an editor
              }}
            >
              {kind && <span className={`kind ${kind === 'MD' ? 'file' : 'lifeline'}`}>{kind}</span>}
              <span className="label">{name}</span>
            </button>
            <button className="tab-close" onClick={() => onClose(key)} aria-label={`Close ${name}`} title="Close">
              ×
            </button>
          </div>
        )
      })}
    </div>
  )
}
