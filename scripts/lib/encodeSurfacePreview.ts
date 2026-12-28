import { deflateRawSync } from 'node:zlib'

/** Обратное преобразование — decodeSurfacePreview в движке. */
export function encodeSurfacePreview(pixels: Uint8Array): string {
  if (pixels.length !== 64 * 32 * 3) throw new Error('Expected 64 × 32 RGB preview')

  // Соседние пиксели и каналы сильно коррелируют. Храним разности
  // (R − G, G, B − G) между соседними пикселями по модулю 256.
  const delta = new Uint8Array(pixels)
  for (let i = 0; i < delta.length; i += 3) {
    delta[i] -= delta[i + 1]
    delta[i + 2] -= delta[i + 1]
  }
  // Идём с конца, чтобы предыдущий пиксель оставался исходным.
  for (let i = delta.length - 1; i >= 3; i--) delta[i] -= delta[i - 3]
  return deflateRawSync(delta, { level: 9 }).toString('base64')
}
