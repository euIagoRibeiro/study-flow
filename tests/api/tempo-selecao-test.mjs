// Painel, tempo por seleção contado POR SESSÃO (passo 6): GET /dashboard/tempo-por-selecao e o SQL exportado
// (TIME_BY_SELECTION, rodado pela selectionTimes, a mesma função da rota).
//   (a) Oráculo da conta direta: numa transação DESFEITA, sem escolhas de sessão (DELETE), a rota dá o mesmo que
//       "tempo da sessão × escolhas do registro", escrito à parte sem citar time_entry_selections.
//   (b) Oráculo em JS: com as escolhas de sessão, o valor efetivo por seleção (a da sessão, senão a do registro)
//       calculado em JS a partir das linhas cruas, com a duração em microssegundos (BigInt).
//   Os dois em todos os períodos × (sem filtro e cada tag do banco), e de novo no caso misto.
//   (c) Caso misto com a conta à mão, numa transação desfeita (a sessão rodando do seed é fechada só nela).
//   Contrato pela rota, com o app em processo (BACKEND_DIR ou o backend real: as mutações rodam numa cópia).
// Nada fica gravado. Uso (raiz do repo): node --env-file=backend/.env tests/api/tempo-selecao-test.mjs
import { randomUUID } from 'node:crypto'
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
const P = 'teste-tsel'
const NOWHERE = '00000000-0000-4000-8000-000000000000'
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const q = async (db, sql, args = []) => (await db.query(sql, args)).rows

// ---------- o que os dois oráculos têm em comum
// Sessões do período, recortadas, com início e fim em microssegundos
async function sessionsOf(db, de, ate) {
  return q(db, `SELECT t.id, t.task_execution_id AS ex, e.root_tag_id AS root,
      (extract(epoch FROM GREATEST(t.started_at, $1::timestamptz)) * 1000000)::bigint::text AS ini,
      (extract(epoch FROM LEAST(COALESCE(t.ended_at, now()), $2::timestamptz)) * 1000000)::bigint::text AS fim
    FROM time_entries t JOIN task_executions e ON e.id = t.task_execution_id
    WHERE t.started_at < $2::timestamptz AND COALESCE(t.ended_at, now()) > $1::timestamptz`, [de, ate])
}
async function catalogOf(db) {
  // Uma consulta por vez: db pode ser o cliente de uma transação
  const tags = await q(db, 'SELECT id, level, parent_id FROM tags')
  const closure = await q(db, 'SELECT task_execution_id AS ex, tag_id FROM task_execution_tags')
  const selections = await q(db, 'SELECT id, tag_id, multiple FROM selections')
  const options = await q(db, 'SELECT id, position FROM selection_options')
  const parent = new Map(tags.map((t) => [t.id, t.parent_id]))
  const closureOf = new Map()
  for (const row of closure) closureOf.set(row.ex, [...(closureOf.get(row.ex) ?? []), row.tag_id])
  return { tags, parent, closureOf, selections, position: new Map(options.map((o) => [o.id, o.position])) }
}
// O filtro de tag, reescrito: nível 1 pela raiz do registro; 2/3 se alguma tag do fechamento é ela, filha ou neta dela
function inScope(session, tag, cat) {
  if (!tag) return true
  if (tag.level === 1) return session.root === tag.id
  return (cat.closureOf.get(session.ex) ?? []).some((t) => t === tag.id || cat.parent.get(t) === tag.id || cat.parent.get(cat.parent.get(t)) === tag.id)
}
// A selecão vale na sessão: global, ou a tag dela é a raiz ou está no fechamento do registro
const applies = (sel, session, cat) => sel.tag_id === null || sel.tag_id === session.root || (cat.closureOf.get(session.ex) ?? []).includes(sel.tag_id)
// A resposta esperada, a partir dos segundos por opção, do escolhido (cada sessão uma vez) e da "(nenhuma)"
function shape(raw, cat) {
  const multiple = new Map(cat.selections.map((s) => [s.id, s.multiple]))
  return [...raw]
    .filter(([, r]) => r.chosen > 0)
    .map(([selectionId, r]) => {
      const opts = [...r.options].map(([optionId, seconds]) => ({ optionId, seconds }))
      const chosen = multiple.get(selectionId) ? r.chosen : opts.reduce((sum, o) => sum + o.seconds, 0)
      if (r.none > 0) opts.push({ optionId: null, seconds: r.none })
      opts.sort((a, b) => b.seconds - a.seconds || (a.optionId === null) - (b.optionId === null) ||
        (cat.position.get(a.optionId) ?? 0) - (cat.position.get(b.optionId) ?? 0) || (a.optionId < b.optionId ? -1 : 1))
      return { selectionId, multiple: multiple.get(selectionId), baseSeconds: chosen + r.none, chosenSeconds: chosen, options: opts }
    })
}
const bySelection = (items) => JSON.stringify([...items].sort((a, b) => (a.selectionId < b.selectionId ? -1 : 1)))
const toSeconds = (us) => Number((us + 500000n) / 1000000n)

