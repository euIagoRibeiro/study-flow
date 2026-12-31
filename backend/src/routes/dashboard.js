import { Router } from 'express'
import { z } from 'zod'
import { pool } from '../db.js'
import { isoDateTime, isUuid, validate } from '../validation.js'

// Dashboard v1: tempo dedicado (somado das sessões, estimadas inclusive;
// sobrepostas somam de propósito). Uma rota por pergunta, cada SQL com a sua
// regra de contagem à vista. Consultas prototipadas no D-0
// (tests/banco/dashboard-cases.sql), com a conta à mão
export const dashboardRouter = Router()

const ONE_YEAR_MS = 366 * 24 * 60 * 60 * 1000

// O período é [de, ate), em instantes: quem calcula a semana ou o mês é a
// tela, no fuso dela. O "até" é de verdade ("como estava até tal hora")
const periodSchema = z
  .object({
    de: isoDateTime(
      'de precisa ser uma data ISO com fuso (ex.: 2025-03-24T00:00:00-03:00)',
    ),
    ate: isoDateTime(
      'ate precisa ser uma data ISO com fuso (ex.: 2025-03-31T00:00:00-03:00)',
    ),
    fuso: z
      .string('fuso é obrigatório (ex.: America/Sao_Paulo)')
      .min(1, 'fuso é obrigatório (ex.: America/Sao_Paulo)'),
  })
  .refine((p) => p.de < p.ate, 'de precisa ser antes de ate')
  .refine(
    (p) => new Date(p.ate) - new Date(p.de) <= ONE_YEAR_MS,
    'O intervalo pode ter no máximo 1 ano',
  )

const contextSchema = z.object({
  contexto: z
    .string('contexto é obrigatório (o id de um contexto)')
    .refine(isUuid, 'contexto precisa ser um uuid'),
})

// Tags escolhidas livremente (Painel v2): de 1 a 5, de qualquer nível,
// separadas por vírgula, sem repetir
const MAX_TAGS = 5
const tagsSchema = z.object({
  tags: z
    .string('tags é obrigatório (ids separados por vírgula)')
    .transform((raw) => (raw === '' ? [] : raw.split(',')))
    .refine(
      (ids) => ids.length > 0,
      'tags é obrigatório (ids separados por vírgula)',
    )
    .refine((ids) => ids.every(isUuid), 'tags precisa ser uma lista de uuids')
    .refine((ids) => ids.length <= MAX_TAGS, `No máximo ${MAX_TAGS} tags`)
    .refine(
      (ids) => new Set(ids).size === ids.length,
      'tags tem uma tag repetida',
    ),
})

const periodBySchema = z.object({
  por: z.enum(['dia', 'semana', 'mes'], 'por precisa ser dia, semana ou mes'),
})
const unitOf = { dia: 'day', semana: 'week', mes: 'month' }

// Os nomes que o Postgres conhece: validar contra eles, não só pelo formato
let zones = null
export async function knownZone(name) {
  zones ??= new Set(
    (await pool.query('SELECT name FROM pg_timezone_names')).rows.map(
      (r) => r.name,
    ),
  )
  return zones.has(name)
}

// Valida o período (e o fuso) de qualquer rota; responde 400 sozinho
async function readPeriod(req, res) {
  const { error, data } = validate(periodSchema, req.query)
  if (error) {
    res.status(400).json({ error })
    return null
  }
  if (!(await knownZone(data.fuso))) {
    res.status(400).json({ error: `Fuso desconhecido: ${data.fuso}` })
    return null
  }
  return data
}

// O contexto (raiz) das rotas de detalhe; 404 se não existe, 400 se não é raiz
async function readContext(req, res) {
  const { error, data } = validate(contextSchema, req.query)
  if (error) {
    res.status(400).json({ error })
    return null
  }
  const found = await pool.query(
    'SELECT id, level, tracks_phase AS "tracksPhase" FROM tags WHERE id = $1',
    [data.contexto],
  )
  if (found.rowCount === 0) {
    res.status(404).json({ error: 'Contexto não encontrado' })
    return null
  }
  if (found.rows[0].level !== 1) {
    res
      .status(400)
      .json({ error: 'contexto precisa ser uma tag de nível 1 (um contexto)' })
    return null
  }
  return found.rows[0]
}

