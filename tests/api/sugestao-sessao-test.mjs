// Sugestão das seleções pelo ÚLTIMO USO EFETIVO (seleções por sessão, passo 5): um uso é uma sessão real e o valor que
// valia nela (a escolha própria da sessão, senão a do registro); registro sem sessão real conta uma vez. Contrato da rota
// igual ao de antes ({ items: [{ selectionId, optionIds, from }] }).
//   (i) Oráculo: numa transação DESFEITA no fim (BEGIN, apaga todas as escolhas de sessão, ROLLBACK), a consulta nova e a
//       de antes (cópia literal do HEAD de 12/12, abaixo) dão o MESMO resultado em todas as combinações de raiz e folha
//       do banco: sem escolha de sessão, a resposta é a de antes. Nada é gravado.
//   (ii) Casos com dados próprios (prefixo teste-sug): a sessão mais recente decide; a escolha própria vence a do
//       registro; sessão sem escolha própria usa a do registro; registro sem sessão usa a dele; opção arquivada sai; a
//       mesma folha continua valendo mais que a data; seleção que só a sessão tem também é sugerida.
// Sobe o app EM PROCESSO (BACKEND_DIR ou o backend real): as mutações rodam numa cópia. Dados apagados no fim.
// Uso (raiz do repo): node --env-file=backend/.env tests/api/sugestao-sessao-test.mjs
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import pg from 'pg'
import { sessionCookie } from '../sessao.mjs'
import { deleteExecutions } from '../limpeza.mjs'

if (!process.env.DATABASE_URL || !process.env.TEST_PASSWORD) {
  console.error('DATABASE_URL ou TEST_PASSWORD ausente: rode com --env-file=backend/.env')
  process.exit(2)
}
const REAL = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'backend')
const BACKEND = process.env.BACKEND_DIR ?? REAL
const mod = (file) => import(pathToFileURL(join(BACKEND, 'src', file)).href)
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const P = 'teste-sug'
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const q = async (sql, args = []) => (await pool.query(sql, args)).rows

// A consulta de ANTES (selections.js no HEAD de 12/12, antes do passo 5), copiada sem mudar nada: o oráculo
const SUGGESTION_BEFORE = `WITH path AS (
    SELECT $1::uuid AS id
    UNION SELECT $2::uuid
    UNION SELECT parent_id FROM tags WHERE id = $2::uuid),
  choices AS (
    SELECT es.selection_id, es.task_execution_id, e.completed_at, e.created_at,
      CASE $3::int
        WHEN 1 THEN NOT EXISTS (
          SELECT 1 FROM task_execution_tags et WHERE et.task_execution_id = e.id)
        WHEN 2 THEN EXISTS (
            SELECT 1 FROM task_execution_tags et
            WHERE et.task_execution_id = e.id AND et.tag_id = $2::uuid)
          AND NOT EXISTS (
            SELECT 1 FROM task_execution_tags et JOIN tags x ON x.id = et.tag_id
            WHERE et.task_execution_id = e.id AND x.parent_id = $2::uuid)
        ELSE EXISTS (
          SELECT 1 FROM task_execution_tags et
          WHERE et.task_execution_id = e.id AND et.tag_id = $2::uuid)
      END AS same_leaf
    FROM execution_selections es
    JOIN selections s ON s.id = es.selection_id AND s.active
    JOIN selection_options o ON o.id = es.option_id AND o.active
    JOIN task_executions e ON e.id = es.task_execution_id
    WHERE e.completed_at IS NOT NULL AND e.root_tag_id = $1::uuid
      AND (s.tag_id IS NULL OR s.tag_id IN (SELECT id FROM path))),
  picked AS (
    SELECT DISTINCT ON (selection_id) selection_id, task_execution_id, same_leaf
    FROM choices
    ORDER BY selection_id, same_leaf DESC, completed_at DESC, created_at DESC,
             task_execution_id DESC)
  SELECT p.selection_id AS "selectionId",
         array_agg(es.option_id ORDER BY o.position) AS "optionIds",
         CASE WHEN p.same_leaf THEN 'path' ELSE 'root' END AS "from"
  FROM picked p
  JOIN execution_selections es
    ON es.task_execution_id = p.task_execution_id AND es.selection_id = p.selection_id
  JOIN selection_options o ON o.id = es.option_id AND o.active
  JOIN selections s ON s.id = p.selection_id
  GROUP BY p.selection_id, p.same_leaf, s.name
  ORDER BY lower(s.name), p.selection_id`

