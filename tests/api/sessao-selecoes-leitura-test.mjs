// Seleções por sessão, passo 2 (só leitura): toda sessão devolvida pela API traz `selections`, só as escolhas
// PRÓPRIAS dela, no formato e na ordem das do registro ([{ selectionId, optionIds }], seleções por nome sem caixa,
// opções pela posição); [] = herda tudo do registro. Cobre GET /time-entries (contra um oráculo tirado do banco,
// inclusive as sessões do seed), o RETURNING do PUT, do PATCH e do POST (Retomar nasce sem escolha, mesmo com
// irmã que tem), os `timeEntries` de POST/PUT /executions, PUT /workout e DELETE /time-entries, a estimada, a
// seleção e a opção arquivadas, o GET /executions sem sessões e NENHUMA escrita em time_entry_selections pelas rotas.
// Sobe o app EM PROCESSO (BACKEND_DIR ou o backend real) numa porta própria: as mutações rodam numa cópia.
// Dados próprios (prefixo teste-ss), em março de 2025, apagados no fim; pausa a sessão do seed e devolve a linha exata.
// Uso (raiz do repo): node --env-file=backend/.env tests/api/sessao-selecoes-leitura-test.mjs
import { randomUUID } from 'node:crypto'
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
const P = 'teste-ss'
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}