// Recorte comum ($1 = de, $2 = ate): só o pedaço de cada sessão dentro do
// período. A rodando conta até now(), e o LEAST(…, ate) a limita ao "até"
const RECORTE = `recorte AS (
    SELECT t.id AS sessao, t.task_execution_id AS execucao, t.started_at,
           GREATEST(t.started_at, $1::timestamptz) AS ini,
           LEAST(COALESCE(t.ended_at, now()), $2::timestamptz) AS fim,
           t.ended_at IS NULL AS rodando
    FROM time_entries t
    WHERE t.started_at < $2::timestamptz
      AND COALESCE(t.ended_at, now()) > $1::timestamptz
  )`
const seconds = (interval) => `round(extract(epoch FROM ${interval}))::int`

// Total = soma dos itens (fecha sempre, sem diferença de arredondamento)
const total = (items) => items.reduce((sum, item) => sum + item.seconds, 0)

// Por contexto: EXATO (uma raiz por registro; cada sessão é de um registro
// só). tagId null = "(sem tag)". Leva junto as sessões rodando (o aviso do
// cronômetro esquecido) e se há sobreposição (a nota "em paralelo")
dashboardRouter.get('/tempo-por-contexto', async (req, res) => {
  const period = await readPeriod(req, res)
  if (!period) return
  const params = [period.de, period.ate]
  const [items, running, overlap] = await Promise.all([
    pool.query(
      `WITH ${RECORTE}
       SELECT e.root_tag_id AS "tagId", ${seconds('sum(r.fim - r.ini)')} AS seconds
       FROM recorte r JOIN task_executions e ON e.id = r.execucao
       GROUP BY e.root_tag_id
       ORDER BY seconds DESC`,
      params,
    ),
    // "rodando há": desde o início dela, até o "até" (ou agora)
    pool.query(
      `WITH ${RECORTE}
       SELECT r.sessao AS "timeEntryId", r.execucao AS "executionId",
              e.task_title_at_time AS "taskTitle", r.started_at AS "startedAt",
              ${seconds('r.fim - r.started_at')} AS seconds
       FROM recorte r JOIN task_executions e ON e.id = r.execucao
       WHERE r.rodando`,
      params,
    ),
    pool.query(
      `WITH ${RECORTE}
       SELECT EXISTS (
         SELECT 1 FROM recorte a JOIN recorte b
           ON a.sessao < b.sessao AND a.ini < b.fim AND b.ini < a.fim
       ) AS overlap`,
      params,
    ),
  ])
  res.json({
    totalSeconds: total(items.rows),
    overlap: overlap.rows[0].overlap,
    running: running.rows,
    items: items.rows,
  })
})

// Por subtag (nível 2) dentro de um contexto. A mesma sessão chega por duas
// ligações quando o caminho tem nível 3 (o fechamento traz o pai), e um
// registro antigo pode ter dois temas: DISTINCT por sessão e subtag.
// tagId null = "(sem subtag)"
dashboardRouter.get('/tempo-por-subtag', async (req, res) => {
  const period = await readPeriod(req, res)
  if (!period) return
  const context = await readContext(req, res)
  if (!context) return
  const items = await pool.query(
    `WITH ${RECORTE},
     r AS (
       SELECT r.* FROM recorte r
       JOIN task_executions e ON e.id = r.execucao AND e.root_tag_id = $3
     ),
     por_sessao AS (
       SELECT DISTINCT r.sessao, r.ini, r.fim,
              CASE WHEN t.level = 2 THEN t.id ELSE t.parent_id END AS subtag
       FROM r
       JOIN task_execution_tags et ON et.task_execution_id = r.execucao
       JOIN tags t ON t.id = et.tag_id
       UNION ALL
       SELECT r.sessao, r.ini, r.fim, NULL FROM r
       WHERE NOT EXISTS (
         SELECT 1 FROM task_execution_tags et WHERE et.task_execution_id = r.execucao
       )
     )
     SELECT subtag AS "tagId", ${seconds('sum(fim - ini)')} AS seconds
     FROM por_sessao GROUP BY subtag ORDER BY seconds DESC`,
    [period.de, period.ate, context.id],
  )
  res.json({ items: items.rows })
})

