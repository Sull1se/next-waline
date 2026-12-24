import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readBoundedUtf8Body } from '../dist/server/bounded-body.js'
describe('readBoundedUtf8Body', () => {
  it('Decode split UTF-8 at the exact byte limit and handle empty bodies', async () => {
    const bytes = new TextEncoder().encode('A汉😀Z')
    const chunks = [bytes.slice(0, 2), bytes.slice(2, 5), bytes.slice(5)]
    let index = 0
    const stream = new ReadableStream(
      {
        pull(controller) {
          if (index === chunks.length) controller.close()
          else controller.enqueue(chunks[index++])
        },
      },
      { highWaterMark: 0 }
    )
    assert.deepEqual(await readBoundedUtf8Body(stream, bytes.byteLength), {
      ok: true,
      text: 'A汉😀Z',
    })
    assert.deepEqual(await readBoundedUtf8Body(null, 1), { ok: true, text: '' })
  })
  it('Reject oversized Content-Length without pulling any bytes', async () => {
    let pulls = 0
    let canceled = false
    const stream = new ReadableStream(
      {
        pull() {
          pulls += 1
        },
        cancel() {
          canceled = true
          return new Promise(() => undefined)
        },
      },
      { highWaterMark: 0 }
    )
    const result = await readBoundedUtf8Body(stream, 4, { contentLength: '5' })
    assert.deepEqual(result, { ok: false, reason: 'too-large' })
    assert.equal(pulls, 0)
    assert.equal(canceled, true)
  })
  it('Stop at the first oversized chunk even without Content-Length', async () => {
    let pulls = 0
    let canceled = false
    const stream = new ReadableStream(
      {
        pull(controller) {
          pulls += 1
          if (pulls === 1) controller.enqueue(new Uint8Array(4))
          else if (pulls === 2) controller.enqueue(new Uint8Array(1))
          else controller.close()
        },
        cancel() {
          canceled = true
        },
      },
      { highWaterMark: 0 }
    )
    const result = await readBoundedUtf8Body(stream, 4)
    assert.deepEqual(result, { ok: false, reason: 'too-large' })
    assert.equal(pulls, 2)
    assert.equal(canceled, true)
  })
  it('A stalled read and cancel cannot block the deadline', async () => {
    let canceled = false
    const stream = new ReadableStream(
      {
        pull() {
          return new Promise(() => undefined)
        },
        cancel() {
          canceled = true
          return new Promise(() => undefined)
        },
      },
      { highWaterMark: 0 }
    )
    const started = Date.now()
    const result = await readBoundedUtf8Body(stream, 10, { timeoutMs: 25 })
    assert.deepEqual(result, { ok: false, reason: 'timeout' })
    assert.ok(Date.now() - started < 500)
    assert.equal(canceled, true)
  })
})
