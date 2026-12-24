import { randomInt } from 'node:crypto';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

export const CODE_LENGTH = 7

export function randomString(length: number = CODE_LENGTH): string {
    let output = ""
    for (let i = 0; i < length; i++) {
        const index = randomInt(ALPHABET.length)
        output += ALPHABET[index]
    }
    return output
}