import { expect, test } from 'bun:test'
import { chooseTerminalChunkSize, renderQrAscii, renderQrBlocks, terminalModuleCapacity } from '../src/cli/terminal'
import { makeQrMatrix } from '../src/core/qr'

test('Terminalgröße bestimmt den nutzbaren Platz', () => {
  expect(terminalModuleCapacity(24, 80, 'ascii')).toBeLessThan(21)
  expect(chooseTerminalChunkSize(24, 80, 'ascii', 'foto.jpg', 'image/jpeg', 1000)).toBe(0)
  expect(chooseTerminalChunkSize(24, 80, 'blocks', 'foto.jpg', 'image/jpeg', 1000)).toBeGreaterThan(0)
  expect(chooseTerminalChunkSize(60, 120, 'ascii', 'foto.jpg', 'image/jpeg', 1000)).toBeGreaterThan(0)
  expect(chooseTerminalChunkSize(60, 120, 'blocks', 'foto.jpg', 'image/jpeg', 1000)).toBeGreaterThan(
    chooseTerminalChunkSize(60, 120, 'ascii', 'foto.jpg', 'image/jpeg', 1000),
  )
})

test('reines ASCII-Raster nutzt ## und Leerzeichen', () => {
  const matrix = makeQrMatrix('LB1:ABC', 'L')
  const lines = renderQrAscii(matrix, 2)
  expect(lines.length).toBe(matrix.size + 4)
  expect(lines[0]).toBe('  '.repeat(matrix.size + 4))
  expect(lines.join('\n')).toContain('##')
  expect(lines.every((line) => line.length === (matrix.size + 4) * 2)).toBe(true)
})

test('Blockraster nutzt Halbblöcke und bleibt schmaler', () => {
  const matrix = makeQrMatrix('LB1:ABC', 'L')
  const lines = renderQrBlocks(matrix, 2)
  expect(lines.length).toBe(Math.ceil((matrix.size + 4) / 2))
  expect(lines.join('')).toContain('▀')
})
