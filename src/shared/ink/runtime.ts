// Ink runtime: values, operators and built-ins, and evaluating one expression.

import type { Expr } from './parser.ts'

export interface InkFn {
  kind: 'fn'
  name: string
  /** Number of inputs, or -1 for built-ins that take any number (min, max). */
  arity: number
  call: (args: Value[]) => Value
}

export type Value = number | string | boolean | Value[] | InkFn

/** A mistake in the program, reported on the line where it happened. */
export class InkError extends Error {}

/** Limits that keep a page from hanging Quill: a time budget and a call-depth cap. */
export class Budget {
  limitMs: number
  deadline: number
  steps = 0
  depth = 0
  constructor(limitMs: number) {
    this.limitMs = limitMs
    this.deadline = Date.now() + limitMs
  }
  tick(): void {
    if (++this.steps % 256 === 0 && Date.now() > this.deadline) {
      throw new InkError(`Ran longer than ${this.limitMs / 1000} seconds. Is there a loop with no way out?`)
    }
  }
}

export interface Env {
  get(name: string): Value
}

export const MAX_DEPTH = 800
const MAX_RANGE = 1_000_000

export function isFn(v: Value): v is InkFn {
  return typeof v === 'object' && !Array.isArray(v)
}

/** "a number", "text", ... for error messages. */
export function kind(v: Value): string {
  if (typeof v === 'number') return 'a number'
  if (typeof v === 'string') return 'text'
  if (typeof v === 'boolean') return 'yes/no'
  if (Array.isArray(v)) return 'a list'
  return 'a function'
}

/** How a value is written back onto the page. */
export function format(v: Value, nested = false): string {
  if (typeof v === 'number') return formatNumber(v)
  if (typeof v === 'string') return nested ? JSON.stringify(v) : v
  if (typeof v === 'boolean') return v ? 'yes' : 'no'
  if (Array.isArray(v)) return `[${v.map((x) => format(x, true)).join(', ')}]`
  return `${v.name} (function)`
}

function formatNumber(n: number): string {
  if (!Number.isFinite(n) || Number.isInteger(n)) return String(n)
  return String(Number(n.toPrecision(12))) // 0.1 + 0.2 shows as 0.3
}

const SHOWN: Record<string, string> = { '*': '×', '/': '÷', '-': '−', '<=': '≤', '>=': '≥', '!=': '≠' }
const shown = (op: string): string => SHOWN[op] ?? op

export function evaluate(e: Expr, env: Env, budget: Budget): Value {
  switch (e.k) {
    case 'num':
    case 'str':
    case 'bool':
      return e.v
    case 'name':
      return env.get(e.name)
    case 'hole':
      throw new InkError('_ only marks a slot inside a call, like area(_, 4)')
    case 'list':
      return e.items.map((x) => evaluate(x, env, budget))
    case 'range':
      return range(evaluate(e.from, env, budget), evaluate(e.to, env, budget))
    case 'unary':
      return unary(e.op, evaluate(e.arg, env, budget))
    case 'if': {
      const c = evaluate(e.cond, env, budget)
      if (typeof c !== 'boolean') throw new InkError(`The condition before ? must be yes or no, not ${kind(c)}`)
      return evaluate(c ? e.then : e.else, env, budget)
    }
    case 'bin': {
      if (e.op === 'and' || e.op === 'or') {
        const a = truth(evaluate(e.left, env, budget), e.op)
        if (e.op === 'and' ? !a : a) return a // short-circuit
        return truth(evaluate(e.right, env, budget), e.op)
      }
      return binary(e.op, evaluate(e.left, env, budget), evaluate(e.right, env, budget), budget)
    }
    case 'call':
      return call(e.callee, e.args, env, budget)
  }
}

function truth(v: Value, op: string): boolean {
  if (typeof v !== 'boolean') throw new InkError(`${op} needs yes/no on both sides, not ${kind(v)}`)
  return v
}

function num(v: Value, op: string): number {
  if (typeof v !== 'number') throw new InkError(`${shown(op)} needs numbers, not ${kind(v)}`)
  return v
}

function unary(op: '-' | 'not' | '√', v: Value): Value {
  if (op === 'not') return !truth(v, 'not')
  const n = num(v, op)
  if (op === '-') return -n
  if (n < 0) throw new InkError(`Can't take the square root of a negative number (${formatNumber(n)})`)
  return Math.sqrt(n)
}

function binary(op: string, a: Value, b: Value, budget: Budget): Value {
  switch (op) {
    case '+':
      if (typeof a === 'number' && typeof b === 'number') return a + b
      if (typeof a === 'string' && typeof b === 'string') return a + b
      throw new InkError(
        `Can't add ${kind(a)} and ${kind(b)}` +
          (typeof a === 'string' || typeof b === 'string' ? '. To show them together, use  print a, b' : ''),
      )
    case '-':
      return num(a, op) - num(b, op)
    case '*':
      return multiply(a, b, budget)
    case '/': {
      const d = num(b, op)
      if (d === 0) throw new InkError("Can't divide by zero")
      return num(a, op) / d
    }
    case 'mod': {
      const x = num(a, op)
      const m = num(b, op)
      if (m === 0) throw new InkError("Can't take mod 0")
      return x - m * Math.floor(x / m)
    }
    case '^':
      return num(a, op) ** num(b, op)
    case '<':
    case '>':
    case '<=':
    case '>=':
      return compare(op, a, b)
    case '=':
      return equal(a, b)
    case '!=':
      return !equal(a, b)
  }
  throw new InkError(`Unknown operator ${op}`)
}