// Por fase, só em contexto que usa fases: EXATO (uma fase por registro).
// phase null = "(sem fase)"
dashboardRouter.get('/tempo-por-fase', async (req, res) => {
  const period = await readPeriod(req, res)
  if (!period) return
  const context = await readContext(req, res)
  if (!context) return
  if (!context.tracksPhase) {
    return res.status(400).json({ error: 'Esse contexto não usa fases' })
  }
  const items = await pool.query(
    `WITH ${RECORTE}
     SELECT e.phase AS phase, ${seconds('sum(r.fim - r.ini)')} AS seconds
     FROM recorte r
     JOIN task_executions e ON e.id = r.execucao AND e.root_tag_id = $3
     GROUP BY e.phase ORDER BY seconds DESC`,
    [period.de, period.ate, context.id],
  )
  res.json({ items: items.rows })
})

// Por período: faixas de 1 dia, 1 semana (segunda) ou 1 mês NO FUSO pedido, cada
// sessão dividida entre as faixas que cruza. Faixa sem sessão vem do LEFT
// JOIN com r.* nulo, e LEAST/GREATEST IGNORAM NULL (LEAST(NULL, f.fim) =
// f.fim): sem o FILTER, dia vazio daria o dia inteiro (achado no D-0)
dashboardRouter.get('/tempo-por-periodo', async (req, res) => {
  const period = await readPeriod(req, res)
  if (!period) return
  const { error, data } = validate(periodBySchema, req.query)
  if (error) return res.status(400).json({ error })
  const items = await pool.query(
    `WITH ${RECORTE},
     faixas AS (
       SELECT f::date AS inicio,
              f AT TIME ZONE $3::text AS ini,
              (f + ('1 ' || $4::text)::interval) AT TIME ZONE $3::text AS fim
       FROM generate_series(
         date_trunc($4::text, $1::timestamptz AT TIME ZONE $3::text),
         $2::timestamptz AT TIME ZONE $3::text - interval '1 microsecond',
         ('1 ' || $4::text)::interval) f
     )
     SELECT to_char(f.inicio, 'YYYY-MM-DD') AS start,
            COALESCE(${seconds(
              'sum(LEAST(r.fim, f.fim) - GREATEST(r.ini, f.ini)) FILTER (WHERE r.sessao IS NOT NULL)',
            )}, 0) AS seconds
     FROM faixas f
     LEFT JOIN recorte r ON r.ini < f.fim AND r.fim > f.ini
     GROUP BY f.inicio ORDER BY f.inicio`,
    [period.de, period.ate, period.fuso, unitOf[data.por]],
  )
  res.json({ items: items.rows })
})

