import { Hono } from 'hono'
import { randomString } from './code.js'
import { db } from './db/index.js'
import { links } from './db/schema.js'
import { eq, sql } from 'drizzle-orm'
import { rateLimit } from './rate-limit.js'

const app = new Hono()

// Limits come from env vars so tests can raise them. 
// Defaults to 10 requests per minute.
const max = Number(process.env.RATE_LIMIT_MAX ?? 10)
const windowMs = Number(process.env.RATE_LIMIT_WINDOW_MS ?? 60000)

app.get('/', (c) => {
  return c.json({ status: 'ok' })
})

// Determines whether the link starts with http or https
function isValidUrl(text: string): boolean {
  try {
    const parsed = new URL(text)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

// Determines whether the code is exactly 7 letters or digits
function isValidCode(code: string): boolean {
  return /^[a-zA-Z0-9]{7}$/.test(code)
}

app.post('/links', rateLimit({ windowMs, limit: max }), async (c) => {
  let body: { url?: unknown } | null
  try {
    body = await c.req.json<{ url?: unknown }>()
  } catch {
    return c.json({ error: 'Request body must be valid JSON' }, 400)
  }

  if (typeof body?.url !== 'string') {
    return c.json({ error: 'A url is required' }, 400)
  }

  const url = body?.url.trim()

  if (url.length > 2048) {
    return c.json({ error: 'URL must not exceed 2048 characters' }, 400)
  }

  if (!isValidUrl(url)) {
    return c.json({ error: 'URL must be a valid http or https link' }, 400)
  }

  let code = randomString()
  let rows = await db
    .insert(links)
    .values({ url, code })
    .onConflictDoNothing()
    .returning()

  if (rows.length === 0) {
    for (let i = 0; i < 5; i++) {
      code = randomString()
      rows = await db
        .insert(links)
        .values({ url, code })
        .onConflictDoNothing()
        .returning()
      if (rows.length != 0) {
        break
      }
    }
    if (rows.length === 0) {
      return c.json({ error: 'Could not generate a short code, please try again' }, 500)
    }
  }

  const saved = rows[0]

  // Build the short link from the request's own address
  const newUrl = new URL(c.req.url).origin + '/' + saved.code

  return c.json({ code: saved.code, shortUrl: newUrl }, 201)
})

app.get('/:code', async (c) => {
  const code = c.req.param('code')
  if (!isValidCode(code)) {
    return c.json({ error: 'Link not found' }, 404)
  }

  const rows = await db
    .update(links)
    .set({ clicks: sql`${links.clicks} + 1` })
    .where(eq(links.code, code))
    .returning({ url: links.url })

  if (rows.length === 0) {
    return c.json({ error: 'Link not found' }, 404)
  }

  const row = rows[0]
  return c.redirect(row.url)
})

app.get('/links/:code/stats', async (c) => {
  const code = c.req.param('code')
  if (!isValidCode(code)) {
    return c.json({ error: 'Link not found' }, 404)
  }

  const result = await db
    .select({
      url: links.url,
      clicks: links.clicks,
      createdAt: links.createdAt
    })
    .from(links)
    .where(eq(links.code, code))
    .limit(1);

  if (result.length === 0) {
    return c.json({ error: 'Link not found' }, 404)
  }

  return c.json({ url: result[0].url, clicks: result[0].clicks, createdAt: result[0].createdAt })
})

app.delete('/links/:code', async (c) => {
  const code = c.req.param('code')
  if (!isValidCode(code)) {
    return c.json({ error: 'Link not found' }, 404)
  }

  const deleted = await db.delete(links).where(eq(links.code, code)).returning({ id: links.id })

  if (deleted.length === 0) {
    return c.json({ error: 'Link not found' }, 404)
  }

  return c.body(null, 204)
})

// Catch-all handlers keep every error in the JSON format.
app.notFound((c) => {
  return c.json({ error: 'Route not found' }, 404)
})

app.onError((err, c) => {
  console.error(err)
  return c.json({ error: 'Internal server error' }, 500)
})

export default app
