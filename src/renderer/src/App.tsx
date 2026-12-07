import { useCallback, useEffect, useState } from 'react'
import type { MarkdownFile } from '../../shared/files'
import { homeOf, type ThingList } from '../../shared/lifeline'
import type { PageMeta } from '../../shared/pages'
import { Banners } from './Banners'
import { DocView, type Reading } from './DocView'
import { lastPaper, PageView } from './PageView'
import { Sidebar } from './Sidebar'
import { TabBar, type TabLabel } from './TabBar'
import { useStoredState } from './storedFlag'
import {
  afterClosing,
  closeTab,
  keyOf,
  moveTab,
  neighbour,
  openTab,
  pruneTabs,
  type TabItem,
} from './tabs'

const pagesApi = window.quill.pages
const lifeline = window.quill.lifeline

const MARKDOWN = /\.(md|markdown|mdown|txt)$/i
const filesApi = window.quill.files

// ipcRenderer.invoke wraps errors thrown in main; show just the message.
const cleanError = (err: unknown) =>
  (err as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** How long launch waits for Lifeline's running clock before opening the last page instead. */
const CONTEXT_WAIT_MS = 2500

/** What was open last time, so Quill comes back to the same tabs. */
const TABS_KEY = 'quill.tabs'

function storedTabs(): { tabs: TabItem[]; activeKey: string | null } {
  try {
    const raw = JSON.parse(localStorage.getItem(TABS_KEY) ?? 'null')
    const tabs = (raw?.tabs ?? []).filter(
      (t: TabItem) => t && typeof t.id === 'string' && ['page', 'file', 'lifeline'].includes(t.kind),
    )
    return { tabs, activeKey: typeof raw?.activeKey === 'string' ? raw.activeKey : null }
  } catch {
    return { tabs: [], activeKey: null }
  }
}

function rememberTabs(tabs: TabItem[], activeKey: string | null) {
  try {
    localStorage.setItem(TABS_KEY, JSON.stringify({ tabs, activeKey }))
  } catch {
    // Only a convenience: without storage, Quill opens on the last page instead.
  }
}

interface Launch {
  pages: PageMeta[]
  configured: boolean
  folderId: string | null
  pageId: string | null
}

// Runs once per app load (StrictMode mounts twice in dev).
const launch: Promise<Launch> = (async () => {
  const [pages, last, configured] = await Promise.all([
    pagesApi.list(),
    pagesApi.getLastOpened(),
    lifeline.isConfigured(),
  ])
  const lastPage = pages.find((p) => p.id === last) ?? pages.at(-1) ?? null

  // Open on whatever Lifeline says you're working on: the thing the running clock is on.
  if (configured) {
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), CONTEXT_WAIT_MS))
    const current = await Promise.race([lifeline.currentThingId(), timeout])
    if (current?.ok && current.value) {
      const folderId = current.value
      const onThing = pages.filter((p) => p.thingId === folderId)
      const page =
        lastPage?.thingId === folderId
          ? lastPage
          : ([...onThing].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null)
      return { pages, configured, folderId, pageId: page?.id ?? null }
    }
  }
  return { pages, configured, folderId: lastPage?.thingId ?? null, pageId: lastPage?.id ?? null }
})()

