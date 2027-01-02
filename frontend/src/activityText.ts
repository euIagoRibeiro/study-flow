import type { Exercise, Measure, Selection, Tag, Task, Work } from './types'

// Texto da Atividade (módulo sem import de valor): título, nome e "o que mudou" de cada evento, e os filtros

export type ActivitySide = Record<string, unknown>
export type ActivityEvent = {
  id: number
  action: string
  entity: string
  entityId: string
  executionId: string | null
  before: ActivitySide | null
  after: ActivitySide | null
}
export type ActivityGroup = {
  key: string
  day: string
  occurredAt: string
  events: ActivityEvent[]
}
export type ActivityPage = { groups: ActivityGroup[]; next: number | null }
export type ActivityCatalog = {
  tasks: Pick<Task, 'id' | 'title'>[]
  tags: Pick<Tag, 'id' | 'name' | 'parentId'>[]
  works: Pick<Work, 'id' | 'title'>[]
  measures: Pick<Measure, 'id' | 'name' | 'singular' | 'kinds'>[]
  selections: Pick<Selection, 'id' | 'name' | 'options'>[]
  exercises: Pick<Exercise, 'id' | 'name'>[]
}

export const ENTITIES = [
  'tarefa',
  'tag',
  'exercicio',
  'medida',
  'tipo_medida',
  'selecao',
  'opcao',
  'obra',
  'registro',
  'sessao',
  'acesso',
]
const ENTITY_NAME: Record<string, string> = {
  tarefa: 'Tarefa',
  tag: 'Tag',
  exercicio: 'Exercício',
  medida: 'Medida',
  tipo_medida: 'Tipo de medida',
  selecao: 'Seleção',
  opcao: 'Opção',
  obra: 'Obra',
  registro: 'Registro',
  sessao: 'Sessão',
  acesso: 'Acesso',
}
export const ENTITY_FILTER_LABEL: Record<string, string> = {
  tarefa: 'Tarefas',
  tag: 'Tags',
  exercicio: 'Exercícios',
  medida: 'Medidas',
  tipo_medida: 'Tipos de medida',
  selecao: 'Seleções',
  opcao: 'Opções',
  obra: 'Obras',
  registro: 'Registros',
  sessao: 'Sessões',
  acesso: 'Acessos',
}

const FEMININE_5 = ['criada', 'editada', 'arquivada', 'reativada', 'apagada']
const MASCULINE_5 = ['criado', 'editado', 'arquivado', 'reativado', 'apagado']
const standard = (entity: string, verbs: string[]) =>
  Object.fromEntries(
    verbs.map((verb) => [
      `${entity}.${verb}`,
      `${ENTITY_NAME[entity]} ${verb}`,
    ]),
  )

export const ACTION_TITLES: Record<string, string> = {
  ...standard('tarefa', FEMININE_5.slice(0, 4)),
  ...standard('tag', FEMININE_5),
  ...standard('exercicio', MASCULINE_5),
  ...standard('medida', FEMININE_5),
  ...standard('tipo_medida', MASCULINE_5),
  ...standard('selecao', FEMININE_5),
  ...standard('opcao', FEMININE_5),
  ...standard('obra', ['criada', 'editada', 'apagada']),
  'registro.criado': 'Registro criado',
  'registro.iniciado': 'Cronômetro iniciado',
  'registro.finalizado': 'Registro finalizado',
  'registro.reaberto': 'Finalização desfeita',
  'registro.editado': 'Registro editado',
  'registro.treino_salvo': 'Treino salvo',
  'sessao.iniciada': 'Sessão iniciada',
  'sessao.pausada': 'Sessão pausada',
  'sessao.reaberta': 'Sessão reaberta',
  'sessao.editada': 'Horário da sessão editado',
  'sessao.nota_editada': 'Nota da sessão editada',
  'sessao.selecoes_editadas': 'Seleções da sessão editadas',
  'sessao.excluida': 'Sessão excluída',
  'acesso.aberto': 'Entrada no app',
  'acesso.encerrado': 'Saída do app',
  'acesso.recusado': 'Senha errada',
}

const own = (map: Record<string, string>, key: string) =>
  Object.hasOwn(map, key) ? map[key] : undefined

export function eventTitle(event: ActivityEvent): string {
  const known = own(ACTION_TITLES, event.action)
  if (known) return known
  const entity = own(ENTITY_NAME, event.entity)
  return entity ? `${entity}: alteração` : 'Alteração'
}

