// Conteúdo dos eventos da Atividade (fatia 1a, commits (iii-a) e (iii-b)). App EM PROCESSO (BACKEND_DIR ou o real). Para cada rota:
// a ação e o before/after EXATOS (só o diff; nomes legíveis em label; criar só com o depois, apagar só com o antes), arquivar e reativar
// pela mudança do active, a cascata das tags (um evento por descendente, com cascadeOf e o mesmo par tx/occurred_at), pedido sem
// mudança sem evento, e duas edições seguidas com dois eventos (a janela é só das ações automáticas). Mais as funções puras do
// activity.js: diff pelos valores reais, higiene em profundidade (nota e descrição viram contagem, link vira domínio), resumo acima
// de 4 KB (o pior caso de treino), o nome das ações. No (iii-b): obra (link só pelo domínio), registro (descrição só pela contagem,
// a estimada no registro e nunca como sessão, o Finalizar com a sessão que ele fecha, o Desfazer, a troca de caminho com as escolhas que
// a sessão perde), sessão (as 5 rotas), a janela de 10 min encurtada a 2 s (nota e treino: uma por rajada, por entidade) e o pior caso de
// treino pela API (grava, evento resumido). Dados próprios (prefixo teste-atv), apagados no fim; os eventos ficam; pausa a sessão rodando
// do seed e a devolve.
// Uso (raiz do repo): node --env-file=backend/.env tests/api/atividade-test.mjs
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
const P = 'teste-atv'
// A janela das gravações automáticas, encurtada só no app desta bateria (o recordEvent lê a cada evento)
process.env.ACTIVITY_WINDOW_MS = '2000'
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((y) => [y, x[y]])) : x))
const same = (a, b) => stable(a) === stable(b)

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
const maxId = async () => Number((await pool.query('SELECT coalesce(max(id), 0) AS m FROM activity_events')).rows[0].m)
const known = new Set()
// Os eventos das entidades da bateria e os de qualquer sessão de um registro dela (inclusive a estimada, que nasce dentro dele)
const eventsAfter = async (from) => (await pool.query(
  `SELECT action, entity, entity_id AS "entityId", execution_id AS "executionId", before, after, tx::text, occurred_at::text AS at
   FROM activity_events WHERE id > $1 AND (entity_id = ANY($2::uuid[]) OR execution_id = ANY($2::uuid[])) ORDER BY id`, [from, [...known]])).rows

// Faz o pedido e confere os eventos dele, exatos e na ordem: [{ id, action, before, after }]
async function expect(name, [method, path, body], status, wanted) {
  const from = await maxId()
  const r = await api(method, path, body)
  if (r.body?.id) known.add(r.body.id)
  const ev = await eventsAfter(from)
  const want = (typeof wanted === 'function' ? wanted(r) : wanted)
  const got = ev.map((e) => ({ id: e.entityId, action: e.action, before: e.before, after: e.after }))
  check(`${name}: ${status}, eventos exatos`, r.status === status && same(got, want), `${r.status}; veio ${stable(got).slice(0, 600)}; esperado ${stable(want).slice(0, 400)}`)
  return { r, ev }
}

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

