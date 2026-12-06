import type { LifelineThing } from '../../shared/lifeline'

/** A row in the sidebar tree: one World thing, which is a Quill folder. */
export interface TreeNode {
  /** Unique per position in the tree, since a thing in several places has a row in each. */
  key: string
  depth: number
  thing: LifelineThing
  children: TreeNode[]
}

const byName = (a: TreeNode, b: TreeNode) => a.thing.name.localeCompare(b.thing.name)

/**
 * The World's things, nested the way Lifeline nests them on its World page: each inside the things
 * it sits in — `withinId` and any `alsoWithinIds`, because the World is a web and a thing can sit
 * in several places at once, where it shows in each. A place Quill doesn't know, or one that would
 * put a thing inside itself, is dropped; a thing left with no place at all stands at the top, so
 * nothing is out of reach.
 */
export function buildTree(things: LifelineThing[]): TreeNode[] {
  const byId = new Map(things.map((t) => [t.id, t]))
  const placesOf = (t: LifelineThing) => [
    ...new Set([t.withinId, ...(t.alsoWithinIds ?? [])].filter((id): id is string => !!id && id !== t.id && byId.has(id))),
  ]

  /** Whether `id` sits inside `inner` by some chain of places, so nesting it there would loop. */
  const sitsInside = (id: string, inner: string): boolean => {
    const seen = new Set<string>()
    const walk = (current: string): boolean => {
      if (current === inner) return true
      if (seen.has(current)) return false
      seen.add(current)
      const thing = byId.get(current)
      return !!thing && placesOf(thing).some(walk)
    }
    return walk(id)
  }

  const inside = new Map<string | null, LifelineThing[]>()
  for (const thing of things) {
    const places = placesOf(thing).filter((place) => !sitsInside(place, thing.id))
    for (const place of places.length > 0 ? places : [null]) {
      inside.set(place, [...(inside.get(place) ?? []), thing])
    }
  }

  const grow = (thing: LifelineThing, depth: number, path: string[]): TreeNode => ({
    thing,
    key: [...path, thing.id].join('/'),
    depth,
    // Already open further up this branch: show the row, but don't grow it again.
    children: path.includes(thing.id)
      ? []
      : (inside.get(thing.id) ?? []).map((t) => grow(t, depth + 1, [...path, thing.id])).sort(byName),
  })
  return (inside.get(null) ?? []).map((t) => grow(t, 0, [])).sort(byName)
}

/** Keys from the top of the tree down to a row for `thingId` (that row's key last). */
export function pathTo(nodes: TreeNode[], thingId: string): string[] | null {
  for (const n of nodes) {
    if (n.thing.id === thingId) return [n.key]
    const below = pathTo(n.children, thingId)
    if (below) return [n.key, ...below]
  }
  return null
}
