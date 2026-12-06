import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { app } from 'electron'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type {
  LifelineDoc,
  LifelineDocMeta,
  LifelineThing,
  Result,
  SaveResult,
  ThingList,
  TodoResult,
} from '../shared/lifeline'
import type { PageMeta } from '../shared/pages'
import * as pages from './pageStore'
import { findTodos, todoKey } from './todos'

// Quill is an MCP client of Lifeline's own /mcp endpoint, with a personal access token
// (Settings ▸ AI access). The token stays in this process; the renderer only sees results.

const CALL_TIMEOUT_MS = 15_000

/** A tool refused the call (bad id, archived doc, …), as opposed to Lifeline being unreachable. */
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

// ---- the World's things: Quill's folders (cached, so they still show offline) -----

interface RawThing {
  id: string
  name: string
  kind?: string | null
  within_id?: string | null
  project_ids?: string[]
}

/** An older Lifeline has no `list_things`; say so rather than report it as being offline. */
const MISSING_TOOL = /unknown tool|tool .*not found|not found: list_things|method not found|-32601/i

async function fetchThings(): Promise<LifelineThing[]> {
  try {
    return (await call<RawThing[]>('list_things')).map(
      (t): LifelineThing => ({
        id: t.id,
        name: t.name,
        kind: t.kind ?? null,
        withinId: t.within_id ?? null,
        projectIds: t.project_ids ?? [],
      }),
    )
  } catch (err) {
    const message = (err as Error).message
    if (MISSING_TOOL.test(message))
      throw new ToolError("This Lifeline doesn't have `list_things` yet, so Quill can't see the World's things. Update Lifeline and restart Quill.")
    throw err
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
  const result = await cached('things', fetchThings)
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

// ---- docs ---------------------------------------------------------------------------

interface RawDoc {
  id: string
  title: string
  project_id: string
  project_ids: string[]
  updated_at: string
  body?: string
}

const toMeta = (d: RawDoc): LifelineDocMeta => ({
  id: d.id,
  title: d.title,
  projectIds: d.project_ids,
  updatedAt: d.updated_at,
})

export function listDocs(projectId: string): Promise<Result<LifelineDocMeta[]>> {
  return attempt(async () => (await call<RawDoc[]>('list_docs', { project_id: projectId })).map(toMeta))
}

export function readDoc(docId: string): Promise<Result<LifelineDoc>> {
  return attempt(async () => {
    const d = await call<RawDoc>('read_doc', { doc_id: docId })
    return { ...toMeta(d), body: d.body ?? '' }
  })
}

// ---- saving a page --------------------------------------------------------------------

interface RawProject {
  id: string
  name: string
  parent_ids?: string[]
}

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

/**
 * Where a page's doc goes. A doc is filed on a Lifeline project, so the page's thing lends its
 * own: the first project linked to it. A page filed before Quill moved to objects keeps the
 * project it was in until it's moved onto a thing.
 */
async function homeProject(page: PageMeta): Promise<{ id: string; name: string }> {
  const projects = await call<RawProject[]>('list_projects')
  const named = (id: string) => ({ id, name: projects.find((p) => p.id === id)?.name ?? 'Lifeline' })

  if (page.thingId) {
    const thing = (await fetchThings()).find((t) => t.id === page.thingId)
    if (!thing) throw new ToolError("This page's thing is gone from Lifeline's World. Move the page onto another one.")
    const project = thing.projectIds.find((id) => projects.some((p) => p.id === id))
    if (!project)
      throw new ToolError(
        `“${thing.name}” isn't linked to a Lifeline project, and a doc has to live in one. Link it in Lifeline, then save again.`,
      )
    return named(project)
  }
  if (page.projectId && projects.some((p) => p.id === page.projectId)) return named(page.projectId)
  throw new ToolError('Put this page on a World thing first.')
}

export async function savePage(pageId: string, opts: { overwrite?: boolean } = {}): Promise<SaveResult> {
  try {
    const page = await pages.getPage(pageId)
    if (!page.thingId && !page.projectId) return { ok: false, error: 'Put this page on a World thing first.' }
    const transcript = (await pages.loadTranscript(pageId)).trim()
    if (!transcript) return { ok: false, error: 'Nothing to save yet: press Read first.' }
    const project = await homeProject(page)

    // The footer says where the doc came from; the id lets a later tool find the ink again.
    const body = `${transcript}\n\n---\n*From Quill page "${page.name}" · quill:${page.id}*\n`

    if (page.lifeline) {
      const existing = await call<RawDoc>('read_doc', { doc_id: page.lifeline.docId }).catch((err) => {
        if (err instanceof ToolError) return null // archived or gone in Lifeline: make a new one
        throw err
      })
      if (existing) {
        if (!opts.overwrite && sha256(existing.body ?? '') !== page.lifeline.bodyHash) {
          return {
            ok: false,
            conflict: true,
            error: 'This doc was edited in Lifeline since Quill last saved it. Saving will replace those edits.',
          }
        }
        await call('update_doc', {
          doc_id: existing.id,
          title: page.name,
          body,
          // The page moved folders: move the doc's home too (unless it's already filed there).
          ...(existing.project_ids.includes(project.id) ? {} : { project_id: project.id }),
        })
        await pages.setPageLink(pageId, { docId: existing.id, bodyHash: sha256(body), savedAt: new Date().toISOString() })
        return {
          ok: true,
          docId: existing.id,
          created: false,
          project: project.name,
          todos: await addTodos(page, transcript, project.id),
        }
      }
    }

    const created = await call<{ doc_id: string }>('create_doc', { project_id: project.id, title: page.name, body })
    await pages.setPageLink(pageId, { docId: created.doc_id, bodyHash: sha256(body), savedAt: new Date().toISOString() })
    return {
      ok: true,
      docId: created.doc_id,
      created: true,
      project: project.name,
      todos: await addTodos(page, transcript, project.id),
    }
  } catch (err) {
    const message = (err as Error).message
    return { ok: false, error: err instanceof ToolError ? message : `Couldn't reach Lifeline: ${message}` }
  }
}

// ---- to-dos: TODO lines become to-dos in the page's project ---------------------------

/**
 * Each TODO on the page becomes a to-do (a project with no sub-projects) under the project the
 * page's doc lives in. One already added from this page, or already there by the same name (even
 * if finished), is left alone, so saving again never repeats one.
 */
async function addTodos(page: PageMeta, transcript: string, projectId: string): Promise<TodoResult> {
  const done = new Set((page.todos ?? []).map(todoKey))
  const wanted = findTodos(transcript).filter((t) => !done.has(todoKey(t)))
  if (wanted.length === 0) return { added: [] }

  const added: string[] = []
  const known: string[] = []
  try {
    const projects = await call<RawProject[]>('list_projects')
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