export function App() {
  const [ready, setReady] = useState(false)
  const [configured, setConfigured] = useState(false)
  const [pages, setPages] = useState<PageMeta[]>([])
  const [folderId, setFolderId] = useState<string | null>(null)
  const [tabs, setTabs] = useState<TabItem[]>([])
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const [things, setThings] = useState<ThingList | null>(null)
  const [thingsError, setThingsError] = useState<string | null>(null)
  const [markdownFiles, setMarkdownFiles] = useState<MarkdownFile[]>([])
  const [fileError, setFileError] = useState<string | null>(null)
  const [sidebar, setSidebar] = useStoredState<'open' | 'closed'>('quill.sidebar', 'open')
  const thingList = things?.things ?? []

  // What the open tab holds: a page on its canvas, or a document in the content window.
  const active = tabs.find((t) => keyOf(t) === activeKey) ?? null
  const page = active?.kind === 'page' ? (pages.find((p) => p.id === active.id) ?? null) : null
  const reading: Reading | null =
    active?.kind === 'file'
      ? { kind: 'file', id: active.id }
      : active?.kind === 'lifeline'
        ? { kind: 'lifeline', fileId: active.id }
        : null

  /** Open something in a tab, or switch to it if it's already open. */
  const open = useCallback(
    (item: TabItem) => {
      setTabs((prev) => openTab(prev, item, activeKey))
      setActiveKey(keyOf(item))
    },
    [activeKey],
  )

  const close = useCallback((key: string) => {
    setTabs((prev) => {
      setActiveKey((current) => (current === key ? afterClosing(prev, key) : current))
      return closeTab(prev, key)
    })
  }, [])

  useEffect(() => {
    filesApi.list().then(setMarkdownFiles)
  }, [])

  useEffect(() => {
    let cancelled = false
    launch.then((l) => {
      if (cancelled) return
      setPages(l.pages)
      setConfigured(l.configured)
      setFolderId(l.folderId)
      // Last time's tabs, minus any page that's gone, with the page launch chose on top.
      const stored = storedTabs()
      const kept = pruneTabs(
        stored.tabs,
        l.pages.map((p) => p.id),
        [],
      ).filter((t) => t.kind !== 'file')
      const item: TabItem | null = l.pageId ? { kind: 'page', id: l.pageId } : null
      const key = item ? keyOf(item) : stored.activeKey
      setTabs(item ? openTab(kept, item, key) : kept)
      setActiveKey(key && (item || kept.some((t) => keyOf(t) === key)) ? key : (kept[0] ? keyOf(kept[0]) : null))
      setReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Markdown files load after launch; a tab for one that's gone from the folder goes too.
  useEffect(() => {
    if (!ready) return
    const stored = storedTabs()
    const files = stored.tabs.filter((t) => t.kind === 'file' && markdownFiles.some((f) => f.id === t.id))
    if (files.length === 0) return
    setTabs((prev) => files.reduce((all, f) => openTab(all, f, null), prev))
    // Once only: reopening the files that were open, in their own order.
  }, [ready, markdownFiles.length])

  useEffect(() => {
    if (ready) rememberTabs(tabs, activeKey)
  }, [ready, tabs, activeKey])

  // The things in Lifeline's World are the folders. A stale (cached) list still works offline.
  useEffect(() => {
    if (!configured) return
    let cancelled = false
    lifeline.listThings().then((result) => {
      if (cancelled) return
      if (result.ok) {
        setThings(result.value)
        setThingsError(null)
      } else {
        setThingsError(result.error)
      }
    })
    return () => {
      cancelled = true
    }
  }, [configured])

  useEffect(() => {
    if (page) pagesApi.setLastOpened(page.id)
  }, [page])

  // Ctrl+Tab steps through the tabs, as in an editor.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.key !== 'Tab') return
      e.preventDefault()
      const next = neighbour(tabs, activeKey, e.shiftKey ? -1 : 1)
      if (next) setActiveKey(next)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [tabs, activeKey])

  // The current folder follows the open page; picking a thing from search just opens it in the list.
  const selectPage = useCallback(
    (id: string) => {
      open({ kind: 'page', id })
      const chosen = pages.find((p) => p.id === id)
      if (chosen) setFolderId(homeOf(chosen, thingList))
    },
    [open, pages, thingList],
  )

  const createPage = useCallback(
    async (thingId: string | null) => {
      let created = await pagesApi.create(thingId)
      const paper = lastPaper()
      if (paper !== 'plain') created = await pagesApi.setPaper(created.id, paper)
      setPages((prev) => [...prev, created])
      setFolderId(thingId)
      open({ kind: 'page', id: created.id })
    },
    [open],
  )

  const replacePage = useCallback((updated: PageMeta) => {
    setPages((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
  }, [])

  const renamePage = useCallback(
    async (id: string, name: string) => replacePage(await pagesApi.rename(id, name)),
    [replacePage],
  )

  const movePage = useCallback(
    async (id: string, thingId: string | null) => {
      replacePage(await pagesApi.setThing(id, thingId))
      if (page?.id === id) setFolderId(thingId) // follow the page to its new folder
    },
    [replacePage, page],
  )

  const removePage = useCallback(
    async (id: string) => {
      await pagesApi.remove(id)
      setPages((prev) => prev.filter((p) => p.id !== id))
      close(keyOf({ kind: 'page', id }))
    },
    [close],
  )

  // After a save the page carries its doc link.
  const afterSave = useCallback(async () => {
    setPages(await pagesApi.list())
  }, [])

  // A Markdown file joins the open folder and opens in the content window.
  const showAdded = useCallback(
    (file: MarkdownFile) => {
      setMarkdownFiles((prev) => (prev.some((f) => f.id === file.id) ? prev : [...prev, file]))
      open({ kind: 'file', id: file.id })
      setFileError(null)
    },
    [open],
  )

  const removeFile = useCallback(
    async (id: string) => {
      await filesApi.remove(id)
      setMarkdownFiles((prev) => prev.filter((f) => f.id !== id))
      close(keyOf({ kind: 'file', id }))
    },
    [close],
  )

  // Drop Markdown files anywhere to add them to the open folder. Other drops (images onto the
  // canvas) pass through to tldraw.
  const allowFileDrop = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('Files')) e.preventDefault()
  }
  const dropMarkdown = async (e: React.DragEvent) => {
    const dropped = [...e.dataTransfer.files].filter((f) => MARKDOWN.test(f.name))
    if (dropped.length === 0) return
    e.preventDefault()
    e.stopPropagation() // keep tldraw from also dropping them onto the canvas
    for (const f of dropped) {
      const filePath = filesApi.pathForFile(f)
      if (!filePath) continue
      try {
        showAdded(await filesApi.add(filePath, folderId))
      } catch (err) {
        setFileError(cleanError(err))
      }
    }
  }

  /** What a tab is called: the page's or file's name, and what it is. */
  const labelFor = (item: TabItem): TabLabel => {
    if (item.kind === 'page') {
      const p = pages.find((x) => x.id === item.id)
      return { name: p?.name ?? 'Page', title: p?.name ?? 'Page' }
    }
    if (item.kind === 'file') {
      const f = markdownFiles.find((x) => x.id === item.id)
      return { name: f?.name ?? 'Markdown file', kind: 'MD', title: f?.path ?? f?.name ?? 'Markdown file' }
    }
    return { name: 'Lifeline file', kind: 'Lifeline', title: 'A file kept in Lifeline' }
  }

  if (!ready) return <div className="loading">Opening Quill…</div>

  const folderName =
    folderId === null ? 'Unfiled' : (thingList.find((t) => t.id === folderId)?.name ?? 'this folder')

  return (
    <div className={`app${tabs.length > 0 ? " has-tabs" : ""}`} onDragOver={allowFileDrop} onDropCapture={dropMarkdown}>
      <Banners />
      {sidebar === 'closed' ? (
        <aside className="rail">
          <button className="icon-button" onClick={() => setSidebar('open')} aria-label="Show folders" title="Show folders">
            ☰
          </button>
        </aside>
      ) : (
        <Sidebar
          onHide={() => setSidebar('closed')}
          configured={configured}
          things={things}
          thingsError={thingsError}
          pages={pages}
          markdownFiles={markdownFiles}
          folderId={folderId}
          currentPageId={page?.id ?? null}
          reading={reading}
          fileError={fileError}
          onSelectFolder={setFolderId}
          onSelectPage={selectPage}
          onCreatePage={createPage}
          onRenamePage={renamePage}
          onRemovePage={removePage}
          onOpenFile={(id) => open({ kind: 'file', id })}
          onRemoveFile={removeFile}
        />
      )}
      <div className="content">
        {tabs.length > 0 && (
          <TabBar
            tabs={tabs}
            activeKey={activeKey}
            labelFor={labelFor}
            onSelect={setActiveKey}
            onClose={close}
            onMove={(from, to) => setTabs((prev) => moveTab(prev, from, to))}
          />
        )}
        {reading ? (
          // Documents and Markdown files open in the content window, read-only.
          <DocView reading={reading} closeLabel="Close" onClose={() => close(activeKey ?? '')} />
        ) : page ? (
          // Keyed by page so each page gets a fresh editor, store and transcript.
          <PageView
            key={page.id}
            page={page}
            configured={configured}
            things={thingList}
            onMove={(thingId) => movePage(page.id, thingId)}
            onSaved={afterSave}
            onChange={replacePage}
            onNewPage={() => createPage(page.thingId)}
          />
        ) : (
          <div className="empty">
            <p>No page open.</p>
            <button className="primary" onClick={() => createPage(folderId)}>+ New page in {folderName}</button>
          </div>
        )}
      </div>
    </div>
  )
}
