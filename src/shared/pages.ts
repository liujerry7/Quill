import type { CheckResult } from './read'

// A Quill page: one tldraw canvas of ink plus Claude's (hand-corrected) transcription.
// Its metadata lives in the page index; its ink and transcript live in their own files.

/** Where a page's transcript is kept in Lifeline: a Markdown file on the thing the page sits on. */
export interface LifelineLink {
  /** The file (Lifeline names a file by its first version's id). */
  fileId: string
  /** The version Quill wrote, so a version added anywhere else shows up as a clash. */
  versionId: string
  version: number
  /** The thing the file is filed on. A file stays put, so a page moved elsewhere gets a new one. */
  thingId: string
  /** SHA-256 of the text Quill last wrote, so saving an unchanged page adds no version. */
  bodyHash: string
  savedAt: string
}

/** A page last saved before Lifeline kept files on things: its transcript went to a doc. */
export interface LifelineDocLink {
  docId: string
  bodyHash: string
  savedAt: string
}

export const isFileLink = (link: LifelineLink | LifelineDocLink): link is LifelineLink => 'fileId' in link

/** The page's background: blank, ruled lines, or graph paper. */
export type Paper = 'plain' | 'lined' | 'graph'

export interface PageMeta {
  id: string
  name: string
  /** The World thing (a Lifeline noun entity) this page is filed on (its folder); null = Unfiled. */
  thingId: string | null
  /**
   * Only on pages filed before Quill's folders became World things: the Lifeline project they
   * were in. It stands in as the page's folder, and as its doc's home, until the page is moved
   * onto a thing. See `homeOf` in shared/lifeline.
   */
  projectId?: string | null
  lifeline: LifelineLink | LifelineDocLink | null
  createdAt: string
  updatedAt: string
  /** Missing = plain. */
  paper?: Paper
  /** When the ink last changed. */
  inkAt?: string
  /** When the ink was last read automatically (the transcript reflects the ink as of then). */
  readAt?: string
  /**
   * True while the transcript is exactly what Claude last read, so auto-read may replace it;
   * false once it's been edited by hand. Missing (older pages): auto only if it's empty.
   */
  transcriptAuto?: boolean
  /** To-dos (TODO lines) already added to Lifeline from this page, so a later save doesn't repeat them. */
  todos?: string[]
}

/** The tldraw document snapshot, stored opaquely (main never looks inside). */
export type PageContent = unknown

export interface PagesApi {
  list(): Promise<PageMeta[]>
  get(id: string): Promise<PageMeta>
  create(thingId: string | null, name?: string): Promise<PageMeta>
  rename(id: string, name: string): Promise<PageMeta>
  /** Move a page onto another World thing, or to Unfiled with null. */
  setThing(id: string, thingId: string | null): Promise<PageMeta>
  remove(id: string): Promise<void>
  load(id: string): Promise<PageContent | null>
  save(id: string, content: PageContent): Promise<void>
  /** The page's Markdown transcription (empty string if it has none yet). */
  loadTranscript(id: string): Promise<string>
  /** Save the transcript. With readAt it's an automatic read of the ink as of then; without, a hand edit. */
  saveTranscript(id: string, markdown: string, readAt?: string): Promise<void>
  /** Claude's checks of the page's work, newest first. */
  loadChecks(id: string): Promise<CheckResult[]>
  /** Forget one check (its marks come off the page in the renderer). */
  removeCheck(id: string, checkId: string): Promise<void>
  setPaper(id: string, paper: Paper): Promise<PageMeta>
  /** The page that was open when Quill last closed, if it still exists. */
  getLastOpened(): Promise<string | null>
  setLastOpened(id: string): Promise<void>
}
