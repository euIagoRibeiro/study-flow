import { useRef, useState, type FormEvent } from 'react'
import { ApiError } from '../api/client'
import { fromDatetimeLocalValue, toDatetimeLocalValue } from '../dates'
import { generalSelections, optionLabel, pathSelections } from '../selections'
import { NOTE_MAX, noteCounter, noteToSave } from '../sessionNotes'
import {
  choicesErrorText,
  differs,
  EMPTY_OWN_ERROR,
  emptyOwn,
  inheritLabel,
  recordOptions,
  shownValue,
  toSend,
  touch,
  type SessionTouched,
} from '../sessionSelections'
import { fieldClass, primaryButtonClass, secondaryButtonClass } from '../styles'
import type { ExecutionSelection, Selection, TimeEntry } from '../types'
import FormError from './FormError'
import NoteField from './NoteField'
import SelectionChoices, { type InheritFromRecord } from './SelectionChoices'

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

// O motivo de uma recusa das escolhas: o do servidor (400), a frase do 404, ou nenhum
function choicesReason(error: unknown): string | null {
  if (error instanceof ApiError && error.status === 400) return error.message
  if (error instanceof ApiError && error.status === 404) {
    return 'Esta sessão não existe mais.'
  }
  return null
}

function TimeEntryEditForm(props: {
  entry: TimeEntry
  // As seleções que valem no registro (raiz e tags dele, da raiz pra folha) e as escolhas dele
  path: string[]
  recordSelections: ExecutionSelection[]
  selections: Selection[]
  // Os horários (PUT), a nota (PATCH) e as escolhas (PUT .../selections) são pedidos separados: cada
  // um só sai se o seu pedaço mudou, nessa ordem
  onSaveTimes: (changes: {
    startedAt: string
    endedAt: string
  }) => Promise<unknown>
  onSaveNote: (note: string | null) => Promise<unknown>
  onSaveSelections: (optionIds: string[]) => Promise<unknown>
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
  const { length, tooLong } = noteCounter(note, false)
  const clearing = length === 0 && saved.note !== null

  // Escolhas: o que a sessão tinha ao abrir, as do registro (o padrão) e o que foi mexido
  const [own] = useState(() => props.entry.selections ?? [])
  const [touched, setTouched] = useState<SessionTouched>({})
  const choiceState = { own, record: props.recordSelections, touched }
  // Arquivada só se a própria sessão já tem (a regra do servidor); as do registro aparecem marcadas
  const keepSelections = own.map((item) => item.selectionId)
  const keptOptionIds = [
    ...own.flatMap((item) => item.optionIds),
    ...props.recordSelections.flatMap((item) => item.optionIds),
  ]
  const onPath = pathSelections(props.path, props.selections, keepSelections)
  const general = generalSelections(props.selections, keepSelections)
  const inherit: InheritFromRecord = {
    noneLabel: (selection) =>
      inheritLabel(
        recordOptions(props.recordSelections, selection).map(optionLabel),
      ),
    own: (selection) => differs(choiceState, selection.id),
    reset: (selectionId) =>
      setTouched((current) => ({ ...current, [selectionId]: null })),
  }
  function changeChoice(selectionId: string, optionIds: string[]) {
    const selection = props.selections.find((s) => s.id === selectionId)
    if (!selection) return
    setTouched((current) =>
      touch({ ...choiceState, touched: current }, selection, optionIds),
    )
    if (error === EMPTY_OWN_ERROR) setError('')
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current) return

    // Passar do limite não corta nada: a pessoa vê o excesso e o Salvar espera
    if (tooLong) {
      setError(NOTE_TOO_LONG)
      return
    }
    // "Nenhuma só nesta sessão" não existe: nada sai antes de resolver
    if (emptyOwn(choiceState)) {
      setError(EMPTY_OWN_ERROR)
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
    const choices = toSend(choiceState)

    busy.current = true
    setSubmitting(true)
    let timesSaved = false
    let noteSaved = false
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
        // Salva: se as escolhas falharem, a nova tentativa não repete a nota
        noteSaved = true
        setSaved((current) => ({ ...current, note: nextNote }))
      }
      if (choices.changed) {
        try {
          await props.onSaveSelections(choices.optionIds)
        } catch (err) {
          setError(
            choicesErrorText(choicesReason(err), {
              times: timesSaved,
              note: noteSaved,
            }),
          )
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
        {onPath.length + general.length > 0 && (
          <div data-session-choices="" className="flex flex-col gap-3">
            <p className="text-sm text-tinta-suave">
              O que você não mudar segue o registro.
            </p>
            {/* A ordem dos formulários: as do caminho, depois as gerais */}
            <SelectionChoices
              selections={onPath}
              valueOf={(selection) => shownValue(choiceState, selection)}
              onChange={changeChoice}
              keptOptionIds={keptOptionIds}
              inherit={inherit}
            />
            <SelectionChoices
              selections={general}
              valueOf={(selection) => shownValue(choiceState, selection)}
              onChange={changeChoice}
              keptOptionIds={keptOptionIds}
              inherit={inherit}
            />
          </div>
        )}
        <NoteField
          label="Nota"
          value={note}
          onChange={(text) => {
            setNote(text)
            if (error === NOTE_TOO_LONG) setError('')
          }}
          clearing={clearing}
        />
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
