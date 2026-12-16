// Unidade: a classificação das falhas das baterias (tests/falhas.mjs). Nas saídas de CONEXÃO, as linhas de rede do
// DIAGNÓSTICO são as REAIS das rodadas (só "localhost" trocado pelo endereço de hoje); a 1ª linha FALHOU de alguns blocos
// foi resumida; o único texto inventado é o ENOBUFS do Node (sem amostra real). Os casos REAIS incluem os parecidos que não
// podem virar CONEXÃO: o texto fora do DIAGNÓSTICO, o ECONNREFUSED esperado pela host-test, servidor trocado ou caído,
// a saúde que não volta, o 400 injetado, o 502 só no texto do console. Também: uma repetição só, só para CONEXÃO; o aviso
// de 3 repetições; o mascaramento de segredos; a leitura do netstat. Sem banco, API nem navegador.
// Uso (raiz de tests/): node unidade/falhas-classificacao.mjs
import { classifyFailure, maskSecrets, networkSignal, nextStep, parseNetstat, roundWarning } from '../falhas.mjs'

const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const SAME = { 5173: 23204, 3333: 5076 }
const kind = (output, over = {}) => classifyFailure({ output, pidsBefore: SAME, pidsAfter: SAME, healthAfter: true, ...over })
const isConexao = (name, output, over) => { const c = kind(output, over); check(`CONEXÃO: ${name}`, c.kind === 'CONEXÃO', c.reason) }
const isReal = (name, output, over) => { const c = kind(output, over); check(`REAL: ${name}`, c.kind === 'REAL', c.reason) }

