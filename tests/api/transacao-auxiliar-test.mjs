// O auxiliar withTransaction (backend/src/db.js) e o uso dele nas 17 rotas migradas (Atividade, fatia 1a, commit (i)).
// 1) Unidade, em processo: um pool de UMA conexão e uma tabela TEMPORÁRIA (some com a conexão; nada no banco de dev): grava no
//    sucesso, desfaz quando fn lança (erro de JS ou do banco), desfaz quando o COMMIT falha (restrição adiável), a conexão volta ao
//    pool sem transação aberta. Com um client falso: ordem BEGIN … COMMIT, o erro de fn sobrevive a um ROLLBACK que falha, e só então
//    a conexão é devolvida com release(true) (o pool a descarta); release exatamente uma vez em todo caminho.
// 2) Estática, nos arquivos das rotas: dentro da função passada ao withTransaction só client.query; nunca pool. (consulta fora da
//    transação) nem res. (resposta antes do COMMIT). Contagem por arquivo = as 17 rotas do plano.
// Uso (raiz do repo): node --env-file=backend/.env tests/api/transacao-auxiliar-test.mjs   (BACKEND_DIR: cópia, para mutação)
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import pg from 'pg'

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL ausente: rode com --env-file=backend/.env')
  process.exit(2)
}
const REAL = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'backend')
const BACKEND = process.env.BACKEND_DIR ?? REAL
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const within = (promise, ms) =>
  Promise.race([promise, new Promise((_, fail) => setTimeout(() => fail(new Error(`sem resposta em ${ms} ms`)), ms))])

const dbModule = await import(pathToFileURL(join(BACKEND, 'src', 'db.js')).href)
const { withTransaction } = dbModule
// Prazo de 3 s para pegar a conexão: se ela não voltar ao pool, a checagem falha em vez de esperar para sempre
const one = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1, idleTimeoutMillis: 0, connectionTimeoutMillis: 3000 })
const count = async () => Number((await one.query('SELECT count(*) AS n FROM tx_aux')).rows[0].n)

try {
  check('withTransaction exportado', typeof withTransaction === 'function')
  await one.query('CREATE TEMP TABLE tx_aux (id int, CONSTRAINT tx_aux_unique UNIQUE (id) DEFERRABLE INITIALLY DEFERRED)')

  // ---- banco de verdade (uma conexão só)
  const value = await withTransaction(async (client) => {
    await client.query('INSERT INTO tx_aux VALUES (1)')
    return 'devolvido'
  }, one)
  check('sucesso: devolve o que fn devolveu', value === 'devolvido', String(value))
  check('sucesso: gravou', (await count()) === 1)

  const jsError = new Error('recusa de teste')
  let caught = await withTransaction(async (client) => {
    await client.query('INSERT INTO tx_aux VALUES (2)')
    throw jsError
  }, one).catch((err) => err)
  check('fn lança erro de JS: o mesmo erro chega a quem chamou', caught === jsError, String(caught))
  check('fn lança erro de JS depois de escrever: nada gravado', (await count()) === 1)

  caught = await withTransaction((client) => client.query("INSERT INTO tx_aux VALUES ('x')"), one).catch((err) => err)
  check('erro do banco dentro de fn: chega com o código dele', caught?.code === '22P02', caught?.code)
  check('depois do erro do banco: a conexão não ficou numa transação abortada', (await one.query('SELECT 1 AS ok')).rows[0].ok === 1)

  caught = await withTransaction((client) => client.query('INSERT INTO tx_aux VALUES (1)'), one).catch((err) => err)
  check('COMMIT recusado (restrição adiável): chega o 23505 dela', caught?.code === '23505' && caught?.constraint === 'tx_aux_unique', `${caught?.code} ${caught?.constraint}`)
  check('COMMIT recusado: nada gravado', (await count()) === 1)

  const again = await within(withTransaction((client) => client.query('SELECT 2 AS n'), one), 3000).catch((err) => err)
  check('pool de 1 conexão: depois das recusas, outra transação anda (a conexão voltou)', again?.rows?.[0]?.n === 2, String(again))

  const ts = await one.query('SELECT now() AS a')
  await new Promise((r) => setTimeout(r, 30))
  const ts2 = await one.query('SELECT now() AS a')
  check('a conexão devolvida não ficou dentro de uma transação (now() anda)', ts.rows[0].a.getTime() !== ts2.rows[0].a.getTime())

  // ---- client falso: ordem dos comandos e o que volta ao pool
  const fake = (failOn = {}) => {
    const log = []
    const releases = []
    const client = {
      query: async (sql) => {
        log.push(sql)
        if (failOn[sql]) throw failOn[sql]
        return { rows: [], rowCount: 0 }
      },
      release: (arg) => releases.push(arg),
    }
    return { db: { connect: async () => client }, log, releases }
  }
  let f = fake()
  await withTransaction(async (client) => { await client.query('ESCREVE') }, f.db)
  check('ordem no sucesso: BEGIN, fn, COMMIT', f.log.join(',') === 'BEGIN,ESCREVE,COMMIT', f.log.join(','))
  check('sucesso: release uma vez, conexão boa (sem descartar)', f.releases.length === 1 && !f.releases[0], JSON.stringify(f.releases))

  f = fake()
  caught = await withTransaction(async () => { throw jsError }, f.db).catch((err) => err)
  check('fn lança: ROLLBACK depois do BEGIN, sem COMMIT', f.log.join(',') === 'BEGIN,ROLLBACK', f.log.join(','))
  check('fn lança e o ROLLBACK funciona: release uma vez, conexão boa', f.releases.length === 1 && !f.releases[0], JSON.stringify(f.releases))

  const rollbackError = new Error('ROLLBACK falhou')
  f = fake({ ROLLBACK: rollbackError })
  caught = await withTransaction(async () => { throw jsError }, f.db).catch((err) => err)
  check('ROLLBACK que falha: quem chamou recebe o erro de fn, não o do ROLLBACK', caught === jsError, String(caught))
  check('ROLLBACK que falha: release(true), uma vez (o pool descarta a conexão)', f.releases.length === 1 && f.releases[0] === true, JSON.stringify(f.releases))

  const commitError = Object.assign(new Error('commit recusado'), { code: '23505' })
  f = fake({ COMMIT: commitError })
  caught = await withTransaction(async () => 'x', f.db).catch((err) => err)
  check('COMMIT que falha: o erro dele chega, e o ROLLBACK é tentado', caught === commitError && f.log.join(',') === 'BEGIN,COMMIT,ROLLBACK', f.log.join(','))
  check('COMMIT que falha: release uma vez', f.releases.length === 1 && !f.releases[0], JSON.stringify(f.releases))

  const beginError = new Error('conexão caiu')
  f = fake({ BEGIN: beginError, ROLLBACK: rollbackError })
  caught = await withTransaction(async () => 'x', f.db).catch((err) => err)
  check('BEGIN que falha (conexão caída): o erro dele chega e a conexão é descartada', caught === beginError && f.releases.length === 1 && f.releases[0] === true, JSON.stringify(f.releases))
} catch (err) {
  check(`unidade sem erro inesperado: ${err.message}`, false)
} finally {
  await within(one.end(), 3000).catch(() => {})
  await within(dbModule.pool.end(), 3000).catch(() => {})
}

