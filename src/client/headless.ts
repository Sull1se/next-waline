'use client'

import { useEffect, useReducer, useRef, useState } from 'react'
import { parseDiscussionKey } from '../discussion.js'
import { fetchCommentsPage, submitComment } from './api.js'
import {
  classifySubmitFailure,
  commentsViewReducer,
  groupThreads,
  initialCommentsViewState,
  COMMENTS_PAGE_SIZE,
  type CommentsSortBy,
} from './comments-state.js'
import type { PublicCommentDto } from '../dto.js'

export type { PublicCommentDto, PublicCommentsErrorCode } from '../dto.js'
export { fetchCommentsPage, submitComment } from './api.js'
export {
  classifySubmitFailure,
  groupThreads,
  replyTargetAuthor,
  type CommentThread,
  type CommentsSortBy,
} from './comments-state.js'

export interface CommentsOptions {
  discussionId: string
  endpoint?: string
}

export interface CommentInput {
  mail: string
  nick?: string
  comment: string
}

export function useComments({ discussionId, endpoint = '/api/comments' }: CommentsOptions) {
  const [view, dispatch] = useReducer(commentsViewReducer, initialCommentsViewState)
  const [page, setPage] = useState(1)
  const [sort, setSort] = useState<CommentsSortBy>('insertedAt_desc')
  const [token, setToken] = useState(0)
  const sequence = useRef(0)
  const write = useRef<AbortController | null>(null)
  const discussion = parseDiscussionKey(discussionId)
  const key = JSON.stringify([discussionId, endpoint])
  const [previous, setPrevious] = useState(key)
  if (previous !== key) {
    setPrevious(key)
    setPage(1)
    dispatch({ type: 'discussion-change' })
  }
  const valid = discussion.ok
  const reload = () => setToken((value) => value + 1)

  useEffect(() => {
    if (!valid) return
    const seq = ++sequence.current
    const controller = new AbortController()
    dispatch({ type: 'load-start', seq })
    void fetchCommentsPage({
      endpoint,
      discussion: discussionId,
      page,
      pageSize: COMMENTS_PAGE_SIZE,
      sortBy: sort,
      signal: controller.signal,
    }).then((result) => {
      if (controller.signal.aborted) return
      if (result.ok) dispatch({ type: 'load-success', seq, data: result.data })
      else dispatch({ type: 'load-error', seq, code: result.code })
    })
    return () => controller.abort()
  }, [discussionId, endpoint, page, sort, token, valid])

  useEffect(
    () => () => {
      write.current?.abort()
      write.current = null
    },
    [key]
  )

  async function submit(input: CommentInput) {
    // A ref closes the gap between two clicks before a disabled button has rendered.
    if (write.current || !valid) return false
    const controller = new AbortController()
    write.current = controller
    dispatch({ type: 'submit-start' })
    try {
      const result = await submitComment({
        endpoint,
        discussion: discussionId,
        comment: input.comment.trim(),
        mail: input.mail.trim(),
        nick: input.nick?.trim(),
        parentId: view.replyTarget?.objectId,
        signal: controller.signal,
      })
      if (controller.signal.aborted) return false
      if (!result.ok) {
        dispatch({ type: 'submit-failure', failure: classifySubmitFailure(result.code) })
        return false
      }
      dispatch({ type: 'submit-success' })
      setPage(1)
      reload()
      return true
    } finally {
      if (write.current === controller) write.current = null
    }
  }

  return {
    ...view,
    valid,
    page,
    sort,
    threads: groupThreads(view.comments),
    totalPages: Math.ceil(view.total / COMMENTS_PAGE_SIZE),
    setPage: (next: number) => {
      if (Number.isSafeInteger(next) && next > 0) setPage(next)
    },
    setSort: (next: CommentsSortBy) => {
      setSort(next)
      setPage(1)
    },
    reply: (row: PublicCommentDto | null) => {
      if (write.current) return
      dispatch(
        row
          ? { type: 'set-reply-target', objectId: row.objectId, author: row.author }
          : { type: 'clear-reply-target' }
      )
    },
    reload,
    submit,
  }
}
