import { useId, useRef, useState, type FormEvent } from 'react'
import { ApiError } from '../api/client'
import { fromDatetimeLocalValue, toDatetimeLocalValue } from '../dates'
import { NOTE_MAX, noteLength, noteToSave } from '../sessionNotes'
import {
  fieldClass,
  primaryButtonClass,
  secondaryButtonClass,
  textareaClass,
} from '../styles'
import type { TimeEntry } from '../types'
import FormError from './FormError'

const NOTE_TOO_LONG = `A nota pode ter no máximo ${NOTE_MAX} caracteres.`

// Nenhuma mensagem leva o texto da nota: só o motivo do servidor (que nunca o cita) ou frases fixas
function noteErrorText(error: unknown, timesSaved: boolean): string {
  const reason =
    error instanceof ApiError && error.status === 400
      ? error.message
      : error instanceof ApiError && error.status === 404
        ? 'Esta sessão não existe mais.'
        : null
  if (timesSaved) {
    return `O horário foi salvo, mas a nota não. ${reason ?? 'Tente de novo.'}`
  }
  return reason ?? 'Não foi possível salvar a nota. Tente de novo.'
}

function TimeEntryEditForm(props: {
  entry: TimeEntry
  // Os horários (PUT) e a nota (PATCH) são pedidos separados: cada um só sai se o seu pedaço mudou
  onSaveTimes: (changes: {
    startedAt: string
    endedAt: string
  }) => Promise<unknown>
  onSaveNote: (note: string | null) => Promise<unknown>
  onDone: () => void // tudo salvo, ou nada a salvar: fecha
  onCancel: () => void // fecha sem gravar
}) {
  // O que o formulário tem salvo: o que o campo mostrou ao abrir e o horário exato por trás dele.
  // Depois de um PUT que deu certo ele passa a ser o horário novo (a nova tentativa não repete o PUT)
  const [saved, setSaved] = useState(() => {
    const started = props.entry.startedAt
    const ended = props.entry.endedAt ?? new Date().toISOString()
    return {
      started,
      ended,
      startedText: toDatetimeLocalValue(started),
      endedText: toDatetimeLocalValue(ended),
      note: noteToSave(props.entry.note ?? ''),
    }
  })
  const [startedAt, setStartedAt] = useState(saved.startedText)
  const [endedAt, setEndedAt] = useState(saved.endedText)
  const [note, setNote] = useState(props.entry.note ?? '')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  // Guarda contra o segundo clique: o botão fica aria-disabled (não disabled, que tira o foco dele),
  // e aria-disabled não impede o envio sozinho
  const busy = useRef(false)
  const counterId = useId()

  const length = noteLength(note)
  const tooLong = length > NOTE_MAX
  const clearing = length === 0 && saved.note !== null
  const counterText = tooLong
    ? `${length} de ${NOTE_MAX} (${length - NOTE_MAX} a mais)`
    : clearing
      ? 'A nota será apagada ao salvar.'
      : `${length} de ${NOTE_MAX}`

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current) return

    // Passar do limite não corta nada: a pessoa vê o excesso e o Salvar espera
    if (tooLong) {
      setError(NOTE_TOO_LONG)
      return
    }
    // Campo sem mexer manda o horário exato: o campo não tem segundos, e reler
    // o texto zeraria os do horário que a pessoa não editou
    const timesChanged =
      startedAt !== saved.startedText || endedAt !== saved.endedText
    const startedIso =
      startedAt === saved.startedText
        ? saved.started
        : fromDatetimeLocalValue(startedAt)
    const endedIso =
      endedAt === saved.endedText
        ? saved.ended
        : fromDatetimeLocalValue(endedAt)
    if (endedIso <= startedIso) {
      setError('O fim precisa ser depois do início.')
      return
    }
    const nextNote = noteToSave(note)
    const noteChanged = nextNote !== saved.note

    busy.current = true
    setSubmitting(true)
    let timesSaved = false
    try {
      if (timesChanged) {
        try {
          await props.onSaveTimes({ startedAt: startedIso, endedAt: endedIso })
        } catch (err) {
          // 400: o motivo do servidor (fim no futuro, sessão estimada…)
          setError(
            err instanceof ApiError && err.status === 400
              ? err.message
              : 'Não foi possível salvar. Tente de novo.',
          )
          return
        }
        timesSaved = true
        setSaved((current) => ({
          ...current,
          started: startedIso,
          ended: endedIso,
          startedText: startedAt,
          endedText: endedAt,
        }))
      }
      if (noteChanged) {
        try {
          await props.onSaveNote(nextNote)
        } catch (err) {
          setError(noteErrorText(err, timesSaved))
          return
        }
      }
    } finally {
      busy.current = false
      setSubmitting(false)
    }
    setError('')
    props.onDone()
  }

  return (
    <form onSubmit={handleSubmit} className="mt-2 flex flex-col gap-2">
      {/* Sempre empilhado: o form vive dentro de um cartão, e na linha única
          (antes, a partir de sm) os campos de data não encolhiam e empurravam
          o Salvar pra fora do cartão */}
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-tinta-suave">Início</span>
          <input
            type="datetime-local"
            value={startedAt}
            onChange={(event) => setStartedAt(event.target.value)}
            required
            className={fieldClass}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm text-tinta-suave">Fim</span>
          <input
            type="datetime-local"
            value={endedAt}
            onChange={(event) => setEndedAt(event.target.value)}
            required
            className={fieldClass}
          />
        </label>
        <div className="flex flex-col gap-1.5">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm text-tinta-suave">Nota</span>
            <textarea
              rows={3}
              value={note}
              onChange={(event) => {
                setNote(event.target.value)
                if (error === NOTE_TOO_LONG) setError('')
              }}
              aria-describedby={counterId}
              aria-invalid={tooLong ? true : undefined}
              className={textareaClass}
            />
          </label>
          {/* Fora do rótulo (o nome do campo é só "Nota") e sem aria-live: o leitor
              de tela lê o contador ao focar o campo, não a cada letra */}
          <p
            id={counterId}
            className={`font-dados text-meta tabular-nums ${tooLong ? 'text-alerta' : 'text-tinta-suave'}`}
          >
            {counterText}
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={props.onCancel}
            className={`flex-1 ${secondaryButtonClass}`}
          >
            Cancelar
          </button>
          <button
            type="submit"
            aria-disabled={submitting ? 'true' : undefined}
            className={`flex-1 ${primaryButtonClass}`}
          >
            Salvar
          </button>
        </div>
      </div>
      {error && <FormError>{error}</FormError>}
    </form>
  )
}

export default TimeEntryEditForm
