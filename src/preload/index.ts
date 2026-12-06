import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { AppApi } from '../shared/app'
import type { FilesApi } from '../shared/files'
import type { LifelineApi } from '../shared/lifeline'
import type { PagesApi } from '../shared/pages'
import type { ReadApi } from '../shared/read'
import type { SnipApi } from '../shared/snip'

const pages: PagesApi = {
  list: () => ipcRenderer.invoke('pages:list'),
  get: (id) => ipcRenderer.invoke('pages:get', id),
  create: (thingId, name) => ipcRenderer.invoke('pages:create', thingId, name),
  rename: (id, name) => ipcRenderer.invoke('pages:rename', id, name),
  setThing: (id, thingId) => ipcRenderer.invoke('pages:setThing', id, thingId),
  remove: (id) => ipcRenderer.invoke('pages:remove', id),
  load: (id) => ipcRenderer.invoke('pages:load', id),
  save: (id, content) => ipcRenderer.invoke('pages:save', id, content),
  loadTranscript: (id) => ipcRenderer.invoke('pages:loadTranscript', id),
  loadChecks: (id) => ipcRenderer.invoke('pages:loadChecks', id),
  removeCheck: (id, checkId) => ipcRenderer.invoke('pages:removeCheck', id, checkId),
  saveTranscript: (id, markdown, readAt) => ipcRenderer.invoke('pages:saveTranscript', id, markdown, readAt),
  setPaper: (id, paper) => ipcRenderer.invoke('pages:setPaper', id, paper),
  getLastOpened: () => ipcRenderer.invoke('pages:getLastOpened'),
  setLastOpened: (id) => ipcRenderer.invoke('pages:setLastOpened', id),
}

// Before the window closes, main asks the renderer to finish any pending saves.
const flushHandlers = new Set<() => Promise<void>>()
ipcRenderer.on('app:flush', async () => {
  await Promise.allSettled([...flushHandlers].map((fn) => fn()))
  ipcRenderer.send('app:flushed')
})
function onFlushRequest(fn: () => Promise<void>) {
  flushHandlers.add(fn)
  return () => {
    flushHandlers.delete(fn)
  }
}

const ink: ReadApi = {
  read: (pngBase64) => ipcRenderer.invoke('ink:read', pngBase64),
  check: (pageId, pngBase64, transcript, size, region) =>
    ipcRenderer.invoke('ink:check', pageId, pngBase64, transcript, size, region),
}

const lifeline: LifelineApi = {
  isConfigured: () => ipcRenderer.invoke('lifeline:isConfigured'),
  listThings: () => ipcRenderer.invoke('lifeline:listThings'),
  currentThingId: () => ipcRenderer.invoke('lifeline:currentThingId'),
  listFiles: (thingId) => ipcRenderer.invoke('lifeline:listFiles', thingId),
  readFile: (fileId) => ipcRenderer.invoke('lifeline:readFile', fileId),
  savePage: (pageId, opts) => ipcRenderer.invoke('lifeline:savePage', pageId, opts),
}

const appApi: AppApi = {
  setup: () => ipcRenderer.invoke('app:setup'),
  openEnv: () => ipcRenderer.invoke('app:openEnv'),
  restart: () => ipcRenderer.invoke('app:restart'),
  updateReady: () => ipcRenderer.invoke('app:updateReady'),
  onUpdateReady: (fn) => {
    const listener = (_e: Electron.IpcRendererEvent, version: string) => fn(version)
    ipcRenderer.on('app:updateReady', listener)
    return () => {
      ipcRenderer.removeListener('app:updateReady', listener)
    }
  },
  installUpdate: () => ipcRenderer.invoke('app:installUpdate'),
}

const files: FilesApi = {
  list: () => ipcRenderer.invoke('files:list'),
  pick: (thingId) => ipcRenderer.invoke('files:pick', thingId),
  add: (path, thingId) => ipcRenderer.invoke('files:add', path, thingId),
  remove: (id) => ipcRenderer.invoke('files:remove', id),
  read: (id) => ipcRenderer.invoke('files:read', id),
  pathForFile: (file) => webUtils.getPathForFile(file),
}

const snip: SnipApi = {
  start: () => ipcRenderer.invoke('snip:start'),
  onInsert: (handler) => {
    const listener = async (_e: Electron.IpcRendererEvent, requestId: string, images: Parameters<typeof handler>[0]) => {
      let result: Awaited<ReturnType<typeof handler>>
      try {
        result = await handler(images)
      } catch (err) {
        result = { ok: false, error: (err as Error).message }
      }
      ipcRenderer.send('notes:inserted', requestId, result)
    }
    ipcRenderer.on('notes:insert', listener)
    return () => {
      ipcRenderer.removeListener('notes:insert', listener)
    }
  },
}

contextBridge.exposeInMainWorld('quill', { app: appApi, pages, ink, lifeline, files, onFlushRequest, snip })
