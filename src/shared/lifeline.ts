// Lifeline, as Quill sees it: the World's THINGS are Quill's folders, and a page's transcript is
// kept as a Markdown FILE on the thing it sits on. Everything goes through Lifeline's own MCP
// endpoint.
//
// Lifeline is organised around objects and verbs: a THING is one particular object in its World
// (Home, my laptop, Lifeline itself) — an instance of a dictionary noun, sitting inside other
// things. Those are what its World page lists, and what Quill files pages on. Lifeline keeps
// files on a thing itself, so saving a page needs nothing but the thing; a thing's projects only
// say where the page's TODO lines become to-dos.

export interface LifelineThing {
  id: string
  name: string
  /** The noun it is an instance of ("House", "Software"), as Lifeline names it; null if it has none. */
  kind: string | null
  /** The one emoji Lifeline shows for it, if it has one. */
  icon: string | null
  /** The thing it sits inside, or null at the top of the World. */
  withinId: string | null
  /** The other things it also sits inside: the World is a web, so a thing can have several places. */
  alsoWithinIds: string[]
  /** The Lifeline projects it is linked to. The first of them takes the page's to-dos. */
  projectIds: string[]
}

/** A file Lifeline keeps on a thing, as its newest version stands. */
export interface LifelineFileMeta {
  id: string
  name: string
  mime: string | null
  size: number | null
  /** How many versions are kept: 1 unless a later one was chosen to keep. */
  versions: number
  /** When the newest version was written. */
  at: string
}

export interface LifelineFile extends LifelineFileMeta {
  /** Its text — only for a text file of up to 200 KB; null for anything else. */
  text: string | null
  /** A link that downloads it, good for an hour. */
  url: string
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string }

export interface ThingList {
  things: LifelineThing[]
  /** True when Lifeline couldn't be reached and this is the last list Quill saw. */
  stale: boolean
  /** Why it is stale, if it is. */
  error?: string
}

/** What a save did with the page's TODO lines. */
export interface TodoResult {
  /** New to-dos made in the thing's project. */
  added: string[]
  /** Set when some couldn't be added (the file itself was still saved). */
  error?: string
}

/** What a save wrote: the file's first version, a later one, or nothing because nothing changed. */
export type Wrote = 'created' | 'version' | 'unchanged'

export type SaveResult =
  | {
      ok: true
      /** The Lifeline file the page's transcript lives in. */
      fileId: string
      /** Which version of it now holds this transcript. */
      version: number
      wrote: Wrote
      /** The World thing it's filed on, by name. */
      thing: string
      todos: TodoResult
    }
  /** `conflict`: a version Quill didn't write arrived in Lifeline; save again to add yours on top. */
  | { ok: false; error: string; conflict?: boolean }

/**
 * Anything filed in a Quill folder. `thingId` is the World thing it sits on; `projectId` is only
 * on pages and files filed before Quill moved to objects, and stands in until one is chosen.
 */
export interface Filed {
  thingId: string | null
  projectId?: string | null
}

/**
 * The thing something sits on: the one it was filed on, else — for anything filed back when
 * folders were projects — whichever thing that project belongs to. Null means Unfiled.
 */
export function homeOf(filed: Filed, things: readonly LifelineThing[]): string | null {
  if (filed.thingId) return filed.thingId
  const project = filed.projectId
  if (!project) return null
  return things.find((t) => t.projectIds.includes(project))?.id ?? null
}

export interface LifelineApi {
  /** False when LIFELINE_URL / LIFELINE_TOKEN are missing from .env. */
  isConfigured(): Promise<boolean>
  /** The World's things, Quill's folders. */
  listThings(): Promise<Result<ThingList>>
  /** The thing the clock running in Lifeline right now is on, through its project, if any. */
  currentThingId(): Promise<Result<string | null>>
  /** The files Lifeline keeps on one thing, newest first. */
  listFiles(thingId: string): Promise<Result<LifelineFileMeta[]>>
  /** One file's newest version, with its text when Lifeline can hand it over. */
  readFile(fileId: string): Promise<Result<LifelineFile>>
  /** Save a page's transcript as a Markdown file on the thing it sits on. */
  savePage(pageId: string, opts?: { overwrite?: boolean }): Promise<SaveResult>
}