// * applies across: with a list on one side, the other side is applied to each item.
function multiply(a: Value, b: Value, budget: Budget): Value {
  if (typeof a === 'number' && typeof b === 'number') return a * b
  if (isFn(a) && Array.isArray(b)) return mapFn(a, b, budget)
  if (Array.isArray(a) && isFn(b)) return mapFn(b, a, budget)
  if (Array.isArray(a) && typeof b === 'number') return a.map((x) => multiply(x, b, budget))
  if (typeof a === 'number' && Array.isArray(b)) return b.map((x) => multiply(a, x, budget))
  const f = isFn(a) ? a : isFn(b) ? b : null
  if (f) throw new InkError(`${f.name} * … needs a list or range on the other side, like ${f.name} * 1..5`)
  throw new InkError(`Can't multiply ${kind(a)} by ${kind(b)}`)
}

function mapFn(f: InkFn, items: Value[], budget: Budget): Value[] {
  if (f.arity !== 1 && f.arity !== -1) {
    throw new InkError(
      `${f.name} takes ${f.arity} inputs, so mark which one each item fills with _, like ${f.name}(_, 4) * list`,
    )
  }
  return items.map((x) => {
    budget.tick()
    return f.call([x])
  })
}

function compare(op: string, a: Value, b: Value): boolean {
  const ok = (typeof a === 'number' && typeof b === 'number') || (typeof a === 'string' && typeof b === 'string')
  if (!ok) throw new InkError(`Can't compare ${kind(a)} with ${kind(b)} using ${shown(op)}`)
  const x = a as number | string
  const y = b as number | string
  if (op === '<') return x < y
  if (op === '>') return x > y
  if (op === '<=') return x <= y
  return x >= y
}

function equal(a: Value, b: Value): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => equal(x, b[i]))
  return a === b
}

function range(a: Value, b: Value): Value[] {
  const from = num(a, '..')
  const to = num(b, '..')
  if (!Number.isInteger(from) || !Number.isInteger(to)) throw new InkError('A range needs whole numbers, like 1..10')
  if (Math.abs(to - from) >= MAX_RANGE) throw new InkError(`That range is too long (over ${MAX_RANGE} items)`)
  const step = to >= from ? 1 : -1
  const out: number[] = []
  for (let n = from; n !== to + step; n += step) out.push(n)
  return out
}

function call(callee: string, argExprs: Expr[], env: Env, budget: Budget): Value {
  const f = env.get(callee)
  if (!isFn(f)) throw new InkError(`${callee} is ${kind(f)}, not a function`)
  const args = argExprs.map((a) => (a.k === 'hole' ? null : evaluate(a, env, budget)))
  if (f.arity >= 0 && args.length !== f.arity) {
    throw new InkError(`${f.name} takes ${f.arity} input${f.arity === 1 ? '' : 's'}, not ${args.length}`)
  }
  const holes = args.filter((a) => a === null).length
  if (holes > 0) {
    // area(_, 4) is a new one-input function: each item fills the blank.
    return {
      kind: 'fn',
      name: f.name,
      arity: holes,
      call: (fill) => {
        let k = 0
        return f.call(args.map((a) => (a === null ? fill[k++] : a)))
      },
    }
  }
  budget.tick()
  return f.call(args as Value[])
}

export const BUILTIN_NAMES = ['sum', 'count', 'min', 'max', 'round', 'abs', 'first', 'last', 'π', 'pi']

export function makeBuiltins(): Map<string, Value> {
  const m = new Map<string, Value>()
  const fn = (name: string, arity: number, body: (args: Value[]) => Value): void => {
    m.set(name, { kind: 'fn', name, arity, call: body })
  }
  const list = (name: string, v: Value): Value[] => {
    if (!Array.isArray(v)) throw new InkError(`${name} needs a list, not ${kind(v)}`)
    return v
  }
  const nums = (name: string, vs: Value[]): number[] =>
    vs.map((x) => {
      if (typeof x !== 'number') throw new InkError(`${name} needs numbers, but the list has ${kind(x)}`)
      return x
    })
  const nonEmpty = (name: string, v: Value): Value[] => {
    const xs = list(name, v)
    if (xs.length === 0) throw new InkError(`${name} of an empty list`)
    return xs
  }
  const number = (name: string, v: Value): number => {
    if (typeof v !== 'number') throw new InkError(`${name} needs a number, not ${kind(v)}`)
    return v
  }

  fn('sum', 1, ([v]) => nums('sum', list('sum', v)).reduce((s, x) => s + x, 0))
  fn('count', 1, ([v]) => (typeof v === 'string' ? v.length : list('count', v).length))
  for (const [name, pick] of [['min', Math.min], ['max', Math.max]] as const) {
    fn(name, -1, (args) => {
      // min(list) or min(a, b, c)
      const xs = nums(name, args.length === 1 && Array.isArray(args[0]) ? args[0] : args)
      if (xs.length === 0) throw new InkError(`${name} of an empty list`)
      return pick(...xs)
    })
  }
  fn('round', 1, ([v]) => Math.round(number('round', v)))
  fn('abs', 1, ([v]) => Math.abs(number('abs', v)))
  fn('first', 1, ([v]) => nonEmpty('first', v)[0])
  fn('last', 1, ([v]) => nonEmpty('last', v).at(-1) as Value)
  m.set('π', Math.PI)
  m.set('pi', Math.PI)
  return m
}