await cleanAll()
const seedSession = await pauseRunning(pool)
let server
try {
  // ---- funções puras
  const A = await mod('activity.js')
  check('diff: só os campos que mudaram', same(A.diff({ a: 1, b: 2, c: [1] }, { a: 1, b: 3, c: [1] }, ['a', 'b', 'c']), { before: { b: 2 }, after: { b: 3 } }))
  check('diff: nada mudou = null', A.diff({ a: 1, l: [1, 2] }, { a: 1, l: [1, 2] }, ['a', 'l']) === null)
  check('diff: texto trocado por outro do mesmo tamanho é mudança', A.diff({ note: 'abc' }, { note: 'xyz' }, ['note']) !== null)
  check('diff: ordem das chaves de objeto não conta', A.diff({ m: { x: 1, y: 2 } }, { m: { y: 2, x: 1 } }, ['m']) === null)
  const dirty = { note: 'frase inventada', description: 'outra frase inventada', ok: 1, a: { b: [{ note: 'xx', c: { description: null } }] },
    url: 'https://www.exemplo.com/caminho?is=abc', linkUrl: 'http://sub.exemplo.org:8080/x#y', z: [[{ note: 'q' }]] }
  const cleaned = A.clean(dirty)
  check('higiene: note e description viram a contagem, em qualquer profundidade', same(cleaned, {
    noteChars: 15, descriptionChars: 21, ok: 1, a: { b: [{ noteChars: 2, c: { descriptionChars: null } }] },
    urlDomain: 'exemplo.com', linkDomain: 'sub.exemplo.org', z: [[{ noteChars: 1 }]],
  }), stable(cleaned))
  check('higiene: nada do texto nem do caminho do link sobra', !/inventada|caminho|is=abc|8080/.test(JSON.stringify(cleaned)))
  check('higiene: link inválido vira null', A.clean({ url: 'não é link' }).urlDomain === null)
  const workout = Array.from({ length: 30 }, (_, i) => ({ exerciseId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, sets: Array.from({ length: 50 }, () => ({ reps: 1000, weightKg: 9999.99 })) }))
  const worst = { workout, completedAt: '2026-12-29T10:00:00.000Z' }
  const summary = A.summarize(worst)
  check(`resumo: o pior caso de treino (${Buffer.byteLength(JSON.stringify(worst))} bytes) vira contagens`,
    same(summary, { workout: { exercises: 30, sets: 1500 }, completedAt: '2026-12-29T10:00:00.000Z', summarized: true }), stable(summary))
  const small = { a: [1, 2, 3], b: 'x' }
  check('resumo: lado pequeno fica igual', A.summarize(small) === small)
  const wide = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`campo_${i}`, 'x'.repeat(20)]))
  const wideSum = A.summarize(wide)
  check('resumo: sem lista para encolher, sobram só os nomes dos campos (e cabe nos 4 KB?)', wideSum.summarized === true && Array.isArray(wideSum.fields) && wideSum.fields.length === 400, stable(wideSum).slice(0, 120))
  check('nomes das ações: feminino e masculino', A.actionName('tag', 'criad') === 'tag.criada' && A.actionName('exercicio', 'arquivad') === 'exercicio.arquivado' && A.actionName('tipo_medida', 'apagad') === 'tipo_medida.apagado')
  check('arquivar e reativar vencem a edição', A.changeAction('tarefa', { active: true }, { active: false }) === 'tarefa.arquivada' &&
    A.changeAction('opcao', { active: false }, { active: true }) === 'opcao.reativada' && A.changeAction('medida', { active: true }, { active: true }) === 'medida.editada')
  check('janela só nas duas ações automáticas', [...A.WINDOWED].sort().join() === 'registro.treino_salvo,sessao.nota_editada', [...A.WINDOWED].join())

  const auth = await mod('auth.js')
  const { createApp } = await mod('app.js')
  server = createApp(auth.loadConfig(process.env)).listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done))
  BASE = `http://127.0.0.1:${server.address().port}`
  const must = async (method, path, body) => {
    const r = await api(method, path, body)
    if (r.status >= 300) throw new Error(`preparação ${method} ${path}: ${r.status} ${r.text.slice(0, 120)}`)
    if (r.body?.id) known.add(r.body.id)
    return r.body
  }

  // ---- tarefa
  const t = `${P} tarefa`
  let x = await expect('tarefa criada', ['POST', '/tasks', { title: t }], 201, (r) => [{ id: r.body.id, action: 'tarefa.criada', before: null, after: { title: t, frequency: 'none', active: true } }])
  const T = x.r.body.id
  await expect('tarefa editada (só a frequência)', ['PATCH', `/tasks/${T}`, { frequency: 'weekly' }], 200,
    [{ id: T, action: 'tarefa.editada', before: { frequency: 'none' }, after: { frequency: 'weekly', label: t } }])
  await expect('tarefa arquivada junto com o título: a ação é arquivar', ['PATCH', `/tasks/${T}`, { active: false, title: `${t} 2` }], 200,
    [{ id: T, action: 'tarefa.arquivada', before: { title: t, active: true }, after: { title: `${t} 2`, active: false, label: `${t} 2` } }])
  await expect('tarefa reativada', ['PATCH', `/tasks/${T}`, { active: true }], 200,
    [{ id: T, action: 'tarefa.reativada', before: { active: false }, after: { active: true, label: `${t} 2` } }])
  await expect('tarefa sem mudança: nenhum evento', ['PATCH', `/tasks/${T}`, { active: true }], 200, [])
  await expect('duas edições seguidas: dois eventos (sem janela)', ['PATCH', `/tasks/${T}`, { frequency: 'daily' }], 200,
    [{ id: T, action: 'tarefa.editada', before: { frequency: 'weekly' }, after: { frequency: 'daily', label: `${t} 2` } }])

  // ---- tag, com a cascata
  x = await expect('tag raiz criada', ['POST', '/tags', { name: `${P} raiz` }], 201, (r) => [{ id: r.body.id, action: 'tag.criada', before: null, after: { name: `${P} raiz`, level: 1 } }])
  const R = x.r.body.id
  x = await expect('subtag criada', ['POST', '/tags', { name: `${P} filha`, parentId: R }], 201, (r) => [{ id: r.body.id, action: 'tag.criada', before: null, after: { name: `${P} filha`, parentId: R, level: 2 } }])
  const C = x.r.body.id
  const N = (await must('POST', '/tags', { name: `${P} neta`, parentId: C })).id
  await expect('tag renomeada', ['PATCH', `/tags/${R}`, { name: `${P} raiz nova` }], 200,
    [{ id: R, action: 'tag.editada', before: { name: `${P} raiz` }, after: { name: `${P} raiz nova`, label: `${P} raiz nova` } }])
  await expect('tag passa a usar treino', ['PATCH', `/tags/${C}`, { tracksWorkout: true }], 200,
    [{ id: C, action: 'tag.editada', before: { tracksWorkout: false }, after: { tracksWorkout: true, label: `${P} filha` } }])
  x = await expect('arquivar a raiz: ela e cada descendente, com cascadeOf', ['PATCH', `/tags/${R}`, { active: false }], 200, [
    { id: R, action: 'tag.arquivada', before: { active: true }, after: { active: false, label: `${P} raiz nova` } },
    { id: C, action: 'tag.arquivada', before: { active: true }, after: { active: false, label: `${P} filha`, cascadeOf: R } },
    { id: N, action: 'tag.arquivada', before: { active: true }, after: { active: false, label: `${P} neta`, cascadeOf: R } },
  ])
  check('a cascata é um pedido só (mesmo par tx, occurred_at)', x.ev.length === 3 && new Set(x.ev.map((e) => `${e.tx} ${e.at}`)).size === 1)
  await expect('reativar a raiz (só ela)', ['PATCH', `/tags/${R}`, { active: true }], 200,
    [{ id: R, action: 'tag.reativada', before: { active: false }, after: { active: true, label: `${P} raiz nova` } }])
  const D = (await must('POST', '/tags', { name: `${P} apagar` })).id
  await expect('tag apagada', ['DELETE', `/tags/${D}`], 204,
    [{ id: D, action: 'tag.apagada', before: { name: `${P} apagar`, level: 1, active: true, tracksPhase: false, tracksWorkout: false }, after: null }])

  // ---- exercício
  x = await expect('exercício criado', ['POST', '/exercises', { name: `${P} remada` }], 201, (r) => [{ id: r.body.id, action: 'exercicio.criado', before: null, after: { name: `${P} remada`, active: true } }])
  const X = x.r.body.id
  await expect('exercício arquivado', ['PATCH', `/exercises/${X}`, { active: false }], 200,
    [{ id: X, action: 'exercicio.arquivado', before: { active: true }, after: { active: false, label: `${P} remada` } }])
  await expect('exercício renomeado', ['PATCH', `/exercises/${X}`, { name: `${P} remada baixa` }], 200,
    [{ id: X, action: 'exercicio.editado', before: { name: `${P} remada` }, after: { name: `${P} remada baixa`, label: `${P} remada baixa` } }])
  await expect('exercício apagado', ['DELETE', `/exercises/${X}`], 204,
    [{ id: X, action: 'exercicio.apagado', before: { name: `${P} remada baixa`, active: false }, after: null }])

  // ---- medida e tipo
  const RM = (await must('POST', '/tags', { name: `${P} medida` })).id
  x = await expect('medida criada com os tipos', ['POST', '/measures', { tagId: RM, name: `${P} páginas`, singular: `${P} página`, kinds: [`${P} lida`, `${P} anotada`] }], 201,
    (r) => [{ id: r.body.id, action: 'medida.criada', before: null, after: { tagId: RM, name: `${P} páginas`, singular: `${P} página`, allowsDecimal: false, kinds: [`${P} anotada`, `${P} lida`] } }])
  const M = x.r.body.id
  const K1 = x.r.body.kinds.find((k) => k.name === `${P} lida`).id
  known.add(K1)
  await expect('medida passa a aceitar decimal', ['PATCH', `/measures/${M}`, { allowsDecimal: true }], 200,
    [{ id: M, action: 'medida.editada', before: { allowsDecimal: false }, after: { allowsDecimal: true, label: `${P} páginas` } }])
  await expect('medida arquivada', ['PATCH', `/measures/${M}`, { active: false }], 200,
    [{ id: M, action: 'medida.arquivada', before: { active: true }, after: { active: false, label: `${P} páginas` } }])
  x = await expect('tipo criado', ['POST', `/measures/${M}/kinds`, { name: `${P} relida` }], 201,
    (r) => [{ id: r.body.id, action: 'tipo_medida.criado', before: null, after: { measureId: M, name: `${P} relida` } }])
  const K2 = x.r.body.id
  await expect('tipo arquivado', ['PATCH', `/measure-kinds/${K1}`, { active: false }], 200,
    [{ id: K1, action: 'tipo_medida.arquivado', before: { active: true }, after: { active: false, label: `${P} lida` } }])
  await expect('tipo apagado', ['DELETE', `/measure-kinds/${K2}`], 204,
    [{ id: K2, action: 'tipo_medida.apagado', before: { measureId: M, name: `${P} relida`, active: true }, after: null }])
  await expect('medida apagada (com os tipos que sobraram)', ['DELETE', `/measures/${M}`], 204,
    [{ id: M, action: 'medida.apagada', before: { tagId: RM, name: `${P} páginas`, singular: `${P} página`, allowsDecimal: true, active: false, kinds: [`${P} anotada`, `${P} lida`] }, after: null }])

  // ---- seleção e opção
  const RS = (await must('POST', '/tags', { name: `${P} seleção` })).id
  x = await expect('seleção criada com as opções', ['POST', '/selections', { tagId: RS, name: `${P} meio`, options: [`${P} papel`, `${P} tela`] }], 201,
    (r) => [{ id: r.body.id, action: 'selecao.criada', before: null, after: { tagId: RS, name: `${P} meio`, multiple: false, options: [`${P} papel`, `${P} tela`] } }])
  const S = x.r.body.id
  const [O1, O2] = x.r.body.options.map((o) => { known.add(o.id); return o.id })
  await expect('seleção passa a múltipla', ['PATCH', `/selections/${S}`, { multiple: true }], 200,
    [{ id: S, action: 'selecao.editada', before: { multiple: false }, after: { multiple: true, label: `${P} meio` } }])
  x = await expect('opção criada no fim', ['POST', '/selection-options', { selectionId: S, name: `${P} lousa` }], 201,
    (r) => [{ id: r.body.id, action: 'opcao.criada', before: null, after: { selectionId: S, name: `${P} lousa`, position: 3 } }])
  const O3 = x.r.body.id
  await expect('opção arquivada', ['PATCH', `/selection-options/${O2}`, { active: false }], 200,
    [{ id: O2, action: 'opcao.arquivada', before: { active: true }, after: { active: false, label: `${P} tela` } }])
  await expect('opção reativada', ['PATCH', `/selection-options/${O2}`, { active: true }], 200,
    [{ id: O2, action: 'opcao.reativada', before: { active: false }, after: { active: true, label: `${P} tela` } }])
  await expect('opção apagada', ['DELETE', `/selection-options/${O3}`], 204,
    [{ id: O3, action: 'opcao.apagada', before: { selectionId: S, name: `${P} lousa`, position: 3, active: true }, after: null }])
  await expect('seleção arquivada', ['PATCH', `/selections/${S}`, { active: false }], 200,
    [{ id: S, action: 'selecao.arquivada', before: { active: true }, after: { active: false, label: `${P} meio` } }])
  await expect('seleção apagada (com as opções, na ordem)', ['DELETE', `/selections/${S}`], 204,
    [{ id: S, action: 'selecao.apagada', before: { tagId: RS, name: `${P} meio`, multiple: true, active: false, options: [`${P} papel`, `${P} tela`] }, after: null }])
  known.add(O1)

  // ======== (iii-b) obra, registro e sessão
  const day = (d, hh, mm = 0) => `2025-03-${String(d).padStart(2, '0')}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00.000Z`
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
  const RW = (await must('POST', '/tags', { name: `${P} obras` })).id
  const tw = `${P} ler`
  const TW = (await must('POST', '/tasks', { title: tw })).id

  // ---- obra (o link só pelo domínio)
  x = await expect('obra criada (link só pelo domínio)', ['POST', '/works', { title: `${P} obra`, defaultTagId: RW, defaultTaskId: TW, url: 'https://www.exemplo.com/livro?is=abc' }], 201,
    (r) => [{ id: r.body.id, action: 'obra.criada', before: null, after: { title: `${P} obra`, status: 'em_andamento', defaultTagId: RW, defaultTaskId: TW, urlDomain: 'exemplo.com' } }])
  const W = x.r.body.id
  await expect('obra pausada', ['PATCH', `/works/${W}`, { status: 'pausado' }], 200,
    [{ id: W, action: 'obra.editada', before: { status: 'em_andamento' }, after: { status: 'pausado', label: `${P} obra` } }])
  await expect('obra com outro link', ['PATCH', `/works/${W}`, { url: 'https://outro.org/x?y=1' }], 200,
    [{ id: W, action: 'obra.editada', before: { urlDomain: 'exemplo.com' }, after: { urlDomain: 'outro.org', label: `${P} obra` } }])
  const W2 = (await must('POST', '/works', { title: `${P} obra 2`, defaultTagId: RW, defaultTaskId: TW })).id
  await expect('obra apagada', ['DELETE', `/works/${W2}`], 204,
    [{ id: W2, action: 'obra.apagada', before: { title: `${P} obra 2`, status: 'em_andamento', defaultTagId: RW, defaultTaskId: TW }, after: null }])

  // ---- registro
  x = await expect('registro criado (descrição e link sem o texto)', ['POST', '/executions', { taskId: TW, description: 'frase inventada um', completedAt: day(15, 10), workId: W, linkUrl: 'https://www.video.exemplo.com/v?is=xyz' }], 201,
    (r) => [{ id: r.body.id, action: 'registro.criado', before: null, after: { taskId: TW, completedAt: day(15, 10), descriptionChars: 18, workId: W, linkDomain: 'video.exemplo.com', label: tw } }])
  const E1 = x.r.body.id
  await expect('lápis: descrição trocada por outra do mesmo tamanho', ['PUT', `/executions/${E1}`, { description: 'frase inventada xx', completedAt: day(15, 10) }], 200,
    [{ id: E1, action: 'registro.editado', before: { descriptionChars: 18 }, after: { descriptionChars: 18, label: tw } }])
  await expect('lápis sem mudança: nenhum evento', ['PUT', `/executions/${E1}`, { description: 'frase inventada xx', completedAt: day(15, 10) }], 200, [])
  x = await expect('registro com duração estimada', ['POST', '/executions', { taskId: TW, completedAt: day(16, 10), estimatedMinutes: 10 }], 201,
    (r) => [{ id: r.body.id, action: 'registro.criado', before: null, after: { taskId: TW, completedAt: day(16, 10), estimatedSeconds: 600, label: tw } }])
  const EE = x.r.body.id
  await expect('estimativa trocada: no registro, sem evento de sessão', ['PUT', `/executions/${EE}`, { description: null, completedAt: day(16, 10), estimatedSeconds: 900 }], 200,
    [{ id: EE, action: 'registro.editado', before: { estimatedSeconds: 600 }, after: { estimatedSeconds: 900, label: tw } }])
  await expect('"Quando" mudou: a estimada acompanha, só o completedAt no evento', ['PUT', `/executions/${EE}`, { description: null, completedAt: day(16, 11) }], 200,
    [{ id: EE, action: 'registro.editado', before: { completedAt: day(16, 10) }, after: { completedAt: day(16, 11), label: tw } }])

  // Iniciar, sessão, Finalizar (fecha a sessão: evento próprio), Desfazer
  const to = `${P} cronometrar`
  const TO = (await must('POST', '/tasks', { title: to })).id
  x = await expect('registro iniciado', ['POST', '/executions', { taskId: TO, completedAt: null }], 201,
    (r) => [{ id: r.body.id, action: 'registro.iniciado', before: null, after: { taskId: TO, label: to } }])
  const EO = x.r.body.id
  const ago = (min) => new Date(Math.floor((Date.now() - min * 60000) / 1000) * 1000).toISOString()
  const s0 = ago(40)
  x = await expect('sessão iniciada', ['POST', '/time-entries', { taskExecutionId: EO, startedAt: s0 }], 201,
    (r) => [{ id: r.body.id, action: 'sessao.iniciada', before: null, after: { startedAt: s0, label: to } }])
  const SO = x.r.body.id
  const fim = ago(1)
  x = await expect('Finalizar: o registro e a sessão que ele fechou', ['PUT', `/executions/${EO}`, { description: null, completedAt: fim }], 200, [
    { id: EO, action: 'registro.finalizado', before: { completedAt: null }, after: { completedAt: fim, label: to } },
    { id: SO, action: 'sessao.pausada', before: { endedAt: null }, after: { endedAt: fim, label: to } },
  ])
  check('Finalizar: um pedido só, e a sessão aponta para o registro', x.ev.length === 2 && new Set(x.ev.map((e) => `${e.tx} ${e.at}`)).size === 1 && x.ev[1].executionId === EO)
  await expect('Desfazer: o registro reaberto', ['PUT', `/executions/${EO}`, { description: null, completedAt: null }], 200,
    [{ id: EO, action: 'registro.reaberto', before: { completedAt: fim }, after: { completedAt: null, label: to } }])
  await expect('sessão reaberta', ['PUT', `/time-entries/${SO}`, { startedAt: s0, endedAt: null }], 200,
    [{ id: SO, action: 'sessao.reaberta', before: { endedAt: fim }, after: { endedAt: null, label: to } }])
  const fim2 = ago(2)
  await expect('sessão pausada', ['PUT', `/time-entries/${SO}`, { startedAt: s0, endedAt: fim2 }], 200,
    [{ id: SO, action: 'sessao.pausada', before: { endedAt: null }, after: { endedAt: fim2, label: to } }])
  const s1 = ago(45)
  await expect('sessão editada (só o início)', ['PUT', `/time-entries/${SO}`, { startedAt: s1, endedAt: fim2 }], 200,
    [{ id: SO, action: 'sessao.editada', before: { startedAt: s0 }, after: { startedAt: s1, label: to } }])

  // Troca de caminho: as escolhas próprias da sessão que saem viram evento da sessão
  const RA = (await must('POST', '/tags', { name: `${P} caminho a` })).id
  const RB = (await must('POST', '/tags', { name: `${P} caminho b` })).id
  const SA = await must('POST', '/selections', { tagId: RA, name: `${P} lugar`, options: [`${P} casa`, `${P} rua`] })
  known.add(SA.id)
  const OA = SA.options[0].id
  known.add(OA)
  const ER = (await must('POST', '/executions', { taskId: TW, completedAt: day(17, 10), rootTagId: RA })).id
  const insert = async (exec, from, toAt) => {
    const id = (await pool.query('INSERT INTO time_entries (task_execution_id, started_at, ended_at) VALUES ($1, $2, $3) RETURNING id', [exec, from, toAt])).rows[0].id
    known.add(id)
    return id
  }
  const SR = await insert(ER, day(17, 9), day(17, 9, 30))
  await expect('escolha própria da sessão', ['PUT', `/time-entries/${SR}/selections`, { selectionOptionIds: [OA] }], 200,
    [{ id: SR, action: 'sessao.selecoes_editadas', before: { selections: [] }, after: { selections: [{ selectionId: SA.id, optionIds: [OA] }], label: tw } }])
  await expect('caminho trocado: o registro e a escolha que a sessão perdeu', ['PUT', `/executions/${ER}`, { description: null, completedAt: day(17, 10), rootTagId: RB, tagIds: [] }], 200, [
    { id: ER, action: 'registro.editado', before: { rootTagId: RA }, after: { rootTagId: RB, label: tw } },
    { id: SR, action: 'sessao.selecoes_editadas', before: { selections: [{ selectionId: SA.id, optionIds: [OA] }] }, after: { selections: [], label: tw } },
  ])

  // Nota: uma por rajada (a janela, encurtada a 2 s nesta bateria), por sessão; nunca o texto
  const SR2 = await insert(ER, day(17, 8), day(17, 8, 30))
  await expect('nota escrita: só a contagem', ['PATCH', `/time-entries/${SR}`, { note: 'frase inventada um' }], 200,
    [{ id: SR, action: 'sessao.nota_editada', before: { noteChars: null }, after: { noteChars: 18, label: tw } }])
  await expect('nota de novo, dentro da janela: nenhum evento', ['PATCH', `/time-entries/${SR}`, { note: 'frase inventada dois' }], 200, [])
  await expect('nota de OUTRA sessão, dentro da janela: grava', ['PATCH', `/time-entries/${SR2}`, { note: 'frase inventada' }], 200,
    [{ id: SR2, action: 'sessao.nota_editada', before: { noteChars: null }, after: { noteChars: 15, label: tw } }])
  await sleep(2300)
  await expect('depois da janela, nota do mesmo tamanho com outro texto: grava', ['PATCH', `/time-entries/${SR}`, { note: 'frase inventada tres' }], 200,
    [{ id: SR, action: 'sessao.nota_editada', before: { noteChars: 20 }, after: { noteChars: 20, label: tw } }])
  await expect('sessão excluída (nota e escolhas só como contagem e ids)', ['DELETE', `/time-entries/${SR2}`], 200,
    [{ id: SR2, action: 'sessao.excluida', before: { startedAt: day(17, 8), endedAt: day(17, 8, 30), noteChars: 15, selections: [], label: tw }, after: null }])

  // Treino: o pior caso grava (200) com o evento resumido. A janela num outro registro, com treino pequeno: o pior caso demora mais que a
  // janela encurtada (o occurred_at é o começo da transação), o que com os 10 min de verdade não acontece
  const RTW = (await must('POST', '/tags', { name: `${P} academia` })).id
  await must('PATCH', `/tags/${RTW}`, { tracksWorkout: true })
  const tt = `${P} treinar`
  const TT = (await must('POST', '/tasks', { title: tt })).id
  const ET = (await must('POST', '/executions', { taskId: TT, completedAt: day(18, 10), rootTagId: RTW })).id
  const exercises = []
  for (let i = 0; i < 30; i++) exercises.push((await must('POST', '/exercises', { name: `${P} exercício ${i}` })).id)
  const worstWorkout = exercises.map((exerciseId) => ({ exerciseId, sets: Array.from({ length: 50 }, () => ({ reps: 1000, weightKg: 9999.99 })) }))
  await expect('pior caso de treino (30 × 50): grava, e o evento sai resumido', ['PUT', `/executions/${ET}/workout`, { workout: worstWorkout }], 200,
    [{ id: ET, action: 'registro.treino_salvo', before: { workout: null }, after: { workout: { exercises: 30, sets: 1500 }, label: tt, summarized: true } }])
  const ETW = (await must('POST', '/executions', { taskId: TT, completedAt: day(19, 10), rootTagId: RTW })).id
  const set = { reps: 8, weightKg: null }
  const wk = (n) => [{ exerciseId: exercises[0], sets: Array.from({ length: n }, () => ({ reps: 8 })) }]
  const shown = (n) => [{ exerciseId: exercises[0], sets: Array.from({ length: n }, () => set) }]
  await expect('treino série a série: a 1ª gravação da rajada grava', ['PUT', `/executions/${ETW}/workout`, { workout: wk(1) }], 200,
    [{ id: ETW, action: 'registro.treino_salvo', before: { workout: null }, after: { workout: shown(1), label: tt } }])
  await expect('a série seguinte, dentro da janela: nenhum evento', ['PUT', `/executions/${ETW}/workout`, { workout: wk(2) }], 200, [])
  await sleep(2300)
  await expect('depois da janela: outro evento (o antes é o que a gravação sem evento deixou)', ['PUT', `/executions/${ETW}/workout`, { workout: wk(3) }], 200,
    [{ id: ETW, action: 'registro.treino_salvo', before: { workout: shown(2) }, after: { workout: shown(3), label: tt } }])
  const texto = (await pool.query("SELECT count(*) AS n FROM activity_events WHERE entity_id = ANY($1::uuid[]) AND (coalesce(before::text, '') || coalesce(after::text, '')) ~ '(inventada|is=abc|is=xyz|/livro|/v\\?)'", [[...known]])).rows[0].n
  check('nenhum texto de nota ou descrição, nem caminho de link, nos eventos', Number(texto) === 0, texto)

  // ---- em todos os eventos desta rodada: nenhuma chave de texto em profundidade nenhuma
  const all = (await pool.query("SELECT count(*) AS n FROM activity_events WHERE entity_id = ANY($1::uuid[]) AND (jsonb_path_exists(coalesce(before, '{}'), 'lax $.**.note') OR jsonb_path_exists(coalesce(after, '{}'), 'lax $.**.description'))", [[...known]])).rows[0].n
  check('nenhum evento desta rodada traz chave note ou description', Number(all) === 0, all)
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
