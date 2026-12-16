export type Frequency = 'none' | 'daily' | 'weekly' | 'monthly'

export type Task = {
  id: string
  title: string
  frequency: Frequency
  active: boolean
}

// O que o usuário preenche ao criar; o resto (id, active) é definido pelo App
export type NewTask = Pick<Task, 'title' | 'frequency'>

export type TaskExecution = {
  id: string
  taskId: string
  description: string | null
  completedAt: string | null
  // Snapshot da tarefa no momento em que a execução foi criada — nunca
  // reescrito depois. O histórico mostra esses campos, nunca os da tarefa
  // atual: editar o molde não pode reescrever como o passado aparece.
  taskTitleAtTime: string
  taskFrequencyAtTime: Frequency
  // Raiz das tags da execução (null = sem tag) e o conjunto gravado: o
  // fechamento do que foi escolhido (nível 3 vem com o nível 2 pai). A tela
  // mostra só as folhas
  rootTagId: string | null
  tagIds: string[]
  // Só sob contexto com fases (tracksPhase); null = sem fase
  phase: Phase | null
  // Medida por contexto (qual medida e os valores); null = sem medida
  measure: ExecutionMeasure | null
  // Treino (A3), em ordem; null = sem treino
  workout: WorkoutExercise[] | null
  // Escolhas de seleção, agrupadas por seleção; [] = nenhuma
  selections: ExecutionSelection[]
  // Obra (O2b) e link da sessão; null = nenhum
  workId: string | null
  linkUrl: string | null
}

// Obra e link de um registro novo. O servidor não preenche nada a partir da
// obra: o caminho quem preenche é a tela
export type WorkLink = { workId: string | null; linkUrl: string | null }

export type ExecutionSelection = { selectionId: string; optionIds: string[] }

// Lista fechada declarada numa tag (a herança SOMA) ou global (tagId null).
// Opções na ordem de cadastro
export type SelectionOption = {
  id: string
  name: string
  position: number
  active: boolean
}

export type Selection = {
  id: string
  tagId: string | null
  name: string
  multiple: boolean
  active: boolean
  options: SelectionOption[]
}

export type SelectionFields = { name: string; multiple: boolean }

// O que a tela de tags faz com as seleções. Os erros sobem pro formulário
export type SelectionActions = {
  create: (
    tagId: string | null,
    fields: SelectionFields,
    options: string[],
  ) => Promise<void>
  update: (
    id: string,
    changes: Partial<SelectionFields> & { active?: boolean },
  ) => Promise<void>
  remove: (id: string) => Promise<void>
  createOption: (selectionId: string, name: string) => Promise<void>
  updateOption: (
    selectionId: string,
    optionId: string,
    changes: { name?: string; active?: boolean },
  ) => Promise<void>
  removeOption: (selectionId: string, optionId: string) => Promise<void>
}

// Uma série: repetições e peso (null = peso do corpo)
export type WorkoutSet = { reps: number; weightKg: number | null }

export type WorkoutExercise = { exerciseId: string; sets: WorkoutSet[] }

// Catálogo único; o equipamento faz parte do nome ("Rosca direta barra")
export type Exercise = { id: string; name: string; active: boolean }

// O que a tela de tags faz com o catálogo. Renomear: o erro sobe pro
// formulário (mostra o motivo); o resto avisa no Layout
// O que a edição de um registro precisa pro treino, montado no App: o
// catálogo, os recentes (de TODOS os registros, não só os da tarefa do
// cartão) e criar na hora
export type WorkoutCatalog = {
  exercises: Exercise[]
  recentIds: (markerId: string) => string[]
  create: (name: string) => Promise<Exercise>
}

// O que a edição de um registro precisa pra Obra (O4c), montado no App: as
// obras, as tarefas (linha da tarefa padrão) e a recarga, pra obra gravada
// que não está na lista carregada
export type WorkPicker = {
  works: Work[]
  tasks: Task[]
  refresh: () => Promise<void>
}

