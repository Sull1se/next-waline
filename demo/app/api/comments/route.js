import { createCommentsHandler, createIpRateLimiter } from 'next-waline/server'
import { demoUpstream } from './sample.js'

export const dynamic = 'force-dynamic'
export const { GET, POST } = createCommentsHandler({
  upstream: demoUpstream,
  isDiscussionAllowed: (id) => id === 'notes',
  rateLimiter: createIpRateLimiter({ clock: Date.now, maxPerWindow: 12 }),
})