// ---------- saídas reais (blocos DIAGNÓSTICO das rodadas)
const CALENDARIO_0612 = `FALHOU light 375 (calendário aberto): botões de mês (0)
DIAGNÓSTICO da falha "FALHOU light 375 (calendário aberto): botões de mês (0)" às 2026-12-06T00:25:40.052Z: memória livre 3.10 GB
  -11006ms 2026-12-06T00:25:29.043Z GET http://127.0.0.1:5173/api/executions 304 em 49ms
  -11005ms 2026-12-06T00:25:29.044Z GET http://127.0.0.1:5173/api/time-entries 304 em 35ms
  -11005ms 2026-12-06T00:25:29.044Z GET http://127.0.0.1:5173/api/tags 304 em 50ms
  -11004ms 2026-12-06T00:25:29.045Z GET http://127.0.0.1:5173/api/measures 304 em 48ms
  -11004ms 2026-12-06T00:25:29.045Z GET http://127.0.0.1:5173/api/exercises 304 em 34ms
  -11004ms 2026-12-06T00:25:29.045Z GET http://127.0.0.1:5173/api/selections 304 em 49ms
  -11003ms 2026-12-06T00:25:29.046Z GET http://127.0.0.1:5173/api/works falhou (net::ERR_CONNECTION_REFUSED) em 31ms
  -10971ms 2026-12-06T00:25:29.078Z console: Failed to load resource: net::ERR_CONNECTION_REFUSED
  -10971ms 2026-12-06T00:25:29.078Z console: TypeError: Failed to fetch

931 de 932`
const O4A_2011 = `FALHOU rodou sem erro (Waiting failed: 10000ms exceeded)
DIAGNÓSTICO da falha "FALHOU rodou sem erro (Waiting failed: 10000ms exceeded)": memória livre 2.61 GB
  -13738ms GET http://127.0.0.1:5173/api/works 304 em 60ms
  -12829ms GET http://127.0.0.1:5173/api/selections/sugestao?rootTagId=b5de44c5-19ec-40ac-ba6c-4f9165a16605&tagId=e95955dd-5f20-4c94-89c3-a01689459ac4 304 em 19ms
  -11068ms POST http://127.0.0.1:5173/api/executions 400 em 4ms
  -11063ms console: Failed to load resource: the server responded with a status of 400 (Bad Request)
  -10535ms POST http://127.0.0.1:5173/api/executions 400 em 2ms
  -10533ms console: Failed to load resource: the server responded with a status of 400 (Bad Request)
  -10003ms POST http://127.0.0.1:5173/api/executions falhou (net::ERR_CONNECTION_REFUSED) em 4ms
  -9998ms console: Failed to load resource: net::ERR_CONNECTION_REFUSED

28 de 29`
const CHIPS_1412 = `FALHOU light 360: chip do Histórico não encontrado
DIAGNÓSTICO da falha "FALHOU light 360: chip do Histórico não encontrado" às 2026-12-14T23:23:42.542Z: memória livre 4.89 GB
  -11092ms 2026-12-14T23:23:31.450Z console: TypeError: Failed to fetch

781 de 782`
const VERTUDO_1412 = `FALHOU dark 640 (dia): botões "Ver tudo": 0 (esperado 1)
DIAGNÓSTICO da falha "FALHOU dark 640 (dia): botões" às 2026-12-14T23:25:04.105Z: memória livre 4.88 GB
  -10898ms 2026-12-14T23:24:53.207Z console: Failed to load resource: net::ERR_CONNECTION_REFUSED

449 de 450`
const MEDIDAS_2011 = `FALHOU rodou sem erro (Cannot read properties of null (reading 'click'))
DIAGNÓSTICO da falha "FALHOU rodou sem erro (Cannot read properties of null (reading 'click'))": memória livre 2.35 GB
  -7331ms GET http://127.0.0.1:5173/api/executions 304 em 63ms
  -7331ms GET http://127.0.0.1:5173/api/time-entries 502 em 40ms
  -7330ms GET http://127.0.0.1:5173/api/tags 304 em 53ms
  -7291ms console: Failed to load resource: the server responded with a status of 502 (Bad Gateway)
  -7289ms console: ApiError: GET /time-entries falhou com status 502

17 de 18`
const SELECAO_1012 = `FALHOU registrar, fechado com 1 escolhida de nome longo, 375px: os 3 menus existem (0)
FALHOU checagens feitas: 647, esperado ao menos 652 (647)
DIAGNÓSTICO da falha "FALHOU registrar, fechado com 1 escolhida de nome longo, 375px: os 3 menus existem (0)" às 2026-12-10T21:15:43.293Z: memória livre 2.83 GB
  -574ms 2026-12-10T21:15:42.719Z console: TypeError: Failed to fetch

646 de 648`
// Formato antigo, sem a hora ISO (antes de 21/11)
const SESSAO_EXCLUIR_2011 = `DIAGNÓSTICO da falha "FALHOU rodou sem erro": memória livre 3.12 GB
  -1752ms GET http://127.0.0.1:5173/api/works 304 em 46ms
  -965ms navegou: http://127.0.0.1:5173/
  -914ms console: Failed to load resource: net::ERR_CONNECTION_REFUSED`
// Node (shots, 06/12): a instância ainda não escutava em NENHUM dos dois endereços
const FETCH_FAILED_0612 = `TypeError: fetch failed
    at node:internal/deps/undici/undici:14900:13
    at async sessionCookie (file:///C:/Users/Iago/codigos/study-flow/tests/sessao.mjs:17:15) {
  [cause]: AggregateError [ECONNREFUSED]:
      Error: connect ECONNREFUSED ::1:5174
        code: 'ECONNREFUSED',
      Error: connect ECONNREFUSED 127.0.0.1:5174
        code: 'ECONNREFUSED',`
