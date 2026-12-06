import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseInkText, runPage, type RunOptions, type RunResult } from './index.ts'

const run = (src: string, options?: RunOptions): RunResult => runPage(parseInkText(src), options)
const output = (src: string): string[] => run(src).output.map((o) => o.text)
const valueAt = (r: RunResult, line: number): string | undefined => r.notes[String(line)]?.value
const errorAt = (r: RunResult, line: number): string | undefined => r.notes[String(line)]?.error
const errorLines = (r: RunResult): number[] =>
  Object.entries(r.notes)
    .filter(([, n]) => n.error)
    .map(([id]) => Number(id))
    .sort((a, b) => a - b)

/** The value of one expression, via a question line. */
function calc(expr: string, setup = ''): string | undefined {
  const lines = setup ? setup.split('\n') : []
  const r = run([...lines, `v = ${expr}`, 'v ='].join('\n'))
  assert.deepEqual(errorLines(r), [], JSON.stringify(r.notes))
  return valueAt(r, lines.length + 2)
}

describe('math', () => {
  it('follows the usual precedence', () => {
    assert.equal(calc('1 + 2 × 3'), '7')
    assert.equal(calc('(1 + 2) × 3'), '9')
    assert.equal(calc('2 × 3^2'), '18')
    assert.equal(calc('-2^2'), '-4')
  })
  it('reads handwriting symbols', () => {
    assert.equal(calc('5 − 8'), '-3')
    assert.equal(calc('6 · 7'), '42')
    assert.equal(calc('7 ÷ 2'), '3.5')
    assert.equal(calc('√16 + 1'), '5')
    assert.equal(calc('r²', 'r = 5'), '25')
  })
  it('multiplies implicitly after a number or π', () => {
    assert.equal(calc('2r', 'r = 5'), '10')
    assert.equal(calc('2(r + 1)', 'r = 5'), '12')
    assert.equal(calc('round(π r²)', 'r = 5'), '79')
  })
  it('shows tidy decimals', () => {
    assert.equal(calc('0.1 + 0.2'), '0.3')
  })
  it('has a mathematical mod', () => {
    assert.equal(calc('7 mod 3'), '1')
    assert.equal(calc('-1 mod 3'), '2')
  })
})

describe('= and comparison', () => {
  it('compares with any = after the first', () => {
    assert.equal(calc('3 = 3'), 'yes')
    assert.equal(calc('2 ≠ 3'), 'yes')
    assert.equal(calc('1 < 2 and 2 < 1'), 'no')
    assert.equal(calc('not (1 > 2)'), 'yes')
  })
  it('chains ? :', () => {
    const grade = 'score ≥ 90 ? "A" : score ≥ 80 ? "B" : "C"'
    assert.equal(calc(grade, 'score = 84'), 'B')
    assert.equal(calc(grade, 'score = 95'), 'A')
    assert.equal(calc(grade, 'score = 10'), 'C')
  })
})

describe('lists, ranges and * apply across', () => {
  const fns = 'square(n) = n × n\narea(w, h) = w × h ÷ 2'
  it('makes ranges', () => {
    assert.equal(calc('1..5'), '[1, 2, 3, 4, 5]')
    assert.equal(calc('3..1'), '[3, 2, 1]')
    assert.equal(calc('sum(1..100)'), '5050')
    assert.equal(calc('1..n+1', 'n = 2'), '[1, 2, 3]')
  })
  it('applies a function across a list', () => {
    assert.equal(calc('square * 1..5', fns), '[1, 4, 9, 16, 25]')
    assert.equal(calc('1..3 * square', fns), '[1, 4, 9]')
    assert.equal(calc('round * [1.4, 2.6]'), '[1, 3]')
  })
  it('fills _ with each item', () => {
    assert.equal(calc('area(_, 4) * 1..3', fns), '[2, 4, 6]')
  })
  it('multiplies each item by a number', () => {
    assert.equal(calc('[1, 2, 3] * 10'), '[10, 20, 30]')
  })
  it('still multiplies a call result', () => {
    assert.equal(calc('square(3) * 2', fns), '18')
  })
  it('asks for _ when a function takes two inputs', () => {
    const r = run(`${fns}\nv = area * 1..3`)
    assert.match(errorAt(r, 3) ?? '', /mark which one/)
  })
})

describe('functions', () => {
  it('can call themselves', () => {
    assert.equal(calc('factorial(10)', 'factorial(n) = n ≤ 1 ? 1 : n × factorial(n − 1)'), '3628800')
  })
  it('stop runaway recursion', () => {
    const r = run('f(n) = f(n + 1)\nv = f(1)')
    assert.match(errorAt(r, 2) ?? '', /too many times/)
  })
  it('check names in their body even when never called', () => {
    const r = run('total = 1\nf(x) = x + tota1')
    assert.match(errorAt(r, 2) ?? '', /Did you mean total/)
  })
  it('report the wrong number of inputs', () => {
    const r = run('square(n) = n × n\nv = square(2, 3)')
    assert.match(errorAt(r, 2) ?? '', /takes 1 input, not 2/)
  })
})

