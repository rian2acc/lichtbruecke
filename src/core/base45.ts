// Base45 nutzt nur Zeichen, die QR-Codes im Alphanumeric-Modus speichern.
// Dadurch passen mehr Bytes in einen QR-Code als mit Base64.
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:'
const LOOKUP = new Int16Array(128).fill(-1)
for (let i = 0; i < ALPHABET.length; i++) LOOKUP[ALPHABET.charCodeAt(i)] = i

export function base45Encode(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 2) {
    if (i + 1 < bytes.length) {
      const n = bytes[i] * 256 + bytes[i + 1]
      const e = n % 45
      const d = Math.floor(n / 45) % 45
      const c = Math.floor(n / 2025)
      out += ALPHABET[c] + ALPHABET[d] + ALPHABET[e]
    } else {
      const n = bytes[i]
      const e = n % 45
      const d = Math.floor(n / 45)
      out += ALPHABET[d] + ALPHABET[e]
    }
  }
  return out
}

function valueAt(text: string, index: number): number {
  const code = text.charCodeAt(index)
  const value = code < 128 ? LOOKUP[code] : -1
  if (value < 0) throw new Error('Ungültiges Base45-Zeichen')
  return value
}

export function base45Decode(text: string): Uint8Array {
  if (text.length % 3 === 1) throw new Error('Ungültige Base45-Länge')
  const out: number[] = []
  for (let i = 0; i < text.length; i += 3) {
    if (i + 2 < text.length) {
      const n = valueAt(text, i) * 2025 + valueAt(text, i + 1) * 45 + valueAt(text, i + 2)
      if (n > 0xffff) throw new Error('Ungültiger Base45-Wert')
      out.push((n >> 8) & 0xff, n & 0xff)
    } else {
      const n = valueAt(text, i) * 45 + valueAt(text, i + 1)
      if (n > 0xff) throw new Error('Ungültiger Base45-Wert')
      out.push(n)
    }
  }
  return new Uint8Array(out)
}
