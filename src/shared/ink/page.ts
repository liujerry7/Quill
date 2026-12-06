// Running a whole Ink page.
//
// A page is lines plus arrows. Lines with no arrows are free: each runs once the names
// it uses are ready (spreadsheet order), and each name is set once. Lines joined by
// arrows form a flow, which runs step by step and may set a name again (n = n − 1).
// To the rest of the page a flow is one unit; free lines that read its names wait for it.
//
// Free values are computed lazily with memoization, which gives dependency order for
// free; side effects (print, flows) then run in reading order, top to bottom, each
// forcing whatever it depends on first.

import { InkSyntaxError } from './lexer.ts'
import { freeNames, parseLine, type Expr, type Statement } from './parser.ts'
import {
  Budget,
  evaluate,
  format,
  InkError,
  kind,
  makeBuiltins,
  MAX_DEPTH,
  type Env,
  type InkFn,
  type Value,
} from './runtime.ts'

export interface InkLine {
  id: string
  /** The line as read from the ink (or typed). */
  text: string
  /** Position on the page; only reading order (y, then x) matters. */
  x: number
  y: number
}

export interface InkArrow {
  from: string
  to: string
  /** ✓ or ✗ beside an arrow leaving a ? line. */
  mark?: 'yes' | 'no'
}

export interface InkPage {
  lines: InkLine[]
  arrows: InkArrow[]
}

/** What Quill writes back beside a line. */
export interface LineNote {
  value?: string
  error?: string
}

export interface OutputLine {
  lineId: string
  text: string
}

export interface RunResult {
  notes: Record<string, LineNote>
  /** Everything printed, in the order it happened. */
  output: OutputLine[]
}

export interface RunOptions {
  /** Default 2000. */
  timeLimitMs?: number
}

export function runPage(page: InkPage, options: RunOptions = {}): RunResult {
  return new PageRun(page, options).run()
}

/** Thrown when a line can't run because something it depends on already failed (and was reported there). */
class Silent extends Error {}

interface Flow {
  lines: string[]
  entry: string | null
  /** Names this flow sets; they're visible to the page once it finishes. */
  assigns: Set<string>
  broken: boolean
  state: 'idle' | 'running' | 'done' | 'failed'
  finals: Map<string, Value>
}

type Def =
  | { kind: 'free'; id: string }
  | { kind: 'fn'; id: string }
  | { kind: 'flow'; flow: Flow }
  | { kind: 'unavailable' } // set on a line that didn't parse, or set in two places

const MAX_TRACE = 50

class PageRun {
  notes: Record<string, LineNote> = {}
  output: OutputLine[] = []
  budget: Budget
  builtins = makeBuiltins()

  ordered: InkLine[]
  stmts = new Map<string, Statement>()
  outs = new Map<string, InkArrow[]>()
  ins = new Map<string, InkArrow[]>()
  flowOf = new Map<string, Flow>()
  flows: Flow[] = []
  defs = new Map<string, Def>()

  memo = new Map<string, Value>()
  failed = new Set<string>()
  computing: string[] = []
  fnCache = new Map<string, InkFn>()
  globalEnv: Env = { get: (name) => this.getGlobal(name) }

  constructor(page: InkPage, options: RunOptions) {
    this.budget = new Budget(options.timeLimitMs ?? 2000)
    this.ordered = [...page.lines].sort((a, b) => a.y - b.y || a.x - b.x)
    const ids = new Set(this.ordered.map((l) => l.id))
    for (const a of page.arrows) {
      if (!ids.has(a.from) || !ids.has(a.to)) continue
      push(this.outs, a.from, a)
      push(this.ins, a.to, a)
    }
  }

  error(id: string, message: string): void {
    const note = (this.notes[id] ??= {})
    note.error ??= message
  }

  run(): RunResult {
    const unparsed = this.parseAll()
    this.findFlows()
    this.checkFreeLines()
    this.registerNames(unparsed)
    this.checkFunctionBodies()
    this.execute()
    return { notes: this.notes, output: this.output }
  }

  // ---- setup ----

