import 'katex/dist/katex.min.css'
import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkMath from 'remark-math'
import type { CheckMark, CheckResult } from '../../shared/read'
import { displayMath } from './mathMarkdown'
import type { CheckState } from './useCheckWork'

interface Props {
  text: string | null
  /** False once the transcript has been edited by hand: auto-read leaves it alone. */
  auto: boolean
  onEdit(md: string): void
  onReadNow(): void
  onClose(): void
  /** Claude's checks of the work on the page, newest first. */
  checks: CheckResult[]
  check: CheckState
  onRemoveCheck(checkId: string): void
}

/**
 * The transcript with the check's corrections under the lines they're about (any that match no
 * line go at the end). Only the preview shows them: the transcript itself, and what's saved to
 * Lifeline, stay as written.
 */
function annotate(text: string, marks: CheckMark[]): string {
  const wrong = marks.filter((m) => m.kind === 'wrong' && m.correction.trim())
  if (wrong.length === 0) return text
  const lines = text.split('\n')
  const key = (s: string) => s.replace(/\s+/g, ' ').trim()
  const after = new Map<number, string[]>()
  const loose: string[] = []
  for (const m of wrong) {
    const want = key(m.transcriptLine)
    const i = want ? lines.findIndex((l) => key(l) === want || (want.length > 3 && key(l).includes(want))) : -1
    if (i >= 0) after.set(i, [...(after.get(i) ?? []), m.correction])
    else loose.push(m.correction)
  }
  const out = lines.flatMap((line, i) => [line, ...(after.get(i) ?? []).map((c) => `\n> ❌ **Correction:** ${c}\n`)])
  if (loose.length > 0) out.push('', '---', '**Corrections**', '', ...loose.map((c) => `- ❌ ${c}`))
  return out.join('\n')
}

/**
 * Claude's transcription of the page: fix it by hand, preview it with math. Under the preview sit
 * the checks of the work on the page — the verdict, what went right and wrong, and the
 * walkthrough of a problem marked with a "?".
 */
export function TranscriptPanel({ text, auto, onEdit, onReadNow, onClose, checks, check, onRemoveCheck }: Props) {
  return (
    <aside className="transcript">
      <header>
        <span>Transcript</span>
        <button className="icon-button" onClick={onClose} aria-label="Hide transcript" title="Hide transcript">
          ×
        </button>
      </header>
      {!auto && (
        <p className="paused">
          You've edited this, so auto-read leaves it alone.{' '}
          <button className="link" onClick={onReadNow}>Read the page again</button> to replace it.
        </p>
      )}
      <textarea
        value={text ?? ''}
        onChange={(e) => onEdit(e.target.value)}
        placeholder="Write on the canvas; Quill reads it a few seconds after you pause. Fix anything Claude got wrong here."
        spellCheck
        disabled={text === null}
      />
      <div className="preview">
        <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
          {displayMath(annotate(text ?? '', checks.flatMap((c) => c.marks)))}
        </ReactMarkdown>

        {check.kind === 'checking' && (
          <p className="paused">Claude is working the problem out and checking each step. Calculus can take a minute or two.</p>
        )}
        {check.kind === 'error' && <p className="paused error-text">{check.message}</p>}
        {checks.map((c) => (
          <section key={c.id} className="check">
            <div className="check-head">
              <span className="muted small">Checked {new Date(c.checkedAt).toLocaleString()}</span>
              <button
                className="icon-button"
                onClick={() => onRemoveCheck(c.id)}
                title="Remove this check and its marks"
                aria-label="Remove this check"
              >
                ×
              </button>
            </div>
            <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
              {displayMath(c.markdown)}
            </ReactMarkdown>
          </section>
        ))}
      </div>
    </aside>
  )
}
