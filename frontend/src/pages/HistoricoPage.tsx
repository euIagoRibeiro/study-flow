import { useEffect, useId, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { countByDay, isDayKey, parseDayKey } from '../calendar'
import ExecutionHistory from '../components/ExecutionHistory'
import { emptyHistoryMessage } from '../emptyMessage'
import FilterChips, { type ChipOption } from '../components/FilterChips'
import HistoryCalendar from '../components/HistoryCalendar'
import { CalendarIcon } from '../components/icons'
import FrequencySelect, {
  type FrequencyFilter,
} from '../components/FrequencySelect'
import { readHistoryFilters, writeHistoryFilters } from '../historyFilters'
import {
  matchesTags,
  readTagParam,
  recordsAndDays,
  tagTriggerText,
} from '../historyTags'
import {
  matchesWorks,
  readWorkParam,
  repeatedTitleIds,
  workTriggerText,
} from '../historyWorks'
import { FilterPanel, FilterTrigger } from '../components/FilterMenu'
import TagFilter from '../components/TagFilter'
import WorkFilter from '../components/WorkFilter'
import { useFilterMenu } from '../useFilterMenu'
import { workFilterParts } from '../works'
import { indexTags, tagPath } from '../tags'
import {
  formatDayLabel,
  localDayKey,
  matchesPeriod,
  type PeriodFilter,
} from '../dates'
import { focusRing, secondaryButtonClass, touchArea44 } from '../styles'
import type {
  Measure,
  Selection,
  WorkoutCatalog,
  WorkPicker,
  CompletedExecution,
  ExecutionChanges,
  Tag,
  TaskExecution,
  TimeEntry,
} from '../types'

// Tudo primeiro: é o padrão, e numa faixa que rola de lado não pode ficar escondido no fim
const periodOptions: ChipOption<PeriodFilter>[] = [
  { value: 'all', label: 'Tudo' },
  { value: 'today', label: 'Hoje' },
  { value: '7d', label: '7 dias' },
  { value: 'month', label: 'Este mês' },
  { value: 'year', label: 'Este ano' },
]

function isCompleted(
  execution: TaskExecution,
): execution is CompletedExecution {
  return execution.completedAt !== null
}

// "hoje", "ontem", "sex, 20 nov": o rótulo do dia em minúscula
function dayText(day: string): string {
  const d = parseDayKey(day)
  if (!d) return day
  const label = formatDayLabel(
    new Date(d.year, d.month - 1, d.day, 12).toISOString(),
  )
  return label.charAt(0).toLowerCase() + label.slice(1)
}

function HistoricoPage(props: {
  executions: TaskExecution[]
  timeEntries: TimeEntry[]
  tags: Tag[]
  measures: Measure[]
  selections: Selection[]
  workoutCatalog: WorkoutCatalog
  workPicker: WorkPicker
  onEditExecution: (
    executionId: string,
    changes: ExecutionChanges,
  ) => Promise<void>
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
  // Lembrados entre visitas (localStorage): lidos UMA vez, na montagem, pra o 1º quadro já sair certo
  const [period, setPeriod] = useState<PeriodFilter>(
    () => readHistoryFilters().period,
  )
  const [frequency, setFrequency] = useState<FrequencyFilter>(
    () => readHistoryFilters().frequency,
  )
  const [searchParams, setSearchParams] = useSearchParams()
  const [cleared, setCleared] = useState(0)
  const filtersRef = useRef<HTMLDivElement>(null)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const calendarButton = useRef<HTMLButtonElement>(null)
  const calendarId = useId()

  // ?dia=AAAA-MM-DD (dia LOCAL, o mesmo do agrupamento); inválido é ignorado sem erro
  const rawDay = searchParams.get('dia')
  const day = rawDay !== null && isDayKey(rawDay) ? rawDay : null

  // ?tags=id1,id2: qualquer uma, cada uma com a subárvore; id que não existe é ignorado
  const byId = indexTags(props.tags)
  const parentOf = new Map(props.tags.map((t) => [t.id, t.parentId]))
  const chosenTags = readTagParam(searchParams.get('tags'), parentOf)

  // ?obras=id1,id2: qualquer uma (a obra não tem hierarquia); id que não existe é ignorado
  const works = props.workPicker.works
  const chosenWorks = readWorkParam(
    searchParams.get('obras'),
    new Set(works.map((w) => w.id)),
  )
  const repeated = repeatedTitleIds(works)
  // O nome de uma obra escolhida: o título e, se ele se repete em outro tipo, o caminho do tipo
  const workName = (id: string) => {
    const work = works.find((w) => w.id === id)
    if (!work) return id
    const parts = workFilterParts(work, repeated, props.tags)
    return parts.type ? `${parts.title} · ${parts.type}` : parts.title
  }

  // Os filtros de escolha (hoje Tags e Obras; seleção e medida entram aqui depois): o parâmetro da URL,
  // as escolhidas e se o registro passa. Entre eles vale E; dentro de cada um, qualquer escolhida
  const choiceFilters = [
    {
      param: 'tags',
      chosen: chosenTags,
      matches: (execution: CompletedExecution) =>
        matchesTags(execution, chosenTags, parentOf),
    },
    {
      param: 'obras',
      chosen: chosenWorks,
      matches: (execution: CompletedExecution) =>
        matchesWorks(execution, chosenWorks),
    },
  ]
  const passesChoices = (execution: CompletedExecution) =>
    choiceFilters.every((filter) => filter.matches(execution))
  const choosing = choiceFilters.some((filter) => filter.chosen.length > 0)

  // Um painel de cada vez: abrir um fecha o outro
  const {
    open: tagsOpen,
    setOpen: setTagsOpen,
    close: closeTags,
    dismiss: dismissTags,
    trigger: tagsTrigger,
    panelId: tagsPanelId,
  } = useFilterMenu()
  const {
    open: worksOpen,
    setOpen: setWorksOpen,
    close: closeWorks,
    dismiss: dismissWorks,
    trigger: worksTrigger,
    panelId: worksPanelId,
  } = useFilterMenu()
  const [expandedTags, setExpandedTags] = useState<string[]>([])

  // O dia substitui o Período (o estado dele fica guardado); a Frequência continua valendo
  const filtered = props.executions.filter(isCompleted).filter(
    (execution) =>
      (day !== null
        ? localDayKey(execution.completedAt) === day
        : matchesPeriod(execution.completedAt, period)) &&
      // Filtra pelo snapshot (taskFrequencyAtTime), nunca pela frequência
      // atual da tarefa — mesmo princípio do resto do app
      (frequency === 'all' || execution.taskFrequencyAtTime === frequency) &&
      passesChoices(execution),
  )

  // Os dias com registro: filtrados pela Frequência e pelos filtros de escolha (nem o Período nem o dia entram)
  const dayCounts = countByDay(
    props.executions
      .filter(isCompleted)
      .filter(
        (execution) =>
          (frequency === 'all' ||
            execution.taskFrequencyAtTime === frequency) &&
          passesChoices(execution),
      )
      .map((execution) => localDayKey(execution.completedAt)),
  )

  function closeCalendar() {
    setCalendarOpen(false)
    calendarButton.current?.focus()
  }

  // Escolher um dia entra no histórico do navegador (o Voltar abre o anterior); o dia que já
  // está ativo só fecha o calendário
  function pickDay(key: string) {
    if (key !== day) {
      const next = new URLSearchParams(searchParams)
      next.set('dia', key)
      setSearchParams(next)
    }
    closeCalendar()
  }

  // Tocar num chip de Período (até o que já está guardado) sai do filtro por dia,
  // e remove o parâmetro mesmo quando ele era inválido
  function dropDayParam() {
    if (!searchParams.has('dia')) return
    const next = new URLSearchParams(searchParams)
    next.delete('dia')
    setSearchParams(next, { replace: true })
  }

  // Cada caixinha troca a URL sem entrar no histórico do navegador (o Voltar sai do Histórico)
  function changeChoice(param: string, ids: string[]) {
    const next = new URLSearchParams(searchParams)
    if (ids.length > 0) next.set(param, ids.join(','))
    else next.delete(param)
    setSearchParams(next, { replace: true })
  }

  // Só no gesto de quem filtra (nunca ao ler); o dia (?dia=) nunca é gravado
  function changePeriod(value: PeriodFilter) {
    setPeriod(value)
    writeHistoryFilters({ period: value })
    dropDayParam()
  }

  function changeFrequency(value: FrequencyFilter) {
    setFrequency(value)
    writeHistoryFilters({ frequency: value })
  }

  // Lista vazia com filtro: volta tudo ao padrão (e o padrão também é lembrado). O foco vai
  // ao chip "Tudo": o botão some junto com a mensagem
  function showAll() {
    setPeriod('all')
    setFrequency('all')
    writeHistoryFilters({ period: 'all', frequency: 'all' })
    const params = ['dia', ...choiceFilters.map((filter) => filter.param)]
    if (params.some((param) => searchParams.has(param))) {
      const next = new URLSearchParams(searchParams)
      for (const param of params) next.delete(param)
      setSearchParams(next, { replace: true })
    }
    setCleared((n) => n + 1)
  }

  function clearDay() {
    dropDayParam()
    setCleared((n) => n + 1)
  }

  // O botão "Limpar" some: o foco vai ao chip do Período que volta a valer
  useEffect(() => {
    if (cleared === 0) return
    const label = periodOptions.find((o) => o.value === period)?.label
    const chip = [
      ...(filtersRef.current?.querySelectorAll('[role="group"] button') ?? []),
    ].find((b) => b.textContent?.trim() === label)
    ;(chip as HTMLElement | undefined)?.focus()
    // só quando o "Limpar" é tocado: o Período em si não deve refocar
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cleared])

  const when = day === null ? '' : dayText(day)
  // A lista vazia diz quais filtros estão ativos (o dia substitui o Período)
  const emptyText = emptyHistoryMessage({
    day: day === null ? null : when,
    period,
    frequency,
    tags: chosenTags.map((id) => {
      const tag = byId.get(id)
      return tag ? tagPath(tag, byId) : id
    }),
    works: chosenWorks.map(workName),
  })
  // O calendário sem nenhum dia: diz o filtro que esvaziou (ou "esses filtros", se mais de um)
  const activeKinds = [
    frequency !== 'all',
    chosenTags.length > 0,
    chosenWorks.length > 0,
  ].filter(Boolean).length
  const calendarEmpty =
    activeKinds === 0
      ? 'Nenhum registro ainda.'
      : activeKinds > 1
        ? 'Nenhum registro com esses filtros.'
        : frequency !== 'all'
          ? 'Nenhum registro com essa frequência.'
          : chosenTags.length > 0
            ? 'Nenhum registro com essas tags.'
            : 'Nenhum registro com essas obras.'

  return (
    <div className="flex flex-col gap-7">
      {/* relative: referência do popover. O z-[15] (abaixo do topo fixo, acima dos cartões) só com um painel aberto:
          fechado, a faixa não vira contexto de empilhamento (mudava 1 nível de cor na borda do botão do calendário) */}
      <div
        ref={filtersRef}
        className={`relative flex flex-col gap-1.5 border-b border-linha pb-3.5 ${tagsOpen || worksOpen ? 'z-[15]' : ''}`}
      >
        <FilterChips
          label="Período"
          options={periodOptions}
          value={day === null ? period : null}
          leading={
            <button
              ref={calendarButton}
              type="button"
              aria-label="Calendário"
              title="Calendário"
              aria-expanded={calendarOpen}
              aria-controls={calendarOpen ? calendarId : undefined}
              onClick={() => setCalendarOpen((open) => !open)}
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border ${touchArea44} ${focusRing} ${
                day !== null
                  ? 'border-tinta bg-tinta text-papel'
                  : 'border-tinta-suave/40 text-tinta-suave hover:text-tinta'
              }`}
            >
              <CalendarIcon />
            </button>
          }
          onChange={changePeriod}
        />
        {calendarOpen && (
          <div id={calendarId}>
            <HistoryCalendar
              dayCounts={dayCounts}
              activeDay={day}
              todayKey={localDayKey(new Date().toISOString())}
              emptyText={calendarEmpty}
              onPick={pickDay}
              onClose={closeCalendar}
            />
          </div>
        )}
        {day !== null && (
          <div className="flex flex-wrap items-center gap-x-3 font-dados text-meta text-tinta-suave">
            <span>
              Dia:{' '}
              <span className="font-interface text-sm font-semibold text-tinta">
                {when}
              </span>
            </span>
            <button
              type="button"
              aria-label="Limpar filtro do dia"
              onClick={clearDay}
              className={`inline-flex min-h-11 items-center rounded-texto px-1 font-interface text-sm font-medium text-tinta underline decoration-dotted underline-offset-2 ${focusRing}`}
            >
              Limpar
            </button>
          </div>
        )}
        <FrequencySelect
          value={frequency}
          onChange={changeFrequency}
          chipMarker
        />
        {/* Abaixo de sm, uma linha para cada, com vão de 8 px (os alvos de 44 px não se cruzam); a partir de sm, lado a lado, cada um com no máximo metade */}
        {(props.tags.length > 0 || works.length > 0) && (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-x-6">
            {props.tags.length > 0 && (
              <FilterTrigger
                kind="tag"
                label="Tags"
                visible={tagTriggerText(
                  chosenTags.map((id) => byId.get(id)?.name ?? id),
                )}
                accessible={
                  chosenTags.length > 0
                    ? chosenTags
                        .map((id) => {
                          const tag = byId.get(id)
                          return tag ? tagPath(tag, byId) : id
                        })
                        .join(', ')
                    : 'Todas'
                }
                active={chosenTags.length > 0}
                open={tagsOpen}
                panelId={tagsPanelId}
                ref={tagsTrigger}
                onToggle={() => {
                  if (tagsOpen) closeTags()
                  else {
                    setWorksOpen(false)
                    setTagsOpen(true)
                  }
                }}
                onClose={closeTags}
              />
            )}
            {tagsOpen && (
              <FilterPanel
                id={tagsPanelId}
                legend="Tags"
                hint="Cada tag inclui as subtags. Aparece o que estiver em qualquer uma."
                clearLabel="Limpar tags"
                showClear={chosenTags.length > 0}
                onClear={() => changeChoice('tags', [])}
                anchor={tagsTrigger}
                onClose={closeTags}
                onDismiss={dismissTags}
              >
                <TagFilter
                  tags={props.tags}
                  parentOf={parentOf}
                  chosen={chosenTags}
                  onChange={(ids) => changeChoice('tags', ids)}
                  expanded={expandedTags}
                  onExpandedChange={setExpandedTags}
                />
              </FilterPanel>
            )}
            {works.length > 0 && (
              <FilterTrigger
                kind="work"
                label="Obras"
                visible={workTriggerText(
                  chosenWorks.map(
                    (id) => works.find((w) => w.id === id)?.title ?? id,
                  ),
                )}
                accessible={
                  chosenWorks.length > 0
                    ? chosenWorks.map(workName).join(', ')
                    : 'Todas'
                }
                active={chosenWorks.length > 0}
                open={worksOpen}
                panelId={worksPanelId}
                ref={worksTrigger}
                onToggle={() => {
                  if (worksOpen) closeWorks()
                  else {
                    setTagsOpen(false)
                    setWorksOpen(true)
                  }
                }}
                onClose={closeWorks}
              />
            )}
            {worksOpen && (
              <FilterPanel
                id={worksPanelId}
                legend="Obras"
                hint="Aparece o que estiver em qualquer uma."
                clearLabel="Limpar obras"
                showClear={chosenWorks.length > 0}
                onClear={() => changeChoice('obras', [])}
                anchor={worksTrigger}
                onClose={closeWorks}
                onDismiss={dismissWorks}
              >
                <WorkFilter
                  works={works}
                  tags={props.tags}
                  repeated={repeated}
                  chosen={chosenWorks}
                  onChange={(ids) => changeChoice('obras', ids)}
                />
              </FilterPanel>
            )}
          </div>
        )}
      </div>
      {filtered.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-8 text-center text-sm text-tinta-suave">
          <p>{emptyText}</p>
          {(day !== null ||
            period !== 'all' ||
            frequency !== 'all' ||
            choosing) && (
            <button
              type="button"
              onClick={showAll}
              className={secondaryButtonClass}
            >
              Ver tudo
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Só com tags ou obras: os dias são os do "Quando", os mesmos dos cabeçalhos da lista */}
          {choosing && (
            <p className="-mt-3 font-dados text-meta text-tinta-suave">
              {recordsAndDays(
                filtered.map((execution) => execution.completedAt),
              )}
            </p>
          )}
          <ExecutionHistory
            executions={filtered}
            timeEntries={props.timeEntries}
            tags={props.tags}
            measures={props.measures}
            selections={props.selections}
            workoutCatalog={props.workoutCatalog}
            workPicker={props.workPicker}
            onEdit={props.onEditExecution}
            onEditTimeEntry={props.onEditTimeEntry}
            onSaveTimeEntryNote={props.onSaveTimeEntryNote}
            onSaveTimeEntrySelections={props.onSaveTimeEntrySelections}
            onDeleteTimeEntry={props.onDeleteTimeEntry}
          />
        </>
      )}
    </div>
  )
}

export default HistoricoPage