const text = (v: unknown) =>
  typeof v === 'string' && v.trim() !== '' ? v : null

// O nome como estava na hora do evento: o rótulo gravado ou, ao criar e apagar, o nome do próprio lado. Acesso não tem
// entidade nem nome: null (a tela não mostra a linha)
export function eventName(event: ActivityEvent): string | null {
  if (event.entity === 'acesso') return null
  const side = event.after ?? event.before ?? {}
  return text(side.label) ?? text(side.name) ?? text(side.title) ?? '(sem nome)'
}

export function cascadeNote(
  event: ActivityEvent,
  group: ActivityGroup,
): string | null {
  const side = event.after ?? event.before ?? {}
  const parent = side.cascadeOf
  if (typeof parent !== 'string') return null
  const top = group.events.find(
    (other) => other !== event && other.entityId === parent,
  )
  return top ? `junto com ${eventName(top)}` : 'junto com outra tag'
}

const FREQUENCY: Record<string, string> = {
  none: 'Sem frequência',
  daily: 'Diária',
  weekly: 'Semanal',
  monthly: 'Mensal',
}
const PHASE: Record<string, string> = {
  requisitos: 'Requisitos',
  prototipo: 'Protótipo',
  validacao: 'Validação',
  implementacao: 'Implementação',
}
const STATUS: Record<string, string> = {
  em_andamento: 'Em andamento',
  pausado: 'Pausada',
  concluido: 'Concluída',
  abandonado: 'Abandonada',
}

const pad = (n: number) => String(n).padStart(2, '0')
const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']
const MONTHS = [
  'jan',
  'fev',
  'mar',
  'abr',
  'mai',
  'jun',
  'jul',
  'ago',
  'set',
  'out',
  'nov',
  'dez',
]

export function localDay(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

// O cabeçalho do Histórico ("Hoje", "Ontem", "sex, 19 set", o ano só se não for o atual) para o dia "AAAA-MM-DD"
export function dayLabel(day: string, now: Date): string {
  const [y, m, d] = day.split('-').map(Number)
  const date = new Date(y, m - 1, d, 12)
  const key = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`
  if (key(date) === key(now)) return 'Hoje'
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (key(date) === key(yesterday)) return 'Ontem'
  const year =
    date.getFullYear() === now.getFullYear() ? '' : ` ${date.getFullYear()}`
  return `${WEEKDAYS[date.getDay()]}, ${date.getDate()} ${MONTHS[date.getMonth()]}${year}`
}

export function timeLabel(iso: string): string {
  const d = new Date(iso)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

// Pedidos seguidos do mesmo dia num bloco só (também entre páginas)
export function dayBlocks(groups: ActivityGroup[]) {
  const blocks: { day: string; groups: ActivityGroup[] }[] = []
  for (const group of groups) {
    const last = blocks.at(-1)
    if (last?.day === group.day) last.groups.push(group)
    else blocks.push({ day: group.day, groups: [group] })
  }
  return blocks
}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`
const num = (n: number) =>
  n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })
const clock = (seconds: number) => {
  const total = Math.max(0, Math.round(seconds))
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
}
const REMOVED = '(removido)'

function domainOf(url: unknown): string | null {
  if (typeof url !== 'string') return null
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.hostname.replace(/^www\./, '') || null
  } catch {
    return null
  }
}

type Context = { catalog: ActivityCatalog; now: Date; day: string }

function tagPath(id: unknown, catalog: ActivityCatalog): string {
  const byId = new Map(catalog.tags.map((t) => [t.id, t]))
  let tag = typeof id === 'string' ? byId.get(id) : undefined
  if (!tag) return REMOVED
  const names = [tag.name]
  while (tag.parentId && byId.has(tag.parentId)) {
    tag = byId.get(tag.parentId)!
    names.unshift(tag.name)
  }
  return names.join(' › ')
}

const nameIn = <T extends { id: string }>(
  list: T[],
  id: unknown,
  get: (x: T) => string,
) => {
  const found = list.find((x) => x.id === id)
  return found ? get(found) : REMOVED
}

function when(v: unknown, ctx: Context): string {
  if (typeof v !== 'string') return '—'
  const day = localDay(v)
  return day === ctx.day
    ? timeLabel(v)
    : `${dayLabel(day, ctx.now)}, ${timeLabel(v)}`
}

