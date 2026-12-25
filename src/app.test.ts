import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import app from './app.js'
import { db } from './db/index.js'
import { links } from './db/schema.js'

// Fake connection details so the rate limiter can read an IP address in tests.
const fakeEnv = { incoming: { socket: { remoteAddress: '127.0.0.1' } } }

function request(path: string, init?: RequestInit) {
    return app.request(path, init, fakeEnv)
}

// Sends a create-link request with any JSON payload and returns the raw response.
function postLink(payload: unknown) {
    return request('/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    })
}

// Creates a valid link and returns the parsed reply ({ code, shortUrl }).
async function createLink(url: string, alias?: string) {
    const res = await postLink({ url, alias })
    expect(res.status).toBe(201)
    return res.json()
}

beforeEach(async () => {
    await db.delete(links)  // start every test with an empty table
})

describe('POST /links', () => {
    test('creates a link', async () => {
        const body = await createLink('https://example.com')
        expect(body.code).toMatch(/^[a-z0-9]{7}$/)
        expect(body.shortUrl.endsWith('/' + body.code)).toBe(true)
    })

    test('creates a link with a valid alias', async () => {
        const body = await createLink('https://example.com', 'valid-alias-123')
        expect(body.code).toMatch('valid-alias-123')
        const res = await request('/valid-alias-123')
        expect(res.status).toBe(302)
        expect(res.headers.get('Location')).toBe('https://example.com')
    })

    test('creates link with uppercase alias', async () => {
        const body = await createLink('https://example.com', 'MY-ALIAS')
        expect(body.code).toMatch('my-alias')
        const res = await request('/MY-ALIAS')
        expect(res.status).toBe(302)
        expect(res.headers.get('Location')).toBe('https://example.com')
    })

    test('taken alias correctly returns 409', async () => {
        const body = await createLink('https://example.com', 'MY-ALIAS')
        expect(body.code).toMatch('my-alias')
        const res = await request('/MY-ALIAS')
        expect(res.status).toBe(302)
        expect(res.headers.get('Location')).toBe('https://example.com')
        const secondCreation = await postLink({ url: 'https://example.com', alias: 'MY-ALIAS' })
        expect(secondCreation.status).toBe(409)
    })

    test('30 character alias is accepted', async () => {
        const body = await createLink('https://example.com', 'a'.repeat(30))
        expect(body.code).toBe('a'.repeat(30))
    })

    test('3 character alias is accepted', async () => {
        const body = await createLink('https://example.com', 'abc')
        expect(body.code).toBe('abc')
    })

    test('invalid JSON', async () => {
        const res = await request('/links', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: 'this is invalid JSON',
        })
        const body = await res.json()
        expect(res.status).toBe(400)
        expect(body.error).toBe('Request body must be valid JSON')
    })

    test('code correctly redirects', async () => {
        const { code } = await createLink('https://example.com')
        const res = await request('/' + code)
        expect(res.status).toBe(302)
        expect(res.headers.get('Location')).toBe('https://example.com')
    })
})

// Each bad payload should be rejected with a 400 and its matching error message
describe('POST /links validation', () => {
    test.each([
        { name: 'missing url', payload: {}, error: 'A url is required' },
        { name: 'url is not text', payload: { url: 123 }, error: 'A url is required' },
        { name: 'null body', payload: null, error: 'A url is required' },
        { name: 'not a link', payload: { url: 'not a url' }, error: 'URL must be a valid http or https link' },
        { name: 'ftp protocol', payload: { url: 'ftp://example.com' }, error: 'URL must be a valid http or https link' },
        { name: 'javascript protocol', payload: { url: 'javascript:alert(1)' }, error: 'URL must be a valid http or https link' },
        { name: 'url too long', payload: { url: 'https://example.com/' + 'a'.repeat(2049) }, error: 'URL must not exceed 2048 characters' },
        { name: 'reserved alias', payload: { url: 'https://example.com', alias: 'links' }, error: 'Your chosen alias is reserved or invalid' },
        { name: 'alias too short', payload: { url: 'https://example.com', alias: 'hi' }, error: 'Your chosen alias is reserved or invalid' },
        { name: 'alias too long', payload: { url: 'https://example.com', alias: 'a'.repeat(31) }, error: 'Your chosen alias is reserved or invalid' },
        { name: 'alias with underscore', payload: { url: 'https://example.com', alias: 'my_brand' }, error: 'Your chosen alias is reserved or invalid' },
        { name: 'alias with leading hyphen', payload: { url: 'https://example.com', alias: '-brand' }, error: 'Your chosen alias is reserved or invalid' },
        { name: 'alias with trailing hyphen', payload: { url: 'https://example.com', alias: 'brand-' }, error: 'Your chosen alias is reserved or invalid' },
        { name: 'alias with spaces', payload: { url: 'https://example.com', alias: 'my brand' }, error: 'Your chosen alias is reserved or invalid' },
        { name: 'alias is a number', payload: { url: 'https://example.com', alias: 123 }, error: 'A valid alias is required' },
        { name: 'alias is null', payload: { url: 'https://example.com', alias: null }, error: 'A valid alias is required' },
        { name: 'expiresAt is a number', payload: { url: 'https://example.com', expiresAt: 123456 }, error: 'A valid timestamp is required for expiresAt' },
        { name: 'expiresAt is null', payload: { url: 'https://example.com', expiresAt: null }, error: 'A valid timestamp is required for expiresAt' },
        { name: 'expiresAt is an unparseable date', payload: { url: 'https://example.com', expiresAt: 'not-a-date' }, error: 'A valid timestamp is required for expiresAt' },
        { name: 'expiresAt is in the past', payload: { url: 'https://example.com', expiresAt: '2020-01-01T00:00:00.000Z' }, error: 'A valid timestamp is required for expiresAt' },
    ])('rejects $name', async ({ payload, error }) => {
        const res = await postLink(payload)
        const body = await res.json()
        expect(res.status).toBe(400)
        expect(body.error).toBe(error)
    })
})

