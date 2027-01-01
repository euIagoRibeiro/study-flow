// Roda as baterias por grupo (banco, api, telas, layout) ou todas, depois de
// conferir as pré-condições. Nunca faz reseed sozinho: se o seed não for de
// hoje, para e diz o comando. Uso: npm run tudo | banco | api | telas | layout
// (com filtro: npm run telas -- a3e1). O grupo é sempre explícito: sem argumento
// ele recusa e lista os grupos (tudo também se escreve)
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { freemem } from 'node:os'
import { join, relative } from 'node:path'
import pg from 'pg'
import { API, APP, TESTS } from './config.mjs'
import { classifyFailure, maskSecrets, nextStep, parseNetstat, roundWarning } from './falhas.mjs'
import { sessionCookie } from './sessao.mjs'

// Ordem dentro de cada grupo = a das etapas. Argumento extra = outra rodada
// (a3e1 com o navegador em inglês; minutes-fix e m5-forms já rodam os dois)
const groups = {
  banco: ['phase-cases.sql', 'a1-cases.sql', 'm1-cases.sql', 'a3-cases.sql', 'dashboard-cases.sql', 'tags-cases.sql',
    'selecoes-cases.sql', 'obras-cases.sql', 'medidas-cases.sql', 'medidas-contexto-cases.sql', 'notas-cases.sql', 'sessao-selecoes-cases.sql', 'papeis-cases.sql', 'atividade-cases.sql',
    'seed-dashboard.sql', 'seed-selecoes.sql', 'seed-obras.sql'],
  api: ['p2-test.mjs', 'pool-erro-test.mjs', 'a1b-test.mjs', 'm2-test.mjs', 'a3b-test.mjs', 'dashboard-test.mjs', 's2a-test.mjs',
    's2b-test.mjs', 's2c-test.mjs', 'seed-selecoes.mjs', 'tag-corrida-test.mjs', 'o2a-test.mjs', 'o2b-test.mjs',
    'obra-corrida-test.mjs', 'o2c-test.mjs', 'fk-catalogo-test.mjs', 'seed-obras.mjs', 'tempo-test.mjs', 'host-test.mjs', 'proxy-keepalive-test.mjs',
    'estimativa-segundos-test.mjs', 'auth-test.mjs', 'rotas-fechadas-test.mjs',
    'protecoes-test.mjs', 'db-ssl-test.mjs', 'cache-test.mjs', 'vercel-config-test.mjs',
    'run-uso-test.mjs', 'sessao-excluir-test.mjs', 'sessao-corrida-test.mjs', 'medidas-painel-test.mjs', 'medidas-contexto-test.mjs',
    'server-timeouts-test.mjs', 'notas-test.mjs', 'sessao-selecoes-leitura-test.mjs',
    'sessao-selecoes-escrita-test.mjs', 'sugestao-sessao-test.mjs', 'tempo-selecao-test.mjs', 'dias-tag-test.mjs',
    'transacao-rotas-test.mjs', 'transacao-auxiliar-test.mjs',
    'atividade-test.mjs', 'atividade-cobertura-test.mjs', 'atividade-rota-test.mjs'],
  telas: [
    'p4a-tags.mjs', 'p4b-forms.mjs', 'a1d-forms.mjs', 'minutes-fix.mjs',
    'm4-tags.mjs', 'm5-forms.mjs', 'chip-fix.mjs', 'a3d-tags.mjs', 'a3e1.mjs',
    ['a3e1.mjs', 'en-US'], 'a3e2.mjs', 'a3f.mjs', 'chips-medida.mjs', 'painel.mjs',
    'painel-graficos.mjs', 'painel-periodos.mjs', 'painel-comparacao.mjs', 'painel-tags.mjs',
    'cronometro-inicio.mjs', 'cronometro-escolha.mjs', 'navegacao.mjs', 'cartoes.mjs', 'rascunhos.mjs',
    's4-selecoes.mjs', 's5-forms.mjs', 's5-painel.mjs', 's5-lapis.mjs', 'selecao-menu.mjs', 'selecao-resumo-envio.mjs', 's6-chips.mjs', 'o3-obras.mjs',
    'o4a-registrar.mjs', 'o4b-painel.mjs', 'o4c-lapis.mjs', 'o4d-chips.mjs', 'tempo-painel.mjs', 'o5-executar.mjs', 'lapis-segundos.mjs',
    'estimativa-segundos.mjs', 'treino-ordem.mjs', 'mesma-origem.mjs', 'entrada.mjs', 'historico-segundos.mjs',
    'descricao-quebra.mjs', 'sessao-excluir.mjs', 'notas-historico.mjs', 'notas-editar.mjs', 'sessao-selecoes-lapis.mjs', 'sessao-selecoes-cronometro.mjs', 'sessao-excluir-nota.mjs', 'nota-cronometro.mjs', 'medidas-painel.mjs', 'medidas-linhas.mjs', 'cronometro-trava.mjs', 'registrar-trava.mjs', 'historico-filtros.mjs', 'historico-tags.mjs', 'historico-obras.mjs', 'historico-dia.mjs', 'historico-calendario.mjs', 'tempo-selecao.mjs', 'dias-tag.mjs', 'atividade.mjs',
  ],
  // Funções puras do frontend (módulos sem imports): sem banco, API, seed nem navegador
  unidade: ['medidas-texto.mjs', 'timer-erros.mjs', 'manual-campos.mjs', 'calendario.mjs', 'sessoes-nota.mjs', 'historico-filtros-memoria.mjs', 'historico-vazio.mjs', 'historico-tags.mjs', 'historico-obras.mjs', 'falhas-classificacao.mjs', 'dias-tag.mjs', 'sessao-selecoes.mjs', 'sessao-selecoes-cronometro.mjs', 'tempo-selecao.mjs', 'atividade-texto.mjs', 'periodos.mjs'],
  layout: [
    'overflow.mjs', 'p4b-layout.mjs', 'a1d-layout.mjs', 'm4-layout.mjs',
    'm5-layout.mjs', 'a3d-layout.mjs', 'a3e-layout.mjs', 'a3f-layout.mjs', 'topo.mjs',
    'painel-layout.mjs', 'painel-contraste.mjs', 's4-layout.mjs', 's5-layout.mjs', 'selecao-menu-layout.mjs', 'sessao-excluir-layout.mjs', 's6-layout.mjs',
    'o3-layout.mjs', 'o4a-layout.mjs', 'o4b-layout.mjs', 'o4c-layout.mjs', 'o4d-layout.mjs', 'tempo-layout.mjs', 'o5-layout.mjs',
    'estimativa-layout.mjs', 'entrada.mjs', 'descricao-layout.mjs', 'medidas-layout.mjs', 'medidas-linhas-layout.mjs', 'cronometro-aviso-layout.mjs', 'historico-dia-layout.mjs', 'historico-calendario-layout.mjs', 'chips-alvo.mjs', 'calendario-icone-layout.mjs', 'ver-tudo-layout.mjs', 'historico-tags-layout.mjs', 'historico-obras-layout.mjs', 'notas-historico-layout.mjs', 'notas-editar-layout.mjs', 'sessao-selecoes-layout.mjs', 'sessao-selecoes-cronometro-layout.mjs', 'nota-cronometro-layout.mjs', 'executar-cabecalho-layout.mjs', 'tempo-selecao-layout.mjs', 'dias-tag-layout.mjs', 'raios-layout.mjs', 'respiro-layout.mjs', 'respiro-formulario-layout.mjs', 'chip-andamento-layout.mjs', 'linha-layout.mjs', 'atividade-layout.mjs',
    'tags-contagem-layout.mjs', 'historico-flutuante-layout.mjs',
  ],
}
const PG_CONTAINER = process.env.PG_CONTAINER ?? 'study-flow-postgres-1'

