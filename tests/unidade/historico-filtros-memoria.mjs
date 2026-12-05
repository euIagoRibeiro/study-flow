// Unidade: a memória dos filtros do Histórico (frontend/src/historyFilters.ts). localStorage simulado, sem banco, API,
// seed nem navegador. Leitura valida campo a campo; escrita troca só o campo que mudou; armazenamento que lança erro
// (bloqueado, cheio) nunca propaga. Uso (raiz de tests/): node unidade/historico-filtros-memoria.mjs
import { DEFAULT_HISTORY_FILTERS, readHistoryFilters, writeHistoryFilters } from '../../frontend/src/historyFilters.ts'

const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const KEY = 'studyflow:historico-filtros'

function install(mode = 'ok') {
  const data = new Map()
  const boom = () => { throw new DOMException('simulado', 'SecurityError') }
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k) => (mode === 'sem-leitura' || mode === 'bloqueado' ? boom() : data.has(k) ? data.get(k) : null),
      setItem: (k, v) => { if (mode === 'sem-escrita' || mode === 'bloqueado') boom(); data.set(k, String(v)) },
      removeItem: (k) => { if (mode === 'bloqueado') boom(); data.delete(k) },
    },
  })
  return data
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
// Leitura que lança vira resultado (e falha a checagem), em vez de derrubar a bateria sem resumo
const safeRead = () => { try { return readHistoryFilters() } catch (error) { return `lançou ${error?.name}` } }
const d = DEFAULT_HISTORY_FILTERS

let data = install()
check('sem nada guardado: os padrões (Tudo, Todas)', same(readHistoryFilters(), { period: 'all', frequency: 'all' }))

for (const period of ['all', 'today', '7d', 'month', 'year']) {
  for (const frequency of ['all', 'none', 'daily', 'weekly', 'monthly']) {
    data.set(KEY, JSON.stringify({ period, frequency }))
    if (!same(readHistoryFilters(), { period, frequency })) check(`valor válido ${period}+${frequency} volta igual`, false, JSON.stringify(readHistoryFilters()))
  }
}
check('as 25 combinações válidas voltam iguais', true)

data.set(KEY, JSON.stringify({ period: '30d', frequency: 'weekly' }))
check('período que deixou de existir é ignorado e a Frequência boa vale', same(readHistoryFilters(), { period: 'all', frequency: 'weekly' }), JSON.stringify(readHistoryFilters()))
data.set(KEY, JSON.stringify({ period: '7d', frequency: 'yearly' }))
check('frequência inválida é ignorada e o Período bom vale', same(readHistoryFilters(), { period: '7d', frequency: 'all' }), JSON.stringify(readHistoryFilters()))
data.set(KEY, JSON.stringify({ period: 7, frequency: null }))
check('tipo errado nos dois campos: os padrões', same(readHistoryFilters(), d))
for (const [name, raw] of [['JSON quebrado', '{period'], ['número', '42'], ['null', 'null'], ['texto', '"7d"'], ['lista', '["7d","weekly"]'], ['vazio', ''], ['objeto sem campos', '{}']]) {
  data.set(KEY, raw)
  check(`valor guardado "${name}": os padrões`, same(safeRead(), d), JSON.stringify(safeRead()))
}
data.set(KEY, JSON.stringify({ period: 'today', frequency: 'daily', dia: '2026-12-01' }))
check('campo extra (um dia) é ignorado na leitura', same(readHistoryFilters(), { period: 'today', frequency: 'daily' }))

// Escrita
data = install()
writeHistoryFilters({ period: '7d' })
check('escrever só o Período: a Frequência fica no padrão', same(JSON.parse(data.get(KEY)), { period: '7d', frequency: 'all' }), data.get(KEY))
writeHistoryFilters({ frequency: 'weekly' })
check('escrever só a Frequência: o Período anterior fica', same(JSON.parse(data.get(KEY)), { period: '7d', frequency: 'weekly' }), data.get(KEY))
// "duas abas": outra aba mudou a Frequência por fora; esta só troca o Período
data.set(KEY, JSON.stringify({ period: '7d', frequency: 'monthly' }))
writeHistoryFilters({ period: 'year' })
check('escrita relê o guardado: a mudança da outra aba (Frequência) não é desfeita', same(JSON.parse(data.get(KEY)), { period: 'year', frequency: 'monthly' }), data.get(KEY))
writeHistoryFilters({ period: 'all', frequency: 'all' })
check('escrever os dois padrões (Ver tudo)', same(JSON.parse(data.get(KEY)), d) && same(readHistoryFilters(), d), data.get(KEY))
data.set(KEY, JSON.stringify({ period: 'x', frequency: 'weekly' }))
writeHistoryFilters({ frequency: 'daily' })
check('escrita não propaga valor inválido que estava guardado', same(JSON.parse(data.get(KEY)), { period: 'all', frequency: 'daily' }), data.get(KEY))
check('nunca grava dia nenhum', !data.get(KEY).includes('dia') && !/\d{4}-\d{2}-\d{2}/.test(data.get(KEY)), data.get(KEY))

// Armazenamento com problema
for (const mode of ['sem-leitura', 'sem-escrita', 'bloqueado']) {
  install(mode)
  let threw = null
  let read = null
  try { read = readHistoryFilters(); writeHistoryFilters({ period: 'today' }); writeHistoryFilters({ frequency: 'daily' }) } catch (error) { threw = error }
  check(`armazenamento "${mode}": nada lança`, threw === null, String(threw))
  check(`armazenamento "${mode}": a leitura devolve os padrões`, same(read, d), JSON.stringify(read))
}
// Cheio: setItem lança, mas removeItem funciona: o valor velho sai
data = install('sem-escrita')
data.set(KEY, JSON.stringify({ period: 'year', frequency: 'weekly' }))
writeHistoryFilters({ period: 'today' })
check('armazenamento cheio: o valor velho é removido (não volta enganoso)', !data.has(KEY), String(data.get(KEY)))
// Sem localStorage nenhum (ambiente sem a API)
delete globalThis.localStorage
let threw2 = null
try { readHistoryFilters(); writeHistoryFilters({ period: '7d' }) } catch (error) { threw2 = error }
check('sem localStorage no ambiente: nada lança', threw2 === null, String(threw2))

const passed = results.filter(Boolean).length
console.log(`\n${passed} de ${results.length}`)
process.exitCode = passed === results.length && results.length > 0 ? 0 : 1
