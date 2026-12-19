import type { MiddlewareHandler } from 'hono'
import { getConnInfo } from '@hono/node-server/conninfo'

export function rateLimit({ windowMs, limit }: { windowMs: number; limit: number }): MiddlewareHandler {
  const hits = new Map<string, { count: number; resetAt: number }>()
  const timer = setInterval(() => {
    const now = Date.now()
    for (const [key, entry] of hits) {
      if (now >= entry.resetAt) {
        hits.delete(key)
      }
    }
  }, windowMs)
  timer.unref()

  return async (c, next) => {
    const key = getConnInfo(c).remote.address ?? 'unknown'
    const val = hits.get(key)
    const now = Date.now()

    if (!val || now >= val.resetAt) {
      hits.set(key, { count: 1, resetAt: now + windowMs })
    } else if (val.count < limit) {
      val.count += 1
    } else {
      const seconds = Math.ceil((val.resetAt - now) / 1000)
      c.header('Retry-After', String(seconds))
      return c.json({ error: 'Too many requests, please try again later' }, 429)
    }
    await next()
  }
}