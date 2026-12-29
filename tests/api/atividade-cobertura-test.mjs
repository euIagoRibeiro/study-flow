// Cobertura da Atividade (fatia 1a, commit (iii)): toda rota de escrita deixa evento. App EM PROCESSO (BACKEND_DIR ou o real).
// (a) Estática: as rotas de escrita lidas do código (Router.post/put/patch/delete + a montagem do app.js) batem uma a uma com os
//     cenários daqui; rota nova sem cenário FALHA.
// (b) Dinâmica: cada cenário faz uma mudança real e confere pelo menos 1 evento da ação, da entidade e do id esperados, todos os
//     eventos do pedido com o mesmo par (tx, occurred_at); uma recusa por rota não deixa evento; um pedido sem mudança não deixa evento.
// Só conta eventos de depois do maior id do começo de cada pedido e das entidades que a bateria criou (a tabela só aceita inserção:
// os eventos dos testes ficam). Dados próprios (prefixo teste-atvc), apagados no fim; pausa a sessão rodando do seed e a devolve.
// Uso (raiz do repo): node --env-file=backend/.env tests/api/atividade-cobertura-test.mjs
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import pg from 'pg'
import { sessionCookie } from '../sessao.mjs'
import { deleteExecutions, pauseRunning, resumeRunning } from '../limpeza.mjs'

if (!process.env.DATABASE_URL || !process.env.TEST_PASSWORD) {
  console.error('DATABASE_URL ou TEST_PASSWORD ausente: rode com --env-file=backend/.env')
  process.exit(2)
}
const REAL = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'backend')
const BACKEND = process.env.BACKEND_DIR ?? REAL
const mod = (file) => import(pathToFileURL(join(BACKEND, 'src', file)).href)
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const P = 'teste-atvc'
const GHOST = '00000000-0000-4000-8000-000000000000'
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}


// ---- (a) as rotas de escrita, lidas do código
function writeRoutes() {
  const app = readFileSync(join(BACKEND, 'src', 'app.js'), 'utf8')
  const mounts = Object.fromEntries([...app.matchAll(/\['(\/[\w-]+)', (\w+)Router\]/g)].map((m) => [m[2], m[1]]))
  const dir = join(BACKEND, 'src', 'routes')
  const found = []
  for (const file of readdirSync(dir)) {
    const text = readFileSync(join(dir, file), 'utf8')
    for (const m of text.matchAll(/(\w+)Router\.(post|put|patch|delete)\(\s*'([^']*)'/g)) {
      const base = mounts[m[1]]
      found.push(`${m[2].toUpperCase()} ${base ?? `?${m[1]}`}${m[3] === '/' ? '' : m[3]}`)
    }
  }
  return found.sort()
}

let BASE = ''
async function api(method, path, body) {
  const headers = { Cookie: `sf_session=${await sessionCookie(BASE)}`, 'X-StudyFlow': '1' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(8000) })
  const text = await res.text()
  let parsed = null
  try { parsed = text ? JSON.parse(text) : null } catch { parsed = text }
  return { status: res.status, body: parsed, text }
}
const detail = (r) => `status ${r.status} ${r.text?.slice(0, 160)}`
const known = new Set()
const mine = (id) => { known.add(id); return id }
const maxId = async () => Number((await pool.query('SELECT coalesce(max(id), 0) AS m FROM activity_events')).rows[0].m)
const eventsAfter = async (from) => (await pool.query(
  `SELECT action, entity, entity_id AS "entityId", tx::text, occurred_at::text AS at FROM activity_events
   WHERE id > $1 AND entity_id = ANY($2::uuid[]) ORDER BY id`, [from, [...known]])).rows

