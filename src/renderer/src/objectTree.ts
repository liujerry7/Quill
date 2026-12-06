import type { LifelineThing } from '../../shared/lifeline'

/** A row in the sidebar tree: one World thing, which is a Quill folder. */
export interface TreeNode {
  /** Unique per position in the tree. */
  key: string
  depth: number
  thing: LifelineThing
  children: TreeNode[]
}

const byName = (a: LifelineThing, b: LifelineThing) => a.name.localeCompare(b.name)

/**
 * The World's things, nested the way Lifeline nests them on its World page: each inside the thing
 * it sits in (`withinId`), every level by name. A thing whose place is missing, or part of a loop,
 * stands at the top instead, so nothing is out of reach.
 */
export function buildTree(things: LifelineThing[]): TreeNode[] {
  const byId = new Map(things.map((t) => [t.id, t]))
  // Where a thing sits, if that place is known and not reached back through itself.
  const placeOf = (thing: LifelineThing): string | null => {
    const seen = new Set([thing.id])
    for (let up = thing.withinId; up; up = byId.get(up)?.withinId ?? null) {
      if (seen.has(up)) return null
      seen.add(up)
    }
    return thing.withinId && byId.has(thing.withinId) ? thing.withinId : null
  }

  const inside = new Map<string | null, LifelineThing[]>()
  for (const thing of things) {
    const place = placeOf(thing)
    inside.set(place, [...(inside.get(place) ?? []), thing])
  }

  const grow = (thing: LifelineThing, depth: number, path: string[]): TreeNode => ({
    thing,
    key: [...path, thing.id].join('/'),
    depth,
    children: [...(inside.get(thing.id) ?? [])].sort(byName).map((t) => grow(t, depth + 1, [...path, thing.id])),
  })
  return [...(inside.get(null) ?? [])].sort(byName).map((t) => grow(t, 0, []))
}

/** Keys from the top of the tree down to the row for `thingId` (that row's key last). */
export function pathTo(nodes: TreeNode[], thingId: string): string[] | null {
  for (const n of nodes) {
    if (n.thing.id === thingId) return [n.key]
    const below = pathTo(n.children, thingId)
    if (below) return [n.key, ...below]
  }
  return null
}
