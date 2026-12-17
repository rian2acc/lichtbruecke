import { expect, test } from 'bun:test'
import jsQR from 'jsqr'
import { createTransferFrames, decodeFrameText, encodeFrameText } from '../src/core/protocol'
import { makeQrMatrix } from '../src/core/qr'

function renderMatrix(text: string, scale = 6, quiet = 4): { data: Uint8ClampedArray; width: number; height: number } {
  const matrix = makeQrMatrix(text, 'M')
  const total = matrix.size + quiet * 2
  const width = total * scale
  const data = new Uint8ClampedArray(width * width * 4).fill(255)
  for (let row = 0; row < matrix.size; row++) {
    for (let col = 0; col < matrix.size; col++) {
      if (!matrix.isDark(row, col)) continue
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const x = (col + quiet) * scale + dx
          const y = (row + quiet) * scale + dy
          const i = (y * width + x) * 4
          data[i] = 8
          data[i + 1] = 16
          data[i + 2] = 24
        }
      }
    }
  }
  return { data, width, height: width }
}

test('QR-Rahmen wird von jsQR gelesen und ergibt wieder die Datei', () => {
  const data = new Uint8Array(400)
  for (let i = 0; i < data.length; i++) data[i] = (i * 37 + 11) & 0xff
  const transfer = createTransferFrames(data, {
    name: 'qr-test.bin',
    mime: 'application/octet-stream',
    chunkSize: 400,
    transferId: 99,
  })
  const frameBytes = transfer.dataFrames[0]
  const text = encodeFrameText(frameBytes)
  const image = renderMatrix(text, 6, 4)
  const result = jsQR(image.data, image.width, image.height, { inversionAttempts: 'attemptBoth' })
  expect(result).not.toBeNull()
  expect(result!.data).toBe(text)
  const decoded = decodeFrameText(result!.data)
  expect(decoded).not.toBeNull()
  expect(decoded!.transferId).toBe(99)
  expect(decoded!.payload.length).toBe(400)
  expect([...decoded!.payload]).toEqual([...data])
})

test('Auch der kleine Metarahmen ist lesbar', () => {
  const transfer = createTransferFrames(new Uint8Array(10), {
    name: 'klein.txt',
    mime: 'text/plain',
    chunkSize: 400,
    transferId: 7,
  })
  const text = encodeFrameText(transfer.metaFrame)
  const image = renderMatrix(text, 6, 4)
  const result = jsQR(image.data, image.width, image.height, { inversionAttempts: 'attemptBoth' })
  expect(result?.data).toBe(text)
})
