import { contextBridge, ipcRenderer } from 'electron'
import type { AnswerState, SnipWindowApi } from '../shared/snip'

// The snip windows' bridge: the selection overlay, the solution window, and the hidden window
// that draws a solution as a picture. Which one this is comes from the page's #hash.

const hash = window.location.hash.replace('#', '')
const mode: SnipWindowApi['mode'] = hash === 'answer' || hash === 'render' ? hash : 'select'

const api: SnipWindowApi = {
  mode,
  selected: (rect) => ipcRenderer.send('snip:selected', rect),
  cancel: () => ipcRenderer.send('snip:cancel'),
  state: () => ipcRenderer.invoke('snip:state'),
  onUpdate: (handler) => {
    const listener = (_e: Electron.IpcRendererEvent, state: AnswerState) => handler(state)
    ipcRenderer.on('snip:update', listener)
    return () => {
      ipcRenderer.removeListener('snip:update', listener)
    }
  },
  addToNotes: () => ipcRenderer.invoke('snip:addToNotes'),
  copy: () => ipcRenderer.invoke('snip:copy'),
  renderText: () => ipcRenderer.invoke('snip:renderText'),
  rendered: (height) => ipcRenderer.send('snip:rendered', height),
}

contextBridge.exposeInMainWorld('snipWindow', api)
