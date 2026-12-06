// Lifeline, as Quill sees it: the World's THINGS are Quill's folders, docs are where transcripts
// land. Everything goes through Lifeline's own MCP endpoint.
//
// Lifeline is organised around objects and verbs: a THING is one particular object in its World
// (Home, my laptop, Lifeline itself) — an instance of a dictionary noun, sitting inside another
// thing. Those are what its World page lists, and what Quill files pages on. Projects still exist
// underneath, because a Lifeline doc is filed on a project; a thing's own projects say which one a
// page's transcript goes to, so Quill never asks about projects itself.

export interface LifelineThing {
  id: string
  name: string
  /** The noun it is an instance of ("House", "Software"), as Lifeline names it; null if it has none. */
  kind: string | null
  /** The thing it sits inside, or null at the top of the World. */
  withinId: string | null
  /** The Lifeline projects it is linked to. A page's doc is filed in the first of them. */
  projectIds: string[]
}

export interface LifelineDocMeta {
  id: string
  title: string
  projectIds: string[]
  updatedAt: string
}

export interface LifelineDoc extends LifelineDocMeta {
  body: string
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
  /** New to-dos made in the page's project. */
  added: string[]
  /** Set when some couldn't be added (the doc itself was still saved). */
  error?: string
}

export type SaveResult =
  | { ok: true; docId: string; created: boolean; /** The Lifeline project the doc is filed in. */ project: string; todos: TodoResult }
  /** `conflict`: the doc changed in Lifeline since Quill last saved it; retry with overwrite to replace it. */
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
  listDocs(projectId: string): Promise<Result<LifelineDocMeta[]>>
  readDoc(docId: string): Promise<Result<LifelineDoc>>
  /** Create or update the Lifeline doc for a Quill page from its transcript. */
  savePage(pageId: string, opts?: { overwrite?: boolean }): Promise<SaveResult>
}