// (b) Em JS: por sessão e seleção, as opções da sessão se ela tem alguma pra seleção, senão as do registro
async function jsOracle(db, de, ate) {
  const sessions = await sessionsOf(db, de, ate)
  const cat = await catalogOf(db)
  const record = await q(db, 'SELECT task_execution_id AS ex, selection_id AS sel, option_id AS opt FROM execution_selections')
  const own = await q(db, 'SELECT time_entry_id AS te, selection_id AS sel, option_id AS opt FROM time_entry_selections')
  const group = (rows, key) => {
    const map = new Map()
    for (const row of rows) map.set(`${row[key]}|${row.sel}`, [...(map.get(`${row[key]}|${row.sel}`) ?? []), row.opt])
    return map
  }
  const recordOpts = group(record, 'ex')
  const ownOpts = group(own, 'te')
  return (tag, ignoreOwn = false) => {
    const acc = new Map()
    for (const s of sessions.filter((x) => inScope(x, tag, cat))) {
      const us = BigInt(s.fim) - BigInt(s.ini)
      for (const sel of cat.selections) {
        const mine = ignoreOwn ? undefined : ownOpts.get(`${s.id}|${sel.id}`)
        const opts = mine ?? recordOpts.get(`${s.ex}|${sel.id}`) ?? []
        if (!opts.length && !applies(sel, s, cat)) continue
        const a = acc.get(sel.id) ?? { options: new Map(), chosen: 0n, none: 0n }
        acc.set(sel.id, a)
        for (const opt of opts) a.options.set(opt, (a.options.get(opt) ?? 0n) + us)
        if (opts.length) a.chosen += us
        else a.none += us
      }
    }
    const raw = new Map([...acc].map(([id, a]) => [id, { options: new Map([...a.options].map(([o, us]) => [o, toSeconds(us)])), chosen: toSeconds(a.chosen), none: toSeconds(a.none) }]))
    return shape(raw, cat)
  }
}

// (a) A conta direta, só com as escolhas do REGISTRO: as sessões do escopo (ids) × execution_selections
const DIRECT = `WITH s AS (
    SELECT t.id, t.task_execution_id AS ex, e.root_tag_id AS root,
           GREATEST(t.started_at, $1::timestamptz) AS ini,
           LEAST(COALESCE(t.ended_at, now()), $2::timestamptz) AS fim
    FROM time_entries t JOIN task_executions e ON e.id = t.task_execution_id
    WHERE t.id = ANY ($3::uuid[])),
  escolha AS (
    SELECT DISTINCT s.id, s.ini, s.fim, es.selection_id, es.option_id
    FROM s JOIN execution_selections es ON es.task_execution_id = s.ex),
  vale AS (
    SELECT DISTINCT s.id, s.ini, s.fim, sel.id AS selection_id
    FROM s JOIN selections sel ON sel.tag_id IS NULL OR sel.tag_id = s.root
      OR sel.tag_id IN (SELECT tag_id FROM task_execution_tags WHERE task_execution_id = s.ex))
  SELECT 'opcao' AS k, selection_id, option_id, round(extract(epoch FROM sum(fim - ini)))::int AS seconds
  FROM escolha GROUP BY selection_id, option_id
  UNION ALL
  SELECT 'alguma', selection_id, NULL, round(extract(epoch FROM sum(fim - ini)))::int
  FROM (SELECT DISTINCT id, ini, fim, selection_id FROM escolha) u GROUP BY selection_id
  UNION ALL
  SELECT 'nenhuma', v.selection_id, NULL, round(extract(epoch FROM sum(v.fim - v.ini)))::int
  FROM vale v WHERE NOT EXISTS (SELECT 1 FROM escolha c WHERE c.id = v.id AND c.selection_id = v.selection_id)
  GROUP BY v.selection_id`
