// O proxy /api do Vite de dev reutiliza conexões (agente keepAlive no vite.config.ts). Sem o agente, ele mandava
// "Connection: close" ao backend, o "close" voltava na resposta e o Vite fechava também a conexão do cliente: duas
// conexões novas (e dois TIME_WAIT de ~2,5 min no Windows) por pedido. Confere: (1) a resposta pelo proxy não traz
// "Connection: close"; (2) o 2º pedido do cliente sai na MESMA conexão do 1º; (3) SENSÍVEL AO AMBIENTE (lê o netstat do
// Windows; margem larga): 100 pedidos em sequência deixam menos de 20 TIME_WAIT novos nas portas do Vite e do backend
// (sem o agente, ~200). Só GET /health, sem login e sem dado. Uso (em tests/): node api/proxy-keepalive-test.mjs
import { spawnSync } from 'node:child_process'
import { Agent, get } from 'node:http'
import { APP } from '../config.mjs'

const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const appPort = new URL(APP).port
const backendPort = new URL(process.env.API_PROXY_TARGET ?? 'http://127.0.0.1:3333').port
const health = `${APP}/api/health`

// Um pedido pelo agente dado: status, cabeçalho Connection e se saiu numa conexão já usada
const once = (agent) => new Promise((resolve, reject) => {
  const req = get(health, { agent }, (res) => {
    res.resume()
    res.on('end', () => resolve({ status: res.statusCode, connection: res.headers.connection ?? '', reused: req.reusedSocket }))
  })
  req.on('error', reject)
  req.setTimeout(5000, () => req.destroy(new Error('sem resposta em 5 s')))
})

// TIME_WAIT do loopback que tocam a porta do Vite ou a do backend (tuplas "local remoto")
function timeWaits() {
  const out = spawnSync('netstat', ['-ano', '-p', 'tcp'], { encoding: 'utf8' })
  if (out.status !== 0 || !out.stdout.includes('TCP')) throw new Error(`netstat não respondeu (status ${out.status})`)
  const port = (address) => address.split(':').at(-1)
  return new Set(out.stdout.split('\n').map((l) => l.trim().split(/\s+/))
    .filter((c) => c[0] === 'TCP' && c[3] === 'TIME_WAIT' && [c[1], c[2]].some((a) => [appPort, backendPort].includes(port(a))))
    .map((c) => `${c[1]} ${c[2]}`))
}

const agent = new Agent({ keepAlive: true, maxSockets: 1 })
try {
  const first = await once(agent)
  const second = await once(agent)
  check('a saúde responde pelo proxy', first.status === 200 && second.status === 200, `${first.status}, ${second.status}`)
  check('a resposta pelo proxy não traz "Connection: close"', !/close/i.test(first.connection) && !/close/i.test(second.connection),
    `"${first.connection}", "${second.connection}"`)
  check('o 2º pedido sai na mesma conexão do 1º (o Vite não fechou a do cliente)', first.reused === false && second.reused === true,
    `1º ${first.reused}, 2º ${second.reused}`)

  if (process.platform !== 'win32') {
    check('TIME_WAIT só se mede no Windows (netstat -ano)', false, process.platform)
  } else {
    const before = timeWaits()
    let ok = 0
    for (let i = 0; i < 100; i++) {
      const res = await fetch(health)
      await res.arrayBuffer()
      if (res.status === 200) ok++
    }
    const fresh = [...timeWaits()].filter((t) => !before.has(t))
    check('100 pedidos em sequência pelo proxy respondem', ok === 100, `${ok} de 100`)
    check(`100 pedidos deixam menos de 20 TIME_WAIT novos nas portas ${appPort} e ${backendPort} (sensível ao ambiente)`, fresh.length < 20,
      `${fresh.length} novos`)
  }
} catch (error) {
  check('sem exceção', false, error.message)
} finally {
  agent.destroy()
}

const passed = results.filter(Boolean).length
console.log(`\n${passed} de ${results.length}`)
process.exitCode = passed === results.length && passed > 0 ? 0 : 1
