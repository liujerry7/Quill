// Ink parser: one line of text -> one statement. Every line is one of five kinds:
//   name = expr          assignment          f(x, y) = expr   function
//   expr ?               condition (flows)   print a, b       output
//   name =               question: Quill writes the value into the blank

import { InkSyntaxError, lex, type Token } from './lexer.ts'

export type Expr =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'name'; name: string }
  | { k: 'hole' }
  | { k: 'list'; items: Expr[] }
  | { k: 'range'; from: Expr; to: Expr }
  | { k: 'unary'; op: '-' | 'not' | '√'; arg: Expr }
  | { k: 'bin'; op: string; left: Expr; right: Expr }
  | { k: 'if'; cond: Expr; then: Expr; else: Expr }
  | { k: 'call'; callee: string; args: Expr[] }

export type Statement =
  | { k: 'assign'; name: string; expr: Expr }
  | { k: 'question'; name: string }
  | { k: 'fn'; name: string; params: string[]; body: Expr }
  | { k: 'branch'; cond: Expr }
  | { k: 'print'; args: Expr[] }

const KEYWORDS = new Set(['and', 'or', 'not', 'mod', 'yes', 'no', 'print'])
const COMPARE = new Set(['<', '>', '<=', '>=', '=', '!='])

/** Parse one line. Returns null for a line with nothing on it (blank, or only a comment). */
export function parseLine(text: string): Statement | null {
  const tokens = lex(text)
  if (tokens.length === 0) return null
  const first = tokens[0]
  const last = tokens[tokens.length - 1]
  const isOp = (t: Token | undefined, op: string): boolean => t?.kind === 'op' && t.text === op

  if (first.kind === 'name' && first.text === 'print') {
    const p = new Parser(tokens.slice(1), first.pos)
    if (p.atEnd()) throw new InkSyntaxError('print needs something to show', first.pos)
    const args = [p.parseExpr()]
    while (p.isOp(',')) {
      p.next()
      args.push(p.parseExpr())
    }
    p.finish()
    return { k: 'print', args }
  }

  if (isOp(last, '?')) {
    // On a line ending in ?, every = compares.
    if (tokens.length === 1) throw new InkSyntaxError('Write a condition before the ?', last.pos)
    const p = new Parser(tokens.slice(0, -1), first.pos)
    const cond = p.parseExpr()
    p.finish()
    return { k: 'branch', cond }
  }

  if (first.kind === 'name' && isOp(tokens[1], '(')) {
    const fn = parseFunction(tokens)
    if (fn) return fn
  }

  if (first.kind === 'name' && isOp(tokens[1], '=')) {
    // The first = assigns; any later = compares.
    checkName(first)
    if (tokens.length === 2) return { k: 'question', name: first.text }
    const p = new Parser(tokens.slice(2), tokens[1].pos)
    const expr = p.parseExpr()
    p.finish()
    return { k: 'assign', name: first.text, expr }
  }

  throw new InkSyntaxError('Start the line with  name =  or  f(x) =  or  print, or end it with ?', first.pos)
}

/** f(a, b) = body, or null if the tokens don't have that shape (then it's an ordinary line). */
function parseFunction(tokens: Token[]): Statement | null {
  const params: Token[] = []
  let i = 2
  if (!(tokens[i]?.kind === 'op' && tokens[i].text === ')')) {
    for (;;) {
      const t = tokens[i]
      if (t?.kind !== 'name') return null
      params.push(t)
      i++
      if (tokens[i]?.kind === 'op' && tokens[i].text === ',') {
        i++
        continue
      }
      break
    }
  }
  if (!(tokens[i]?.kind === 'op' && tokens[i].text === ')')) return null
  i++
  const eq = tokens[i]
  if (!(eq?.kind === 'op' && eq.text === '=')) return null
  checkName(tokens[0])
  const names: string[] = []
  for (const p of params) {
    checkName(p)
    if (names.includes(p.text)) throw new InkSyntaxError(`${p.text} is listed twice`, p.pos)
    names.push(p.text)
  }
  const body = tokens.slice(i + 1)
  if (body.length === 0) throw new InkSyntaxError(`Write what ${tokens[0].text} gives after the =`, eq.pos)
  const p = new Parser(body, eq.pos)
  const expr = p.parseExpr()
  p.finish()
  return { k: 'fn', name: tokens[0].text, params: names, body: expr }
}

