// GET /dashboard/dias-por-tag: em quantos dias locais (no fuso pedido) cada tag teve tempo, o primeiro e o último no
// período e o tempo total. A sessão se divide entre os dias que cruza (como as barras por dia do Painel); duração zero
// não conta; a pai inclui as filhas, e cada (tag, dia) conta UMA vez; arquivada entra; ordem: dias, tempo, nome.
//  (a) oráculo em JS no banco inteiro (dias locais por Intl, sem reusar o SQL da rota), em vários períodos e em três
//      fusos, numa transação desfeita (o now() da sessão rodando fica igual nas duas contas);
//  (b) caso misto com a conta à mão (dados inventados, prefixo "teste-dias"), numa transação desfeita: duas sessões no
//      mesmo dia, sessão que atravessa a meia-noite, 02h30 UTC (outro dia em São Paulo), estimada, duas filhas no mesmo
//      dia, arquivada, rodando cortada no "até", cortada no "de", duração zero, empates, período vazio;
//  (c) contrato, pela rota (app em processo): formato, o mesmo que a tagDays, 400 do período, nada gravado.
// Uso (raiz do repo): node --env-file=backend/.env tests/api/dias-tag-test.mjs  (BACKEND_DIR: cópia, nas mutações)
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
const P = 'teste-dias'
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const q = async (db, sql, args = []) => (await db.query(sql, args)).rows

// ---------- o oráculo, sem o SQL da rota: sessões recortadas em microssegundos, dias locais por Intl
const dayOf = (micros, zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date(Number(micros / 1000n)))
const nextDay = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10) }
async function oracle(db, de, ate, zone) {
  const sessions = await q(db, `SELECT t.id, t.task_execution_id AS ex, e.root_tag_id AS root,
      (extract(epoch FROM GREATEST(t.started_at, $1::timestamptz)) * 1000000)::bigint::text AS ini,
      (extract(epoch FROM LEAST(COALESCE(t.ended_at, now()), $2::timestamptz)) * 1000000)::bigint::text AS fim
    FROM time_entries t JOIN task_executions e ON e.id = t.task_execution_id
    WHERE t.started_at < $2::timestamptz AND COALESCE(t.ended_at, now()) > $1::timestamptz`, [de, ate])
  const parent = new Map((await q(db, 'SELECT id, parent_id FROM tags')).map((t) => [t.id, t.parent_id]))
  // A ordem dos nomes vem do próprio Postgres (a mesma collation da rota), só para o desempate
  const rank = new Map((await q(db, 'SELECT id FROM tags ORDER BY lower(name), id')).map((t, i) => [t.id, i]))
  const closure = new Map()
  for (const row of await q(db, 'SELECT task_execution_id AS ex, tag_id FROM task_execution_tags')) closure.set(row.ex, [...(closure.get(row.ex) ?? []), row.tag_id])
  const perTag = new Map()
  for (const s of sessions) {
    const ini = BigInt(s.ini)
    const fim = BigInt(s.fim)
    if (fim <= ini) continue
    const tags = new Set()
    if (s.root) tags.add(s.root)
    for (const t of closure.get(s.ex) ?? []) for (const x of [t, parent.get(t), parent.get(parent.get(t))]) if (x) tags.add(x)
    const days = []
    for (let d = dayOf(ini, zone), last = dayOf(fim - 1n, zone); ; d = nextDay(d)) { days.push(d); if (d >= last) break }
    for (const tag of tags) {
      const acc = perTag.get(tag) ?? { days: new Set(), micros: 0n }
      for (const d of days) acc.days.add(d)
      acc.micros += fim - ini
      perTag.set(tag, acc)
    }
  }
  return [...perTag].map(([tagId, acc]) => {
    const sorted = [...acc.days].sort()
    return { tagId, days: sorted.length, firstDay: sorted[0], lastDay: sorted.at(-1), seconds: Number((acc.micros + 500000n) / 1000000n) }
  }).sort((a, b) => b.days - a.days || b.seconds - a.seconds || rank.get(a.tagId) - rank.get(b.tagId))
}

// Períodos já passados, em meia-noite de São Paulo (-03:00 fixo desde 2019)
function periods() {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()).split('-').map(Number)
  const at = (yy, mm, dd) => `${new Date(Date.UTC(yy, mm - 1, dd)).toISOString().slice(0, 10)}T00:00:00-03:00`
  const monday = d - ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7)
  return [[at(y, m, d - 1), at(y, m, d)], [at(y, m, monday - 7), at(y, m, monday)], [at(y, m - 1, 1), at(y, m, 1)],
    [at(y, m, d - 14), at(y, m, d)], [at(y - 1, m, d + 1), at(y, m, d)]]
}