  /** Parses every line. Returns names that unparseable lines appear to set, so their users stay quiet. */
  parseAll(): string[] {
    const guessed: string[] = []
    for (const line of this.ordered) {
      try {
        const stmt = parseLine(line.text)
        if (stmt) this.stmts.set(line.id, stmt)
      } catch (e) {
        if (!(e instanceof InkSyntaxError)) throw e
        this.error(line.id, e.message)
        const m = /^\s*([\p{L}_][\p{L}\p{Nd}_]*)\s*(\([^)]*\))?\s*=/u.exec(line.text)
        if (m) guessed.push(m[1])
      }
    }
    return guessed
  }

  findFlows(): void {
    // Lines joined by arrows (in either direction) belong to the same flow.
    const parent = new Map<string, string>()
    const find = (x: string): string => {
      while (parent.get(x) !== x) x = parent.get(x) as string
      return x
    }
    for (const list of this.outs.values()) {
      for (const a of list) {
        if (!parent.has(a.from)) parent.set(a.from, a.from)
        if (!parent.has(a.to)) parent.set(a.to, a.to)
        parent.set(find(a.from), find(a.to))
      }
    }
    const groups = new Map<string, string[]>()
    for (const line of this.ordered) {
      if (parent.has(line.id)) push(groups, find(line.id), line.id)
    }

    for (const lines of groups.values()) {
      const flow: Flow = { lines, entry: null, assigns: new Set(), broken: false, state: 'idle', finals: new Map() }
      this.flows.push(flow)
      for (const id of lines) this.flowOf.set(id, flow)

      const entries = lines.filter((id) => !this.ins.has(id))
      if (entries.length === 1) {
        flow.entry = entries[0]
      } else {
        flow.broken = true
        if (entries.length === 0) this.error(lines[0], 'This flow has no first step: every line has an arrow coming in')
        for (const id of entries) this.error(id, 'A flow needs exactly one first step (a line with no arrow coming in)')
      }

      for (const id of lines) {
        const stmt = this.stmts.get(id)
        const outs = this.outs.get(id) ?? []
        if (!stmt) {
          flow.broken = true
          this.error(id, 'This step is empty')
          continue
        }
        if (stmt.k === 'fn') {
          flow.broken = true
          this.error(id, 'Functions are free lines. Remove the arrows from this one')
        } else if (stmt.k === 'branch') {
          const yes = outs.filter((a) => a.mark === 'yes').length
          const no = outs.filter((a) => a.mark === 'no').length
          const plain = outs.length - yes - no
          if (outs.length === 0) {
            flow.broken = true
            this.error(id, 'Draw arrows out of this ?: one marked ✓, and one marked ✗ if you need it')
          } else if (yes > 1 || no > 1 || plain > 1 || (plain === 1 && yes === 1)) {
            flow.broken = true
            this.error(id, 'Mark the arrows leaving this ? with ✓ and ✗')
          }
        } else {
          if (outs.length > 1) {
            flow.broken = true
            this.error(id, 'Only a line ending in ? can have more than one arrow leaving it')
          }
          if (stmt.k === 'assign') flow.assigns.add(stmt.name)
        }
      }
    }
  }

  checkFreeLines(): void {
    for (const line of this.ordered) {
      const stmt = this.stmts.get(line.id)
      if (stmt?.k === 'branch' && !this.flowOf.has(line.id)) {
        this.error(line.id, 'A line ending in ? needs arrows leaving it: one marked ✓, one marked ✗')
      }
    }
  }

  registerNames(unparsed: string[]): void {
    const sites = new Map<string, string[]>()
    const add = (name: string, def: Def, ids: string[]): void => {
      if (this.builtins.has(name)) {
        for (const id of ids) this.error(id, `${name} is a built-in name. Pick another`)
        this.defs.set(name, { kind: 'unavailable' })
        return
      }
      if (this.defs.has(name)) {
        const all = [...(sites.get(name) ?? []), ...ids]
        for (const id of all) this.error(id, `${name} is set in more than one place`)
        sites.set(name, all)
        this.defs.set(name, { kind: 'unavailable' })
        return
      }
      this.defs.set(name, def)
      sites.set(name, ids)
    }

    const flowsDone = new Set<Flow>()
    for (const line of this.ordered) {
      const stmt = this.stmts.get(line.id)
      const flow = this.flowOf.get(line.id)
      if (flow) {
        if (flowsDone.has(flow)) continue
        flowsDone.add(flow)
        for (const name of flow.assigns) {
          const ids = flow.lines.filter((id) => {
            const s = this.stmts.get(id)
            return s?.k === 'assign' && s.name === name
          })
          add(name, { kind: 'flow', flow }, ids)
        }
      } else if (stmt?.k === 'assign') {
        add(stmt.name, { kind: 'free', id: line.id }, [line.id])
      } else if (stmt?.k === 'fn') {
        add(stmt.name, { kind: 'fn', id: line.id }, [line.id])
      }
    }
    for (const name of unparsed) {
      if (!this.defs.has(name)) this.defs.set(name, { kind: 'unavailable' })
    }
  }

  /** A function might never be called, so check the names in its body up front. */
  checkFunctionBodies(): void {
    for (const line of this.ordered) {
      const stmt = this.stmts.get(line.id)
      if (stmt?.k !== 'fn') continue
      for (const name of freeNames(stmt.body, new Set(stmt.params))) {
        if (!this.defs.has(name) && !this.builtins.has(name)) {
          this.error(line.id, this.missingMessage(name))
          break
        }
      }
    }
  }

  // ---- running ----

  execute(): void {
    for (const line of this.ordered) {
      const stmt = this.stmts.get(line.id)
      if (!stmt) continue
      const id = line.id
      const flow = this.flowOf.get(id)
      try {
        if (flow) {
          if (flow.entry === id) this.runFlow(flow)
          continue
        }
        switch (stmt.k) {
          case 'assign':
            this.getGlobal(stmt.name)
            break
          case 'question':
            this.note(id).value = format(this.getGlobal(stmt.name))
            break
          case 'print': {
            const text = this.printText(stmt.args, this.globalEnv)
            this.output.push({ lineId: id, text })
            this.note(id).value = text
            break
          }
        }
      } catch (e) {
        this.report(e, id)
      }
    }
  }

  note(id: string): LineNote {
    return (this.notes[id] ??= {})
  }

  /** Records an error on a line; Silent errors were already reported where they started. */
  report(e: unknown, id: string): void {
    if (e instanceof Silent) return
    if (e instanceof InkError) return this.error(id, e.message)
    if (e instanceof RangeError) return this.error(id, 'Too many calls inside calls')
    throw e
  }

  printText(args: Expr[], env: Env): string {
    return args.map((a) => format(evaluate(a, env, this.budget))).join(' ')
  }

  getGlobal(name: string): Value {
    const def = this.defs.get(name)
    if (!def) {
      const builtin = this.builtins.get(name)
      if (builtin !== undefined) return builtin
      throw new InkError(this.missingMessage(name))
    }
    switch (def.kind) {
      case 'unavailable':
        throw new Silent()
      case 'fn':
        return this.fnValue(name, def.id)
      case 'free':
        return this.computeFree(name, def.id)
      case 'flow': {
        this.runFlow(def.flow)
        const v = def.flow.finals.get(name)
        if (v === undefined) throw new InkError(`The flow finished without setting ${name}`)
        return v
      }
    }
  }

  computeFree(name: string, id: string): Value {
    const known = this.memo.get(name)
    if (known !== undefined) return known
    if (this.failed.has(name)) throw new Silent()

    const at = this.computing.indexOf(name)
    if (at >= 0) {
      const loop = this.computing.slice(at)
      const message = `These lines depend on each other in a circle: ${[...loop, name].join(' → ')}`
      for (const n of loop) {
        const d = this.defs.get(n)
        if (d?.kind === 'free') this.error(d.id, message)
      }
      throw new Silent()
    }

    const stmt = this.stmts.get(id)
    if (stmt?.k !== 'assign') throw new Silent()
    this.computing.push(name)
    try {
      const v = evaluate(stmt.expr, this.globalEnv, this.budget)
      this.memo.set(name, v)
      return v
    } catch (e) {
      this.failed.add(name)
      this.report(e, id)
      throw new Silent()
    } finally {
      this.computing.pop()
    }
  }

  fnValue(name: string, id: string): InkFn {
    const cached = this.fnCache.get(name)
    if (cached) return cached
    const stmt = this.stmts.get(id)
    if (stmt?.k !== 'fn') throw new Silent()
    const { params, body } = stmt
    const budget = this.budget
    const globalEnv = this.globalEnv
    const fn: InkFn = {
      kind: 'fn',
      name,
      arity: params.length,
      call: (args) => {
        if (budget.depth >= MAX_DEPTH) throw new InkError(`${name} called itself too many times without stopping`)
        budget.depth++
        try {
          const local = new Map(params.map((p, i) => [p, args[i]]))
          return evaluate(body, { get: (n) => (local.has(n) ? (local.get(n) as Value) : globalEnv.get(n)) }, budget)
        } finally {
          budget.depth--
        }
      },
    }
    this.fnCache.set(name, fn)
    return fn
  }

  runFlow(flow: Flow): void {
    if (flow.state === 'done') return
    if (flow.state === 'failed' || flow.broken || !flow.entry) throw new Silent()
    if (flow.state === 'running') {
      this.error(flow.entry, 'This flow uses a value that depends on the flow itself')
      flow.state = 'failed'
      throw new Silent()
    }

    flow.state = 'running'
    const locals = new Map<string, Value>()
    const traces = new Map<string, { values: string[]; sep: string }>()
    const trace = (id: string, value: string, sep: string): void => {
      const t = traces.get(id) ?? { values: [], sep }
      if (t.values.length < MAX_TRACE) t.values.push(value)
      else if (t.values.length === MAX_TRACE) t.values.push('…')
      traces.set(id, t)
    }
    const env: Env = {
      get: (name) => {
        const v = locals.get(name)
        if (v !== undefined) return v
        if (flow.assigns.has(name)) throw new InkError(`${name} is used before this flow sets it`)
        return this.getGlobal(name)
      },
    }

    let cur: string | null = flow.entry
    try {
      while (cur !== null) {
        const id: string = cur
        const stmt = this.stmts.get(id) as Statement
        let next: string | null = this.outs.get(id)?.[0]?.to ?? null
        try {
          this.budget.tick()
          switch (stmt.k) {
            case 'assign':
              locals.set(stmt.name, evaluate(stmt.expr, env, this.budget))
              break
            case 'question':
              trace(id, format(env.get(stmt.name)), ', ')
              break
            case 'print': {
              const text = this.printText(stmt.args, env)
              this.output.push({ lineId: id, text })
              trace(id, text, ' · ')
              break
            }
            case 'branch': {
              const c = evaluate(stmt.cond, env, this.budget)
              if (typeof c !== 'boolean') throw new InkError(`The condition before ? must be yes or no, not ${kind(c)}`)
              const outs = this.outs.get(id) ?? []
              const yes = outs.find((a) => a.mark === 'yes') ?? outs.find((a) => !a.mark)
              const no = outs.find((a) => a.mark === 'no')
              next = (c ? yes : no)?.to ?? null // no ✗ arrow: the flow ends here
              break
            }
          }
        } catch (e) {
          this.report(e, id)
          throw new Silent()
        }
        cur = next
      }
      flow.finals = locals
      flow.state = 'done'
    } catch (e) {
      flow.state = 'failed'
      throw e
    } finally {
      for (const [id, t] of traces) this.note(id).value = t.values.join(t.sep)
    }
  }

  missingMessage(name: string): string {
    const candidates = [...this.defs.keys(), ...this.builtins.keys()]
    const limit = name.length > 3 ? 2 : 1
    let best: string | null = null
    let bestDistance = Infinity
    for (const c of candidates) {
      const d = editDistance(name, c)
      if (d <= limit && d < bestDistance) {
        best = c
        bestDistance = d
      }
    }
    return best ? `${name} is never set. Did you mean ${best}?` : `${name} is never set`
  }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const temp = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = temp
    }
  }
  return row[b.length]
}
