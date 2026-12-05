import { useId } from 'react'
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
}) {
  const counterId = useId()
  const counter = noteCounter(props.value, props.clearing === true)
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
      <p
        id={counterId}
        className={`font-dados text-meta tabular-nums ${counter.tooLong ? 'text-alerta' : 'text-tinta-suave'}`}
      >
        {counter.text}
      </p>
    </div>
  )
}

export default NoteField
