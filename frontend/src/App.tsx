import { useEffect, useRef, useState } from 'react'
import { Route, Routes } from 'react-router'
import { ApiError, SESSION_ENDED } from './api/client'
import * as executionsApi from './api/executions'
import * as exercisesApi from './api/exercises'
import * as measuresApi from './api/measures'
import * as selectionsApi from './api/selections'
import * as tagsApi from './api/tags'
import * as tasksApi from './api/tasks'
import * as timeEntriesApi from './api/timeEntries'
import * as worksApi from './api/works'
import ExecutePage from './pages/ExecutePage'
import HistoricoPage from './pages/HistoricoPage'
import AtividadePage from './pages/AtividadePage'
import Layout from './pages/Layout'
import PainelPage from './pages/PainelPage'
import TagsPage from './pages/TagsPage'
import TaskListPage from './pages/TaskListPage'
import type {
  ExecutionChanges,
  ExecutionSelection,
  Exercise,
  ExerciseActions,
  LoadStatus,
  Measure,
  MeasureActions,
  MeasureValue,
  NewTask,
  SavedExecution,
  Selection,
  SelectionActions,
  StartDraft,
  Tag,
  TagChoice,
  Task,
  TaskExecution,
  TimeEntry,
  Work,
  WorkActions,
  WorkLink,
  WorkoutCatalog,
  WorkoutExercise,
  WorkPicker,
} from './types'
import { indexTags } from './tags'
import { writeTimerChoices } from './timerMemory'
import { timerErrorMessage } from './timerErrors'
import { recordError } from './works'
import { recentExerciseIds } from './workouts'

// 409: o banco recusou por conflito com um estado que essa página não
// conhece (ex.: algo iniciado em outro aparelho depois que ela carregou)
function isConflict(error: unknown) {
  return error instanceof ApiError && error.status === 409
}