function checkName(t: Token): void {
  if (KEYWORDS.has(t.text)) throw new InkSyntaxError(`"${t.text}" is a word Ink uses, so it can't be a name`, t.pos)
}

class Parser {
  tokens: Token[]
  i = 0
  /** Where to point when the line ends too early. */
  endPos: number

  constructor(tokens: Token[], fallbackPos: number) {
    this.tokens = tokens
    this.endPos = tokens.length ? tokens[tokens.length - 1].pos + 1 : fallbackPos
  }

  peek(): Token | undefined {
    return this.tokens[this.i]
  }
  atEnd(): boolean {
    return this.i >= this.tokens.length
  }
  next(): Token {
    return this.tokens[this.i++]
  }
  isOp(op: string): boolean {
    const t = this.peek()
    return t?.kind === 'op' && t.text === op
  }
  isWord(word: string): boolean {
    const t = this.peek()
    return t?.kind === 'name' && t.text === word
  }
  pos(): number {
    return this.peek()?.pos ?? this.endPos
  }
  fail(message: string): never {
    throw new InkSyntaxError(message, this.pos())
  }
  expectOp(op: string, message: string): void {
    if (!this.isOp(op)) this.fail(message)
    this.i++
  }
  finish(): void {
    const t = this.peek()
    if (t) this.fail(`Quill didn't expect "${t.text}" here`)
  }

  parseExpr(): Expr {
    return this.parseTernary()
  }

  // cond ? a : b   (right-associative, so they chain)
  parseTernary(): Expr {
    const cond = this.parseOr()
    if (!this.isOp('?')) return cond
    this.next()
    const then = this.parseTernary()
    this.expectOp(':', 'A ? inside a line needs a : and the value for when the condition fails')
    return { k: 'if', cond, then, else: this.parseTernary() }
  }

  parseOr(): Expr {
    let left = this.parseAnd()
    while (this.isWord('or')) {
      this.next()
      left = { k: 'bin', op: 'or', left, right: this.parseAnd() }
    }
    return left
  }

  parseAnd(): Expr {
    let left = this.parseNot()
    while (this.isWord('and')) {
      this.next()
      left = { k: 'bin', op: 'and', left, right: this.parseNot() }
    }
    return left
  }

  parseNot(): Expr {
    if (this.isWord('not')) {
      this.next()
      return { k: 'unary', op: 'not', arg: this.parseNot() }
    }
    return this.parseCompare()
  }

  parseCompare(): Expr {
    const left = this.parseSum()
    const t = this.peek()
    if (t?.kind === 'op' && COMPARE.has(t.text)) {
      this.next()
      return { k: 'bin', op: t.text, left, right: this.parseSum() }
    }
    return left
  }

  parseSum(): Expr {
    let left = this.parseProduct()
    while (this.isOp('+') || this.isOp('-')) {
      const op = this.next().text
      left = { k: 'bin', op, left, right: this.parseProduct() }
    }
    return left
  }

  // × ÷ mod, plus implicit multiplication after a number or π: 2r, 2(x + 1), πr²
  parseProduct(): Expr {
    let left = this.parseRangeable()
    let implicitOk = startsImplicit(left)
    for (;;) {
      if (this.isOp('*') || this.isOp('/')) {
        const op = this.next().text
        left = { k: 'bin', op, left, right: this.parseRangeable() }
        implicitOk = false
      } else if (this.isWord('mod')) {
        this.next()
        left = { k: 'bin', op: 'mod', left, right: this.parseRangeable() }
        implicitOk = false
      } else if (implicitOk && this.startsOperand()) {
        left = { k: 'bin', op: '*', left, right: this.parseRangeable() }
      } else {
        return left
      }
    }
  }

  startsOperand(): boolean {
    const t = this.peek()
    if (!t) return false
    if (t.kind === 'name') return !KEYWORDS.has(t.text)
    return t.kind === 'op' && (t.text === '(' || t.text === '√')
  }

