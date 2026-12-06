// Ink lexer: one line of text -> tokens. Accepts the handwriting-friendly symbols
// (×, ÷, −, ≤, ≥, ≠, √, superscript powers) and normalizes them to one spelling each.

export type TokenKind = 'number' | 'string' | 'name' | 'op'

export interface Token {
  kind: TokenKind
  /** Normalized text: '×' arrives as '*', '≤' as '<=', and so on. */
  text: string
  /** Character offset in the line, for pointing at mistakes. */
  pos: number
  value?: number
}

/** A line that can't be read as Ink. */
export class InkSyntaxError extends Error {
  pos: number
  constructor(message: string, pos: number) {
    super(message)
    this.pos = pos
  }
}

const SUPERSCRIPTS: Record<string, string> = {
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4',
  '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9',
}

// Longest spellings first, so '<=' wins over '<' and '..' over '.'.
const SYMBOLS: [string, string][] = [
  ['..', '..'], ['<=', '<='], ['>=', '>='], ['!=', '!='], ['==', '='],
  ['≤', '<='], ['≥', '>='], ['≠', '!='],
  ['×', '*'], ['·', '*'], ['*', '*'], ['÷', '/'], ['/', '/'],
  ['−', '-'], ['–', '-'], ['-', '-'], ['+', '+'], ['^', '^'],
  ['<', '<'], ['>', '>'], ['=', '='], ['(', '('], [')', ')'], ['[', '['], [']', ']'],
  [',', ','], ['?', '?'], [':', ':'], ['√', '√'],
]

const QUOTES = '"“”'
const isDigit = (c: string | undefined): boolean => c !== undefined && c >= '0' && c <= '9'
const NAME_START = /[\p{L}_]/u
const NAME_PART = /[\p{L}\p{Nd}_]/u

export function lex(src: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (/\s/.test(ch)) {
      i++
      continue
    }
    if (src.startsWith('//', i)) break // the rest of the line is a comment

    if (isDigit(ch) || (ch === '.' && isDigit(src[i + 1]))) {
      let j = i
      while (isDigit(src[j])) j++
      // Only take the '.' if a digit follows, so 1..5 lexes as 1, '..', 5.
      if (src[j] === '.' && isDigit(src[j + 1])) {
        j++
        while (isDigit(src[j])) j++
      }
      const text = src.slice(i, j)
      tokens.push({ kind: 'number', text, value: Number(text), pos: i })
      i = j
      continue
    }

    if (ch in SUPERSCRIPTS) {
      // r² is r ^ 2
      let j = i
      let digits = ''
      while (j < src.length && src[j] in SUPERSCRIPTS) digits += SUPERSCRIPTS[src[j++]]
      tokens.push({ kind: 'op', text: '^', pos: i })
      tokens.push({ kind: 'number', text: digits, value: Number(digits), pos: i })
      i = j
      continue
    }

    if (QUOTES.includes(ch)) {
      let j = i + 1
      while (j < src.length && !QUOTES.includes(src[j])) j++
      if (j >= src.length) throw new InkSyntaxError('This text is missing its closing quote', i)
      tokens.push({ kind: 'string', text: src.slice(i + 1, j), pos: i })
      i = j + 1
      continue
    }

    if (NAME_START.test(ch)) {
      let j = i
      while (j < src.length && NAME_PART.test(src[j])) j++
      const word = src.slice(i, j)
      tokens.push({ kind: word === '_' ? 'op' : 'name', text: word, pos: i })
      i = j
      continue
    }

    const sym = SYMBOLS.find(([spelling]) => src.startsWith(spelling, i))
    if (sym) {
      tokens.push({ kind: 'op', text: sym[1], pos: i })
      i += sym[0].length
      continue
    }

    throw new InkSyntaxError(`Quill can't read "${ch}" here`, i)
  }
  return tokens
}
