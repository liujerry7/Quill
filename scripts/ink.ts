// Run an Ink page written in the typed text format:  npm run ink -- examples/countdown.ink
// Prints the page with the values and errors Quill would draw beside each line, then the output.

import { readFileSync } from 'node:fs'
import { parseInkText, runPage } from '../src/shared/ink/index.ts'

const file = process.argv[2]
if (!file) {
  console.error('usage: npm run ink -- <page.ink>')
  process.exit(2)
}

const tty = process.stdout.isTTY
const paint = (code: string) => (s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s)
const green = paint('32')
const red = paint('31')
const dim = paint('2')
const bold = paint('1')

const src = readFileSync(file, 'utf8')
let result
try {
  result = runPage(parseInkText(src))
} catch (e) {
  console.error(red((e as Error).message))
  process.exit(2)
}

const rows = src.replace(/\s+$/, '').split(/\r?\n/)
const width = Math.min(52, Math.max(0, ...rows.map((r) => r.length))) + 3
rows.forEach((text, i) => {
  const note = result.notes[String(i + 1)]
  const head = `${dim(String(i + 1).padStart(3))}  `
  const body = text.padEnd(width)
  if (note?.value !== undefined) console.log(head + body + green(`→ ${note.value}`))
  else if (note?.error) console.log(head + body + red(`✗ ${note.error}`))
  else console.log(head + text)
  if (note?.value !== undefined && note.error) console.log(' '.repeat(5 + width) + red(`✗ ${note.error}`))
})

console.log(`\n${bold('output')}`)
if (result.output.length === 0) console.log(dim('  (nothing printed)'))
for (const o of result.output) console.log(`  ${o.text}`)

const errors = Object.values(result.notes).filter((n) => n.error).length
if (errors) console.log(red(`\n${errors} line${errors === 1 ? '' : 's'} with errors`))
process.exit(errors ? 1 : 0)
