// Snipping a problem from anywhere on screen (a PDF, a web page): drag a box over it, Claude
// solves it in a small window beside it, and the problem and solution can go into the open page.

/** An area of one window, in its CSS pixels. */
export interface SnipRect {
  x: number
  y: number
  w: number
  h: number
}

/** A picture to add to the page: a PNG data URL and its size in page units. */
export interface NoteImage {
  src: string
  w: number
  h: number
  name: string
}

/** What the answer window shows. */
export interface AnswerState {
  /** The snipped problem, as a PNG data URL. */
  problem: string
  /** The solution so far (Markdown with LaTeX); complete once status is 'done'. */
  text: string
  status: 'thinking' | 'writing' | 'done' | 'error'
  error?: string
}

/** For Quill's own window. */
export interface SnipApi {
  /** Start snipping (Quill minimizes first so what's behind it shows). */
  start(): Promise<void>
  /** Called when the answer window asks for its problem and solution to go into the open page. */
  onInsert(handler: (images: NoteImage[]) => Promise<{ ok: true } | { ok: false; error: string }>): () => void
}

/** For the snip windows: the selection overlay, the answer window, and the hidden renderer. */
export interface SnipWindowApi {
  /** Which window this is. */
  mode: 'select' | 'answer' | 'render'
  // select
  selected(rect: SnipRect): void
  cancel(): void
  // answer
  state(): Promise<AnswerState>
  onUpdate(handler: (state: AnswerState) => void): () => void
  addToNotes(): Promise<{ ok: true } | { ok: false; error: string }>
  copy(): Promise<void>
  // render
  renderText(): Promise<string>
  rendered(height: number): void
}