// Grupo sempre explícito: sem argumento, ou com grupo que não existe, só mostra o uso
// (o padrão antigo era "tudo", que roda tudo sem a trava de memória)
function usage(problem) {
  console.error(`\n${problem}\n`)
  console.error('USO: node run.mjs <grupo> [bateria]   (pelo npm: npm run <grupo>)')
  console.error(`grupos: tudo | ${Object.keys(groups).join(' | ')}`)
  console.error('"tudo" roda todas as baterias sem a trava de memória. Na regressão, um grupo por vez,')
  console.error('com FILTRO_EXATO=1 e o nome exato da bateria.')
  process.exit(2)
}
const which = process.argv[2]
// Filtro opcional: só as baterias cujo nome contém o texto (npm run telas -- a3e1).
// O nome exato de uma bateria roda só ela ("painel.mjs" não leva a s5-painel;
// "a3e1.mjs en-US" é a rodada em inglês): quem confere algo antes de cada
// bateria chama uma por vez
const only = process.argv[3]
const nameOf = (entry) => [].concat(entry).join(' ')
const chosen = which === 'tudo' ? Object.keys(groups) : [which]
if (which === undefined) usage('Falta o grupo.')
if (!chosen.every((g) => Object.hasOwn(groups, g))) usage(`Grupo desconhecido: "${which}".`)
const exact = only !== undefined && chosen.some((g) => groups[g].some((e) => nameOf(e) === only))

