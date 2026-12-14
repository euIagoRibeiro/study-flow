// Barra empilhada de 100% em HTML: um segmento por fatia, largura pela proporção (flex-grow, com o
// vão de 2 px fora da conta), cor por token. Sem texto em cima da cor; a tabela abaixo é a legenda
export type StackedSegment = { key: string; seconds: number; color: string }

function StackedBar(props: { segments: StackedSegment[]; label: string }) {
  return (
    <div role="img" aria-label={props.label} className="flex h-3 gap-0.5">
      {props.segments.map((segment) => (
        <div
          key={segment.key}
          className="h-3 min-w-0 rounded-sm"
          style={{
            flexGrow: segment.seconds,
            flexBasis: 0,
            backgroundColor: segment.color,
          }}
        />
      ))}
    </div>
  )
}

export default StackedBar
