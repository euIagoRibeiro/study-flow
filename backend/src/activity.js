// Atividade (0018): um evento por ação da API, gravado pelo client da transação dela. Guarda só o diff; texto de nota e de
// descrição vira contagem de caracteres e link vira domínio, em qualquer profundidade; lado grande vira contagens. A CHECK do
// banco é a rede: o caminho normal nunca chega nela

// As listas fechadas da 0018 e da 0019 (CHECKs activity_events_entity_valid e _action_valid); a bateria da rota confere contra o banco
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
// O evento sem entidade (acesso) usa o UUID nulo: a CHECK activity_events_access_id o reserva para ele
export const NO_ENTITY_ID = '00000000-0000-0000-0000-000000000000'
export const ACTIONS = [
  ...['criada', 'editada', 'arquivada', 'reativada'].map((s) => `tarefa.${s}`),
  ...['criada', 'editada', 'arquivada', 'reativada', 'apagada'].map(
    (s) => `tag.${s}`,
  ),
  ...['criado', 'editado', 'arquivado', 'reativado', 'apagado'].map(
    (s) => `exercicio.${s}`,
  ),
  ...['criada', 'editada', 'arquivada', 'reativada', 'apagada'].map(
    (s) => `medida.${s}`,
  ),
  ...['criado', 'editado', 'arquivado', 'reativado', 'apagado'].map(
    (s) => `tipo_medida.${s}`,
  ),
  ...['criada', 'editada', 'arquivada', 'reativada', 'apagada'].map(
    (s) => `selecao.${s}`,
  ),
  ...['criada', 'editada', 'arquivada', 'reativada', 'apagada'].map(
    (s) => `opcao.${s}`,
  ),
  ...['criada', 'editada', 'apagada'].map((s) => `obra.${s}`),
  ...[
    'criado',
    'iniciado',
    'finalizado',
    'reaberto',
    'editado',
    'treino_salvo',
  ].map((s) => `registro.${s}`),
  ...[
    'iniciada',
    'pausada',
    'reaberta',
    'editada',
    'nota_editada',
    'selecoes_editadas',
    'excluida',
  ].map((s) => `sessao.${s}`),
  ...['aberto', 'encerrado', 'recusado'].map((s) => `acesso.${s}`),
]

export const SUMMARY_BYTES = 4096
// Ações de gravação automática: uma por rajada (a 1ª gravação; as seguintes, dentro da janela, não gravam)
export const WINDOWED = new Set([
  'sessao.nota_editada',
  'registro.treino_salvo',
])
const windowMs = () => Number(process.env.ACTIVITY_WINDOW_MS ?? 600_000)

const FEMININE = new Set([
  'tarefa',
  'tag',
  'medida',
  'selecao',
  'opcao',
  'obra',
])

// "tag" + "criad" → "tag.criada"; "exercicio" + "criad" → "exercicio.criado"
export function actionName(entity, stem) {
  return `${entity}.${stem}${FEMININE.has(entity) ? 'a' : 'o'}`
}

// Arquivar e reativar vencem a edição: o campo active diz qual foi a ação
export function changeAction(entity, before, after) {
  if (before?.active === true && after?.active === false)
    return actionName(entity, 'arquivad')
  if (before?.active === false && after?.active === true)
    return actionName(entity, 'reativad')
  return actionName(entity, 'editad')
}

