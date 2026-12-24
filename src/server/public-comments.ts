import type { PublicCommentDto, PublicCommentPageDto, PublicCommentsErrorCode } from '../dto.js'
import type { DiscussionDirectory } from '../discussion.js'

import type { ValidCommentListQuery, ValidCommentSubmission } from './input-validation.js'
import { projectPublicComment, normalizeIdText as toIdText } from './projection.js'
import type { RateLimiter } from './rate-limit.js'
import type {
  UpstreamCommentRow,
  UpstreamFailure,
  WalineUpstreamClient,
} from './upstream-client.js'

export interface PublicCommentsDeps {
  upstream: WalineUpstreamClient
  directory: DiscussionDirectory
  rateLimiter: RateLimiter
}

export type PublicCommentsResult<T> =
  { ok: true; value: T } | { ok: false; code: PublicCommentsErrorCode; detail?: string }

export type PublicCommentsFailure = {
  ok: false
  code: PublicCommentsErrorCode
  detail?: string
}

function failureToResult(
  failure: UpstreamFailure,
  context: 'list' | 'create'
): PublicCommentsFailure {
  if (failure.kind === 'unavailable') {
    return { ok: false, code: 'UPSTREAM_UNAVAILABLE', detail: failure.reason }
  }
  if (failure.kind === 'invalid-response') {
    return { ok: false, code: 'UPSTREAM_INVALID_RESPONSE', detail: failure.reason }
  }
  if (context === 'list') {
    return {
      ok: false,
      code: 'UPSTREAM_INVALID_RESPONSE',
      detail: `List rejected: ${failure.code}`,
    }
  }
  switch (failure.code) {
    case 'DUPLICATE_CONTENT':
      return { ok: false, code: 'DUPLICATE_CONTENT' }
    case 'RATE_LIMITED':
      return { ok: false, code: 'RATE_LIMITED' }
    case 'REJECTED':
      return { ok: false, code: 'REJECTED', detail: failure.detail }
    case 'INVALID_FIELD': {
      const localField = failure.field === 'url' ? 'discussion' : failure.field
      return {
        ok: false,
        code: 'INVALID_FIELD',
        detail: localField ? `Upstream field: ${localField}` : undefined,
      }
    }
  }
}

// count includes replies. Probe with pageSize=1 to count only top-level threads.
async function resolveTopLevelTotal(
  upstream: WalineUpstreamClient,
  params: { path: string; sortBy: ValidCommentListQuery['sortBy'] },
  first: { page: number; totalPages: number; topLevelCount: number },
  requestedPageSize: number
): Promise<{ ok: true; total: number } | { ok: false; reason: string }> {
  if (first.totalPages === 0) {
    if (first.topLevelCount !== 0) return { ok: false, reason: 'Unexpected rows' }
    return { ok: true, total: 0 }
  }
  let total: number
  if (first.page === first.totalPages) {
    total = (first.page - 1) * requestedPageSize + first.topLevelCount
  } else if (first.page < first.totalPages) {
    if (first.topLevelCount !== requestedPageSize) {
      return { ok: false, reason: 'Truncated page' }
    }
    const probe = await upstream.listComments({
      path: params.path,
      page: 1,
      pageSize: 1,
      sortBy: params.sortBy,
    })
    if (!probe.ok) return { ok: false, reason: `Count probe failed: ${probe.failure.kind}` }
    if (probe.page.totalPages < 1) return { ok: false, reason: 'Invalid count probe' }
    total = probe.page.totalPages
  } else {
    if (first.topLevelCount !== 0)
      return { ok: false, reason: 'Unexpected rows past the last page' }
    const probe = await upstream.listComments({
      path: params.path,
      page: 1,
      pageSize: 1,
      sortBy: params.sortBy,
    })
    if (!probe.ok) return { ok: false, reason: `Count probe failed: ${probe.failure.kind}` }
    if (probe.page.totalPages < 1) return { ok: false, reason: 'Invalid count probe' }
    total = probe.page.totalPages
  }
  if (
    !Number.isInteger(total) ||
    total < 0 ||
    Math.ceil(total / requestedPageSize) !== first.totalPages
  ) {
    return { ok: false, reason: 'Inconsistent page count' }
  }
  return { ok: true, total }
}

function flattenAndProject(topLevel: UpstreamCommentRow[]): PublicCommentDto[] | null {
  const out: PublicCommentDto[] = []
  for (const row of topLevel) {
    const projected = projectPublicComment(row)
    if (!projected) return null
    out.push(projected)
    const children = row.children
    if (children !== undefined) {
      if (!Array.isArray(children)) return null
      for (const child of children) {
        if (typeof child !== 'object' || child === null || Array.isArray(child)) return null
        if ((child as UpstreamCommentRow).children !== undefined) return null
        const projectedChild = projectPublicComment(child)
        if (!projectedChild) return null
        out.push(projectedChild)
      }
    }
  }
  return out
}

const PARENT_SCAN_PAGE_SIZE = 100
const PARENT_SCAN_MAX_PAGES = 100

export type ParentResolutionResult =
  | { ok: true; pid: string; rid: string }
  | { ok: false; code: PublicCommentsErrorCode; detail?: string }

