import { AssetRecordType, createShapeId, type Editor } from 'tldraw'
import type { NoteImage } from '../../shared/snip'

const GAP = 24
/** Widest a picture goes on the page, so a big snip doesn't dwarf the handwriting. */
const MAX_WIDTH = 640

/**
 * Puts pictures (a snipped problem and its solution) below everything on the page, left-aligned
 * with it, one under another, and scrolls there.
 */
export function insertNotes(editor: Editor, images: NoteImage[]) {
  const bounds = editor.getCurrentPageBounds()
  const x = bounds ? bounds.minX : 0
  const top = bounds ? bounds.maxY + GAP * 2 : 0
  let y = top
  editor.markHistoryStoppingPoint('add to notes')
  for (const image of images) {
    const scale = Math.min(1, MAX_WIDTH / image.w)
    const w = image.w * scale
    const h = image.h * scale
    const assetId = AssetRecordType.createId()
    editor.createAssets([
      {
        id: assetId,
        typeName: 'asset',
        type: 'image',
        props: { name: image.name, src: image.src, w: image.w, h: image.h, mimeType: 'image/png', isAnimated: false },
        meta: {},
      },
    ])
    editor.createShape({ id: createShapeId(), type: 'image', x, y, props: { assetId, w, h } })
    y += h + GAP
  }
  // Bring the top of what was added near the top of the window.
  const viewport = editor.getViewportPageBounds()
  editor.centerOnPoint({ x: viewport.center.x, y: top + viewport.h / 2 - GAP * 2 }, { animation: { duration: 300 } })
}
