// Synthetic, process-local data. Nothing in this demo needs an external service.
let nextId = 3
const roots = [
  {
    objectId: '1',
    nick: 'Guide',
    type: 'administrator',
    time: Date.now() - 3600000,
    comment:
      '<p>Try replying to the question below. The replies stay with their original thread.</p>',
    children: [
      {
        objectId: '2',
        pid: '1',
        rid: '1',
        nick: 'Reader',
        time: Date.now() - 1800000,
        comment: '<p>What happens when I reply to a reply?</p>',
      },
    ],
  },
]
export const demoUpstream = {
  async listComments({ page, pageSize, sortBy }) {
    const sorted = sortBy === 'insertedAt_desc' ? [...roots].reverse() : roots
    return {
      ok: true,
      page: {
        page,
        pageSize,
        totalPages: Math.ceil(roots.length / pageSize),
        count: roots.length,
        topLevel: sorted.slice((page - 1) * pageSize, page * pageSize),
      },
    }
  },
  async createComment({ comment, nick, pid, rid }) {
    const escaped = comment
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('\n', '<br>')
    const row = {
      objectId: String(nextId++),
      comment: '<p>' + escaped + '</p>',
      nick,
      pid,
      rid,
      time: Date.now(),
    }
    if (rid) {
      const root = roots.find((item) => item.objectId === rid)
      if (!root || root.children.length >= 50)
        return { ok: false, failure: { kind: 'rejected', code: 'REJECTED' } }
      root.children.push(row)
    } else {
      roots.push({ ...row, children: [] })
      if (roots.length > 50) roots.shift()
    }
    return { ok: true, comment: row }
  },
}
