import { useRef, useState } from 'react'
import { ApiError } from '../api/client'
import {
  formatDayLabel,
  formatSeconds,
  formatTime,
  localDayKey,
  sessionSeconds,
} from '../dates'
import { frequencyLabels } from '../frequency'
import { describeValue, sortValues } from '../measures'
import { phaseLabels } from '../phases'
import { selectionChips } from '../selections'
import { notesSummary, numberSessions, sortSessions } from '../sessionNotes'
import {
  deleteConfirmText,
  ownDifferences,
  variesBySession,
} from '../sessionSelections'
import {
  cardClass,
  chipClass,
  tagChipClass,
  textButtonClass,
  touchAreaY44Text,
} from '../styles'
import { indexTags, leafTags, tagLineage } from '../tags'
import type {
  CompletedExecution,
  ExecutionChanges,
  Measure,
  Selection,
  Tag,
  TimeEntry,
  WorkoutCatalog,
  WorkPicker,
} from '../types'
import { formatSets } from '../workouts'
import { linkHost } from '../works'
import CompactIconButton from './CompactIconButton'
import ExecutionEditForm from './ExecutionEditForm'
import FormError from './FormError'
import { ChevronDownIcon, PencilIcon, TrashIcon } from './icons'
import SelectionChips from './SelectionChips'
import TimeEntryEditForm from './TimeEntryEditForm'

type Item = {
  execution: CompletedExecution
  entries: TimeEntry[]
  totalSeconds: number
}

// Sessão encerrada usa o próprio fim; a última de uma execução finalizada
// fecha junto com ela (transação do servidor)
function entryMs(entry: TimeEntry, execution: CompletedExecution) {
  const end = entry.endedAt ?? execution.completedAt
  return new Date(end).getTime() - new Date(entry.startedAt).getTime()
}

const SOLE_ENTRY = 'Esta é a única sessão do registro.'

