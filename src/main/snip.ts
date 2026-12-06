import { app, BrowserWindow, clipboard, desktopCapturer, type Display, ipcMain, nativeImage, screen } from 'electron'
import path from 'node:path'
import type { AnswerState, NoteImage, SnipRect } from '../shared/snip'
import { solveProblem } from './read'

// Snipping a problem from anywhere on screen: a dimmed overlay on each display to drag a box on,
// a screenshot of that box, and a small always-on-top window beside it where Claude's solution
// appears. "Add to notes" renders the solution to a picture (in a hidden window) and hands both
// pictures to Quill's window for the open page.

const ANSWER_SIZE = { width: 460, height: 600 }
/** The rendered solution's width in page units (it's drawn at twice that, for sharpness). */
const RENDER_WIDTH = 640

type Insert = (images: NoteImage[]) => Promise<{ ok: true } | { ok: false; error: string }>

let overlays: BrowserWindow[] = []
/** Whether Quill minimized itself for this snip, so it comes back if the snip is cancelled. */
let minimizedQuill = false
/**
 * Where Quill's window was before it minimized. Restoring on a computer with screens at different
 * scales can bring it back on another screen at the wrong size, so it's put back exactly.
 */
let quillPlace: { bounds: Electron.Rectangle; maximized: boolean } | null = null
/** Each answer window's problem and solution. */
const answers = new Map<number, { win: BrowserWindow; state: AnswerState; problemSize: { w: number; h: number } }>()
/** The solution a hidden render window is drawing, by its webContents id. */
const renders = new Map<number, { text: string; done: (height: number) => void }>()

function load(win: BrowserWindow, mode: 'select' | 'answer' | 'render') {
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/snip.html#${mode}`)
  else win.loadFile(path.join(__dirname, '../renderer/snip.html'), { hash: mode })
}

const preload = () => path.join(__dirname, '../preload/snip.js')

/** Starts a snip: one overlay per display. `quill` is minimized first when the snip starts from it. */
export async function startSnip(quill: BrowserWindow | null, fromQuill: boolean) {
  if (overlays.length > 0) return
  minimizedQuill = false
  if (fromQuill && quill && !quill.isMinimized()) {
    quillPlace = { bounds: quill.getNormalBounds(), maximized: quill.isMaximized() }
    quill.minimize()
    minimizedQuill = true
    await new Promise((r) => setTimeout(r, 350)) // let the minimize animation finish
  }
  overlays = screen.getAllDisplays().map((display) => {
    const win = new BrowserWindow({
      ...display.bounds,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      show: false,
      webPreferences: { preload: preload(), contextIsolation: true, nodeIntegration: false, sandbox: false },
    })
    win.setAlwaysOnTop(true, 'screen-saver')
    win.setBounds(display.bounds) // Windows can shrink a window on a scaled display on creation
    ;(win as BrowserWindow & { displayId?: number }).displayId = display.id
    load(win, 'select')
    win.once('ready-to-show', () => {
      win.show()
      win.focus()
    })
    return win
  })
}

function closeOverlays() {
  for (const win of overlays) if (!win.isDestroyed()) win.destroy()
  overlays = []
}

/** A screenshot of `rect` (CSS pixels within `display`), as a PNG. */
/** Also its size in screen (CSS) pixels, which is its size on the page. */
type Shot = { png: Buffer; dataUrl: string; w: number; h: number }

async function capture(display: Display, rect: SnipRect): Promise<Shot | null> {
  // Testing from source: a picture stands in for the screen, so no real screen is captured.
  const testImage = !app.isPackaged ? process.env.QUILL_SNIP_IMAGE : undefined
  if (testImage) {
    const image = nativeImage.createFromPath(testImage)
    const png = image.toPNG()
    return { png, dataUrl: `data:image/png;base64,${png.toString('base64')}`, ...cssSize(image.getSize(), 1) }
  }
  const size = { width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) }
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size })
  const source = sources.find((s) => s.display_id === String(display.id)) ?? (sources.length === 1 ? sources[0] : null)
  if (!source) return null
  const shot = source.thumbnail
  const scale = shot.getSize().width / display.bounds.width
  const crop = shot.crop({
    x: Math.round(rect.x * scale),
    y: Math.round(rect.y * scale),
    width: Math.max(1, Math.round(rect.w * scale)),
    height: Math.max(1, Math.round(rect.h * scale)),
  })
  const png = crop.toPNG()
  return { png, dataUrl: `data:image/png;base64,${png.toString('base64')}`, ...cssSize(crop.getSize(), scale) }
}

const cssSize = (px: { width: number; height: number }, scale: number) => ({ w: px.width / scale, h: px.height / scale })

/** Where the answer window goes: beside the snipped area, on the side with room. */
function answerBounds(display: Display, rect: SnipRect) {
  const area = display.workArea
  const absX = display.bounds.x + rect.x
  const absY = display.bounds.y + rect.y
  const right = absX + rect.w + 12
  const x = right + ANSWER_SIZE.width <= area.x + area.width ? right : Math.max(area.x, absX - ANSWER_SIZE.width - 12)
  const y = Math.min(Math.max(area.y, absY), area.y + area.height - ANSWER_SIZE.height)
  return { x: Math.round(x), y: Math.round(y), ...ANSWER_SIZE }
}

