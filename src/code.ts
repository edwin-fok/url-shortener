import { randomInt } from 'node:crypto';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

export function randomString(length: number = 7): string {
    let output = ""
    for (let i = 0; i < length; i++) {
        const index = randomInt(ALPHABET.length)
        output += ALPHABET[index]
    }
    return output
}