async function directOracle(db, de, ate) {
  const sessions = await sessionsOf(db, de, ate)
  const cat = await catalogOf(db)
  return async (tag) => {
    const ids = sessions.filter((s) => inScope(s, tag, cat)).map((s) => s.id)
    const raw = new Map()
    const of = (id) => raw.get(id) ?? raw.set(id, { options: new Map(), chosen: 0, none: 0 }).get(id)
    for (const row of await q(db, DIRECT, [de, ate, ids])) {
      if (row.k === 'opcao') of(row.selection_id).options.set(row.option_id, row.seconds)
      else if (row.k === 'alguma') of(row.selection_id).chosen = row.seconds
      else of(row.selection_id).none = row.seconds
    }
    return shape(raw, cat)
  }
}

// Os dois oráculos contra a selectionTimes, em cada período × escopo. Devolve [iguais, total, diferentes, com itens]
async function compareAll(db, selectionTimes, periods, scopes, oracleOf) {
  let same = 0
  let total = 0
  let withItems = 0
  const differ = []
  for (const [de, ate] of periods) {
    const oracle = await oracleOf(db, de, ate)
    for (const tag of scopes) {
      const got = await selectionTimes(db, de, ate, tag)
      const want = await oracle(tag)
      total++
      if (got.length) withItems++
      if (bySelection(got) === bySelection(want)) same++
      else differ.push(`${de.slice(0, 10)}/${tag?.id.slice(-4) ?? 'tudo'}: ${bySelection(got).slice(0, 120)} ≠ ${bySelection(want).slice(0, 120)}`)
    }
  }
  return { same, total, withItems, differ }
}

// Períodos no fuso de São Paulo (-03:00 fixo): semana atual e passada, mês, ano, um que começa no meio de um dia e
// um que acaba agora há 10 minutos (corta a sessão rodando do seed)
function seedPeriods() {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()).split('-').map(Number)
  const at = (yy, mm, dd) => `${new Date(Date.UTC(yy, mm - 1, dd)).toISOString().slice(0, 10)}T00:00:00-03:00`
  const iso = (ms) => new Date(ms).toISOString()
  const monday = d - ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7)
  return [
    [at(y, m, monday), at(y, m, monday + 7)],
    [at(y, m, monday - 7), at(y, m, monday)],
    [at(y, m, 1), at(y, m + 1, 1)],
    [at(y, 1, 1), at(y + 1, 1, 1)],
    [iso(Date.parse(at(y, m, monday - 7)) + 36 * 3600e3), iso(Date.now() + 3600e3)],
    [at(y, m, d), iso(Date.now() - 600e3)],
  ]
}