const stable = (value) =>
  JSON.stringify(value, (key, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  )

// Só os campos que mudaram, comparando os valores REAIS (nota trocada por outra do mesmo tamanho é mudança). null = nada mudou
export function diff(before, after, fields) {
  const b = {}
  const a = {}
  for (const field of fields) {
    if (stable(before[field] ?? null) !== stable(after[field] ?? null)) {
      b[field] = before[field] ?? null
      a[field] = after[field] ?? null
    }
  }
  return Object.keys(a).length ? { before: b, after: a } : null
}

// Os campos pedidos que têm valor (o lado de criar ou de apagar)
export function pick(row, fields) {
  return Object.fromEntries(
    fields
      .filter((f) => row[f] !== null && row[f] !== undefined)
      .map((f) => [f, row[f]]),
  )
}

export function domainOf(url) {
  if (typeof url !== 'string') return null
  try {
    return new URL(url).hostname.replace(/^www\./, '') || null
  } catch {
    return null
  }
}

const RENAMED = {
  note: 'noteChars',
  description: 'descriptionChars',
  url: 'urlDomain',
  linkUrl: 'linkDomain',
}
const chars = (text) => (typeof text === 'string' ? text.length : null)

// Em qualquer profundidade: note e description viram a contagem; url e linkUrl, o domínio
export function clean(value) {
  if (Array.isArray(value)) return value.map(clean)
  if (!value || typeof value !== 'object' || value instanceof Date) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => {
      if (key === 'note' || key === 'description')
        return [RENAMED[key], chars(v)]
      if (key === 'url' || key === 'linkUrl') return [RENAMED[key], domainOf(v)]
      return [key, clean(v)]
    }),
  )
}

const bytes = (side) => Buffer.byteLength(JSON.stringify(side))
const countSets = (workout) =>
  workout.reduce(
    (sum, x) => sum + (Array.isArray(x?.sets) ? x.sets.length : 0),
    0,
  )

// Lado acima de 4 KB: cada lista vira a contagem (o treino, exercícios e séries); se ainda passar, só os nomes dos campos
export function summarize(side) {
  if (!side || bytes(side) <= SUMMARY_BYTES) return side
  const short = (key, v) => {
    if (key === 'workout' && Array.isArray(v))
      return { exercises: v.length, sets: countSets(v) }
    if (Array.isArray(v)) return v.length
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      return Object.fromEntries(
        Object.entries(v).map(([k, x]) => [k, Array.isArray(x) ? x.length : x]),
      )
    }
    return v
  }
  const summary = {
    ...Object.fromEntries(
      Object.entries(side).map(([k, v]) => [k, short(k, v)]),
    ),
    summarized: true,
  }
  return bytes(summary) <= SUMMARY_BYTES
    ? summary
    : { summarized: true, fields: Object.keys(side) }
}

// Grava (ou não) um evento. Com os dois lados, guarda só o diff dos campos pedidos e não grava se nada mudou. label = o nome
// legível da entidade naquele momento (título, nome) e extra = metadados do evento (cascadeOf): os dois entram no último lado que
// existe, depois do diff. Devolve se gravou
export async function recordEvent(
  client,
  {
    action,
    entity,
    entityId,
    executionId = null,
    before = null,
    after = null,
    fields,
    label,
    extra,
  },
) {
  let b = before
  let a = after
  if (before && after) {
    const changed = diff(before, after, fields)
    if (!changed) return false
    b = changed.before
    a = changed.after
  } else if (fields) {
    b = before && pick(before, fields)
    a = after && pick(after, fields)
  }
  const meta = {
    ...(label !== undefined && label !== null ? { label } : {}),
    ...extra,
  }
  if (Object.keys(meta).length) {
    if (a) a = { ...a, ...meta }
    else if (b) b = { ...b, ...meta }
  }
  b = summarize(clean(b))
  a = summarize(clean(a))
  if (WINDOWED.has(action)) {
    const recent = await client.query(
      `SELECT 1 FROM activity_events
       WHERE entity = $1 AND entity_id = $2 AND action = $3
         AND occurred_at > now() - make_interval(secs => $4)
       LIMIT 1`,
      [entity, entityId, action, windowMs() / 1000],
    )
    if (recent.rowCount > 0) return false
  }
  await client.query(
    `INSERT INTO activity_events (action, entity, entity_id, execution_id, before, after)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      action,
      entity,
      entityId,
      executionId,
      b && JSON.stringify(b),
      a && JSON.stringify(a),
    ],
  )
  return true
}
