import {
  Fragment,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { ApiError } from '../api/client'
import { fromDatetimeLocalValue, toDatetimeLocalValue } from '../dates'
import {
  clearDraft,
  draftKeys,
  isChoices,
  isPhase,
  isText,
  isTexts,
  isWorkout,
  readDraft,
  useDraftSync,
} from '../formDrafts'
import {
  applicableMeasure,
  valuesToTexts,
  type MeasureTexts,
} from '../measures'
import {
  FORM_FIELD_ORDER,
  removalWarning,
  type FormField,
  type SelectionChoiceMap,
} from '../selections'
import {
  fieldClass,
  primaryButtonClass,
  secondaryButtonClass,
  textareaClass,
} from '../styles'
import { phaseApplies } from '../phases'
import { executionSelection, indexTags, pathToChoice } from '../tags'
import { pathWarningWithSessions, sessionLosses } from '../sessionSelections'
import { isChoosablePath } from '../timerMemory'
import type {
  CompletedExecution,
  ExecutionChanges,
  ExecutionSelection,
  Measure,
  Phase,
  Selection,
  Tag,
  WorkoutCatalog,
  WorkoutExercise,
  WorkPicker,
} from '../types'
import { DURATION_ERROR, durationText, parseDuration } from '../numbers'
import { useMeasure } from '../useMeasure'
import { useSelectionChoices } from '../useSelectionChoices'
import { describeWorkout, emptyExerciseError, workoutMarker } from '../workouts'
import {
  LINK_ERROR,
  LINK_PATTERN,
  recordError,
  workMeasureNote,
} from '../works'
import DraftNotice from './DraftNotice'
import EstimateField from './EstimateField'
import FormError from './FormError'
import LinkField from './LinkField'
import MeasureFields, { MeasureWarning } from './MeasureFields'
import PhaseField from './PhaseField'
import SelectionChoices from './SelectionChoices'
import TagFields from './TagFields'
import WorkField from './WorkField'
import WorkoutSection from './WorkoutSection'

type EditProps = {
  execution: CompletedExecution
  tags: Tag[]
  measures: Measure[]
  selections: Selection[]
  estimateSeconds: number | null // a estimativa que o registro já tem
  workoutCatalog: WorkoutCatalog
  workPicker: WorkPicker
  // As escolhas próprias de cada sessão do registro: trocar o caminho apaga as que deixam de valer
  sessionSelections?: ExecutionSelection[][]
  onSubmit: (changes: ExecutionChanges) => Promise<unknown>
  // Fecha sem gravar (o formulário com treino é longo: o lápis que abriu
  // fica lá em cima)
  onCancel: () => void
}

// O que fica guardado do lápis (N3): tudo o que se mexe aqui, inclusive o
// treino ainda não salvo. path null = registro antigo com mais de uma folha,
// tags intocadas
type EditDraft = {
  description: string
  completedAt: string
  minutes: string
  path: string[] | null
  phase: Phase | null
  measureTexts: MeasureTexts
  workout: WorkoutExercise[]
  choices?: SelectionChoiceMap // só o tocado; ausente em rascunho de antes do S5c
  workId?: string | null // ausentes em rascunho de antes do O4c
  link?: string
}

const filledTexts = (texts: MeasureTexts) =>
  Object.fromEntries(
    Object.entries(texts).filter(([, text]) => text.trim() !== ''),
  )

// O "descartar" do rascunho remonta a edição intocada; o Cancelar (descartar
// a edição) também apaga o rascunho
function ExecutionEditForm(props: EditProps) {
  const [generation, setGeneration] = useState(0)
  const key = draftKeys.editar(props.execution.id)
  return (
    <EditForm
      key={generation}
      {...props}
      onCancel={() => {
        clearDraft(key)
        props.onCancel()
      }}
      onDiscard={() => {
        clearDraft(key)
        setGeneration((n) => n + 1)
      }}
    />
  )
}

function EditForm(props: EditProps & { onDiscard: () => void }) {
  const { execution } = props
  const byId = indexTags(props.tags)
  const draftKey = draftKeys.editar(execution.id)
  // Tudo que o registro já tem continua escolhível, mesmo arquivado
  const keep = [
    ...(execution.rootTagId ? [execution.rootTagId] : []),
    ...execution.tagIds,
  ]
  const initialMinutes =
    props.estimateSeconds === null ? '' : durationText(props.estimateSeconds)
  // Como o formulário abre sem rascunho (o registro como está gravado)
  const [pristine] = useState<EditDraft>(() => {
    const selected = executionSelection(execution, byId)
    const recorded = execution.measure
    return {
      description: execution.description ?? '',
      completedAt: toDatetimeLocalValue(execution.completedAt),
      minutes: initialMinutes,
      path: selected.legacyCount > 0 ? null : selected.path,
      phase: execution.phase,
      measureTexts:
        recorded &&
        applicableMeasure(selected.path, props.measures, recorded.measureId)
          ?.id === recorded.measureId
          ? filledTexts(valuesToTexts(recorded.values))
          : {},
      workout: execution.workout ?? [],
      choices: {},
      workId: execution.workId ?? null,
      link: execution.linkUrl ?? '',
    }
  })
  // O que ficou digitado antes (ir às tags e voltar, por exemplo); cada parte
  // conferida: com lixo, o rascunho inteiro é ignorado
  const [restored] = useState<EditDraft | null>(() => {
    const d = readDraft(draftKey)
    if (
      !d ||
      !isText(d.description) ||
      !isText(d.completedAt) ||
      !isText(d.minutes) ||
      !(
        d.path === null ||
        (Array.isArray(d.path) &&
          d.path.every(isText) &&
          isChoosablePath(d.path, byId, keep))
      ) ||
      !isPhase(d.phase) ||
      !isTexts(d.measureTexts) ||
      !isWorkout(d.workout) ||
      !(d.choices === undefined || isChoices(d.choices)) ||
      !(d.workId === undefined || d.workId === null || isText(d.workId)) ||
      !(d.link === undefined || isText(d.link)) ||
      !d.workout.every((item) =>
        props.workoutCatalog.exercises.some((x) => x.id === item.exerciseId),
      )
    ) {
      return null
    }
    return d as EditDraft
  })
  const [description, setDescription] = useState(
    restored?.description ?? pristine.description,
  )
  const [completedAt, setCompletedAt] = useState(
    restored?.completedAt ?? pristine.completedAt,
  )
  const [minutes, setMinutes] = useState(restored?.minutes ?? initialMinutes)
  // Obra do rascunho que sumiu: a do registro
  const [workId, setWorkId] = useState(() =>
    typeof restored?.workId === 'string' &&
    props.workPicker.works.some((w) => w.id === restored.workId)
      ? restored.workId
      : restored?.workId === null
        ? null
        : (pristine.workId ?? null),
  )
  const work = props.workPicker.works.find((w) => w.id === workId) ?? null
  const [link, setLink] = useState(restored?.link ?? pristine.link ?? '')
  // A obra gravada fora da lista carregada (criada em outro aparelho depois
  // de a página abrir): busca as obras uma vez, só nesse caso
  const [workLoad, setWorkLoad] = useState<'nada' | 'buscando' | 'feito'>(() =>
    execution.workId &&
    !props.workPicker.works.some((w) => w.id === execution.workId)
      ? 'buscando'
      : 'nada',
  )
  useEffect(() => {
    if (workLoad !== 'buscando') return
    let live = true
    void props.workPicker.refresh().then(() => {
      if (live) setWorkLoad('feito')
    })
    return () => {
      live = false
    }
    // só na abertura do lápis
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [selection, setSelection] = useState(() =>
    restored?.path
      ? { path: restored.path, legacyCount: 0 }
      : executionSelection(execution, byId),
  )
  const [phase, setPhase] = useState(
    restored ? restored.phase : execution.phase,
  )
  const showPhase = phaseApplies(selection.path, byId)
  // Começa nos valores do próprio registro (não é sugestão), ou no rascunho
  const measure = useMeasure(
    selection.path,
    props.measures,
    execution.measure,
    restored?.measureTexts,
  )
  const choices = useSelectionChoices(
    selection.path,
    props.selections,
    restored?.choices,
    execution.selections,
    false,
  )
  // Treino: rascunho na tela, vai só no Salvar
  const [draft, setDraft] = useState<WorkoutExercise[]>(
    restored?.workout ?? execution.workout ?? [],
  )
  useDraftSync(
    draftKey,
    {
      description,
      completedAt,
      minutes,
      path: selection.legacyCount > 0 ? null : selection.path,
      phase,
      measureTexts: filledTexts(measure.texts),
      workout: draft,
      choices: choices.touched,
      workId,
      link,
    } satisfies EditDraft,
    pristine,
  )
  const [originalPathKey] = useState(() =>
    executionSelection(execution, byId).path.join('/'),
  )
  const marker = workoutMarker(selection.path, byId)
  const workoutWarning =
    marker === null && execution.workout
      ? `Salvar com esse caminho vai remover o treino (${describeWorkout(execution.workout)}).`
      : undefined
  const selectionWarning =
    selection.legacyCount > 0
      ? undefined
      : pathWarningWithSessions(
          removalWarning(choices.hidden, choices.touched, props.selections),
          sessionLosses(
            props.sessionSelections ?? [],
            selection.path,
            props.selections,
          ),
        )
  const [error, setError] = useState('')

  // Outro projeto: "Sem fase", sem chutar o passado com dado de hoje. De
  // volta ao projeto do registro, a fase dele volta junto
  function changePath(path: string[]) {
    const original = executionSelection(execution, byId).path
    setSelection({ path, legacyCount: 0 })
    setPhase(path.at(-1) === original.at(-1) ? execution.phase : null)
    measure.changePath(path)
  }
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const estimate = parseDuration(minutes)
    if (estimate === null) {
      setError(DURATION_ERROR)
      return
    }
    const sent = measure.toSend()
    if ('error' in sent) {
      setError(sent.error)
      return
    }
    const url = link.trim()
    if (url !== '' && !LINK_PATTERN.test(url)) {
      setError(LINK_ERROR)
      return
    }
    const empty =
      marker !== null &&
      emptyExerciseError(draft, props.workoutCatalog.exercises)
    if (empty) {
      setError(empty)
      return
    }
    // Só vai se mexeu, ou se o caminho mudou pra outro com treino: sem ele,
    // a marcadora antiga sai do caminho e o servidor apagaria o treino
    const sendWorkout =
      marker !== null &&
      (JSON.stringify(draft) !== JSON.stringify(execution.workout ?? []) ||
        selection.path.join('/') !== originalPathKey)
    // Só vai se mexeu numa seleção: com o caminho trocado, o servidor já tira
    // o que saiu dele. A lista substitui tudo, então registro antigo com mais
    // de uma folha leva junto as que a tela não mostra
    const selectionOptionIds =
      Object.keys(choices.touched).length > 0
        ? [
            ...choices.optionIds,
            ...(selection.legacyCount > 0
              ? choices.hidden.flatMap((item) => item.optionIds)
              : []),
          ]
        : undefined
    setSubmitting(true)
    try {
      await props.onSubmit({
        description: description.trim(),
        // Sem mexer, o gravado exato: o campo não tem segundos, e reler o texto
        // zeraria os do "Quando" (e moveria a estimativa junto)
        completedAt:
          completedAt === pristine.completedAt
            ? execution.completedAt
            : fromDatetimeLocalValue(completedAt),
        // Registro antigo com mais de uma folha, sem mexer nas tags: não
        // manda tags, e o servidor mantém as que estavam
        ...(selection.legacyCount > 0
          ? {}
          : pathToChoice(selection.path, showPhase ? phase : null)),
        // Sem mexer, não vai: o servidor mantém e move junto com o "Quando"
        ...(minutes === initialMinutes
          ? {}
          : { estimatedSeconds: estimate === '' ? null : estimate }),
        // Idem: sem mexer (nem no caminho), o servidor mantém a medida
        ...(sent.values ? { measureValues: sent.values } : {}),
        ...(sendWorkout ? { workout: draft } : {}),
        ...(selectionOptionIds ? { selectionOptionIds } : {}),
        // Só se mudaram em relação ao registro (null limpa): a obra escolhida
        // aqui não mexe no caminho, é correção do passado
        ...(workId !== (execution.workId ?? null) ? { workId } : {}),
        ...((url || null) !== (execution.linkUrl ?? null)
          ? { linkUrl: url || null }
          : {}),
      })
      clearDraft(draftKey)
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 400
          ? recordError(err.message)
          : 'Não foi possível salvar. Tente de novo.',
      )
      return
    } finally {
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
        works={props.workPicker.works}
        value={workId}
        onChange={setWorkId}
        tags={props.tags}
        measures={props.measures}
        taskId={execution.taskId}
        tasks={props.workPicker.tasks}
        missing={
          workLoad === 'buscando'
            ? 'Carregando a obra…'
            : 'Obra deste registro (não carregou)'
        }
      />
    ),
    link: (
      <LinkField
        value={link}
        onChange={setLink}
        // Lido só na montagem: o registro (ou o rascunho) já tem link
        startOpen={link.trim() !== ''}
      />
    ),
    tags: (
      <TagFields
        tags={props.tags}
        value={selection.path}
        onChange={changePath}
        // Tudo que o registro já tem continua escolhível, mesmo arquivado
        keep={keep}
        legacyCount={selection.legacyCount}
      />
    ),
    fase: showPhase && <PhaseField value={phase} onChange={setPhase} />,
    'selecoes-caminho': (
      <SelectionChoices
        selections={choices.onPath}
        valueOf={choices.valueOf}
        onChange={choices.change}
        keptOptionIds={choices.keptOptionIds}
      />
    ),
    'selecoes-gerais': (
      <SelectionChoices
        selections={choices.general}
        valueOf={choices.valueOf}
        onChange={choices.change}
        keptOptionIds={choices.keptOptionIds}
      />
    ),
    medida: (
      <>
        <MeasureFields
          measure={measure.measure}
          texts={measure.texts}
          onChange={measure.change}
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
    <div className="mt-3 flex flex-col gap-2">
      {restored && <DraftNotice onDiscard={props.onDiscard} />}
      {/* Sempre empilhado: o form vive dentro de um cartão, e na linha única
          (antes, a partir de sm) os campos de data não encolhiam e empurravam
          o Salvar pra fora do cartão. O Salvar fica fora do <form>, ligado
          por form=: o treino (que tem formulários próprios) entra entre os
          campos e o botão */}
      <div className="flex flex-col gap-3">
        <form
          id={`editar-${execution.id}`}
          onSubmit={handleSubmit}
          className="flex flex-col gap-3"
        >
          <label className="flex flex-col gap-1.5">
            <span className="text-sm text-tinta-suave">
              O que foi feito (opcional)
            </span>
            <textarea
              rows={2}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              className={textareaClass}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm text-tinta-suave">Quando</span>
            <input
              type="datetime-local"
              value={completedAt}
              onChange={(event) => setCompletedAt(event.target.value)}
              required
              className={fieldClass}
            />
          </label>
          <EstimateField value={minutes} onChange={setMinutes} />
          {FORM_FIELD_ORDER.map((field) => (
            <Fragment key={field}>{blocks[field]}</Fragment>
          ))}
          <MeasureWarning text={measure.warning} />
          <MeasureWarning text={selectionWarning} />
          <MeasureWarning text={workoutWarning} />
        </form>
        {marker !== null && (
          <WorkoutSection
            draft={draft}
            exercises={props.workoutCatalog.exercises}
            recentIds={props.workoutCatalog.recentIds(marker)}
            markerName={byId.get(marker)?.name ?? ''}
            onChange={setDraft}
            onCreateExercise={props.workoutCatalog.create}
          />
        )}
        {/* Cancelar + Salvar lado a lado, como no formulário de tarefa */}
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
            form={`editar-${execution.id}`}
            disabled={submitting}
            className={`flex-1 ${primaryButtonClass}`}
          >
            Salvar
          </button>
        </div>
      </div>
      {error && <FormError>{error}</FormError>}
    </div>
  )
}

export default ExecutionEditForm