// dias-tag-layout de 15/12: as linhas de rede são as REAIS das duas quedas (a 1ª linha FALHOU e o cabeçalho, também reais);
// na 2ª o DIAGNÓSTICO só tinha o console, na 1ª o pedido vem sozinho aqui (sem o "Failed to fetch" que o acompanhava)
const DIAS_1512_CONSOLE = `FALHOU exceção: Waiting failed: 10000ms exceeded
DIAGNÓSTICO da falha "FALHOU exceção: Waiting failed: 10000ms exceeded" às 2026-12-15T20:05:05.069Z: memória livre 3.20 GB
  -11019ms 2026-12-15T20:04:54.050Z navegou: http://127.0.0.1:5173/painel?periodo=semana&inicio=2025-06-02
  -10972ms 2026-12-15T20:04:54.097Z console: Failed to load resource: net::ERR_NO_BUFFER_SPACE

279 de 280`
const DIAS_1512_PEDIDO = `FALHOU exceção: Waiting failed: 10000ms exceeded
DIAGNÓSTICO da falha "FALHOU exceção: Waiting failed: 10000ms exceeded" às 2026-12-15T20:03:10.168Z: memória livre 3.38 GB
  -10839ms 2026-12-15T20:02:59.329Z GET http://127.0.0.1:5173/api/selections falhou (net::ERR_NO_BUFFER_SPACE) em 32ms

0 de 1`
// INVENTADO no formato do Node (o "fetch failed" do undici com a causa do connect), SEM amostra real: nenhuma bateria
// registrou um ENOBUFS do lado do Node até 15/12
const FETCH_ENOBUFS = `TypeError: fetch failed
    at node:internal/deps/undici/undici:13510:13
  [cause]: Error: connect ENOBUFS 127.0.0.1:5173 - Local (undefined:undefined)
      errno: -4060,
      code: 'ENOBUFS',
      syscall: 'connect',
      address: '127.0.0.1',
      port: 5173`

isConexao('historico-calendario-layout 06/12: 6 de 7 GETs com 304 e 1 recusado em 31 ms', CALENDARIO_0612)
isConexao('o4a-registrar 20/11: dois 400 injetados e depois o POST recusado em 4 ms', O4A_2011)
isConexao('chips-alvo 14/12: "Failed to fetch" no console', CHIPS_1412)
isConexao('ver-tudo-layout 14/12: ERR_CONNECTION_REFUSED no console', VERTUDO_1412)
isConexao('medidas-painel 20/11: pedido com 502 do proxy', MEDIDAS_2011)
isConexao('selecao-menu-layout 10/12: "Failed to fetch"', SELECAO_1012)
isConexao('sessao-excluir-layout 20/11: formato antigo do DIAGNÓSTICO, sem a hora', SESSAO_EXCLUIR_2011)
isConexao('fetch failed do Node com ECONNREFUSED, servidores de pé antes e depois', FETCH_FAILED_0612, { pidsBefore: { 5174: 9001, 3334: 9002 }, pidsAfter: { 5174: 9001, 3334: 9002 } })
isConexao('navegação recusada (exceção do page.goto, fora do DIAGNÓSTICO)', 'FALHOU exceção: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:5173/historico')
isConexao('ERR_EMPTY_RESPONSE num pedido', '  -1409ms 2026-11-21T01:00:58.609Z GET http://127.0.0.1:5199/api/tasks falhou (net::ERR_EMPTY_RESPONSE) em 19ms')
isConexao('ERR_ADDRESS_IN_USE num pedido (porta local esgotada)', '  -31ms 2026-12-15T10:00:00.000Z GET http://127.0.0.1:5173/api/tags falhou (net::ERR_ADDRESS_IN_USE) em 2ms')
isConexao('dias-tag-layout 15/12 (2ª queda): só ERR_NO_BUFFER_SPACE no console', DIAS_1512_CONSOLE)
isConexao('dias-tag-layout 15/12 (1ª queda): só o pedido com ERR_NO_BUFFER_SPACE', DIAS_1512_PEDIDO)
isConexao('fetch failed do Node com ENOBUFS (texto inventado)', FETCH_ENOBUFS)
isConexao('navegação com ERR_NO_BUFFER_SPACE (exceção do page.goto)', 'FALHOU exceção: net::ERR_NO_BUFFER_SPACE at http://127.0.0.1:5173/painel')

