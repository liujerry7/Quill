// The tabs across the top of the content window: what's open, which one shows, and the order
// they sit in. Pure helpers, so the rules live in one place and are tested on their own.

/** Something open in a tab: a Quill page, a Markdown file in a folder, or a file from Lifeline. */
export type TabItem =
  | { kind: 'page'; id: string }
  | { kind: 'file'; id: string }
  | { kind: 'lifeline'; id: string }

export const keyOf = (item: TabItem): string => `${item.kind}:${item.id}`

export const sameItem = (a: TabItem, b: TabItem): boolean => a.kind === b.kind && a.id === b.id

export const indexOf = (tabs: readonly TabItem[], key: string | null): number =>
  key === null ? -1 : tabs.findIndex((t) => keyOf(t) === key)

export const isOpen = (tabs: readonly TabItem[], key: string): boolean => indexOf(tabs, key) >= 0

/**
 * Open something. One already open stays where it is (you just switch to it); a new one goes in
 * right after the tab you're on, as an editor does, so what you open from a page lands beside it.
 */
export function openTab(tabs: readonly TabItem[], item: TabItem, activeKey: string | null): TabItem[] {
  if (tabs.some((t) => sameItem(t, item))) return [...tabs]
  const at = indexOf(tabs, activeKey)
  const next = [...tabs]
  next.splice(at < 0 ? next.length : at + 1, 0, item)
  return next
}

export const closeTab = (tabs: readonly TabItem[], key: string): TabItem[] => tabs.filter((t) => keyOf(t) !== key)

/**
 * What to show once `key` closes: the tab that takes its place (the one to its right), or the
 * last one when it was the rightmost. Null when nothing is left, or it wasn't open at all.
 */
export function afterClosing(tabs: readonly TabItem[], key: string): string | null {
  const at = indexOf(tabs, key)
  if (at < 0) return null
  const rest = closeTab(tabs, key)
  if (rest.length === 0) return null
  return keyOf(rest[Math.min(at, rest.length - 1)])
}

/** Drag a tab from one place to another: it ends up where it was dropped. */
export function moveTab(tabs: readonly TabItem[], from: number, to: number): TabItem[] {
  if (from < 0 || from >= tabs.length) return [...tabs]
  const next = [...tabs]
  const [moved] = next.splice(from, 1)
  next.splice(Math.max(0, Math.min(to, next.length)), 0, moved)
  return next
}

/** The tab one step along from the one you're on, wrapping round; null when there are none. */
export function neighbour(tabs: readonly TabItem[], activeKey: string | null, step: 1 | -1): string | null {
  if (tabs.length === 0) return null
  const at = indexOf(tabs, activeKey)
  const from = at < 0 ? 0 : at
  return keyOf(tabs[(from + step + tabs.length) % tabs.length])
}

/** Drop anything whose page or file has gone (deleted here, or gone from the folder). */
export function pruneTabs(tabs: readonly TabItem[], pageIds: readonly string[], fileIds: readonly string[]): TabItem[] {
  const pages = new Set(pageIds)
  const files = new Set(fileIds)
  return tabs.filter((t) => (t.kind === 'page' ? pages.has(t.id) : t.kind === 'file' ? files.has(t.id) : true))
}
