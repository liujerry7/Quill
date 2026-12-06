import 'katex/dist/katex.min.css'
import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkMath from 'remark-math'
import type { AnswerState, SnipRect } from '../../../shared/snip'
import { displayMath } from '../mathMarkdown'
import './snip.css'

const api = window.snipWindow

function Markdown({ text }: { text: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
      {displayMath(text)}
    </ReactMarkdown>
  )
}

/** The dimmed overlay over a display: drag a box over the problem, Esc to cancel. */
function Select() {
  const [from, setFrom] = useState<{ x: number; y: number } | null>(null)
  const [to, setTo] = useState<{ x: number; y: number } | null>(null)

  useEffect(() => {
    document.documentElement.classList.add('selecting')
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') api.cancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const rect: SnipRect | null =
    from && to ? { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) } : null

  return (
    <div
      className={`overlay${rect ? ' dragging' : ''}`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        setFrom({ x: e.clientX, y: e.clientY })
        setTo({ x: e.clientX, y: e.clientY })
      }}
      onPointerMove={(e) => from && setTo({ x: e.clientX, y: e.clientY })}
      onPointerUp={() => {
        if (rect && rect.w > 8 && rect.h > 8) api.selected(rect)
        setFrom(null)
        setTo(null)
      }}
    >
      {!rect && <div className="hint">Drag a box over the problem · Esc to cancel</div>}
      {rect && <div className="selection" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }} />}
    </div>
  )
}

/** The window beside the snipped problem: the problem, Claude's solution, and Add to notes. */
function Answer() {
  const [state, setState] = useState<AnswerState | null>(null)
  const [note, setNote] = useState<{ text: string; error?: boolean } | null>(null)
  const [adding, setAdding] = useState(false)

  useEffect(() => {
    api.state().then((s) => s && setState(s))
    return api.onUpdate(setState)
  }, [])

  if (!state) return <div className="answer muted">Opening…</div>
  const done = state.status === 'done'
  return (
    <div className="answer">
      <img className="problem" src={state.problem} alt="The snipped problem" />
      <div className="solution">
        {state.status === 'thinking' && <p className="muted">Claude is working it out…</p>}
        {state.status === 'error' && <p className="error">{state.error}</p>}
        {state.text && <Markdown text={state.text} />}
      </div>
      <footer>
        {note && <span className={note.error ? 'error' : 'muted'}>{note.text}</span>}
        <span className="spacer" />
        <button
          disabled={!done}
          onClick={async () => {
            await api.copy()
            setNote({ text: 'Copied (Markdown with LaTeX).' })
          }}
        >
          Copy
        </button>
        <button
          className="primary"
          disabled={!done || adding}
          title="Add the problem and this solution at the bottom of the page open in Quill"
          onClick={async () => {
            setAdding(true)
            setNote(null)
            const result = await api.addToNotes()
            setAdding(false)
            setNote(result.ok ? { text: 'Added to your page.' } : { text: result.error, error: true })
          }}
        >
          {adding ? 'Adding…' : 'Add to notes'}
        </button>
      </footer>
    </div>
  )
}

/** Hidden: draws a solution so main can take a picture of it for the page. */
function Render() {
  const [text, setText] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api.renderText().then(setText)
  }, [])

  useEffect(() => {
    if (text === null) return
    let cancelled = false
    // Wait for KaTeX's fonts and a couple of frames, so the height is the final one.
    document.fonts.ready.then(() =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (!cancelled) api.rendered(ref.current?.getBoundingClientRect().height ?? 400)
        }),
      ),
    )
    return () => {
      cancelled = true
    }
  }, [text])

  return (
    <div ref={ref} className="render">
      <div className="render-title">Solution (Claude)</div>
      {text !== null && <Markdown text={text} />}
    </div>
  )
}

const View = api.mode === 'answer' ? Answer : api.mode === 'render' ? Render : Select
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <View />
  </StrictMode>,
)
