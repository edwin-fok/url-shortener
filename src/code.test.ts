import { describe, test, expect } from 'vitest'
import { randomString } from './code.js'

describe('randomString', () => {
    test('returns 7 characters by default', () => {
        expect(randomString()).toHaveLength(7)
    })

    test('honours a custom length', () => {
        expect(randomString(12)).toHaveLength(12)
    })

    test('uses only letters and digits', () => {
        expect(randomString(200)).toMatch(/^[a-zA-Z0-9]+$/)
    })
})