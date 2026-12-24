import { readBoundedUtf8Body } from './bounded-body.js'
import { httpStatusForErrorCode, type PublicCommentsErrorCode } from '../dto.js'
import { validateCommentListQuery, validateCommentSubmission } from './input-validation.js'
import {
  createPublicComment,
  getPublicComments,
  type PublicCommentsDeps,
} from './public-comments.js'
import { createIpRateLimiter, type RateLimiter } from './rate-limit.js'
import { createHttpWalineUpstreamClient, type WalineUpstreamClient } from './upstream-client.js'

export {
  createHttpWalineUpstreamClient,
  type WalineUpstreamClient,
  type UpstreamListResult,
  type UpstreamCreateResult,
  type UpstreamCommentRow,
} from './upstream-client.js'
export { createIpRateLimiter, type RateLimiter, type RateReservation } from './rate-limit.js'
export type { PublicCommentDto, PublicCommentPageDto, PublicCommentsErrorCode } from '../dto.js'

export type HandlerOptions = {
  isDiscussionAllowed: (key: string) => boolean | Promise<boolean>
  /** Only use an identity established by a trusted proxy or platform. */
  getClientKey?: (request: Request) => string | null
  rateLimiter?: RateLimiter
  paused?: () => boolean
} & (
  | { serverURL: string; upstream?: never; timeoutMs?: number; maxResponseBytes?: number }
  | { upstream: WalineUpstreamClient; serverURL?: never }
)

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

function error(code: PublicCommentsErrorCode) {
  return json({ error: code }, httpStatusForErrorCode(code))
}

/** Create once at module scope. The default limiter is shared by requests to this instance. */
export function createCommentsHandler(options: HandlerOptions) {
  if (typeof options.isDiscussionAllowed !== 'function')
    throw new TypeError('A discussion allowlist is required')
  const deps: PublicCommentsDeps = {
    upstream:
      options.upstream ??
      createHttpWalineUpstreamClient({
        baseUrl: options.serverURL,
        timeoutMs: options.timeoutMs,
        maxResponseBytes: options.maxResponseBytes,
      }),
    directory: { isPublicDiscussion: options.isDiscussionAllowed },
    rateLimiter: options.rateLimiter ?? createIpRateLimiter({ clock: Date.now }),
  }
  function guard(handler: (request: Request) => Promise<Response>) {
    return async function (request: Request) {
      try {
        if (options.paused?.()) return error('COMMENTS_PAUSED')
        return await handler(request)
      } catch {
        // No upstream body, address or exception text reaches the public API.
        return error('UPSTREAM_UNAVAILABLE')
      }
    }
  }
  return {
    GET: guard(async (request) => {
      const params = new URL(request.url).searchParams
      const query = validateCommentListQuery({
        discussion: params.get('discussion') ?? undefined,
        page: params.get('page') ?? undefined,
        pageSize: params.get('pageSize') ?? undefined,
        sortBy: params.get('sortBy') ?? undefined,
      })
      if (!query.ok) return error(query.code)
      const result = await getPublicComments(deps, query.value)
      return result.ok ? json(result.value) : error(result.code)
    }),
    POST: guard(async (request) => {
      if (
        request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !==
        'application/json'
      )
        return error('INVALID_BODY')
      const body = await readBoundedUtf8Body(request.body, 64 * 1024, {
        contentLength: request.headers.get('content-length'),
        signal: request.signal,
        timeoutMs: 10000,
      })
      if (!body.ok) return error('INVALID_BODY')
      let input: unknown
      try {
        input = JSON.parse(body.text)
      } catch {
        return error('INVALID_BODY')
      }
      const submission = validateCommentSubmission(input)
      if (!submission.ok) return error(submission.code)
      const result = await createPublicComment(
        deps,
        submission.value,
        options.getClientKey?.(request) ?? null
      )
      return result.ok ? json(result.value) : error(result.code)
    }),
  }
}
