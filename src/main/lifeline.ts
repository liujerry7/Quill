import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { app } from 'electron'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  homeOf,
  type LifelineFile,
  type LifelineFileMeta,
  type LifelineThing,
  type Result,
  type SaveResult,
  type ThingList,
  type TodoResult,
} from '../shared/lifeline'
import { isFileLink, type PageMeta } from '../shared/pages'
import * as pages from './pageStore'
import { findTodos, todoKey } from './todos'

// Quill is an MCP client of Lifeline's own /mcp endpoint, with a personal access token
// (Settings ▸ AI access). The token stays in this process; the renderer only sees results.

const CALL_TIMEOUT_MS = 15_000

/** A tool refused the call (bad id, a thing that's gone, …), as opposed to Lifeline being unreachable. */
class ToolError extends Error {}

function config(): { url: URL; token: string } | null {
  const raw = process.env.LIFELINE_URL?.trim()
  const token = process.env.LIFELINE_TOKEN?.trim()
  if (!raw || !token) return null
  const url = new URL(raw)
  if (!url.pathname.replace(/\/$/, '').endsWith('/mcp')) url.pathname = `${url.pathname.replace(/\/$/, '')}/mcp`
  return { url, token }
}

export function isConfigured(): boolean {
  return config() !== null
}

let connection: Promise<Client> | null = null
function connect(): Promise<Client> {
  if (!connection) {
    const cfg = config()
    if (!cfg) throw new ToolError('Lifeline isn\'t set up: add LIFELINE_URL and LIFELINE_TOKEN to Quill\'s .env and restart.')
    connection = (async () => {
      const client = new Client({ name: 'quill', version: app.getVersion() })
      const transport = new StreamableHTTPClientTransport(cfg.url, {
        requestInit: { headers: { Authorization: `Bearer ${cfg.token}` } },
      })
      await client.connect(transport, { timeout: CALL_TIMEOUT_MS })
      return client
    })()
    connection.catch(() => {
      connection = null
    })
  }
  return connection
}

async function call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const client = await connect()
  let result
  try {
    result = await client.callTool({ name, arguments: args }, undefined, { timeout: CALL_TIMEOUT_MS })
  } catch (err) {
    connection = null // reconnect on the next call
    throw err
  }
  const content = (result.content ?? []) as Array<{ type: string; text?: string }>
  const text = content.map((block) => (block.type === 'text' ? (block.text ?? '') : '')).join('')
  if (result.isError) throw new ToolError(text || `Lifeline refused ${name}.`)
  return JSON.parse(text) as T
}

async function attempt<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await fn() }
  } catch (err) {
    const message = (err as Error).message
    return { ok: false, error: err instanceof ToolError ? message : `Couldn't reach Lifeline: ${message}` }
  }
}

/** An older Lifeline has neither `list_things` nor files; say which, rather than report it as offline. */
const MISSING_TOOL = /unknown tool|tool .*not found|not found: \w+|method not found|-32601/i

function needsNewerLifeline(err: unknown, what: string): never {
  const message = (err as Error).message
  if (MISSING_TOOL.test(message)) throw new ToolError(`This Lifeline doesn't have \`${what}\` yet. Update Lifeline and restart Quill.`)
  throw err
}

// ---- the World's things: Quill's folders (cached, so they still show offline) -----

interface RawThing {
  id: string
  name: string
  kind?: string | null
  icon?: string | null
  within_id?: string | null
  also_within_ids?: string[]
  project_ids?: string[]
}

async function fetchThings(): Promise<LifelineThing[]> {
  try {
    return (await call<RawThing[]>('list_things')).map(
      (t): LifelineThing => ({
        id: t.id,
        name: t.name,
        kind: t.kind ?? null,
        icon: t.icon ?? null,
        withinId: t.within_id ?? null,
        alsoWithinIds: t.also_within_ids ?? [],
        projectIds: t.project_ids ?? [],
      }),
    )
  } catch (err) {
    needsNewerLifeline(err, 'list_things')
  }
}

/**
 * Fetch from Lifeline and keep a copy in userData/lifeline/<name>.json; when Lifeline can't be
 * reached, hand back that copy marked stale.
 */
async function cached<T>(name: string, fetch: () => Promise<T>): Promise<Result<{ value: T; stale: boolean; error?: string }>> {
  const file = path.join(app.getPath('userData'), 'lifeline', `${name}.json`)
  try {
    const value = await fetch()
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, JSON.stringify(value), 'utf8')
    return { ok: true, value: { value, stale: false } }
  } catch (err) {
    const error = err instanceof ToolError ? err.message : `Couldn't reach Lifeline: ${(err as Error).message}`
    try {
      return { ok: true, value: { value: JSON.parse(await fs.readFile(file, 'utf8')) as T, stale: true, error } }
    } catch {
      return { ok: false, error }
    }
  }
}

