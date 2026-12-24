import type { PublicCommentDto } from '../dto.js'

export type CommentsSortBy = 'insertedAt_desc' | 'insertedAt_asc'

export const COMMENTS_PAGE_SIZE = 10

export type SubmitFailure = { kind: 'rejected-confirmed' | 'unconfirmed'; code: string | null }
export function classifySubmitFailure(code: string | null): SubmitFailure {
  const rejected =
    code !== null &&
    [
      'DUPLICATE_CONTENT',
      'RATE_LIMITED',
      'NOT_FOUND',
      'COMMENTS_PAUSED',
      'INVALID_BODY',
      'INVALID_DISCUSSION',
      'INVALID_COMMENT',
      'INVALID_MAIL',
      'INVALID_NICK',
      'INVALID_PARENT',
      'INVALID_FIELD',
      'REJECTED',
    ].includes(code)
  return { kind: rejected ? 'rejected-confirmed' : 'unconfirmed', code }
}

export interface CommentThread {
  root: PublicCommentDto
  replies: PublicCommentDto[]
}

export function groupThreads(comments: PublicCommentDto[]): CommentThread[] {
  const threads: CommentThread[] = []
  const repliesByRoot = new Map<string, PublicCommentDto[]>()
  for (const comment of comments) {
    if (comment.rid === null) {
      threads.push({ root: comment, replies: [] })
      continue
    }
    const list = repliesByRoot.get(comment.rid) ?? []
    list.push(comment)
    repliesByRoot.set(comment.rid, list)
  }
  for (const thread of threads) {
    thread.replies = repliesByRoot.get(thread.root.objectId) ?? []
  }
  return threads
}

export function replyTargetAuthor(
  comment: PublicCommentDto,
  byId: Map<string, PublicCommentDto>
): string | null {
  if (comment.pid === null || comment.pid === comment.rid) return null
  return byId.get(comment.pid)?.author ?? null
}

export type CommentsViewState = {
  loadPhase: 'idle' | 'loading' | 'ready' | 'error'
  loadErrorCode: string | null
  comments: PublicCommentDto[]
  total: number
  requestSeq: number
  submitPhase: 'idle' | 'submitting' | 'submitted' | 'failed'
  submitFailure: SubmitFailure | null
  replyTarget: { objectId: string; author: string } | null
}

export const initialCommentsViewState: CommentsViewState = {
  loadPhase: 'idle',
  loadErrorCode: null,
  comments: [],
  total: 0,
  requestSeq: 0,
  submitPhase: 'idle',
  submitFailure: null,
  replyTarget: null,
}

export type CommentsViewAction =
  | { type: 'load-start'; seq: number }
  | { type: 'load-success'; seq: number; data: { comments: PublicCommentDto[]; total: number } }
  | { type: 'load-error'; seq: number; code: string | null }
  | { type: 'submit-start' }
  | { type: 'submit-success' }
  | { type: 'submit-failure'; failure: SubmitFailure }
  | { type: 'submit-reset' }
  | { type: 'set-reply-target'; objectId: string; author: string }
  | { type: 'clear-reply-target' }
  | { type: 'discussion-change' }

export function commentsViewReducer(
  state: CommentsViewState,
  action: CommentsViewAction
): CommentsViewState {
  switch (action.type) {
    case 'load-start':
      return {
        ...state,
        loadPhase: 'loading',
        loadErrorCode: null,
        requestSeq: action.seq,
      }
    case 'load-success': {
      if (action.seq !== state.requestSeq) return state
      return {
        ...state,
        loadPhase: 'ready',
        loadErrorCode: null,
        comments: action.data.comments,
        total: action.data.total,
      }
    }
    case 'load-error': {
      if (action.seq !== state.requestSeq) return state
      return { ...state, loadPhase: 'error', loadErrorCode: action.code }
    }
    case 'submit-start':
      if (state.submitPhase === 'submitting') return state
      return { ...state, submitPhase: 'submitting', submitFailure: null }
    case 'submit-success':
      return {
        ...state,
        submitPhase: 'submitted',
        submitFailure: null,
        replyTarget: null,
      }
    case 'submit-failure':
      return { ...state, submitPhase: 'failed', submitFailure: action.failure }
    case 'submit-reset':
      return { ...state, submitPhase: 'idle', submitFailure: null }
    case 'set-reply-target':
      return {
        ...state,
        replyTarget: { objectId: action.objectId, author: action.author },
        submitPhase: 'idle',
        submitFailure: null,
      }
    case 'clear-reply-target':
      return {
        ...state,
        replyTarget: null,
        submitPhase: 'idle',
        submitFailure: null,
      }
    case 'discussion-change':
      return {
        ...state,
        loadPhase: 'loading',
        loadErrorCode: null,
        comments: [],
        total: 0,
        submitPhase: 'idle',
        submitFailure: null,
        replyTarget: null,
      }
  }
}
