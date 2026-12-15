// O pool do banco sobrevive à queda de uma conexão ociosa (backend/src/db.js, pool.on('error')): sem ouvinte, o 'error'
// do pool derrubaria o processo. Um processo FILHO importa o db.js (o real, ou BACKEND_DIR nas mutações):
//  1) caso real: o filho lê o pg_backend_pid() da sua conexão e a devolve ao pool (ociosa); o pai termina SÓ esse pid
//     (pg_terminate_backend, conferindo antes que não é o dele e que as outras conexões continuam); o filho segue vivo e a
//     próxima consulta funciona;
//  2) caso sintético: o filho emite no pool um erro de socket (ECONNRESET, classe Error) com um endereço INVENTADO na
//     mensagem e um client falso com senha inventada; segue vivo, a linha traz código e classe e NÃO traz endereço,
//     mensagem nem o client.
// Nenhuma linha de log pode trazer a URL do banco, a senha, o usuário, o host ou a porta. Só o banco de dev; não grava dado.
// Uso (raiz do repo): node --env-file=backend/.env tests/api/pool-erro-test.mjs
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import pg from 'pg'

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL ausente: rode com --env-file=backend/.env')
  process.exit(2)
}
const REAL = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'backend')
const BACKEND = process.env.BACKEND_DIR ?? REAL
const DB_JS = pathToFileURL(join(BACKEND, 'src', 'db.js')).href
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))

// O que não pode aparecer no log (nunca impresso: as checagens só dizem se apareceu)
const url = new URL(process.env.DATABASE_URL)
const SECRETS = [process.env.DATABASE_URL, decodeURIComponent(url.password), decodeURIComponent(url.username), url.hostname, `:${url.port || 5432}`, 'postgres://', 'connectionParameters']
  .filter((s) => s && s.length >= 3)
const FAKE_ADDRESS = '10.0.0.1'
const FAKE_SECRET = 'senha-inventada-do-teste'

// O filho: fala com o pai por linhas no stdout (PID=, PROXIMA=, …) e espera o "vai" do pai no stdin
const CHILD = `
const { pool } = await import(${JSON.stringify(DB_JS)})
const line = (t) => process.stdout.write(t + '\\n')
const next = () => new Promise((r) => process.stdin.once('data', r))
const client = await pool.connect()
const pid = (await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
client.release()
line('PID=' + pid)
await next()
for (let i = 0; i < 100 && pool.totalCount > 0; i++) await new Promise((r) => setTimeout(r, 50))
line('TOTAL_DEPOIS=' + pool.totalCount)
line('PROXIMA=' + (await pool.query('SELECT 1 AS ok')).rows[0].ok)
const fake = Object.assign(new Error('read ECONNRESET ${FAKE_ADDRESS}:5432'), { code: 'ECONNRESET', errno: -4077, syscall: 'read', address: '${FAKE_ADDRESS}', port: 5432 })
pool.emit('error', fake, { connectionParameters: { password: '${FAKE_SECRET}', host: '${FAKE_ADDRESS}' } })
line('VIVO_SINTETICO=1')
line('PROXIMA2=' + (await pool.query('SELECT 2 AS ok')).rows[0].ok)
await pool.end()
line('FIM=1')
`