async function cleanAll() {
  const ex = await pool.query('SELECT e.id FROM task_executions e JOIN tasks t ON t.id = e.task_id WHERE t.title LIKE $1', [`${P}%`])
  await deleteExecutions(pool, ex.rows.map((r) => r.id))
  await pool.query('DELETE FROM works WHERE title LIKE $1', [`${P}%`])
  await pool.query('DELETE FROM exercises WHERE name LIKE $1', [`${P}%`])
  await pool.query('DELETE FROM measure_kinds WHERE measure_id IN (SELECT id FROM measures WHERE name LIKE $1)', [`${P}%`])
  await pool.query('DELETE FROM measures WHERE name LIKE $1', [`${P}%`])
  await pool.query('DELETE FROM selection_options WHERE selection_id IN (SELECT id FROM selections WHERE name LIKE $1)', [`${P}%`])
  await pool.query('DELETE FROM selections WHERE name LIKE $1', [`${P}%`])
  for (const level of [3, 2, 1]) await pool.query('DELETE FROM tags WHERE name LIKE $1 AND level = $2', [`${P}%`, level])
  await pool.query('DELETE FROM tasks WHERE title LIKE $1', [`${P}%`])
}

const covered = new Set()
// A linha que a rota gravou: o xmin dela é a transação do pedido (o tx do evento, em 32 bits). Prova que o evento entrou NA transação
const TABLE = { tarefa: 'tasks', tag: 'tags', exercicio: 'exercises', medida: 'measures', tipo_medida: 'measure_kinds', selecao: 'selections', opcao: 'selection_options',
  obra: 'works', registro: 'task_executions', sessao: 'time_entries' }
// Um pedido que muda algo: pelo menos 1 evento da ação na entidade, e todos os eventos do pedido no mesmo par (tx, occurred_at)
async function changes(route, [method, path, body], status, expected) {
  covered.add(route)
  const from = await maxId()
  const r = await api(method, path, body)
  if (r.status === 201 && r.body?.id) mine(r.body.id)
  const ev = await eventsAfter(from)
  const id = typeof expected.entityId === 'function' ? expected.entityId(r) : expected.entityId
  const hit = ev.filter((e) => e.action === expected.action && e.entity === expected.action.split('.')[0] && e.entityId === id)
  check(`${route}: ${status} e o evento ${expected.action}`, r.status === status && hit.length >= 1,
    `${detail(r)}; eventos: ${ev.map((e) => e.action).join(',') || 'nenhum'}`)
  check(`${route}: os eventos do pedido na mesma transação (um par tx, occurred_at)`, ev.length > 0 && new Set(ev.map((e) => `${e.tx} ${e.at}`)).size === 1, `${ev.length} eventos`)
  // Treino e escolhas da sessão só travam a linha do registro ou da sessão (gravam nas filhas): sem xmin a conferir
  if (method !== 'DELETE' && hit.length && expected.xmin !== false) {
    const entity = expected.action.split('.')[0]
    const row = (await pool.query(`SELECT xmin::text AS x FROM ${TABLE[entity]} WHERE id = $1`, [id])).rows[0]
    const tx32 = String(BigInt(hit[0].tx) % 4294967296n)
    check(`${route}: o evento é da transação que gravou a linha (xmin = tx)`, row?.x === tx32, `xmin ${row?.x}, tx ${tx32}`)
  }
  return r
}
// Recusa e pedido sem mudança: nenhum evento
async function silent(route, label, [method, path, body], status) {
  const from = await maxId()
  const r = await api(method, path, body)
  const ev = await eventsAfter(from)
  check(`${route}: ${label} (${status}) não deixa evento`, r.status === status && ev.length === 0, `${detail(r)}; eventos: ${ev.map((e) => e.action).join(',')}`)
}

