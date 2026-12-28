// Caracterização das 17 rotas de escrita que passam a rodar numa transação (Atividade, fatia 1a, commit (i)). Sobe o app EM
// PROCESSO (BACKEND_DIR ou o backend real) numa porta própria e afirma, rota a rota, o sucesso e CADA ramo de erro: status e corpo
// exatos, o código do banco que provocou a recusa (23505, 23503, 23514…, lido no pg do próprio servidor), "nada gravado" depois de
// cada recusa (impressão digital da tabela no banco) e um pedido certo logo depois de cada recusa (a conexão não fica presa numa
// transação abortada). No fim, 45 recusas seguidas antes de um sucesso (o pool de 10 não se esgota).
// TR_SAIDA=antes|depois grava uma linha por caso em tests/out/transacao-rotas-<rótulo>.txt, para comparar por diff (ids e datas
// mascarados). Dados próprios (prefixo teste-tx), apagados no começo e no fim; pausa a sessão rodando do seed e devolve a linha exata.
// Uso (raiz do repo): node --env-file=backend/.env tests/api/transacao-rotas-test.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import pg from 'pg'
import { sessionCookie } from '../sessao.mjs'
import { deleteExecutions, pauseRunning, resumeRunning } from '../limpeza.mjs'

if (!process.env.DATABASE_URL || !process.env.TEST_PASSWORD) {
  console.error('DATABASE_URL ou TEST_PASSWORD ausente: rode com --env-file=backend/.env')
  process.exit(2)
}
const HERE = dirname(fileURLToPath(import.meta.url))
const REAL = join(HERE, '..', '..', 'backend')
const BACKEND = process.env.BACKEND_DIR ?? REAL
const mod = (file) => import(pathToFileURL(join(BACKEND, 'src', file)).href)
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const P = 'teste-tx'
const GHOST = '00000000-0000-4000-8000-000000000000'
const LABEL = process.env.TR_SAIDA
const results = []
const out = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}

// Os erros do banco que o SERVIDOR recebeu: o pg dele (o mesmo módulo que o db.js importa), nunca o desta bateria
const pgServer = createRequire(join(BACKEND, 'src', 'db.js'))('pg')
let dbCodes = []
const note = (err) => {
  if (err?.code) dbCodes.push(err.constraint ? `${err.code} ${err.constraint}` : err.code)
}
const originalQuery = pgServer.Client.prototype.query
pgServer.Client.prototype.query = function (...args) {
  const last = args[args.length - 1]
  if (typeof last === 'function') {
    args[args.length - 1] = function (err, ...rest) {
      note(err)
      return last.call(this, err, ...rest)
    }
    return originalQuery.apply(this, args)
  }
  const result = originalQuery.apply(this, args)
  if (result && typeof result.then === 'function') result.then(null, note)
  return result
}

let BASE = ''
// Servidor que parou de responder (conexões presas, pool esgotado): três pedidos seguidos sem resposta encerram a rodada
let silent = 0
async function api(method, path, body) {
  if (silent >= 3) throw new Error('o servidor não respondeu a 3 pedidos seguidos')
  const headers = { Cookie: `sf_session=${await sessionCookie(BASE)}`, 'X-StudyFlow': '1' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  try {
    const res = await fetch(BASE + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    })
    const text = await res.text()
    let parsed = null
    try { parsed = text ? JSON.parse(text) : null } catch { parsed = text }
    silent = 0
    return { status: res.status, body: parsed, text }
  } catch (err) {
    silent++
    return { status: `sem resposta (${err.name})`, body: null, text: '' }
  }
}
const detail = (r) => `status ${r.status} ${r.text?.slice(0, 200)}`

// Ids conhecidos viram nomes; outros uuids e datas, marcadores: a saída fica igual entre rodadas
const names = new Map()
const known = (id, name) => { names.set(id, name); return id }
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
const mask = (text) =>
  (text ?? '')
    .replace(UUID, (id) => (names.has(id) ? `<${names.get(id)}>` : '<uuid>'))
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})/g, '<data>')

const TABLES = {
  tasks: 'tasks', tags: 'tags', exercises: 'exercises', measures: 'measures', kinds: 'measure_kinds',
  options: 'selection_options', works: 'works', entries: 'time_entries',
}
async function fingerprint(tables) {
  const parts = []
  for (const table of tables) {
    const { rows } = await pool.query(`SELECT md5(coalesce(string_agg(t::text, ',' ORDER BY t::text), '')) AS h FROM ${table} t`)
    parts.push(rows[0].h)
  }
  return parts.join('|')
}

