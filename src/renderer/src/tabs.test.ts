import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { afterClosing, closeTab, keyOf, moveTab, neighbour, openTab, pruneTabs, type TabItem } from './tabs.ts'

const page = (id: string): TabItem => ({ kind: 'page', id })
const file = (id: string): TabItem => ({ kind: 'file', id })
const ids = (tabs: readonly TabItem[]) => tabs.map((t) => `${t.kind[0]}${t.id}`).join(',')

describe('what is open', () => {
  it('puts a new tab after the one you are on', () => {
    const tabs = [page('a'), page('b'), page('c')]
    assert.equal(ids(openTab(tabs, page('d'), 'page:a')), 'pa,pd,pb,pc')
  })

  it('puts it at the end when nothing is active', () => {
    assert.equal(ids(openTab([page('a')], page('b'), null)), 'pa,pb')
  })

  it('leaves one that is already open where it is', () => {
    const tabs = [page('a'), page('b')]
    assert.equal(ids(openTab(tabs, page('a'), 'page:b')), 'pa,pb')
  })

  it('tells a page from a file with the same id', () => {
    const tabs = [page('x')]
    assert.equal(ids(openTab(tabs, file('x'), 'page:x')), 'px,fx')
    assert.equal(keyOf(file('x')), 'file:x')
  })
})

describe('closing', () => {
  it('shows the tab to the right', () => {
    const tabs = [page('a'), page('b'), page('c')]
    assert.equal(afterClosing(tabs, 'page:b'), 'page:c')
    assert.equal(ids(closeTab(tabs, 'page:b')), 'pa,pc')
  })

  it('shows the last one when the rightmost closes', () => {
    assert.equal(afterClosing([page('a'), page('b')], 'page:b'), 'page:a')
  })

  it('shows nothing once the last tab closes', () => {
    assert.equal(afterClosing([page('a')], 'page:a'), null)
    assert.equal(afterClosing([page('a')], 'page:zz'), null)
  })
})

describe('reordering', () => {
  it('drops a tab where it was dragged', () => {
    const tabs = [page('a'), page('b'), page('c')]
    assert.equal(ids(moveTab(tabs, 0, 2)), 'pb,pc,pa')
    assert.equal(ids(moveTab(tabs, 2, 0)), 'pc,pa,pb')
  })

  it('leaves the order alone when a tab lands where it was', () => {
    const tabs = [page('a'), page('b')]
    assert.equal(ids(moveTab(tabs, 1, 1)), 'pa,pb')
    assert.equal(ids(moveTab(tabs, 5, 0)), 'pa,pb')
  })
})

describe('stepping and pruning', () => {
  it('wraps round at either end', () => {
    const tabs = [page('a'), page('b'), page('c')]
    assert.equal(neighbour(tabs, 'page:c', 1), 'page:a')
    assert.equal(neighbour(tabs, 'page:a', -1), 'page:c')
    assert.equal(neighbour([], null, 1), null)
  })

  it('drops tabs whose page or file has gone, and keeps Lifeline files', () => {
    const tabs: TabItem[] = [page('a'), file('f'), { kind: 'lifeline', id: 'L' }, page('gone')]
    assert.equal(ids(pruneTabs(tabs, ['a'], ['f'])), 'pa,ff,lL')
  })
})
