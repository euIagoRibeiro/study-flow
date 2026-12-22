import { useId, useState } from 'react'
import { optionLabel, selectionChips } from '../selections'
import {
  differs,
  EMPTY_OWN_ERROR,
  emptyOwn,
  inheritLabel,
  ownDifferences,
  recordOptions,
  sessionSummary,
  shownValue,
  toSend,
  touch,
  type SessionChoices,
} from '../sessionSelections'
import { focusRing, secondaryButtonClass } from '../styles'
import type { TagIndex } from '../tags'
import type { ExecutionSelection, Selection, TimeEntry } from '../types'
import type { SessionChoicesDrafts } from '../useSessionChoices'
import FormError from './FormError'
import { ChevronDownIcon } from './icons'
import SelectionChoices, { type InheritFromRecord } from './SelectionChoices'

// "Esta sessão" no cronômetro: as escolhas próprias da sessão em curso (a rodando ou, pausado, a última real),
// recolhidas numa linha. Aberto, os campos do lápis da sessão: o padrão é o registro como está na tela agora.
// Grava sozinho (o mecanismo da nota); Pausar e Finalizar fecham a sessão primeiro e gravam depois (quem chama).
// A quem chama: key = id da sessão (sessão nova começa recolhida e seguindo o registro)
function TimerSessionChoices(props: {
  entry: TimeEntry
  drafts: SessionChoicesDrafts
  // O registro como os campos dele estão agora na tela (o que o Finalizar vai gravar)
  record: ExecutionSelection[]
  onPath: Selection[] // as do caminho GRAVADO (o servidor confere contra ele)
  general: Selection[]
  selections: Selection[]
  tagsById: TagIndex
  pathChanged: boolean // o caminho da tela não é o gravado
}) {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const server = props.entry.selections ?? []
  const view = props.drafts.view(props.entry.id, server)
  // O que mostrar usa o registro de agora; o que foi gravado guarda o de quando mexeu
  const state: SessionChoices = { ...view.value, record: props.record }
  const own = toSend(state).list
  const keptOptionIds = [
    ...server.flatMap((item) => item.optionIds),
    ...props.record.flatMap((item) => item.optionIds),
  ]
  const summary = sessionSummary(
    selectionChips(
      ownDifferences(own, props.record),
      props.selections,
      props.tagsById,
    ),
  )
  const inherit: InheritFromRecord = {
    noneLabel: (selection) =>
      inheritLabel(recordOptions(props.record, selection).map(optionLabel)),
    own: (selection) => differs(state, selection.id),
    reset: (selectionId) =>
      props.drafts.change(props.entry.id, server, {
        ...state,
        touched: { ...state.touched, [selectionId]: null },
      }),
  }
  function change(selectionId: string, optionIds: string[]) {
    const selection = props.selections.find((s) => s.id === selectionId)
    if (!selection) return
    props.drafts.change(props.entry.id, server, {
      ...state,
      touched: touch(state, selection, optionIds),
    })
  }
  const status =
    view.status === 'saving'
      ? 'Salvando…'
      : view.status === 'saved' && view.savedAt !== null
        ? `Salvas ${new Date(view.savedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
        : view.status === 'dirty'
          ? emptyOwn(state)
            ? 'Não serão salvas'
            : 'Não salvas'
          : ''

  return (
    <div data-timer-choices="" className="flex flex-col gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => {
          // Recolher grava na hora o que estiver pendente
          if (open) void props.drafts.flush(props.entry.id)
          setOpen(!open)
        }}
        className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-texto text-left text-sm text-tinta-suave hover:text-tinta ${focusRing}`}
      >
        <span
          data-timer-choices-summary=""
          className="min-w-0 [overflow-wrap:anywhere]"
        >
          {summary}
        </span>
        <ChevronDownIcon
          className={`h-5 w-5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && (
        <div id={panelId} className="flex flex-col gap-4">
          {props.pathChanged && (
            <p data-timer-path-note="" className="text-sm text-tinta-suave">
              As seleções do caminho novo entram depois de finalizar.
            </p>
          )}
          <SelectionChoices
            selections={props.onPath}
            valueOf={(selection) => shownValue(state, selection)}
            onChange={change}
            keptOptionIds={keptOptionIds}
            inherit={inherit}
          />
          <SelectionChoices
            selections={props.general}
            valueOf={(selection) => shownValue(state, selection)}
            onChange={change}
            keptOptionIds={keptOptionIds}
            inherit={inherit}
          />
          {emptyOwn(state) && <FormError>{EMPTY_OWN_ERROR}</FormError>}
          <p
            role="status"
            data-timer-choices-status=""
            className="font-dados text-meta text-tinta-suave"
          >
            {status}
          </p>
        </div>
      )}
      {/* A falha aparece mesmo recolhido: as escolhas só existem nesta tela */}
      {view.status === 'failed' && (
        <div className="flex flex-col items-start gap-2">
          <FormError>{`${view.error} Elas somem se você sair desta tela.`}</FormError>
          <button
            type="button"
            onClick={() => void props.drafts.flush(props.entry.id)}
            className={secondaryButtonClass}
          >
            Tentar de novo
          </button>
        </div>
      )}
    </div>
  )
}

export default TimerSessionChoices
