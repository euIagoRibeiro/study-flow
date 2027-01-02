// Rota GET /atividade (fatia 1a, commit (iv-a)), num banco TEMPORÁRIO: todas as migrations, eventos inventados inseridos pelo
// dono com a hora, o tx e o id escolhidos (o gatilho que força a hora fica desligado SÓ ali e só durante a carga), e o backend real
// em processo conectado com o papel da API (studyflow_api: só SELECT e INSERT, pela RLS). Nada vai para o banco de dev.
// Confere: formato; ordem dos pedidos e dos eventos contra um oráculo; grupo = (tx, occurred_at), inclusive dois pedidos no mesmo
// instante e o mesmo tx em instantes diferentes (banco restaurado); dia local em São Paulo, Tóquio e UTC (23:59 e 00:01); cursor
// (as páginas juntas = a lista inteira, sem repetir nem pular, nenhum instante em duas páginas, evento novo entre as páginas);
// filtros e período; evento órfão sem nome; 400 e 401; as listas fechadas do activity.js contra as CHECKs do banco; nada gravado.
// Uso (raiz do repo): node --env-file=backend/.env tests/api/atividade-rota-test.mjs
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import pg from 'pg'
import { sessionCookie } from '../sessao.mjs'

if (!process.env.DATABASE_URL || !process.env.TEST_PASSWORD) {
  console.error('DATABASE_URL ou TEST_PASSWORD ausente: rode com --env-file=backend/.env')
  process.exit(2)
}
const original = new URL(process.env.DATABASE_URL)
if (original.pathname !== '/studyflow') {
  console.error(`banco inesperado: ${original.pathname}`)
  process.exit(2)
}
const TEMP = 'studyflow_atividade_rota'
const at = (db, params = {}) => {
  const u = new URL(original)
  u.pathname = `/${db}`
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
  return u.toString()
}
const REAL = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'backend')
const BACKEND = process.env.BACKEND_DIR ?? REAL
const mod = (file) => import(pathToFileURL(join(BACKEND, 'src', file)).href)

const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${String(detail).slice(0, 300)})`}`)
}

