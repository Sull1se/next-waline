import type { PublicCommentDto } from '../dto.js'
import type { CommentsSortBy } from './comments-state.js'

function endpoint(path = '/api/comments') {
  if (!/^\/(?!\/)[a-zA-Z0-9_./-]+$/.test(path))
    throw new TypeError('Expected a same-origin route path')
  return path
}

export type LoadResult =
  | { ok: true; data: { comments: PublicCommentDto[]; total: number } }
  | { ok: false; code: string | null }

export type SubmitResult =
  { ok: true; comment: PublicCommentDto } | { ok: false; code: string | null }

interface PublicCommentLike {
  objectId: unknown
  pid: unknown
  rid: unknown
  author: unknown
  ownerBadge: unknown
  html: unknown
  time: unknown
  sticky: unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalId(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function projectCommentDto(value: unknown): PublicCommentDto | null {
  if (!isRecord(value)) return null
  const candidate = value as unknown as PublicCommentLike
  if (typeof candidate.objectId !== 'string' || candidate.objectId.length === 0) return null
  if (typeof candidate.html !== 'string' || candidate.html.length === 0) return null
  if (typeof candidate.time !== 'number' || !Number.isFinite(new Date(candidate.time).getTime()))
    return null
  return {
    objectId: candidate.objectId,
    pid: optionalId(candidate.pid),
    rid: optionalId(candidate.rid),
    author: typeof candidate.author === 'string' ? candidate.author : '',
    ownerBadge: candidate.ownerBadge === true,
    html: candidate.html,
    time: candidate.time,
    sticky: candidate.sticky === true,
  }
}

function errorCodeOf(body: unknown): string | null {
  if (!isRecord(body)) return null
  return typeof body.error === 'string' ? body.error : null
}

export async function fetchCommentsPage(params: {
  endpoint?: string
  discussion: string
  page: number
  pageSize: number
  sortBy: CommentsSortBy
  signal: AbortSignal
}): Promise<LoadResult> {
  const query = new URLSearchParams({
    discussion: params.discussion,
    page: String(params.page),
    pageSize: String(params.pageSize),
    sortBy: params.sortBy,
  })
  try {
    const response = await fetch(`${endpoint(params.endpoint)}?${query.toString()}`, {
      signal: params.signal,
      redirect: 'error',
      cache: 'no-store',
      headers: { accept: 'application/json' },
    })
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      body = null
    }
    if (!response.ok) return { ok: false, code: errorCodeOf(body) }
    if (!isRecord(body)) return { ok: false, code: 'UPSTREAM_INVALID_RESPONSE' }
    const total = body.total
    const rawComments = body.comments
    if (typeof total !== 'number' || !Number.isInteger(total) || total < 0) {
      return { ok: false, code: 'UPSTREAM_INVALID_RESPONSE' }
    }
    if (!Array.isArray(rawComments)) return { ok: false, code: 'UPSTREAM_INVALID_RESPONSE' }
    const comments: PublicCommentDto[] = []
    for (const item of rawComments) {
      const projected = projectCommentDto(item)
      if (!projected) return { ok: false, code: 'UPSTREAM_INVALID_RESPONSE' }
      comments.push(projected)
    }
    return { ok: true, data: { comments, total } }
  } catch {
    return { ok: false, code: null }
  }
}

export async function submitComment(params: {
  endpoint?: string
  discussion: string
  comment: string
  mail: string
  nick?: string
  parentId?: string
  signal: AbortSignal
}): Promise<SubmitResult> {
  try {
    const response = await fetch(endpoint(params.endpoint), {
      method: 'POST',
      signal: params.signal,
      redirect: 'error',
      cache: 'no-store',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        discussion: params.discussion,
        comment: params.comment,
        mail: params.mail,
        ...(params.nick ? { nick: params.nick } : {}),
        ...(params.parentId ? { parentId: params.parentId } : {}),
      }),
    })
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      body = null
    }
    if (!response.ok) return { ok: false, code: errorCodeOf(body) }
    if (!isRecord(body)) return { ok: false, code: 'UPSTREAM_INVALID_RESPONSE' }
    const comment = projectCommentDto(body.comment)
    if (!comment) return { ok: false, code: 'UPSTREAM_INVALID_RESPONSE' }
    return { ok: true, comment }
  } catch {
    return { ok: false, code: null }
  }
}
