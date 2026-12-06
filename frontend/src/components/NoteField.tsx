import { useId, type ReactNode } from 'react'
import { noteCounter } from '../sessionNotes'
import { textareaClass } from '../styles'

// Campo da nota da sessão, com o contador "N de 2000": o do lápis do Histórico e o do cronômetro.
// `clearing`: o que está gravado seria apagado ao salvar (campo vazio sobre uma nota existente)
function NoteField(props: {
  label: string
  value: string
  onChange: (text: string) => void
  onBlur?: () => void
  clearing?: boolean
  rows?: number
  // Algo à direita do contador, na mesma linha (o estado de gravação do cronômetro). Sem ele o DOM é o de sempre
  aside?: ReactNode
}) {
  const counterId = useId()
  const counter = noteCounter(props.value, props.clearing === true)
  const counterLine = (
    <p
      id={counterId}
      className={`font-dados text-meta tabular-nums ${counter.tooLong ? 'text-alerta' : 'text-tinta-suave'}`}
    >
      {counter.text}
    </p>
  )
  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex flex-col gap-1.5">
        <span className="text-sm text-tinta-suave">{props.label}</span>
        <textarea
          rows={props.rows ?? 3}
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
          onBlur={props.onBlur}
          aria-describedby={counterId}
          aria-invalid={counter.tooLong ? true : undefined}
          className={textareaClass}
        />
      </label>
      {/* Fora do rótulo (o nome do campo é só o rótulo) e sem aria-live: o leitor
          de tela lê o contador ao focar o campo, não a cada letra */}
      {props.aside === undefined ? (
        counterLine
      ) : (
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          {counterLine}
          {props.aside}
        </div>
      )}
    </div>
  )
}

export default NoteField
