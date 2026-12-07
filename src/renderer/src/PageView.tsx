import { useEffect, useRef, useState } from 'react'
import type { Editor } from 'tldraw'
import type { LifelineThing } from '../../shared/lifeline'
import type { PageMeta, Paper } from '../../shared/pages'
import { PageCanvas } from './PageCanvas'
import { PageHeader } from './PageHeader'
import { useStoredState } from './storedFlag'
import { setCheckHandler } from './CheckTool'
import { insertNotes } from './insertNotes'
import { TranscriptPanel } from './TranscriptPanel'
import { useCheckWork } from './useCheckWork'
import { usePageTranscript } from './usePageTranscript'

const pagesApi = window.quill.pages
/** New pages get whichever paper was chosen last. */
const PAPER_KEY = 'quill.paper'

export function lastPaper(): Paper {
  try {
    const p = localStorage.getItem(PAPER_KEY)
    return p === 'lined' || p === 'graph' ? p : 'plain'
  } catch {
    return 'plain'
  }
}

function rememberPaper(p: Paper) {
  try {
    localStorage.setItem(PAPER_KEY, p)
  } catch {
    // Only sets the default for new pages.
  }
}

interface Props {
  page: PageMeta
  configured: boolean
  things: LifelineThing[]
  onMove(thingId: string | null): void
  onSaved(): void
  onChange(page: PageMeta): void
  onNewPage(): void
}

/** A page: its ink canvas, with its transcript beside it when asked for. */
export function PageView({ page, configured, things, onMove, onSaved, onChange, onNewPage }: Props) {
  const [editor, setEditor] = useState<Editor | null>(null)
  const [transcript, setTranscript] = useStoredState<'open' | 'closed'>('quill.transcript', 'closed')
  const t = usePageTranscript(page, editor, onSaved)
  const c = useCheckWork(page.id, editor)
  // The Check work tool hands its area here; corrections point at the transcript as it is then.
  const textRef = useRef(t.text)
  textRef.current = t.text
  const checkArea = c.checkArea
  useEffect(() => {
    setCheckHandler((area) => {
      // A check marks the page in red and writes its corrections into the transcript's preview,
      // so open the transcript to show them.
      setTranscript('open')
      checkArea(area, textRef.current ?? '')
    })
    return () => setCheckHandler(null)
  }, [checkArea, setTranscript])

  // "Add to notes" in a solution window: the problem and solution go at the bottom of this page.
  useEffect(() => {
    if (!editor) return
    return window.quill.snip.onInsert(async (images) => {
      insertNotes(editor, images)
      return { ok: true }
    })
  }, [editor])
  // A page has gone blank with the sidebar still drawn and nothing to see from the outside.
  // While one is open, check its canvas is still there and note it in trouble.log when it is not.
  useEffect(() => {
    let noted = false
    const timer = setInterval(() => {
      const el = document.querySelector('.tl-container')
      const box = el?.getBoundingClientRect()
      const gone = !el || !box || box.width < 2 || box.height < 2 || !el.querySelector('.tl-canvas')
      if (gone && !noted) {
        noted = true
        const size = box ? `${Math.round(box.width)}x${Math.round(box.height)}` : 'none'
        // Read back in main, which writes it next to the notes.
        console.warn(
          `[quill:blank] page ${page.id} container=${el ? size : 'gone'} canvas=${el?.querySelector('.tl-canvas') ? 'yes' : 'no'} ` +
            `visibility=${document.visibilityState}`,
        )
      }
      if (!gone) noted = false
    }, 5000)
    return () => clearInterval(timer)
  }, [page.id])

  const paper = page.paper ?? 'plain'

  const choosePaper = async (p: Paper) => {
    rememberPaper(p)
    onChange(await pagesApi.setPaper(page.id, p))
  }

  return (
    <div className="page-view">
      <div className="page-main">
        <PageHeader
          page={page}
          paper={paper}
          configured={configured}
          things={things}
          hasText={!!t.text?.trim()}
          auto={t.auto}
          read={t.read}
          save={t.save}
          check={c.state}
          transcriptOpen={transcript === 'open'}
          onToggleTranscript={() => setTranscript(transcript === 'open' ? 'closed' : 'open')}
          onReadNow={t.readNow}
          onSave={t.saveToLifeline}
          onDismissSave={t.dismissSave}
          onMove={onMove}
          onPaper={choosePaper}
          onNewPage={onNewPage}
        />
        <main className="canvas">
          <PageCanvas pageId={page.id} paper={paper} onEditor={setEditor} />
        </main>
      </div>
      {transcript === 'open' && (
        <TranscriptPanel
          text={t.text}
          auto={t.auto}
          onEdit={t.edit}
          onReadNow={t.readNow}
          onClose={() => setTranscript('closed')}
          checks={c.checks}
          check={c.state}
          onRemoveCheck={c.remove}
        />
      )}
    </div>
  )
}