export type ExerciseActions = {
  rename: (id: string, name: string) => Promise<void>
  setActive: (id: string, active: boolean) => void
  remove: (id: string) => void
}

// Obra (O1–O3): catálogo do que se acompanha em vários registros. O tipo é o
// caminho padrão (a tag mais funda); status manual, sem arquivar
export type WorkStatus = 'em_andamento' | 'pausado' | 'concluido' | 'abandonado'

export type Work = {
  id: string
  title: string
  status: WorkStatus
  defaultTagId: string
  defaultTaskId: string
  measureId: string | null // qual medida soma; null = sem progresso numérico
  total: number | null
  url: string | null
  // Derivados pelo servidor (GET /works): as marcas e o progresso vêm daqui
  defaultTagActive: boolean
  defaultTaskActive: boolean
  measureCurrent: boolean // falso = a medida mais próxima do caminho mudou
  records: number
  seconds: number
  progress: number | null // soma da medida; null sem medida
}

// O que o formulário manda: null limpa (link, medida, total)
export type WorkFields = Pick<
  Work,
  | 'title'
  | 'status'
  | 'defaultTagId'
  | 'defaultTaskId'
  | 'measureId'
  | 'total'
  | 'url'
>

// O que a tela de tags faz com obras. Criar e editar: o erro sobe pro
// formulário; mudar status e apagar avisam no Layout
export type WorkActions = {
  create: (fields: WorkFields) => Promise<Work>
  update: (id: string, changes: Partial<WorkFields>) => Promise<Work>
  setStatus: (id: string, status: WorkStatus) => Promise<Work | null>
  remove: (id: string) => void
  refresh: () => void
}

// Um valor de medida: "3 refatoração" (kindId) ou "12 exercícios" (null)
export type MeasureValue = { kindId: string | null; quantity: number }

export type ExecutionMeasure = {
  measureId: string
  values: MeasureValue[]
}

// A medida que uma tag declara (descendentes herdam; subtag substitui)
export type MeasureKind = { id: string; name: string; active: boolean }

export type Measure = {
  id: string
  tagId: string
  name: string // plural: "exercícios"
  singular: string // "exercício"
  allowsDecimal: boolean
  active: boolean
  kinds: MeasureKind[]
}

export type MeasureFields = Pick<Measure, 'name' | 'singular' | 'allowsDecimal'>

// O que a tela de tags pode fazer com medidas. Os erros sobem pro
// formulário de medida, que mostra o motivo do servidor
export type MeasureActions = {
  create: (
    tagId: string,
    fields: MeasureFields,
    kinds: string[],
  ) => Promise<void>
  update: (
    id: string,
    changes: Partial<MeasureFields> & { active?: boolean },
  ) => Promise<void>
  remove: (id: string) => Promise<void>
  createKind: (measureId: string, name: string) => Promise<void>
  updateKind: (
    measureId: string,
    kindId: string,
    changes: { name?: string; active?: boolean },
  ) => Promise<void>
  removeKind: (measureId: string, kindId: string) => Promise<void>
}

// Fase de trabalho: ordem do enum do banco
export type Phase = 'requisitos' | 'prototipo' | 'validacao' | 'implementacao'

// Execução que já foi concluída: completedAt deixa de aceitar null
export type CompletedExecution = TaskExecution & { completedAt: string }

export type TimeEntry = {
  id: string
  taskExecutionId: string
  startedAt: string
  endedAt: string | null // null enquanto está rodando
  // Duração estimada (sem cronômetro): termina no "Quando" do registro e
  // só se edita por ele. Nunca está rodando
  estimated: boolean
  note: string | null // texto livre da sessão; estimada nunca tem
  // Escolhas próprias da sessão (o formato das do registro); [] = herda tudo do
  // registro. Estimada nunca tem
  selections: ExecutionSelection[]
}