// ---------- REAL, inclusive os parecidos
isReal('o mesmo fetch failed de 06/12, sem ninguém escutando antes (instância não pronta)', FETCH_FAILED_0612, { pidsBefore: { 5174: null, 3334: null }, pidsAfter: { 5174: null, 3334: null } })
isReal('erro de conexão com o servidor trocado (PID novo: o nodemon reiniciou)', CALENDARIO_0612, { pidsAfter: { 5173: 23204, 3333: 7777 } })
isReal('erro de conexão com o servidor caído depois (sem PID)', CHIPS_1412, { pidsAfter: { 5173: null, 3333: 5076 } })
isReal('erro de conexão e a saúde não respondeu depois', VERTUDO_1412, { healthAfter: false })
isReal('erro de conexão sem PIDs conhecidos (netstat não medido)', CALENDARIO_0612, { pidsBefore: {}, pidsAfter: {} })
isReal('"elemento não achado" sem nada de rede', `FALHOU rodou sem erro (Cannot read properties of null (reading 'click'))
DIAGNÓSTICO da falha "FALHOU rodou sem erro (Cannot read properties of null (reading 'click'))": memória livre 2.35 GB
  -7331ms GET http://127.0.0.1:5173/api/executions 304 em 63ms

17 de 18`)
isReal('só 400 injetados (a recusa do servidor é resposta, não conexão)', `DIAGNÓSTICO da falha "FALHOU": memória livre 2.61 GB
  -11068ms POST http://127.0.0.1:5173/api/executions 400 em 4ms
  -11063ms console: Failed to load resource: the server responded with a status of 400 (Bad Request) `)
isReal('502 só no texto do console, sem linha de pedido', `DIAGNÓSTICO da falha "FALHOU": memória livre 2.35 GB
  -7291ms console: Failed to load resource: the server responded with a status of 502 (Bad Gateway) `)
isReal('host-test: o ECONNREFUSED ESPERADO numa checagem', `OK     sem HOST: 127.0.0.1 responde
FALHOU sem HOST: IP da rede (10.0.0.9) recusa (200)
OK     backend de teste encerrado (porta livre)
4 de 5`)
isReal('"Failed to fetch" no nome de uma checagem, fora do DIAGNÓSTICO', 'FALHOU a falha mostra "Tente de novo" e não "TypeError: Failed to fetch" (TypeError: Failed to fetch)\n36 de 37')
isReal('"net::ERR_CONNECTION_REFUSED" citado numa checagem, sem "at http"', 'FALHOU o aviso não diz net::ERR_CONNECTION_REFUSED (net::ERR_CONNECTION_REFUSED)')
isReal('fetch failed sem causa de conexão (tempo de cabeçalho)', 'TypeError: fetch failed\n  [cause]: HeadersTimeoutError: Headers Timeout Error\n    code: \'UND_ERR_HEADERS_TIMEOUT\'')
isReal('tempo de navegação esgotado (memória baixa, não conexão)', `FALHOU bateria sem erro inesperado: Navigation timeout of 10000 ms exceeded (TimeoutError: Navigation timeout of 10000 ms exceeded)
DIAGNÓSTICO da falha "FALHOU bateria sem erro inesperado: Navigation timeout of 10000 ms exceeded": memória livre 1.34 GB
  -10051ms 2026-12-10T22:28:04.248Z navegou: http://127.0.0.1:5173/historico `)
isReal('host-test antiga: "backend não subiu" (espera fixa, não conexão)', 'FALHOU bateria sem erro inesperado: backend não subiu:  ()\n0 de 1')
isReal('"net::ERR_NO_BUFFER_SPACE" citado numa checagem, fora do DIAGNÓSTICO', 'FALHOU o aviso cita net::ERR_NO_BUFFER_SPACE (net::ERR_NO_BUFFER_SPACE)\n12 de 13')
isReal('ERR_NO_BUFFER_SPACE com o servidor trocado (PID novo)', DIAS_1512_CONSOLE, { pidsAfter: { 5173: 23204, 3333: 7777 } })
isReal('ERR_NO_BUFFER_SPACE e a saúde não respondeu depois', DIAS_1512_CONSOLE, { healthAfter: false })
isReal('ENOBUFS citado numa checagem, sem "TypeError: fetch failed"', 'FALHOU a mensagem não traz o código ENOBUFS (ENOBUFS)\n3 de 4')
check('networkSignal devolve a linha que mostrou a conexão', networkSignal(CALENDARIO_0612)?.includes('falhou (net::ERR_CONNECTION_REFUSED)'), networkSignal(CALENDARIO_0612))
check('networkSignal devolve a linha do ERR_NO_BUFFER_SPACE', networkSignal(DIAS_1512_CONSOLE) === '-10972ms 2026-12-15T20:04:54.097Z console: Failed to load resource: net::ERR_NO_BUFFER_SPACE', networkSignal(DIAS_1512_CONSOLE))

