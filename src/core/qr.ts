import qrcode from 'qrcode-generator'
import { decodeFrameText, encodeFrameText, type Frame } from './protocol'

export type QrEcc = 'L' | 'M' | 'Q' | 'H'

export interface QrMatrix {
  size: number
  isDark(row: number, col: number): boolean
}

const ALPHANUMERIC = /^[0-9A-Z $%*+\-./:]+$/

export function makeQrMatrix(text: string, ecc: QrEcc = 'M'): QrMatrix {
  const qr = qrcode(0, ecc)
  qr.addData(text, ALPHANUMERIC.test(text) ? 'Alphanumeric' : 'Byte')
  qr.make()
  const size = qr.getModuleCount()
  return {
    size,
    isDark: (row, col) => qr.isDark(row, col),
  }
}

export function encodeFrameToQrText(frame: Uint8Array): string {
  return encodeFrameText(frame)
}

export function decodeQrTextToFrame(text: string): Frame | null {
  return decodeFrameText(text)
}
