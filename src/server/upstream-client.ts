import { readBoundedUtf8Body } from './bounded-body.js'

export type UpstreamSortBy = 'insertedAt_desc' | 'insertedAt_asc'

export type UpstreamCommentRow = Record<string, unknown>

export interface UpstreamListPage {
  page: number
  totalPages: number
  pageSize: number
  count: number
  topLevel: UpstreamCommentRow[]
}

export type UpstreamRejectionCode =
  'DUPLICATE_CONTENT' | 'RATE_LIMITED' | 'REJECTED' | 'INVALID_FIELD'

export type UpstreamFailure =
  | { kind: 'unavailable'; reason: string }
  | { kind: 'invalid-response'; reason: string }
  | { kind: 'rejected'; code: UpstreamRejectionCode; detail?: string; field?: string }

export type UpstreamListResult =
  { ok: true; page: UpstreamListPage } | { ok: false; failure: UpstreamFailure }

export type UpstreamCreateResult =
  { ok: true; comment: UpstreamCommentRow } | { ok: false; failure: UpstreamFailure }

export interface WalineUpstreamClient {
  listComments(params: {
    path: string
    page: number
    pageSize: number
    sortBy: UpstreamSortBy
  }): Promise<UpstreamListResult>
  createComment(payload: {
    url: string
    comment: string
    mail: string
    nick?: string
    pid?: string
    rid?: string
  }): Promise<UpstreamCreateResult>
}

export class CommentsAdapterConfigError extends Error {}

export const DEFAULT_UPSTREAM_TIMEOUT_MS = 10_000
export const DEFAULT_UPSTREAM_MAX_RESPONSE_BYTES = 1_000_000