export async function listThings(): Promise<Result<ThingList>> {
  const result = await cached('world', fetchThings)
  if (!result.ok) return result
  const { value, ...rest } = result.value
  return { ok: true, value: { things: value, ...rest } }
}

// ---- context: what Lifeline says you're working on --------------------------------

interface RawSession {
  /** The project (a leaf "task" in Lifeline's terms) the session is filed on. */
  task_id: string | null
  running: boolean
}

/** The thing the running clock's project belongs to, so Quill opens where the work is. */
export function currentThingId(): Promise<Result<string | null>> {
  return attempt(async () => {
    const running = await call<RawSession[]>('list_time_tracked', { running_only: true, limit: 10 })
    // Most recent first; skip any session that isn't filed on a project.
    const project = running.find((s) => s.task_id)?.task_id
    if (!project) return null
    return (await fetchThings()).find((t) => t.projectIds.includes(project))?.id ?? null
  })
}

// ---- files: what Lifeline keeps on a thing ------------------------------------------

/** One version of a file, as `list_files` lists them (1 = the first, then the kept ones). */
interface RawVersion {
  version: number
  id: string
  name: string
  mime: string | null
  size: number | null
  note: string | null
  at: string
}

interface RawFile {
  id: string
  name: string
  on: { id: string; name: string | null }[]
  versions: RawVersion[]
}

const newestOf = (f: RawFile): RawVersion | undefined => f.versions[f.versions.length - 1]

const toMeta = (f: RawFile): LifelineFileMeta => {
  const newest = newestOf(f)
  return {
    id: f.id,
    name: f.name,
    mime: newest?.mime ?? null,
    size: newest?.size ?? null,
    versions: f.versions.length,
    at: newest?.at ?? '',
  }
}

/** The files on one thing. Lifeline lists them newest first and keeps that order. */
async function fetchFiles(thingId: string): Promise<RawFile[]> {
  try {
    return (await call<{ files: RawFile[] }>('list_files', { on: thingId })).files
  } catch (err) {
    needsNewerLifeline(err, 'list_files')
  }
}

export function listFiles(thingId: string): Promise<Result<LifelineFileMeta[]>> {
  return attempt(async () => (await fetchFiles(thingId)).map(toMeta))
}

interface RawGetFile {
  file_id: string
  version: number
  name: string
  mime: string | null
  size: number | null
  at: string
  of_versions: number
  url: string
  /** Only for a text file of up to 200 KB. */
  text?: string
}

export function readFile(fileId: string): Promise<Result<LifelineFile>> {
  return attempt(async () => {
    const f = await call<RawGetFile>('get_file', { file_id: fileId }).catch((err) => needsNewerLifeline(err, 'get_file'))
    return {
      id: f.file_id,
      name: f.name,
      mime: f.mime,
      size: f.size,
      versions: f.of_versions,
      at: f.at,
      text: f.text ?? null,
      url: f.url,
    }
  })
}

// ---- saving a page: a Markdown file on its thing ---------------------------------------

interface RawProject {
  id: string
  name: string
  parent_ids?: string[]
}

/** What `upload_file` gives back, for a first version or a later one. */
interface RawUpload {
  file_id: string
  version_id: string
  version?: number
  name: string
}

const MARKDOWN = 'text/markdown'

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

/** The file's name in Lifeline: the page's, made safe for a file name. */
const fileNameFor = (page: PageMeta) => `${page.name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Quill page'}.md`

/**
 * The thing a page's file goes on. Lifeline files live on a thing itself, so this is all a save
 * needs — a thing with no Lifeline project behind it saves just as well.
 */
async function homeThing(page: PageMeta): Promise<LifelineThing> {
  const things = await fetchThings()
  const id = homeOf(page, things)
  if (!id) throw new ToolError('Put this page on a World thing first.')
  const thing = things.find((t) => t.id === id)
  if (!thing) throw new ToolError("This page's thing is gone from Lifeline's World. Move the page onto another one.")
  return thing
}