// Por tags escolhidas (qualquer nível; arquivada também: é histórico). Tempo
// sob cada uma: nível 1 pela raiz do registro (exato, como por contexto);
// nível 2/3 pela subárvore (t.id = X OR t.parent_id = X OR p.parent_id = X),
// NÃO só pelo fechamento gravado (quem grava o pai é a API, o banco não
// garante). DISTINCT por (tag, sessão): o mesmo registro chega por duas
// ligações. A união conta cada sessão UMA vez: tags aninhadas (Vestibular e
// Vestibular › Matemática) não somam. Itens na ordem pedida, com 0 se a tag
// não tem tempo. Prototipada no D7-0 (tests/banco/tags-cases.sql)
dashboardRouter.get('/tempo-por-tags', async (req, res) => {
  const period = await readPeriod(req, res)
  if (!period) return
  const { error, data } = validate(tagsSchema, req.query)
  if (error) return res.status(400).json({ error })
  const found = await pool.query(
    'SELECT id FROM tags WHERE id = ANY ($1::uuid[])',
    [data.tags],
  )
  if (found.rowCount !== data.tags.length) {
    return res.status(404).json({ error: 'Tag não encontrada' })
  }
  const result = await pool.query(
    `WITH ${RECORTE},
     escolhidas AS (SELECT id, level FROM tags WHERE id = ANY ($3::uuid[])),
     sob AS (
       SELECT n.id AS tag, r.sessao, r.ini, r.fim
       FROM recorte r
       JOIN task_executions e ON e.id = r.execucao
       JOIN escolhidas n ON n.level = 1 AND e.root_tag_id = n.id
       UNION
       SELECT DISTINCT n.id, r.sessao, r.ini, r.fim
       FROM recorte r
       JOIN task_execution_tags et ON et.task_execution_id = r.execucao
       JOIN tags t ON t.id = et.tag_id
       LEFT JOIN tags p ON p.id = t.parent_id
       JOIN escolhidas n ON n.level > 1
         AND (t.id = n.id OR t.parent_id = n.id OR p.parent_id = n.id)
     )
     SELECT
       (SELECT json_agg(json_build_object('tagId', n.id, 'seconds', ${seconds(
         "COALESCE((SELECT sum(s.fim - s.ini) FROM sob s WHERE s.tag = n.id), interval '0')",
       )}) ORDER BY array_position($3::uuid[], n.id))
        FROM escolhidas n) AS items,
       (SELECT ${seconds("COALESCE(sum(u.fim - u.ini), interval '0')")}
        FROM (SELECT DISTINCT sessao, ini, fim FROM sob) u) AS "unionSeconds"`,
    [period.de, period.ate, data.tags],
  )
  res.json(result.rows[0])
})

// Dias por tag: em quantos dias locais (no fuso pedido) cada tag teve tempo, o primeiro e o último no período e o
// tempo total. A sessão se divide entre os dias que cruza, como nas barras por dia (a das 23h às 01h conta nos dois);
// duração zero não conta. A pai inclui as filhas pela regra do tempo-por-tags (a raiz do registro; níveis 2 e 3 pelo
// caminho, a tag, o pai e o avô): cada (tag, sessão) e cada (tag, dia) UMA vez. Toda tag com ao menos um dia, de
// qualquer nível; arquivada também (é histórico). Ordem: dias, tempo, nome
export const DAYS_BY_TAG = `WITH ${RECORTE},
  sob AS (
    SELECT e.root_tag_id AS tag, r.sessao, r.ini, r.fim
    FROM recorte r JOIN task_executions e ON e.id = r.execucao
    WHERE e.root_tag_id IS NOT NULL
    UNION
    SELECT x.tag, r.sessao, r.ini, r.fim
    FROM recorte r
    JOIN task_execution_tags et ON et.task_execution_id = r.execucao
    JOIN tags t ON t.id = et.tag_id
    LEFT JOIN tags p ON p.id = t.parent_id
    CROSS JOIN LATERAL (VALUES (t.id), (t.parent_id), (p.parent_id)) AS x(tag)
    WHERE x.tag IS NOT NULL
  ),
  dias AS (
    SELECT DISTINCT s.tag, d::date AS dia
    FROM sob s
    CROSS JOIN LATERAL generate_series(
      date_trunc('day', s.ini AT TIME ZONE $3::text),
      date_trunc('day', (s.fim - interval '1 microsecond') AT TIME ZONE $3::text),
      interval '1 day') d
    WHERE s.fim > s.ini
  ),
  tempo AS (
    SELECT tag, ${seconds('sum(fim - ini)')} AS seconds FROM sob WHERE fim > ini GROUP BY tag
  )
  SELECT d.tag AS "tagId", count(*)::int AS days,
         to_char(min(d.dia), 'YYYY-MM-DD') AS "firstDay",
         to_char(max(d.dia), 'YYYY-MM-DD') AS "lastDay",
         t.seconds
  FROM dias d JOIN tempo t ON t.tag = d.tag JOIN tags g ON g.id = d.tag
  GROUP BY d.tag, t.seconds, g.name
  ORDER BY days DESC, t.seconds DESC, lower(g.name), d.tag`

