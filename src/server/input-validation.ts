import { parseDiscussionKey, type DiscussionKey } from '../discussion.js'

export const COMMENT_MAX_CODE_POINTS = 2000
export const NICK_MAX_CODE_POINTS = 32
export const COMMENT_LIST_MAX_PAGE_SIZE = 20

export const MAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/

export const PARENT_ID_MAX_DIGITS = 19
export const PARENT_ID_PATTERN = new RegExp(`^\\d{1,${PARENT_ID_MAX_DIGITS}}$`)

export type CommentSubmissionErrorCode =
  | 'INVALID_BODY'
  | 'INVALID_DISCUSSION'
  | 'INVALID_COMMENT'
  | 'INVALID_MAIL'
  | 'INVALID_NICK'
  | 'INVALID_PARENT'

export interface ValidCommentSubmission {
  discussion: DiscussionKey
  comment: string
  mail: string
  nick?: string
  parentId?: string
}

export type CommentSubmissionResult =
  { ok: true; value: ValidCommentSubmission } | { ok: false; code: CommentSubmissionErrorCode }

function codePointLength(value: string): number {
  return Array.from(value).length
}

export function validateCommentSubmission(body: unknown): CommentSubmissionResult {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, code: 'INVALID_BODY' }
  }
  const record = body as Record<string, unknown>

  const discussion = parseDiscussionKey(record.discussion)
  if (!discussion.ok) return { ok: false, code: 'INVALID_DISCUSSION' }

  if (typeof record.comment !== 'string') return { ok: false, code: 'INVALID_COMMENT' }
  const comment = record.comment.trim()
  const commentLength = codePointLength(comment)
  if (commentLength < 1 || commentLength > COMMENT_MAX_CODE_POINTS) {
    return { ok: false, code: 'INVALID_COMMENT' }
  }

  if (typeof record.mail !== 'string') return { ok: false, code: 'INVALID_MAIL' }
  if (
    record.mail.length > 254 ||
    !MAIL_PATTERN.test(record.mail) ||
    CONTROL_CHAR_PATTERN.test(record.mail)
  ) {
    return { ok: false, code: 'INVALID_MAIL' }
  }

  const rawNick = record.nick
  let nick: string | undefined
  if (rawNick !== undefined && rawNick !== null) {
    if (typeof rawNick !== 'string') return { ok: false, code: 'INVALID_NICK' }
    const trimmedNick = rawNick.trim()
    if (trimmedNick.length > 0) {
      if (
        CONTROL_CHAR_PATTERN.test(trimmedNick) ||
        codePointLength(trimmedNick) > NICK_MAX_CODE_POINTS
      ) {
        return { ok: false, code: 'INVALID_NICK' }
      }
      nick = trimmedNick
    }
  }

  const rawParentId = record.parentId
  let parentId: string | undefined
  if (rawParentId !== undefined && rawParentId !== null && rawParentId !== '') {
    if (typeof rawParentId !== 'string' || !PARENT_ID_PATTERN.test(rawParentId)) {
      return { ok: false, code: 'INVALID_PARENT' }
    }
    parentId = rawParentId
  }

  return {
    ok: true,
    value: {
      discussion: discussion.key,
      comment,
      mail: record.mail,
      nick,
      ...(parentId !== undefined ? { parentId } : {}),
    },
  }
}

export type CommentListQueryErrorCode =
  'INVALID_DISCUSSION' | 'INVALID_PAGE' | 'INVALID_PAGE_SIZE' | 'INVALID_SORT_BY'

export type PublicCommentSortBy = 'insertedAt_desc' | 'insertedAt_asc'

export interface ValidCommentListQuery {
  discussion: DiscussionKey
  page: number
  pageSize: number
  sortBy: PublicCommentSortBy
}

export type CommentListQueryResult =
  { ok: true; value: ValidCommentListQuery } | { ok: false; code: CommentListQueryErrorCode }

function parseBoundedInt(value: unknown, min: number, max: number): number | null {
  let parsed: number
  if (typeof value === 'number') {
    parsed = value
  } else if (typeof value === 'string' && /^\d+$/.test(value)) {
    parsed = Number(value)
  } else {
    return null
  }
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return null
  return parsed
}

export function validateCommentListQuery(params: {
  discussion?: unknown
  page?: unknown
  pageSize?: unknown
  sortBy?: unknown
}): CommentListQueryResult {
  const discussion = parseDiscussionKey(params.discussion)
  if (!discussion.ok) return { ok: false, code: 'INVALID_DISCUSSION' }

  const page =
    params.page === undefined ? 1 : parseBoundedInt(params.page, 1, Number.MAX_SAFE_INTEGER)
  if (page === null) return { ok: false, code: 'INVALID_PAGE' }

  const pageSize =
    params.pageSize === undefined
      ? 10
      : parseBoundedInt(params.pageSize, 1, COMMENT_LIST_MAX_PAGE_SIZE)
  if (pageSize === null) return { ok: false, code: 'INVALID_PAGE_SIZE' }

  let sortBy: PublicCommentSortBy = 'insertedAt_desc'
  if (params.sortBy !== undefined) {
    if (params.sortBy !== 'insertedAt_desc' && params.sortBy !== 'insertedAt_asc') {
      return { ok: false, code: 'INVALID_SORT_BY' }
    }
    sortBy = params.sortBy
  }

  return { ok: true, value: { discussion: discussion.key, page, pageSize, sortBy } }
}