// ---- pré-condições: para no primeiro problema, com o que fazer
function stop(message) {
  console.error(`\nPRÉ-CONDIÇÃO: ${message}`)
  process.exit(2)
}
// FILTRO_EXATO=1: o filtro tem que ser o nome de uma bateria (roteiro que
// confere a memória antes de cada uma; um texto que casasse várias as rodaria
// sem a conferência entre elas)
if (process.env.FILTRO_EXATO === '1' && !exact) {
  stop(`FILTRO_EXATO: "${only ?? ''}" não é o nome de uma bateria de ${which}`)
}
// O grupo "unidade" não usa banco, API, seed nem navegador
const needsDb = chosen.some((g) => g !== 'unidade')
if (needsDb && !process.env.DATABASE_URL) {
  stop('DATABASE_URL ausente. Rode pelo npm (npm run tudo), que lê ../backend/.env')
}
const needsApi = chosen.some((g) => g !== 'banco' && g !== 'unidade')
const needsApp = chosen.some((g) => g === 'telas' || g === 'layout')
async function reachable(url) {
  try {
    return (await fetch(url)).ok
  } catch {
    return false
  }
}
if (needsApi && !(await reachable(`${API}/health`))) {
  stop(`a API não responde em ${API} (o proxy /api do Vite). Suba o backend e o Vite ` +
    '(cd backend && npm run dev; cd frontend && npm run dev)')
}
if (needsApi) {
  try {
    await sessionCookie()
  } catch (err) {
    stop(`${err.message}. As baterias entram com TEST_PASSWORD do backend/.env`)
  }
}
if (needsApp && !(await reachable(APP))) {
  stop(`o frontend não responde em ${APP}. Suba o Vite (cd frontend && npm run dev)`)
}
if (needsDb) {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
  // Os registros do seed nascem com o now() do seed (as tarefas têm created_at
  // relativo, de propósito: não servem pra isso)
  const seed = await pool.query(
    `SELECT (min(created_at) AT TIME ZONE 'America/Sao_Paulo')::date =
            (now() AT TIME ZONE 'America/Sao_Paulo')::date AS today
     FROM task_executions WHERE id::text LIKE '5eed%'
     HAVING count(*) > 0`,
  )
  // As baterias de obras conferem a limpeza pela diferença de contagem: uma obra
  // que sobrou de uma rodada interrompida não apareceria nessa conta
  const strayWorks = await pool.query(
    `SELECT string_agg(title, ', ' ORDER BY title) AS titles FROM works
     WHERE id::text NOT LIKE '5eed%' HAVING count(*) > 0`,
  )
  await pool.end()
  if (strayWorks.rowCount > 0) {
    stop(`há obras fora do seed (${strayWorks.rows[0].titles}): sobra de uma ` +
      'rodada interrompida? Apague antes de rodar as baterias; se são obras suas, use o outro banco')
  }
  if (seed.rowCount === 0) {
    stop('o seed não está aplicado. Rode (na raiz): docker exec -i ' +
      `${PG_CONTAINER} psql -U studyflow -d studyflow -v ON_ERROR_STOP=1 < backend/seeds/dev_seed.sql`)
  }
  if (!seed.rows[0].today) {
    stop('o seed não é de hoje: os registros "de hoje" viraram "ontem" e baterias ' +
      'falham sem bug. Refaça o seed (unseed + seed, comandos no README)')
  }
}

