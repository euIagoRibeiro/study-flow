// Falhas das baterias: separar a falha de CONEXÃO (a rede local piscou com os servidores de pé) da falha REAL (todo o
// resto). Funções puras, sem import: o run.mjs junta os dados (saída, PIDs, saúde) e a bateria de unidade testa aqui.
// Só CONEXÃO ganha UMA repetição; REAL nunca se repete sozinha (uma falha verdadeira não pode sumir como "a intermitente").

// Linha do bloco DIAGNÓSTICO (tests/diagnostico.mjs): "  -914ms [hora ISO] texto"
const DIAG_LINE = /^\s*-\d+ms\s/
// NO_BUFFER_SPACE: o Windows sem buffer ou porta para abrir a conexão (visto com milhares de TIME_WAIT no loopback)
const NET_ERROR = /net::ERR_(CONNECTION_REFUSED|EMPTY_RESPONSE|ADDRESS_IN_USE|NO_BUFFER_SPACE)\b/
const REQUEST_502 = /\s(GET|POST|PUT|PATCH|DELETE|HEAD) \S+ 502 em \d+ms/

// O sinal de rede, com o trecho que o mostra (ou null). Só conta o que o DIAGNÓSTICO registrou de pedido e de console,
// ou o "fetch failed" do Node com a causa de conexão: o mesmo texto no nome de uma checagem não conta
export function networkSignal(output) {
  const lines = String(output ?? '').split('\n')
  for (const line of lines) {
    if (!DIAG_LINE.test(line)) continue
    if (/falhou \(net::ERR_/.test(line) && NET_ERROR.test(line)) return line.trim()
    if (/console: .*net::ERR_/.test(line) && NET_ERROR.test(line)) return line.trim()
    if (/console: TypeError: Failed to fetch/.test(line)) return line.trim()
    if (REQUEST_502.test(line)) return line.trim()
  }
  // A navegação recusada (page.goto) não passa pelo DIAGNÓSTICO (ele só registra fetch/xhr): vem como exceção do Puppeteer
  const navigation = lines.find((l) => /net::ERR_(CONNECTION_REFUSED|EMPTY_RESPONSE|ADDRESS_IN_USE|NO_BUFFER_SPACE) at https?:\/\//.test(l))
  if (navigation) return navigation.trim()
  const text = lines.join('\n')
  const fetchFailed = text.indexOf('TypeError: fetch failed')
  if (fetchFailed >= 0 && /\b(ECONNREFUSED|ECONNRESET|ENOBUFS)\b/.test(text.slice(fetchFailed, fetchFailed + 2000))) {
    return 'TypeError: fetch failed (ECONNREFUSED/ECONNRESET/ENOBUFS)'
  }
  return null
}

// pidsBefore/pidsAfter: { porta: pid | null } das portas do app e do backend; healthAfter: a saúde respondeu logo depois
export function classifyFailure({ output, pidsBefore, pidsAfter, healthAfter }) {
  const signal = networkSignal(output)
  if (!signal) return { kind: 'REAL', reason: 'sem erro de conexão no diagnóstico' }
  const ports = Object.keys(pidsBefore ?? {})
  if (ports.length === 0 || ports.some((p) => !pidsBefore[p])) {
    return { kind: 'REAL', reason: `erro de conexão, mas sem servidor escutando antes (${signal})` }
  }
  const changed = ports.filter((p) => (pidsAfter ?? {})[p] !== pidsBefore[p])
  if (changed.length > 0) {
    return { kind: 'REAL', reason: `erro de conexão com servidor trocado ou caído na porta ${changed.join(', ')} (${signal})` }
  }
  if (healthAfter !== true) return { kind: 'REAL', reason: `erro de conexão e a saúde não respondeu depois (${signal})` }
  return { kind: 'CONEXÃO', reason: signal }
}

// attempt começa em 1. Uma repetição só, e só para CONEXÃO
export function nextStep(kind, attempt) {
  return kind === 'CONEXÃO' && attempt === 1 ? 'repetir' : 'falhou'
}

// O aviso do resumo: a intermitência continua visível mesmo quando as repetições passam
export function roundWarning(repeats) {
  return repeats >= 3 ? `ATENÇÃO: ${repeats} repetições por conexão nesta rodada` : null
}

// Antes de gravar o log: URL de banco, cookie de sessão e variáveis de segredo
export function maskSecrets(text) {
  return String(text ?? '')
    .replace(/postgres(ql)?:\/\/[^\s'"`]+/gi, '[oculto]')
    .replace(/sf_session=[^;\s'"`]+/g, 'sf_session=[oculto]')
    .replace(/\b([A-Z_]*(PASSWORD|SECRET|HASH|TOKEN)[A-Z_]*)=[^\s'"`]+/g, '$1=[oculto]')
}

// Do "netstat -ano" do Windows: o PID que escuta em cada porta pedida e quantas conexões em TIME_WAIT tocam cada uma
export function parseNetstat(text, ports) {
  const listeners = Object.fromEntries(ports.map((p) => [p, null]))
  const timeWait = Object.fromEntries(ports.map((p) => [p, 0]))
  for (const line of String(text ?? '').split('\n')) {
    const cols = line.trim().split(/\s+/)
    if (cols[0] !== 'TCP' || cols.length < 5) continue
    const port = (addr) => Number(addr.slice(addr.lastIndexOf(':') + 1))
    const [, local, remote, state, pid] = cols
    if (state === 'LISTENING' && ports.includes(port(local))) listeners[port(local)] ??= Number(pid)
    if (state === 'TIME_WAIT') {
      for (const p of ports) if (port(local) === p || port(remote) === p) timeWait[p] += 1
    }
  }
  return { listeners, timeWait }
}