// Only public parents in this very discussion can be replied to. Ignore caller-supplied pid/rid.
async function resolveParentForReply(
  upstream: WalineUpstreamClient,
  discussion: string,
  parentId: string
): Promise<ParentResolutionResult> {
  let page = 1
  let totalPagesSeen = 1
  while (page <= Math.min(totalPagesSeen, PARENT_SCAN_MAX_PAGES)) {
    const result = await upstream.listComments({
      path: discussion,
      page,
      pageSize: PARENT_SCAN_PAGE_SIZE,
      sortBy: 'insertedAt_asc',
    })
    if (!result.ok) {
      const mapped = failureToResult(result.failure, 'list')
      return {
        ok: false,
        code: mapped.code,
        detail: mapped.detail ? `Parent scan failed: ${mapped.detail}` : 'Parent scan failed',
      }
    }
    totalPagesSeen = result.page.totalPages
    for (const row of result.page.topLevel) {
      const rootId = toIdText(row.objectId)
      if (rootId === null) {
        return { ok: false, code: 'UPSTREAM_INVALID_RESPONSE', detail: 'Invalid parent row' }
      }
      if (rootId === parentId) {
        return { ok: true, pid: parentId, rid: rootId }
      }
      const children = row.children
      if (children === undefined) continue
      if (!Array.isArray(children)) {
        return { ok: false, code: 'UPSTREAM_INVALID_RESPONSE', detail: 'Invalid parent row' }
      }
      for (const child of children) {
        if (typeof child !== 'object' || child === null || Array.isArray(child)) {
          return { ok: false, code: 'UPSTREAM_INVALID_RESPONSE', detail: 'Invalid parent row' }
        }
        if ((child as UpstreamCommentRow).children !== undefined) {
          return { ok: false, code: 'UPSTREAM_INVALID_RESPONSE', detail: 'Unexpected nested reply' }
        }
        if (toIdText((child as UpstreamCommentRow).objectId) === parentId) {
          const childRid = (child as UpstreamCommentRow).rid
          if (childRid != null && toIdText(childRid) !== rootId) {
            return { ok: false, code: 'UPSTREAM_INVALID_RESPONSE', detail: 'Conflicting root ID' }
          }
          return { ok: true, pid: parentId, rid: rootId }
        }
      }
    }
    page += 1
  }
  if (totalPagesSeen > PARENT_SCAN_MAX_PAGES) {
    return {
      ok: false,
      code: 'UPSTREAM_INVALID_RESPONSE',
      detail: 'Parent scan limit reached',
    }
  }
  return { ok: false, code: 'NOT_FOUND' }
}

export async function getPublicComments(
  deps: PublicCommentsDeps,
  query: ValidCommentListQuery
): Promise<PublicCommentsResult<PublicCommentPageDto>> {
  const { discussion, page, pageSize, sortBy } = query
  if ((await deps.directory.isPublicDiscussion(discussion)) !== true) {
    return { ok: false, code: 'NOT_FOUND' }
  }

  const first = await deps.upstream.listComments({ path: discussion, page, pageSize, sortBy })
  if (!first.ok) return failureToResult(first.failure, 'list')

  const total = await resolveTopLevelTotal(
    deps.upstream,
    { path: discussion, sortBy },
    {
      page: first.page.page,
      totalPages: first.page.totalPages,
      topLevelCount: first.page.topLevel.length,
    },
    pageSize
  )
  if (!total.ok) return { ok: false, code: 'UPSTREAM_INVALID_RESPONSE', detail: total.reason }

  const comments = flattenAndProject(first.page.topLevel)
  if (!comments) return { ok: false, code: 'UPSTREAM_INVALID_RESPONSE', detail: 'Invalid comment' }

  return { ok: true, value: { total: total.total, page, pageSize, comments } }
}

export async function createPublicComment(
  deps: PublicCommentsDeps,
  submission: ValidCommentSubmission,
  clientIp: string | null
): Promise<PublicCommentsResult<{ comment: PublicCommentDto }>> {
  const { discussion, comment, mail, nick, parentId } = submission
  if ((await deps.directory.isPublicDiscussion(discussion)) !== true) {
    return { ok: false, code: 'NOT_FOUND' }
  }

  let pid: string | undefined
  let rid: string | undefined
  if (parentId !== undefined) {
    const parent = await resolveParentForReply(deps.upstream, discussion, parentId)
    if (!parent.ok) return { ok: false, code: parent.code, detail: parent.detail }
    pid = parent.pid
    rid = parent.rid
  }

  const reserved = deps.rateLimiter.reserve(clientIp)
  if (!reserved.ok) return { ok: false, code: 'RATE_LIMITED' }

  const result = await deps.upstream.createComment({
    url: discussion,
    comment,
    mail,
    nick: nick ?? 'Guest',
    ...(pid !== undefined && rid !== undefined ? { pid, rid } : {}),
  })

  if (result.ok) {
    deps.rateLimiter.commit(reserved.reservation)
    const projected = projectPublicComment(result.comment)
    if (!projected) {
      return { ok: false, code: 'UPSTREAM_INVALID_RESPONSE', detail: 'Invalid submission response' }
    }
    return { ok: true, value: { comment: projected } }
  }

  if (result.failure.kind === 'rejected') {
    deps.rateLimiter.rollback(reserved.reservation)
  }
  return failureToResult(result.failure, 'create')
}