function measureText(v: unknown, ctx: Context): string {
  if (!v || typeof v !== 'object') return 'sem medida'
  const value = v as { measureId?: unknown; values?: unknown }
  const measure = ctx.catalog.measures.find((m) => m.id === value.measureId)
  if (typeof value.values === 'number') {
    return `${measure?.name ?? REMOVED}: ${plural(value.values, 'valor', 'valores')}`
  }
  const values = Array.isArray(value.values) ? value.values : []
  if (values.length === 0) return measure?.name ?? REMOVED
  return values
    .map((item: { kindId?: unknown; quantity?: unknown }) => {
      const quantity = Number(item.quantity)
      const unit = item.kindId
        ? (measure?.kinds.find((k) => k.id === item.kindId)?.name ?? REMOVED)
        : measure
          ? quantity === 1
            ? measure.singular
            : measure.name
          : REMOVED
      return `${num(quantity)} ${unit}`
    })
    .join(', ')
}

function selectionsText(v: unknown, ctx: Context): string {
  if (typeof v === 'number') return plural(v, 'seleção', 'seleções')
  if (!Array.isArray(v) || v.length === 0) return 'nenhuma'
  return v
    .map((item: { selectionId?: unknown; optionIds?: unknown }) => {
      const selection = ctx.catalog.selections.find(
        (s) => s.id === item.selectionId,
      )
      const ids = Array.isArray(item.optionIds) ? item.optionIds : []
      const options = ids.map(
        (id) => selection?.options.find((o) => o.id === id)?.name ?? REMOVED,
      )
      return `${selection?.name ?? REMOVED}: ${options.join(', ') || 'nenhuma'}`
    })
    .join(' · ')
}

function workoutText(v: unknown, ctx: Context): string {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const counts = v as { exercises?: unknown; sets?: unknown }
    return `${plural(Number(counts.exercises) || 0, 'exercício', 'exercícios')}, ${plural(Number(counts.sets) || 0, 'série', 'séries')}`
  }
  if (typeof v === 'number') return plural(v, 'exercício', 'exercícios')
  if (!Array.isArray(v) || v.length === 0) return 'sem treino'
  const sets = v.reduce(
    (sum: number, x: { sets?: unknown }) =>
      sum + (Array.isArray(x?.sets) ? x.sets.length : 0),
    0,
  )
  const names = v
    .slice(0, 3)
    .map((x: { exerciseId?: unknown }) =>
      nameIn(ctx.catalog.exercises, x.exerciseId, (e) => e.name),
    )
  const more = v.length > 3 ? ` e mais ${v.length - 3}` : ''
  return `${plural(v.length, 'exercício', 'exercícios')}, ${plural(sets, 'série', 'séries')} (${names.join(', ')}${more})`
}

function namesList(v: unknown, one: string, many: string, none: string) {
  if (typeof v === 'number') return plural(v, one, many)
  if (!Array.isArray(v) || v.length === 0) return none
  return v.map((x) => (typeof x === 'string' ? x : REMOVED)).join(', ')
}

const chars = (none: string) => (v: unknown) =>
  typeof v === 'number' ? plural(v, 'caractere', 'caracteres') : none
const yesNo = (v: unknown) => (v ? 'Sim' : 'Não')

