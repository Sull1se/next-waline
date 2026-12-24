import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createCommentsHandler, createIpRateLimiter } from 'next-waline/server'
const ARTICLE_ID = 'article-one'
const ARTICLE_KEY = `article:${ARTICLE_ID}`
const OTHER_ARTICLE_ID = 'article-two'
const BASE = 'https://example.test/api/comments'
const PARENT_ROOT_ID = '101'
const PARENT_REPLY_ID = '205'
function stubUpstream(handlers) {
  const listCalls = []
  const createCalls = []
  return {
    listCalls,
    createCalls,
    async listComments(params) {
      listCalls.push(params)
      if (!handlers.list) throw new Error('Unexpected list call')
      return handlers.list(params)
    },
    async createComment(payload) {
      createCalls.push(payload)
      if (!handlers.create) throw new Error('Unexpected create call')
      return handlers.create(payload)
    },
  }
}
function pageResult(topLevel, overrides = {}) {
  return {
    ok: true,
    page: {
      page: overrides.page ?? 1,
      totalPages: overrides.totalPages ?? 1,
      pageSize: 100,
      count: topLevel.length,
      topLevel,
    },
  }
}
function row(overrides = {}) {
  return {
    objectId: '1',
    pid: null,
    rid: null,
    nick: 'Guest',
    mail: 'guest@example.test',
    comment: '<p>Hello</p>',
    status: 'approved',
    sticky: 0,

    url: ARTICLE_KEY,
    time: 1759500000000,
    children: [],
    ...overrides,
  }
}
function makeRuntime({ rateLimitPerWindow = 1 } = {}) {
  return { rateLimiter: createIpRateLimiter({ clock: Date.now, maxPerWindow: rateLimitPerWindow }) }
}
function makeContext(runtime, { articleIds = [ARTICLE_ID] } = {}) {
  return {
    ...runtime,
    isDiscussionAllowed: (id) => articleIds.includes(id.slice('article:'.length)),
  }
}
function postRequest(body) {
  return new Request(BASE, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}
async function postJson(runtime, body, options = {}) {
  const { POST } = createCommentsHandler(makeContext(runtime, options))
  const response = await POST(postRequest(body))
  return { status: response.status, body: await response.json() }
}
function getRequest(discussion) {
  return new Request(`${BASE}?discussion=${encodeURIComponent(discussion)}&page=1&pageSize=10`, {
    method: 'GET',
  })
}
async function getJson(runtime, discussion, options = {}) {
  const { GET } = createCommentsHandler(makeContext(runtime, options))
  const response = await GET(getRequest(discussion))
  return { status: response.status, body: await response.json() }
}
const baseSubmission = { discussion: ARTICLE_KEY, comment: 'A reply', mail: 'guest@example.test' }
describe('Parent ID validation', () => {
  it('Top-level submissions omit both parent and root IDs', async () => {
    for (const parentId of [undefined, null, '']) {
      const upstream = stubUpstream({
        list: () => pageResult([]),
        create: (payload) => ({ ok: true, comment: row(payload) }),
      })
      const result = await postJson({ ...makeRuntime(), upstream }, { ...baseSubmission, parentId })
      assert.equal(result.status, 200)
      assert.equal(upstream.createCalls.length, 1)
      assert.ok(!('pid' in upstream.createCalls[0]), 'Unexpected pid')
      assert.ok(!('rid' in upstream.createCalls[0]), 'Unexpected rid')
      const dto = result.body.comment
      assert.equal(dto.pid, null)
      assert.equal(dto.rid, null)
    }
  })
  for (const bad of ['12a', '-1', '1.5', ' 1', '+1', 'e12', 123, {}, ['1'], '1'.repeat(20)]) {
    it(`Reject a malformed parent without fetching ${JSON.stringify(bad)}`, async () => {
      const upstream = stubUpstream({})
      const result = await postJson(
        { ...makeRuntime(), upstream },
        { ...baseSubmission, parentId: bad }
      )
      assert.equal(result.status, 400)
      assert.deepEqual(result.body, { error: 'INVALID_PARENT' })
      assert.equal(upstream.listCalls.length, 0)
      assert.equal(upstream.createCalls.length, 0)
    })
  }
  it('Allow a 19-digit parent ID without numeric conversion', async () => {
    const bigId = '9'.repeat(19)
    const upstream = stubUpstream({
      list: () => pageResult([row({ objectId: bigId })]),
      create: (payload) => ({ ok: true, comment: row(payload) }),
    })
    const result = await postJson(
      { ...makeRuntime(), upstream },
      { ...baseSubmission, parentId: bigId }
    )
    assert.equal(result.status, 200)
    const dto = result.body.comment
    assert.equal(dto.pid, bigId)
    assert.equal(dto.rid, bigId)
  })
})
describe('Resolving a parent in the selected discussion', () => {
  it('Resolve a root on the first page in oldest-first order', async () => {
    const upstream = stubUpstream({
      list: () => pageResult([row({ objectId: PARENT_ROOT_ID })]),
      create: (payload) => ({ ok: true, comment: row(payload) }),
    })
    const result = await postJson(
      { ...makeRuntime(), upstream },
      {
        ...baseSubmission,
        parentId: PARENT_ROOT_ID,
      }
    )
    assert.equal(result.status, 200)
    assert.equal(upstream.listCalls.length, 1)
    const scan = upstream.listCalls[0]
    assert.equal(scan.path, ARTICLE_KEY)
    assert.equal(scan.page, 1)
    assert.equal(scan.pageSize, 100)
    assert.equal(scan.sortBy, 'insertedAt_asc')
    assert.deepEqual(upstream.createCalls[0], {
      url: ARTICLE_KEY,
      comment: baseSubmission.comment,
      mail: baseSubmission.mail,
      nick: 'Guest',
      pid: '101',
      rid: '101',
    })
  })
  it('Scan through the third page to find the parent', async () => {
    const upstream = stubUpstream({
      list: (params) => {
        const pages = [
          pageResult([row({ objectId: '2' })], { page: 1, totalPages: 3 }),
          pageResult([row({ objectId: '3' })], { page: 2, totalPages: 3 }),
          pageResult([row({ objectId: PARENT_ROOT_ID }), row({ objectId: '9' })], {
            page: 3,
            totalPages: 3,
          }),
        ]
        return pages[params.page - 1]
      },
      create: (payload) => ({ ok: true, comment: row(payload) }),
    })
    const result = await postJson(
      { ...makeRuntime(), upstream },
      {
        ...baseSubmission,
        parentId: PARENT_ROOT_ID,
      }
    )
    assert.equal(result.status, 200)
    assert.equal(upstream.listCalls.length, 3)
    assert.equal(upstream.createCalls[0].pid, '101')
    assert.equal(upstream.createCalls[0].rid, '101')
  })
  it('Keep the root ID when replying to a reply', async () => {
    const upstream = stubUpstream({
      list: () =>
        pageResult([
          row({
            objectId: PARENT_ROOT_ID,
            children: [
              row({
                objectId: PARENT_REPLY_ID,
                pid: PARENT_ROOT_ID,
                rid: PARENT_ROOT_ID,
                children: undefined,
              }),
            ],
          }),
        ]),
      create: (payload) => ({ ok: true, comment: row(payload) }),
    })
    const result = await postJson(
      { ...makeRuntime(), upstream },
      {
        ...baseSubmission,
        parentId: PARENT_REPLY_ID,
      }
    )
    assert.equal(result.status, 200)
    assert.equal(upstream.createCalls[0].pid, PARENT_REPLY_ID)
    assert.equal(upstream.createCalls[0].rid, PARENT_ROOT_ID)
    const dto = result.body.comment
    assert.equal(dto.pid, PARENT_REPLY_ID)
    assert.equal(dto.rid, PARENT_ROOT_ID)
  })
  it('Derive the containing root when a child has no root ID', async () => {
    const upstream = stubUpstream({
      list: () =>
        pageResult([
          row({
            objectId: PARENT_ROOT_ID,
            children: [
              row({
                objectId: PARENT_REPLY_ID,
                pid: PARENT_ROOT_ID,
                rid: undefined,
                children: undefined,
              }),
            ],
          }),
        ]),
      create: (payload) => ({ ok: true, comment: row(payload) }),
    })
    const result = await postJson(
      { ...makeRuntime(), upstream },
      {
        ...baseSubmission,
        parentId: PARENT_REPLY_ID,
      }
    )
    assert.equal(result.status, 200)
    assert.equal(upstream.createCalls[0].rid, PARENT_ROOT_ID)
  })
})
describe('Missing and invisible parents', () => {
  it('Return 404 without writing when no page contains the parent', async () => {
    const upstream = stubUpstream({
      list: () =>
        pageResult(
          [
            row({
              objectId: '2',
              children: [row({ objectId: '3', children: undefined })],
            }),
          ],
          { totalPages: 2 }
        ),
    })
    const result = await postJson(
      { ...makeRuntime(), upstream },
      {
        ...baseSubmission,
        parentId: PARENT_ROOT_ID,
      }
    )
    assert.equal(result.status, 404)
    assert.deepEqual(result.body, { error: 'NOT_FOUND' })
    assert.equal(upstream.createCalls.length, 0)
  })
  it('Do not reveal a parent in another discussion', async () => {
    const upstream = stubUpstream({
      list: () => pageResult([]),
    })
    const result = await postJson(
      { ...makeRuntime(), upstream },
      { ...baseSubmission, parentId: '888' },
      { articleIds: [ARTICLE_ID, OTHER_ARTICLE_ID] }
    )
    assert.equal(result.status, 404)
    assert.deepEqual(result.body, { error: 'NOT_FOUND' })
    assert.ok(upstream.listCalls.every((call) => call.path === ARTICLE_KEY))
    assert.equal(upstream.createCalls.length, 0)
  })
  it('A missing parent consumes no submission quota', async () => {
    const upstream = stubUpstream({
      list: () => pageResult([]),
      create: (payload) => ({ ok: true, comment: row(payload) }),
    })
    const runtime = { ...makeRuntime({ rateLimitPerWindow: 1 }), upstream }
    const missing = await postJson(runtime, { ...baseSubmission, parentId: '777' })
    assert.equal(missing.status, 404)
    const top = await postJson(runtime, baseSubmission)
    assert.equal(top.status, 200)
  })
})
describe('Incomplete parent scans', () => {
  it('An upstream outage returns 502 without writing or consuming quota', async () => {
    const upstream = stubUpstream({
      list: () => ({ ok: false, failure: { kind: 'unavailable', reason: 'Network error' } }),
      create: (payload) => ({ ok: true, comment: row(payload) }),
    })
    const runtime = { ...makeRuntime({ rateLimitPerWindow: 1 }), upstream }
    const failed = await postJson(runtime, { ...baseSubmission, parentId: PARENT_ROOT_ID })
    assert.equal(failed.status, 502)
    assert.deepEqual(failed.body, { error: 'UPSTREAM_UNAVAILABLE' })
    assert.equal(upstream.createCalls.length, 0)
    const top = await postJson(runtime, baseSubmission)
    assert.equal(top.status, 200)
  })
  it('Report a page cap as an incomplete scan instead of a missing parent', async () => {
    const upstream = stubUpstream({
      list: () => pageResult([row({ objectId: '2' })], { totalPages: 150 }),
    })
    const result = await postJson(
      { ...makeRuntime(), upstream },
      {
        ...baseSubmission,
        parentId: PARENT_ROOT_ID,
      }
    )
    assert.equal(result.status, 502)
    assert.deepEqual(result.body, { error: 'UPSTREAM_INVALID_RESPONSE' })
    assert.equal(upstream.listCalls.length, 100)
    assert.equal(upstream.createCalls.length, 0)
  })
  it('Reject nested children before a write', async () => {
    const upstream = stubUpstream({
      list: () =>
        pageResult([
          row({
            objectId: '2',
            children: [row({ objectId: '3', children: [row({ objectId: '4' })] })],
          }),
        ]),
    })
    const result = await postJson(
      { ...makeRuntime(), upstream },
      {
        ...baseSubmission,
        parentId: PARENT_ROOT_ID,
      }
    )
    assert.equal(result.status, 502)
    assert.deepEqual(result.body, { error: 'UPSTREAM_INVALID_RESPONSE' })
    assert.equal(upstream.createCalls.length, 0)
  })
})
describe('Filtering fields and rolling back rejections', () => {
  it('Only forward server-derived relationship fields', async () => {
    const upstream = stubUpstream({
      list: () => pageResult([row({ objectId: PARENT_ROOT_ID })]),
      create: (payload) => ({ ok: true, comment: row(payload) }),
    })
    const result = await postJson(
      { ...makeRuntime(), upstream },
      {
        ...baseSubmission,
        parentId: PARENT_ROOT_ID,
        pid: '99999',
        rid: '88888',
        at: 'Untrusted name',
        url: 'https://example.test/untrusted',
        link: 'https://example.test/untrusted',
        user_id: 'x',
      }
    )
    assert.equal(result.status, 200)
    assert.deepEqual(upstream.createCalls[0], {
      url: ARTICLE_KEY,
      comment: baseSubmission.comment,
      mail: baseSubmission.mail,
      nick: 'Guest',
      pid: '101',
      rid: '101',
    })
  })
  it('A confirmed duplicate returns 409 and releases quota', async () => {
    const upstream = stubUpstream({
      list: () => pageResult([row({ objectId: PARENT_ROOT_ID })]),
      create: (payload) =>
        'pid' in payload
          ? { ok: false, failure: { kind: 'rejected', code: 'DUPLICATE_CONTENT' } }
          : { ok: true, comment: row(payload) },
    })
    const runtime = { ...makeRuntime({ rateLimitPerWindow: 1 }), upstream }
    const duplicate = await postJson(runtime, { ...baseSubmission, parentId: PARENT_ROOT_ID })
    assert.equal(duplicate.status, 409)
    assert.deepEqual(duplicate.body, { error: 'DUPLICATE_CONTENT' })
    const top = await postJson(runtime, baseSubmission)
    assert.equal(top.status, 200)
  })
  it('Map upstream rate limits to 429', async () => {
    const upstream = stubUpstream({
      list: () => pageResult([row({ objectId: PARENT_ROOT_ID })]),
      create: () => ({
        ok: false,
        failure: { kind: 'rejected', code: 'RATE_LIMITED' },
      }),
    })
    const result = await postJson(
      { ...makeRuntime(), upstream },
      {
        ...baseSubmission,
        parentId: PARENT_ROOT_ID,
      }
    )
    assert.equal(result.status, 429)
    assert.deepEqual(result.body, { error: 'RATE_LIMITED' })
  })
})
describe('Normalizing numeric IDs', () => {
  it('Resolve a numeric root and return decimal strings', async () => {
    const upstream = stubUpstream({
      list: () =>
        pageResult([row({ objectId: 101, sticky: null }), row({ objectId: 102, sticky: null })]),
      create: (payload) => ({ ok: true, comment: row({ objectId: 300, ...payload }) }),
    })
    const result = await postJson(
      { ...makeRuntime(), upstream },
      { ...baseSubmission, parentId: '101' }
    )
    assert.equal(result.status, 200)
    assert.deepEqual(upstream.createCalls[0].pid, '101')
    assert.deepEqual(upstream.createCalls[0].rid, '101')
    const dto = result.body.comment
    assert.equal(dto.objectId, '300')
    assert.equal(dto.pid, '101')
    assert.equal(dto.rid, '101')
    assert.equal(dto.sticky, false)
  })
  it('Normalize a numeric reply target and root', async () => {
    const upstream = stubUpstream({
      list: () =>
        pageResult([
          row({
            objectId: 101,
            children: [row({ objectId: 205, pid: 101, rid: 101, children: undefined })],
          }),
        ]),
      create: (payload) => ({ ok: true, comment: row({ objectId: 301, ...payload }) }),
    })
    const result = await postJson(
      { ...makeRuntime(), upstream },
      { ...baseSubmission, parentId: '205' }
    )
    assert.equal(result.status, 200)
    assert.deepEqual(upstream.createCalls[0].pid, '205')
    assert.deepEqual(upstream.createCalls[0].rid, '101')
    const dto = result.body.comment
    assert.equal(dto.pid, '205')
    assert.equal(dto.rid, '101')
  })
  it('Normalize numeric IDs and sticky flags on reads', async () => {
    const upstream = stubUpstream({
      list: () =>
        pageResult([
          row({
            objectId: 7,
            sticky: 1,
            children: [row({ objectId: 8, pid: 7, rid: 7, children: undefined })],
          }),
        ]),
    })
    const result = await getJson({ ...makeRuntime(), upstream }, ARTICLE_KEY)
    assert.equal(result.status, 200)
    const comments = result.body.comments
    assert.equal(comments[0].objectId, '7')
    assert.equal(comments[0].sticky, true)
    assert.equal(comments[1].objectId, '8')
    assert.equal(comments[1].pid, '7')
    assert.equal(comments[1].rid, '7')
  })
  it('Fail the page when IDs are fractional, negative or objects', async () => {
    for (const bad of [1.5, -3, { id: 1 }, ['7']]) {
      const upstream = stubUpstream({ list: () => pageResult([row({ objectId: bad })]) })
      const result = await getJson({ ...makeRuntime(), upstream }, ARTICLE_KEY)
      assert.equal(result.status, 502)
      assert.deepEqual(result.body, { error: 'UPSTREAM_INVALID_RESPONSE' })
    }
  })
})
