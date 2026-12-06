import { useEffect, useMemo, useState } from 'react'
import type { MarkdownFile } from '../../shared/files'
import { homeOf, type ThingList } from '../../shared/lifeline'
import type { PageMeta } from '../../shared/pages'
import type { Reading } from './DocView'
import { buildTree, pathTo, type TreeNode } from './objectTree'
import { PageList } from './PageList'
import { ThingPicker } from './ThingPicker'

const UNFILED_KEY = 'unfiled'

interface Props {
  configured: boolean
  things: ThingList | null
  thingsError: string | null
  pages: PageMeta[]
  markdownFiles: MarkdownFile[]
  /** The thing the open page is on (null for Unfiled). */
  folderId: string | null
  currentPageId: string | null
  /** The Markdown file open in the content window, if any. */
  reading: Reading | null
  /** Why adding a Markdown file failed, if it did. */
  fileError: string | null
  /** A thing picked from search: it becomes the current folder and opens in the list. */
  onSelectFolder(id: string | null): void
  onSelectPage(id: string): void
  /** A new page on that thing (null for Unfiled). */
  onCreatePage(thingId: string | null): void
  onRenamePage(id: string, name: string): void
  onRemovePage(id: string): void
  onOpenFile(id: string): void
  onRemoveFile(id: string): void
  /** Collapse the sidebar to a thin rail. */
  onHide(): void
}

/**
 * Lifeline's World: every thing (noun entity) it holds, nested as its World page nests them, each
 * opening to the Quill pages filed on it. Quill only reads the World; it never changes it.
 */
export function Sidebar(props: Props) {
  const { configured, things, thingsError, pages, markdownFiles, folderId } = props
  const list = things?.things ?? []

  const byThing = useMemo(() => {
    const map = new Map<string | null, { pages: PageMeta[]; files: MarkdownFile[] }>()
    const entry = (id: string | null) => {
      let e = map.get(id)
      if (!e) map.set(id, (e = { pages: [], files: [] }))
      return e
    }
    for (const p of pages) entry(homeOf(p, list)).pages.push(p)
    for (const f of markdownFiles) entry(homeOf(f, list)).files.push(f)
    return map
  }, [pages, markdownFiles, list])
  const countOf = (id: string | null) => {
    const e = byThing.get(id)
    return e ? e.pages.length + e.files.length : 0
  }

  const tree = useMemo(() => buildTree(list), [list])

  // Everything starts collapsed except the way down to the current thing, and that thing.
  const openPath = useMemo(() => (folderId ? pathTo(tree, folderId) : [UNFILED_KEY]), [tree, folderId])
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const openPathKey = openPath?.join('|') ?? ''
  useEffect(() => {
    if (!openPath) return
    setExpanded((prev) => (openPath.every((k) => prev.has(k)) ? prev : new Set([...prev, ...openPath])))
    // Keyed on the path's text, not the array, so collapsing a branch by hand sticks.
  }, [openPathKey])
  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const pageList = (id: string | null, all = false) => {
    const e = all ? { pages, files: markdownFiles } : (byThing.get(id) ?? { pages: [], files: [] })
    const name = (home: string | null) => (home === null ? 'Unfiled' : (list.find((t) => t.id === home)?.name ?? ''))
    return (
      <PageList
        pages={all ? [...e.pages].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) : e.pages}
        files={e.files}
        currentId={props.currentPageId}
        currentFileId={props.reading?.kind === 'file' ? props.reading.id : null}
        folderName={all ? (filed) => name(homeOf(filed, list)) : undefined}
        onSelect={props.onSelectPage}
        onRename={props.onRenamePage}
        onRemove={props.onRemovePage}
        onSelectFile={props.onOpenFile}
        onRemoveFile={props.onRemoveFile}
      />
    )
  }

  /** One row: a World thing that opens to the pages on it, or Unfiled. */
  const row = (opts: {
    key: string
    depth: number
    label: React.ReactNode
    title: string
    thingId: string | null
    children?: TreeNode[]
  }) => {
    const open = expanded.has(opts.key)
    const kids = opts.children ?? []
    const count = countOf(opts.thingId)
    return (
      <li key={opts.key}>
        <div
          className={`folder${opts.thingId === folderId ? ' selected' : ''}`}
          style={{ paddingLeft: 4 + opts.depth * 14 }}
        >
          <button className="folder-name" onClick={() => toggle(opts.key)} title={opts.title} aria-expanded={open}>
            <span className="chevron">{open ? '▾' : '▸'}</span>
            <span className="label">{opts.label}</span>
            {count > 0 && <span className="count">{count}</span>}
          </button>
          <button
            className="add-page"
            onClick={() => {
              setExpanded((prev) => new Set([...prev, opts.key]))
              props.onCreatePage(opts.thingId)
            }}
            aria-label={`New page on ${opts.title}`}
            title="New page here"
          >
            +
          </button>
        </div>
        {open && (
          <div className="folder-open">
            {/* A thing with others inside it and no pages of its own just opens to those. */}
            {(count > 0 || kids.length === 0) && (
              <div style={{ paddingLeft: 22 + opts.depth * 14 }}>{pageList(opts.thingId)}</div>
            )}
            {kids.length > 0 && <ul>{kids.map(renderNode)}</ul>}
          </div>
        )}
      </li>
    )
  }

  const renderNode = (node: TreeNode): React.ReactNode =>
    row({
      key: node.key,
      depth: node.depth,
      label: (
        <>
          {node.thing.icon && <span className="thing-icon" aria-hidden>{node.thing.icon}</span>}
          {node.thing.name}
        </>
      ),
      // What it is, and where it sits, are Lifeline's; the row shows its name and says the rest.
      title: node.thing.kind ? `${node.thing.name} — ${node.thing.kind}` : node.thing.name,
      thingId: node.thing.id,
      children: node.children,
    })

  // Without Lifeline, or before its World has anything in it, every page sits in one list.
  const flat = !configured || list.length === 0
  return (
    <aside className="sidebar">
      <header>
        <span className="sidebar-title">World</span>
        <span className="header-end">
          {configured && things?.stale && (
            <span className="chip" title={things.error}>offline</span>
          )}
          <button className="icon-button" onClick={props.onHide} aria-label="Hide sidebar" title="Hide sidebar">
            «
          </button>
        </span>
      </header>

      {!configured && (
        <p className="note">
          Connect Lifeline to file pages on the things in its World: add <code>LIFELINE_URL</code> and{' '}
          <code>LIFELINE_TOKEN</code> to Quill's{' '}
          <button className="link" onClick={() => window.quill.app.openEnv()}>.env</button> and restart.
        </p>
      )}
      {configured && thingsError && <p className="note error-text">{thingsError}</p>}
      {configured && !thingsError && list.length === 0 && (
        <p className="note">Lifeline's World has nothing in it yet. Add a thing there and it shows up here.</p>
      )}
      {props.fileError && <p className="note error-text">{props.fileError}</p>}

      {flat ? (
        <div className="tree">
          <button className="new-page-top" onClick={() => props.onCreatePage(null)}>
            + New page
          </button>
          {pageList(null, true)}
        </div>
      ) : (
        <>
          <ThingPicker things={list} placeholder="Find a thing…" onPick={(t) => props.onSelectFolder(t.id)} />
          <ul className="tree">
            {tree.map(renderNode)}
            {row({ key: UNFILED_KEY, depth: 0, label: <span className="unfiled">Unfiled</span>, title: 'Unfiled', thingId: null })}
          </ul>
        </>
      )}
    </aside>
  )
}