export async function savePage(pageId: string, opts: { overwrite?: boolean } = {}): Promise<SaveResult> {
  try {
    const page = await pages.getPage(pageId)
    if (!page.thingId && !page.projectId) return { ok: false, error: 'Put this page on a World thing first.' }
    const transcript = (await pages.loadTranscript(pageId)).trim()
    if (!transcript) return { ok: false, error: 'Nothing to save yet: press Read first.' }
    const thing = await homeThing(page)

    // The footer says where the file came from; the id lets a later tool find the ink again.
    const body = `${transcript}\n\n---\n*From Quill page "${page.name}" · quill:${page.id}*\n`
    const hash = sha256(body)
    const name = fileNameFor(page)
    const link = page.lifeline && isFileLink(page.lifeline) ? page.lifeline : null
    const remember = (upload: RawUpload, version: number) =>
      pages.setPageLink(pageId, {
        fileId: upload.file_id,
        versionId: upload.version_id,
        version,
        thingId: thing.id,
        bodyHash: hash,
        savedAt: new Date().toISOString(),
      })

    // A page that already has a file on this thing gets a later version of it. A new version
    // stays where the file is, so a page moved to another thing is filed anew there instead.
    if (link && link.thingId === thing.id) {
      const file = (await fetchFiles(thing.id)).find((f) => f.id === link.fileId)
      const newest = file && newestOf(file)
      if (file && newest) {
        const mine = newest.id === link.versionId
        if (mine && link.bodyHash === hash) {
          return { ok: true, fileId: file.id, version: newest.version, wrote: 'unchanged', thing: thing.name, todos: await addTodos(page, transcript, thing) }
        }
        if (!mine && !opts.overwrite) {
          return {
            ok: false,
            conflict: true,
            error: `“${file.name}” has a version in Lifeline that Quill didn't write (version ${newest.version}, ${new Date(newest.at).toLocaleString()}). Saving keeps yours as the next version; that one stays where it is.`,
          }
        }
        const upload = await call<RawUpload>('upload_file', {
          name,
          text: body,
          mime: MARKDOWN,
          version_of: file.id,
          note: `From Quill: ${page.name}`,
        })
        const version = upload.version ?? newest.version + 1
        await remember(upload, version)
        return { ok: true, fileId: file.id, version, wrote: 'version', thing: thing.name, todos: await addTodos(page, transcript, thing) }
      }
      // The file is gone from Lifeline (or was removed): file a new one below.
    }

    const upload = await call<RawUpload>('upload_file', { name, text: body, mime: MARKDOWN, on: [thing.id] })
    const version = upload.version ?? 1
    await remember(upload, version)
    return { ok: true, fileId: upload.file_id, version, wrote: 'created', thing: thing.name, todos: await addTodos(page, transcript, thing) }
  } catch (err) {
    const message = (err as Error).message
    return { ok: false, error: err instanceof ToolError ? message : `Couldn't reach Lifeline: ${message}` }
  }
}

// ---- to-dos: TODO lines become to-dos in the thing's project ---------------------------

/**
 * Each TODO on the page becomes a to-do (a project with no sub-projects) under the first Lifeline
 * project the page's thing is linked to. One already added from this page, or already there by the
 * same name (even if finished), is left alone, so saving again never repeats one. A thing with no
 * project has nowhere to put them: the file is still saved, and the save says so.
 */
async function addTodos(page: PageMeta, transcript: string, thing: LifelineThing): Promise<TodoResult> {
  const done = new Set((page.todos ?? []).map(todoKey))
  const wanted = findTodos(transcript).filter((t) => !done.has(todoKey(t)))
  if (wanted.length === 0) return { added: [] }

  const added: string[] = []
  const known: string[] = []
  try {
    const projects = await call<RawProject[]>('list_projects')
    const projectId = thing.projectIds.find((id) => projects.some((p) => p.id === id))
    if (!projectId) {
      return {
        added,
        error: `“${thing.name}” isn't linked to a Lifeline project, so its to-dos have nowhere to go. Link it in Lifeline to collect them.`,
      }
    }
    const inProject = new Set(projects.filter((p) => p.parent_ids?.includes(projectId)).map((p) => todoKey(p.name)))
    for (const name of wanted) {
      if (!inProject.has(todoKey(name))) {
        await call('create_project', {
          name,
          parent_ids: [projectId],
          description: `From Quill page "${page.name}" (quill:${page.id})`,
        })
        added.push(name)
      }
      known.push(name)
    }
    return { added }
  } catch (err) {
    const message = (err as Error).message
    return { added, error: err instanceof ToolError ? message : `Couldn't reach Lifeline: ${message}` }
  } finally {
    if (known.length > 0) await pages.addPageTodos(page.id, known)
  }
}
