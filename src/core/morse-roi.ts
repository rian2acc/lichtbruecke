/**
 * Findet das blinkende Kästchen im Kamerabild.
 *
 * Das Bild wird in ein kleines Raster geteilt. Jede Zelle merkt sich ihre
 * dunkelsten und hellsten Werte. Zellen mit großem Helligkeitsunterschied
 * gehören zum blinkenden Kästchen. Der Empfänger mittelt nur diese Zellen und
 * ignoriert den Hintergrund. So darf das Kästchen klein oder außermittig sein.
 */

export interface MorseRoiSelection {
  /** Durchschnittliche Helligkeit der gewählten Zellen (0–255). */
  luma: number
  /** Gewählte Zellen als Nummer (Zeile * Spalten + Spalte). */
  cells: number[]
  /** Größter Helligkeitsunterschied einer einzelnen Zelle. */
  range: number
  /** true, wenn blinkende Zellen gefunden wurden; sonst wurde die Bildmitte genommen. */
  detected: boolean
}

export interface MorseRoiOptions {
  /** Ab diesem Unterschied (0–255) gilt eine Zelle als blinkend. */
  minRange?: number
  /** Zeitkonstante, mit der alte Extremwerte verblassen. */
  decayMs?: number
}

export class MorseRoi {
  readonly cols: number
  readonly rows: number
  private readonly minRange: number
  private readonly decayMs: number
  private readonly center: number[]
  private readonly low: Float32Array
  private readonly high: Float32Array
  private ready = false
  private lastT = 0
  private lastSelection: number[]
  private locked: number[] | null = null

  constructor(cols = 8, rows = 6, options: MorseRoiOptions = {}) {
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 2 || rows < 2) {
      throw new Error('Das Raster braucht mindestens zwei Spalten und zwei Zeilen.')
    }
    this.cols = cols
    this.rows = rows
    this.minRange = options.minRange ?? 50
    this.decayMs = options.decayMs ?? 8000
    const count = cols * rows
    this.low = new Float32Array(count)
    this.high = new Float32Array(count)
    this.center = this.centerCells()
    this.lastSelection = [...this.center]
  }

  private centerCells(): number[] {
    const cells: number[] = []
    for (let row = 0; row < this.rows; row++) {
      const cy = (row + 0.5) / this.rows
      if (cy < 0.3 || cy > 0.7) continue
      for (let col = 0; col < this.cols; col++) {
        const cx = (col + 0.5) / this.cols
        if (cx < 0.3 || cx > 0.7) continue
        cells.push(row * this.cols + col)
      }
    }
    if (cells.length > 0) return cells
    return [Math.floor(this.rows / 2) * this.cols + Math.floor(this.cols / 2)]
  }

  /** Vergisst alle gemessenen Werte und wählt wieder die Bildmitte. */
  reset(): void {
    this.low.fill(0)
    this.high.fill(0)
    this.ready = false
    this.lastT = 0
    this.locked = null
    this.lastSelection = [...this.center]
  }

  /** Hält die zuletzt gewählten Zellen fest, damit der Rahmen ruhig gelesen wird. */
  lock(): void {
    if (!this.locked) this.locked = [...this.lastSelection]
  }

  unlock(): void {
    this.locked = null
  }

  get isLocked(): boolean {
    return this.locked !== null
  }

  update(timeMs: number, means: ArrayLike<number>): MorseRoiSelection {
    const count = this.cols * this.rows
    if (means.length < count) throw new Error('Zu wenige Zellen für die Bildauswertung.')
    if (!this.ready) {
      for (let i = 0; i < count; i++) {
        this.low[i] = means[i]
        this.high[i] = means[i]
      }
      this.ready = true
      this.lastT = timeMs
    } else {
      const dt = Math.max(0, timeMs - this.lastT)
      const k = this.decayMs > 0 ? 1 - Math.exp(-dt / this.decayMs) : 0
      for (let i = 0; i < count; i++) {
        const value = means[i]
        this.low[i] += (value - this.low[i]) * k
        this.high[i] += (value - this.high[i]) * k
        if (value < this.low[i]) this.low[i] = value
        if (value > this.high[i]) this.high[i] = value
      }
      this.lastT = timeMs
    }

    let best = 0
    let seed = Math.floor(this.rows / 2) * this.cols + Math.floor(this.cols / 2)
    for (let i = 0; i < count; i++) {
      const range = this.high[i] - this.low[i]
      if (range > best) {
        best = range
        seed = i
      }
    }

    if (this.locked) {
      return { luma: this.average(means, this.locked), cells: this.locked, range: best, detected: true }
    }

    if (best >= this.minRange) {
      // Nur die zusammenhängende Fläche um die stärkste Zelle nehmen.
      // So stören alte Werte an einer anderen Bildstelle nicht.
      const cut = Math.max(this.minRange, best * 0.5)
      const chosen = new Set<number>([seed])
      const queue = [seed]
      while (queue.length > 0) {
        const index = queue.pop() as number
        const col = index % this.cols
        const row = Math.floor(index / this.cols)
        const neighbors: number[] = []
        if (col > 0) neighbors.push(index - 1)
        if (col < this.cols - 1) neighbors.push(index + 1)
        if (row > 0) neighbors.push(index - this.cols)
        if (row < this.rows - 1) neighbors.push(index + this.cols)
        for (const next of neighbors) {
          if (chosen.has(next)) continue
          if (this.high[next] - this.low[next] < cut) continue
          chosen.add(next)
          queue.push(next)
        }
      }
      const cells = [...chosen].sort((a, b) => a - b)
      this.lastSelection = cells
      return { luma: this.average(means, cells), cells, range: best, detected: true }
    }

    this.lastSelection = [...this.center]
    return { luma: this.average(means, this.center), cells: this.center, range: best, detected: false }
  }

  private average(means: ArrayLike<number>, cells: number[]): number {
    let sum = 0
    for (const index of cells) sum += means[index]
    return sum / cells.length
  }
}
