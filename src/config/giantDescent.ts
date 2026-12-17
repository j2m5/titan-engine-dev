export type GiantDescent = Readonly<{ limitKm: number; deckKm: number; darkKm: number }>

// Physical descent is an explicit capability of a body, independent of its
// visible cloud configuration, display quality and streaming state.
const limits = new Map<number, GiantDescent>(
  [10, 11, 12, 13, 44, 57, 63, 64, 82, 90, 120, 130].map((id) => [
    id,
    Object.freeze({ limitKm: 500, deckKm: 100, darkKm: 350 })
  ])
)
export function giantDescent(actorId: number): GiantDescent | null {
  return limits.get(actorId) ?? null
}
