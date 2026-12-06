import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { LifelineThing } from '../../shared/lifeline'
import { buildTree, pathTo } from './objectTree.ts'

/** A World thing: `within` is where it sits, `also` the other places it sits in too. */
const thing = (id: string, within: string | null = null, also: string[] = []): LifelineThing => ({
  id,
  name: id,
  kind: null,
  icon: null,
  withinId: within,
  alsoWithinIds: also,
  projectIds: [],
})

/** The tree as "parent>child" paths, so a thing in two places shows twice. */
const shape = (things: LifelineThing[]): string[] => {
  const out: string[] = []
  const walk = (nodes: ReturnType<typeof buildTree>, trail: string[]) => {
    for (const n of nodes) {
      out.push([...trail, n.thing.id].join('>'))
      walk(n.children, [...trail, n.thing.id])
    }
  }
  walk(buildTree(things), [])
  return out
}

describe('the World as a tree', () => {
  it('nests each thing where it sits, by name', () => {
    assert.deepEqual(shape([thing('b', 'a'), thing('a'), thing('c', 'a')]), ['a', 'a>b', 'a>c'])
  })

  it('gives a thing a row in every place it sits in', () => {
    assert.deepEqual(shape([thing('house'), thing('shed'), thing('mower', 'shed', ['house'])]), [
      'house',
      'house>mower',
      'shed',
      'shed>mower',
    ])
  })

  it('stands a thing at the top when its place is unknown', () => {
    assert.deepEqual(shape([thing('orphan', 'gone')]), ['orphan'])
  })

  it('stands a thing at the top rather than inside itself', () => {
    assert.deepEqual(shape([thing('self', 'self')]), ['self'])
  })

  it('nests neither of two things that sit in each other', () => {
    // Each place would put a thing inside itself, so both stand at the top and stay reachable.
    assert.deepEqual(shape([thing('a', 'b'), thing('b', 'a')]), ['a', 'b'])
  })

  it('leaves a longer loop reachable too, every thing once', () => {
    assert.deepEqual(shape([thing('a', 'c'), thing('b', 'a'), thing('c', 'b')]), ['a', 'b', 'c'])
  })

  it('keeps a good place when only one of them loops', () => {
    // mower sits in shed (fine) and in itself-by-way-of-mower (dropped).
    assert.deepEqual(shape([thing('shed'), thing('mower', 'shed', ['mower'])]), ['shed', 'shed>mower'])
  })

  it('finds the keys down to a thing', () => {
    const tree = buildTree([thing('a'), thing('b', 'a'), thing('c', 'b')])
    assert.deepEqual(pathTo(tree, 'c'), ['a', 'a/b', 'a/b/c'])
    assert.equal(pathTo(tree, 'nobody'), null)
  })
})