describe('GET /links/:code/stats', () => {
    let code: string

    beforeEach(async () => {
        code = (await createLink('https://example.com')).code
    })

    test('correctly returns stats', async () => {
        const res = await request('/links/' + code + '/stats')
        const body = await res.json()
        expect(res.status).toBe(200)
        expect(body.url).toBe('https://example.com')
        expect(body.clicks).toBe(0)
        expect(typeof body.createdAt).toBe('string')

        // The parsed date is not a number if it is not a real timestamp
        expect(Number.isNaN(Date.parse(body.createdAt))).toBe(false)
    })

    test('correctly increments count', async () => {
        await request('/' + code)
        let res = await request('/links/' + code + '/stats')
        let body = await res.json()
        expect(body.clicks).toBe(1)
        await request('/' + code)
        res = await request('/links/' + code + '/stats')
        body = await res.json()
        expect(body.clicks).toBe(2)
    })

    test('viewing stats does not count as a click', async () => {
        await request('/links/' + code + '/stats')
        const res = await request('/links/' + code + '/stats')
        const body = await res.json()
        expect(body.clicks).toBe(0)
    })
})

describe('404 fallback', () => {
    test('invalid route', async () => {
        const res = await request('/does/not/exist')
        const body = await res.json()
        expect(res.status).toBe(404)
        expect(body.error).toBe('Route not found')
    })
})

// Codes that should be treated as "not found": one well-formed but absent, the rest malformed.
const badCodes = [
    { name: 'a correctly formatted code that does not exist', code: 'aaaaaaa' },
    { name: 'a code that is too short', code: 'abc12' },
    { name: 'a code that is too long', code: 'abcdefgh' },
    { name: 'a code with a symbol', code: 'abc-123' },
]

describe('unknown and malformed codes', () => {
    test.each(badCodes)('GET /:code returns 404 for $name', async ({ code }) => {
        const res = await request('/' + code)
        const body = await res.json()
        expect(res.status).toBe(404)
        expect(body.error).toBe('Link not found')
    })

    test.each(badCodes)('GET stats returns 404 for $name', async ({ code }) => {
        const res = await request('/links/' + code + '/stats')
        const body = await res.json()
        expect(res.status).toBe(404)
        expect(body.error).toBe('Link not found')
    })

    test.each(badCodes)('DELETE returns 404 for $name', async ({ code }) => {
        const res = await request('/links/' + code, { method: 'DELETE' })
        const body = await res.json()
        expect(res.status).toBe(404)
        expect(body.error).toBe('Link not found')
    })
})

describe('DELETE /links/:code', () => {
    let code: string

    beforeEach(async () => {
        code = (await createLink('https://example.com')).code
    })

    test('deletes the link and returns 204 with no body', async () => {
        const res = await request('/links/' + code, { method: 'DELETE' })
        expect(res.status).toBe(204)
        expect(await res.text()).toBe('')
    })

    test('link is gone after deletion', async () => {
        await request('/links/' + code, { method: 'DELETE' })
        const redirect = await request('/' + code)
        const stats = await request('/links/' + code + '/stats')
        expect(redirect.status).toBe(404)
        expect(stats.status).toBe(404)
    })

    test('deleting twice returns 404 the second time', async () => {
        await request('/links/' + code, { method: 'DELETE' })
        const res = await request('/links/' + code, { method: 'DELETE' })
        const body = await res.json()
        expect(res.status).toBe(404)
        expect(body.error).toBe('Link not found')
    })
})

