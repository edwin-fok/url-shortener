import { describe, test, expect } from 'vitest'
import { Hono } from 'hono'
import { rateLimit } from './rate-limit.js'

// A very small app with one rate-limited route that is separate from the real app.
function makeApp(options: { windowMs: number; limit: number }) {
    const app = new Hono()
    app.post('/test', rateLimit(options), (c) => c.text('ok'))
    return app
}

// Fake connection details for a given client IP.
function envFor(ip: string) {
    return { incoming: { socket: { remoteAddress: ip } } }
}

describe('rateLimit', () => {
    test('blocks requests over the limit with 429 and Retry-After', async () => {
        const app = makeApp({ windowMs: 60000, limit: 2 })
        const env = envFor('1.1.1.1')

        const first = await app.request('/test', { method: 'POST' }, env)
        const second = await app.request('/test', { method: 'POST' }, env)
        const third = await app.request('/test', { method: 'POST' }, env)
        const body = await third.json()

        expect(first.status).toBe(200)
        expect(second.status).toBe(200)
        expect(third.status).toBe(429)
        expect(body.error).toBe('Too many requests, please try again later')
        expect(Number(third.headers.get('Retry-After'))).toBeGreaterThan(0)
    })

    test('counts each IP address separately', async () => {
        const app = makeApp({ windowMs: 60000, limit: 1 })

        await app.request('/test', { method: 'POST' }, envFor('1.1.1.1'))
        const blocked = await app.request('/test', { method: 'POST' }, envFor('1.1.1.1'))
        const other = await app.request('/test', { method: 'POST' }, envFor('2.2.2.2'))

        expect(blocked.status).toBe(429)
        expect(other.status).toBe(200)
    })

    test('allows requests again after the cooldown window passes', async () => {
        const app = makeApp({ windowMs: 200, limit: 1 })
        const env = envFor('1.1.1.1')

        await app.request('/test', { method: 'POST' }, env)
        const blocked = await app.request('/test', { method: 'POST' }, env)
        expect(blocked.status).toBe(429)

        // Wait longer than the 200 ms window.
        await new Promise((resolve) => setTimeout(resolve, 300))

        const res = await app.request('/test', { method: 'POST' }, env)
        expect(res.status).toBe(200)
    })
})