// ---- os eventos inventados: ids fora da ordem do tempo de propósito (o cursor só pelo id erraria)
const u = (n) => `00000000-0000-4000-8a00-${String(n).padStart(12, '0')}`
const NIL = '00000000-0000-0000-0000-000000000000'
const R1 = u(101)
const R2 = u(102)
const S1 = u(201)
const ev = (id, tx, iso, action, entityId, extra = {}) => ({
  id, tx, iso, action, entity: action.split('.')[0], entityId,
  executionId: extra.executionId ?? null, before: extra.before ?? null, after: extra.after ?? null,
})
const EVENTS = [
  // cascada de tags (a de cima primeiro), 23:00 de 10/06 em Tóquio
  ev(40, 500, '2025-06-10T14:00:00.123456Z', 'tag.arquivada', u(1), { before: { active: true, label: 'teste Idiomas' }, after: { active: false, label: 'teste Idiomas' } }),
  ev(41, 500, '2025-06-10T14:00:00.123456Z', 'tag.arquivada', u(2), { before: { active: true, label: 'teste Inglês' }, after: { active: false, label: 'teste Inglês', cascadeOf: u(1) } }),
  ev(42, 500, '2025-06-10T14:00:00.123456Z', 'tag.arquivada', u(3), { before: { active: true, label: 'teste Verbs' }, after: { active: false, label: 'teste Verbs', cascadeOf: u(1) } }),
  // 23:59:30 de 10/06 em Tóquio: o Finalizar e a sessão que ele fechou (ids menores que os da cascata, mais tarde no tempo)
  ev(10, 501, '2025-06-10T14:59:30Z', 'registro.finalizado', R1, { executionId: R1, before: { completedAt: null, label: 'teste ler' }, after: { completedAt: '2025-06-10T14:59:30.000Z', label: 'teste ler' } }),
  ev(11, 501, '2025-06-10T14:59:30Z', 'sessao.pausada', S1, { executionId: R1, before: { endedAt: null, label: 'teste ler' }, after: { endedAt: '2025-06-10T14:59:30.000Z', label: 'teste ler' } }),
  // 00:00:30 de 11/06 em Tóquio
  ev(30, 502, '2025-06-10T15:00:30Z', 'obra.criada', u(4), { after: { title: 'teste Obra', status: 'em_andamento', urlDomain: 'exemplo.com' } }),
  // órfão e sem nome (nenhum label, id de tarefa que não existe), 23:59:59,999999 de 10/06 em São Paulo
  ev(20, 503, '2025-06-11T02:59:59.999999Z', 'tarefa.editada', u(5), { before: { frequency: 'daily' }, after: { frequency: 'weekly' } }),
  // 00:00 de 11/06 em São Paulo
  ev(50, 504, '2025-06-11T03:00:00Z', 'sessao.nota_editada', u(6), { executionId: R2, before: { noteChars: null, label: 'teste estudar' }, after: { noteChars: 812, label: 'teste estudar' } }),
  // dois pedidos no MESMO instante
  ev(60, 505, '2025-06-12T12:00:00Z', 'exercicio.criado', u(7), { after: { name: 'teste Supino' } }),
  ev(61, 506, '2025-06-12T12:00:00Z', 'medida.criada', u(8), { after: { name: 'teste Páginas', kinds: [] } }),
  ev(62, 506, '2025-06-12T12:00:00Z', 'tipo_medida.criado', u(9), { after: { name: 'teste lidas' } }),
  // o MESMO tx da cascata em outro instante (o txid recomeça num banco restaurado): outro pedido
  ev(70, 500, '2025-06-13T09:00:00Z', 'selecao.criada', u(10), { after: { name: 'teste Meio', multiple: false } }),
  // um pedido grande (7 eventos): limite 1 traz os 7
  ...[0, 1, 2, 3, 4, 5, 6].map((k) =>
    ev(80 + k, 507, '2025-06-14T10:00:00Z', 'tag.arquivada', u(20 + k), {
      before: { active: true, label: `teste T${k}` },
      after: { active: false, label: `teste T${k}`, ...(k > 0 ? { cascadeOf: u(20) } : {}) },
    })),
  // bordas do período
  ev(90, 508, '2025-06-15T00:00:00Z', 'tarefa.criada', u(11), { after: { title: 'teste A', frequency: 'none', active: true } }),
  ev(91, 509, '2025-06-16T00:00:00Z', 'tarefa.arquivada', u(11), { before: { active: true, label: 'teste A' }, after: { active: false, label: 'teste A' } }),
  // acesso (0019): senhas erradas agregadas e a entrada, no mesmo pedido, com o UUID nulo
  ev(95, 511, '2025-06-05T09:00:00Z', 'acesso.recusado', NIL, { after: { attempts: 3, firstAt: '2025-06-05T08:51:00.000Z', lastAt: '2025-06-05T08:58:00.000Z', windowMinutes: 10 } }),
  ev(96, 511, '2025-06-05T09:00:00Z', 'acesso.aberto', NIL, { after: { expiresAt: '2025-07-05T09:00:00.000Z' } }),
  // o mais antigo, com o maior id
  ev(99, 510, '2025-06-01T08:00:00Z', 'registro.criado', R2, { executionId: R2, after: { completedAt: '2025-06-01T08:00:00.000Z', label: 'teste estudar' } }),
]
const NEWER = ev(5, 600, '2025-07-01T00:00:00Z', 'tarefa.criada', u(12), { after: { title: 'teste B' } })

// microssegundos desde a época, exatos (o Date só tem milissegundos)
const micro = (iso) => {
  const [base, frac = ''] = iso.replace('Z', '').split('.')
  return BigInt(Date.parse(`${base}Z`)) * 1000n + BigInt((frac + '000000').slice(0, 6))
}
const dayIn = (iso, zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))