// Um caso: o pedido, o que a resposta tem que ser, o código do banco esperado (null = nenhum) e as tabelas que não podem mudar
// numa recusa (ou que têm que mudar num sucesso)
async function run(route, name, request, expect) {
  const tables = (expect.tables ?? []).map((t) => TABLES[t])
  const before = tables.length ? await fingerprint(tables) : null
  dbCodes = []
  const r = await api(request[0], request[1], request[2])
  const codes = [...dbCodes]
  const changed = tables.length ? before !== (await fingerprint(tables)) : null
  const who = `${route} · ${name}`
  check(`${who}: status ${expect.status}`, r.status === expect.status, detail(r))
  if ('error' in expect) check(`${who}: corpo exato`, r.body?.error === expect.error && Object.keys(r.body ?? {}).length === (expect.keys ?? 1), detail(r))
  if (expect.body) check(`${who}: corpo`, expect.body(r.body), detail(r))
  const wantDb = expect.db ?? null
  check(`${who}: banco ${wantDb ?? 'sem erro'}`, wantDb === null ? codes.length === 0 : codes.length === 1 && codes[0].startsWith(wantDb), codes.join(', ') || 'nenhum')
  if (changed !== null) {
    const written = expect.status < 300
    check(`${who}: ${written ? 'gravou' : 'nada gravado'}`, changed === written, `mudou: ${changed}`)
  }
  if (typeof r.status !== 'number' || r.status >= 400) {
    const next = await api('GET', '/tasks')
    check(`${who}: o pedido seguinte funciona`, next.status === 200, detail(next))
  }
  out.push(`${who} → ${r.status} ${mask(r.text)} · banco: ${codes.join(', ') || '—'} · gravado: ${changed === null ? '—' : changed ? 'sim' : 'não'}`)
  return r
}

async function cleanAll() {
  const ex = await pool.query(
    `SELECT e.id FROM task_executions e JOIN tasks t ON t.id = e.task_id WHERE t.title LIKE $1`, [`${P}%`])
  await deleteExecutions(pool, ex.rows.map((row) => row.id))
  await pool.query('DELETE FROM works WHERE title LIKE $1', [`${P}%`])
  await pool.query('DELETE FROM exercises WHERE name LIKE $1', [`${P}%`])
  await pool.query('DELETE FROM measure_kinds WHERE measure_id IN (SELECT id FROM measures WHERE name LIKE $1)', [`${P}%`])
  await pool.query('DELETE FROM measures WHERE name LIKE $1', [`${P}%`])
  await pool.query('DELETE FROM selection_options WHERE selection_id IN (SELECT id FROM selections WHERE name LIKE $1)', [`${P}%`])
  await pool.query('DELETE FROM selections WHERE name LIKE $1', [`${P}%`])
  for (const level of [3, 2, 1]) await pool.query('DELETE FROM tags WHERE name LIKE $1 AND level = $2', [`${P}%`, level])
  await pool.query('DELETE FROM tasks WHERE title LIKE $1', [`${P}%`])
}
async function leftovers() {
  const { rows } = await pool.query(
    `SELECT (SELECT count(*) FROM tasks WHERE title LIKE $1) + (SELECT count(*) FROM tags WHERE name LIKE $1)
          + (SELECT count(*) FROM exercises WHERE name LIKE $1) + (SELECT count(*) FROM measures WHERE name LIKE $1)
          + (SELECT count(*) FROM selections WHERE name LIKE $1) + (SELECT count(*) FROM works WHERE title LIKE $1) AS n`,
    [`${P}%`])
  return Number(rows[0].n)
}

const minutesAgo = (m) => new Date(Date.now() - m * 60000).toISOString()
const day = (hh, mm = 0) => `2025-03-12T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00.000Z`

