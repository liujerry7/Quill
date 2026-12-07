import { appendFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { app, BrowserWindow, globalShortcut, ipcMain, shell } from 'electron'
import path from 'node:path'
import icon from '../../resources/icon.png?asset'
import * as files from './files'
import * as lifeline from './lifeline'
import * as pages from './pageStore'
import { checkWork, readInk } from './read'
import { registerSnipHandlers, startSnip } from './snip'
import type { NoteImage } from '../shared/snip'
import type { CheckReply, CheckResult, PageRegion } from '../shared/read'
import { ensureEnvFile, loadEnv, setupStatus } from './setup'
import { checkForUpdates, installUpdate, updateReady } from './updates'
import type { Paper } from '../shared/pages'

// Test runs point Quill at a scratch data folder so they never touch real notes.
if (process.env.QUILL_USER_DATA) app.setPath('userData', process.env.QUILL_USER_DATA)
loadEnv()

// Windows works out which windows are hidden behind others so Chromium can stop drawing them,
// and it gets Quill wrong: the whole window comes up blank and stays blank until something forces
// a repaint. Quill is one window you sit in front of for hours, so that saving is worth nothing.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')

// One Quill per data folder: two copies writing the same notes could undo each other's saves.
// (The installed app and `npm run dev` share %APPDATA%\quill, so this covers both.)
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })
  start()
}

/**
 * A blank page leaves nothing to look at and nothing in the app to read, so the things that can
 * cause one leave a line in <data folder>\trouble.log with the time they happened.
 */
function note(what: string) {
  try {
    appendFileSync(path.join(app.getPath('userData'), 'trouble.log'), `${new Date().toISOString()} ${what}\n`)
  } catch {
    // Only a breadcrumb: never let it get in the way of the app.
  }
}

function registerHandlers() {
  ipcMain.handle('pages:list', () => pages.listPages())
  ipcMain.handle('pages:get', (_e, id: string) => pages.getPage(id))
  ipcMain.handle('pages:create', (_e, thingId: string | null, name?: string) => pages.createPage(thingId, name))
  ipcMain.handle('pages:rename', (_e, id: string, name: string) => pages.renamePage(id, name))
  ipcMain.handle('pages:setThing', (_e, id: string, thingId: string | null) => pages.setPageThing(id, thingId))
  ipcMain.handle('pages:remove', (_e, id: string) => pages.removePage(id))
  ipcMain.handle('pages:load', (_e, id: string) => pages.loadPage(id))
  ipcMain.handle('pages:save', (_e, id: string, content: unknown) => pages.savePage(id, content))
  ipcMain.handle('pages:loadTranscript', (_e, id: string) => pages.loadTranscript(id))
  ipcMain.handle('pages:loadChecks', (_e, id: string) => pages.loadChecks(id))
  ipcMain.handle('pages:removeCheck', (_e, id: string, checkId: string) => pages.removeCheck(id, checkId))
  ipcMain.handle('pages:saveTranscript', (_e, id: string, md: string, readAt?: string) =>
    pages.saveTranscript(id, md, typeof readAt === 'string' ? readAt : undefined),
  )
  ipcMain.handle('pages:setPaper', (_e, id: string, paper: Paper) => pages.setPagePaper(id, paper))
  ipcMain.handle('pages:getLastOpened', () => pages.getLastOpened())
  ipcMain.handle('pages:setLastOpened', (_e, id: string) => pages.setLastOpened(id))
  ipcMain.handle('ink:read', (_e, pngBase64: string) => readInk(pngBase64))
  ipcMain.handle(
    'ink:check',
    async (_e, pageId: string, pngBase64: string, transcript: unknown, size: unknown, region: unknown): Promise<CheckReply> => {
      const { width, height } = (size ?? {}) as { width?: unknown; height?: unknown }
      const r = (region ?? {}) as Partial<Record<keyof PageRegion, unknown>>
      const nums = [width, height, r.x, r.y, r.w, r.h]
      if (nums.some((n) => typeof n !== 'number' || !Number.isFinite(n)) || (width as number) <= 0 || (height as number) <= 0) {
        return { ok: false, error: "Quill sent the area to check without its size." }
      }
      const result = await checkWork(pngBase64, typeof transcript === 'string' ? transcript : '', {
        width: width as number,
        height: height as number,
      })
      if (!result.ok) return result
      const check: CheckResult = {
        id: randomUUID(),
        region: { x: r.x as number, y: r.y as number, w: r.w as number, h: r.h as number },
        markdown: result.markdown,
        marks: result.marks,
        checkedAt: new Date().toISOString(),
      }
      await pages.addCheck(pageId, check)
      return { ok: true, check }
    },
  )

  ipcMain.handle('lifeline:isConfigured', () => lifeline.isConfigured())
  ipcMain.handle('lifeline:listThings', () => lifeline.listThings())
  ipcMain.handle('lifeline:currentThingId', () => lifeline.currentThingId())
  ipcMain.handle('lifeline:listFiles', (_e, thingId: string) => lifeline.listFiles(thingId))
  ipcMain.handle('lifeline:readFile', (_e, fileId: string) => lifeline.readFile(fileId))
  ipcMain.handle('lifeline:savePage', (_e, pageId: string, opts?: { overwrite?: boolean }) =>
    lifeline.savePage(pageId, opts),
  )

  ipcMain.handle('files:list', () => files.listFiles())
  ipcMain.handle('files:pick', (e, thingId: string | null) => files.pickFile(e.sender, thingId))
  ipcMain.handle('files:add', (_e, file: string, thingId: string | null) => files.addFile(file, thingId))
  ipcMain.handle('files:remove', (_e, id: string) => files.removeFile(id))
  ipcMain.handle('files:read', (_e, id: string) => files.readFile(id))

  ipcMain.handle('app:setup', () => setupStatus())
  ipcMain.handle('app:openEnv', async () => {
    const error = await shell.openPath(ensureEnvFile())
    if (error) throw new Error(error)
  })
  ipcMain.handle('app:restart', () => {
    app.relaunch()
    app.quit()
  })
  ipcMain.handle('app:updateReady', () => updateReady())
  ipcMain.handle('app:installUpdate', async () => {
    // The installer may close Quill itself, so write pending saves first rather than on close.
    if (quillWindow) await flush(quillWindow)
    installUpdate()
  })
}