// O oráculo: pedidos do mais novo ao mais velho (no mesmo instante, o do maior id primeiro), eventos por id
function oracle(events, zone) {
  const groups = new Map()
  const sorted = [...events].sort((a, b) => (micro(b.iso) > micro(a.iso) ? 1 : micro(b.iso) < micro(a.iso) ? -1 : b.id - a.id))
  for (const e of sorted) {
    const key = `${e.tx}-${micro(e.iso)}`
    if (!groups.has(key)) groups.set(key, { key, day: dayIn(e.iso, zone), occurredAt: new Date(e.iso).toISOString(), events: [] })
    groups.get(key).events.push({ id: e.id, action: e.action, entity: e.entity, entityId: e.entityId, executionId: e.executionId, before: e.before, after: e.after })
  }
  for (const g of groups.values()) g.events.sort((a, b) => a.id - b.id)
  return [...groups.values()]
}
const ids = (groups) => groups.flatMap((g) => g.events.map((e) => e.id))
// Comparação pelo valor: o jsonb devolve as chaves dos objetos em outra ordem
const stable = (value) =>
  JSON.stringify(value, (key, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v))
const same = (a, b) => stable(a) === stable(b)

let BASE = ''
async function get(query, { cookie = true } = {}) {
  const headers = { 'X-StudyFlow': '1' }
  if (cookie) headers.Cookie = `sf_session=${await sessionCookie(BASE)}`
  const res = await fetch(`${BASE}/atividade?${query}`, { headers, signal: AbortSignal.timeout(8000) })
  const text = await res.text()
  let body = null
  try { body = JSON.parse(text) } catch { body = text }
  return { status: res.status, body }
}
// Todas as páginas: confere o que cada uma promete e devolve a lista juntada
async function walk(query, limit) {
  const pages = []
  let next = null
  for (let n = 0; n < 50; n++) {
    const r = await get(`${query}&limite=${limit}${next === null ? '' : `&antes=${next}`}`)
    if (r.status !== 200) return { error: `${r.status} ${JSON.stringify(r.body)}` }
    pages.push(r.body)
    next = r.body.next
    if (next === null) break
  }
  return { pages }
}