export async function tagDays(db, de, ate, fuso) {
  return (await db.query(DAYS_BY_TAG, [de, ate, fuso])).rows
}

dashboardRouter.get('/dias-por-tag', async (req, res) => {
  const period = await readPeriod(req, res)
  if (!period) return
  res.json({ items: await tagDays(pool, period.de, period.ate, period.fuso) })
})

// Por seleção, contado POR SESSÃO (tempo dedicado). O valor de cada sessão é por seleção: a escolha
// própria dela, se tem uma pra seleção; senão a do registro. A estimada nunca tem própria (banco), então
// herda; a rodando entra com as dela, até o "até". Arquivadas contam (é histórico).
// $3/$4 = a tag do filtro e o nível dela (NULL = tudo): nível 1 pela raiz do registro, exato; 2/3 pela
// subárvore, como em tempo-por-tags, com EXISTS (o registro chega por duas ligações). A base de uma
// seleção = as sessões em que ela vale pelo caminho do registro (a global em toda; a de uma tag, quando a
// tag é a raiz ou está no fechamento). "com_alguma" conta cada sessão UMA vez (na múltipla, a mesma
// sessão está em várias opções). Seleção sem tempo escolhido não aparece
export const TIME_BY_SELECTION = `WITH ${RECORTE},
  escopo AS (
    SELECT r.sessao, r.execucao, r.ini, r.fim, e.root_tag_id
    FROM recorte r JOIN task_executions e ON e.id = r.execucao
    WHERE $3::uuid IS NULL
       OR ($4::int = 1 AND e.root_tag_id = $3::uuid)
       OR ($4::int > 1 AND EXISTS (
         SELECT 1 FROM task_execution_tags et
         JOIN tags t ON t.id = et.tag_id
         LEFT JOIN tags p ON p.id = t.parent_id
         WHERE et.task_execution_id = r.execucao
           AND (t.id = $3::uuid OR t.parent_id = $3::uuid OR p.parent_id = $3::uuid)))
  ),
  base AS (
    SELECT s.id AS selecao, r.sessao, r.ini, r.fim
    FROM escopo r JOIN selections s
      ON s.tag_id IS NULL OR s.tag_id = r.root_tag_id
      OR EXISTS (SELECT 1 FROM task_execution_tags et
                 WHERE et.task_execution_id = r.execucao AND et.tag_id = s.tag_id)
  ),
  efetivas AS (
    SELECT r.sessao, x.selection_id AS selecao, x.option_id AS opcao
    FROM escopo r JOIN time_entry_selections x ON x.time_entry_id = r.sessao
    UNION ALL
    SELECT r.sessao, es.selection_id, es.option_id
    FROM escopo r JOIN execution_selections es ON es.task_execution_id = r.execucao
    WHERE NOT EXISTS (SELECT 1 FROM time_entry_selections x
                      WHERE x.time_entry_id = r.sessao AND x.selection_id = es.selection_id)
  ),
  por_opcao AS (
    SELECT f.selecao, f.opcao, ${seconds('sum(r.fim - r.ini)')} AS seconds
    FROM efetivas f JOIN escopo r ON r.sessao = f.sessao
    GROUP BY f.selecao, f.opcao
  ),
  com_alguma AS (
    SELECT u.selecao, ${seconds('sum(r.fim - r.ini)')} AS seconds
    FROM (SELECT DISTINCT selecao, sessao FROM efetivas) u JOIN escopo r ON r.sessao = u.sessao
    GROUP BY u.selecao
  ),
  nenhuma AS (
    SELECT b.selecao, ${seconds('sum(b.fim - b.ini)')} AS seconds
    FROM base b
    WHERE NOT EXISTS (SELECT 1 FROM efetivas f WHERE f.selecao = b.selecao AND f.sessao = b.sessao)
    GROUP BY b.selecao
  )
  SELECT s.id AS "selectionId", s.multiple, c.seconds AS "chosenSeconds",
         COALESCE(n.seconds, 0) AS "noneSeconds",
         (SELECT json_agg(json_build_object('optionId', p.opcao, 'seconds', p.seconds)
                          ORDER BY p.seconds DESC, o.position, p.opcao)
          FROM por_opcao p JOIN selection_options o ON o.id = p.opcao
          WHERE p.selecao = s.id) AS options
  FROM com_alguma c JOIN selections s ON s.id = c.selecao
  LEFT JOIN nenhuma n ON n.selecao = s.id
  WHERE c.seconds > 0
  ORDER BY lower(s.name), s.id`