let BASE = ''
async function api(method, path, body) {
  const headers = { Cookie: `sf_session=${await sessionCookie(BASE)}`, 'X-StudyFlow': '1' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await res.text()
  let parsed = null
  try { parsed = text ? JSON.parse(text) : null } catch { parsed = text }
  return { status: res.status, body: parsed, text }
}
const detail = (r) => `status ${r.status} ${r.text?.slice(0, 200)}`
const day = (hh, mm = 0) => `2025-03-11T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00.000Z`
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const q = async (sql, args = []) => (await pool.query(sql, args)).rows

// Oráculo: as escolhas de cada sessão tiradas do banco em JS, sem a SQL da rota (nome sem caixa, depois id;
// opções pela posição)
async function oracle() {
  const rows = await q(`SELECT tes.time_entry_id AS entry, tes.selection_id AS sel, s.name, tes.option_id AS opt, o.position
                        FROM time_entry_selections tes JOIN selections s ON s.id = tes.selection_id
                        JOIN selection_options o ON o.id = tes.option_id`)
  const by = new Map()
  for (const r of rows) {
    const groups = by.get(r.entry) ?? new Map()
    const g = groups.get(r.sel) ?? { name: r.name, sel: r.sel, opts: [] }
    g.opts.push(r)
    groups.set(r.sel, g)
    by.set(r.entry, groups)
  }
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  const out = new Map()
  for (const [entry, groups] of by) {
    out.set(entry, [...groups.values()]
      .sort((a, b) => cmp(a.name.toLowerCase(), b.name.toLowerCase()) || cmp(a.sel, b.sel))
      .map((g) => ({ selectionId: g.sel, optionIds: g.opts.sort((a, b) => a.position - b.position).map((o) => o.opt) })))
  }
  return out
}
const tableDigest = async () => (await q(`SELECT count(*)::int AS n, md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h
                                          FROM time_entry_selections t`))[0]

const seedSession = await pauseRunning(pool)
const executions = []
const taskIds = []
const selectionIds = []
let server
try {
  const auth = await mod('auth.js')
  const { createApp } = await mod('app.js')
  server = createApp(auth.loadConfig(process.env)).listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done))
  BASE = `http://127.0.0.1:${server.address().port}`

  // ---------- catálogo próprio: seleções globais (sem tag, sem caminho a respeitar)
  // Id com o 1º caractere escolhido: a ordem dos ids é a OPOSTA da do nome e da posição, então ordenar por id erra sempre
  const idFrom = (first) => first + randomUUID().slice(1)
  const selection = async (first, name, multiple, active = true) => {
    const id = (await q('INSERT INTO selections (id, name, multiple, active) VALUES ($1, $2, $3, $4) RETURNING id', [idFrom(first), name, multiple, active]))[0].id
    selectionIds.push(id)
    return id
  }
  const option = async (first, sel, name, position, active = true) =>
    (await q('INSERT INTO selection_options (id, selection_id, name, position, active) VALUES ($1, $2, $3, $4, $5) RETURNING id', [idFrom(first), sel, name, position, active]))[0].id
  // Nomes com caixa diferente: a ordem é por nome sem caixa ("a" antes de "B")
  const B = await selection('0', `${P} B`, true)
  const A = await selection('f', `${P} a`, false)
  const C = await selection('5', `${P} c`, false, false) // arquivada
  const a1 = await option('a', A, 'um', 1)
  const a2 = await option('b', A, 'dois', 2)
  // Criadas fora da ordem da posição e com ids na ordem inversa: a resposta segue a posição
  const b1 = await option('0', B, 'tres', 3)
  const b2 = await option('f', B, 'um', 1)
  const b3 = await option('8', B, 'dois', 2, false) // opção arquivada
  const c1 = await option('c', C, 'um', 1)

  const newTask = async () => { const id = (await api('POST', '/tasks', { title: `${P} tarefa ${taskIds.length}` })).body.id; taskIds.push(id); return id }
  const record = async (completedAt, extra = {}) => {
    const r = await api('POST', '/executions', { taskId: await newTask(), description: P, completedAt, ...extra })
    if (r.body?.id) executions.push(r.body.id)
    return r
  }
  const add = async (executionId, from, to) =>
    (await q('INSERT INTO time_entries (task_execution_id, started_at, ended_at) VALUES ($1, $2, $3) RETURNING id', [executionId, from, to]))[0].id
  const choose = async (entryId, executionId, sel, opt, multiple) =>
    q(`INSERT INTO time_entry_selections (time_entry_id, task_execution_id, selection_id, option_id, selection_multiple, selection_global)
       VALUES ($1, $2, $3, $4, $5, true)`, [entryId, executionId, sel, opt, multiple])

  // r1 concluído: s1 com A e B (B inserida fora da ordem), s2 só com a arquivada C, s4 sem escolha (pra excluir)
  const r1 = (await record(day(15))).body.id
  const s1 = await add(r1, day(10), day(10, 30))
  const s2 = await add(r1, day(11), day(11, 30))
  const s4 = await add(r1, day(12), day(12, 30))
  await choose(s1, r1, B, b1, true)
  await choose(s1, r1, A, a2, false)
  await choose(s1, r1, B, b3, true)
  await choose(s1, r1, B, b2, true)
  await choose(s2, r1, C, c1, false)
  const S1 = [{ selectionId: A, optionIds: [a2] }, { selectionId: B, optionIds: [b2, b3, b1] }]
  const S2 = [{ selectionId: C, optionIds: [c1] }]
  // r3 aberto, com uma sessão concluída que tem escolha: o Retomar não pode copiá-la
  const r3 = (await record(null)).body.id
  const s3 = await add(r3, day(13), day(13, 30))
  await choose(s3, r3, A, a1, false)
  const before = await tableDigest()

  // ---------- GET /time-entries
  let r = await api('GET', '/time-entries')
  const list = Array.isArray(r.body) ? r.body : []
  const want = await oracle()
  check('GET /time-entries: 200 e toda sessão traz selections (lista)', r.status === 200 && list.length > 0 && list.every((e) => Array.isArray(e.selections)), detail(r))
  const wrong = list.filter((e) => !same(e.selections, want.get(e.id) ?? []))
  check(`GET /time-entries: as escolhas de TODAS as ${list.length} sessões batem com o banco (seed incluído)`, wrong.length === 0, JSON.stringify(wrong.slice(0, 2).map((e) => [e.id, e.selections, want.get(e.id)])))
  check('com escolha própria na API = sessões com linha na tabela', list.filter((e) => e.selections?.length).length === want.size && want.size >= 3, `${list.filter((e) => e.selections?.length).length} x ${want.size}`)
  const get = (id) => list.find((e) => e.id === id)
  check('s1: seleções pelo nome sem caixa ("a" antes de "B") e opções pela posição', same(get(s1)?.selections, S1), JSON.stringify(get(s1)?.selections))
  check('s2: seleção e opção arquivadas aparecem', same(get(s2)?.selections, S2), JSON.stringify(get(s2)?.selections))
  check('s4 sem escolha: [] (nunca null, nunca as da irmã)', same(get(s4)?.selections, []), JSON.stringify(get(s4)?.selections))
  check('formato exato: só selectionId e optionIds', get(s1)?.selections.every((g) => same(Object.keys(g), ['selectionId', 'optionIds'])), JSON.stringify(get(s1)?.selections))
  check('a sessão mantém os campos de antes, com selections no fim', same(Object.keys(get(s1) ?? {}), ['id', 'taskExecutionId', 'startedAt', 'endedAt', 'estimated', 'note', 'selections']), JSON.stringify(Object.keys(get(s1) ?? {})))

  // ---------- GET /executions: não traz sessões
  r = await api('GET', '/executions')
  check('GET /executions: nenhum registro traz timeEntries', r.status === 200 && r.body.length > 0 && r.body.every((e) => !('timeEntries' in e)), detail(r))

  // ---------- RETURNING das rotas de sessão
  r = await api('PUT', `/time-entries/${s1}`, { startedAt: day(10, 5), endedAt: day(10, 35) })
  check('PUT de horários devolve as escolhas da sessão', r.status === 200 && r.body?.startedAt === day(10, 5) && same(r.body?.selections, S1), detail(r))
  r = await api('PATCH', `/time-entries/${s1}`, { note: 'frase inventada' })
  check('PATCH da nota devolve as escolhas da sessão', r.status === 200 && r.body?.note === 'frase inventada' && same(r.body?.selections, S1), detail(r))
  r = await api('PATCH', `/time-entries/${s4}`, { note: 'outra frase inventada' })
  check('PATCH em sessão sem escolha devolve []', r.status === 200 && same(r.body?.selections, []), detail(r))
  r = await api('POST', '/time-entries', { taskExecutionId: r3, startedAt: new Date(Date.now() - 60000).toISOString() })
  check('POST (Retomar) nasce com [] mesmo com irmã que tem escolha', r.status === 201 && same(r.body?.selections, []), detail(r))
  const running = r.body?.id
  if (running) await q('UPDATE time_entries SET ended_at = now() WHERE id = $1', [running])

  // ---------- respostas de registro com timeEntries
  const entriesOk = (body) => {
    const te = body?.timeEntries
    return Array.isArray(te) && te.length > 0 && te.every((e) => same(e.selections, want.get(e.id) ?? []))
  }
  r = await api('PUT', `/executions/${r1}`, { description: P, completedAt: day(15) })
  check('PUT /executions: timeEntries com as escolhas de cada sessão', r.status === 200 && entriesOk(r.body) && same(r.body.timeEntries.find((e) => e.id === s1)?.selections, S1), detail(r))
  r = await api('PUT', `/executions/${r1}/workout`, { workout: [] })
  check('PUT /workout: timeEntries com as escolhas de cada sessão', r.status === 200 && entriesOk(r.body) && same(r.body.timeEntries.find((e) => e.id === s2)?.selections, S2), detail(r))
  r = await record(day(16), { estimatedMinutes: 30 })
  check('POST /executions com estimativa: a estimada vem com []', r.status === 201 && r.body?.timeEntries?.length === 1 && r.body.timeEntries[0].estimated === true && same(r.body.timeEntries[0].selections, []), detail(r))
  r = await api('DELETE', `/time-entries/${s4}`)
  check('DELETE de sessão: as que sobraram vêm com as escolhas', r.status === 200 && r.body?.timeEntries?.length === 2 && same(r.body.timeEntries.find((e) => e.id === s1)?.selections, S1) && same(r.body.timeEntries.find((e) => e.id === s2)?.selections, S2), detail(r))

  // ---------- nenhuma rota escreveu na tabela nova
  const after = await tableDigest()
  check('nenhuma rota escreveu em time_entry_selections (contagem e md5 iguais)', after.n === before.n && after.h === before.h, `${before.n}/${after.n}`)
} catch (err) {
  check('a bateria rodou até o fim sem exceção', false, err.message)
} finally {
  await new Promise((done) => (server ? server.close(done) : done()))
  await deleteExecutions(pool, executions)
  if (taskIds.length) await pool.query('DELETE FROM tasks WHERE id = ANY($1::uuid[])', [taskIds])
  if (selectionIds.length) {
    await pool.query('DELETE FROM selection_options WHERE selection_id = ANY($1::uuid[])', [selectionIds])
    await pool.query('DELETE FROM selections WHERE id = ANY($1::uuid[])', [selectionIds])
  }
  await resumeRunning(pool, seedSession)
  const left = (await q(`SELECT (SELECT count(*) FROM tasks WHERE title LIKE $1)::int + (SELECT count(*) FROM task_executions WHERE description = $2)::int
                          + (SELECT count(*) FROM selections WHERE name LIKE $1)::int AS n`, [`${P}%`, P]))[0].n
  check('dados de teste apagados (tarefas, registros, sessões e escolhas, seleções)', left === 0, `${left} sobrando`)
  const runningNow = (await q('SELECT count(*)::int AS n FROM time_entries WHERE ended_at IS NULL'))[0].n
  check('a sessão rodando do seed voltou (uma rodando)', runningNow === seedSession.length, `${runningNow}`)
  const ok = results.filter(Boolean).length
  console.log(`\n${ok} de ${results.length}`)
  process.exitCode = ok === results.length && ok > 0 ? 0 : 1
  await pool.end()
  process.exit()
}