// ---------- uma repetição só, só para CONEXÃO
check('CONEXÃO na 1ª tentativa: repetir', nextStep('CONEXÃO', 1) === 'repetir')
check('CONEXÃO de novo na 2ª: falhou (duas seguidas viram FALHOU)', nextStep('CONEXÃO', 2) === 'falhou')
check('REAL na 1ª tentativa: falhou, sem repetir', nextStep('REAL', 1) === 'falhou')
check('REAL na 2ª tentativa: falhou', nextStep('REAL', 2) === 'falhou')

// ---------- o aviso do resumo
check('2 repetições na rodada: sem aviso', roundWarning(2) === null, String(roundWarning(2)))
check('3 repetições na rodada: o aviso', roundWarning(3) === 'ATENÇÃO: 3 repetições por conexão nesta rodada', String(roundWarning(3)))
check('7 repetições: o aviso com o número', roundWarning(7) === 'ATENÇÃO: 7 repetições por conexão nesta rodada', String(roundWarning(7)))

// ---------- segredos (todos INVENTADOS)
const masked = maskSecrets("DATABASE_URL=postgres://usuario:senha-inventada@10.0.0.9:6543/banco?x=1 cookie sf_session=123.abcDEF_-x; AUTH_PASSWORD_HASH=$argon2id$v=19$inventado TEST_PASSWORD=inventada SESSION_SECRET=inventado")
check('máscara: URL de banco, cookie e segredos somem', !/senha-inventada|10\.0\.0\.9|abcDEF|argon2id|inventad/.test(masked), masked)
check('máscara: os nomes ficam para saber o que era', /sf_session=\[oculto\]/.test(masked) && /AUTH_PASSWORD_HASH=\[oculto\]/.test(masked) && /TEST_PASSWORD=\[oculto\]/.test(masked), masked)
check('máscara: texto comum não muda', maskSecrets('OK     historico-dia.mjs 55 de 55') === 'OK     historico-dia.mjs 55 de 55')

// ---------- netstat
const NETSTAT = `
Conexões ativas

  Proto  Endereço local          Endereço externo       Estado         PID
  TCP    127.0.0.1:3333         0.0.0.0:0              LISTENING       5076
  TCP    127.0.0.1:5173         0.0.0.0:0              LISTENING       23204
  TCP    127.0.0.1:5173         127.0.0.1:61001        TIME_WAIT       0
  TCP    127.0.0.1:61002        127.0.0.1:3333         TIME_WAIT       0
  TCP    127.0.0.1:61003        127.0.0.1:3333         TIME_WAIT       0
  TCP    127.0.0.1:61004        127.0.0.1:5432         TIME_WAIT       0
  TCP    [::1]:5174             [::]:0                 LISTENING       9001
`
const ns = parseNetstat(NETSTAT, [5173, 3333])
check('netstat: os PIDs que escutam nas portas pedidas', ns.listeners[5173] === 23204 && ns.listeners[3333] === 5076, JSON.stringify(ns.listeners))
check('netstat: TIME_WAIT por porta (só as pedidas)', ns.timeWait[5173] === 1 && ns.timeWait[3333] === 2, JSON.stringify(ns.timeWait))
check('netstat: porta sem ninguém escutando fica null', parseNetstat(NETSTAT, [5174, 3334]).listeners[3334] === null)
check('netstat: escuta em IPv6 também conta', parseNetstat(NETSTAT, [5174]).listeners[5174] === 9001)

const ok = results.filter(Boolean).length
console.log(`\n${ok} de ${results.length}`)
process.exitCode = ok === results.length && ok > 0 ? 0 : 1
