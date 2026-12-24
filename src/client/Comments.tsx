'use client'

import { useRef, type FormEvent, type ReactNode } from 'react'
import {
  replyTargetAuthor,
  useComments,
  type CommentsOptions,
  type CommentsSortBy,
  type PublicCommentDto,
} from './headless.js'

const messages = {
  en: {
    heading: 'Comments',
    empty: 'Start the discussion.',
    loading: 'Loading comments…',
    refresh: 'Refresh',
    newest: 'Newest first',
    oldest: 'Oldest first',
    sort: 'Sort comments',
    loadError: 'Could not load comments.',
    missing: 'Discussion unavailable.',
    paused: 'Comments are paused.',
    mail: 'Email (private)',
    nick: 'Display name (optional)',
    comment: 'Comment',
    reply: 'Reply',
    cancel: 'Cancel reply',
    to: 'Replying to',
    owner: 'Owner',
    pinned: 'Pinned',
    previous: 'Previous',
    next: 'Next',
    submit: 'Post comment',
    submitting: 'Posting…',
    success: 'Submitted. Your comment may need approval.',
    unknown: 'Delivery uncertain. Refresh and check for your comment before trying again.',
    rejected: 'Check your details and try again.',
    duplicate: 'This comment already exists.',
    limited: 'Too many submissions. Try again later.',
  },
  'zh-CN': {
    heading: '评论',
    empty: '来发表第一条评论吧。',
    loading: '正在加载评论…',
    refresh: '刷新',
    newest: '最新优先',
    oldest: '最早优先',
    sort: '评论排序',
    loadError: '加载评论失败。',
    missing: '该讨论暂不可用。',
    paused: '评论已暂停。',
    mail: '邮箱（不公开）',
    nick: '昵称（可选）',
    comment: '评论内容',
    reply: '回复',
    cancel: '取消回复',
    to: '正在回复',
    owner: '站长',
    pinned: '置顶',
    previous: '上一页',
    next: '下一页',
    submit: '发表评论',
    submitting: '正在提交…',
    success: '评论已提交，可能需要审核。',
    unknown: '提交结果尚未确认。请刷新列表核对后再决定是否重发。',
    rejected: '请检查输入内容并重试。',
    duplicate: '已存在相同评论。',
    limited: '提交过于频繁，请稍后再试。',
  },
}

export interface CommentsProps extends CommentsOptions {
  locale?: keyof typeof messages
  renderComment?: (comment: PublicCommentDto) => ReactNode
}

export function Comments(props: CommentsProps) {
  return <Discussion key={JSON.stringify([props.endpoint, props.discussionId])} {...props} />
}

function Discussion({ locale = 'en', renderComment, ...options }: CommentsProps) {
  const m = messages[locale]
  const state = useComments(options)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const busy = state.submitPhase === 'submitting'
  const byId = new Map(state.comments.map((row) => [row.objectId, row]))
  const message = (code: string | null) => {
    switch (code) {
      case 'COMMENTS_PAUSED':
        return m.paused
      case 'NOT_FOUND':
        return m.missing
      case 'DUPLICATE_CONTENT':
        return m.duplicate
      case 'RATE_LIMITED':
        return m.limited
      default:
        return m.rejected
    }
  }
  if (!state.valid) return <p role="alert">{m.missing}</p>
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const ok = await state.submit({
      mail: String(data.get('mail')),
      nick: String(data.get('nick')),
      comment: String(data.get('comment')),
    })
    if (ok) form.reset()
  }
  function bubble(row: PublicCommentDto) {
    const target = replyTargetAuthor(row, byId)
    return (
      <article key={row.objectId} className="nw-bubble">
        <div className="nw-row">
          <strong>{row.author}</strong>
          {row.ownerBadge && <small>{m.owner}</small>}
          {row.sticky && <small>{m.pinned}</small>}
          {target && <span>↪ {target}</span>}
          <time dateTime={new Date(row.time).toISOString()}>
            {new Date(row.time).toLocaleString(locale)}
          </time>
        </div>
        {renderComment ? (
          renderComment(row)
        ) : (
          <div className="nw-message" dangerouslySetInnerHTML={{ __html: row.html }} />
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            state.reply(row)
            textarea.current?.focus()
          }}
        >
          {m.reply}
        </button>
      </article>
    )
  }
  return (
    <section className="nw" lang={locale} aria-label={m.heading}>
      <div className="nw-row">
        <h2>{m.heading}</h2>
        <select
          aria-label={m.sort}
          value={state.sort}
          onChange={(e) => state.setSort(e.target.value as CommentsSortBy)}
        >
          <option value="insertedAt_desc">{m.newest}</option>
          <option value="insertedAt_asc">{m.oldest}</option>
        </select>
        <button type="button" onClick={state.reload}>
          {m.refresh}
        </button>
      </div>
      {(state.loadPhase === 'idle' || state.loadPhase === 'loading') && (
        <p role="status">{m.loading}</p>
      )}
      {state.loadPhase === 'error' && (
        <p role="alert">
          {state.loadErrorCode === 'COMMENTS_PAUSED' || state.loadErrorCode === 'NOT_FOUND'
            ? message(state.loadErrorCode)
            : m.loadError}
        </p>
      )}
      {state.loadPhase === 'ready' && (
        <>
          {!state.total && <p>{m.empty}</p>}
          {state.threads.map(({ root, replies }) => (
            <div className="nw-thread" key={root.objectId}>
              {bubble(root)}
              {replies.length > 0 && <div className="nw-replies">{replies.map(bubble)}</div>}
            </div>
          ))}
          {(state.totalPages > 1 || state.page > 1) && (
            <div className="nw-row">
              <button
                type="button"
                disabled={state.page <= 1}
                onClick={() => state.setPage(state.page - 1)}
              >
                {m.previous}
              </button>
              <span>
                {state.page} / {state.totalPages}
              </span>
              <button
                type="button"
                disabled={state.page >= state.totalPages}
                onClick={() => state.setPage(state.page + 1)}
              >
                {m.next}
              </button>
            </div>
          )}
        </>
      )}
      <form onSubmit={onSubmit}>
        {state.replyTarget && (
          <div className="nw-row" role="status">
            {m.to} {state.replyTarget.author}
            <button type="button" disabled={busy} onClick={() => state.reply(null)}>
              {m.cancel}
            </button>
          </div>
        )}
        <fieldset disabled={busy}>
          <label>
            {m.comment}
            <textarea
              ref={textarea}
              required
              name="comment"
              rows={4}
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  (event.metaKey || event.ctrlKey) &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault()
                  event.currentTarget.form?.requestSubmit()
                }
              }}
            />
          </label>
          <div className="nw-row">
            <label>
              {m.mail}
              <input required type="email" name="mail" maxLength={254} autoComplete="email" />
            </label>
            <label>
              {m.nick}
              <input name="nick" autoComplete="nickname" />
            </label>
          </div>
          <button type="submit">{busy ? m.submitting : m.submit}</button>
        </fieldset>
        {state.submitPhase === 'submitted' && <p role="status">{m.success}</p>}
        {state.submitFailure && (
          <p role="alert">
            {state.submitFailure.kind === 'unconfirmed'
              ? m.unknown
              : message(state.submitFailure.code)}
          </p>
        )}
      </form>
    </section>
  )
}