// ---- execução
const results = []
// "N de M" da própria bateria; as de layout antigas não imprimem: aí conta
// as linhas OK / FALHOU (uma por medição)
function summary(output) {
  const lines = output.trim().split('\n')
  const total = lines.filter((l) => /\d+ de \d+/.test(l)).at(-1)?.trim()
  if (total) return total
  const ok = lines.filter((l) => /^OK\s/.test(l)).length
  const failed = lines.filter((l) => /^FALH(OU|A)\b/.test(l)).length
  return ok + failed > 0 ? `${ok} de ${ok + failed} (linhas OK/FALHOU)` : ''
}
function runSql(file) {
  // Cada arquivo numa transação desfeita: nada do caso sobra no banco
  let sql = readFileSync(join(TESTS, 'banco', file), 'utf8')
  if (!/^BEGIN;/m.test(sql)) sql = `BEGIN;\n${sql}\nROLLBACK;\n`
  const user = new URL(process.env.DATABASE_URL)
  return spawnSync('docker', ['exec', '-i', PG_CONTAINER, 'psql', '-U',
    decodeURIComponent(user.username), '-d', user.pathname.slice(1), '-v', 'ON_ERROR_STOP=1', '-X'],
  { input: sql, encoding: 'utf8' })
}

// Falha de CONEXÃO (a rede local piscou com os servidores de pé) ganha UMA repetição; a REAL nunca (tests/falhas.mjs).
// Toda falha grava o log inteiro em tests/out/falhas/ (fora do git), com o estado das portas do app e do backend
const MIN_LAYOUT_GB = 2
const appPort = Number(new URL(APP).port || 80)
const backendPort = Number(process.env.BACKEND_PORT ?? (appPort === 5174 ? 3334 : 3333))
const PORTS = [appPort, backendPort]
const FAIL_DIR = join(TESTS, 'out', 'falhas')
let repeatsInRound = 0
function netSnapshot() {
  if (process.platform !== 'win32') return { listeners: Object.fromEntries(PORTS.map((p) => [p, null])), timeWait: {} }
  return parseNetstat(spawnSync('netstat', ['-ano'], { encoding: 'utf8' }).stdout ?? '', PORTS)
}
function startTimes(pids) {
  const ids = [...new Set(pids.filter(Boolean))]
  if (process.platform !== 'win32' || ids.length === 0) return {}
  const r = spawnSync('powershell', ['-NoProfile', '-Command',
    `Get-Process -Id ${ids.join(',')} -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Id) $($_.StartTime.ToString('o'))" }`],
  { encoding: 'utf8' })
  return Object.fromEntries((r.stdout ?? '').trim().split('\n').filter(Boolean).map((l) => l.trim().split(' ')))
}
async function healthy() {
  try {
    return (await fetch(`${API}/health`, { signal: AbortSignal.timeout(3000) })).ok
  } catch {
    return false
  }
}
function writeFailureLog({ group, name, attempt, cls, output, before, after, health, freeGb }) {
  mkdirSync(FAIL_DIR, { recursive: true })
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
  const safe = (text) => text.replace(/[^\w.-]+/g, '_')
  const file = join(FAIL_DIR, `${stamp}-${safe(group)}-${safe(name)}-t${attempt}.log`)
  const times = startTimes([...Object.values(before.listeners), ...Object.values(after.listeners)])
  const port = (p) => `${p}: PID ${before.listeners[p] ?? '—'} (início ${times[before.listeners[p]] ?? '?'}) → depois ${after.listeners[p] ?? '—'}`
  writeFileSync(file, [
    `bateria: ${group}/${name}   tentativa: ${attempt}`,
    `classe: ${cls.kind} (${maskSecrets(cls.reason)})`,
    `hora: ${new Date().toISOString()}`,
    `memória livre antes: ${freeGb} GB; depois: ${(freemem() / 1024 ** 3).toFixed(2)} GB`,
    `portas: ${PORTS.map(port).join('; ')}`,
    `TIME_WAIT por porta (antes → depois): ${PORTS.map((p) => `${p}: ${before.timeWait[p] ?? '?'} → ${after.timeWait[p] ?? '?'}`).join('; ')}`,
    `saúde depois: ${health ? 'respondeu' : 'NÃO respondeu'}`,
    '--- saída inteira ---',
    maskSecrets(output),
  ].join('\n'))
  return file
}

