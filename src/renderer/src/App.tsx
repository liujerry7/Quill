import { useCallback, useEffect, useState } from 'react'
import type { MarkdownFile } from '../../shared/files'
import { homeOf, type ThingList } from '../../shared/lifeline'
import type { PageMeta } from '../../shared/pages'
import { Banners } from './Banners'
import { DocView, type Reading } from './DocView'
import { lastPaper, PageView } from './PageView'
import { Sidebar } from './Sidebar'
import { useStoredState } from './storedFlag'

const pagesApi = window.quill.pages
const lifeline = window.quill.lifeline

const MARKDOWN = /\.(md|markdown|mdown|txt)$/i
const filesApi = window.quill.files

// ipcRenderer.invoke wraps errors thrown in main; show just the message.
const cleanError = (err: unknown) =>
  (err as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** How long launch waits for Lifeline's running clock before opening the last page instead. */
const CONTEXT_WAIT_MS = 2500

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
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [things, setThings] = useState<ThingList | null>(null)
  const [thingsError, setThingsError] = useState<string | null>(null)
  const [reading, setReading] = useState<Reading | null>(null)
  const [markdownFiles, setMarkdownFiles] = useState<MarkdownFile[]>([])
  const [fileError, setFileError] = useState<string | null>(null)
  const [sidebar, setSidebar] = useStoredState<'open' | 'closed'>('quill.sidebar', 'open')
  const thingList = things?.things ?? []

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
      setCurrentId(l.pageId)
      setReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [])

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
    if (currentId) pagesApi.setLastOpened(currentId)
  }, [currentId])

  // The current folder follows the open page; picking a thing from search just opens it in the list.
  const selectPage = useCallback(
    (id: string) => {
      setCurrentId(id)
      setReading(null)
      const page = pages.find((p) => p.id === id)
      if (page) setFolderId(homeOf(page, thingList))
    },
    [pages, thingList],
  )

  const createPage = useCallback(async (thingId: string | null) => {
    let page = await pagesApi.create(thingId)
    const paper = lastPaper()
    if (paper !== 'plain') page = await pagesApi.setPaper(page.id, paper)
    setPages((prev) => [...prev, page])
    setFolderId(thingId)
    setCurrentId(page.id)
    setReading(null)
  }, [])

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
      if (id === currentId) setFolderId(thingId) // follow the page to its new folder
    },
    [replacePage, currentId],
  )

  const removePage = useCallback(
    async (id: string) => {
      await pagesApi.remove(id)
      const remaining = pages.filter((p) => p.id !== id)
      setPages(remaining)
      if (id === currentId) {
        const next = remaining.filter((p) => homeOf(p, thingList) === folderId).at(-1)
        setCurrentId(next?.id ?? null)
      }
    },
    [pages, currentId, folderId, thingList],
  )

  // After a save the page carries its doc link.
  const afterSave = useCallback(async () => {
    setPages(await pagesApi.list())
  }, [])

  // A Markdown file joins the open folder and opens in the content window.
  const showAdded = useCallback((file: MarkdownFile) => {
    setMarkdownFiles((prev) => (prev.some((f) => f.id === file.id) ? prev : [...prev, file]))
    setReading({ kind: 'file', id: file.id })
    setFileError(null)
  }, [])

  const removeFile = useCallback(async (id: string) => {
    await filesApi.remove(id)
    setMarkdownFiles((prev) => prev.filter((f) => f.id !== id))
    setReading((r) => (r?.kind === 'file' && r.id === id ? null : r))
  }, [])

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

  const hasPage = !reading && pages.some((p) => p.id === currentId)
  useEffect(() => {
    if (hasPage) return
    return window.quill.snip.onInsert(async () => ({ ok: false, error: 'Open a page in Quill first, then add it again.' }))
  }, [hasPage])

  if (!ready) return <div className="loading">Opening Quill…</div>

  const page = pages.find((p) => p.id === currentId) ?? null
  const folderName =
    folderId === null ? 'Unfiled' : (thingList.find((t) => t.id === folderId)?.name ?? 'this folder')

  return (
    <div className="app" onDragOver={allowFileDrop} onDropCapture={dropMarkdown}>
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
          currentPageId={reading ? null : currentId}
          reading={reading}
          fileError={fileError}
          onSelectFolder={setFolderId}
          onSelectPage={selectPage}
          onCreatePage={createPage}
          onRenamePage={renamePage}
          onRemovePage={removePage}
          onOpenFile={(id) => setReading({ kind: 'file', id })}
          onRemoveFile={removeFile}
        />
      )}
      {reading ? (
        // Docs and Markdown files open in the content window, read-only.
        <DocView reading={reading} closeLabel={page ? 'Back to page' : 'Close'} onClose={() => setReading(null)} />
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
  )
}
