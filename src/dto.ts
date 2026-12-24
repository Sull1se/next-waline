export interface PublicCommentDto {
  objectId: string
  pid: string | null
  rid: string | null
  author: string
  ownerBadge: boolean
  html: string
  time: number
  sticky: boolean
}

export interface PublicCommentPageDto {
  total: number
  page: number
  pageSize: number
  comments: PublicCommentDto[]
}

export interface PublicCommentCreatedDto {
  comment: PublicCommentDto
}

export type PublicCommentsErrorCode =
  | 'NOT_FOUND'
  | 'INVALID_BODY'
  | 'INVALID_DISCUSSION'
  | 'INVALID_COMMENT'
  | 'INVALID_MAIL'
  | 'INVALID_NICK'
  | 'INVALID_PARENT'
  | 'INVALID_PAGE'
  | 'INVALID_PAGE_SIZE'
  | 'INVALID_SORT_BY'
  | 'INVALID_FIELD'
  | 'REJECTED'
  | 'DUPLICATE_CONTENT'
  | 'RATE_LIMITED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'UPSTREAM_INVALID_RESPONSE'
  | 'COMMENTS_PAUSED'

const STATUS_BY_CODE: Record<PublicCommentsErrorCode, number> = {
  NOT_FOUND: 404,
  INVALID_BODY: 400,
  INVALID_DISCUSSION: 400,
  INVALID_COMMENT: 400,
  INVALID_MAIL: 400,
  INVALID_NICK: 400,
  INVALID_PARENT: 400,
  INVALID_PAGE: 400,
  INVALID_PAGE_SIZE: 400,
  INVALID_SORT_BY: 400,
  INVALID_FIELD: 400,
  REJECTED: 400,
  DUPLICATE_CONTENT: 409,
  RATE_LIMITED: 429,
  UPSTREAM_UNAVAILABLE: 502,
  UPSTREAM_INVALID_RESPONSE: 502,
  COMMENTS_PAUSED: 503,
}

export function httpStatusForErrorCode(code: PublicCommentsErrorCode): number {
  return STATUS_BY_CODE[code]
}