// A resposta da rota, a partir do TIME_BY_SELECTION (db = o pool ou um cliente numa transação). "(nenhuma)" é
// a opção null, na ordem do tempo (no empate, por último). Total = soma dos itens: na única, o tempo
// escolhido é a soma das opções; nas duas, a base é o escolhido mais a "(nenhuma)"
export async function selectionTimes(db, de, ate, tag = null) {
  const { rows } = await db.query(TIME_BY_SELECTION, [
    de,
    ate,
    tag?.id ?? null,
    tag?.level ?? null,
  ])
  return rows.map((row) => {
    const chosen = row.multiple ? row.chosenSeconds : total(row.options)
    const none =
      row.noneSeconds > 0 ? [{ optionId: null, seconds: row.noneSeconds }] : []
    return {
      selectionId: row.selectionId,
      multiple: row.multiple,
      baseSeconds: chosen + row.noneSeconds,
      chosenSeconds: chosen,
      // sort é estável: as opções seguem a ordem do SQL
      options: [...row.options, ...none].sort(
        (a, b) =>
          b.seconds - a.seconds ||
          (a.optionId === null) - (b.optionId === null),
      ),
    }
  })
}

const tagFilterSchema = z.object({
  tag: z
    .string('tag precisa ser um uuid')
    .refine(isUuid, 'tag precisa ser um uuid')
    .optional(),
})

dashboardRouter.get('/tempo-por-selecao', async (req, res) => {
  const period = await readPeriod(req, res)
  if (!period) return
  const { error, data } = validate(tagFilterSchema, req.query)
  if (error) return res.status(400).json({ error })
  let tag = null
  if (data.tag !== undefined) {
    const found = await pool.query('SELECT id, level FROM tags WHERE id = $1', [
      data.tag,
    ])
    if (found.rowCount === 0) {
      return res.status(404).json({ error: 'Tag não encontrada' })
    }
    tag = found.rows[0]
  }
  res.json({ items: await selectionTimes(pool, period.de, period.ate, tag) })
})