async function insertEvents(db, events) {
  await db.query('ALTER TABLE activity_events DISABLE TRIGGER activity_events_fill')
  for (const e of events) {
    await db.query(
      `INSERT INTO activity_events (id, occurred_at, tx, action, entity, entity_id, execution_id, before, after)
       OVERRIDING SYSTEM VALUE VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [e.id, e.iso, e.tx, e.action, e.entity, e.entityId, e.executionId, e.before, e.after],
    )
  }
  await db.query('ALTER TABLE activity_events ENABLE TRIGGER activity_events_fill')
}

let admin = null
let setup = null
let server = null
let appPool = null
try {
  admin = new pg.Client({ connectionString: at('postgres') })
  await admin.connect()
  await admin.query(`DROP DATABASE IF EXISTS ${TEMP} WITH (FORCE)`)
  await admin.query(`CREATE DATABASE ${TEMP}`)
  setup = new pg.Client({ connectionString: at(TEMP) })
  await setup.connect()
  const dir = join(REAL, 'migrations')
  for (const f of readdirSync(dir).filter((n) => /^\d{4}_.*\.sql$/.test(n)).sort()) {
    await setup.query('BEGIN')
    await setup.query(readFileSync(join(dir, f), 'utf8'))
    await setup.query('COMMIT')
  }
  check('banco temporário com o próprio nome', (await setup.query('SELECT current_database() AS d')).rows[0].d === TEMP)
  await insertEvents(setup, EVENTS)
  const trig = (await setup.query(`SELECT tgenabled FROM pg_trigger WHERE tgname = 'activity_events_fill'`)).rows[0].tgenabled
  check('o gatilho que força a hora voltou a valer depois da carga', trig === 'O', trig)

  // as listas fechadas do activity.js são as das CHECKs da 0018 e da 0019
  const { ACTIONS, ENTITIES, NO_ENTITY_ID } = await mod('activity.js')
  check('o id do evento sem entidade no activity.js é o UUID nulo da CHECK', NO_ENTITY_ID === NIL, String(NO_ENTITY_ID))
  const listOf = async (name) => {
    const def = (await setup.query('SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = $1', [name])).rows[0].d
    return [...def.matchAll(/'([a-z_.]+)'::text/g)].map((m) => m[1]).sort()
  }
  const dbActions = await listOf('activity_events_action_valid')
  const dbEntities = await listOf('activity_events_entity_valid')
  check('as 53 ações do activity.js são as da CHECK do banco', dbActions.length === 53 && same([...ACTIONS].sort(), dbActions), `${ACTIONS.length} × ${dbActions.length}`)
  check('as 11 entidades do activity.js são as da CHECK do banco', dbEntities.length === 11 && same([...ENTITIES].sort(), dbEntities), `${ENTITIES.length} × ${dbEntities.length}`)

  // o backend real, conectado com o papel da API
  process.env.DATABASE_URL = at(TEMP, { options: '-c role=studyflow_api' })
  const auth = await mod('auth.js')
  const { createApp } = await mod('app.js')
  appPool = (await mod('db.js')).pool
  check('a rota lê com o papel da API', (await appPool.query('SELECT current_user AS u')).rows[0].u === 'studyflow_api')
  server = createApp(auth.loadConfig(process.env)).listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done))
  BASE = `http://127.0.0.1:${server.address().port}`
  const count = async () => Number((await setup.query('SELECT count(*) AS n FROM activity_events')).rows[0].n)
  const before = await count()

  // ---- formato e ordem
  const SP = 'America/Sao_Paulo'
  const all = await get(`fuso=${SP}&limite=200`)
  check('200 com tudo numa página', all.status === 200 && all.body?.next === null, `${all.status} ${JSON.stringify(all.body).slice(0, 200)}`)
  const expected = oracle(EVENTS, SP)
  check('pedidos e eventos exatos (ordem, chave, dia, hora, campos) contra o oráculo', same(all.body?.groups, expected),
    `veio ${JSON.stringify(all.body?.groups?.map((g) => [g.key, ids([g])]))}; esperado ${JSON.stringify(expected.map((g) => [g.key, ids([g])]))}`)
  check('formato: só as chaves do contrato', same(Object.keys(all.body ?? {}).sort(), ['groups', 'next'])
    && all.body.groups.every((g) => same(Object.keys(g).sort(), ['day', 'events', 'key', 'occurredAt'])
      && g.events.every((e) => same(Object.keys(e).sort(), ['action', 'after', 'before', 'entity', 'entityId', 'executionId', 'id']))))
  const groupOf = (id) => all.body?.groups?.find((g) => g.events.some((e) => e.id === id))
  check('cascata num pedido só, a de cima primeiro', same(ids([groupOf(40) ?? { events: [] }]), [40, 41, 42]))
  check('o Finalizar e a sessão que ele fechou no mesmo pedido', same(ids([groupOf(10) ?? { events: [] }]), [10, 11]))
  check('dois pedidos no mesmo instante: dois grupos', groupOf(60) && groupOf(61) && groupOf(60).key !== groupOf(61).key
    && same(ids([groupOf(61)]), [61, 62]))
  check('senhas erradas e a entrada no mesmo pedido, com o UUID nulo', same(ids([groupOf(95) ?? { events: [] }]), [95, 96])
    && groupOf(95).events.every((e) => e.entity === 'acesso' && e.entityId === NIL && e.executionId === null))
  check('o mesmo tx em outro instante: outro grupo', groupOf(70) && groupOf(70).key !== groupOf(40)?.key)
  const orphan = groupOf(20)?.events[0]
  check('evento órfão e sem nome volta como foi gravado', orphan && same(orphan.before, { frequency: 'daily' })
    && same(orphan.after, { frequency: 'weekly' }) && orphan.entityId === u(5), JSON.stringify(orphan))

  // ---- dia local e o dia virando
  for (const zone of [SP, 'Asia/Tokyo', 'UTC']) {
    const r = await get(`fuso=${encodeURIComponent(zone)}&limite=200`)
    check(`dia de cada pedido no fuso ${zone}`, r.status === 200 && same(r.body.groups.map((g) => g.day), oracle(EVENTS, zone).map((g) => g.day)),
      JSON.stringify(r.body?.groups?.map((g) => g.day)))
  }
  const sp = await get(`fuso=${SP}&limite=200`)
  const dayOf = (body, id) => body.groups.find((g) => g.events.some((e) => e.id === id))?.day
  check('São Paulo: 23:59:59,999999 ainda é 10/06 e 00:00 já é 11/06', dayOf(sp.body, 20) === '2025-06-10' && dayOf(sp.body, 50) === '2025-06-11')
  const tk = await get('fuso=Asia/Tokyo&limite=200')
  check('Tóquio: 23:59:30 é 10/06 e 00:00:30 é 11/06', dayOf(tk.body, 10) === '2025-06-10' && dayOf(tk.body, 30) === '2025-06-11')

  // ---- cursor
  const instant = (body) => new Set(body.groups.map((g) => g.occurredAt))
  for (let limit = 1; limit <= 12; limit++) {
    const w = await walk(`fuso=${SP}`, limit)
    if (w.error) { check(`limite ${limit}: as páginas respondem`, false, w.error); continue }
    const joined = w.pages.flatMap((p) => p.groups)
    const seen = ids(joined)
    const shared = w.pages.some((p, k) => w.pages.slice(k + 1).some((q) => [...instant(p)].some((t) => instant(q).has(t))))
    const short = w.pages.slice(0, -1).some((p) => ids(p.groups).length < limit)
    check(`limite ${limit}: as ${w.pages.length} páginas juntas = a lista inteira, sem repetir nem pular`, same(joined, expected) && new Set(seen).size === seen.length,
      JSON.stringify(seen))
    check(`limite ${limit}: nenhum instante em duas páginas, nenhuma página curta antes da última`, !shared && !short, `shared ${shared} short ${short}`)
  }
  const one = await get(`fuso=${SP}&limite=1&antes=90`)
  check('limite 1 num pedido de 7 eventos traz os 7', one.status === 200 && same(ids(one.body.groups), [80, 81, 82, 83, 84, 85, 86]), JSON.stringify(one.body).slice(0, 200))

  // ---- filtros e período
  const pick = (fn) => oracle(EVENTS.filter(fn), SP)
  const cases = [
    ['entidade=tag', (e) => e.entity === 'tag'],
    ['entidade=sessao', (e) => e.entity === 'sessao'],
    ['entidade=tipo_medida', (e) => e.entity === 'tipo_medida'],
    ['acao=tag.arquivada', (e) => e.action === 'tag.arquivada'],
    ['acao=registro.criado', (e) => e.action === 'registro.criado'],
    ['entidade=tarefa&acao=tarefa.arquivada', (e) => e.action === 'tarefa.arquivada'],
    ['entidade=obra&acao=tag.arquivada', () => false],
    ['acao=opcao.apagada', () => false],
    ['entidade=acesso', (e) => e.entity === 'acesso'],
    ['acao=acesso.recusado', (e) => e.action === 'acesso.recusado'],
    [`de=${encodeURIComponent('2025-06-15T00:00:00Z')}&ate=${encodeURIComponent('2025-06-16T00:00:00Z')}`, (e) => e.id === 90],
    [`de=${encodeURIComponent('2025-06-10T23:59:59-03:00')}&ate=${encodeURIComponent('2025-06-11T00:00:01-03:00')}`, (e) => [20, 50].includes(e.id)],
    [`de=${encodeURIComponent('2025-06-10T00:00:00Z')}&ate=${encodeURIComponent('2025-06-15T00:00:00Z')}&entidade=tag`, (e) => e.entity === 'tag'],
  ]
  for (const [query, fn] of cases) {
    const r = await get(`fuso=${SP}&${query}&limite=200`)
    check(`filtro ${decodeURIComponent(query)}`, r.status === 200 && same(r.body.groups, pick(fn)) && r.body.next === null,
      `${r.status} ${JSON.stringify(r.body?.groups?.map((g) => ids([g])))}`)
    const w = await walk(`fuso=${SP}&${query}`, 2)
    check(`filtro ${decodeURIComponent(query)}, de 2 em 2: as páginas juntas = o filtrado`, !w.error && same(w.pages.flatMap((p) => p.groups), pick(fn)), w.error)
  }

  // ---- validação e a trava
  const bad = [
    ['', 'fuso é obrigatório'],
    ['fuso=Mars/Base', 'Fuso desconhecido'],
    [`fuso=${SP}&de=2025-06-01T00:00:00Z`, 'os dois ou nenhum'],
    [`fuso=${SP}&ate=2025-06-01T00:00:00Z`, 'os dois ou nenhum'],
    [`fuso=${SP}&de=2025-06-02T00:00:00Z&ate=2025-06-01T00:00:00Z`, 'antes de ate'],
    [`fuso=${SP}&de=2024-01-01T00:00:00Z&ate=2025-06-01T00:00:00Z`, 'no máximo 1 ano'],
    [`fuso=${SP}&de=ontem&ate=hoje`, 'data ISO'],
    [`fuso=${SP}&entidade=usuario`, 'entidade precisa ser'],
    [`fuso=${SP}&acao=tag.sumiu`, 'acao desconhecida'],
    [`fuso=${SP}&limite=0`, 'limite precisa ser'],
    [`fuso=${SP}&limite=201`, 'limite precisa ser'],
    [`fuso=${SP}&limite=abc`, 'limite precisa ser'],
    [`fuso=${SP}&antes=abc`, 'antes precisa ser'],
    [`fuso=${SP}&antes=-1`, 'antes precisa ser'],
    [`fuso=${SP}&antes=999999`, 'antes não é um evento conhecido'],
  ]
  for (const [query, message] of bad) {
    const r = await get(query)
    check(`400 em "${query || '(sem nada)'}"`, r.status === 400 && String(r.body?.error).includes(message), `${r.status} ${JSON.stringify(r.body)}`)
  }
  const max = await get(`fuso=${SP}&limite=200`)
  check('limite 200 aceito', max.status === 200)
  const closed = await get(`fuso=${SP}`, { cookie: false })
  check('sem sessão: 401 pela trava', closed.status === 401, `${closed.status}`)

  check('a leitura não gravou nada', (await count()) === before, `${before} → ${await count()}`)

  // ---- evento novo entre as páginas: sem repetir nem pular o que já existia
  const first = await get(`fuso=${SP}&limite=4`)
  await insertEvents(setup, [NEWER])
  let rest = []
  let next = first.body?.next ?? null
  while (next !== null) {
    const r = await get(`fuso=${SP}&limite=4&antes=${next}`)
    if (r.status !== 200) break
    rest = rest.concat(r.body.groups)
    next = r.body.next
  }
  check('evento novo entre as páginas: o resto continua de onde parou', same([...(first.body?.groups ?? []), ...rest], expected),
    JSON.stringify(ids([...(first.body?.groups ?? []), ...rest])))
  const top = await get(`fuso=${SP}&limite=1`)
  check('o evento novo aparece no topo de uma leitura nova', ids(top.body?.groups ?? [])[0] === NEWER.id)
} catch (err) {
  check(`bateria sem erro inesperado: ${err.message}`, false)
} finally {
  server?.close()
  await appPool?.end().catch(() => {})
  await setup?.end().catch(() => {})
  if (admin) {
    await admin.query(`DROP DATABASE IF EXISTS ${TEMP} WITH (FORCE)`).catch((err) => check(`apagar o banco temporário: ${err.message}`, false))
    const left = await admin.query('SELECT count(*) AS n FROM pg_database WHERE datname = $1', [TEMP])
    check('banco temporário apagado', Number(left.rows[0].n) === 0)
    await admin.end()
  }
}
const passed = results.filter(Boolean).length
console.log(`\n${passed} de ${results.length}`)
process.exit(passed === results.length && results.length > 0 ? 0 : 1)
