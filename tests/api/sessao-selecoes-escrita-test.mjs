// Seleções por sessão, passo 3 (escrita): PUT /time-entries/:id/selections e o que encosta nas escolhas próprias da
// sessão. Cobre: o contrato (404, 400 do corpo, estimada, 200 com a sessão relida), substituir e limpar, sessão rodando,
// as regras do registro (caminho, arquivada nova, "já estava" contado SÓ na própria sessão, única), registro e irmã
// intactos; as cascatas (troca de raiz, tag que sai do caminho, excluir sessão, estimativa, lista do registro e
// descrição que não mexem); os 409 alcançáveis (apagar seleção e opção usadas só numa sessão, múltipla → única com
// sessões e registros) e a cópia de "múltipla" que acompanha; corridas pela API (Pausar, excluir, troca de raiz,
// múltipla → única) sem 500 e com o estado final coerente.
// Sobe o app EM PROCESSO (BACKEND_DIR ou o backend real) numa porta própria: as mutações rodam numa cópia.
// Dados próprios (prefixo teste-sse), em março de 2025, apagados no fim; pausa a sessão do seed e devolve a linha exata.
// Uso (raiz do repo): node --env-file=backend/.env tests/api/sessao-selecoes-escrita-test.mjs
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
const P = 'teste-sse'
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const q = async (sql, args = []) => (await pool.query(sql, args)).rows

