// Conteúdo dos eventos da Atividade (fatia 1a, commit (iii)). App EM PROCESSO (BACKEND_DIR ou o real). Para cada rota coberta:
// a ação e o before/after EXATOS (só o diff; nomes legíveis em label; criar só com o depois, apagar só com o antes), arquivar e reativar
// pela mudança do active, a cascata das tags (um evento por descendente, com cascadeOf e o mesmo par tx/occurred_at), pedido sem
// mudança sem evento, e duas edições seguidas com dois eventos (a janela é só das ações automáticas). Mais as funções puras do
// activity.js: diff pelos valores reais, higiene em profundidade (nota e descrição viram contagem, link vira domínio), resumo acima
// de 4 KB (o pior caso de treino), o nome das ações. Dados próprios (prefixo teste-atv), apagados no fim; os eventos ficam.
// Uso (raiz do repo): node --env-file=backend/.env tests/api/atividade-test.mjs
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import pg from 'pg'
import { sessionCookie } from '../sessao.mjs'

if (!process.env.DATABASE_URL || !process.env.TEST_PASSWORD) {
  console.error('DATABASE_URL ou TEST_PASSWORD ausente: rode com --env-file=backend/.env')
  process.exit(2)
}
const REAL = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'backend')
const BACKEND = process.env.BACKEND_DIR ?? REAL
const mod = (file) => import(pathToFileURL(join(BACKEND, 'src', file)).href)
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const P = 'teste-atv'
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
const eventsAfter = async (from) => (await pool.query(
  `SELECT action, entity, entity_id AS "entityId", execution_id AS "executionId", before, after, tx::text, occurred_at::text AS at
   FROM activity_events WHERE id > $1 AND entity_id = ANY($2::uuid[]) ORDER BY id`, [from, [...known]])).rows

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
  await pool.query('DELETE FROM exercises WHERE name LIKE $1', [`${P}%`])
  await pool.query('DELETE FROM measure_kinds WHERE measure_id IN (SELECT id FROM measures WHERE name LIKE $1)', [`${P}%`])
  await pool.query('DELETE FROM measures WHERE name LIKE $1', [`${P}%`])
  await pool.query('DELETE FROM selection_options WHERE selection_id IN (SELECT id FROM selections WHERE name LIKE $1)', [`${P}%`])
  await pool.query('DELETE FROM selections WHERE name LIKE $1', [`${P}%`])
  for (const level of [3, 2, 1]) await pool.query('DELETE FROM tags WHERE name LIKE $1 AND level = $2', [`${P}%`, level])
  await pool.query('DELETE FROM tasks WHERE title LIKE $1', [`${P}%`])
}

await cleanAll()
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

  // ---- em todos os eventos desta rodada: nenhuma chave de texto em profundidade nenhuma
  const all = (await pool.query("SELECT count(*) AS n FROM activity_events WHERE entity_id = ANY($1::uuid[]) AND (jsonb_path_exists(coalesce(before, '{}'), 'lax $.**.note') OR jsonb_path_exists(coalesce(after, '{}'), 'lax $.**.description'))", [[...known]])).rows[0].n
  check('nenhum evento desta rodada traz chave note ou description', Number(all) === 0, all)
} catch (err) {
  check(`bateria sem erro inesperado: ${err.message}`, false)
} finally {
  server?.close()
  await cleanAll().catch((err) => check(`limpeza: ${err.message}`, false))
  const left = await pool.query(`SELECT (SELECT count(*) FROM tasks WHERE title LIKE $1) + (SELECT count(*) FROM tags WHERE name LIKE $1)
    + (SELECT count(*) FROM exercises WHERE name LIKE $1) + (SELECT count(*) FROM measures WHERE name LIKE $1)
    + (SELECT count(*) FROM selections WHERE name LIKE $1) AS n`, [`${P}%`])
  check('nada de teste sobrou (fora os eventos, que ficam)', Number(left.rows[0].n) === 0)
  await pool.end()
}
const passed = results.filter(Boolean).length
console.log(`\n${passed} de ${results.length}`)
process.exit(passed === results.length && results.length > 0 ? 0 : 1)