for (const group of chosen) {
  console.log(`\n== ${group}`)
  for (const entry of groups[group]) {
    const [file, ...args] = [].concat(entry)
    const name = nameOf(entry)
    if (only && (exact ? name !== only : !file.includes(only))) continue
    let attempt = 1
    let outcome = null
    while (outcome === null) {
      const freeGb = (freemem() / 1024 ** 3).toFixed(2)
      // Bateria de layout longa não roda com pouca memória: o navegador e o Vite passam a estourar tempo
      if (group === 'layout' && freemem() < MIN_LAYOUT_GB * 1024 ** 3) {
        console.log(`FALHOU ${name.padEnd(26)} NÃO RODOU: memória livre ${freeGb} GB, abaixo de ${MIN_LAYOUT_GB} GB`)
        outcome = 'FALHOU'
        break
      }
      const before = netSnapshot()
      const started = Date.now()
      const r = group === 'banco'
        ? runSql(file)
        : spawnSync(process.execPath, [join(TESTS, group, file), ...args],
            { cwd: TESTS, encoding: 'utf8', env: process.env })
      const output = `${r.stdout ?? ''}${r.stderr ?? ''}`
      const total = summary(output)
      const [ok, of] = (total.match(/(\d+) de (\d+)/) ?? []).slice(1).map(Number)
      // Passa só com saída 0 E "N de N" com N > 0: bateria que não achou o
      // que medir (0 de 0) ou que terminou sem resumo é falha
      const passed = r.status === 0 && of > 0 && ok === of
      const seconds = ((Date.now() - started) / 1000).toFixed(0)
      if (passed) {
        const again = attempt > 1
        console.log(`OK     ${name.padEnd(26)} ${total}  ${seconds}s${again ? '  [OK na repetição (conexão)]' : ''}`)
        outcome = again ? 'OK na repetição (conexão)' : 'OK'
        break
      }
      const after = netSnapshot()
      const health = await healthy()
      const cls = classifyFailure({ output, pidsBefore: before.listeners, pidsAfter: after.listeners, healthAfter: health })
      const log = writeFailureLog({ group, name, attempt, cls, output, before, after, health, freeGb })
      console.log(`FALHOU ${name.padEnd(26)} ${total || '(sem resumo)'}  ${seconds}s  [${cls.kind}]`)
      console.log(`         memória livre antes da bateria: ${freeGb} GB`)
      console.log(`         classe ${cls.kind}: ${maskSecrets(cls.reason).slice(0, 180)}`)
      console.log(`         log inteiro: ${relative(TESTS, log)}`)
      // O bloco "DIAGNÓSTICO …" (tests/diagnostico.mjs) inteiro: o cabeçalho e as linhas recuadas que o seguem
      const lines = output.split('\n')
      const start = lines.findIndex((l) => l.startsWith('DIAGNÓSTICO'))
      let end = start
      while (start >= 0 && end + 1 < lines.length && /^ {2}\S/.test(lines[end + 1])) end++
      const diagnostic = start >= 0 ? lines.slice(start, end + 1) : []
      const rest = lines.filter((l, i) => !(i >= start && i <= end && start >= 0))
      console.log(maskSecrets(rest.filter((l) => /FALH|Error|erro/i.test(l)).slice(0, 8).map((l) => `         ${l}`).join('\n')))
      if (diagnostic.length > 0) console.log(maskSecrets(diagnostic.map((l) => `         ${l}`).join('\n')))
      if (nextStep(cls.kind, attempt) === 'repetir') {
        repeatsInRound += 1
        console.log('         repetindo UMA vez (falha de conexão)')
        attempt += 1
        continue
      }
      outcome = 'FALHOU'
    }
    results.push({ name: `${group}/${name}`, passed: outcome !== 'FALHOU', repeats: attempt - 1 })
  }
}
const failed = results.filter((r) => !r.passed)
console.log(`\n${results.length - failed.length} de ${results.length} baterias passaram`)
const repeated = results.filter((r) => r.repeats > 0)
if (repeated.length) {
  console.log(`repetidas por conexão: ${repeated.length} (${repeated.map((r) => `${r.name}: ${r.passed ? 'OK na repetição' : 'falhou de novo'}`).join('; ')})`)
}
const warning = roundWarning(repeatsInRound)
if (warning) console.log(warning)
if (failed.length) console.log(`falharam: ${failed.map((r) => r.name).join(', ')}`)
process.exitCode = failed.length ? 1 : 0