let server
const countOwn = async () => (await q(pool, 'SELECT count(*)::int AS n FROM time_entry_selections'))[0].n
const ownAtStart = await countOwn()
try {
  const { TIME_BY_SELECTION, selectionTimes } = await mod('routes/dashboard.js')
  check('o SQL é exportado (TIME_BY_SELECTION) e lê as escolhas de sessão', typeof TIME_BY_SELECTION === 'string' && TIME_BY_SELECTION.includes('time_entry_selections'))

  // ---------- (a) e (b) no banco como está, numa transação desfeita
  const allTags = (await q(pool, 'SELECT id, level FROM tags ORDER BY id'))
  const scopes = [null, ...allTags]
  const periods = seedPeriods()
  let client = await pool.connect()
  try {
    await client.query('BEGIN')
    const b = await compareAll(client, selectionTimes, periods, scopes, jsOracle)
    check(`(b) com as escolhas de sessão do banco: a rota bate com o oráculo em JS em todas as ${b.total} combinações de período e filtro`,
      b.total === periods.length * scopes.length && b.same === b.total, `${b.differ.length} diferentes: ${b.differ.slice(0, 2).join(' | ')}`)
    // As escolhas de sessão do seed mudam o resultado (o oráculo não é trivial)
    let changed = 0
    for (const [de, ate] of periods) {
      const oracle = await jsOracle(client, de, ate)
      for (const tag of scopes) if (bySelection(oracle(tag)) !== bySelection(oracle(tag, true))) changed++
    }
    check(`(b) não é trivial: ${b.withItems} combinações com itens, ${changed} mudam com as escolhas de sessão`, b.withItems >= 20 && changed >= 5, `${b.withItems} / ${changed}`)
    await client.query('DELETE FROM time_entry_selections')
    const a = await compareAll(client, selectionTimes, periods, scopes, directOracle)
    check(`(a) sem escolhas de sessão: a rota bate com "tempo da sessão × escolhas do registro" nas ${a.total} combinações`,
      a.total === periods.length * scopes.length && a.same === a.total && a.withItems >= 20, `${a.differ.length} diferentes (${a.withItems} com itens): ${a.differ.slice(0, 2).join(' | ')}`)
  } finally {
    await client.query('ROLLBACK')
    client.release()
  }

  // ---------- (c) caso misto, com a conta à mão, numa transação desfeita
  client = await pool.connect()
  try {
    await client.query('BEGIN')
    const one = async (sql, args) => (await client.query(sql, args)).rows[0]
    // O índice "uma sessão rodando no app": a do seed fecha, só aqui dentro
    await client.query('UPDATE time_entries SET ended_at = now() WHERE ended_at IS NULL')
    const tag = async (name, level, parent = null, root = null) =>
      (await one('INSERT INTO tags (name, level, parent_id, root_id) VALUES ($1, $2, $3, $4) RETURNING id, level', [`${P} ${name}`, level, parent, root]))
    const T = await tag('T', 1)
    const A = await tag('A', 2, T.id, T.id)
    const A1 = await tag('A1', 3, A.id, T.id)
    const B = await tag('B', 2, T.id, T.id)
    const names = new Map()
    // Ids escolhidos: x e c com id MAIOR que o do empate (z e b), para a ordem só pelo id dar errado
    const uid = (first) => first + randomUUID().slice(1)
    const selection = async (key, tagId, multiple, options) => {
      const id = uid('5')
      await client.query('INSERT INTO selections (id, tag_id, name, multiple) VALUES ($1, $2, $3, $4)', [id, tagId, `${P} ${key}`, multiple])
      names.set(id, key)
      const o = {}
      for (const [i, [name, first]] of options.entries()) {
        o[name] = uid(first)
        names.set(o[name], name)
        await client.query('INSERT INTO selection_options (id, selection_id, name, position) VALUES ($1, $2, $3, $4)', [o[name], id, name, i + 1])
      }
      return { id, tagId, multiple, o }
    }
    const G = await selection('G', null, false, [['a', '8'], ['b', '1'], ['c', 'f']])
    const M = await selection('M', T.id, true, [['x', 'f'], ['y', '8'], ['z', '1']])
    const Pp = await selection('P', A.id, false, [['p1', '8'], ['p2', '8']])
    const Q = await selection('Q', T.id, false, [['q1', '8']])
    const at = (hm, day = '10') => `2025-03-${day}T${hm}:00Z`
    const record = async (key, closure, open = false) => {
      const task = await one('INSERT INTO tasks (title) VALUES ($1) RETURNING id', [`${P} ${key}`])
      const ex = (await one(`INSERT INTO task_executions (task_id, task_title_at_time, task_frequency_at_time, completed_at, root_tag_id, description)
        VALUES ($1, $2, 'none', $3, $4, $5) RETURNING id`, [task.id, `${P} ${key}`, open ? null : at('20:00'), T.id, P])).id
      for (const [tagId, parentId] of closure) {
        await client.query('INSERT INTO task_execution_tags (task_execution_id, tag_id, tag_parent_id, root_tag_id) VALUES ($1, $2, $3, $4)', [ex, tagId, parentId, T.id])
      }
      return ex
    }
    const choose = async (table, key, ex, sel, opts, entry) => {
      for (const opt of opts) await (table === 'registro'
      ? client.query(`INSERT INTO execution_selections (task_execution_id, selection_id, option_id, selection_multiple, selection_global, tag_id, root_tag_id)
          VALUES ($1, $2, $3, $4, $5, $6, $7)`, [ex, sel.id, sel.o[opt], sel.multiple, sel.tagId === null, sel.tagId, sel.tagId && T.id])
      : client.query(`INSERT INTO time_entry_selections (time_entry_id, task_execution_id, selection_id, option_id, selection_multiple, selection_global, tag_id, root_tag_id)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [entry, ex, sel.id, sel.o[opt], sel.multiple, sel.tagId === null, sel.tagId, sel.tagId && T.id]))
    }
    const session = async (ex, start, end, estimated = false) =>
      (await one('INSERT INTO time_entries (task_execution_id, started_at, ended_at, estimated) VALUES ($1, $2, $3, $4) RETURNING id', [ex, start, end, estimated])).id
    // R1 T › A › A1: registro G a, M x+y, P p1; S1 sem própria, S2 com G b, M y e P p2, S3 estimada (herda)
    const R1 = await record('R1', [[A.id, T.id], [A1.id, A.id]])
    await choose('registro', 'R1', R1, G, ['a'])
    await choose('registro', 'R1', R1, M, ['x', 'y'])
    await choose('registro', 'R1', R1, Pp, ['p1'])
    await session(R1, at('08:00'), at('09:00'))
    const S2 = await session(R1, at('09:00'), at('09:30'))
    await choose('sessao', 'S2', R1, G, ['b'], S2)
    await choose('sessao', 'S2', R1, M, ['y'], S2)
    await choose('sessao', 'S2', R1, Pp, ['p2'], S2)
    await session(R1, at('10:00'), at('10:20'), true)
    // R2 T › B: registro M z; S0 cruza o "de" (23:30 do dia 9 às 00:20), S4 com G b (só G: M continua a do registro), S5
    const R2 = await record('R2', [[B.id, T.id]])
    await choose('registro', 'R2', R2, M, ['z'])
    await session(R2, at('23:30', '09'), at('00:20'))
    const S4 = await session(R2, at('11:00'), at('11:45'))
    await choose('sessao', 'S4', R2, G, ['b'], S4)
    await session(R2, at('12:00'), at('12:15'))
    // R3 só T, sem escolha: S6 com G c; S9 de duração zero, a única com Q (Q não pode aparecer)
    const R3 = await record('R3', [])
    const S6 = await session(R3, at('13:00'), at('13:10'))
    await choose('sessao', 'S6', R3, G, ['c'], S6)
    const S9 = await session(R3, at('13:20'), at('13:20'))
    await choose('sessao', 'S9', R3, Q, ['q1'], S9)
    // R4 T › A, ABERTO, sem escolha: S7 rodando desde 14:00 (conta até o "até", 14:30)
    const R4 = await record('R4', [[A.id, T.id]], true)
    await session(R4, at('14:00'), null)
    // R5: o fechamento tem A1 mas não A (o banco não garante o pai): registro G c; S8. P (em A) não vale nele
    const R5 = await record('R5', [[A1.id, A.id]])
    await choose('registro', 'R5', R5, G, ['c'])
    await session(R5, at('07:00'), at('07:30'))
    // p2 arquivada DEPOIS de usada: continua contando
    await client.query('UPDATE selection_options SET active = false WHERE id = $1', [Pp.o.p2])

    const de = at('00:00')
    const ate = at('14:30')
    const text = (items) => items.map((i) => `${names.get(i.selectionId)} ${i.multiple ? 'múltipla' : 'única'} base ${i.baseSeconds} escolhido ${i.chosenSeconds}: ${i.options.map((o) => `${o.optionId === null ? '(nenhuma)' : names.get(o.optionId)} ${o.seconds}`).join(' · ')}`)
    const expect = async (label, tagRef, want) => {
      const got = text(await selectionTimes(client, de, ate, tagRef))
      check(label, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got))
    }
    const all = [
      'G única base 15600 escolhido 11700: a 4800 · b 4500 · (nenhuma) 3900 · c 2400',
      'M múltipla base 15600 escolhido 11400: y 6600 · x 4800 · z 4800 · (nenhuma) 4200',
      'P única base 8400 escolhido 6600: p1 4800 · p2 1800 · (nenhuma) 1800',
    ]
    await expect('misto, sem filtro: G, M e P na ordem do nome; Q (só numa sessão de duração zero) e a Natureza do seed (sem escolha aqui) ficam de fora', null, all)
    await expect('misto, filtro na raiz T: igual a sem filtro', T, all)
    await expect('misto, filtro T › A (nível 2, pela subárvore: R5 entra pelo A1; R1 conta uma vez)', A, [
      'G única base 10200 escolhido 8400: a 4800 · b 1800 · c 1800 · (nenhuma) 1800',
      'M múltipla base 10200 escolhido 6600: y 6600 · x 4800 · (nenhuma) 3600',
      'P única base 8400 escolhido 6600: p1 4800 · p2 1800 · (nenhuma) 1800',
    ])
    await expect('misto, filtro T › A › A1 (nível 3)', A1, [
      'G única base 8400 escolhido 8400: a 4800 · b 1800 · c 1800',
      'M múltipla base 8400 escolhido 6600: y 6600 · x 4800 · (nenhuma) 1800',
      'P única base 6600 escolhido 6600: p1 4800 · p2 1800',
    ])
    await expect('misto, filtro T › B', B, [
      'G única base 4800 escolhido 2700: b 2700 · (nenhuma) 2100',
      'M múltipla base 4800 escolhido 4800: z 4800',
    ])
    const seedRoot = allTags.find((t) => t.level === 1)
    await expect('misto, filtro numa raiz do seed: nenhum item (não há sessão dela na janela)', seedRoot, [])
    await client.query('UPDATE selections SET active = false WHERE id = $1', [M.id])
    await expect('misto, M arquivada continua contando (é histórico)', null, all)

    const window = [[de, ate], [at('00:00', '09'), at('00:00', '11')]]
    const mixedScopes = [null, T, A, A1, B, seedRoot]
    const b = await compareAll(client, selectionTimes, window, mixedScopes, jsOracle)
    check(`misto (b): o oráculo em JS bate nas ${b.total} combinações`, b.same === b.total && b.withItems >= 8, `${b.differ.slice(0, 2).join(' | ')}`)
    await client.query('DELETE FROM time_entry_selections')
    const a = await compareAll(client, selectionTimes, window, mixedScopes, directOracle)
    check(`misto (a): sem escolhas de sessão, a conta direta bate nas ${a.total} combinações`, a.same === a.total && a.withItems >= 8, `${a.differ.slice(0, 2).join(' | ')}`)
  } finally {
    await client.query('ROLLBACK')
    client.release()
  }

  // ---------- contrato, pela rota
  const auth = await mod('auth.js')
  const { createApp } = await mod('app.js')
  server = createApp(auth.loadConfig(process.env)).listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done))
  const base = `http://127.0.0.1:${server.address().port}`
  const cookie = await sessionCookie(base)
  const get = async (query) => {
    const res = await fetch(`${base}/dashboard/tempo-por-selecao?${query}`, { headers: { Cookie: `sf_session=${cookie}`, 'X-StudyFlow': '1' } })
    return { status: res.status, body: await res.json() }
  }
  // Semana passada inteira: o "até" já passou, a resposta não depende do relógio
  const [de, ate] = periods[1]
  const fuso = 'America/Sao_Paulo'
  const qs = (extra = {}) => new URLSearchParams({ de, ate, fuso, ...extra }).toString()
  let r = await get(qs())
  const keys = (o) => JSON.stringify(Object.keys(o))
  check('200 com items, cada um só com selectionId, multiple, baseSeconds, chosenSeconds e options ({ optionId, seconds })',
    r.status === 200 && JSON.stringify(Object.keys(r.body)) === '["items"]' && r.body.items.length > 0 &&
    r.body.items.every((i) => keys(i) === '["selectionId","multiple","baseSeconds","chosenSeconds","options"]' && i.options.every((o) => keys(o) === '["optionId","seconds"]')),
    JSON.stringify(r.body).slice(0, 200))
  check('a rota devolve o mesmo que a selectionTimes (sem filtro)', JSON.stringify(r.body.items) === JSON.stringify(await selectionTimes(pool, de, ate)))
  const root = allTags.find((t) => t.level === 1)
  r = await get(qs({ tag: root.id }))
  check('com tag de nível 1: o mesmo que a selectionTimes com o filtro', r.status === 200 && JSON.stringify(r.body.items) === JSON.stringify(await selectionTimes(pool, de, ate, root)))
  const archived = (await q(pool, 'SELECT id FROM tags WHERE NOT active LIMIT 1'))[0]
  if (archived) check('tag arquivada é aceita como filtro', (await get(qs({ tag: archived.id }))).status === 200)
  r = await get(qs({ tag: NOWHERE }))
  check('tag que não existe: 404 "Tag não encontrada"', r.status === 404 && r.body.error === 'Tag não encontrada', JSON.stringify(r))
  for (const [label, query] of [['tag=abc', qs({ tag: 'abc' })], ['tag vazia', qs({ tag: '' })], ['duas tags', `${qs({ tag: root.id })}&tag=${root.id}`]]) {
    r = await get(query)
    check(`${label}: 400 "tag precisa ser um uuid"`, r.status === 400 && r.body.error === 'tag precisa ser um uuid', JSON.stringify(r))
  }
  r = await get(new URLSearchParams({ ate, fuso }).toString())
  check('sem "de": 400 do período (o mesmo das outras rotas)', r.status === 400 && /^de precisa ser/.test(r.body.error), JSON.stringify(r))
  r = await get(new URLSearchParams({ de: '2024-01-01T00:00:00-03:00', ate, fuso }).toString())
  check('mais de 1 ano: 400', r.status === 400 && r.body.error === 'O intervalo pode ter no máximo 1 ano', JSON.stringify(r))
} catch (err) {
  check('a bateria rodou até o fim sem exceção', false, err.stack?.split('\n').slice(0, 2).join(' '))
} finally {
  await new Promise((done) => (server ? server.close(done) : done()))
  const left = (await q(pool, `SELECT (SELECT count(*) FROM tasks WHERE title LIKE $1)::int + (SELECT count(*) FROM selections WHERE name LIKE $1)::int
    + (SELECT count(*) FROM tags WHERE name LIKE $1)::int AS n`, [`${P}%`]))[0].n
  const own = await countOwn()
  check(`nada ficou gravado (as transações foram desfeitas; as ${ownAtStart} escolhas de sessão do banco continuam)`, left === 0 && own === ownAtStart && ownAtStart > 0, `${left} sobrando, ${ownAtStart} → ${own}`)
  const ok = results.filter(Boolean).length
  console.log(`\n${ok} de ${results.length}`)
  process.exitCode = ok === results.length && ok > 0 ? 0 : 1
  await pool.end()
  process.exit()
}
