import { formatDuration } from '../dates'

export type HorizontalBar = {
  key: string
  name: string
  seconds: number
  color: string
}

// Barras horizontais em HTML (não SVG): o nome precisa quebrar linha, e texto
// de SVG não quebra (sairia cortado pelo viewBox). Não fingem somar 100%; o
// nome e o valor ficam fora da cor
function HorizontalBars(props: { bars: HorizontalBar[]; label: string }) {
  const max = Math.max(...props.bars.map((b) => b.seconds), 1)
  return (
    <div role="img" aria-label={props.label} className="flex flex-col gap-2.5">
      {props.bars.map((bar) => (
        <div key={bar.key} className="flex flex-col gap-1">
          <span className="font-dados text-meta break-words">{bar.name}</span>
          <div className="flex items-center gap-2">
            <div className="h-3 min-w-0 flex-1">
              <div
                className="h-3 rounded-sm"
                style={{
                  width: `${(bar.seconds / max) * 100}%`,
                  backgroundColor: bar.color,
                }}
              />
            </div>
            <span className="w-14 shrink-0 text-right font-dados text-meta tabular-nums">
              {formatDuration(bar.seconds * 1000)}
            </span>
          </div>
        </div>
      ))}
    </div>
  )
}

export default HorizontalBars
