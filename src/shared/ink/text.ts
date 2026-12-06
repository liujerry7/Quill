// A typed stand-in for an ink page, for tests and the command-line runner.
//
//   total = price + tax          a line; its id is its line number in the file
//   @loop n > 0 ?                @label names a line so arrows can point at it
//   -> print n                   arrow from the line above to this one
//   -no-> print "done"           the same, marked ✗ (also -yes->, -✓->, -✗->)
//   @dec -> @loop                an arrow between two labelled lines
//   // comment                   ignored
//
// Indentation is kept as the line's x position but means nothing to Ink.

import type { InkArrow, InkLine, InkPage } from './page.ts'

const LABEL = '[\\p{L}\\p{Nd}_]+'
// ->  or a marked arrow  -no->  -yes->  -✓->  -✗->
const ARROW = '-(?:(yes|no|✓|✗)-)?>'
const ARROW_LINE = new RegExp(`^@(${LABEL})\\s*${ARROW}\\s*@(${LABEL})$`, 'u')
const CHAIN = new RegExp(`^(?:${ARROW}|↓)\\s*`, 'u')
const LABEL_PREFIX = new RegExp(`^@(${LABEL})\\s+`, 'u')

function toMark(m: string | undefined): InkArrow['mark'] {
  if (m === 'yes' || m === '✓') return 'yes'
  if (m === 'no' || m === '✗') return 'no'
  return undefined
}

export function parseInkText(src: string): InkPage {
  const lines: InkLine[] = []
  const pending: { from: string; to: string; mark: InkArrow['mark']; lineNo: number }[] = []
  const labels = new Map<string, string>()
  let previous: string | null = null

  src.split(/\r?\n/).forEach((raw, i) => {
    const lineNo = i + 1
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('//')) return

    const arrow = ARROW_LINE.exec(trimmed)
    if (arrow) {
      pending.push({ from: '@' + arrow[1], to: '@' + arrow[3], mark: toMark(arrow[2]), lineNo })
      return
    }

    const id = String(lineNo)
    let rest = trimmed
    const chain = CHAIN.exec(rest)
    if (chain) {
      if (previous === null) throw new Error(`line ${lineNo}: an arrow needs a line above it to come from`)
      pending.push({ from: previous, to: id, mark: toMark(chain[1]), lineNo })
      rest = rest.slice(chain[0].length)
    }
    const label = LABEL_PREFIX.exec(rest)
    if (label) {
      if (labels.has(label[1])) throw new Error(`line ${lineNo}: the label @${label[1]} is used twice`)
      labels.set(label[1], id)
      rest = rest.slice(label[0].length)
    }
    lines.push({ id, text: rest, x: raw.length - raw.trimStart().length, y: i })
    previous = id
  })

  const resolve = (ref: string, lineNo: number): string => {
    if (!ref.startsWith('@')) return ref
    const id = labels.get(ref.slice(1))
    if (!id) throw new Error(`line ${lineNo}: no line is labelled ${ref}`)
    return id
  }
  const arrows: InkArrow[] = pending.map((p) => {
    const a: InkArrow = { from: resolve(p.from, p.lineNo), to: resolve(p.to, p.lineNo) }
    if (p.mark) a.mark = p.mark
    return a
  })
  return { lines, arrows }
}