// The application supplies a fixed, trusted origin. Only loopback may use cleartext.
export function validateUpstreamBaseUrl(value: string): string {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new CommentsAdapterConfigError('Invalid Waline origin')
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
  if (
    (parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:')) ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== '/' ||
    parsed.search ||
    parsed.hash
  )
    throw new CommentsAdapterConfigError('Expected a Waline HTTPS origin or HTTP loopback origin')
  return parsed.origin
}

type FetchLike = (
  url: string,
  init?: {
    method?: string
    headers?: Record<string, string>
    body?: string
    signal?: AbortSignal
    redirect?: 'manual'
    cache?: 'no-store'
  }
) => Promise<{
  status: number
  headers: { get(name: string): string | null }
  body: ReadableStream<Uint8Array> | null
}>

interface TransportResult {
  ok: true
  status: number
  body: unknown
}

function transportFailure(
  kind: 'unavailable' | 'invalid-response',
  reason: string
): {
  ok: false
  failure: UpstreamFailure
} {
  return { ok: false, failure: { kind, reason } }
}

async function requestJson(
  fetchImpl: FetchLike,
  url: string,
  init: { method: 'GET' } | { method: 'POST'; jsonBody: string },
  timeoutMs: number,
  maxResponseBytes: number
): Promise<TransportResult | { ok: false; failure: UpstreamFailure }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(url, {
      method: init.method,
      ...(init.method === 'POST'
        ? { headers: { 'content-type': 'application/json' }, body: init.jsonBody }
        : {}),
      signal: controller.signal,
      redirect: 'manual',
      cache: 'no-store',
    })
    if (response.status >= 300 && response.status < 400) {
      try {
        void response.body?.cancel().catch(() => undefined)
      } catch {
        // Redirects are rejected even if the stream cannot be cancelled.
      }
      return transportFailure('unavailable', `HTTP ${response.status}`)
    }
    const boundedBody = await readBoundedUtf8Body(response.body, maxResponseBytes, {
      contentLength: response.headers.get('content-length'),
      signal: controller.signal,
    })
    if (!boundedBody.ok && boundedBody.reason === 'too-large') {
      return transportFailure('invalid-response', 'Body too large')
    }
    if (!boundedBody.ok) {
      return transportFailure(
        'unavailable',
        boundedBody.reason === 'timeout' ? 'Request timed out' : 'Read failed'
      )
    }
    let body: unknown
    try {
      body = JSON.parse(boundedBody.text)
    } catch {
      return transportFailure('invalid-response', 'Invalid JSON')
    }
    return { ok: true, status: response.status, body }
  } catch {
    return transportFailure(
      'unavailable',
      controller.signal.aborted ? 'Request timed out' : 'Network failure'
    )
  } finally {
    clearTimeout(timer)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function classifyErrorBody(body: unknown): UpstreamFailure {
  if (!isRecord(body)) return { kind: 'invalid-response', reason: 'Invalid error envelope' }
  const errmsg = body.errmsg
  if (isRecord(errmsg) && 'field' in errmsg) {
    return {
      kind: 'rejected',
      code: 'INVALID_FIELD',
      field: typeof errmsg.field === 'string' ? errmsg.field : undefined,
    }
  }
  if (!('errno' in body)) {
    if ('field' in body) {
      return {
        kind: 'rejected',
        code: 'INVALID_FIELD',
        field: typeof body.field === 'string' ? body.field : undefined,
      }
    }
    return { kind: 'invalid-response', reason: 'Missing errno' }
  }
  if (body.errno === 1000) {
    if (typeof errmsg === 'string') {
      if (errmsg.includes('Duplicate Content'))
        return { kind: 'rejected', code: 'DUPLICATE_CONTENT' }
      if (errmsg.includes('Comment too fast')) return { kind: 'rejected', code: 'RATE_LIMITED' }
      return { kind: 'rejected', code: 'REJECTED' }
    }
    return { kind: 'rejected', code: 'REJECTED' }
  }
  return { kind: 'invalid-response', reason: `Unknown upstream error` }
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function parseSuccessEnvelope(
  body: unknown
): { ok: true; data: unknown } | { ok: false; failure: UpstreamFailure } {
  if (!isRecord(body)) return transportFailure('invalid-response', 'Expected an envelope')
  if (body.errno !== 0) return { ok: false, failure: classifyErrorBody(body) }
  return { ok: true, data: body.data }
}

function parseListData(data: unknown): UpstreamListPage | null {
  if (!isRecord(data)) return null
  const { page, totalPages, pageSize, count } = data
  if (!isNonNegativeInt(page) || page < 1) return null
  if (!isNonNegativeInt(totalPages) || !isNonNegativeInt(count)) return null
  if (!isNonNegativeInt(pageSize) || pageSize < 1) return null
  if (!Array.isArray(data.data)) return null
  const topLevel: UpstreamCommentRow[] = []
  for (const row of data.data) {
    if (!isRecord(row)) return null
    if (row.children !== undefined && !Array.isArray(row.children)) return null
    topLevel.push(row)
  }
  return { page, totalPages, pageSize, count, topLevel }
}

function parseCreatedComment(data: unknown): UpstreamCommentRow | null {
  if (!isRecord(data)) return null
  const objectId = data.objectId
  const objectIdOk =
    (typeof objectId === 'string' && objectId.length > 0) ||
    (typeof objectId === 'number' && Number.isInteger(objectId) && objectId >= 0)
  if (!objectIdOk) return null
  if (typeof data.comment !== 'string' || data.comment.length === 0) return null
  if (typeof data.time !== 'number' || !Number.isFinite(data.time)) return null
  return data
}

export interface HttpUpstreamClientOptions {
  baseUrl: string
  timeoutMs?: number
  maxResponseBytes?: number
  fetchImpl?: FetchLike
}

export function createHttpWalineUpstreamClient(
  options: HttpUpstreamClientOptions
): WalineUpstreamClient {
  const baseUrl = validateUpstreamBaseUrl(options.baseUrl)
  const timeoutMs = options.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS
  const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_UPSTREAM_MAX_RESPONSE_BYTES
  if (
    ![timeoutMs, maxResponseBytes].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 2147483647)
  )
    throw new RangeError('Invalid upstream limit')
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as unknown as FetchLike)

  return {
    async listComments({ path, page, pageSize, sortBy }) {
      const url = `${baseUrl}/api/comment?path=${encodeURIComponent(path)}&page=${page}&pageSize=${pageSize}&sortBy=${sortBy}`
      const response = await requestJson(
        fetchImpl,
        url,
        { method: 'GET' },
        timeoutMs,
        maxResponseBytes
      )
      if (!response.ok) return response
      if (response.status !== 200) {
        return transportFailure('unavailable', `HTTP ${response.status}`)
      }
      const envelope = parseSuccessEnvelope(response.body)
      if (!envelope.ok) return envelope
      const listPage = parseListData(envelope.data)
      if (
        !listPage ||
        listPage.page !== page ||
        listPage.pageSize !== pageSize ||
        listPage.topLevel.length > pageSize
      )
        return transportFailure('invalid-response', 'Malformed page')
      return { ok: true, page: listPage }
    },

    async createComment(payload) {
      const url = `${baseUrl}/api/comment`
      const response = await requestJson(
        fetchImpl,
        url,
        { method: 'POST', jsonBody: JSON.stringify(payload) },
        timeoutMs,
        maxResponseBytes
      )
      if (!response.ok) return response
      if (response.status !== 200) {
        return transportFailure('unavailable', `HTTP ${response.status}`)
      }
      const envelope = parseSuccessEnvelope(response.body)
      if (!envelope.ok) return envelope
      const comment = parseCreatedComment(envelope.data)
      if (!comment) return transportFailure('invalid-response', 'Malformed submission')
      return { ok: true, comment }
    },
  }
}
