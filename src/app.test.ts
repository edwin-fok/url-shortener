import { describe, test, expect, beforeEach } from 'vitest'
import app from './app.js'
import { db } from './db/index.js'
import { links } from './db/schema.js'

// Fake connection details so the rate limiter can read an IP address in tests.
const fakeEnv = { incoming: { socket: { remoteAddress: '127.0.0.1' } } }

function request(path: string, init?: RequestInit) {
    return app.request(path, init, fakeEnv)
}

beforeEach(async () => {
    await db.delete(links)  // start every test with an empty table
})

describe('POST /links', () => {
    test('creates a link', async () => {
        const res = await request('/links', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://example.com' }),
        })
        const body = await res.json()
        expect(res.status).toBe(201)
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
        const res = await request('/links', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://example.com' }),
        })
        const body = await res.json()
        const callGet = await request('/' + body.code)
        expect(callGet.status).toBe(302)
        expect(callGet.headers.get('Location')).toBe('https://example.com')
    })
})

describe('GET /links/:code/stats', () => {
    let code: string

    beforeEach(async () => {
        const res = await request('/links', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://example.com' }),
        })
        const body = await res.json()
        code = body.code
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
}) 