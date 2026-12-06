import type { AppApi } from '../shared/app'
import type { FilesApi } from '../shared/files'
import type { LifelineApi } from '../shared/lifeline'
import type { PagesApi } from '../shared/pages'
import type { ReadApi } from '../shared/read'
import type { SnipApi, SnipWindowApi } from '../shared/snip'

declare global {
  interface Window {
    quill: {
      app: AppApi
      pages: PagesApi
      ink: ReadApi
      lifeline: LifelineApi
      files: FilesApi
      /** Register a save to finish before the window closes. Returns an unsubscribe. */
      onFlushRequest(fn: () => Promise<void>): () => void
      snip: SnipApi
    }
    /** Only in the snip windows (the selection overlay, the solution window, the hidden renderer). */
    snipWindow: SnipWindowApi
  }
}

export {}