describe('Link expiration with fake timers', () => {
    const startTime = new Date('2026-12-25T12:00:00.000Z')
    beforeEach(async () => {
        vi.useFakeTimers()
        vi.setSystemTime(startTime)
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    test('redirects before expiry and returns 410 without counting clicks after expiry', async () => {
        // Create a link that expires 10 seconds from startTime
        const expiresAt = new Date(startTime.getTime() + 10_000).toISOString()
        const res = await postLink({
            url: 'https://example.com',
            alias: 'flash-sale', expiresAt
        })

        expect(res.status).toBe(201)

        // Access the link when it is still active
        const activeRes = await request('/flash-sale')
        expect(activeRes.status).toBe(302)
        expect(activeRes.headers.get('Location')).toBe('https://example.com')

        // Access the link when it is after the expiry time
        vi.advanceTimersByTime(11_000)
        const expiredRes = await request('/flash-sale')
        expect(expiredRes.status).toBe(410)
        expect(await expiredRes.json()).toEqual({ error: 'Link has expired' })

        // Confirm clicks was not incremented
        const statsRes = await request('/links/flash-sale/stats')
        expect(statsRes.status).toBe(200)
        const stats = await statsRes.json()
        expect(stats.clicks).toBe(1)
        expect(stats.expiresAt).toBe(expiresAt)
    })

    test('reject expiry at exactly current time', async () => {
        const expiresAt = new Date(startTime.getTime()).toISOString()
        const res = await postLink({
            url: 'https://example.com',
            alias: 'current-time', expiresAt
        })
        const body = await res.json()
        expect(res.status).toBe(400)
        expect(body.error).toBe('A valid timestamp is required for expiresAt')
    })

    test('non-expiring link remains active after 30 days', async () => {
        const createRes = await postLink({
            url: 'https://example.com',
            alias: 'permanent'
        })
        const created = await createRes.json()
        expect(createRes.status).toBe(201)
        expect(created.expiresAt).toBeNull()

        const statsRes = await request('/links/permanent/stats')
        const stats = await statsRes.json()
        expect(statsRes.status).toBe(200)
        expect(stats.expiresAt).toBeNull()

        vi.advanceTimersByTime(30 * 24 * 60 * 60 * 1000)
        const redirectRes = await request('/permanent')
        expect(redirectRes.status).toBe(302)
        expect(redirectRes.headers.get('Location')).toBe('https://example.com')
    })

    test('expired link remains stored and reserves its alias', async () => {
        const expiresAt = new Date(startTime.getTime() + 10_000).toISOString()
        const createRes = await postLink({
            url: 'https://example.com',
            alias: 'retained-alias', expiresAt
        })
        expect(createRes.status).toBe(201)

        vi.advanceTimersByTime(10_001)

        const firstGet = await request('/retained-alias')
        expect(firstGet.status).toBe(410)
        expect(await firstGet.json()).toEqual({ error: 'Link has expired' })

        const secondGet = await request('/retained-alias')
        expect(secondGet.status).toBe(410)
        expect(await secondGet.json()).toEqual({ error: 'Link has expired' })

        const duplicateRes = await postLink({
            url: 'https://example.com',
            alias: 'retained-alias'
        })
        expect(duplicateRes.status).toBe(409)
        expect(await duplicateRes.json()).toEqual({ error: 'Your chosen alias is already taken' })
    })

    test('deletes an expired link', async () => {
        const expiresAt = new Date(startTime.getTime() + 10_000).toISOString()
        const createRes = await postLink({
            url: 'https://example.com',
            alias: 'expired-link', expiresAt
        })
        expect(createRes.status).toBe(201)

        vi.advanceTimersByTime(10_001)

        const deleteRes = await request('/links/expired-link', { method: 'DELETE' })
        expect(deleteRes.status).toBe(204)

        const getRes = await request('/expired-link')
        expect(getRes.status).toBe(404)
        expect(await getRes.json()).toEqual({ error: 'Link not found' })
    })
})

describe('fallbacks', () => {
    afterEach(() => {
        // undo the spies after every test
        vi.restoreAllMocks()
    })

    test('wrong method on a real path returns 404', async () => {
        const res = await request('/links', { method: 'PUT' })
        const body = await res.json()
        expect(res.status).toBe(404)
        expect(body.error).toBe('Route not found')
    })

    test('unexpected errors return a generic 500', async () => {
        // Silence the expected log, and make the database call fail.
        vi.spyOn(console, 'error').mockImplementation(() => { })
        vi.spyOn(db, 'select').mockImplementation(() => {
            throw new Error('secret database detail')
        })

        // A well-formed code, so the route reaches the database call.
        const res = await request('/links/aaaaaaa/stats')
        const body = await res.json()

        expect(res.status).toBe(500)
        expect(body.error).toBe('Internal server error')
        expect(JSON.stringify(body)).not.toContain('secret')
    })
})