let server
const leftovers = async () => (await q(pool, `SELECT (SELECT count(*) FROM tags WHERE name LIKE $1)::int + (SELECT count(*) FROM tasks WHERE title LIKE $1)::int AS n`, [`${P}%`]))[0].n
try {
  const { DAYS_BY_TAG, tagDays } = await mod('routes/dashboard.js')
  check('o SQL é exportado (DAYS_BY_TAG) e a tagDays também', typeof DAYS_BY_TAG === 'string' && typeof tagDays === 'function')

  // ---------- (a) oráculo no banco inteiro
  let client = await pool.connect()
  try {
    await client.query('BEGIN')
    const zones = ['America/Sao_Paulo', 'UTC', 'Asia/Tokyo']
    let same = 0
    let total = 0
    let withItems = 0
    const differ = []
    const byZone = new Map()
    for (const [de, ate] of periods()) {
      for (const zone of zones) {
        total++
        const got = await tagDays(client, de, ate, zone)
        const want = await oracle(client, de, ate, zone)
        if (got.length) withItems++
        if (JSON.stringify(got) === JSON.stringify(want)) same++
        else differ.push(`${de.slice(0, 10)}..${ate.slice(0, 10)} ${zone}: ${JSON.stringify(got[0])} × ${JSON.stringify(want[0])}`)
        byZone.set(`${de}|${zone}`, JSON.stringify(got))
      }
    }
    check(`(a) a rota bate com o oráculo em JS em todas as ${total} combinações de período e fuso`, same === total, `${differ.length} diferentes: ${differ.slice(0, 2).join(' | ')}`)
    const zoneMatters = periods().some(([de]) => byZone.get(`${de}|America/Sao_Paulo`) !== byZone.get(`${de}|Asia/Tokyo`))
    check(`(a) não é trivial: ${withItems} combinações com itens, e o fuso muda o resultado em algum período`, withItems >= 10 && zoneMatters, `${withItems} / ${zoneMatters}`)
  } finally {
    await client.query('ROLLBACK')
    client.release()
  }

  // ---------- (b) caso misto à mão (dia D = 10/03/2025, São Paulo)
  client = await pool.connect()
  try {
    await client.query('BEGIN')
    const one = async (sql, args) => (await client.query(sql, args)).rows[0]
    // O índice "uma sessão rodando no app": a do seed fecha, só aqui dentro
    await client.query('UPDATE time_entries SET ended_at = now() WHERE ended_at IS NULL')
    const tag = async (name, level, parent = null, root = null) =>
      (await one('INSERT INTO tags (name, level, parent_id, root_id) VALUES ($1, $2, $3, $4) RETURNING id', [`${P} ${name}`, level, parent, root])).id
    const T = await tag('T', 1)
    const A = await tag('A', 2, T, T)
    const A1 = await tag('A1', 3, A, T)
    const B = await tag('B', 2, T, T)
    const U = await tag('U', 1)
    const C = await tag('C', 1)
    const V = await tag('V', 1)
    const task = (await one(`INSERT INTO tasks (title) VALUES ($1) RETURNING id`, [`${P} tarefa`])).id
    const local = (day, time) => `2025-03-${String(10 + day).padStart(2, '0')}T${time}:00-03:00`
    // closure: [[tag, pai]] além da raiz
    const record = async (root, closure, done = true) => {
      const ex = (await one(`INSERT INTO task_executions (task_id, task_title_at_time, task_frequency_at_time, completed_at, root_tag_id)
        VALUES ($1, $2, 'none', $3, $4) RETURNING id`, [task, `${P} tarefa`, done ? local(9, '12:00') : null, root])).id
      for (const [t, parentId] of closure) {
        await client.query('INSERT INTO task_execution_tags (task_execution_id, tag_id, tag_parent_id, root_tag_id) VALUES ($1, $2, $3, $4)', [ex, t, parentId, root])
      }
      return ex
    }
    const session = (ex, from, to, estimated = false) =>
      client.query('INSERT INTO time_entries (task_execution_id, started_at, ended_at, estimated) VALUES ($1, $2, $3, $4)', [ex, from, to, estimated])
    const R1 = await record(T, [[A, T], [A1, A]])
    await session(R1, local(0, '10:00'), local(0, '11:00')) // duas sessões no mesmo dia
    await session(R1, local(0, '15:00'), local(0, '15:30'))
    const R2 = await record(T, [[B, T]])
    await session(R2, local(-1, '23:00'), local(0, '00:20')) // cortada no "de" (só D)
    await session(R2, local(0, '23:30'), local(1, '00:30')) // atravessa a meia-noite (D e D+1)
    const R3 = await record(T, [[A, T]])
    await session(R3, local(2, '20:00'), local(2, '21:00'), true) // estimada
    const R4 = await record(T, [[A, T], [A1, A]])
    await session(R4, local(4, '09:00'), local(4, '10:00')) // D+4 por A1...
    const R5 = await record(T, [[B, T]])
    await session(R5, local(4, '14:00'), local(4, '14:20')) // ...e por B: em T, D+4 uma vez só
    await session(R5, local(5, '23:30'), local(5, '23:45')) // 02h30 UTC de D+6: em São Paulo, D+5
    const R6 = await record(U, [])
    await session(R6, local(5, '10:00'), local(5, '10:10')) // arquivada depois
    const R7 = await record(C, [])
    await session(R7, local(6, '10:00'), local(6, '10:10')) // empate com U: 1 dia, 600 s (vence o nome)
    const R8 = await record(T, [])
    await session(R8, local(3, '12:00'), local(3, '12:00')) // duração zero: não conta
    const R9 = await record(V, [])
    await session(R9, local(1, '10:00'), local(1, '12:00')) // V: 2 dias e mais tempo que A1 (2 dias)
    await session(R9, local(3, '10:00'), local(3, '10:46'))
    const R10 = await record(T, [[A, T]], false)
    await session(R10, local(7, '23:50'), null) // rodando: cortada no "até" (D+7 e D+8)
    await client.query('UPDATE tags SET active = false WHERE id = $1', [U])

    const de = local(0, '00:00')
    const ate = local(8, '00:10')
    const got = await tagDays(client, de, ate, 'America/Sao_Paulo')
    const D = (n) => `2025-03-${String(10 + n).padStart(2, '0')}`
    const want = [
      { tagId: T, days: 7, firstDay: D(0), lastDay: D(8), seconds: 3600 + 1800 + 1200 + 3600 + 3600 + 3600 + 1200 + 900 + 1200 },
      { tagId: A, days: 5, firstDay: D(0), lastDay: D(8), seconds: 3600 + 1800 + 3600 + 3600 + 1200 },
      { tagId: B, days: 4, firstDay: D(0), lastDay: D(5), seconds: 1200 + 3600 + 1200 + 900 },
      { tagId: V, days: 2, firstDay: D(1), lastDay: D(3), seconds: 7200 + 2760 },
      { tagId: A1, days: 2, firstDay: D(0), lastDay: D(4), seconds: 3600 + 1800 + 3600 },
      { tagId: C, days: 1, firstDay: D(6), lastDay: D(6), seconds: 600 },
      { tagId: U, days: 1, firstDay: D(5), lastDay: D(5), seconds: 600 },
    ]
    const name = new Map([[T, 'T'], [A, 'A'], [A1, 'A1'], [B, 'B'], [U, 'U'], [C, 'C'], [V, 'V']])
    const show = (items) => items.map((i) => `${name.get(i.tagId) ?? '?'}:${i.days}d ${i.firstDay?.slice(8)}-${i.lastDay?.slice(8)} ${i.seconds}s`).join(' | ')
    const mine = got.filter((i) => name.has(i.tagId))
    check('misto: as 7 tags na conta à mão, na ordem (dias, tempo, nome)', JSON.stringify(mine) === JSON.stringify(want), `${show(mine)} ≠ ${show(want)}`)
    check('misto: só as tags do caso (o seed não cai em março de 2025)', got.length === mine.length, `${got.length} itens`)
    const get = (id, items = got) => items.find((i) => i.tagId === id)
    check('duas sessões no mesmo dia contam UM dia (A1: 2 dias com 3 sessões)', get(A1)?.days === 2)
    check('a sessão das 23h30 às 00h30 conta nos dois dias (B tem D e D+1)', get(B)?.days === 4)
    check('duas filhas no mesmo dia: a pai conta o dia uma vez (T: 7, não 8)', get(T)?.days === 7)
    check('a estimada conta (A tem D+2)', get(A)?.days === 5)
    check('a rodando entra cortada no "até" (A vai até D+8; 20 min)', get(A)?.lastDay === D(8))
    check('a cortada no "de" não leva o dia anterior (B começa em D)', get(B)?.firstDay === D(0))
    check('a arquivada entra (U)', !!get(U))
    check('duração zero não conta (T não tem D+3 pela sessão vazia; V tem)', get(T)?.days === 7)
    check('empate de dias: mais tempo primeiro (V antes de A1)', mine.findIndex((i) => i.tagId === V) < mine.findIndex((i) => i.tagId === A1))
    check('empate de dias e tempo: o nome desempata (C antes de U)', mine.findIndex((i) => i.tagId === C) < mine.findIndex((i) => i.tagId === U))
    // O fuso: em UTC, a das 23h30 de D+5 é D+6, e a das 23h30 de D já é D+1
    const utc = await tagDays(client, de, ate, 'UTC')
    check('fuso UTC: B termina em D+6 e conta D, D+1, D+4, D+6', get(B, utc)?.lastDay === D(6) && get(B, utc)?.days === 4, JSON.stringify(get(B, utc)))
    check('o oráculo em JS bate com o misto nos três fusos', JSON.stringify(got) === JSON.stringify(await oracle(client, de, ate, 'America/Sao_Paulo')) &&
      JSON.stringify(utc) === JSON.stringify(await oracle(client, de, ate, 'UTC')) &&
      JSON.stringify(await tagDays(client, de, ate, 'Asia/Tokyo')) === JSON.stringify(await oracle(client, de, ate, 'Asia/Tokyo')))
    const empty = await tagDays(client, '2025-02-01T00:00:00-03:00', '2025-02-02T00:00:00-03:00', 'America/Sao_Paulo')
    check('período vazio: lista vazia', Array.isArray(empty) && empty.length === 0, JSON.stringify(empty).slice(0, 120))
  } finally {
    await client.query('ROLLBACK')
    client.release()
  }

  // ---------- (c) contrato, pela rota
  const auth = await mod('auth.js')
  const { createApp } = await mod('app.js')
  server = createApp(auth.loadConfig(process.env)).listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done))
  const base = `http://127.0.0.1:${server.address().port}`
  const cookie = await sessionCookie(base)
  const call = async (query) => {
    const res = await fetch(`${base}/dashboard/dias-por-tag?${query}`, { headers: { Cookie: `sf_session=${cookie}`, 'X-StudyFlow': '1' } })
    return { status: res.status, body: await res.json() }
  }
  const [de, ate] = periods()[3]
  const fuso = 'America/Sao_Paulo'
  let r = await call(new URLSearchParams({ de, ate, fuso }).toString())
  check('200 com items, cada um só com tagId, days, firstDay, lastDay e seconds',
    r.status === 200 && JSON.stringify(Object.keys(r.body)) === '["items"]' && r.body.items.length > 0 &&
    r.body.items.every((i) => JSON.stringify(Object.keys(i)) === '["tagId","days","firstDay","lastDay","seconds"]' && /^\d{4}-\d\d-\d\d$/.test(i.firstDay) && i.firstDay <= i.lastDay),
    JSON.stringify(r.body).slice(0, 200))
  check('a rota devolve o mesmo que a tagDays', JSON.stringify(r.body.items) === JSON.stringify(await tagDays(pool, de, ate, fuso)))
  r = await call(new URLSearchParams({ ate, fuso }).toString())
  check('sem "de": 400 do período (o mesmo das outras rotas)', r.status === 400 && /^de precisa ser/.test(r.body.error), JSON.stringify(r))
  r = await call(new URLSearchParams({ de: '2024-01-01T00:00:00-03:00', ate, fuso }).toString())
  check('mais de 1 ano: 400', r.status === 400 && r.body.error === 'O intervalo pode ter no máximo 1 ano', JSON.stringify(r))
  r = await call(new URLSearchParams({ de, ate, fuso: 'Marte/Base' }).toString())
  check('fuso desconhecido: 400', r.status === 400 && r.body.error === 'Fuso desconhecido: Marte/Base', JSON.stringify(r))
  r = await call(new URLSearchParams({ de: ate, ate: de, fuso }).toString())
  check('"até" antes do "de": 400', r.status === 400, JSON.stringify(r))
} catch (err) {
  check('a bateria rodou até o fim sem exceção', false, err.stack?.split('\n').slice(0, 2).join(' '))
} finally {
  await new Promise((done) => (server ? server.close(done) : done()))
  const left = await leftovers()
  const running = (await q(pool, 'SELECT count(*)::int AS n FROM time_entries WHERE ended_at IS NULL'))[0].n
  check(`nada ficou gravado (transações desfeitas; a sessão rodando do seed segue rodando: ${running})`, left === 0 && running === 1, `${left} sobrando`)
  const ok = results.filter(Boolean).length
  console.log(`\n${ok} de ${results.length}`)
  process.exitCode = ok === results.length && ok > 0 ? 0 : 1
  await pool.end()
  process.exit()
}
