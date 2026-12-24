import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { Comments } from 'next-waline'
import {
  groupThreads,
  replyTargetAuthor,
  classifySubmitFailure,
  submitComment,
} from 'next-waline/headless'

const rootRow = {
  objectId: '1',
  pid: null,
  rid: null,
  time: 10,
  author: 'Reader',
  html: '<p>One</p>',
}
const page = (row = rootRow) => Response.json({ total: 1, comments: [row] })

test('thread grouping tolerates reordering and hides orphan replies', () => {
  const reply = { ...rootRow, objectId: '2', pid: '1', rid: '1', author: 'Guest' }
  const nested = { ...reply, objectId: '3', pid: '2' }
  const orphan = { ...reply, objectId: '4', rid: '42' }
  assert.deepEqual(groupThreads([reply, rootRow, nested, orphan]), [
    { root: rootRow, replies: [reply, nested] },
  ])
  assert.equal(replyTargetAuthor(nested, new Map([['2', reply]])), 'Guest')
  assert.equal(classifySubmitFailure('RATE_LIMITED').kind, 'rejected-confirmed')
  assert.equal(classifySubmitFailure(null).kind, 'unconfirmed')
})

test('external submission endpoints are rejected without sending the email', async (t) => {
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => {
    requests++
  })
  for (const endpoint of ['//example.test/comments', 'https://example.test', '/\\example.test']) {
    const result = await submitComment({
      endpoint,
      discussion: 'one',
      mail: 'guest@example.test',
      comment: 'hi',
      signal: new AbortController().signal,
    })
    assert.equal(result.ok, false)
  }
  assert.equal(requests, 0)
})

test('the interactive form drops stale loads, serializes submits and keeps drafts on uncertain results', async (t) => {
  const dom = new JSDOM('<div id="app"></div>', { url: 'https://example.test' })
  const { window } = dom
  for (const [key, value] of Object.entries({
    window,
    document: window.document,
    FormData: window.FormData,
    IS_REACT_ACT_ENVIRONMENT: true,
  })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old)
      else delete globalThis[key]
    })
  }
  const { createRoot } = await import('react-dom/client')
  const app = createRoot(document.querySelector('#app'))
  const writes = []
  let oldLoad, complete
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (init.method === 'POST') {
      writes.push(JSON.parse(init.body))
      return new Promise((resolve) => {
        complete = resolve
      })
    }
    if (url.includes('discussion=old'))
      return new Promise((resolve) => {
        oldLoad = resolve
      })
    return page()
  })
  try {
    await act(async () => app.render(h(Comments, { discussionId: 'old' })))
    await act(async () => app.render(h(Comments, { discussionId: 'new' })))
    await act(async () => oldLoad(page({ ...rootRow, author: 'Old visitor' })))
    assert.doesNotMatch(document.body.textContent, /Old visitor/)
    assert.match(document.body.textContent, /Reader/)
    await act(async () => document.querySelector('article button').click())
    const form = document.querySelector('form')
    const area = form.querySelector('textarea')
    const mail = form.querySelector('[name=mail]')
    assert.equal(document.activeElement, area)
    area.value = 'draft'
    mail.value = 'guest@example.test'
    const submit = () =>
      form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
    await act(async () => {
      submit()
      submit()
    })
    assert.equal(writes.length, 1)
    assert.equal(writes[0].parentId, '1')
    assert.equal(writes[0].discussion, 'new')
    await act(async () =>
      complete(Response.json({ error: 'UPSTREAM_UNAVAILABLE' }, { status: 502 }))
    )
    assert.match(document.querySelector('[role=alert]').textContent, /uncertain/)
    assert.equal(area.value, 'draft')
    assert.equal(writes.length, 1)
    await act(async () => submit())
    await act(async () => complete(Response.json({ comment: rootRow })))
    assert.equal(mail.value, '')
    assert.equal(area.value, '')
    assert.match(document.body.textContent, /Submitted/)
  } finally {
    await act(async () => app.unmount())
    window.close()
  }
})
