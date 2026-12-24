import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createCommentsHandler,
  createHttpWalineUpstreamClient,
  createIpRateLimiter,
} from 'next-waline/server'

const url = 'https://example.test/api/comments'
const discussion = 'abc:1'
const get = () => new Request(url + '?discussion=' + discussion)
const post = (change = {}) =>
  new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ discussion, mail: 'sample@example.test', comment: 'A note', ...change }),
  })
const raw = {
  objectId: 1,
  time: 100,
  comment: '<p>Some <strong>bold</strong> text</p>',
  mail: 'sample@example.test',
  privateField: 'example value',
}
const page = (data = [raw]) => ({
  ok: true,
  page: { page: 1, pageSize: 10, totalPages: 1, count: data.length, topLevel: data },
})
const handlers = (upstream, options = {}) =>
  createCommentsHandler({
    upstream,
    isDiscussionAllowed: async (id) => id === discussion,
    ...options,
  })

test('list and creation project a fixed set of fields and limit rich text', async () => {
  const row = {
    ...raw,
    comment:
      '<p style="x">Hello <strong>reader</strong></p><img src="image.png"/><script>ignored</script><a href="https://example.test" onclick="ignored">Go</a>',
  }
  const { GET, POST } = handlers({
    listComments: async () => page([row]),
    createComment: async () => ({ ok: true, comment: row }),
  })
  for (const response of [await GET(get()), await POST(post())]) {
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const body = await response.json()
    const dto = body.comment ?? body.comments[0]
    assert.deepEqual(Object.keys(dto).sort(), [
      'author',
      'html',
      'objectId',
      'ownerBadge',
      'pid',
      'rid',
      'sticky',
      'time',
    ])
    assert.equal(dto.author, 'Guest')
    assert.match(dto.html, /<strong>reader<\/strong>/)
    assert.match(dto.html, /rel="nofollow ugc noreferrer"/)
    assert.doesNotMatch(dto.html, /style|onclick|script|ignored|img/)
  }
})

test('unpublished discussions and invalid inputs do not touch the upstream', async () => {
  let calls = 0
  const fail = async () => {
    calls++
    throw Error()
  }
  const { GET, POST } = handlers({ createComment: fail, listComments: fail })
  assert.equal((await GET(new Request(url + '?discussion=private'))).status, 404)
  assert.equal((await POST(post({ discussion: 'private' }))).status, 404)
  for (const change of [
    { comment: ' ' },
    { comment: 'a'.repeat(2001) },
    { nick: 'n'.repeat(33) },
    { mail: 'no-domain' },
    { discussion: '../no' },
    { comment: 'a'.repeat(66000) },
  ]) {
    assert.equal((await POST(post(change))).status, 400)
  }
  assert.equal((await POST(new Request(url, { method: 'POST', body: '{}' }))).status, 400)
  assert.equal(calls, 0)
})

test('failure details stay private and an uncertain write consumes a reservation', async () => {
  let requests = 0
  const { POST } = handlers({
    async createComment() {
      requests++
      throw Error('private reason')
    },
  })
  const first = await POST(post())
  assert.equal(first.status, 502)
  assert.deepEqual(await first.json(), { error: 'UPSTREAM_UNAVAILABLE' })
  assert.equal((await POST(post())).status, 429)
  assert.equal(requests, 1)
})

test('concurrent writes are limited before dispatch and expire at the window boundary', async () => {
  let now = 1
  const limiter = createIpRateLimiter({
    clock: () => now,
    windowMs: 100,
    maxPerWindow: 1,
    maxBuckets: 1,
  })
  const { POST } = handlers(
    { createComment: async () => ({ ok: true, comment: raw }) },
    { rateLimiter: limiter }
  )
  assert.deepEqual(
    (await Promise.all([POST(post()), POST(post())])).map((r) => r.status).sort(),
    [200, 429]
  )
  assert.equal(limiter.reserve('different').ok, false)
  now = 101
  assert.equal(limiter.reserve('different').ok, true)
})

test('a paused handler returns 503 for both methods', async () => {
  const { GET, POST } = handlers({}, { paused: () => true })
  for (const result of [await GET(get()), await POST(post())]) assert.equal(result.status, 503)
})

test('a reply cannot claim a root outside its visible thread', async () => {
  const { POST } = handlers({
    listComments: async () => page([{ ...raw, children: [{ objectId: 2, rid: 3 }] }]),
  })
  assert.deepEqual(await (await POST(post({ parentId: '2' }))).json(), {
    error: 'UPSTREAM_INVALID_RESPONSE',
  })
})

test('the HTTP transport rejects redirects, malformed JSON, oversized and mismatched pages', async () => {
  for (const response of [
    new Response('', { status: 302 }),
    new Response('not json'),
    new Response('x'.repeat(1025)),
    Response.json({
      errno: 0,
      data: { page: 2, pageSize: 10, totalPages: 2, count: 11, data: [] },
    }),
  ]) {
    const api = createHttpWalineUpstreamClient({
      baseUrl: 'https://example.test',
      maxResponseBytes: 1024,
      fetchImpl: async (_url, init) => {
        assert.equal(init.redirect, 'manual')
        return response
      },
    })
    const result = await api.listComments({
      path: discussion,
      page: 1,
      pageSize: 10,
      sortBy: 'insertedAt_asc',
    })
    assert.equal(result.ok, false)
  }
})

test('only configured origins without credentials or paths are accepted', () => {
  for (const baseUrl of [
    'http://example.test',
    'https://example.test/path',
    'https://example.test#x',
    'invalid',
  ]) {
    assert.throws(() => createHttpWalineUpstreamClient({ baseUrl }))
  }
  assert.doesNotThrow(() => createHttpWalineUpstreamClient({ baseUrl: 'http://localhost:8360' }))
})