await cleanAll()
const seedSession = await pauseRunning(pool)
let server
try {
  const auth = await mod('auth.js')
  const { createApp } = await mod('app.js')
  server = createApp(auth.loadConfig(process.env)).listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done))
  BASE = `http://127.0.0.1:${server.address().port}`

  // Fixtures pela API, fora da caracterização
  const must = async (method, path, body) => {
    const r = await api(method, path, body)
    if (typeof r.status !== 'number' || r.status >= 300) throw new Error(`preparação ${method} ${path}: ${detail(r)}`)
    return r.body
  }
  let taskN = 0
  const newTask = async (name = `aux ${++taskN}`) => known((await must('POST', '/tasks', { title: `${P} ${name}` })).id, `tarefa ${name}`)
  const newRoot = async (name) => known((await must('POST', '/tags', { name: `${P} ${name}` })).id, `tag ${name}`)
  const newChild = async (parentId, name) => known((await must('POST', '/tags', { name: `${P} ${name}`, parentId })).id, `tag ${name}`)
  const record = async (body) => {
    const r = await must('POST', '/executions', { taskId: await newTask(), description: null, ...body })
    return known(r.id, `registro ${names.size}`)
  }
  const addEntry = async (executionId, from, to) =>
    known((await pool.query('INSERT INTO time_entries (task_execution_id, started_at, ended_at) VALUES ($1, $2, $3) RETURNING id',
      [executionId, from, to])).rows[0].id, `sessão ${names.size}`)

  // ---------------- tarefas
  let r = await run('POST /tasks', 'sucesso', ['POST', '/tasks', { title: `${P} tarefa A` }], {
    status: 201, tables: ['tasks'],
    body: (b) => b?.title === `${P} tarefa A` && b.frequency === 'none' && b.active === true && Object.keys(b).length === 4,
  })
  const TA = known(r.body.id, 'tarefa A')
  await run('POST /tasks', 'título vazio', ['POST', '/tasks', { title: '   ' }], { status: 400, error: 'title é obrigatório e não pode ser vazio', tables: ['tasks'] })
  await run('POST /tasks', 'frequência inválida', ['POST', '/tasks', { title: `${P} x`, frequency: 'yearly' }], { status: 400, error: 'frequency precisa ser um de: none, daily, weekly, monthly', tables: ['tasks'] })
  await run('PATCH /tasks/:id', 'sucesso', ['PATCH', `/tasks/${TA}`, { frequency: 'daily' }], {
    status: 200, tables: ['tasks'], body: (b) => b?.id === TA && b.frequency === 'daily',
  })
  await run('PATCH /tasks/:id', 'id inválido', ['PATCH', '/tasks/abc', { frequency: 'daily' }], { status: 404, error: 'Tarefa não encontrada', tables: ['tasks'] })
  await run('PATCH /tasks/:id', 'inexistente', ['PATCH', `/tasks/${GHOST}`, { frequency: 'daily' }], { status: 404, error: 'Tarefa não encontrada', tables: ['tasks'] })
  await run('PATCH /tasks/:id', 'sem campo', ['PATCH', `/tasks/${TA}`, {}], { status: 400, error: 'Nenhum campo pra atualizar (title, frequency, active)', tables: ['tasks'] })
  const TARCH = await newTask('arquivada')
  await must('PATCH', `/tasks/${TARCH}`, { active: false })

  // ---------------- tags: criar
  r = await run('POST /tags', 'raiz', ['POST', '/tags', { name: `${P} raiz` }], {
    status: 201, tables: ['tags'], body: (b) => b?.level === 1 && b.parentId === null && b.active === true,
  })
  const R = known(r.body.id, 'tag raiz')
  r = await run('POST /tags', 'filha', ['POST', '/tags', { name: `${P} filha`, parentId: R }], {
    status: 201, tables: ['tags'], body: (b) => b?.level === 2 && b.parentId === R,
  })
  const C = known(r.body.id, 'tag filha')
  const N = await newChild(C, 'neta')
  await run('POST /tags', 'quarto nível', ['POST', '/tags', { name: `${P} bisneta`, parentId: N }], { status: 400, error: 'O terceiro nível não pode ter subtag', db: '23514 tags_level_range', tables: ['tags'] })
  await run('POST /tags', 'raiz repetida', ['POST', '/tags', { name: `${P.toUpperCase()} RAIZ ` }], { status: 409, error: 'Já existe uma tag com esse nome aqui', db: '23505', tables: ['tags'] })
  await run('POST /tags', 'irmã repetida', ['POST', '/tags', { name: `${P} filha`, parentId: R }], { status: 409, error: 'Já existe uma tag com esse nome aqui', db: '23505', tables: ['tags'] })
  await run('POST /tags', 'pai inexistente', ['POST', '/tags', { name: `${P} órfã`, parentId: GHOST }], { status: 400, error: 'parentId não existe', tables: ['tags'] })
  const RARCH = await newRoot('arquivada')
  await must('PATCH', `/tags/${RARCH}`, { active: false })
  await run('POST /tags', 'pai arquivado', ['POST', '/tags', { name: `${P} sob arquivada`, parentId: RARCH }], { status: 400, error: 'Não dá pra criar subtag de uma tag arquivada', tables: ['tags'] })
  await run('POST /tags', 'nome vazio', ['POST', '/tags', { name: '' }], { status: 400, error: 'name é obrigatório e não pode ser vazio', tables: ['tags'] })

  // ---------------- exercícios
  r = await run('POST /exercises', 'sucesso', ['POST', '/exercises', { name: `${P} exercício A` }], {
    status: 201, tables: ['exercises'], body: (b) => b?.name === `${P} exercício A` && b.active === true && Object.keys(b).length === 3,
  })
  const XA = known(r.body.id, 'exercício A')
  await run('POST /exercises', 'repetido (sem caixa)', ['POST', '/exercises', { name: ` ${P.toUpperCase()} EXERCÍCIO A` }], {
    status: 409, db: '23505 exercises_name_unique', tables: ['exercises'],
    body: (b) => b?.error === 'Já existe um exercício com esse nome' && b.exercise?.id === XA && Object.keys(b).length === 2,
  })
  await run('POST /exercises', 'nome vazio', ['POST', '/exercises', { name: ' ' }], { status: 400, error: 'name não pode ser vazio', tables: ['exercises'] })
  await run('PATCH /exercises/:id', 'sucesso', ['PATCH', `/exercises/${XA}`, { name: `${P} exercício A2` }], {
    status: 200, tables: ['exercises'], body: (b) => b?.id === XA && b.name === `${P} exercício A2`,
  })
  const XB = known((await must('POST', '/exercises', { name: `${P} exercício B` })).id, 'exercício B')
  await run('PATCH /exercises/:id', 'nome de outro', ['PATCH', `/exercises/${XB}`, { name: `${P} exercício a2` }], {
    status: 409, db: '23505 exercises_name_unique', tables: ['exercises'],
    body: (b) => b?.error === 'Já existe um exercício com esse nome' && b.exercise?.id === XA,
  })
  await run('PATCH /exercises/:id', 'inexistente', ['PATCH', `/exercises/${GHOST}`, { active: false }], { status: 404, error: 'Exercício não encontrado', tables: ['exercises'] })
  await run('PATCH /exercises/:id', 'id inválido', ['PATCH', '/exercises/abc', { active: false }], { status: 404, error: 'Exercício não encontrado', tables: ['exercises'] })
  await run('PATCH /exercises/:id', 'sem campo', ['PATCH', `/exercises/${XB}`, {}], { status: 400, error: 'Nenhum campo pra atualizar (name, active)', tables: ['exercises'] })
  await run('DELETE /exercises/:id', 'sucesso', ['DELETE', `/exercises/${XB}`], { status: 204, tables: ['exercises'] })
  await run('DELETE /exercises/:id', 'inexistente', ['DELETE', `/exercises/${GHOST}`], { status: 404, error: 'Exercício não encontrado', tables: ['exercises'] })
  const RT = await newRoot('treino')
  await must('PATCH', `/tags/${RT}`, { tracksWorkout: true })
  const EW = await record({ completedAt: day(10), rootTagId: RT })
  await must('PUT', `/executions/${EW}/workout`, { workout: [{ exerciseId: XA, sets: [{ reps: 5 }] }] })
  await run('DELETE /exercises/:id', 'em uso', ['DELETE', `/exercises/${XA}`], {
    status: 409, error: 'Este exercício está em uso em registros: arquive em vez de apagar', db: '23503 execution_exercises_exercise', tables: ['exercises'],
  })

  // ---------------- medida (PATCH) e tipos
  const RME = await newRoot('medida decimal')
  const ME = known((await must('POST', '/measures', { tagId: RME, name: `${P} metros`, singular: `${P} metro`, allowsDecimal: true })).id, 'medida decimal')
  await record({ completedAt: day(11), rootTagId: RME, measureValues: [{ kindId: null, quantity: 1.5 }] })
  await run('PATCH /measures/:id', 'sucesso', ['PATCH', `/measures/${ME}`, { name: `${P} metros2` }], {
    status: 200, tables: ['measures'], body: (b) => b?.id === ME && b.name === `${P} metros2` && b.allowsDecimal === true && Array.isArray(b.kinds),
  })
  await run('PATCH /measures/:id', 'desligar decimal com decimal gravado', ['PATCH', `/measures/${ME}`, { allowsDecimal: false, name: `${P} mudou` }], {
    status: 409, error: 'Há registros com decimal nesta medida: corrija-os antes', tables: ['measures'],
  })
  await run('PATCH /measures/:id', 'inexistente', ['PATCH', `/measures/${GHOST}`, { name: `${P} y` }], { status: 404, error: 'Medida não encontrada', tables: ['measures'] })
  await run('PATCH /measures/:id', 'id inválido', ['PATCH', '/measures/abc', { name: `${P} y` }], { status: 404, error: 'Medida não encontrada', tables: ['measures'] })
  await run('PATCH /measures/:id', 'sem campo', ['PATCH', `/measures/${ME}`, {}], { status: 400, error: 'Nenhum campo pra atualizar (name, singular, allowsDecimal, active)', tables: ['measures'] })

  const RK = await newRoot('medida tipos')
  const MK = known((await must('POST', '/measures', { tagId: RK, name: `${P} questões`, singular: `${P} questão`, kinds: [`${P} leitura`] })).id, 'medida tipos')
  const KREAD = known((await api('GET', '/measures')).body.find((m) => m.id === MK).kinds[0].id, 'tipo leitura')
  r = await run('POST /measures/:id/kinds', 'sucesso', ['POST', `/measures/${MK}/kinds`, { name: `${P} escrita` }], {
    status: 201, tables: ['kinds'], body: (b) => b?.name === `${P} escrita` && b.active === true,
  })
  const KWRITE = known(r.body.id, 'tipo escrita')
  await run('POST /measures/:id/kinds', 'repetido (sem caixa)', ['POST', `/measures/${MK}/kinds`, { name: `${P.toUpperCase()} ESCRITA` }], { status: 409, error: 'Tipo repetido nesta medida', db: '23505 measure_kinds_name_unique', tables: ['kinds'] })
  await run('POST /measures/:id/kinds', 'medida inexistente', ['POST', `/measures/${GHOST}/kinds`, { name: `${P} z` }], { status: 404, error: 'Medida não encontrada', db: '23503 measure_kinds_measure', tables: ['kinds'] })
  await run('POST /measures/:id/kinds', 'id inválido', ['POST', '/measures/abc/kinds', { name: `${P} z` }], { status: 404, error: 'Medida não encontrada', tables: ['kinds'] })
  await run('POST /measures/:id/kinds', 'nome vazio', ['POST', `/measures/${MK}/kinds`, { name: '' }], { status: 400, error: 'name não pode ser vazio', tables: ['kinds'] })
  await run('PATCH /measure-kinds/:id', 'sucesso', ['PATCH', `/measure-kinds/${KWRITE}`, { name: `${P} escrita2` }], {
    status: 200, tables: ['kinds'], body: (b) => b?.id === KWRITE && b.name === `${P} escrita2`,
  })
  await run('PATCH /measure-kinds/:id', 'nome de outro', ['PATCH', `/measure-kinds/${KWRITE}`, { name: `${P} LEITURA` }], { status: 409, error: 'Tipo repetido nesta medida', db: '23505 measure_kinds_name_unique', tables: ['kinds'] })
  await run('PATCH /measure-kinds/:id', 'inexistente', ['PATCH', `/measure-kinds/${GHOST}`, { active: false }], { status: 404, error: 'Tipo não encontrado', tables: ['kinds'] })
  await run('PATCH /measure-kinds/:id', 'sem campo', ['PATCH', `/measure-kinds/${KWRITE}`, {}], { status: 400, error: 'Nenhum campo pra atualizar (name, active)', tables: ['kinds'] })
  await run('DELETE /measure-kinds/:id', 'sucesso', ['DELETE', `/measure-kinds/${KWRITE}`], { status: 204, tables: ['kinds'] })
  await run('DELETE /measure-kinds/:id', 'inexistente', ['DELETE', `/measure-kinds/${GHOST}`], { status: 404, error: 'Tipo não encontrado', tables: ['kinds'] })
  await record({ completedAt: day(12), rootTagId: RK, measureValues: [{ kindId: KREAD, quantity: 2 }] })
  await run('DELETE /measure-kinds/:id', 'em uso', ['DELETE', `/measure-kinds/${KREAD}`], {
    status: 409, error: 'Este tipo está em uso em registros: arquive em vez de apagar', db: '23503 execution_measure_values_kind_of_measure', tables: ['kinds'],
  })

  // ---------------- opção de seleção (DELETE)
  const RSO = await newRoot('seleção')
  const SEL = (await must('POST', '/selections', { tagId: RSO, name: `${P} local`, options: [`${P} casa`, `${P} rua`, `${P} praia`] }))
  known(SEL.id, 'seleção local')
  const [OCASA, ORUA, OPRAIA] = SEL.options.map((o) => known(o.id, `opção ${o.name.replace(`${P} `, '')}`))
  await record({ completedAt: day(13), rootTagId: RSO, selectionOptionIds: [OCASA] })
  const ESO = await record({ completedAt: day(14), rootTagId: RSO })
  const SSO = await addEntry(ESO, day(13), day(13, 30))
  await must('PUT', `/time-entries/${SSO}/selections`, { selectionOptionIds: [ORUA] })
  await run('DELETE /selection-options/:id', 'sucesso', ['DELETE', `/selection-options/${OPRAIA}`], { status: 204, tables: ['options'] })
  await run('DELETE /selection-options/:id', 'inexistente', ['DELETE', `/selection-options/${GHOST}`], { status: 404, error: 'Opção não encontrada', tables: ['options'] })
  await run('DELETE /selection-options/:id', 'id inválido', ['DELETE', '/selection-options/abc'], { status: 404, error: 'Opção não encontrada', tables: ['options'] })
  await run('DELETE /selection-options/:id', 'em uso num registro', ['DELETE', `/selection-options/${OCASA}`], {
    status: 409, error: 'Esta opção está em uso em registros: arquive em vez de apagar', db: '23503 execution_selections_option_in_selection', tables: ['options'],
  })
  await run('DELETE /selection-options/:id', 'em uso só numa sessão', ['DELETE', `/selection-options/${ORUA}`], {
    status: 409, error: 'Esta opção está em uso em registros: arquive em vez de apagar', db: '23503 time_entry_selections_option_in_selection', tables: ['options'],
  })

  // ---------------- obras
  const RW = await newRoot('obras')
  const TW = await newTask('da obra')
  r = await run('POST /works', 'sucesso', ['POST', '/works', { title: `${P} obra A`, defaultTagId: RW, defaultTaskId: TW }], {
    status: 201, tables: ['works'],
    body: (b) => b?.title === `${P} obra A` && b.status === 'em_andamento' && b.defaultTagId === RW && b.records === 0 && b.measureId === null,
  })
  const WA = known(r.body.id, 'obra A')
  await run('POST /works', 'título repetido', ['POST', '/works', { title: ` ${P.toUpperCase()} OBRA A`, defaultTagId: RW, defaultTaskId: TW }], { status: 409, error: 'Já existe uma obra com esse título nesse caminho', db: '23505 works_title_unique', tables: ['works'] })
  await run('POST /works', 'tag arquivada', ['POST', '/works', { title: `${P} obra B`, defaultTagId: RARCH, defaultTaskId: TW }], { status: 400, error: 'A tag está arquivada', tables: ['works'] })
  await run('POST /works', 'tag inexistente', ['POST', '/works', { title: `${P} obra B`, defaultTagId: GHOST, defaultTaskId: TW }], { status: 400, error: 'A tag não existe', tables: ['works'] })
  await run('POST /works', 'tarefa arquivada', ['POST', '/works', { title: `${P} obra B`, defaultTagId: RW, defaultTaskId: TARCH }], { status: 400, error: 'A tarefa está arquivada', tables: ['works'] })
  await run('POST /works', 'total sem medida', ['POST', '/works', { title: `${P} obra B`, defaultTagId: RW, defaultTaskId: TW, total: 10 }], { status: 400, error: 'total precisa de uma medida', tables: ['works'] })
  await run('POST /works', 'medida fora do caminho', ['POST', '/works', { title: `${P} obra B`, defaultTagId: RW, defaultTaskId: TW, measureId: MK }], { status: 400, error: 'A medida precisa ser a mais próxima do caminho padrão', tables: ['works'] })
  await run('POST /works', 'título vazio', ['POST', '/works', { title: '', defaultTagId: RW, defaultTaskId: TW }], { status: 400, error: 'title é obrigatório', tables: ['works'] })
  const WB = known((await must('POST', '/works', { title: `${P} obra B`, defaultTagId: RW, defaultTaskId: TW })).id, 'obra B')
  await run('DELETE /works/:id', 'sucesso', ['DELETE', `/works/${WB}`], { status: 204, tables: ['works'] })
  await run('DELETE /works/:id', 'inexistente', ['DELETE', `/works/${GHOST}`], { status: 404, error: 'Obra não encontrada', tables: ['works'] })
  await record({ completedAt: day(15), workId: WA })
  await run('DELETE /works/:id', 'com registros', ['DELETE', `/works/${WA}`], {
    status: 409, error: 'Esta obra tem registros: mude o status em vez de apagar', db: '23503 task_executions_work', tables: ['works'],
  })

  // ---------------- tags: apagar
  const D1 = await newRoot('apagar')
  await run('DELETE /tags/:id', 'sucesso', ['DELETE', `/tags/${D1}`], { status: 204, tables: ['tags'] })
  await run('DELETE /tags/:id', 'inexistente', ['DELETE', `/tags/${GHOST}`], { status: 404, error: 'Tag não encontrada', tables: ['tags'] })
  await run('DELETE /tags/:id', 'id inválido', ['DELETE', '/tags/abc'], { status: 404, error: 'Tag não encontrada', tables: ['tags'] })
  const RS = await newRoot('com filha')
  await newChild(RS, 'só filha')
  await run('DELETE /tags/:id', 'com subtag', ['DELETE', `/tags/${RS}`], { status: 409, error: 'Esta tag tem subtags: apague ou arquive as subtags antes', db: '23503 tags_', tables: ['tags'] })
  const RU = await newRoot('usada')
  await record({ completedAt: day(16), rootTagId: RU })
  await run('DELETE /tags/:id', 'em uso num registro', ['DELETE', `/tags/${RU}`], { status: 409, error: 'Esta tag está em uso em execuções: arquive em vez de apagar', db: '23503 task_executions_root_tag_is_root', tables: ['tags'] })
  const RM = await newRoot('declara medida')
  await must('POST', '/measures', { tagId: RM, name: `${P} páginas`, singular: `${P} página` })
  await run('DELETE /tags/:id', 'declara medida', ['DELETE', `/tags/${RM}`], { status: 409, error: 'Esta tag declara uma medida: apague a medida antes, ou arquive a tag', db: '23503 measures_tag', tables: ['tags'] })
  const RSE = await newRoot('declara seleção')
  await must('POST', '/selections', { tagId: RSE, name: `${P} meio`, options: [`${P} papel`] })
  await run('DELETE /tags/:id', 'declara seleção', ['DELETE', `/tags/${RSE}`], { status: 409, error: 'Esta tag declara seleções: apague as seleções antes, ou arquive a tag', db: '23503 selections_tag', tables: ['tags'] })
  await run('DELETE /tags/:id', 'caminho padrão de obra', ['DELETE', `/tags/${RW}`], { status: 409, error: 'Esta tag é o caminho padrão de uma obra: troque a tag da obra antes, ou arquive a tag', db: '23503 works_default_tag', tables: ['tags'] })

  // ---------------- sessões
  const E1 = await record({ completedAt: null })
  const start1 = minutesAgo(30)
  r = await run('POST /time-entries', 'sucesso (Retomar)', ['POST', '/time-entries', { taskExecutionId: E1, startedAt: start1 }], {
    status: 201, tables: ['entries'],
    body: (b) => b?.taskExecutionId === E1 && b.endedAt === null && b.estimated === false && b.note === null && Array.isArray(b.selections) && b.selections.length === 0,
  })
  const S1 = known(r.body.id, 'sessão rodando')
  await run('POST /time-entries', 'outra já rodando', ['POST', '/time-entries', { taskExecutionId: E1, startedAt: minutesAgo(5) }], { status: 409, error: 'Já existe um cronômetro rodando', db: '23505 time_entries_one_running', tables: ['entries'] })
  await run('POST /time-entries', 'começa no futuro', ['POST', '/time-entries', { taskExecutionId: E1, startedAt: minutesAgo(-30) }], { status: 400, error: 'A sessão não pode começar no futuro.', tables: ['entries'] })
  const E2 = await record({ completedAt: day(17) })
  await run('POST /time-entries', 'registro concluído', ['POST', '/time-entries', { taskExecutionId: E2, startedAt: minutesAgo(5) }], { status: 400, error: 'Execução não encontrada ou já finalizada', tables: ['entries'] })
  await run('POST /time-entries', 'registro inexistente', ['POST', '/time-entries', { taskExecutionId: GHOST, startedAt: minutesAgo(5) }], { status: 400, error: 'Execução não encontrada ou já finalizada', tables: ['entries'] })
  await run('POST /time-entries', 'sem início', ['POST', '/time-entries', { taskExecutionId: E1 }], { status: 400, error: 'startedAt precisa ser uma data ISO', tables: ['entries'] })

  await run('PUT /time-entries/:id', 'fim no futuro (rodando)', ['PUT', `/time-entries/${S1}`, { startedAt: start1, endedAt: minutesAgo(-30) }], { status: 400, error: 'A sessão não pode terminar no futuro. Confira o horário do aparelho.', tables: ['entries'] })
  const pausedAt = minutesAgo(10)
  await run('PUT /time-entries/:id', 'pausar', ['PUT', `/time-entries/${S1}`, { startedAt: start1, endedAt: pausedAt }], {
    status: 200, tables: ['entries'], body: (b) => b?.id === S1 && b.endedAt !== null,
  })
  await run('PUT /time-entries/:id', 'fim no futuro (concluída)', ['PUT', `/time-entries/${S1}`, { startedAt: start1, endedAt: minutesAgo(-30) }], { status: 400, error: 'A sessão não pode terminar no futuro.', tables: ['entries'] })
  await run('PUT /time-entries/:id', 'editar horários', ['PUT', `/time-entries/${S1}`, { startedAt: minutesAgo(40), endedAt: pausedAt }], {
    status: 200, tables: ['entries'], body: (b) => b?.id === S1,
  })
  await run('PUT /time-entries/:id', 'fim antes do início', ['PUT', `/time-entries/${S1}`, { startedAt: minutesAgo(5), endedAt: minutesAgo(10) }], { status: 400, error: 'O fim da sessão precisa ser depois do início.', tables: ['entries'] })
  await run('PUT /time-entries/:id', 'começa no futuro', ['PUT', `/time-entries/${S1}`, { startedAt: minutesAgo(-30), endedAt: null }], { status: 400, error: 'A sessão não pode começar no futuro.', tables: ['entries'] })
  const E3 = await record({ completedAt: null })
  const S3 = known((await must('POST', '/time-entries', { taskExecutionId: E3, startedAt: minutesAgo(3) })).id, 'outra rodando')
  await run('PUT /time-entries/:id', 'reabrir com outra rodando', ['PUT', `/time-entries/${S1}`, { startedAt: minutesAgo(40), endedAt: null }], { status: 409, error: 'Já existe um cronômetro rodando', db: '23505 time_entries_one_running', tables: ['entries'] })
  await must('PUT', `/time-entries/${S3}`, { startedAt: minutesAgo(3), endedAt: minutesAgo(1) })
  await run('PUT /time-entries/:id', 'reabrir (registro aberto)', ['PUT', `/time-entries/${S1}`, { startedAt: minutesAgo(40), endedAt: null }], {
    status: 200, tables: ['entries'], body: (b) => b?.id === S1 && b.endedAt === null,
  })
  await must('PUT', `/time-entries/${S1}`, { startedAt: minutesAgo(40), endedAt: minutesAgo(2) })
  const S2 = await addEntry(E2, day(16), day(16, 45))
  await run('PUT /time-entries/:id', 'reabrir em registro concluído', ['PUT', `/time-entries/${S2}`, { startedAt: day(16), endedAt: null }], { status: 400, error: 'Só dá pra reabrir sessão de uma execução em andamento', tables: ['entries'] })
  const E4 = await record({ completedAt: day(18), estimatedMinutes: 10 })
  const SE = known((await pool.query('SELECT id FROM time_entries WHERE task_execution_id = $1 AND estimated', [E4])).rows[0].id, 'sessão estimada')
  await run('PUT /time-entries/:id', 'estimada', ['PUT', `/time-entries/${SE}`, { startedAt: day(17, 50), endedAt: day(18) }], { status: 400, error: 'Sessão estimada: ajuste a duração no registro', tables: ['entries'] })
  await run('PUT /time-entries/:id', 'inexistente', ['PUT', `/time-entries/${GHOST}`, { startedAt: day(16), endedAt: day(17) }], { status: 404, error: 'Sessão não encontrada', tables: ['entries'] })
  await run('PUT /time-entries/:id', 'id inválido', ['PUT', '/time-entries/abc', { startedAt: day(16), endedAt: day(17) }], { status: 404, error: 'Sessão não encontrada', tables: ['entries'] })

  await run('PATCH /time-entries/:id', 'nota', ['PATCH', `/time-entries/${S2}`, { note: 'frase inventada da transação' }], {
    status: 200, tables: ['entries'], body: (b) => b?.id === S2 && b.note === 'frase inventada da transação',
  })
  await run('PATCH /time-entries/:id', 'estimada', ['PATCH', `/time-entries/${SE}`, { note: 'frase inventada' }], { status: 400, error: 'Sessão estimada não tem nota: use a descrição do registro', tables: ['entries'] })
  await run('PATCH /time-entries/:id', 'inexistente', ['PATCH', `/time-entries/${GHOST}`, { note: 'frase inventada' }], { status: 404, error: 'Sessão não encontrada', tables: ['entries'] })
  await run('PATCH /time-entries/:id', 'id inválido', ['PATCH', '/time-entries/abc', { note: 'frase inventada' }], { status: 404, error: 'Sessão não encontrada', tables: ['entries'] })
  await run('PATCH /time-entries/:id', 'tipo errado', ['PATCH', `/time-entries/${S2}`, { note: 123 }], { status: 400, error: 'note precisa ser um texto ou null', tables: ['entries'] })

  // ---------------- o pool aguenta recusas seguidas (cada conexão volta ao pool, sem transação aberta)
  const refused = []
  for (let i = 0; i < 15; i++) refused.push((await api('DELETE', `/exercises/${XA}`)).status)
  for (let i = 0; i < 15; i++) refused.push((await api('POST', '/exercises', { name: `${P} exercício a2` })).status)
  for (let i = 0; i < 15; i++) refused.push((await api('PATCH', `/tasks/${GHOST}`, { active: false })).status)
  check('45 recusas seguidas: 15 × 409 (FK), 15 × 409 (único), 15 × 404', refused.slice(0, 30).every((s) => s === 409) && refused.slice(30).every((s) => s === 404), refused.join(','))
  const after = await api('POST', '/tasks', { title: `${P} depois das recusas` })
  check('depois das 45 recusas, um sucesso', after.status === 201, detail(after))
  out.push(`pool · 45 recusas → ${refused.join(',')} · depois: ${after.status}`)

  check('a captura viu só o banco do servidor (pg próprio)', pgServer !== pg)
} catch (err) {
  check(`bateria sem erro inesperado: ${err.message}`, false)
} finally {
  pgServer.Client.prototype.query = originalQuery
  server?.close()
  await cleanAll().catch((err) => check(`limpeza: ${err.message}`, false))
  check('nada de teste sobrou', (await leftovers()) === 0)
  await resumeRunning(pool, seedSession)
  await pool.end()
}

if (LABEL) {
  const dir = join(HERE, '..', 'out')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `transacao-rotas-${LABEL}.txt`), `${out.join('\n')}\n`)
  console.log(`saída: tests/out/transacao-rotas-${LABEL}.txt (${out.length} linhas)`)
}
const passed = results.filter(Boolean).length
console.log(`\n${passed} de ${results.length}`)
// Saída explícita: numa rodada com conexões presas no servidor em processo, o processo não terminaria sozinho
process.exit(passed === results.length && results.length > 0 ? 0 : 1)
