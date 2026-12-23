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
async function createLink(url: string) {
    const res = await postLink({ url })
    expect(res.status).toBe(201)
    return res.json()
}

beforeEach(async () => {
    await db.delete(links)  // start every test with an empty table
})

describe('POST /links', () => {
    test('creates a link', async () => {
        const body = await createLink('https://example.com')
        expect(body.code).toMatch(/^[a-zA-Z0-9]{7}$/)
        expect(body.shortUrl.endsWith('/' + body.code)).toBe(true)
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