/** Windows whose pending saves are written, so they may close without waiting again. */
const flushed = new WeakSet<BrowserWindow>()

/** Ask the window to write its pending saves; resolves when it has (or after 3s, so it can't hang). */
function flush(win: BrowserWindow): Promise<void> {
  if (flushed.has(win) || win.isDestroyed()) return Promise.resolve()
  return new Promise((resolve) => {
    const finish = () => {
      ipcMain.removeListener('app:flushed', onFlushed)
      flushed.add(win)
      resolve()
    }
    const onFlushed = (e: Electron.IpcMainEvent) => {
      if (e.sender === win.webContents) finish()
    }
    ipcMain.on('app:flushed', onFlushed)
    win.webContents.send('app:flush')
    setTimeout(finish, 3000)
  })
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'Quill',
    icon,
    autoHideMenuBar: true,
    backgroundColor: '#f9fafb',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // A page left alone is still being written on in a minute: keep its timers and its
      // drawing at full speed even when Quill is behind another window.
      backgroundThrottling: false,
    },
  })

  // A page that has gone blank can be looked at in any build, not just a dev one.
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.control && input.shift && input.key.toLowerCase() === 'i') win.webContents.toggleDevTools()
  })

  // The usual reasons a page stops being drawn, written down as they happen.
  app.on('child-process-gone', (_e, d) => note(`${d.type} process gone: ${d.reason}`))
  win.webContents.on('render-process-gone', (_e, d) => note(`window process gone: ${d.reason}`))
  // What the window itself notices about a page that has stopped showing (see PageView).
  win.webContents.on('console-message', (d) => {
    if (d.message.startsWith('[quill:')) note(d.message)
  })

  // Ask for a fresh frame whenever the window comes back, so a page that has stopped being drawn
  // comes back on a click instead of needing the window resized.
  const repaint = () => win.webContents.invalidate()
  win.on('focus', repaint)
  win.on('restore', repaint)
  win.on('show', repaint)

  // Hold the close until the renderer has written its pending saves.
  win.on('close', (event) => {
    if (flushed.has(win)) return
    event.preventDefault()
    flush(win).then(() => {
      if (!win.isDestroyed()) win.close()
    })
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
  return win
}

/** Quill's own window (the snip windows are others). */
let quillWindow: BrowserWindow | null = null

/** Snipping from any app: Ctrl+Alt+Q. */
const SNIP_SHORTCUT = 'CommandOrControl+Alt+Q'

/** Hands pictures to Quill's window for the open page, and waits for it to say how that went. */
function insertIntoPage(images: NoteImage[]): Promise<{ ok: true } | { ok: false; error: string }> {
  const win = quillWindow
  if (!win || win.isDestroyed()) return Promise.resolve({ ok: false, error: 'Quill\'s window is closed.' })
  const requestId = Math.random().toString(36).slice(2)
  return new Promise((resolve) => {
    const onReply = (e: Electron.IpcMainEvent, id: string, result: { ok: true } | { ok: false; error: string }) => {
      if (e.sender !== win.webContents || id !== requestId) return
      ipcMain.removeListener('notes:inserted', onReply)
      clearTimeout(timer)
      resolve(result)
    }
    const timer = setTimeout(() => {
      ipcMain.removeListener('notes:inserted', onReply)
      resolve({ ok: false, error: 'Quill didn\'t answer. Is a page open?' })
    }, 15000)
    ipcMain.on('notes:inserted', onReply)
    win.webContents.send('notes:insert', requestId, images)
  })
}

function start() {
  // Groups Quill's windows under its own taskbar icon on Windows.
  app.setAppUserModelId('app.quill')

  app.whenReady().then(() => {
    registerHandlers()
    registerSnipHandlers(() => quillWindow, insertIntoPage)
    const win = createWindow()
    quillWindow = win
    // Closing Quill closes its solution windows too.
    win.on('closed', () => {
      quillWindow = null
      for (const other of BrowserWindow.getAllWindows()) if (!other.isDestroyed()) other.destroy()
    })
    globalShortcut.register(SNIP_SHORTCUT, () => startSnip(quillWindow, false))
    checkForUpdates(win)
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('will-quit', () => globalShortcut.unregisterAll())

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
