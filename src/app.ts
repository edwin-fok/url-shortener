import { Hono } from 'hono'
import { randomString } from './code.js'
import { db } from './db/index.js'
import { links } from './db/schema.js'
import { eq, sql, and, or, isNull, gt } from 'drizzle-orm'
import { rateLimit } from './rate-limit.js'

const app = new Hono()

// Limits come from env vars so tests can raise them. 
// Defaults to 10 requests per minute.
const max = Number(process.env.RATE_LIMIT_MAX ?? 10)
const windowMs = Number(process.env.RATE_LIMIT_WINDOW_MS ?? 60000)

const RESERVED_ALIASES = new Set([
  'links', 'api', 'admin', 'stats', 'health', 'status',
  'login', 'logout', 'signup', 'register', 'dashboard',
  'docs', 'help', 'about', 'static', 'assets',
])
const MIN_ALIAS_LENGTH = 3
const MAX_ALIAS_LENGTH = 30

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

function isValidAlias(alias: string): boolean {
  if (alias.length < MIN_ALIAS_LENGTH || alias.length > MAX_ALIAS_LENGTH ||
    RESERVED_ALIASES.has(alias)) {
    return false
  }
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(alias)
}

app.post('/links', rateLimit({ windowMs, limit: max }), async (c) => {
  let body: { url?: unknown, alias?: unknown, expiresAt?: unknown } | null
  try {
    body = await c.req.json<{ url?: unknown, alias?: unknown, expiresAt?: unknown }>()
  } catch {
    return c.json({ error: 'Request body must be valid JSON' }, 400)
  }

  if (typeof body?.url !== 'string') {
    return c.json({ error: 'A url is required' }, 400)
  }

  const url = body?.url.trim()
  const rawAlias = body?.alias
  const expiresAt = body?.expiresAt

  if (url.length > 2048) {
    return c.json({ error: 'URL must not exceed 2048 characters' }, 400)
  }
  if (!isValidUrl(url)) {
    return c.json({ error: 'URL must be a valid http or https link' }, 400)
  }


  if (rawAlias !== undefined && typeof rawAlias !== 'string') {
    return c.json({ error: 'A valid alias is required' }, 400)
  }
  const alias = rawAlias?.toLowerCase().trim()
  if (alias !== undefined && !isValidAlias(alias)) {
    return c.json({ error: "Your chosen alias is reserved or invalid" }, 400)
  }

  let parsedExpiry: Date | null = null

  if (expiresAt !== undefined) {
    if (typeof expiresAt !== 'string') {
      return c.json({ error: 'A valid timestamp is required for expiresAt' }, 400)
    }
    parsedExpiry = new Date(expiresAt)
    if (Number.isNaN(parsedExpiry.getTime()) || parsedExpiry.getTime() <= Date.now()) {
      return c.json({ error: 'A valid timestamp is required for expiresAt' }, 400)
    }
  }


  let code = alias ?? randomString()
  let rows = await db
    .insert(links)
    .values({ url, code, expiresAt: parsedExpiry })
    .onConflictDoNothing()
    .returning()

  if (rows.length === 0) {
    if (alias !== undefined) {
      return c.json({ error: "Your chosen alias is already taken" }, 409)
    }

    for (let i = 0; i < 5; i++) {
      code = randomString()
      rows = await db
        .insert(links)
        .values({ url, code, expiresAt: parsedExpiry })
        .onConflictDoNothing()
        .returning()
      if (rows.length != 0) {
        break
      }
    }

    if (rows.length === 0) {
      return c.json({
        error:
          'Could not generate a short code, please try again'
      }, 500)
    }
  }

  const saved = rows[0]
  const expiresAtDate = saved.expiresAt ? saved.expiresAt.toISOString() : null

  // Build the short link from the request's own address
  const newUrl = new URL(c.req.url).origin + '/' + saved.code

  return c.json({ code: saved.code, shortUrl: newUrl, expiresAt: expiresAtDate }, 201)
})

app.get('/:code', async (c) => {
  const code = c.req.param('code').toLowerCase()
  if (!isValidAlias(code)) {
    return c.json({ error: 'Link not found' }, 404)
  }
  const result = await db
    .select({
      expiresAt: links.expiresAt
    })
    .from(links)
    .where(eq(links.code, code))
    .limit(1);

  if (result.length === 0) {
    return c.json({ error: 'Link not found' }, 404)
  }

  if (result[0].expiresAt !== null && result[0].expiresAt.getTime() <= Date.now()) {
    return c.json({ error: 'Link has expired' }, 410)
  }

  const now = new Date()

  const rows = await db
    .update(links)
    .set({ clicks: sql`${links.clicks} + 1` })
    .where(
      and(
        eq(links.code, code),
        or(isNull(links.expiresAt), gt(links.expiresAt, now))
      )
    )
    .returning({ url: links.url })

  if (rows.length === 0) {
    return c.json({ error: 'Link has expired' }, 410)
  }

  const row = rows[0]
  return c.redirect(row.url)
})

app.get('/links/:code/stats', async (c) => {
  const code = c.req.param('code').toLowerCase()
  if (!isValidAlias(code)) {
    return c.json({ error: 'Link not found' }, 404)
  }

  const result = await db
    .select({
      url: links.url,
      clicks: links.clicks,
      createdAt: links.createdAt,
      expiresAt: links.expiresAt
    })
    .from(links)
    .where(eq(links.code, code))
    .limit(1);

  if (result.length === 0) {
    return c.json({ error: 'Link not found' }, 404)
  }

  return c.json({
    url: result[0].url, clicks: result[0].clicks,
    createdAt: result[0].createdAt, expiresAt: result[0].expiresAt
  })
})

app.delete('/links/:code', async (c) => {
  const code = c.req.param('code').toLowerCase()
  if (!isValidAlias(code)) {
    return c.json({ error: 'Link not found' }, 404)
  }

  const deleted = await db
    .delete(links)
    .where(eq(links.code, code))
    .returning({ id: links.id })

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