const executions = []
const taskIds = []
const selectionIds = []
const tagIds = []
let server
try {
  const { SUGGESTION } = await mod('routes/selections.js')
  check('a consulta nova é exportada (SUGGESTION)', typeof SUGGESTION === 'string' && SUGGESTION.includes('time_entry_selections'))

  // ---------- (i) oráculo, antes de criar qualquer dado: tudo dentro de uma transação desfeita
  const countSessionChoices = async () => (await q('SELECT count(*)::int AS n FROM time_entry_selections'))[0].n
  const before = await countSessionChoices()
  const client = await pool.connect()
  let combos = 0
  let withItems = 0
  const differ = []
  try {
    await client.query('BEGIN')
    await client.query('DELETE FROM time_entry_selections')
    const tags = (await client.query('SELECT id, level, effective_root AS root FROM tags')).rows
    for (const root of tags.filter((t) => t.level === 1)) {
      for (const leaf of [root, ...tags.filter((t) => t.level > 1 && t.root === root.id)]) {
        const args = [root.id, leaf.id, leaf.level]
        const before = (await client.query(SUGGESTION_BEFORE, args)).rows
        const after = (await client.query(SUGGESTION, args)).rows
        combos++
        if (before.length) withItems++
        if (JSON.stringify(before) !== JSON.stringify(after)) differ.push(`${root.id.slice(-4)}/${leaf.id.slice(-4)}`)
      }
    }
  } finally {
    await client.query('ROLLBACK')
    client.release()
  }
  check(`oráculo: sem escolha de sessão, a resposta nova é a de antes em todas as ${combos} combinações de raiz e folha`, combos > 10 && differ.length === 0,
    `${differ.length} diferentes: ${differ.slice(0, 5).join(', ')}`)
  check(`oráculo: não é vazio (${withItems} combinações com sugestão)`, withItems >= 3, String(withItems))
  const after = await countSessionChoices()
  check(`a transação do oráculo foi desfeita: as ${before} escolhas de sessão do banco continuam`, before > 0 && after === before, `${before} → ${after}`)

  // ---------- (ii) casos com dados próprios
  const auth = await mod('auth.js')
  const { createApp } = await mod('app.js')
  server = createApp(auth.loadConfig(process.env)).listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done))
  const base = `http://127.0.0.1:${server.address().port}`
  const cookie = await sessionCookie(base)
  const api = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { Cookie: `sf_session=${cookie}`, 'X-StudyFlow': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    const text = await res.text()
    return { status: res.status, body: text ? JSON.parse(text) : null }
  }
  const must = async (...args) => {
    const r = await api(...args)
    if (r.status >= 300) throw new Error(`${args[0]} ${args[1]}: ${r.status} ${JSON.stringify(r.body)}`)
    return r.body
  }
  const tag = async (name, level, parent = null, root = null) => {
    const id = (await q('INSERT INTO tags (name, level, parent_id, root_id) VALUES ($1, $2, $3, $4) RETURNING id', [name, level, parent, root]))[0].id
    tagIds.push(id)
    return id
  }
  const R = await tag(`${P} R`, 1)
  const A = await tag(`${P} A`, 2, R, R)
  const names = new Map()
  const selection = async (key, multiple, options) => {
    const s = await must('POST', '/selections', { tagId: R, name: `${P} ${key}`, multiple, options })
    selectionIds.push(s.id)
    names.set(s.id, key)
    for (const o of s.options) names.set(o.id, o.name)
    return { id: s.id, o: Object.fromEntries(s.options.map((o) => [o.name, o.id])) }
  }
  const SA = await selection('SA', false, ['a1', 'a2'])
  const SB = await selection('SB', false, ['b1', 'b2'])
  const SC = await selection('SC', false, ['c1'])
  const SD = await selection('SD', true, ['d1', 'd2', 'd3'])
  const SE = await selection('SE', false, ['e1'])
  const SF = await selection('SF', false, ['f1', 'f2', 'f3'])
  const SH = await selection('SH', false, ['h1'])
  const record = async (key, day, tagList, options) => {
    const task = await must('POST', '/tasks', { title: `${P} ${key}` })
    taskIds.push(task.id)
    const r = await must('POST', '/executions', { taskId: task.id, description: P, completedAt: `2025-03-${day}T18:00:00.000Z`, rootTagId: R, tagIds: tagList, selectionOptionIds: options })
    executions.push(r.id)
    return r.id
  }
  const session = async (exec, day, hour) =>
    (await q('INSERT INTO time_entries (task_execution_id, started_at, ended_at) VALUES ($1, $2, $3) RETURNING id',
      [exec, `2025-03-${day}T${hour}:00:00.000Z`, `2025-03-${day}T${hour}:30:00.000Z`]))[0].id
  // X (dia 20, R › A): registro SA a1, SB b1, SC c1; sessão das 09 com SB b2; a das 10 com SA a2 e SH h1 (o registro não tem SH)
  const X = await record('X', 20, [A], [SA.o.a1, SB.o.b1, SC.o.c1])
  const x1 = await session(X, 20, '09')
  const x2 = await session(X, 20, '10')
  await must('PUT', `/time-entries/${x1}/selections`, { selectionOptionIds: [SB.o.b2] })
  await must('PUT', `/time-entries/${x2}/selections`, { selectionOptionIds: [SA.o.a2, SH.o.h1] })
  // Y (dia 19, R › A): registro SD d1; a sessão escolheu d2 e d3, e d2 foi arquivada depois
  const Y = await record('Y', 19, [A], [SD.o.d1])
  const y1 = await session(Y, 19, '10')
  await must('PUT', `/time-entries/${y1}/selections`, { selectionOptionIds: [SD.o.d2, SD.o.d3] })
  await q('UPDATE selection_options SET active = false WHERE id = $1', [SD.o.d2])
  // Z (dia 18, R › A): registro SE e1, sem sessão nenhuma
  await record('Z', 18, [A], [SE.o.e1])
  // V (dia 17, R › A): registro SF f1, sem sessão; W (dia 21, só R, sem subtag): registro SF f2, sessão com SF f3
  await record('V', 17, [A], [SF.o.f1])
  const W = await record('W', 21, [], [SF.o.f2])
  const w1 = await session(W, 21, '10')
  await must('PUT', `/time-entries/${w1}/selections`, { selectionOptionIds: [SF.o.f3] })

  const shape = (items) => (items ?? []).map((i) => `${names.get(i.selectionId)}:${i.optionIds.map((o) => names.get(o)).join('+')}@${i.from}`).join(' | ')
  let r = await api('GET', `/selections/sugestao?rootTagId=${R}&tagId=${A}`)
  check('contrato igual: 200 e itens só com selectionId, optionIds e from', r.status === 200 && Array.isArray(r.body?.items) &&
    r.body.items.every((i) => JSON.stringify(Object.keys(i)) === JSON.stringify(['selectionId', 'optionIds', 'from'])), JSON.stringify(r.body).slice(0, 200))
  const leafA = shape(r.body?.items)
  const has = (text, part) => text.split(' | ').includes(part)
  check('a escolha própria da sessão mais recente vence a do registro (SA: a2)', has(leafA, 'SA:a2@path'), leafA)
  check('a última sessão decide: ela seguia o registro, então b1 (a b2 era de uma sessão anterior)', has(leafA, 'SB:b1@path'), leafA)
  check('nenhuma sessão escolheu: vale a do registro (SC: c1)', has(leafA, 'SC:c1@path'), leafA)
  check('opção arquivada sai da escolha da sessão (SD: só d3)', has(leafA, 'SD:d3@path'), leafA)
  check('registro sem sessão: vale o registro (SE: e1)', has(leafA, 'SE:e1@path'), leafA)
  check('a mesma folha vale mais que a data (SF: f1 de V, não f3 de W, que é mais novo e sem subtag)', has(leafA, 'SF:f1@path'), leafA)
  check('seleção que só a sessão tem também é sugerida (SH: h1)', has(leafA, 'SH:h1@path'), leafA)
  check('nada além das 7, na ordem do nome', leafA === 'SA:a2@path | SB:b1@path | SC:c1@path | SD:d3@path | SE:e1@path | SF:f1@path | SH:h1@path', leafA)
  r = await api('GET', `/selections/sugestao?rootTagId=${R}`)
  const rootOnly = shape(r.body?.items)
  check('só a raiz: o registro sem subtag (W) é a mesma folha, e a sessão dele decide (SF: f3)', has(rootOnly, 'SF:f3@path'), rootOnly)
  check('só a raiz: os outros vêm da raiz, com o mesmo último uso', rootOnly === 'SA:a2@root | SB:b1@root | SC:c1@root | SD:d3@root | SE:e1@root | SF:f3@path | SH:h1@root', rootOnly)
} catch (err) {
  check('a bateria rodou até o fim sem exceção', false, err.stack?.split('\n').slice(0, 2).join(' '))
} finally {
  await new Promise((done) => (server ? server.close(done) : done()))
  await deleteExecutions(pool, executions)
  if (taskIds.length) await pool.query('DELETE FROM tasks WHERE id = ANY($1::uuid[])', [taskIds])
  if (selectionIds.length) {
    await pool.query('DELETE FROM selection_options WHERE selection_id = ANY($1::uuid[])', [selectionIds])
    await pool.query('DELETE FROM selections WHERE id = ANY($1::uuid[])', [selectionIds])
  }
  if (tagIds.length) {
    await pool.query('DELETE FROM tags WHERE id = ANY($1::uuid[]) AND level > 1', [tagIds])
    await pool.query('DELETE FROM tags WHERE id = ANY($1::uuid[])', [tagIds])
  }
  const left = (await q(`SELECT (SELECT count(*) FROM tasks WHERE title LIKE $1)::int + (SELECT count(*) FROM selections WHERE name LIKE $1)::int
    + (SELECT count(*) FROM tags WHERE name LIKE $1)::int + (SELECT count(*) FROM task_executions WHERE description = $2)::int AS n`, [`${P}%`, P]))[0].n
  check('dados de teste apagados', left === 0, `${left} sobrando`)
  const ok = results.filter(Boolean).length
  console.log(`\n${ok} de ${results.length}`)
  process.exitCode = ok === results.length && ok > 0 ? 0 : 1
  await pool.end()
  process.exit()
}