// ---- estática: o que roda dentro de cada transação das rotas migradas
const EXPECTED = { 'tasks.js': 2, 'tags.js': 2, 'exercises.js': 3, 'measures.js': 4, 'selections.js': 1, 'works.js': 2, 'timeEntries.js': 3 }
let total = 0
for (const [file, expected] of Object.entries(EXPECTED)) {
  const text = readFileSync(join(BACKEND, 'src', 'routes', file), 'utf8')
  const found = []
  let from = 0
  for (;;) {
    const at = text.indexOf('withTransaction(', from)
    if (at < 0) break
    const open = at + 'withTransaction'.length
    let depth = 0
    let end = open
    for (; end < text.length; end++) {
      if (text[end] === '(') depth++
      else if (text[end] === ')' && --depth === 0) break
    }
    const body = text.slice(open, end + 1)
    const line = text.slice(0, at).split('\n').length
    found.push({
      line,
      clientQueries: (body.match(/client\.query\(/g) ?? []).length,
      pool: (body.match(/\bpool\b/g) ?? []).length,
      res: (body.match(/\bres\./g) ?? []).length,
    })
    from = end
  }
  total += found.length
  check(`${file}: ${expected} rota(s) com withTransaction`, found.length === expected, `achadas ${found.length}`)
  for (const f of found) {
    console.log(`       ${file}:${f.line} client.query ×${f.clientQueries}, pool ×${f.pool}, res. ×${f.res}`)
    check(`${file}:${f.line}: dentro da transação, nenhum pool (consulta fora dela)`, f.pool === 0, `pool ×${f.pool}`)
    check(`${file}:${f.line}: dentro da transação, nenhum res. (resposta antes do COMMIT)`, f.res === 0, `res. ×${f.res}`)
    check(`${file}:${f.line}: dentro da transação há consulta pelo client`, f.clientQueries > 0, 'nenhum client.query')
  }
}
check('17 transações nas rotas migradas', total === 17, `${total}`)

const passed = results.filter(Boolean).length
console.log(`\n${passed} de ${results.length}`)
process.exit(passed === results.length && results.length > 0 ? 0 : 1)
