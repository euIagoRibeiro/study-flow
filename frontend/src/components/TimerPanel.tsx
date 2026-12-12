import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { ApiError, SESSION_ENDED } from '../api/client'
import {
  formatClock,
  formatDuration,
  formatSeconds,
  sessionSeconds,
} from '../dates'
import {
  cardClass,
  primaryButtonClass,
  secondaryButtonClass,
  textareaClass,
} from '../styles'
import { phaseApplies } from '../phases'
import { notesSummary, numberSessions, sortSessions } from '../sessionNotes'
import type { SessionNotes } from '../useSessionNotes'
import type { SessionChoicesDrafts } from '../useSessionChoices'
import { LONG_SESSION_MS, sessionEnd, TOGGLE_GUARD_MS } from '../sessionEnd'
import {
  executionSelection,
  indexTags,
  pathToChoice,
  type TagSelection,
} from '../tags'
import type {
  Exercise,
  Measure,
  MeasureValue,
  Phase,
  Selection,
  Tag,
  TagChoice,
  Task,
  TaskExecution,
  TimeEntry,
  Work,
  WorkLink,
  WorkoutExercise,
} from '../types'
import {
  clearTimerMemory,
  isChoosablePath,
  readTimerChoices,
  readTimerMemory,
  writeTimerChoices,
  writeTimerMemory,
} from '../timerMemory'
import { isTexts } from '../formDrafts'
import type { MeasureTexts } from '../measures'
import {
  FORM_FIELD_ORDER,
  generalSelections,
  pathSelections,
  type FormField,
} from '../selections'
import { useMeasure } from '../useMeasure'
import { useSelectionChoices } from '../useSelectionChoices'
import { useWorkoutSync, type WorkoutTarget } from '../useWorkoutSync'
import { describeWorkout, emptyExerciseError, workoutMarker } from '../workouts'
import {
  defaultPath,
  LINK_ERROR,
  LINK_PATTERN,
  recordError,
  workMeasureNote,
} from '../works'
import DurationField from './DurationField'
import ElapsedTime from './ElapsedTime'
import FormError from './FormError'
import LinkField from './LinkField'
import MeasureFields, { MeasureWarning } from './MeasureFields'
import NoteField from './NoteField'
import PhaseField from './PhaseField'
import SelectionChoices from './SelectionChoices'
import TagFields from './TagFields'
import TimerSessionChoices from './TimerSessionChoices'
import UnsavedNotes from './UnsavedNotes'
import { mergeUnsaved } from '../unsavedItems'
import WorkField from './WorkField'
import WorkoutSection from './WorkoutSection'

// O que a memória do painel guarda, com o que acabou de mudar
type Remembered = {
  path: string[]
  phase: Phase | null
  description: string
  measureTexts: MeasureTexts
  workId: string | null
  link: string
  duration: string
}