async function onSelected(overlay: BrowserWindow, rect: SnipRect, quill: () => BrowserWindow | null) {
  const displayId = (overlay as BrowserWindow & { displayId?: number }).displayId
  const display = screen.getAllDisplays().find((d) => d.id === displayId) ?? screen.getPrimaryDisplay()
  closeOverlays()
  await new Promise((r) => setTimeout(r, 200)) // the overlay must be off screen before the screenshot
  const shot = await capture(display, rect)
  if (!shot) {
    restoreQuill(quill())
    return
  }

  const win = new BrowserWindow({
    ...answerBounds(display, rect),
    title: 'Quill: solution',
    autoHideMenuBar: true,
    alwaysOnTop: true,
    backgroundColor: '#ffffff',
    webPreferences: { preload: preload(), contextIsolation: true, nodeIntegration: false, sandbox: false },
  })
  const id = win.webContents.id
  const entry = { win, state: { problem: shot.dataUrl, text: '', status: 'thinking' } as AnswerState, problemSize: { w: shot.w, h: shot.h } }
  answers.set(id, entry)
  win.on('closed', () => answers.delete(id))
  load(win, 'answer')

  const update = (patch: Partial<AnswerState>) => {
    entry.state = { ...entry.state, ...patch }
    if (!win.isDestroyed()) win.webContents.send('snip:update', entry.state)
  }
  const result = await solveProblem(shot.png.toString('base64'), (soFar) => update({ text: soFar, status: 'writing' }))
  if (result.ok) update({ text: result.markdown, status: 'done' })
  else update({ status: 'error', error: result.error })
}

function restoreQuill(quill: BrowserWindow | null) {
  if (quill && !quill.isDestroyed() && minimizedQuill) bringBack(quill)
  minimizedQuill = false
}

/** Restores Quill's window where it was, at the size it was. */
function bringBack(quill: BrowserWindow) {
  if (quill.isMinimized()) quill.restore()
  if (quillPlace) {
    quill.setBounds(quillPlace.bounds)
    if (quillPlace.maximized) quill.maximize()
    quillPlace = null
  }
  quill.focus()
}

/** The solution drawn as a picture, `RENDER_WIDTH` page units wide, by a hidden window. */
async function renderSolution(text: string): Promise<NoteImage> {
  const zoom = 2
  const win = new BrowserWindow({
    show: false,
    width: RENDER_WIDTH * zoom,
    height: 400,
    frame: false,
    useContentSize: true,
    webPreferences: { preload: preload(), contextIsolation: true, nodeIntegration: false, sandbox: false, offscreen: true, zoomFactor: zoom },
  })
  try {
    const height = await new Promise<number>((resolve, reject) => {
      renders.set(win.webContents.id, { text, done: resolve })
      setTimeout(() => reject(new Error('Drawing the solution took too long.')), 15000)
      load(win, 'render')
    })
    win.setContentSize(RENDER_WIDTH * zoom, Math.ceil(height * zoom))
    await new Promise((r) => setTimeout(r, 400)) // a frame or two at the new size
    const image = await win.webContents.capturePage()
    const { width, height: h } = image.getSize()
    if (width === 0 || h === 0) throw new Error('The solution came out blank.')
    return { src: image.toDataURL(), w: width / zoom, h: h / zoom, name: 'Solution' }
  } finally {
    renders.delete(win.webContents.id)
    win.destroy()
  }
}

export function registerSnipHandlers(quill: () => BrowserWindow | null, insert: Insert) {
  ipcMain.handle('snip:start', () => startSnip(quill(), true))

  ipcMain.on('snip:selected', (e, rect: SnipRect) => {
    const overlay = overlays.find((w) => !w.isDestroyed() && w.webContents === e.sender)
    if (!overlay || !rect || !(rect.w > 4 && rect.h > 4)) return
    onSelected(overlay, rect, quill)
  })
  ipcMain.on('snip:cancel', () => {
    closeOverlays()
    restoreQuill(quill())
  })

  ipcMain.handle('snip:state', (e) => answers.get(e.sender.id)?.state ?? null)
  ipcMain.handle('snip:copy', (e) => {
    const entry = answers.get(e.sender.id)
    if (entry) clipboard.writeText(entry.state.text)
  })
  ipcMain.handle('snip:addToNotes', async (e) => {
    const entry = answers.get(e.sender.id)
    if (!entry || entry.state.status !== 'done') return { ok: false, error: 'The solution isn\'t finished yet.' }
    try {
      const solution = await renderSolution(entry.state.text)
      const problem: NoteImage = { src: entry.state.problem, w: entry.problemSize.w, h: entry.problemSize.h, name: 'Problem' }
      const result = await insert([problem, solution])
      if (result.ok) {
        const win = quill()
        if (win && !win.isDestroyed()) bringBack(win)
        minimizedQuill = false
      }
      return result
    } catch (err) {
      return { ok: false, error: (err as Error).message }
    }
  })

  ipcMain.handle('snip:renderText', (e) => renders.get(e.sender.id)?.text ?? '')
  ipcMain.on('snip:rendered', (e, height: number) => renders.get(e.sender.id)?.done(Number(height) || 400))
}