  // A range's start is a single value and its end can add or subtract: 1..n+1.
  // So  square * 1..5  is  square * (1..5)  and  1..3 * square  is  (1..3) * square.
  // Anything else needs parentheses: 1..(2n).
  parseRangeable(): Expr {
    const from = this.parseUnary()
    if (!this.isOp('..')) return from
    this.next()
    let to = this.parseUnary()
    while (this.isOp('+') || this.isOp('-')) {
      const op = this.next().text
      to = { k: 'bin', op, left: to, right: this.parseUnary() }
    }
    return { k: 'range', from, to }
  }

  parseUnary(): Expr {
    if (this.isOp('-')) {
      this.next()
      return { k: 'unary', op: '-', arg: this.parseUnary() }
    }
    if (this.isOp('√')) {
      this.next()
      return { k: 'unary', op: '√', arg: this.parseUnary() }
    }
    return this.parsePower()
  }

  parsePower(): Expr {
    const base = this.parseAtom()
    if (!this.isOp('^')) return base
    this.next()
    return { k: 'bin', op: '^', left: base, right: this.parseUnary() }
  }

  parseAtom(): Expr {
    const t = this.peek()
    if (!t) this.fail('This line ends too early')
    if (t.kind === 'number') {
      this.next()
      return { k: 'num', v: t.value as number }
    }
    if (t.kind === 'string') {
      this.next()
      return { k: 'str', v: t.text }
    }
    if (t.kind === 'name') {
      if (t.text === 'yes' || t.text === 'no') {
        this.next()
        return { k: 'bool', v: t.text === 'yes' }
      }
      if (KEYWORDS.has(t.text)) this.fail(`"${t.text}" can't go here`)
      this.next()
      if (this.isOp('(')) return this.parseCall(t.text)
      return { k: 'name', name: t.text }
    }
    if (this.isOp('(')) {
      this.next()
      const inner = this.parseExpr()
      this.expectOp(')', 'This ( needs a matching )')
      return inner
    }
    if (this.isOp('[')) {
      this.next()
      const items: Expr[] = []
      if (!this.isOp(']')) {
        items.push(this.parseExpr())
        while (this.isOp(',')) {
          this.next()
          items.push(this.parseExpr())
        }
      }
      this.expectOp(']', 'This [ needs a matching ]')
      return { k: 'list', items }
    }
    if (this.isOp('_')) this.fail('_ only marks a slot inside a call, like area(_, 4)')
    this.fail(`Quill didn't expect "${t.text}" here`)
  }

  parseCall(callee: string): Expr {
    this.next() // (
    const args: Expr[] = []
    if (!this.isOp(')')) {
      for (;;) {
        if (this.isOp('_')) {
          this.next()
          args.push({ k: 'hole' })
        } else {
          args.push(this.parseExpr())
        }
        if (!this.isOp(',')) break
        this.next()
      }
    }
    this.expectOp(')', `The call to ${callee} needs a closing )`)
    return { k: 'call', callee, args }
  }
}

function startsImplicit(e: Expr): boolean {
  return e.k === 'num' || (e.k === 'name' && (e.name === 'π' || e.name === 'pi'))
}

/** Names an expression reads that aren't bound inside it (used to check function bodies). */
export function freeNames(e: Expr, bound: Set<string>, out: Set<string> = new Set()): Set<string> {
  switch (e.k) {
    case 'name':
      if (!bound.has(e.name)) out.add(e.name)
      break
    case 'call':
      if (!bound.has(e.callee)) out.add(e.callee)
      for (const a of e.args) freeNames(a, bound, out)
      break
    case 'list':
      for (const x of e.items) freeNames(x, bound, out)
      break
    case 'range':
      freeNames(e.from, bound, out)
      freeNames(e.to, bound, out)
      break
    case 'unary':
      freeNames(e.arg, bound, out)
      break
    case 'bin':
      freeNames(e.left, bound, out)
      freeNames(e.right, bound, out)
      break
    case 'if':
      freeNames(e.cond, bound, out)
      freeNames(e.then, bound, out)
      freeNames(e.else, bound, out)
      break
  }
  return out
}