function TimerPanel(props: {
  execution: TaskExecution
  entries: TimeEntry[] // todas as sessões dessa execução
  runningEntry: TimeEntry | undefined // undefined = pausado
  // As notas das sessões (rascunhos e gravação): moram na página, pra sobreviver ao Finalizar
  notes: SessionNotes
  // As escolhas próprias das sessões (rascunhos e gravação): moram na página, como as notas
  sessionChoices: SessionChoicesDrafts
  tags: Tag[]
  measures: Measure[]
  selections: Selection[]
  exercises: Exercise[]
  works: Work[]
  tasks: Task[]
  // Recentes no contexto (pela tag marcadora)
  recentExerciseIds: (markerId: string) => string[]
  // tags null = caminho já gravado, só o treino
  onSaveWorkout: (
    executionId: string,
    workout: WorkoutExercise[],
    tags: TagChoice | null,
  ) => Promise<unknown>
  onCreateExercise: (name: string) => Promise<Exercise>
  // Tags que o registro já tem (ex.: voltou pelo Desfazer) ou, sem elas,
  // a pré-seleção do contexto
  initial: TagSelection
  suggestPhase: (path: string[]) => Phase | null
  onStop: (entryId: string) => Promise<unknown>
  onResume: (executionId: string) => Promise<unknown>
  onFinish: (
    executionId: string,
    description: string,
    tags: Partial<TagChoice>,
    measureValues: MeasureValue[] | undefined,
    selectionOptionIds: string[] | undefined,
    // Só o que mudou em relação ao registro (ausente, o servidor mantém)
    link: Partial<WorkLink>,
    // "Durou": o fim corrigido da sessão rodando; null = agora
    endedAt: string | null,
  ) => Promise<unknown>
}) {
  // Desestruturado: runningEntry como const local permite o TypeScript
  // estreitar o tipo dentro dos closures dos botões, sem precisar de "!"
  const { execution, entries, runningEntry, onStop, onResume, onFinish } = props
  const tagsById = indexTags(props.tags)
  // Treino ao vivo: o caminho GRAVADO (o servidor) pode ficar diferente do
  // da tela até o 1º exercício
  const serverPathKey = executionSelection(execution, tagsById).path.join('/')
  // A escolha feita no painel antes de sair (ou recarregar), se ainda vale:
  // o caminho só se o servidor não mudou desde então (o 1º exercício grava
  // o dele) e as tags existem ativas; a descrição, se a do servidor é a mesma
  const [remembered] = useState(() => {
    const memory = readTimerMemory(execution.id)
    if (!memory) return null
    return {
      path:
        memory.base === serverPathKey && isChoosablePath(memory.path, tagsById)
          ? memory
          : null,
      description:
        memory.descriptionBase === (execution.description ?? null)
          ? memory.description
          : null,
      // Valores da medida (N3): de qual caminho eram, pra só valerem nele
      measureTexts: isTexts(memory.measureTexts) ? memory.measureTexts : null,
      measurePath: memory.path.join('/'),
      // Obra e link: se o servidor não mudou desde então; obra que sumiu, a dele
      work:
        memory.workBase === (execution.workId ?? null) &&
        (memory.workId === null ||
          (typeof memory.workId === 'string' &&
            props.works.some((w) => w.id === memory.workId)))
          ? { id: memory.workId }
          : null,
      link:
        memory.linkBase === (execution.linkUrl ?? null) &&
        typeof memory.link === 'string'
          ? memory.link
          : null,
      // "Durou": só na mesma sessão rodando
      duration:
        runningEntry !== undefined &&
        memory.durationEntry === runningEntry.id &&
        typeof memory.duration === 'string'
          ? memory.duration
          : null,
    }
  })
  const [description, setDescription] = useState(
    remembered?.description ?? execution.description ?? '',
  )
  const [selection, setSelection] = useState<TagSelection>(
    remembered?.path
      ? { path: remembered.path.path, legacyCount: 0 }
      : props.initial,
  )
  // Voltou pelo Desfazer: começa na fase que tinha
  const [phase, setPhase] = useState(() =>
    remembered?.path
      ? remembered.path.phase
      : (execution.phase ?? props.suggestPhase(props.initial.path)),
  )
  const showPhase = phaseApplies(selection.path, tagsById)
  // A obra e o link gravados pelo Iniciar (ou os escolhidos antes de sair)
  const [workId, setWorkId] = useState(
    remembered?.work ? remembered.work.id : (execution.workId ?? null),
  )
  const work = props.works.find((w) => w.id === workId) ?? null
  const [link, setLink] = useState(remembered?.link ?? execution.linkUrl ?? '')
  // Presa à sessão rodando: depois de Pausar e Retomar, a sessão é outra
  const [durationOf, setDurationOf] = useState({
    entryId: runningEntry?.id ?? null,
    text: remembered?.duration ?? '',
  })
  const duration =
    durationOf.entryId === (runningEntry?.id ?? null) ? durationOf.text : ''
  // Relógio do aviso de sessão longa e do "Termina às" (o grande, o
  // ElapsedTime, tem o dele)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(interval)
  }, [])
  const runningMs = runningEntry
    ? now - new Date(runningEntry.startedAt).getTime()
    : 0
  const longSession = runningEntry !== undefined && runningMs >= LONG_SESSION_MS

  // Guarda o que está na tela agora (com o que o servidor tinha), a cada
  // mudança feita aqui: sair e voltar não perde a escolha
  function remember(next: Partial<Remembered> = {}) {
    const value: Remembered = {
      path: selection.path,
      phase,
      description,
      measureTexts: measure.texts,
      workId: work?.id ?? null,
      link,
      duration,
      ...next,
    }
    writeTimerMemory(execution.id, {
      base: serverPathKey,
      path: value.path,
      phase: value.phase,
      descriptionBase: execution.description ?? null,
      description: value.description,
      measureTexts: value.measureTexts,
      workBase: execution.workId ?? null,
      workId: value.workId,
      linkBase: execution.linkUrl ?? null,
      link: value.link,
      durationEntry: runningEntry?.id ?? null,
      duration: value.duration,
    })
  }
  // Voltou pelo Desfazer com medida: os campos começam nos valores dela
  // A medida do registro como estava ao abrir: a gravação do caminho (treino
  // ao vivo) pode tirá-la do servidor, e voltar o caminho tem que trazê-la
  const [openedMeasure] = useState(execution.measure)
  // Valores da medida digitados antes de sair: só se o painel abriu no
  // mesmo caminho em que foram digitados (são da medida dele)
  const [restoredTexts] = useState(() =>
    remembered?.measureTexts &&
    Object.keys(remembered.measureTexts).length > 0 &&
    remembered.measurePath === selection.path.join('/')
      ? remembered.measureTexts
      : undefined,
  )
  const measure = useMeasure(
    selection.path,
    props.measures,
    openedMeasure,
    restoredTexts,
  )
  // Só na tela até o Finalizar, como a descrição
  const [rememberedChoices] = useState(() => readTimerChoices(execution.id))
  const choices = useSelectionChoices(
    selection.path,
    props.selections,
    rememberedChoices,
    execution.selections,
  )
  function changeChoice(selectionId: string, optionIds: string[]) {
    choices.change(selectionId, optionIds)
    writeTimerChoices(execution.id, {
      ...choices.touched,
      [selectionId]: optionIds,
    })
  }
  const [mountedPathKey] = useState(serverPathKey)
  const targetFor = (path: string[], phaseValue: Phase | null) =>
    ({
      pathKey: path.join('/'),
      tags: pathToChoice(
        path,
        phaseApplies(path, tagsById) ? phaseValue : null,
      ),
      marked: workoutMarker(path, tagsById) !== null,
    }) satisfies WorkoutTarget
  const workout = useWorkoutSync(
    execution.workout ?? [],
    mountedPathKey,
    (exercises, tags) => props.onSaveWorkout(execution.id, exercises, tags),
  )
  const marker = workoutMarker(selection.path, tagsById)
  // Treino gravado + caminho sem treino: nada sai agora, o Finalizar remove
  const workoutWarning =
    marker === null && execution.workout
      ? `Finalizar com esse caminho vai remover o treino (${describeWorkout(execution.workout)}).`
      : undefined
  // Caminho novo: fase pela sugestão, campos da medida nova (vazios), o treino
  // segue o caminho
  function changePath(path: string[], also: Partial<Remembered> = {}) {
    const nextPhase = props.suggestPhase(path)
    setSelection({ path, legacyCount: 0 })
    setPhase(nextPhase)
    measure.changePath(path)
    workout.retarget(targetFor(path, nextPhase))
    remember({ path, phase: nextPhase, measureTexts: {}, ...also })
  }

  // Como no Registrar: a obra sobrescreve o caminho; o mesmo caminho não mexe
  // em nada; caminho padrão arquivado não preenche; "Nenhuma obra" mantém
  function chooseWork(id: string | null) {
    setWorkId(id)
    const chosen = props.works.find((w) => w.id === id)
    const next = chosen ? defaultPath(chosen, props.tags) : []
    if (
      next.length > 0 &&
      next.join('/') !== selection.path.join('/') &&
      isChoosablePath(next, tagsById)
    ) {
      changePath(next, { workId: id })
    } else {
      remember({ workId: id })
    }
  }

  const workoutBlocks =
    workout.status === 'saving' ||
    (workout.status === 'error' && marker !== null)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  // Pausar/Retomar esperando o servidor: sem isso, clique duplo mandaria
  // duas requisições. Os erros deles o App já trata (aviso no Layout)
  const [busy, setBusy] = useState(false)
  // Uma ação por vez: Pausar/Retomar e Finalizar não se sobrepõem. O estado (busy, submitting) só muda
  // na próxima renderização: dois cliques no mesmo instante passariam por ele, então a ref decide
  const working = busy || submitting
  const inFlight = useRef(false)
  // Depois de Pausar ou Retomar que deu certo, o botão que aparece fica travado por TOGGLE_GUARD_MS
  const [guarded, setGuarded] = useState(false)
  const guardTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(guardTimer.current), [])

  // Tempo das sessões já encerradas — derivado, igual à soma do Histórico
  const closedMs = entries
    .filter((entry) => entry.endedAt !== null)
    .reduce(
      (sum, entry) =>
        sum +
        (new Date(entry.endedAt ?? entry.startedAt).getTime() -
          new Date(entry.startedAt).getTime()),
      0,
    )
  // O "antes:" em segundos, somado como no Histórico (cada sessão arredondada)
  const closedSeconds = entries
    .filter((entry) => entry.endedAt !== null)
    .reduce(
      (sum, entry) =>
        sum +
        sessionSeconds(
          new Date(entry.endedAt ?? entry.startedAt).getTime() -
            new Date(entry.startedAt).getTime(),
        ),
      0,
    )
  const sessions = entries.length

  // A nota é da sessão em curso: a que está rodando, ou (pausado) a última sessão real, que já fechou. A
  // estimada nunca tem nota. Depois de Retomar a sessão é outra, e o campo recomeça vazio
  const sortedEntries = sortSessions(entries)
  const sessionNumbers = numberSessions(sortedEntries)
  const noteEntry =
    runningEntry ?? sortedEntries.filter((entry) => !entry.estimated).at(-1)
  const noteView = noteEntry
    ? props.notes.view(noteEntry.id, noteEntry.note)
    : null
  const noteBlock = useRef<HTMLDivElement>(null)
  const noteNumber = noteEntry
    ? (sessionNumbers.get(noteEntry.id) ?? null)
    : null
  // As outras sessões com texto, e as notas delas que não foram gravadas
  const othersSummary = notesSummary(
    sortedEntries.map((entry) =>
      entry.id === noteEntry?.id ? { ...entry, note: null } : entry,
    ),
  )
  const otherIds = sortedEntries
    .filter((entry) => !entry.estimated && entry.id !== noteEntry?.id)
    .map((entry) => entry.id)
  const unsavedOthers = mergeUnsaved(
    otherIds,
    props.notes.unsaved(otherIds),
    props.sessionChoices.unsaved(otherIds),
    (id) => sessionNumbers.get(id) ?? null,
  )
  const retryOther = (id: string) => {
    void props.notes.flush(id)
    void props.sessionChoices.flush(id)
  }
  // "Esta sessão": as seleções que valem no caminho GRAVADO (raiz e tags do registro, da raiz pra folha), que é
  // o que o servidor confere; o padrão é o registro como os campos dele estão agora (o que o Finalizar grava)
  const savedPath = execution.rootTagId
    ? [
        execution.rootTagId,
        ...[...execution.tagIds].sort(
          (a, b) =>
            (tagsById.get(a)?.level ?? 0) - (tagsById.get(b)?.level ?? 0),
        ),
      ]
    : []
  const ownSelectionIds = (noteEntry?.selections ?? []).map(
    (item) => item.selectionId,
  )
  const sessionOnPath = pathSelections(
    savedPath,
    props.selections,
    ownSelectionIds,
  )
  const sessionGeneral = generalSelections(props.selections, ownSelectionIds)
  const recordOnScreen = [...sessionOnPath, ...sessionGeneral].flatMap(
    (selectionItem) => {
      const optionIds = choices.valueOf(selectionItem)
      return optionIds.length > 0
        ? [{ selectionId: selectionItem.id, optionIds }]
        : []
    },
  )
  const pathChanged =
    selection.legacyCount === 0 && selection.path.join('/') !== serverPathKey
  const noteStatus = noteView
    ? noteView.status === 'saving'
      ? 'Salvando…'
      : noteView.status === 'saved' && noteView.savedAt !== null
        ? `Salva ${new Date(noteView.savedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
        : noteView.status === 'dirty'
          ? noteView.text.trim().length > 2000
            ? 'Não será salva'
            : 'Não salva'
          : ''
    : ''

  async function runTimerAction(action: () => Promise<unknown>) {
    if (working || guarded || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    let done: unknown
    try {
      done = await action()
    } finally {
      inFlight.current = false
      setBusy(false)
    }
    // Pausar devolve true e Retomar, o id da sessão nova; falhou: false / null (e nada trava)
    if (done) {
      setGuarded(true)
      window.clearTimeout(guardTimer.current)
      guardTimer.current = window.setTimeout(
        () => setGuarded(false),
        TOGGLE_GUARD_MS,
      )
    }
  }

  // Se falhar, o cronômetro continua rodando: nada parou ainda
  async function handleFinish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (workoutBlocks || working || inFlight.current) return
    // Exercício sem série não seria gravado: avisa em vez de descartar
    const empty =
      marker !== null && emptyExerciseError(workout.draft, props.exercises)
    if (empty) {
      setError(empty)
      return
    }
    // O caminho gravado mudou durante a sessão: a medida vai explícita
    const sent = measure.toSend(serverPathKey !== mountedPathKey)
    if ('error' in sent) {
      setError(sent.error)
      return
    }
    const url = link.trim()
    if (url !== '' && !LINK_PATTERN.test(url)) {
      setError(LINK_ERROR)
      return
    }
    // Obra e link só se mudaram em relação ao registro: uma tela velha não
    // sobrescreve o que mudou em outro aparelho
    const chosenWork = work?.id ?? null
    // "Durou": só com a sessão rodando (pausado, o fim já foi gravado no Pausar)
    let endedAt: string | null = null
    if (runningEntry) {
      const checked = sessionEnd(
        runningEntry.startedAt,
        duration,
        new Date().getTime(),
      )
      if ('error' in checked) {
        setError(checked.error)
        return
      }
      endedAt = checked.end
    }
    const changed: Partial<WorkLink> = {
      ...(chosenWork !== (execution.workId ?? null)
        ? { workId: chosenWork }
        : {}),
      ...((url || null) !== (execution.linkUrl ?? null)
        ? { linkUrl: url || null }
        : {}),
    }
    inFlight.current = true
    setSubmitting(true)
    try {
      await onFinish(
        execution.id,
        description,
        // Registro com mais de uma folha, sem mexer nas tags: não manda tags
        selection.legacyCount > 0
          ? {}
          : pathToChoice(selection.path, showPhase ? phase : null),
        sent.values,
        // A lista vai sempre: é o que está na tela, inclusive depois de a
        // gravação do caminho (treino ao vivo) ter tirado escolhas do servidor
        selection.legacyCount > 0 ? undefined : choices.optionIds,
        changed,
        endedAt,
      )
      // Gravado: a escolha da tela não tem mais o que guardar
      clearTimerMemory(execution.id)
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 401
          ? SESSION_ENDED
          : err instanceof ApiError && err.status === 400
            ? recordError(err.message)
            : 'Não foi possível finalizar. Tente de novo.',
      )
      return
    } finally {
      inFlight.current = false
      setSubmitting(false)
    }
    setError('')
  }

  const measureNote = work
    ? workMeasureNote(work, measure.measure, props.measures)
    : null
  const blocks: Record<FormField, ReactNode> = {
    obra: (
      <WorkField
        works={props.works}
        value={work?.id ?? null}
        onChange={chooseWork}
        tags={props.tags}
        measures={props.measures}
        taskId={execution.taskId}
        tasks={props.tasks}
      />
    ),
    link: (
      <LinkField
        value={link}
        onChange={(text) => {
          setLink(text)
          remember({ link: text })
        }}
        // Lido só na montagem: o registro (ou a memória) já tem link
        startOpen={link.trim() !== ''}
      />
    ),
    tags: (
      <TagFields
        tags={props.tags}
        value={selection.path}
        onChange={(path) => changePath(path)}
        keep={[
          ...(execution.rootTagId ? [execution.rootTagId] : []),
          ...execution.tagIds,
        ]}
        legacyCount={selection.legacyCount}
      />
    ),
    fase: showPhase && (
      <PhaseField
        value={phase}
        onChange={(next) => {
          setPhase(next)
          remember({ phase: next })
        }}
      />
    ),
    'selecoes-caminho': (
      <SelectionChoices
        selections={choices.onPath}
        valueOf={choices.valueOf}
        onChange={changeChoice}
        keptOptionIds={choices.keptOptionIds}
      />
    ),
    'selecoes-gerais': (
      <SelectionChoices
        selections={choices.general}
        valueOf={choices.valueOf}
        onChange={changeChoice}
        keptOptionIds={choices.keptOptionIds}
      />
    ),
    medida: (
      <>
        <MeasureFields
          measure={measure.measure}
          texts={measure.texts}
          onChange={(key, text) => {
            measure.change(key, text)
            remember({ measureTexts: { ...measure.texts, [key]: text } })
          }}
          keptKindIds={measure.keptKindIds}
          oldValues={measure.oldValues}
        />
        {measureNote && (
          <p
            data-work-field=""
            className="font-texto text-meta [overflow-wrap:anywhere] text-tinta-suave"
          >
            {measureNote}
          </p>
        )}
      </>
    ),
  }

  return (
    <div className="flex flex-col gap-4">
      <div
        className={`${cardClass} flex flex-col items-center gap-3 py-7 text-center`}
      >
        {runningEntry ? (
          <p className="inline-flex items-center gap-2 text-sm font-semibold text-andamento">
            <span className="h-2 w-2 animate-pulsa rounded-full bg-current" />
            Rodando
          </p>
        ) : (
          <p className="inline-flex items-center gap-2 text-sm font-semibold text-tinta-suave">
            <span className="h-2 w-2 rounded-full border-[1.5px] border-current" />
            Pausado
          </p>
        )}
        {/* Rodando: a sessão atual, andando. Pausado: o total até agora, parado */}
        <p className="font-dados text-[3.5rem] leading-none font-bold tracking-tight tabular-nums">
          {runningEntry ? (
            <ElapsedTime startedAt={runningEntry.startedAt} />
          ) : (
            formatClock(closedMs)
          )}
        </p>
        <p className="font-dados text-meta text-tinta-suave">
          {runningEntry
            ? closedMs > 0
              ? `Sessão ${sessions} · antes: ${formatSeconds(closedSeconds)}`
              : 'Primeira sessão'
            : `${sessions} ${sessions === 1 ? 'sessão' : 'sessões'} até agora`}
        </p>
        {/* Esqueceu o cronômetro? Leva pro Finalizar: pausar fecharia a sessão
            agora, e o "Durou" só vale pra sessão rodando */}
        {longSession && (
          <p
            data-long-warning=""
            role="status"
            className="font-texto text-sm font-semibold [overflow-wrap:anywhere] text-tinta"
          >
            {`Rodando há ${formatDuration(runningMs)}. Durou quanto? Informe em "Durou" e finalize, sem pausar.`}
          </p>
        )}
        <button
          type="button"
          onClick={() =>
            runTimerAction(async () => {
              const done = await (runningEntry
                ? onStop(runningEntry.id)
                : onResume(execution.id))
              // Pausar primeiro (o fim é a hora do clique) e só depois a nota e as escolhas, na sessão já fechada
              if (done && runningEntry) {
                void props.notes.flush(runningEntry.id)
                void props.sessionChoices.flush(runningEntry.id)
              }
              return done
            })
          }
          // aria-disabled e não disabled: o botão continua focável (um botão que vira disabled perde o
          // foco do teclado, que não volta); o bloqueio é o `if` do runTimerAction
          aria-disabled={working || guarded ? 'true' : undefined}
          className={`w-full ${secondaryButtonClass}`}
        >
          {runningEntry ? 'Pausar' : 'Retomar'}
        </button>
      </div>
      {noteEntry && noteView && (
        <div
          ref={noteBlock}
          data-session-note=""
          className="flex flex-col gap-2"
        >
          <NoteField
            key={noteEntry.id}
            label={
              noteNumber === null
                ? 'Nota da sessão'
                : `Nota da sessão ${noteNumber}`
            }
            value={noteView.text}
            onChange={(text) =>
              props.notes.change(noteEntry.id, noteEntry.note, text)
            }
            onBlur={() => void props.notes.flush(noteEntry.id)}
            clearing={noteView.saved !== null}
            rows={2}
            // Região de aviso sempre no lugar (o leitor de tela só anuncia o que muda nela), na linha do
            // contador: o estado aparece e some sem empurrar nada. "Some se sair da tela" fica na falha
            aside={
              <p
                role="status"
                data-note-status=""
                className="ml-auto font-dados text-meta text-tinta-suave"
              >
                {noteStatus}
              </p>
            }
          />
          {noteView.status === 'failed' && (
            <div className="flex flex-col items-start gap-2">
              <FormError>
                {`${noteView.error} Ela some se você sair desta tela.`}
              </FormError>
              <button
                type="button"
                onClick={() => {
                  void props.notes.flush(noteEntry.id)
                  noteBlock.current?.querySelector('textarea')?.focus()
                }}
                className={secondaryButtonClass}
              >
                Tentar de novo
              </button>
            </div>
          )}
          {othersSummary && (
            <p
              data-notes-others=""
              className="font-dados text-meta text-tinta-suave"
            >
              {othersSummary}
            </p>
          )}
          <UnsavedNotes items={unsavedOthers} onRetry={retryOther} />
        </div>
      )}
      {noteEntry && (
        <TimerSessionChoices
          key={noteEntry.id}
          entry={noteEntry}
          drafts={props.sessionChoices}
          record={recordOnScreen}
          onPath={sessionOnPath}
          general={sessionGeneral}
          selections={props.selections}
          tagsById={tagsById}
          pathChanged={pathChanged}
        />
      )}
      {/* O Finalizar fica fora do <form>, ligado por form=: o treino entra
          entre os campos e o botão sem ficar dentro do formulário */}
      <div className="flex flex-col gap-3">
        <form
          id={`finalizar-${execution.id}`}
          onSubmit={handleFinish}
          className="flex flex-col gap-3"
        >
          <label className="flex flex-col gap-1.5">
            <span className="text-sm text-tinta-suave">
              O que foi feito (opcional)
            </span>
            <textarea
              rows={2}
              value={description}
              onChange={(event) => {
                setDescription(event.target.value)
                remember({ description: event.target.value })
              }}
              className={textareaClass}
            />
          </label>
          {FORM_FIELD_ORDER.map((field) => (
            <Fragment key={field}>{blocks[field]}</Fragment>
          ))}
          {runningEntry && (
            <DurationField
              // Outra sessão (Pausar e Retomar): campo novo
              key={runningEntry.id}
              value={duration}
              onChange={(text) => {
                setDurationOf({ entryId: runningEntry.id, text })
                remember({ duration: text })
              }}
              startedAt={runningEntry.startedAt}
              now={now}
              forceOpen={longSession}
            />
          )}
          <MeasureWarning text={measure.warning} />
          <MeasureWarning text={workoutWarning} />
        </form>
        {marker !== null && (
          <WorkoutSection
            draft={workout.draft}
            exercises={props.exercises}
            recentIds={props.recentExerciseIds(marker)}
            markerName={tagsById.get(marker)?.name ?? ''}
            live={{
              status: workout.status,
              error: workout.error,
              savedExercises: workout.savedExercises,
              onRetry: workout.retry,
            }}
            onChange={(next) =>
              workout.update(next, targetFor(selection.path, phase))
            }
            onCreateExercise={props.onCreateExercise}
          />
        )}
        <button
          type="submit"
          form={`finalizar-${execution.id}`}
          disabled={working || workoutBlocks}
          className={`w-full ${primaryButtonClass}`}
        >
          Finalizar
        </button>
        {workoutBlocks && (
          <p className="text-center text-sm text-tinta-suave">
            {workout.status === 'saving'
              ? 'Salvando o treino…'
              : 'Salve o treino antes de finalizar.'}
          </p>
        )}
        {error && <FormError>{error}</FormError>}
      </div>
    </div>
  )
}

export default TimerPanel