function ExecutionHistory(props: {
  executions: CompletedExecution[]
  timeEntries: TimeEntry[]
  tags: Tag[]
  measures: Measure[]
  selections: Selection[]
  workoutCatalog: WorkoutCatalog
  workPicker: WorkPicker
  onEdit: (executionId: string, changes: ExecutionChanges) => Promise<void>
  onEditTimeEntry: (
    entryId: string,
    changes: { startedAt: string; endedAt: string },
  ) => Promise<void>
  onSaveTimeEntryNote: (entryId: string, note: string | null) => Promise<void>
  onSaveTimeEntrySelections: (
    entryId: string,
    optionIds: string[],
  ) => Promise<void>
  onDeleteTimeEntry: (entryId: string) => Promise<void>
}) {
  // Qual execução está em edição (descrição/data) — sem relação com qual
  // sessão de tempo está em edição, são coisas independentes
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null)
  // Os lápis, pra o Cancelar devolver o foco a quem abriu a edição (focar
  // também rola a tela até ele: num formulário longo, o lápis fica lá em cima)
  const pencils = useRef(new Map<string, HTMLButtonElement>())
  const pencilRef = (key: string) => (el: HTMLButtonElement | null) => {
    if (!el) return
    pencils.current.set(key, el)
    return () => {
      pencils.current.delete(key)
    }
  }
  // Sessões começam recolhidas: guarda só as execuções abertas
  const [openSessions, setOpenSessions] = useState<Set<string>>(() => new Set())
  // Treino também começa recolhido ("3 exercícios ⌄"), independente das sessões
  const [openWorkouts, setOpenWorkouts] = useState<Set<string>>(() => new Set())

  function toggle(setter: typeof setOpenSessions, id: string) {
    setter((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const toggleSessions = (id: string) => toggle(setOpenSessions, id)
  // Excluir sessão: a que está a caminho (botão desligado) e o erro de cada linha
  const [deletingEntryId, setDeletingEntryId] = useState<string | null>(null)
  const [entryErrors, setEntryErrors] = useState<Record<string, string>>({})
  const setEntryError = (entryId: string, message: string | null) =>
    setEntryErrors((current) => {
      const next = { ...current }
      if (message === null) delete next[entryId]
      else next[entryId] = message
      return next
    })
  async function deleteEntry(
    execution: CompletedExecution,
    entries: TimeEntry[],
    entry: TimeEntry,
    label: string,
  ) {
    if (deletingEntryId !== null) return
    // A única sessão do registro não se exclui: a frase, sem confirmação
    if (entries.length === 1) {
      setEntryError(entry.id, SOLE_ENTRY)
      return
    }
    // Com nota (sem o texto) ou escolhas próprias (com os nomes), o aviso diz
    // que elas vão junto
    if (
      !window.confirm(
        deleteConfirmText(
          label,
          entry,
          selectionChips(entry.selections ?? [], props.selections, tagsById),
        ),
      )
    ) {
      return
    }
    setEntryError(entry.id, null)
    setDeletingEntryId(entry.id)
    try {
      await props.onDeleteTimeEntry(entry.id)
      // A linha some: o foco volta ao botão "N sessões" do cartão
      pencils.current.get(`sessoes:${execution.id}`)?.focus()
    } catch (err) {
      setEntryError(
        entry.id,
        err instanceof ApiError && [400, 404, 409].includes(err.status)
          ? err.message
          : 'Não foi possível excluir a sessão. Tente de novo.',
      )
    } finally {
      setDeletingEntryId(null)
    }
  }
  // Nome de hoje (renomear é dinâmico, como as tags); arquivado sem marca:
  // o registro é do passado
  const tagsById = indexTags(props.tags)
  const exerciseName = (id: string) =>
    props.workoutCatalog.exercises.find((x) => x.id === id)?.name ?? 'Exercício'

  const sorted = [...props.executions].sort((a, b) =>
    a.completedAt < b.completedAt ? 1 : -1,
  )

  // Agrupa por dia local; como já vem ordenado, cada dia é um bloco contínuo
  const now = new Date()
  const groups: { key: string; label: string; items: Item[] }[] = []
  for (const execution of sorted) {
    const entries = sortSessions(
      props.timeEntries.filter(
        (entry) => entry.taskExecutionId === execution.id,
      ),
    )
    // Soma dos segundos que cada sessão mostra: o total fecha com elas
    const totalSeconds = entries.reduce(
      (sum, entry) => sum + sessionSeconds(entryMs(entry, execution)),
      0,
    )
    const item = { execution, entries, totalSeconds }
    const key = localDayKey(execution.completedAt)
    const last = groups[groups.length - 1]
    if (last?.key === key) last.items.push(item)
    else
      groups.push({
        key,
        label: formatDayLabel(execution.completedAt, now),
        items: [item],
      })
  }

  function renderCard({ execution, entries, totalSeconds }: Item) {
    const dateLabel = new Date(execution.completedAt).toLocaleDateString(
      'pt-BR',
    )
    const editing = editingId === execution.id
    const sessionsOpen = openSessions.has(execution.id)
    const workoutOpen = openWorkouts.has(execution.id)
    const workout = execution.workout
    const leaves = leafTags(execution, tagsById)
    const estimate = entries.find((entry) => entry.estimated)
    const sessionNumbers = numberSessions(entries)
    const summary = notesSummary(entries)
    const recordedMeasure = props.measures.find(
      (measure) => measure.id === execution.measure?.measureId,
    )
    // Tempo todo estimado: o cabeçalho diz. Misto (cronômetro + estimativa):
    // quem diz é a sessão estimada, na lista
    const allEstimated =
      entries.length > 0 && entries.every((entry) => entry.estimated)
    // Obra pelo título de hoje (renomear é dinâmico), sem o status: o status é
    // o estado de hoje, e o cartão é do passado. Fora da lista carregada: sem chip
    const work = execution.workId
      ? props.workPicker.works.find((w) => w.id === execution.workId)
      : undefined
    const host = execution.linkUrl ? linkHost(execution.linkUrl) : null
    // Seleções em que alguma sessão real difere do registro
    const varies = variesBySession(entries, execution.selections)
    // As seleções que valem no registro: raiz e tags dele, da raiz pra folha
    const path = execution.rootTagId
      ? [
          execution.rootTagId,
          ...[...execution.tagIds].sort(
            (a, b) =>
              (tagsById.get(a)?.level ?? 0) - (tagsById.get(b)?.level ?? 0),
          ),
        ]
      : []

    return (
      <article className={`${cardClass} flex flex-col gap-1`}>
        {/* O total desce pra linha de baixo, à direita, só quando não cabe ao
            lado do título: o título usa a largura toda e cresce no máximo 1 linha */}
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h4 className="min-w-0 flex-[1_1_auto] font-titulo text-base font-semibold break-words">
            {execution.taskTitleAtTime}
          </h4>
          {entries.length > 0 && (
            <span className="ml-auto shrink-0 font-dados text-conteudo font-semibold tabular-nums">
              {formatSeconds(totalSeconds)}
              {allEstimated && (
                <span className="ml-1.5 text-meta font-normal text-tinta-suave">
                  estimado
                </span>
              )}
            </span>
          )}
        </div>
        {execution.description && (
          <p className="font-texto text-conteudo break-words whitespace-pre-wrap">
            {execution.description}
          </p>
        )}
        {/* Calculada na hora, fora da descrição: não é texto que a pessoa escreveu */}
        {summary && (
          <p
            data-note-summary=""
            className="font-dados text-meta text-tinta-suave"
          >
            {summary}
          </p>
        )}
        {/* Lista própria, antes das tags (a ordem do formulário); só mostra */}
        {work && (
          <ul
            data-work-chips=""
            aria-label="Obra"
            className="flex flex-wrap gap-1.5 py-0.5"
          >
            <li className={tagChipClass}>
              <span className="wrap-anywhere">Obra: </span>
              <span className="font-semibold wrap-anywhere text-tinta">
                {work.title}
              </span>
            </li>
          </ul>
        )}
        {leaves.length > 0 && (
          <ul aria-label="Tags" className="flex flex-wrap gap-1.5 py-0.5">
            {leaves.map((tag) => (
              <li key={tag.id} className={tagChipClass}>
                {tagLineage(tag, tagsById)
                  .slice(0, -1)
                  .map((ancestor) => (
                    // O espaço no fim não aparece (fim de item flex), mas
                    // fica no texto: sem ele, leitor de tela e copiar/colar
                    // juntam "Exercícios ›Corrida"
                    <span key={ancestor.id} className="wrap-anywhere">
                      {`${ancestor.name} › `}
                    </span>
                  ))}
                <span className="font-semibold wrap-anywhere text-tinta">
                  {tag.name}
                </span>
              </li>
            ))}
            {execution.phase && (
              <li className={chipClass}>
                <span className="sr-only">Fase: </span>
                {phaseLabels[execution.phase]}
              </li>
            )}
          </ul>
        )}
        <SelectionChips
          recorded={execution.selections}
          selections={props.selections}
          tagsById={tagsById}
          varies={varies}
        />
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 font-dados text-meta text-tinta-suave">
            <span className="tabular-nums">
              {formatTime(execution.completedAt)}
            </span>
            {execution.taskFrequencyAtTime !== 'none' && (
              <span className={chipClass}>
                {frequencyLabels[execution.taskFrequencyAtTime]}
              </span>
            )}
            {/* Um chip por valor: cada um quebra sozinho em 320px */}
            {recordedMeasure &&
              execution.measure &&
              sortValues(execution.measure.values, recordedMeasure).map(
                (value) => (
                  <span key={value.kindId ?? ''} className={chipClass}>
                    {describeValue(value, recordedMeasure)}
                  </span>
                ),
              )}
            {/* Grupo próprio: quebrando, as linhas ficam a 12 px e as áreas de toque não se cruzam */}
            {(workout || entries.length > 0 || (host && execution.linkUrl)) && (
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-3">
                {workout && (
                  <button
                    type="button"
                    onClick={() => toggle(setOpenWorkouts, execution.id)}
                    aria-expanded={workoutOpen}
                    className={`${textButtonClass} ${touchAreaY44Text}`}
                  >
                    {workout.length === 1
                      ? '1 exercício'
                      : `${workout.length} exercícios`}
                    <ChevronDownIcon
                      className={`h-4 w-4 transition-transform ${workoutOpen ? 'rotate-180' : ''}`}
                    />
                  </button>
                )}
                {entries.length > 0 && (
                  <button
                    type="button"
                    ref={pencilRef(`sessoes:${execution.id}`)}
                    onClick={() => toggleSessions(execution.id)}
                    aria-expanded={sessionsOpen}
                    className={`${textButtonClass} ${touchAreaY44Text}`}
                  >
                    {entries.length}{' '}
                    {entries.length === 1 ? 'sessão' : 'sessões'}
                    <ChevronDownIcon
                      className={`h-4 w-4 transition-transform ${sessionsOpen ? 'rotate-180' : ''}`}
                    />
                  </button>
                )}
                {/* Só o domínio; nova aba sem referência nem origem. Nada é
                    buscado do site (sem ícone, sem prévia) */}
                {host && execution.linkUrl && (
                  <a
                    data-record-link=""
                    href={execution.linkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Abrir link do registro em ${host} (nova aba)`}
                    className={`${textButtonClass} ${touchAreaY44Text} min-w-0 wrap-anywhere`}
                  >
                    {host}
                    <span aria-hidden="true">↗</span>
                  </a>
                )}
              </div>
            )}
          </div>
          <CompactIconButton
            buttonRef={pencilRef(`registro:${execution.id}`)}
            onClick={() => setEditingId(editing ? null : execution.id)}
            expanded={editing}
            label={`${editing ? 'Cancelar edição do' : 'Editar'} registro de ${dateLabel}`}
            title={editing ? 'Cancelar edição' : 'Editar registro'}
            className="-my-1.5 -mr-2"
          >
            <PencilIcon />
          </CompactIconButton>
        </div>
        {editing && (
          <ExecutionEditForm
            execution={execution}
            tags={props.tags}
            estimateSeconds={
              estimate ? Math.round(entryMs(estimate, execution) / 1000) : null
            }
            measures={props.measures}
            selections={props.selections}
            workoutCatalog={props.workoutCatalog}
            workPicker={props.workPicker}
            sessionSelections={entries.map((entry) => entry.selections ?? [])}
            onSubmit={async (changes) => {
              await props.onEdit(execution.id, changes)
              setEditingId(null)
            }}
            onCancel={() => {
              setEditingId(null)
              pencils.current.get(`registro:${execution.id}`)?.focus()
            }}
          />
        )}
        {/* Nome e séries em duas linhas: nome longo é a regra (equipamento
            no nome) */}
        {workout && workoutOpen && (
          <ul
            aria-label="Treino"
            className="mt-1 flex flex-col gap-2 border-t border-dashed border-linha pt-2"
          >
            {workout.map((item) => (
              <li key={item.exerciseId} className="flex flex-col">
                <span className="text-conteudo break-words">
                  {exerciseName(item.exerciseId)}
                </span>
                <span className="font-dados text-meta text-tinta-suave tabular-nums">
                  {formatSets(item.sets)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {entries.length > 0 && sessionsOpen && (
          <ul className="mt-1 flex flex-col border-t border-dashed border-linha pt-1">
            {entries.map((entry) => {
              const start = formatTime(entry.startedAt)
              const end = formatTime(entry.endedAt ?? execution.completedAt)
              const editingEntry = editingEntryId === entry.id
              // Só o que difere do registro; com o lápis aberto, os campos já mostram
              const own = editingEntry
                ? []
                : ownDifferences(entry.selections ?? [], execution.selections)
              return (
                <li key={entry.id}>
                  <div className="flex items-center justify-between gap-1 font-dados text-meta text-tinta-suave tabular-nums">
                    {/* A linha só quebra entre os trechos, nunca dentro. O py-1
                        separa uma sessão da outra quando o texto passa dos botões.
                        Abaixo de sm são dois níveis ("Sessão N" em cima; hora e duração
                        embaixo) e o " ·" depois do rótulo some; o texto (textContent)
                        é o mesmo nos dois jeitos */}
                    <span className="min-w-0 py-1 max-sm:flex max-sm:flex-wrap max-sm:gap-x-[1ch]">
                      <span className="whitespace-nowrap max-sm:basis-full">
                        <span className="font-semibold">
                          {entry.estimated
                            ? 'Estimada'
                            : `Sessão ${sessionNumbers.get(entry.id)}`}
                        </span>
                        <span className="max-sm:hidden"> ·</span>
                      </span>{' '}
                      <span className="whitespace-nowrap">
                        {start}–{end} ·
                      </span>{' '}
                      <span className="whitespace-nowrap">
                        {formatSeconds(
                          sessionSeconds(entryMs(entry, execution)),
                        )}
                      </span>
                    </span>
                    {/* Estimada: sem lápis nem lixeira, ajusta-se pelo registro (a âncora) */}
                    {!entry.estimated && (
                      <div className="flex shrink-0 items-center">
                        <CompactIconButton
                          buttonRef={pencilRef(`sessao:${entry.id}`)}
                          onClick={() =>
                            setEditingEntryId(editingEntry ? null : entry.id)
                          }
                          expanded={editingEntry}
                          label={`${editingEntry ? 'Cancelar edição da' : 'Editar'} sessão das ${start}`}
                          title={
                            editingEntry ? 'Cancelar edição' : 'Editar sessão'
                          }
                        >
                          <PencilIcon />
                        </CompactIconButton>
                        <CompactIconButton
                          onClick={() =>
                            deleteEntry(
                              execution,
                              entries,
                              entry,
                              `${start} (${formatSeconds(sessionSeconds(entryMs(entry, execution)))})`,
                            )
                          }
                          disabled={deletingEntryId === entry.id}
                          label={`Excluir sessão das ${start}`}
                          title="Excluir sessão"
                          className="-mr-2"
                        >
                          <TrashIcon />
                        </CompactIconButton>
                      </div>
                    )}
                  </div>
                  {entryErrors[entry.id] && (
                    <div className="pb-1.5 [overflow-wrap:anywhere]">
                      <FormError>{entryErrors[entry.id]}</FormError>
                    </div>
                  )}
                  {editingEntry && (
                    <TimeEntryEditForm
                      entry={entry}
                      path={path}
                      recordSelections={execution.selections}
                      selections={props.selections}
                      onSaveTimes={(changes) =>
                        props.onEditTimeEntry(entry.id, changes)
                      }
                      onSaveNote={(note) =>
                        props.onSaveTimeEntryNote(entry.id, note)
                      }
                      onSaveSelections={(optionIds) =>
                        props.onSaveTimeEntrySelections(entry.id, optionIds)
                      }
                      onDone={() => {
                        setEditingEntryId(null)
                        pencils.current.get(`sessao:${entry.id}`)?.focus()
                      }}
                      onCancel={() => {
                        setEditingEntryId(null)
                        pencils.current.get(`sessao:${entry.id}`)?.focus()
                      }}
                    />
                  )}
                  {/* As escolhas próprias que diferem do registro, entre a linha e a
                      nota. A partir de sm sobem pra perto da linha, como a nota */}
                  {own.length > 0 && (
                    <div
                      data-session-selections=""
                      className={`mb-2 sm:mr-21 ${entryErrors[entry.id] ? '' : 'sm:-mt-2'}`}
                    >
                      <SelectionChips
                        recorded={own}
                        selections={props.selections}
                        tagsById={tagsById}
                        label="Seleções desta sessão"
                      />
                    </div>
                  )}
                  {/* Com o lápis aberto o texto salvo some: o campo da nota já o
                      mostra. A partir de sm a linha é uma só, no meio dos 44px
                      dos botões: o texto sobe pra perto dela e para antes deles,
                      sem cobrir o toque. Com erro na linha, ou com as escolhas da
                      sessão entre elas, não sobe */}
                  {entry.note && !editingEntry && (
                    <p
                      data-session-note=""
                      className={`mb-2 border-l-2 border-linha pl-3 font-texto text-conteudo wrap-anywhere whitespace-pre-wrap sm:mr-21 ${entryErrors[entry.id] || own.length > 0 ? '' : 'sm:-mt-2'}`}
                    >
                      {entry.note}
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </article>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      {groups.map((group) => {
        // Total do dia: soma do que está na tela, derivado — não é Dashboard
        const daySeconds = group.items.reduce(
          (sum, item) => sum + item.totalSeconds,
          0,
        )
        return (
          <section key={group.key} aria-label={group.label}>
            <h3 className="mb-2 flex items-baseline justify-between font-dados text-xs font-bold tracking-wider text-tinta-suave uppercase">
              <span>{group.label}</span>
              {daySeconds > 0 && (
                <span className="text-meta tracking-normal normal-case tabular-nums">
                  {formatSeconds(daySeconds)}
                </span>
              )}
            </h3>
            <ul className="flex flex-col gap-2.5">
              {group.items.map((item) => (
                <li key={item.execution.id}>{renderCard(item)}</li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

export default ExecutionHistory