function App(props: { onLogout: () => Promise<void> }) {
  const [tasks, setTasks] = useState<Task[]>([])
  const [status, setStatus] = useState<LoadStatus>('loading')
  // Mudar esse número faz o useEffect rodar de novo (botão "Tentar de novo")
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [executions, setExecutions] = useState<TaskExecution[]>([])
  const [timeEntries, setTimeEntries] = useState<TimeEntry[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [measures, setMeasures] = useState<Measure[]>([])
  const [exercises, setExercises] = useState<Exercise[]>([])
  const [selections, setSelections] = useState<Selection[]>([])
  const [works, setWorks] = useState<Work[]>([])

  useEffect(() => {
    let ignore = false
    // Saem todas juntas; se qualquer uma falhar, o carregamento todo falha
    Promise.all([
      tasksApi.listTasks(),
      executionsApi.listExecutions(),
      timeEntriesApi.listTimeEntries(),
      tagsApi.listTags(),
      measuresApi.listMeasures(),
      exercisesApi.listExercises(),
      selectionsApi.listSelections(),
      worksApi.listWorks(),
    ])
      .then(
        ([
          taskList,
          executionList,
          timeEntryList,
          tagList,
          measureList,
          exerciseList,
          selectionList,
          workList,
        ]) => {
          if (ignore) return
          setTasks(taskList)
          setExecutions(executionList)
          setTimeEntries(timeEntryList)
          setTags(tagList)
          setMeasures(measureList)
          setExercises(exerciseList)
          setSelections(selectionList)
          setWorks(workList)
          setStatus('ready')
        },
      )
      .catch((error) => {
        if (ignore) return
        console.error(error)
        setStatus('error')
      })
    return () => {
      ignore = true
    }
  }, [loadAttempt])

  function retryLoad() {
    setStatus('loading')
    setLoadAttempt((attempt) => attempt + 1)
  }

  // Devolve o id: a ExecutePage usa isso pra ir direto ao passo de registrar.
  // Se o servidor recusar, o erro sobe pro TaskForm, que mostra a mensagem.
  async function addTask(newTask: NewTask): Promise<string> {
    const task = await tasksApi.createTask(newTask)
    setTasks((current) => [...current, task])
    return task.id
  }

  function replaceTask(updated: Task) {
    setTasks((current) =>
      current.map((task) => (task.id === updated.id ? updated : task)),
    )
  }

  function replaceTimeEntry(updated: TimeEntry) {
    setTimeEntries((current) =>
      current.map((entry) => (entry.id === updated.id ? updated : entry)),
    )
  }

  // A resposta de gravar traz a execução e as sessões dela como ficaram no
  // servidor: as sessões daquela execução são trocadas pelas da resposta
  function keepSaved(saved: SavedExecution) {
    const { timeEntries: entries, ...execution } = saved
    setExecutions((current) =>
      current.some((e) => e.id === execution.id)
        ? current.map((e) => (e.id === execution.id ? execution : e))
        : [...current, execution],
    )
    setTimeEntries((current) => [
      ...current.filter((entry) => entry.taskExecutionId !== execution.id),
      ...entries,
    ])
  }

  // Treino ao vivo: troca só a execução. As sessões da resposta podem ser de
  // antes de um Pausar que respondeu primeiro (pedidos independentes)
  function keepExecution(saved: SavedExecution) {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { timeEntries: _entries, ...execution } = saved
    setExecutions((current) =>
      current.map((e) => (e.id === execution.id ? execution : e)),
    )
  }

  // Erro sobe pro TimerPanel (mostra "Não salvo" + Tentar de novo). Caminho
  // ainda não gravado: vai junto, com a descrição JÁ gravada
  async function saveWorkout(
    executionId: string,
    workout: WorkoutExercise[],
    tags: TagChoice | null,
  ) {
    const saved = executions.find((e) => e.id === executionId)
    keepExecution(
      tags
        ? await executionsApi.saveWorkoutWithPath(
            executionId,
            saved?.description ?? null,
            tags,
            workout,
          )
        : await executionsApi.saveWorkout(executionId, workout),
    )
  }

  // Erro sobe pro ExecutionForm, que mostra a mensagem
  async function addExecution(
    taskId: string,
    description: string,
    completedAt: string,
    tags: TagChoice,
    estimatedSeconds: number | null,
    measureValues: MeasureValue[],
    selectionOptionIds: string[],
    link: WorkLink,
  ) {
    keepSaved(
      await executionsApi.createExecution(
        taskId,
        description,
        completedAt,
        tags,
        estimatedSeconds,
        measureValues,
        selectionOptionIds,
        link,
      ),
    )
  }

  // Erro sobe pro ExecutionEditForm, que mostra a mensagem
  async function editExecution(id: string, changes: ExecutionChanges) {
    keepSaved(await executionsApi.editExecution(id, changes))
  }

  // Devolve o id da execução criada, ou null se recusar (nenhum caso deveria
  // acontecer se a UI usar "Retomar" no lugar certo, mas a função não confia
  // só nisso — protege as duas invariantes sozinha)
  async function startTimer(
    taskId: string,
    draft?: StartDraft,
  ): Promise<string | null> {
    const anyRunning = timeEntries.some((entry) => entry.endedAt === null)
    // Resposta instantânea; quem garante de verdade é o índice do banco (409)
    if (anyRunning) return null // só um cronômetro por vez

    const alreadyOpenForTask = executions.some(
      (execution) =>
        execution.taskId === taskId && execution.completedAt === null,
    )
    if (alreadyOpenForTask) return null // já tem execução aberta — usar resumeTimer

    let execution: SavedExecution
    try {
      execution = await executionsApi.startExecution(taskId, draft)
    } catch (error) {
      console.error(error)
      // 400: o servidor recusou o caminho do rascunho com motivo (ex.: tag
      // arquivada em outra aba)
      setSaveError(
        isConflict(error)
          ? 'Essa tarefa já está em andamento em outro lugar. Recarregue a página.'
          : error instanceof ApiError && error.status === 400
            ? recordError(error.message)
            : 'Não foi possível iniciar o cronômetro. Tente de novo.',
      )
      return null
    }
    // Antes do estado: o painel lê ao montar
    if (draft) writeTimerChoices(execution.id, draft.touchedChoices)
    // A execução já existe no servidor: entra no estado mesmo se a sessão
    // falhar abaixo (fica aberta como "Pausado", com "Retomar" disponível)
    keepSaved(execution)
    try {
      const entry = await timeEntriesApi.startTimeEntry(execution.id)
      setTimeEntries((current) => [...current, entry])
    } catch (error) {
      console.error(error)
      setSaveError(
        isConflict(error)
          ? 'Já existe um cronômetro rodando (talvez em outro aparelho). A execução ficou aberta como pausada. Recarregue a página.'
          : 'O cronômetro não iniciou. A execução ficou aberta como pausada: use "Retomar".',
      )
    }
    return execution.id
  }

  // true = pausou (a tela trava o Retomar por um instante); false = nada mudou
  async function stopTimer(timeEntryId: string): Promise<boolean> {
    const entry = timeEntries.find((e) => e.id === timeEntryId)
    if (!entry) return false
    try {
      replaceTimeEntry(await timeEntriesApi.stopTimeEntry(entry))
      return true
    } catch (error) {
      console.error(error)
      // 400: o servidor diz o motivo (ex.: fim no futuro, relógio do aparelho)
      setSaveError(
        error instanceof ApiError && error.status === 401
          ? SESSION_ENDED
          : error instanceof ApiError && error.status === 400
            ? `Não foi possível pausar: ${error.message} O cronômetro continua rodando.`
            : 'Não foi possível pausar. O cronômetro continua rodando.',
      )
      return false
    }
  }

  // Cria um novo time_entry pra mesma execução — nunca reabre um já
  // finalizado (voltar endedAt pra null seria dado estranho)
  async function resumeTimer(taskExecutionId: string): Promise<string | null> {
    const anyRunning = timeEntries.some((entry) => entry.endedAt === null)
    // Mesma invariante global do startTimer — mas avisando: recusar em
    // silêncio parecia botão quebrado
    if (anyRunning) {
      setSaveError(
        'Já tem um cronômetro rodando em outra tarefa. Pause ou finalize ele antes de retomar este.',
      )
      return null
    }

    try {
      const entry = await timeEntriesApi.startTimeEntry(taskExecutionId)
      setTimeEntries((current) => [...current, entry])
      return entry.id
    } catch (error) {
      console.error(error)
      setSaveError(
        isConflict(error)
          ? 'Já existe um cronômetro rodando (talvez em outro aparelho). Recarregue a página.'
          : ((error instanceof ApiError && error.status === 400
              ? timerErrorMessage(error.message)
              : null) ?? 'Não foi possível retomar. Tente de novo.'),
      )
      return null
    }
  }

  // Servidor primeiro: se falhar, o erro sobe pro TimerPanel e o cronômetro
  // continua rodando. O servidor fecha a sessão rodando com o mesmo
  // completedAt, na mesma transação, e devolve as sessões já fechadas
  async function finishExecution(
    executionId: string,
    description: string,
    tags: Partial<TagChoice>,
    measureValues: MeasureValue[] | undefined,
    selectionOptionIds: string[] | undefined,
    link: Partial<WorkLink>,
    endedAt: string | null,
  ) {
    keepSaved(
      await executionsApi.finishExecution(
        executionId,
        description,
        tags,
        measureValues,
        selectionOptionIds,
        link,
        endedAt,
      ),
    )
  }

  // "Desfazer" é um botão solto, sem formulário: o erro vai pro Layout
  async function undoFinishExecution(
    executionId: string,
    previousDescription: string | null,
    previousTags: TagChoice,
    previousMeasureValues: MeasureValue[],
    previousWorkout: WorkoutExercise[],
    previousSelectionOptionIds: string[],
    previousLink: Partial<WorkLink>,
    resumeEntryId: string | null,
  ) {
    try {
      keepSaved(
        await executionsApi.reopenExecution(
          executionId,
          previousDescription,
          previousTags,
          previousMeasureValues,
          previousWorkout,
          previousSelectionOptionIds,
          previousLink,
        ),
      )
    } catch (error) {
      console.error(error)
      // A frase do link é a mesma do Registrar; a da obra, própria (não há o
      // que escolher no Desfazer)
      setSaveError(
        !(error instanceof ApiError && error.status === 400)
          ? 'Não foi possível desfazer. A execução continua finalizada.'
          : error.message === 'Obra não encontrada'
            ? 'Não foi possível desfazer: a obra de antes não existe mais. A execução continua finalizada.'
            : `Não foi possível desfazer: ${recordError(error.message)} A execução continua finalizada.`,
      )
      return
    }
    // Depois da execução, nunca antes: o servidor só reabre sessão de
    // execução aberta
    const entry = timeEntries.find((e) => e.id === resumeEntryId)
    if (!entry) return
    try {
      replaceTimeEntry(await timeEntriesApi.reopenTimeEntry(entry))
    } catch (error) {
      console.error(error)
      setSaveError(
        'A execução foi reaberta, mas o cronômetro ficou pausado: use "Retomar".',
      )
    }
  }

  // Erro sobe pro TimeEntryEditForm, que mostra a mensagem
  async function editTimeEntry(
    id: string,
    changes: { startedAt: string; endedAt: string },
  ) {
    replaceTimeEntry(await timeEntriesApi.editTimeEntry(id, changes))
  }

  // A nota do cronômetro troca SÓ a nota da sessão que já está no estado: a resposta de um PATCH que chega
  // depois de um Pausar não pode desfazê-lo (a resposta traz a sessão como estava na hora do pedido)
  function keepSessionNote(id: string, note: string | null) {
    setTimeEntries((current) =>
      current.map((entry) => (entry.id === id ? { ...entry, note } : entry)),
    )
  }

  async function saveSessionNote(id: string, note: string | null) {
    const updated = await timeEntriesApi.saveTimeEntryNote(id, note)
    keepSessionNote(id, updated.note)
  }

  // Erro sobe pro TimeEntryEditForm. A resposta traz a sessão inteira: a frase e o texto do Histórico
  // saem dela, sem recarregar
  async function saveTimeEntryNote(id: string, note: string | null) {
    replaceTimeEntry(await timeEntriesApi.saveTimeEntryNote(id, note))
  }

  // As escolhas do cronômetro reafirmadas no estado (só o campo selections), depois de gravadas: uma resposta
  // de Pausar ou Finalizar que chegou depois pode ter trazido as de antes
  function keepSessionSelections(id: string, selections: ExecutionSelection[]) {
    setTimeEntries((current) =>
      current.map((entry) =>
        entry.id === id ? { ...entry, selections } : entry,
      ),
    )
  }

  // Escolhas próprias da sessão (erro sobe pro TimeEntryEditForm). Troca SÓ o campo selections da sessão
  // que já está no estado, como a nota do cronômetro: a resposta atrasada não pode desfazer um Pausar
  async function saveTimeEntrySelections(id: string, optionIds: string[]) {
    const updated = await timeEntriesApi.saveTimeEntrySelections(id, optionIds)
    setTimeEntries((current) =>
      current.map((entry) =>
        entry.id === id ? { ...entry, selections: updated.selections } : entry,
      ),
    )
  }

  // O erro sobe pro ExecutionHistory, que mostra a mensagem na linha da sessão. A resposta traz as
  // sessões que sobraram do registro: as dele são trocadas pelas dela
  async function deleteTimeEntry(id: string) {
    const { taskExecutionId, timeEntries: left } =
      await timeEntriesApi.deleteTimeEntry(id)
    setTimeEntries((current) => [
      ...current.filter((entry) => entry.taskExecutionId !== taskExecutionId),
      ...left,
    ])
  }

  // Mesmo caminho do addTask: o erro sobe pro TaskForm de edição
  async function editTask(id: string, changes: NewTask) {
    replaceTask(await tasksApi.editTask(id, changes))
  }

  // Arquivar/Reativar são botões, sem formulário pra mostrar erro — o aviso
  // fica no Layout
  async function archiveTask(id: string) {
    try {
      replaceTask(await tasksApi.archiveTask(id))
    } catch (error) {
      console.error(error)
      setSaveError('Não foi possível arquivar a tarefa. Tente de novo.')
    }
  }

  async function reactivateTask(id: string) {
    try {
      replaceTask(await tasksApi.reactivateTask(id))
    } catch (error) {
      console.error(error)
      setSaveError('Não foi possível reativar a tarefa. Tente de novo.')
    }
  }

  // Só os campos de Tag (a resposta do PATCH traz archivedDescendants junto)
  function replaceTag(updated: Tag) {
    const tag: Tag = {
      id: updated.id,
      name: updated.name,
      parentId: updated.parentId,
      level: updated.level,
      active: updated.active,
      tracksPhase: updated.tracksPhase,
      tracksWorkout: updated.tracksWorkout,
    }
    setTags((current) => current.map((t) => (t.id === tag.id ? tag : t)))
  }

  // Botões soltos (arquivar, reativar, apagar): o erro vai pro Layout, com
  // o motivo do servidor quando houver
  function tagError(error: unknown, fallback: string) {
    console.error(error)
    setSaveError(error instanceof ApiError ? error.message : fallback)
  }

  // Criar e renomear: o erro sobe pro TagForm, que mostra o motivo
  async function addTag(name: string, parentId: string | null) {
    const tag = await tagsApi.createTag(name, parentId)
    setTags((current) => [...current, tag])
  }

  async function renameTag(id: string, name: string) {
    replaceTag(await tagsApi.renameTag(id, name))
  }

  async function archiveTag(id: string) {
    try {
      const updated = await tagsApi.archiveTag(id)
      // A cascata vem pronta do servidor: arquiva a subárvore aqui também
      const archived = new Set([id, ...updated.archivedDescendants])
      setTags((current) =>
        current.map((tag) =>
          archived.has(tag.id) ? { ...tag, active: false } : tag,
        ),
      )
      refreshWorks()
    } catch (error) {
      tagError(error, 'Não foi possível arquivar a tag. Tente de novo.')
    }
  }

  async function reactivateTag(id: string) {
    try {
      replaceTag(await tagsApi.reactivateTag(id))
      refreshWorks()
    } catch (error) {
      tagError(error, 'Não foi possível reativar a tag. Tente de novo.')
    }
  }

  async function setTagPhases(id: string, tracksPhase: boolean) {
    try {
      replaceTag(await tagsApi.setTracksPhase(id, tracksPhase))
    } catch (error) {
      tagError(error, 'Não foi possível mudar as fases. Tente de novo.')
    }
  }

  async function setTagWorkout(id: string, tracksWorkout: boolean) {
    try {
      replaceTag(await tagsApi.setTracksWorkout(id, tracksWorkout))
    } catch (error) {
      tagError(error, 'Não foi possível mudar o treino. Tente de novo.')
    }
  }

  async function deleteTag(id: string) {
    try {
      await tagsApi.deleteTag(id)
      setTags((current) => current.filter((tag) => tag.id !== id))
    } catch (error) {
      tagError(error, 'Não foi possível apagar a tag. Tente de novo.')
    }
  }

  // Catálogo de exercícios: renomear sobe o erro pro formulário; arquivar,
  // reativar e apagar avisam no Layout, como as tags
  function replaceExercise(updated: Exercise) {
    setExercises((current) =>
      current.map((x) => (x.id === updated.id ? updated : x)),
    )
  }
  // Criado no treino ao vivo (ou o existente, se o nome já existia): entra
  // no catálogo da tela. O erro sobe pra confirmação na seção Treino
  async function createExercise(name: string): Promise<Exercise> {
    const exercise = await exercisesApi.createExercise(name)
    setExercises((current) =>
      current.some((x) => x.id === exercise.id)
        ? current.map((x) => (x.id === exercise.id ? exercise : x))
        : [...current, exercise],
    )
    return exercise
  }

  // Pro treino na edição do registro (Histórico e cartão da Lista): os
  // recentes saem de TODOS os registros, não só os da tarefa do cartão
  const workoutCatalog: WorkoutCatalog = {
    exercises,
    recentIds: (markerId) =>
      recentExerciseIds(executions, markerId, indexTags(tags)),
    create: createExercise,
  }
  const workPicker: WorkPicker = { works, tasks, refresh: refreshWorks }

  const exerciseActions: ExerciseActions = {
    async rename(id, name) {
      replaceExercise(await exercisesApi.updateExercise(id, { name }))
    },
    async setActive(id, active) {
      try {
        replaceExercise(await exercisesApi.updateExercise(id, { active }))
      } catch (error) {
        tagError(error, 'Não foi possível mudar o exercício. Tente de novo.')
      }
    },
    async remove(id) {
      try {
        await exercisesApi.deleteExercise(id)
        setExercises((current) => current.filter((x) => x.id !== id))
      } catch (error) {
        tagError(error, 'Não foi possível apagar o exercício. Tente de novo.')
      }
    },
  }

  // Obras: o progresso e as marcas são derivados pelo servidor e envelhecem
  // quando se registra (Executar) ou quando a tag, a tarefa ou a medida mudam.
  // A lista é recarregada ao entrar na tela de tags e depois dessas mudanças;
  // a resposta mais nova ganha (uma recarga lenta não desfaz uma mais nova)
  const worksRequest = useRef(0)
  function refreshWorks() {
    const request = ++worksRequest.current
    return worksApi.listWorks().then(
      (list) => {
        if (request === worksRequest.current) setWorks(list)
      },
      (error: unknown) => console.error(error),
    )
  }
  function replaceWork(updated: Work) {
    worksRequest.current++
    setWorks((current) =>
      current.some((w) => w.id === updated.id)
        ? current.map((w) => (w.id === updated.id ? updated : w))
        : [...current, updated],
    )
    return updated
  }
  const workActions: WorkActions = {
    async create(fields) {
      return replaceWork(await worksApi.createWork(fields))
    },
    async update(id, changes) {
      return replaceWork(await worksApi.updateWork(id, changes))
    },
    async setStatus(id, status) {
      try {
        return replaceWork(await worksApi.updateWork(id, { status }))
      } catch (error) {
        tagError(error, 'Não foi possível mudar o status. Tente de novo.')
        return null
      }
    },
    async remove(id) {
      try {
        await worksApi.deleteWork(id)
        worksRequest.current++
        setWorks((current) => current.filter((w) => w.id !== id))
      } catch (error) {
        tagError(error, 'Não foi possível apagar a obra. Tente de novo.')
      }
    },
    refresh: refreshWorks,
  }

  // Medidas: os erros sobem pro formulário de medida (mostra o motivo)
  function replaceMeasure(updated: Measure) {
    setMeasures((current) =>
      current.map((m) => (m.id === updated.id ? updated : m)),
    )
  }
  const measureActions: MeasureActions = {
    async create(tagId, fields, kinds) {
      const created = await measuresApi.createMeasure(tagId, fields, kinds)
      setMeasures((current) => [...current, created])
      refreshWorks()
    },
    async update(id, changes) {
      replaceMeasure(await measuresApi.updateMeasure(id, changes))
    },
    async remove(id) {
      await measuresApi.deleteMeasure(id)
      setMeasures((current) => current.filter((m) => m.id !== id))
      refreshWorks()
    },
    async createKind(measureId, name) {
      const kind = await measuresApi.createKind(measureId, name)
      setMeasures((current) =>
        current.map((m) =>
          m.id === measureId ? { ...m, kinds: [...m.kinds, kind] } : m,
        ),
      )
    },
    async updateKind(measureId, kindId, changes) {
      const kind = await measuresApi.updateKind(kindId, changes)
      setMeasures((current) =>
        current.map((m) =>
          m.id === measureId
            ? { ...m, kinds: m.kinds.map((k) => (k.id === kindId ? kind : k)) }
            : m,
        ),
      )
    },
    async removeKind(measureId, kindId) {
      await measuresApi.deleteKind(kindId)
      setMeasures((current) =>
        current.map((m) =>
          m.id === measureId
            ? { ...m, kinds: m.kinds.filter((k) => k.id !== kindId) }
            : m,
        ),
      )
    },
  }

  // Seleções: os erros sobem pro formulário (mostra o motivo)
  function replaceSelection(updated: Selection) {
    setSelections((current) =>
      current.map((s) => (s.id === updated.id ? updated : s)),
    )
  }
  const selectionActions: SelectionActions = {
    async create(tagId, fields, options) {
      const created = await selectionsApi.createSelection(
        tagId,
        fields,
        options,
      )
      setSelections((current) => [...current, created])
    },
    async update(id, changes) {
      replaceSelection(await selectionsApi.updateSelection(id, changes))
    },
    async remove(id) {
      await selectionsApi.deleteSelection(id)
      setSelections((current) => current.filter((s) => s.id !== id))
    },
    async createOption(selectionId, name) {
      const option = await selectionsApi.createOption(selectionId, name)
      setSelections((current) =>
        current.map((s) =>
          s.id === selectionId ? { ...s, options: [...s.options, option] } : s,
        ),
      )
    },
    async updateOption(selectionId, optionId, changes) {
      const option = await selectionsApi.updateOption(optionId, changes)
      setSelections((current) =>
        current.map((s) =>
          s.id === selectionId
            ? {
                ...s,
                options: s.options.map((o) => (o.id === optionId ? option : o)),
              }
            : s,
        ),
      )
    },
    async removeOption(selectionId, optionId) {
      await selectionsApi.deleteOption(optionId)
      setSelections((current) =>
        current.map((s) =>
          s.id === selectionId
            ? { ...s, options: s.options.filter((o) => o.id !== optionId) }
            : s,
        ),
      )
    },
  }

  return (
    <Routes>
      <Route
        element={
          <Layout
            status={status}
            onRetry={retryLoad}
            saveError={saveError}
            onDismissSaveError={() => setSaveError(null)}
          />
        }
      >
        <Route
          index
          element={
            <TaskListPage
              tasks={tasks}
              executions={executions}
              timeEntries={timeEntries}
              tags={tags}
              measures={measures}
              selections={selections}
              workoutCatalog={workoutCatalog}
              workPicker={workPicker}
              onCreate={addTask}
              onEdit={editTask}
              onArchive={archiveTask}
              onReactivate={reactivateTask}
              onEditExecution={editExecution}
              onEditTimeEntry={editTimeEntry}
              onSaveTimeEntryNote={saveTimeEntryNote}
              onSaveTimeEntrySelections={saveTimeEntrySelections}
              onDeleteTimeEntry={deleteTimeEntry}
            />
          }
        />
        <Route
          path="/executar"
          element={
            <ExecutePage
              tasks={tasks}
              executions={executions}
              timeEntries={timeEntries}
              tags={tags}
              measures={measures}
              selections={selections}
              exercises={exercises}
              works={works}
              onSaveWorkout={saveWorkout}
              onCreateExercise={createExercise}
              onCreate={addTask}
              onExecute={addExecution}
              onStartTimer={startTimer}
              onStopTimer={stopTimer}
              onResumeTimer={resumeTimer}
              onFinishExecution={finishExecution}
              onUndoFinishExecution={undoFinishExecution}
              onSaveSessionNote={saveSessionNote}
              onKeepSessionNote={keepSessionNote}
              onSaveSessionSelections={saveTimeEntrySelections}
              onKeepSessionSelections={keepSessionSelections}
            />
          }
        />
        <Route
          path="/painel"
          element={<PainelPage tags={tags} selections={selections} />}
        />
        <Route
          path="/historico"
          element={
            <HistoricoPage
              executions={executions}
              timeEntries={timeEntries}
              tags={tags}
              measures={measures}
              selections={selections}
              workoutCatalog={workoutCatalog}
              workPicker={workPicker}
              onEditExecution={editExecution}
              onEditTimeEntry={editTimeEntry}
              onSaveTimeEntryNote={saveTimeEntryNote}
              onSaveTimeEntrySelections={saveTimeEntrySelections}
              onDeleteTimeEntry={deleteTimeEntry}
            />
          }
        />
        <Route
          path="/atividade"
          element={
            <AtividadePage
              tasks={tasks}
              tags={tags}
              works={works}
              measures={measures}
              selections={selections}
              exercises={exercises}
            />
          }
        />
        <Route
          path="/tags"
          element={
            <TagsPage
              tags={tags}
              measures={measures}
              measureActions={measureActions}
              selections={selections}
              selectionActions={selectionActions}
              exercises={exercises}
              exerciseActions={exerciseActions}
              works={works}
              workActions={workActions}
              tasks={tasks}
              executions={executions}
              onCreate={addTag}
              onRename={renameTag}
              onArchive={archiveTag}
              onReactivate={reactivateTag}
              onSetPhases={setTagPhases}
              onSetWorkout={setTagWorkout}
              onDelete={deleteTag}
              onLogout={props.onLogout}
            />
          }
        />
      </Route>
    </Routes>
  )
}

export default App
