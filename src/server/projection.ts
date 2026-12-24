import type { PublicCommentDto } from '../dto.js'
import sanitize from 'sanitize-html'

export const PUBLIC_COMMENT_FALLBACK_AUTHOR = 'Guest'

export function normalizeIdText(value: unknown): string | null {
  if (typeof value === 'string' && /^\d{1,19}$/.test(value)) return value
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 2 ** 53) {
    return String(value)
  }
  return null
}

function normalizeNullableIdText(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null
  const normalized = normalizeIdText(value)
  return normalized === null ? undefined : normalized
}

export function projectPublicComment(raw: unknown): PublicCommentDto | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>

  const objectId = normalizeIdText(record.objectId)
  if (objectId === null) return null

  const source = record.comment
  if (typeof source !== 'string' || !source.length) return null
  // Restrict the HTML surface on both list and create. No embedded media, styles or remote avatars.
  const html = sanitize(source, {
    allowedTags: [
      'p',
      'br',
      'em',
      'strong',
      's',
      'a',
      'ul',
      'ol',
      'li',
      'blockquote',
      'pre',
      'code',
    ],
    allowedAttributes: { a: ['href', 'rel'] },
    allowedSchemes: ['https', 'http'],
    allowProtocolRelative: false,
    transformTags: { a: sanitize.simpleTransform('a', { rel: 'nofollow ugc noreferrer' }) },
    nestingLimit: 32,
  })
  if (!html.trim()) return null

  const time = record.time
  if (typeof time !== 'number' || !Number.isFinite(new Date(time).getTime())) return null

  const nick = typeof record.nick === 'string' ? record.nick.trim() : ''
  const author = nick || PUBLIC_COMMENT_FALLBACK_AUTHOR

  const pid = normalizeNullableIdText(record.pid)
  const rid = normalizeNullableIdText(record.rid)
  if (pid === undefined || rid === undefined) return null

  return {
    objectId,
    pid,
    rid,
    author,
    ownerBadge: record.type === 'administrator',
    html,
    time,
    sticky: record.sticky === true || record.sticky === 1,
  }
}