// Resposta de gravar uma execução: ela e as sessões dela já como ficaram
// (a estimativa pode ter mudado ou se movido junto com o "Quando")
export type SavedExecution = TaskExecution & { timeEntries: TimeEntry[] }

// Até 3 níveis: raiz (contexto) › filho › neto. Nível e raiz quem calcula
// é o servidor, a partir do pai
export type Tag = {
  id: string
  name: string
  parentId: string | null
  level: 1 | 2 | 3
  active: boolean
  tracksPhase: boolean // só contexto (nível 1) pode ser true
  tracksWorkout: boolean // qualquer nível; as subtags herdam
}

// O que a tela manda pro servidor: a raiz e, no máximo, a tag mais
// específica escolhida (um caminho só por registro). O servidor completa
// o caminho (fechamento). A fase vai sempre junto com as tags (null se o
// campo estiver escondido): com a mesma raiz, o servidor manteria a antiga
export type TagChoice = {
  rootTagId: string | null
  tagIds: string[]
  phase: Phase | null
}

// O que o "Iniciar cronômetro" leva do formulário de baixo, se ele foi
// mexido: caminho (com fase), descrição, seleções, obra e link. "Quando",
// estimativa e medida ficam: são do registro manual
export type StartDraft = {
  description: string
  tags: TagChoice
  selectionOptionIds: string[]
  // O que foi tocado: "Nenhuma" não vira escolha gravada, e o painel precisa
  // saber dela pra não sugerir de novo
  touchedChoices: Record<string, string[]>
} & WorkLink

// Editar um registro: tags ausentes = o servidor não mexe nelas (registro
// antigo com mais de uma folha, salvo sem tocar nas tags)
export type ExecutionChanges = {
  description: string
  completedAt: string
  // Ausente: mantém (e acompanha o "Quando"). null remove
  estimatedSeconds?: number | null
  // Ausente: mantém. [] remove a medida do registro
  measureValues?: MeasureValue[]
  // Ausente: mantém (mas a marcadora fora do caminho apaga). [] remove
  workout?: WorkoutExercise[]
  // Ausente: mantém (o que sair do caminho, o servidor tira). [] remove
  selectionOptionIds?: string[]
} & Partial<TagChoice> &
  Partial<WorkLink> // ausente: mantém; null limpa

export type LoadStatus = 'loading' | 'error' | 'ready'

// Painel, tempo por seleção contado por sessão: optionId null = "(nenhuma)"; base = escolhido + "(nenhuma)"
export type SelectionTimeItem = {
  selectionId: string
  multiple: boolean
  baseSeconds: number
  chosenSeconds: number
  options: { optionId: string | null; seconds: number }[]
}

// Painel, dias por tag: em quantos dias locais a tag teve tempo, o primeiro e o último ('AAAA-MM-DD') e o tempo
export type TagDaysItem = {
  tagId: string
  days: number
  firstDay: string
  lastDay: string
  seconds: number
}

// Painel, medidas por contexto: um item por contexto (raiz) com as suas medidas (as mesmas de MeasureTotal)
export type MeasuresByContext = {
  items: { tagId: string; measures: MeasureTotal[] }[]
}

// Painel, medidas: totais por medida e por tipo, pela data do registro. `kinds` só traz
// linhas se algum valor tem tipo; os sem tipo são a linha de key e name nulos
export type MeasureTotal = {
  key: string
  name: string
  singular: string
  total: number
  executions: number
  kinds: {
    key: string | null
    name: string | null
    quantity: number
    executions: number
  }[]
}

// Painel (Dashboard v1): tempo dedicado num período, por contexto. Segundos
// inteiros; tagId null = "(sem tag)"
export type TimeByContext = {
  totalSeconds: number
  overlap: boolean // há sessões sobrepostas no período (somam de propósito)
  running: {
    timeEntryId: string
    executionId: string
    taskTitle: string
    startedAt: string
    seconds: number // desde o início dela até o "até" (ou agora)
  }[]
  items: { tagId: string | null; seconds: number }[]
}
