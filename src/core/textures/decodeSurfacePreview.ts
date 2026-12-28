// Three.js поставляет fflate 0.8.2, текст лицензии — public/licenses/fflate.txt.
import { inflateSync } from 'three/examples/jsm/libs/fflate.module.js'

/** Восстанавливаем sRGB из разностей, записанных scripts/lib/encodeSurfacePreview.ts. */
export function decodeSurfacePreview(base64: string): Uint8Array {
  const binary = atob(base64)
  const compressed = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) compressed[i] = binary.charCodeAt(i)
  // fflate обрезает результат по размеру out. Лишний байт позволяет обнаружить
  // переполнение и обойтись без автоматического роста буфера до 256 КиБ.
  const expected = 64 * 32 * 3
  const rgb = inflateSync(compressed, { out: new Uint8Array(expected + 1) })
  if (rgb.length !== expected) throw new Error('Expected 64 × 32 RGB preview')

  // Сначала суммируем разности во всём растре, затем возвращаем зелёный в R и B.
  for (let i = 3; i < rgb.length; i++) rgb[i] += rgb[i - 3]
  for (let i = 0; i < rgb.length; i += 3) {
    rgb[i] += rgb[i + 1]
    rgb[i + 2] += rgb[i + 1]
  }
  return rgb
}