// Cada campo conhecido: o rótulo e como o valor aparece. Nunca um id cru nem um link inteiro
const FIELDS: Record<string, [string, (v: unknown, ctx: Context) => string]> = {
  title: ['Título', (v) => text(v) ?? '—'],
  name: ['Nome', (v) => text(v) ?? '—'],
  frequency: [
    'Frequência',
    (v) => (typeof v === 'string' && own(FREQUENCY, v)) || '—',
  ],
  active: ['Situação', (v) => (v ? 'ativa' : 'arquivada')],
  parentId: [
    'Dentro de',
    (v, ctx) => (v ? tagPath(v, ctx.catalog) : 'nenhuma (contexto)'),
  ],
  level: ['Nível', (v) => String(v)],
  tracksPhase: ['Usa fases', yesNo],
  tracksWorkout: ['Usa treino', yesNo],
  tagId: [
    'Em',
    (v, ctx) => (v ? tagPath(v, ctx.catalog) : 'todos os contextos'),
  ],
  singular: ['Singular', (v) => text(v) ?? '—'],
  allowsDecimal: ['Aceita decimal', yesNo],
  kinds: ['Tipos', (v) => namesList(v, 'tipo', 'tipos', 'nenhum')],
  multiple: ['Várias opções', yesNo],
  options: ['Opções', (v) => namesList(v, 'opção', 'opções', 'nenhuma')],
  position: ['Posição', (v) => String(v)],
  selectionId: [
    'Seleção',
    (v, ctx) => nameIn(ctx.catalog.selections, v, (s) => s.name),
  ],
  status: ['Status', (v) => (typeof v === 'string' && own(STATUS, v)) || '—'],
  defaultTagId: ['Tipo', (v, ctx) => tagPath(v, ctx.catalog)],
  defaultTaskId: [
    'Tarefa',
    (v, ctx) => nameIn(ctx.catalog.tasks, v, (t) => t.title),
  ],
  measureId: [
    'Medida',
    (v, ctx) =>
      v ? nameIn(ctx.catalog.measures, v, (m) => m.name) : 'nenhuma',
  ],
  total: ['Total', (v) => (typeof v === 'number' ? num(v) : 'sem total')],
  urlDomain: ['Link', (v) => text(v) ?? 'nenhum'],
  url: ['Link', (v) => domainOf(v) ?? 'nenhum'],
  taskId: ['Tarefa', (v, ctx) => nameIn(ctx.catalog.tasks, v, (t) => t.title)],
  completedAt: ['Quando', (v, ctx) => (v ? when(v, ctx) : 'em aberto')],
  startedAt: ['Início', (v, ctx) => when(v, ctx)],
  endedAt: ['Fim', (v, ctx) => (v ? when(v, ctx) : 'rodando')],
  descriptionChars: ['Descrição', chars('sem descrição')],
  phase: [
    'Fase',
    (v) => (typeof v === 'string' && own(PHASE, v)) || 'sem fase',
  ],
  workId: [
    'Obra',
    (v, ctx) => (v ? nameIn(ctx.catalog.works, v, (w) => w.title) : 'nenhuma'),
  ],
  linkDomain: ['Link', (v) => text(v) ?? 'nenhum'],
  linkUrl: ['Link', (v) => domainOf(v) ?? 'nenhum'],
  estimatedSeconds: [
    'Duração estimada',
    (v) => (typeof v === 'number' ? clock(v) : 'sem estimativa'),
  ],
  measure: ['Medida', measureText],
  selections: ['Seleções', selectionsText],
  workout: ['Treino', workoutText],
  noteChars: ['Nota', chars('sem nota')],
}
// A ordem das linhas: a da tabela, com o caminho logo depois do "Quando"
const ORDER = Object.keys(FIELDS).flatMap((key) =>
  key === 'completedAt' ? [key, 'rootTagId', 'tagIds'] : [key],
)
const META = new Set(['label', 'cascadeOf', 'summarized', 'fields'])
const PATH = new Set(['rootTagId', 'tagIds'])
// O link cru (de eventos antigos) só aparece se o domínio não veio junto
const SHADOWED: Record<string, string> = {
  url: 'urlDomain',
  linkUrl: 'linkDomain',
}
const WINDOWED = new Set(['sessao.nota_editada', 'registro.treino_salvo'])

// O caminho de um lado: a tag mais funda que o catálogo conhece; sem subtag, a raiz (a do lado, ou a do outro lado)
function pathOf(
  side: ActivitySide,
  other: ActivitySide | null,
  catalog: ActivityCatalog,
): string {
  const ids = side.tagIds
  if (typeof ids === 'number') return plural(ids, 'tag', 'tags')
  const list = Array.isArray(ids)
    ? ids.filter((x): x is string => typeof x === 'string')
    : []
  if (list.length) {
    const byId = new Map(catalog.tags.map((t) => [t.id, t]))
    const depth = (id: string) => {
      let n = 0
      let tag = byId.get(id)
      while (tag) {
        n++
        tag = tag.parentId ? byId.get(tag.parentId) : undefined
      }
      return n
    }
    const deepest = [...list].sort((a, b) => depth(b) - depth(a))[0]
    return tagPath(deepest, catalog)
  }
  if ('rootTagId' in side)
    return side.rootTagId ? tagPath(side.rootTagId, catalog) : 'sem tag'
  const root = other?.rootTagId
  return typeof root === 'string' ? tagPath(root, catalog) : 'sem subtag'
}