const admin = new pg.Client({ connectionString: process.env.DATABASE_URL })
let child
try {
  await admin.connect()
  const own = (await admin.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
  child = spawn(process.execPath, ['--input-type=module', '-e', CHILD], { env: process.env, stdio: ['pipe', 'pipe', 'pipe'] })
  let out = ''
  let err = ''
  child.stdout.on('data', (d) => { out += d })
  child.stderr.on('data', (d) => { err += d })
  const exited = new Promise((r) => child.on('exit', (code, signal) => r({ code, signal })))
  const waitFor = async (re, ms = 10000) => {
    for (let t = 0; t < ms && !re.test(out); t += 50) await pause(50)
    return re.exec(out)
  }

  // ---------- 1. caso real: só o pid do filho
  const m = await waitFor(/PID=(\d+)/)
  check('o filho abriu uma conexão e informou o pid dela', !!m, `${out.trim()} ${err.trim().slice(0, 200)}`)
  if (!m) throw new Error('o filho não informou o pid')
  const target = Number(m[1])
  check('o pid do filho não é o da conexão do pai', target !== own, `${target} = ${own}`)
  const others = async () => (await admin.query(
    `SELECT pid FROM pg_stat_activity WHERE pid <> $1 AND pid <> pg_backend_pid() AND backend_type = 'client backend' ORDER BY pid`, [target])).rows.map((r) => r.pid)
  const before = await others()
  const idle = (await admin.query(`SELECT state, datname = current_database() AS same FROM pg_stat_activity WHERE pid = $1`, [target])).rows[0]
  check('o alvo é uma conexão ociosa do mesmo banco', idle?.state === 'idle' && idle?.same === true, JSON.stringify(idle))
  const killed = (await admin.query('SELECT pg_terminate_backend($1) AS ok', [target])).rows[0].ok
  check('pg_terminate_backend derrubou o pid do filho', killed === true)
  // Fechar o stdin depois do aviso: aberto, ele prenderia o filho vivo no fim
  child.stdin.end('vai\n')
  await waitFor(/FIM=1|PROXIMA2=/, 15000)
  const result = await Promise.race([exited, pause(15000).then(() => ({ code: 'tempo', signal: null }))])
  const after = await others()
  check('as outras conexões do banco continuam (nenhuma além do alvo caiu)', before.every((pid) => after.includes(pid)), `antes ${before.length}, faltando ${before.filter((p) => !after.includes(p)).length}`)
  check('a conexão do pai continua viva', (await admin.query('SELECT 1 AS ok')).rows[0].ok === 1)

  // ---------- 2. o filho seguiu vivo, o pool se recuperou, o log é curto e sem segredo
  const log = err.split('\n').filter((l) => l.startsWith('[banco]'))
  check('o processo continuou vivo depois da queda real (saiu sozinho com código 0)', result.code === 0, `saída ${result.code} ${result.signal ?? ''}: ${err.trim().split('\n').slice(0, 3).join(' | ').slice(0, 300)}`)
  check('o pool descartou a conexão caída', /TOTAL_DEPOIS=0/.test(out), out.trim())
  check('a próxima consulta funcionou depois da queda real', /PROXIMA=1/.test(out), out.trim())
  check('o processo continuou vivo depois do erro sintético de socket', /VIVO_SINTETICO=1/.test(out) && /PROXIMA2=2/.test(out), out.trim())
  check('duas linhas de log: a queda real e o erro sintético', log.length === 2, `${log.length} linhas`)
  const shape = /^\[banco\] conexão ociosa perdida: \S+ \S+( \(.+\))? \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/
  check('cada linha no formato curto (código, classe, mensagem só do servidor, hora)', log.length > 0 && log.every((l) => shape.test(l)), log.map((l) => l.replace(/\d{4}-.*Z$/, '<hora>')).join(' | '))
  const real = log[0] ?? ''
  console.log(`  (a queda real emitiu: ${real.replace(/ \d{4}-\d\d-\d\dT.*Z$/, '')})`)
  check('a queda real: erro do servidor com código', /: [0-9A-Z]{5} DatabaseError \(/.test(real), real)
  const synthetic = log[1] ?? ''
  check('o sintético: código ECONNRESET e classe Error', /: ECONNRESET Error \d{4}-/.test(synthetic), synthetic)
  check('o sintético NÃO traz o endereço nem a mensagem do socket', !synthetic.includes(FAKE_ADDRESS) && !synthetic.includes('read ECONNRESET'), synthetic)
  const everything = `${out}\n${err}`
  check('nada impresso traz o client (senha inventada, connectionParameters)', !everything.includes(FAKE_SECRET) && !everything.includes('connectionParameters'))
  check('nada impresso traz a URL, a senha, o usuário, o host ou a porta do banco', SECRETS.every((s) => !everything.includes(s)), 'algo da configuração apareceu na saída')
  check('nada além das linhas [banco] no stderr', err.split('\n').filter((l) => l.trim() && !l.startsWith('[banco]')).length === 0, err.trim().slice(0, 200))
} catch (error) {
  check(`exceção: ${error.message}`, false)
} finally {
  if (child && child.exitCode === null) child.kill()
  await admin.end().catch(() => {})
}
const ok = results.filter(Boolean).length
console.log(`\n${ok} de ${results.length}`)
process.exitCode = ok === results.length && ok > 0 ? 0 : 1
