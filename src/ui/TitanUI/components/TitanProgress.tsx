interface TitanProgressProps {
  ariaLabel: string
  value: number
}

export default function TitanProgress({ ariaLabel, value }: TitanProgressProps) {
  return (
    <progress
      className="titan-progress"
      aria-label={ariaLabel}
      max={100}
      value={Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0}
    />
  )
}