describe('free lines', () => {
  it('run in dependency order, wherever they are written', () => {
    const r = run('total = price + tax\ntax = price × 0.08\nprice = 20\ntotal =')
    assert.equal(valueAt(r, 4), '21.6')
  })
  it('flag a name set twice', () => {
    const r = run('x = 1\nx = 2\nx =')
    assert.deepEqual(errorLines(r), [1, 2])
    assert.equal(valueAt(r, 3), undefined)
  })
  it('flag a circle of lines', () => {
    const r = run('a = b + 1\nb = a − 1')
    assert.deepEqual(errorLines(r), [1, 2])
    assert.match(errorAt(r, 1) ?? '', /circle/)
  })
  it('suggest a near-miss name', () => {
    const r = run('total = 5\ny = tota1 + 1')
    assert.match(errorAt(r, 2) ?? '', /tota1 is never set. Did you mean total\?/)
  })
  it('explain mixing text and numbers', () => {
    const r = run('v = "total" + 3')
    assert.match(errorAt(r, 1) ?? '', /Can't add text and a number/)
  })
  it('keep running around a line that does not parse', () => {
    const r = run('a = (1 +\nb = 2\nb =\nc = a + 1\nc =')
    assert.deepEqual(errorLines(r), [1]) // c depends on a, but only line 1 is marked
    assert.equal(valueAt(r, 3), '2')
    assert.equal(valueAt(r, 5), undefined)
  })
  it('need arrows for a ? line', () => {
    const r = run('x = 1\nx > 0 ?')
    assert.match(errorAt(r, 2) ?? '', /needs arrows/)
  })
  it('reject a built-in name', () => {
    const r = run('sum = 3')
    assert.match(errorAt(r, 1) ?? '', /built-in/)
  })
})

const WORKED_EXAMPLE = `
square(n) = n × n
squares = square * 1..5
total = sum(squares)
total =
print "total is", total

@start n = 3
-> @loop n > 0 ?
-> print n
-> @dec n = n − 1
@dec -> @loop
@loop -no-> @done
@done print "liftoff"
n =
`

describe('flows', () => {
  it('run the worked example from the spec', () => {
    const r = run(WORKED_EXAMPLE)
    assert.deepEqual(errorLines(r), [])
    assert.deepEqual(
      r.output.map((o) => o.text),
      ['total is 55', '3', '2', '1', 'liftoff'],
    )
    assert.equal(valueAt(r, 5), '55')
    assert.equal(valueAt(r, 10), '3 · 2 · 1')
    assert.equal(valueAt(r, 15), '0') // the flow's final n is visible to the page
  })
  it('end when a ? fails and has no ✗ arrow', () => {
    assert.deepEqual(output('@a n = 0\n-> n > 0 ?\n-> print "positive"\nprint "after"'), ['after'])
  })
  it('show every value a question sees', () => {
    const r = run('@a n = 3\n-> @l n > 0 ?\n-> n =\n-> @d n = n − 1\n@d -> @l')
    assert.equal(valueAt(r, 3), '3, 2, 1')
  })
  it('run before the free lines that read their names', () => {
    const src = 'print "final", n\n@s n = 3\n-> @l n > 0 ?\n-> print n\n-> @d n = n − 1\n@d -> @l'
    assert.deepEqual(output(src), ['3', '2', '1', 'final 0'])
  })
  it('stop a loop with no way out', () => {
    const r = run('@a n = 1\n-> @b n = n + 1\n@b -> @b', { timeLimitMs: 50 })
    assert.match(errorAt(r, 2) ?? '', /Ran longer than/)
  })
  it('need exactly one first step', () => {
    const r = run('@a x = 1\n@b y = 2\n@c print x\n@a -> @c\n@b -> @c')
    assert.deepEqual(errorLines(r), [1, 2])
  })
  it('report a name used before the flow sets it', () => {
    const r = run('@a print n\n-> n = 1')
    assert.match(errorAt(r, 1) ?? '', /used before this flow sets it/)
  })
  it('do not allow functions as steps', () => {
    const r = run('@a x = 1\n-> f(y) = y')
    assert.match(errorAt(r, 2) ?? '', /free lines/)
  })
  it('flag a name set by a flow and a free line', () => {
    const r = run('n = 5\n@a n = 1\n-> print n')
    assert.deepEqual(errorLines(r), [1, 2])
  })
})