// Medidas: quantidades gravadas nos registros. A data é a do REGISTRO (completed_at em
// [de, ate); aberto não entra), não a das sessões. A medida é a GRAVADA no registro
// (execution_measures.measure_id), nunca a atual da tag. Medidas e tipos agrupam por
// lower(btrim(nome)) dentro de cada grupo: nomes diferentes não se somam, e o mesmo nome em
// raízes diferentes vira um bloco só quando o grupo é o período inteiro. O nome mostrado é o
// do registro mais recente do grupo (completed_at desc, id desc). `kinds` só existe se algum
// valor do grupo tem tipo; aí os sem tipo são uma linha (key/name nulos) e a soma das linhas
// fecha com o total. Uma linha por registro e valor, sem join com tags.
// `group` é a expressão SQL do grupo, sobre o registro `e` ($1 = de, $2 = ate): a mesma conta
// serve ao período inteiro (nenhum grupo), por contexto (e.root_tag_id)… Prototipada em
// tests/banco/medidas-cases.sql e tests/banco/medidas-contexto-cases.sql, com a conta à mão
function measureTotalsSql(group) {
  return `WITH v AS (
       SELECT e.id AS execucao, e.completed_at, ${group} AS grupo,
              lower(btrim(m.name)) AS mkey, btrim(m.name) AS mname,
              btrim(m.singular) AS msing,
              lower(btrim(k.name)) AS kkey, btrim(k.name) AS kname, val.quantity
       FROM execution_measure_values val
       JOIN task_executions e ON e.id = val.task_execution_id
       JOIN measures m ON m.id = val.measure_id
       LEFT JOIN measure_kinds k ON k.id = val.kind_id
       WHERE e.completed_at >= $1::timestamptz AND e.completed_at < $2::timestamptz
     ),
     por_tipo AS (
       SELECT grupo, mkey, kkey,
              (array_agg(kname ORDER BY completed_at DESC, execucao DESC))[1] AS name,
              round(sum(quantity), 2)::float8 AS quantity,
              count(DISTINCT execucao)::int AS executions
       FROM v GROUP BY grupo, mkey, kkey
     ),
     por_medida AS (
       SELECT grupo, mkey,
              (array_agg(mname ORDER BY completed_at DESC, execucao DESC))[1] AS name,
              (array_agg(msing ORDER BY completed_at DESC, execucao DESC))[1] AS singular,
              round(sum(quantity), 2)::float8 AS total,
              count(DISTINCT execucao)::int AS executions
       FROM v GROUP BY grupo, mkey
     )
     SELECT pm.grupo AS "tagId", pm.mkey AS key, pm.name, pm.singular, pm.total, pm.executions,
            COALESCE((
              SELECT json_agg(json_build_object('key', pt.kkey, 'name', pt.name,
                                                'quantity', pt.quantity,
                                                'executions', pt.executions)
                              ORDER BY pt.kkey IS NULL, pt.quantity DESC, pt.kkey)
              FROM por_tipo pt
              WHERE pt.grupo IS NOT DISTINCT FROM pm.grupo AND pt.mkey = pm.mkey
                AND EXISTS (SELECT 1 FROM por_tipo x
                            WHERE x.grupo IS NOT DISTINCT FROM pm.grupo
                              AND x.mkey = pm.mkey AND x.kkey IS NOT NULL)
            ), '[]'::json) AS kinds
     FROM por_medida pm
     ORDER BY pm.grupo NULLS LAST, pm.total DESC, pm.mkey`
}

// Período inteiro: uma entrada por medida
dashboardRouter.get('/medidas', async (req, res) => {
  const period = await readPeriod(req, res)
  if (!period) return
  const result = await pool.query(measureTotalsSql('NULL::uuid'), [
    period.de,
    period.ate,
  ])
  res.json({ items: result.rows.map(({ tagId, ...measure }) => measure) })
})

// Por contexto (raiz do registro), como tempo-por-contexto: EXATO (um registro tem uma raiz
// só). Toda medida tem raiz (execution_measures.root_tag_id é NOT NULL), então não há balde
// "(sem tag)". Contexto sem medida no período não aparece. Itens por tagId, medidas por total
dashboardRouter.get('/medidas-por-contexto', async (req, res) => {
  const period = await readPeriod(req, res)
  if (!period) return
  const result = await pool.query(measureTotalsSql('e.root_tag_id'), [
    period.de,
    period.ate,
  ])
  const byTag = new Map()
  for (const { tagId, ...measure } of result.rows) {
    if (!byTag.has(tagId)) byTag.set(tagId, [])
    byTag.get(tagId).push(measure)
  }
  res.json({
    items: [...byTag].map(([tagId, measures]) => ({ tagId, measures })),
  })
})