let BASE = ''
let COOKIE = ''
async function api(method, path, body) {
  const headers = { Cookie: `sf_session=${COOKIE}`, 'X-StudyFlow': '1' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await res.text()
  let parsed = null
  try { parsed = text ? JSON.parse(text) : null } catch { parsed = text }
  return { status: res.status, body: parsed, text }
}
const detail = (r) => `status ${r.status} ${r.text?.slice(0, 200)}`
const day = (d, hh, mm = 0) => `2025-03-${String(d).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00.000Z`
const putSel = (entry, selectionOptionIds) => api('PUT', `/time-entries/${entry}/selections`, { selectionOptionIds })

const seedSession = await pauseRunning(pool)
const executions = []
const taskIds = []
const selectionIds = []
const tagIds = []
let server
try {
  const auth = await mod('auth.js')
  const { createApp } = await mod('app.js')
  server = createApp(auth.loadConfig(process.env)).listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done))
  BASE = `http://127.0.0.1:${server.address().port}`
  COOKIE = await sessionCookie(BASE)

  // ---------- catálogo próprio: R › A › A1 e R2; seleções globais, de raiz, de subtag e de outra raiz
  const tag = async (name, level, parent = null, root = null) => {
    const id = (await q('INSERT INTO tags (name, level, parent_id, root_id) VALUES ($1, $2, $3, $4) RETURNING id', [name, level, parent, root]))[0].id
    tagIds.push(id)
    return id
  }
  const R = await tag(`${P} R`, 1)
  const R2 = await tag(`${P} R2`, 1)
  const A = await tag(`${P} A`, 2, R, R)
  const A1 = await tag(`${P} A1`, 3, A, R)
  const names = new Map()
  const selection = async (key, tagId, multiple, options) => {
    const id = (await q('INSERT INTO selections (tag_id, name, multiple) VALUES ($1, $2, $3) RETURNING id', [tagId, `${P} ${key}`, multiple]))[0].id
    selectionIds.push(id)
    names.set(id, key)
    const o = {}
    for (const [i, name] of options.entries()) {
      o[name] = (await q('INSERT INTO selection_options (selection_id, name, position) VALUES ($1, $2, $3) RETURNING id', [id, name, i + 1]))[0].id
      names.set(o[name], name)
    }
    return { id, o }
  }
  const G = await selection('G', null, true, ['g1', 'g2', 'g3'])
  const SR = await selection('SR', R, false, ['r1', 'r2'])
  const SA = await selection('SA', A, true, ['a1', 'a2'])
  const SA1 = await selection('SA1', A1, false, ['x1', 'x2'])
  const SB = await selection('SB', R2, false, ['b1'])
  const SX = await selection('SX', null, false, ['xs1'])
  const SN = await selection('SN', null, true, ['n1', 'n2'])
  const SM = await selection('SM', null, true, ['m1', 'm2'])
  // "seleção:opção+opção|…" na ordem da resposta
  const shape = (groups) => (groups ?? []).map((g) => `${names.get(g.selectionId)}:${g.optionIds.map((o) => names.get(o)).join('+')}`).join('|')
  const own = async (entry) => (await q(`SELECT s.name AS sname, o.name AS oname FROM time_entry_selections tes
      JOIN selections s ON s.id = tes.selection_id JOIN selection_options o ON o.id = tes.option_id
      WHERE tes.time_entry_id = $1 ORDER BY lower(s.name), o.position`, [entry])).map((r) => `${r.sname.slice(P.length + 1)}:${r.oname}`).join(',')
  const recordChoices = async (exec) => (await q(`SELECT o.name FROM execution_selections es JOIN selection_options o ON o.id = es.option_id
      WHERE es.task_execution_id = $1 ORDER BY o.name`, [exec])).map((r) => r.name).join(',')
  const digest = async () => (await q(`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS h FROM time_entry_selections t`))[0].h

  const newTask = async () => { const id = (await api('POST', '/tasks', { title: `${P} tarefa ${taskIds.length}` })).body.id; taskIds.push(id); return id }
  const record = async (completedAt, extra = {}) => {
    const r = await api('POST', '/executions', { taskId: await newTask(), description: P, completedAt, ...extra })
    if (r.body?.id) executions.push(r.body.id)
    return r
  }
  const add = async (exec, from, to) =>
    (await q('INSERT INTO time_entries (task_execution_id, started_at, ended_at) VALUES ($1, $2, $3) RETURNING id', [exec, from, to]))[0].id
  // Registro concluído em R › A › A1, com escolhas do registro g1 + r1, e duas sessões
  const fresh = async (d, extra = {}) => {
    const exec = (await record(day(d, 18), { rootTagId: R, tagIds: [A1], selectionOptionIds: [G.o.g1, SR.o.r1], ...extra })).body.id
    return { exec, s1: await add(exec, day(d, 10), day(d, 10, 30)), s2: await add(exec, day(d, 11), day(d, 11, 30)) }
  }

  // ---------- contrato
  const base = await fresh(1)
  let r = await putSel('nao-e-uuid', [])
  check('id inválido: 404', r.status === 404 && r.body?.error === 'Sessão não encontrada', detail(r))
  r = await putSel(randomUUID(), [])
  check('sessão inexistente: 404', r.status === 404 && r.body?.error === 'Sessão não encontrada', detail(r))
  r = await api('PUT', `/time-entries/${base.s1}/selections`, {})
  check('sem o campo: 400 "selectionOptionIds é obrigatório"', r.status === 400 && r.body?.error === 'selectionOptionIds é obrigatório', detail(r))
  r = await api('PUT', `/time-entries/${base.s1}/selections`, { selectionOptionIds: 'x' })
  check('não é lista: 400', r.status === 400 && r.body?.error === 'selectionOptionIds precisa ser uma lista de uuids', detail(r))
  r = await putSel(base.s1, ['x'])
  check('item que não é uuid: 400', r.status === 400 && r.body?.error === 'selectionOptionIds precisa ser uma lista de uuids', detail(r))
  r = await putSel(base.s1, [G.o.g1, G.o.g1])
  check('opção repetida: 400', r.status === 400 && r.body?.error === 'Opção repetida em selectionOptionIds', detail(r))
  r = await putSel(base.s1, Array.from({ length: 51 }, () => randomUUID()))
  check('51 opções: 400', r.status === 400 && r.body?.error === 'No máximo 50 opções por sessão', detail(r))
  const est = (await record(day(2, 18), { rootTagId: R, estimatedMinutes: 30 })).body
  r = await putSel(est.timeEntries[0].id, [G.o.g1])
  check('sessão estimada: 400 com a frase, nada gravado', r.status === 400 && r.body?.error === 'Sessão estimada não tem escolha própria: use as do registro' &&
    (await own(est.timeEntries[0].id)) === '', detail(r))

  r = await putSel(base.s1, [SA1.o.x2, SA.o.a2, G.o.g2, SA.o.a1, SR.o.r2])
  check('200: a sessão volta com as escolhas, na ordem (seleção pelo nome, opções pela posição)',
    r.status === 200 && r.body?.id === base.s1 && shape(r.body.selections) === 'G:g2|SA:a1+a2|SA1:x2|SR:r2' && r.body.note === null && r.body.estimated === false, detail(r))
  check('a resposta é a do banco, relida depois da escrita', (await own(base.s1)) === 'G:g2,SA:a1,SA:a2,SA1:x2,SR:r2', await own(base.s1))
  const copies = await q(`SELECT o.name, tes.selection_multiple AS m, tes.selection_global AS g, tes.tag_id, tes.root_tag_id, tes.task_execution_id, tes.entry_estimated
    FROM time_entry_selections tes JOIN selection_options o ON o.id = tes.option_id WHERE tes.time_entry_id = $1 ORDER BY o.name`, [base.s1])
  const c = Object.fromEntries(copies.map((x) => [x.name, x]))
  check('cópias certas: global sem tag nem raiz; as outras com a declarante e a raiz do registro; múltipla copiada',
    c.g2?.g === true && c.g2.tag_id === null && c.g2.root_tag_id === null && c.g2.m === true &&
    c.r2?.tag_id === R && c.r2.root_tag_id === R && c.r2.m === false && c.a1?.tag_id === A && c.x2?.tag_id === A1 && c.x2.root_tag_id === R &&
    copies.every((x) => x.task_execution_id === base.exec && x.entry_estimated === false), JSON.stringify(copies))
  check('o registro e a irmã não mudaram', (await recordChoices(base.exec)) === 'g1,r1' && (await own(base.s2)) === '', `${await recordChoices(base.exec)} / ${await own(base.s2)}`)
  r = await api('GET', '/time-entries')
  check('GET /time-entries traz as escolhas gravadas', shape(r.body?.find((e) => e.id === base.s1)?.selections) === 'G:g2|SA:a1+a2|SA1:x2|SR:r2', detail(r))
  r = await putSel(base.s1, [G.o.g3])
  check('a lista substitui tudo', r.status === 200 && shape(r.body.selections) === 'G:g3' && (await own(base.s1)) === 'G:g3', detail(r))
  r = await putSel(base.s1, [])
  check('[] limpa (volta a herdar tudo)', r.status === 200 && r.body.selections.length === 0 && (await own(base.s1)) === '', detail(r))

  // ---------- regras do registro, contadas na sessão
  const before = await digest()
  const refused = async (name, opts, pattern) => {
    const x = await putSel(base.s1, opts)
    check(`${name}: 400 pela API`, x.status === 400 && pattern.test(x.body?.error ?? ''), detail(x))
  }
  await refused('opção inexistente', [randomUUID()], /^Uma das opções não existe$/)
  await refused('seleção de outra raiz (fora do caminho)', [SB.o.b1], /"teste-sse SB" não vale para o caminho/)
  await refused('escolha única com duas', [SR.o.r1, SR.o.r2], /"teste-sse SR" é de escolha única/)
  await q('UPDATE selections SET active = false WHERE id = $1', [SX.id])
  await refused('seleção arquivada nova', [SX.o.xs1], /"teste-sse SX" está arquivada/)
  check('nenhuma recusa gravou nada', (await digest()) === before)

  // "Já estava" só na própria sessão: g3 arquivada depois de estar em s1 e no registro
  await putSel(base.s1, [G.o.g3])
  await api('PUT', `/executions/${base.exec}`, { description: P, completedAt: day(1, 18), selectionOptionIds: [G.o.g3, SR.o.r1] })
  await q('UPDATE selection_options SET active = false WHERE id = $1', [G.o.g3])
  r = await putSel(base.s1, [G.o.g3, SA.o.a1])
  check('opção arquivada que JÁ estava na sessão continua: 200', r.status === 200 && shape(r.body.selections) === 'G:g3|SA:a1', detail(r))
  r = await putSel(base.s2, [G.o.g3])
  check('opção arquivada que só o REGISTRO tem não entra na sessão: 400', r.status === 400 && /Opção arquivada em "teste-sse G"/.test(r.body?.error ?? ''), detail(r))
  await q('UPDATE selection_options SET active = true WHERE id = $1', [G.o.g3])

  // Sessão rodando de registro aberto
  const open = (await record(null, { rootTagId: R, tagIds: [A] })).body.id
  const running = await add(open, new Date(Date.now() - 600000).toISOString(), null)
  r = await putSel(running, [SA.o.a2, G.o.g1])
  check('sessão rodando de registro aberto: 200', r.status === 200 && r.body.endedAt === null && shape(r.body.selections) === 'G:g1|SA:a2', detail(r))
  await q('UPDATE time_entries SET ended_at = now() WHERE id = $1', [running])

  // ---------- cascatas
  const k = await fresh(5)
  await putSel(k.s1, [G.o.g2, SR.o.r2, SA.o.a1, SA1.o.x1])
  await putSel(k.s2, [SA1.o.x2])
  r = await api('PUT', `/executions/${k.exec}`, { description: 'só a descrição', completedAt: day(5, 18) })
  check('PUT só da descrição: nada muda nas sessões', r.status === 200 && (await own(k.s1)) === 'G:g2,SA:a1,SA1:x1,SR:r2' && (await own(k.s2)) === 'SA1:x2', detail(r))
  r = await api('PUT', `/executions/${k.exec}`, { description: P, completedAt: day(5, 18), selectionOptionIds: [] })
  check('lista [] do registro: as sessões não mudam', r.status === 200 && (await recordChoices(k.exec)) === '' && (await own(k.s1)) === 'G:g2,SA:a1,SA1:x1,SR:r2', detail(r))
  r = await api('PUT', `/executions/${k.exec}`, { description: P, completedAt: day(5, 18), estimatedMinutes: 20 })
  check('estimativa nova: as sessões reais ficam com as escolhas', r.status === 200 && r.body.timeEntries.some((e) => e.estimated) &&
    (await own(k.s1)) === 'G:g2,SA:a1,SA1:x1,SR:r2', detail(r))
  r = await api('PUT', `/executions/${k.exec}`, { description: P, completedAt: day(5, 18), estimatedMinutes: null })
  check('estimativa removida: idem', r.status === 200 && (await own(k.s1)) === 'G:g2,SA:a1,SA1:x1,SR:r2', detail(r))
  r = await api('PUT', `/executions/${k.exec}`, { description: P, completedAt: day(5, 18), rootTagId: R, tagIds: [A] })
  check('A1 sai do caminho: saem as escolhas declaradas em A1 (nas duas sessões); raiz, A e global ficam',
    r.status === 200 && (await own(k.s1)) === 'G:g2,SA:a1,SR:r2' && (await own(k.s2)) === '' &&
    shape(r.body.timeEntries.find((e) => e.id === k.s1)?.selections) === 'G:g2|SA:a1|SR:r2', detail(r))
  r = await api('PUT', `/executions/${k.exec}`, { description: P, completedAt: day(5, 18), rootTagId: R, tagIds: [], selectionOptionIds: [G.o.g1] })
  check('A sai do caminho, com lista do registro no mesmo pedido: sai a de A da sessão; raiz e global ficam',
    r.status === 200 && (await own(k.s1)) === 'G:g2,SR:r2' && (await recordChoices(k.exec)) === 'g1', detail(r))
  r = await api('PUT', `/executions/${k.exec}`, { description: P, completedAt: day(5, 18), rootTagId: R2, tagIds: [] })
  check('troca de raiz: 200 (antes era 500) e só a global fica na sessão', r.status === 200 && (await own(k.s1)) === 'G:g2' &&
    (await q('SELECT count(*)::int AS n FROM time_entry_selections WHERE task_execution_id = $1 AND NOT selection_global', [k.exec]))[0].n === 0, detail(r))
  r = await putSel(k.s1, [G.o.g2, SB.o.b1])
  check('na raiz nova, a sessão escolhe da raiz nova', r.status === 200 && shape(r.body.selections) === 'G:g2|SB:b1', detail(r))
  r = await api('PUT', `/executions/${k.exec}`, { description: P, completedAt: day(5, 18), rootTagId: null })
  check('tirar a raiz: só a global fica', r.status === 200 && (await own(k.s1)) === 'G:g2', detail(r))

  const d = await fresh(7)
  await putSel(d.s1, [G.o.g2, SA.o.a1])
  await putSel(d.s2, [SR.o.r2])
  r = await api('DELETE', `/time-entries/${d.s1}`)
  check('excluir sessão com escolhas: 200 (antes era 500), as escolhas dela somem e as da irmã ficam',
    r.status === 200 && (await q('SELECT count(*)::int AS n FROM time_entry_selections WHERE time_entry_id = $1', [d.s1]))[0].n === 0 &&
    (await own(d.s2)) === 'SR:r2' && shape(r.body?.timeEntries?.[0]?.selections) === 'SR:r2', detail(r))

  // ---------- traduções e o PATCH /selections
  const t = await fresh(9)
  await putSel(t.s1, [SN.o.n2])
  r = await api('DELETE', `/selections/${SN.id}`)
  check('apagar seleção usada só numa sessão: 409', r.status === 409 && r.body?.error === 'Esta seleção está em uso em registros: arquive em vez de apagar', detail(r))
  r = await api('DELETE', `/selection-options/${SN.o.n2}`)
  check('apagar opção usada só numa sessão: 409', r.status === 409 && r.body?.error === 'Esta opção está em uso em registros: arquive em vez de apagar', detail(r))
  r = await api('DELETE', `/selection-options/${SN.o.n1}`)
  check('a opção sem uso apaga: 204', r.status === 204, detail(r))

  await putSel(t.s1, [SM.o.m1, SM.o.m2])
  r = await api('PATCH', `/selections/${SM.id}`, { multiple: false })
  check('múltipla → única com 1 sessão de duas: 409 "1 sessão tem"', r.status === 409 &&
    r.body?.error === '1 sessão tem mais de uma opção nesta seleção: deixe uma só em cada antes de passar para escolha única', detail(r))
  await putSel(t.s2, [SM.o.m1, SM.o.m2])
  r = await api('PATCH', `/selections/${SM.id}`, { multiple: false })
  check('com 2 sessões: "2 sessões têm"', r.status === 409 && r.body?.error?.startsWith('2 sessões têm mais de uma opção nesta seleção'), detail(r))
  await api('PUT', `/executions/${t.exec}`, { description: P, completedAt: day(9, 18), selectionOptionIds: [SM.o.m1, SM.o.m2] })
  r = await api('PATCH', `/selections/${SM.id}`, { multiple: false })
  check('com 1 registro e 2 sessões: "1 registro e 2 sessões têm"', r.status === 409 &&
    r.body?.error === '1 registro e 2 sessões têm mais de uma opção nesta seleção: deixe uma só em cada antes de passar para escolha única', detail(r))
  await putSel(t.s1, [])
  await putSel(t.s2, [SM.o.m1])
  r = await api('PATCH', `/selections/${SM.id}`, { multiple: false })
  check('só o registro: a frase de antes, "1 registro tem"', r.status === 409 &&
    r.body?.error === '1 registro tem mais de uma opção nesta seleção: deixe uma só em cada antes de passar para escolha única', detail(r))
  await api('PUT', `/executions/${t.exec}`, { description: P, completedAt: day(9, 18), selectionOptionIds: [SM.o.m1] })
  r = await api('PATCH', `/selections/${SM.id}`, { multiple: false })
  const copy = async (sel) => (await q('SELECT DISTINCT selection_multiple AS m FROM time_entry_selections WHERE selection_id = $1', [sel])).map((x) => x.m)
  check('sem escolhas duplas: 200, e a cópia nas sessões acompanha (ON UPDATE CASCADE)', r.status === 200 && JSON.stringify(await copy(SM.id)) === '[false]', detail(r))
  await putSel(t.s1, [SR.o.r1])
  r = await api('PATCH', `/selections/${SR.id}`, { multiple: true })
  check('única → múltipla: 200, e a cópia nas sessões acompanha', r.status === 200 && JSON.stringify(await copy(SR.id)) === '[true]', detail(r))
  await api('PATCH', `/selections/${SR.id}`, { multiple: false })

  // ---------- corridas pela API: nenhum 500, estado final coerente
  const races = []
  for (let i = 0; i < 6; i++) {
    const x = await fresh(11 + i)
    await putSel(x.s1, [G.o.g1])
    const [a, b] = await Promise.all([
      putSel(x.s1, [G.o.g2, SA.o.a1, SR.o.r2]),
      api('PUT', `/time-entries/${x.s1}`, { startedAt: day(11 + i, 9), endedAt: day(11 + i, 9, 45) }),
    ])
    races.push(['gravar × Pausar/lápis', a.status, b.status, a.status === 200 && b.status === 200 && (await own(x.s1)) === 'G:g2,SA:a1,SR:r2'])
    const [m, n] = await Promise.all([putSel(x.s1, [G.o.g1, SA.o.a2]), putSel(x.s1, [G.o.g3, SR.o.r1])])
    const final = await own(x.s1)
    races.push(['gravar × gravar a mesma sessão', m.status, n.status, m.status === 200 && n.status === 200 && ['G:g1,SA:a2', 'G:g3,SR:r1'].includes(final)])
    const [c2, d2] = await Promise.all([putSel(x.s2, [SA.o.a2]), api('DELETE', `/time-entries/${x.s2}`)])
    races.push(['gravar × excluir a mesma sessão', c2.status, d2.status, [200, 404].includes(c2.status) && d2.status === 200 &&
      (await q('SELECT count(*)::int AS n FROM time_entry_selections WHERE time_entry_id = $1', [x.s2]))[0].n === 0])
    const [e2, f2] = await Promise.all([
      putSel(x.s1, [SA.o.a2, SA1.o.x1, G.o.g1]),
      api('PUT', `/executions/${x.exec}`, { description: P, completedAt: day(11 + i, 18), rootTagId: R2, tagIds: [] }),
    ])
    const rootLeft = (await q('SELECT count(*)::int AS n FROM time_entry_selections WHERE task_execution_id = $1 AND NOT selection_global', [x.exec]))[0].n
    races.push(['gravar × troca de raiz', e2.status, f2.status, [200, 400].includes(e2.status) && f2.status === 200 && rootLeft === 0])
    await api('PATCH', `/selections/${SM.id}`, { multiple: true })
    const [g2, h2] = await Promise.all([putSel(x.s1, [SM.o.m1, SM.o.m2]), api('PATCH', `/selections/${SM.id}`, { multiple: false })])
    const single = (await q('SELECT multiple FROM selections WHERE id = $1', [SM.id]))[0].multiple === false
    const doubles = (await q(`SELECT count(*)::int AS n FROM (SELECT 1 FROM time_entry_selections WHERE selection_id = $1
      GROUP BY time_entry_id HAVING count(*) > 1) d`, [SM.id]))[0].n
    races.push(['gravar × múltipla → única', g2.status, h2.status, [200, 400].includes(g2.status) && [200, 409].includes(h2.status) && !(single && doubles > 0)])
    await putSel(x.s1, [])
    await api('PATCH', `/selections/${SM.id}`, { multiple: true })
  }
  for (const name of [...new Set(races.map((x) => x[0]))]) {
    const runs = races.filter((x) => x[0] === name)
    const seen = runs.map((x) => `${x[1]}/${x[2]}${x[3] ? '' : '!'}`).join(' ')
    check(`corrida ${name}: ${runs.length} rodadas sem 500 e com o estado coerente [${seen}]`, runs.every((x) => x[3]), seen)
  }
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
    await pool.query('DELETE FROM tags WHERE id = ANY($1::uuid[]) AND level = 3', [tagIds])
    await pool.query('DELETE FROM tags WHERE id = ANY($1::uuid[]) AND level = 2', [tagIds])
    await pool.query('DELETE FROM tags WHERE id = ANY($1::uuid[])', [tagIds])
  }
  await resumeRunning(pool, seedSession)
  const left = (await q(`SELECT (SELECT count(*) FROM tasks WHERE title LIKE $1)::int + (SELECT count(*) FROM task_executions WHERE description LIKE $1)::int
                          + (SELECT count(*) FROM selections WHERE name LIKE $1)::int + (SELECT count(*) FROM tags WHERE name LIKE $1)::int AS n`, [`${P}%`]))[0].n
  check('dados de teste apagados (tarefas, registros, sessões e escolhas, seleções, tags)', left === 0, `${left} sobrando`)
  const runningNow = (await q('SELECT count(*)::int AS n FROM time_entries WHERE ended_at IS NULL'))[0].n
  check('a sessão rodando do seed voltou (uma rodando)', runningNow === seedSession.length, `${runningNow}`)
  const ok = results.filter(Boolean).length
  console.log(`\n${ok} de ${results.length}`)
  process.exitCode = ok === results.length && ok > 0 ? 0 : 1
  await pool.end()
  process.exit()
}