const HIDDEN_ACTIVE = /\.(criad|arquivad|reativad)[ao]$/

// "O que mudou": uma linha por campo ("Campo: antes → depois"); criar e apagar, os campos do lado que existe
export function eventLines(
  event: ActivityEvent,
  catalog: ActivityCatalog,
  now: Date,
  day: string,
): string[] {
  const ctx: Context = { catalog, now, day }
  const { before, after } = event
  const both = Boolean(before && after)
  const sides = [before, after].filter((s): s is ActivitySide => Boolean(s))
  const rank = (key: string) => {
    const i = ORDER.indexOf(key)
    return i === -1 ? ORDER.length : i
  }
  const keys = [...new Set(sides.flatMap((s) => Object.keys(s)))].sort(
    (a, b) => rank(a) - rank(b),
  )
  const lines: string[] = []
  const show = (key: string, format: (v: unknown) => string) => {
    if (both) lines.push(`${format(before![key])} → ${format(after![key])}`)
    else lines.push(format((after ?? before)![key]))
  }
  let unknown = 0
  let pathDone = false
  for (const key of keys) {
    if (META.has(key)) continue
    if (PATH.has(key)) {
      if (pathDone) continue
      pathDone = true
      const text = both
        ? `${pathOf(before!, after, catalog)} → ${pathOf(after!, before, catalog)}`
        : pathOf((after ?? before)!, null, catalog)
      lines.push(`Caminho: ${text}`)
      continue
    }
    const field = Object.hasOwn(FIELDS, key) ? FIELDS[key] : undefined
    if (!field) {
      unknown++
      continue
    }
    if (SHADOWED[key] && keys.includes(SHADOWED[key])) continue
    if (key === 'active' && HIDDEN_ACTIVE.test(event.action)) continue
    if (key === 'level' && both) continue
    // Ao criar e apagar, o nome já está embaixo do título
    if ((key === 'name' || key === 'title') && !both) continue
    const [label, format] = field
    const before0 = lines.length
    show(key, (v) => format(v, ctx))
    lines[before0] = `${label}: ${lines[before0]}`
  }
  if (event.entity === 'selecao' && !both && !keys.includes('tagId')) {
    lines.push('Vale em: todos os contextos')
  }
  if (unknown) lines.push(`Outros campos alterados: ${unknown}`)
  const listed = sides.find((s) => Array.isArray(s.fields))?.fields as
    unknown[] | undefined
  if (listed) {
    const names = [
      ...new Set(
        listed.map(
          (f) =>
            (typeof f === 'string' &&
              Object.hasOwn(FIELDS, f) &&
              FIELDS[f][0]) ||
            (f === 'rootTagId' || f === 'tagIds' ? 'Caminho' : 'outro'),
        ),
      ),
    ]
    lines.push(`Campos alterados: ${names.join(', ')}`)
  }
  if (sides.some((s) => s.summarized === true))
    lines.push('Detalhe resumido: só as contagens.')
  if (event.action === 'sessao.nota_editada')
    lines.push('O texto da nota não fica guardado na Atividade.')
  if (WINDOWED.has(event.action))
    lines.push('Gravações seguidas em 10 minutos contam como uma.')
  return lines
}

// Filtros da URL: Tipo (uma das entidades) e Ação (só uma ação daquele tipo); o resto é ignorado
export function readFilters(tipo: string | null, acao: string | null) {
  const entity = tipo && ENTITIES.includes(tipo) ? tipo : null
  const action =
    entity && acao && acao.startsWith(`${entity}.`) && own(ACTION_TITLES, acao)
      ? acao
      : null
  return { entity, action }
}

export function actionOptions(entity: string) {
  return Object.keys(ACTION_TITLES)
    .filter((action) => action.startsWith(`${entity}.`))
    .map((action) => ({ value: action, label: ACTION_TITLES[action] }))
}

export function emptyText(filters: {
  entity: string | null
  action: string | null
}) {
  if (filters.action) return `Nenhum evento «${ACTION_TITLES[filters.action]}».`
  if (filters.entity === 'acesso') return 'Nenhum acesso registrado.'
  if (filters.entity)
    return `Nenhuma alteração em ${ENTITY_FILTER_LABEL[filters.entity]}.`
  return 'Nada registrado ainda.'
}