await cleanAll()
const seedSession = await pauseRunning(pool)
let server
try {
  // (a)
  const routes = writeRoutes()
  check('o código tem rotas de escrita (≥ 31)', routes.length >= 31, `${routes.length}`)
  const auth = await mod('auth.js')
  const { createApp } = await mod('app.js')
  server = createApp(auth.loadConfig(process.env)).listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done))
  BASE = `http://127.0.0.1:${server.address().port}`
  const must = async (method, path, body) => {
    const r = await api(method, path, body)
    if (r.status >= 300) throw new Error(`preparação ${method} ${path}: ${detail(r)}`)
    if (r.body?.id) mine(r.body.id)
    return r.body
  }

  // ---- (b) tarefa
  let r = await changes('POST /tasks', ['POST', '/tasks', { title: `${P} tarefa` }], 201, { action: 'tarefa.criada', entityId: (x) => x.body.id })
  const T = r.body.id
  await silent('POST /tasks', 'recusa', ['POST', '/tasks', { title: '  ' }], 400)
  await changes('PATCH /tasks/:id', ['PATCH', `/tasks/${T}`, { frequency: 'daily' }], 200, { action: 'tarefa.editada', entityId: T })
  await silent('PATCH /tasks/:id', 'sem mudança', ['PATCH', `/tasks/${T}`, { frequency: 'daily' }], 200)
  await silent('PATCH /tasks/:id', 'recusa', ['PATCH', `/tasks/${GHOST}`, { frequency: 'daily' }], 404)

  // ---- tag
  r = await changes('POST /tags', ['POST', '/tags', { name: `${P} raiz` }], 201, { action: 'tag.criada', entityId: (x) => x.body.id })
  const R = r.body.id
  await silent('POST /tags', 'recusa', ['POST', '/tags', { name: `${P} raiz` }], 409)
  const C = (await must('POST', '/tags', { name: `${P} filha`, parentId: R })).id
  await changes('PATCH /tags/:id', ['PATCH', `/tags/${R}`, { name: `${P} raiz 2` }], 200, { action: 'tag.editada', entityId: R })
  await silent('PATCH /tags/:id', 'sem mudança', ['PATCH', `/tags/${R}`, { name: `${P} raiz 2` }], 200)
  await silent('PATCH /tags/:id', 'recusa', ['PATCH', `/tags/${C}`, { tracksPhase: true }], 400)
  const D = (await must('POST', '/tags', { name: `${P} apagar` })).id
  await changes('DELETE /tags/:id', ['DELETE', `/tags/${D}`], 204, { action: 'tag.apagada', entityId: D })
  await silent('DELETE /tags/:id', 'recusa', ['DELETE', `/tags/${R}`], 409)

  // ---- exercício
  r = await changes('POST /exercises', ['POST', '/exercises', { name: `${P} exercício` }], 201, { action: 'exercicio.criado', entityId: (x) => x.body.id })
  const X = r.body.id
  await silent('POST /exercises', 'recusa', ['POST', '/exercises', { name: `${P} exercício` }], 409)
  const X2 = (await must('POST', '/exercises', { name: `${P} exercício 2` })).id
  await changes('PATCH /exercises/:id', ['PATCH', `/exercises/${X}`, { name: `${P} exercício 1` }], 200, { action: 'exercicio.editado', entityId: X })
  await silent('PATCH /exercises/:id', 'sem mudança', ['PATCH', `/exercises/${X}`, { name: `${P} exercício 1` }], 200)
  await silent('PATCH /exercises/:id', 'recusa', ['PATCH', `/exercises/${X}`, { name: `${P} exercício 2` }], 409)
  await changes('DELETE /exercises/:id', ['DELETE', `/exercises/${X2}`], 204, { action: 'exercicio.apagado', entityId: X2 })
  await silent('DELETE /exercises/:id', 'recusa', ['DELETE', `/exercises/${GHOST}`], 404)

  // ---- medida e tipo
  const RM = (await must('POST', '/tags', { name: `${P} medida` })).id
  r = await changes('POST /measures', ['POST', '/measures', { tagId: RM, name: `${P} páginas`, singular: `${P} página`, kinds: [`${P} lida`] }], 201,
    { action: 'medida.criada', entityId: (x) => x.body.id })
  const M = r.body.id
  await silent('POST /measures', 'recusa', ['POST', '/measures', { tagId: RM, name: `${P} outra`, singular: `${P} outra` }], 409)
  await changes('PATCH /measures/:id', ['PATCH', `/measures/${M}`, { singular: `${P} folha` }], 200, { action: 'medida.editada', entityId: M })
  await silent('PATCH /measures/:id', 'sem mudança', ['PATCH', `/measures/${M}`, { singular: `${P} folha` }], 200)
  await silent('PATCH /measures/:id', 'recusa', ['PATCH', `/measures/${GHOST}`, { singular: `${P} x` }], 404)
  r = await changes('POST /measures/:id/kinds', ['POST', `/measures/${M}/kinds`, { name: `${P} relida` }], 201, { action: 'tipo_medida.criado', entityId: (x) => x.body.id })
  const K = r.body.id
  await silent('POST /measures/:id/kinds', 'recusa', ['POST', `/measures/${M}/kinds`, { name: `${P} relida` }], 409)
  await changes('PATCH /measure-kinds/:id', ['PATCH', `/measure-kinds/${K}`, { name: `${P} revista` }], 200, { action: 'tipo_medida.editado', entityId: K })
  await silent('PATCH /measure-kinds/:id', 'sem mudança', ['PATCH', `/measure-kinds/${K}`, { name: `${P} revista` }], 200)
  await silent('PATCH /measure-kinds/:id', 'recusa', ['PATCH', `/measure-kinds/${GHOST}`, { name: `${P} x` }], 404)
  await changes('DELETE /measure-kinds/:id', ['DELETE', `/measure-kinds/${K}`], 204, { action: 'tipo_medida.apagado', entityId: K })
  await silent('DELETE /measure-kinds/:id', 'recusa', ['DELETE', `/measure-kinds/${GHOST}`], 404)
  await changes('DELETE /measures/:id', ['DELETE', `/measures/${M}`], 204, { action: 'medida.apagada', entityId: M })
  await silent('DELETE /measures/:id', 'recusa', ['DELETE', `/measures/${GHOST}`], 404)

  // ---- seleção e opção
  const RS = (await must('POST', '/tags', { name: `${P} seleção` })).id
  r = await changes('POST /selections', ['POST', '/selections', { tagId: RS, name: `${P} meio`, options: [`${P} papel`, `${P} tela`] }], 201,
    { action: 'selecao.criada', entityId: (x) => x.body.id })
  const S = r.body.id
  const [O1] = r.body.options.map((o) => mine(o.id))
  await silent('POST /selections', 'recusa', ['POST', '/selections', { tagId: GHOST, name: `${P} x`, options: ['a'] }], 400)
  await changes('PATCH /selections/:id', ['PATCH', `/selections/${S}`, { multiple: true }], 200, { action: 'selecao.editada', entityId: S })
  await silent('PATCH /selections/:id', 'sem mudança', ['PATCH', `/selections/${S}`, { multiple: true }], 200)
  await silent('PATCH /selections/:id', 'recusa', ['PATCH', `/selections/${GHOST}`, { multiple: true }], 404)
  r = await changes('POST /selection-options', ['POST', '/selection-options', { selectionId: S, name: `${P} lousa` }], 201, { action: 'opcao.criada', entityId: (x) => x.body.id })
  const O3 = r.body.id
  await silent('POST /selection-options', 'recusa', ['POST', '/selection-options', { selectionId: S, name: `${P} lousa` }], 409)
  await changes('PATCH /selection-options/:id', ['PATCH', `/selection-options/${O1}`, { name: `${P} caderno` }], 200, { action: 'opcao.editada', entityId: O1 })
  await silent('PATCH /selection-options/:id', 'sem mudança', ['PATCH', `/selection-options/${O1}`, { name: `${P} caderno` }], 200)
  await silent('PATCH /selection-options/:id', 'recusa', ['PATCH', `/selection-options/${GHOST}`, { name: `${P} x` }], 404)
  await changes('DELETE /selection-options/:id', ['DELETE', `/selection-options/${O3}`], 204, { action: 'opcao.apagada', entityId: O3 })
  await silent('DELETE /selection-options/:id', 'recusa', ['DELETE', `/selection-options/${GHOST}`], 404)
  await changes('DELETE /selections/:id', ['DELETE', `/selections/${S}`], 204, { action: 'selecao.apagada', entityId: S })
  await silent('DELETE /selections/:id', 'recusa', ['DELETE', `/selections/${GHOST}`], 404)

  // ---- obra
  const RW = (await must('POST', '/tags', { name: `${P} obras` })).id
  const TW = (await must('POST', '/tasks', { title: `${P} ler` })).id
  r = await changes('POST /works', ['POST', '/works', { title: `${P} obra`, defaultTagId: RW, defaultTaskId: TW }], 201, { action: 'obra.criada', entityId: (x) => x.body.id })
  const W = r.body.id
  await silent('POST /works', 'recusa', ['POST', '/works', { title: `${P} obra`, defaultTagId: RW, defaultTaskId: TW }], 409)
  await changes('PATCH /works/:id', ['PATCH', `/works/${W}`, { status: 'pausado' }], 200, { action: 'obra.editada', entityId: W })
  await silent('PATCH /works/:id', 'sem mudança', ['PATCH', `/works/${W}`, { status: 'pausado' }], 200)
  await silent('PATCH /works/:id', 'recusa', ['PATCH', `/works/${GHOST}`, { status: 'pausado' }], 404)
  const W2 = (await must('POST', '/works', { title: `${P} obra 2`, defaultTagId: RW, defaultTaskId: TW })).id
  await changes('DELETE /works/:id', ['DELETE', `/works/${W2}`], 204, { action: 'obra.apagada', entityId: W2 })

  // ---- registro
  const day = (hh) => `2025-03-14T${String(hh).padStart(2, '0')}:00:00.000Z`
  r = await changes('POST /executions', ['POST', '/executions', { taskId: TW, description: 'frase inventada', completedAt: day(10), workId: W }], 201,
    { action: 'registro.criado', entityId: (x) => x.body.id })
  const E = r.body.id
  await silent('POST /executions', 'recusa', ['POST', '/executions', { taskId: GHOST, completedAt: day(10) }], 400)
  await silent('DELETE /works/:id', 'recusa', ['DELETE', `/works/${W}`], 409)
  await changes('PUT /executions/:id', ['PUT', `/executions/${E}`, { description: 'outra frase inventada', completedAt: day(10) }], 200, { action: 'registro.editado', entityId: E })
  await silent('PUT /executions/:id', 'sem mudança', ['PUT', `/executions/${E}`, { description: 'outra frase inventada', completedAt: day(10) }], 200)
  await silent('PUT /executions/:id', 'recusa', ['PUT', `/executions/${GHOST}`, { description: null, completedAt: day(10) }], 404)
  const RT = (await must('POST', '/tags', { name: `${P} treino` })).id
  await must('PATCH', `/tags/${RT}`, { tracksWorkout: true })
  const XT = (await must('POST', '/exercises', { name: `${P} supino` })).id
  const TT = (await must('POST', '/tasks', { title: `${P} treinar` })).id
  const ET = (await must('POST', '/executions', { taskId: TT, completedAt: day(11), rootTagId: RT })).id
  await changes('PUT /executions/:id/workout', ['PUT', `/executions/${ET}/workout`, { workout: [{ exerciseId: XT, sets: [{ reps: 8 }] }] }], 200,
    { action: 'registro.treino_salvo', entityId: ET, xmin: false })
  await silent('PUT /executions/:id/workout', 'recusa', ['PUT', `/executions/${GHOST}/workout`, { workout: [] }], 404)

  // ---- sessão
  const TS = (await must('POST', '/tasks', { title: `${P} cronometrar` })).id
  const EO = (await must('POST', '/executions', { taskId: TS, completedAt: null })).id
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString()
  const start = ago(30)
  r = await changes('POST /time-entries', ['POST', '/time-entries', { taskExecutionId: EO, startedAt: start }], 201, { action: 'sessao.iniciada', entityId: (x) => x.body.id })
  const SO = r.body.id
  await silent('POST /time-entries', 'recusa', ['POST', '/time-entries', { taskExecutionId: EO, startedAt: ago(5) }], 409)
  const end = ago(10)
  await changes('PUT /time-entries/:id', ['PUT', `/time-entries/${SO}`, { startedAt: start, endedAt: end }], 200, { action: 'sessao.pausada', entityId: SO })
  await silent('PUT /time-entries/:id', 'sem mudança', ['PUT', `/time-entries/${SO}`, { startedAt: start, endedAt: end }], 200)
  await silent('PUT /time-entries/:id', 'recusa', ['PUT', `/time-entries/${GHOST}`, { startedAt: start, endedAt: end }], 404)
  await changes('PATCH /time-entries/:id', ['PATCH', `/time-entries/${SO}`, { note: 'frase inventada da sessão' }], 200, { action: 'sessao.nota_editada', entityId: SO })
  const EE = (await must('POST', '/executions', { taskId: TT, completedAt: day(12), estimatedMinutes: 10 })).id
  const SE = mine((await pool.query('SELECT id FROM time_entries WHERE task_execution_id = $1 AND estimated', [EE])).rows[0].id)
  await silent('PATCH /time-entries/:id', 'recusa', ['PATCH', `/time-entries/${SE}`, { note: 'frase inventada' }], 400)
  const RS2 = (await must('POST', '/tags', { name: `${P} sessão` })).id
  const SEL = await must('POST', '/selections', { tagId: RS2, name: `${P} local`, options: [`${P} casa`, `${P} rua`] })
  const OPT = mine(SEL.options[0].id)
  const ES = (await must('POST', '/executions', { taskId: TT, completedAt: day(13), rootTagId: RS2 })).id
  const insert = async (from, to) => mine((await pool.query('INSERT INTO time_entries (task_execution_id, started_at, ended_at) VALUES ($1, $2, $3) RETURNING id', [ES, from, to])).rows[0].id)
  const S1 = await insert('2025-03-14T11:00:00Z', '2025-03-14T11:30:00Z')
  const S2 = await insert('2025-03-14T12:00:00Z', '2025-03-14T12:30:00Z')
  await changes('PUT /time-entries/:id/selections', ['PUT', `/time-entries/${S1}/selections`, { selectionOptionIds: [OPT] }], 200,
    { action: 'sessao.selecoes_editadas', entityId: S1, xmin: false })
  await silent('PUT /time-entries/:id/selections', 'sem mudança', ['PUT', `/time-entries/${S1}/selections`, { selectionOptionIds: [OPT] }], 200)
  await silent('PUT /time-entries/:id/selections', 'recusa', ['PUT', `/time-entries/${SE}/selections`, { selectionOptionIds: [] }], 400)
  await changes('DELETE /time-entries/:id', ['DELETE', `/time-entries/${S2}`], 200, { action: 'sessao.excluida', entityId: S2 })
  await silent('DELETE /time-entries/:id', 'recusa', ['DELETE', `/time-entries/${S1}`], 409)

  // ---- (a) cada rota do código tem cenário (ou está nomeada como pendente), e nenhum cenário sobra
  const missing = routes.filter((x) => !covered.has(x))
  check('toda rota de escrita do código tem cenário de cobertura', missing.length === 0, `sem cenário: ${missing.join(', ')}`)
  const ghosts = [...covered].filter((x) => !routes.includes(x))
  check('nenhum cenário de rota que não existe', ghosts.length === 0, ghosts.join(', '))
  check('as 31 rotas de escrita cobertas', covered.size === 31, `${covered.size}`)
} catch (err) {
  check(`bateria sem erro inesperado: ${err.message}`, false)
} finally {
  server?.close()
  await cleanAll().catch((err) => check(`limpeza: ${err.message}`, false))
  await resumeRunning(pool, seedSession)
  const left = await pool.query(`SELECT (SELECT count(*) FROM tasks WHERE title LIKE $1) + (SELECT count(*) FROM tags WHERE name LIKE $1)
    + (SELECT count(*) FROM exercises WHERE name LIKE $1) + (SELECT count(*) FROM measures WHERE name LIKE $1)
    + (SELECT count(*) FROM selections WHERE name LIKE $1) + (SELECT count(*) FROM works WHERE title LIKE $1) AS n`, [`${P}%`])
  check('nada de teste sobrou (fora os eventos, que ficam)', Number(left.rows[0].n) === 0)
  await pool.end()
}
const passed = results.filter(Boolean).length
console.log(`\n${passed} de ${results.length}`)
process.exit(passed === results.length && results.length > 0 ? 0 : 1)
