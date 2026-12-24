import { describe, test, expect } from 'vitest'
import { randomString } from './code.js'
import { CODE_LENGTH } from './code.js'

describe('randomString', () => {
    test('returns 7 characters by default', () => {
        expect(randomString()).toHaveLength(CODE_LENGTH)
    })

    test('honours a custom length', () => {
        expect(randomString(12)).toHaveLength(12)
    })

    test('uses only letters and digits', () => {
        expect(randomString(200)).toMatch(/^[a-zA-Z0-9]+$/)
    })
})