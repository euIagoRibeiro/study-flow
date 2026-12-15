// Regressão da API em volta de uma migration (substitui os regress-* de cada
// etapa): fotografa os GETs antes e compara depois.
// Uso: node ferramentas/api-snapshot.mjs antes
//      (aplicar a migration / mudar a API)
//      node ferramentas/api-snapshot.mjs depois [--ignorar=campo1,campo2]
// --ignorar: campos novos que a mudança acrescentou de propósito (ex.:
// --ignorar=tracksWorkout,workout na A3b). "rota:campo" ignora só naquela rota
// (ex.: --ignorar=time-entries:selections, sem tocar no selections de executions).
// --painel: as 8 rotas do Painel, comparadas byte a byte (ver painelSnapshot, no fim).
// Rodar o "depois" LOGO depois da
// mudança: bateria que restaura dado pelo fluxo real devolve id novo
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { API, out } from '../config.mjs'
import { apiFetch } from '../sessao.mjs'

const label = process.argv[2]
if (!['antes', 'depois'].includes(label)) {
  throw new Error('uso: api-snapshot.mjs antes|depois [--ignorar=a,b] [--painel]')
}
if (process.argv.includes('--painel')) {
  if (process.argv.some((a) => a.startsWith('--ignorar='))) throw new Error('--painel compara tudo: sem --ignorar')
  await painelSnapshot(label)
  process.exit()
}
const ignored = (process.argv.find((a) => a.startsWith('--ignorar=')) ?? '')
  .replace('--ignorar=', '')
  .split(',')
  .filter(Boolean)
const endpoints = ['tasks', 'tags', 'executions', 'time-entries', 'measures', 'exercises']
for (const field of ignored) {
  const [route] = field.split(':')
  if (field.includes(':') && !endpoints.includes(route)) throw new Error(`rota desconhecida em --ignorar: ${field}`)
}
const skip = (name, key) => ignored.includes(key) || ignored.includes(`${name}:${key}`)
const strip = (name) => (item) =>
  Object.fromEntries(Object.entries(item).filter(([key]) => !skip(name, key)))
// Por id: empate no campo de ordenação da API não tem ordem garantida
const byId = (name, list) => [...list].map(strip(name)).sort((a, b) => (a.id < b.id ? -1 : 1))

const now = {}
for (const name of endpoints) {
  const res = await apiFetch(`${API}/${name}`)
  if (!res.ok) throw new Error(`GET /${name}: ${res.status}`)
  now[name] = await res.json()
}
writeFileSync(out(`snapshot-${label}.json`), JSON.stringify(now, null, 2))

if (label === 'antes') {
  console.log(`foto em out/snapshot-antes.json (${endpoints.map((n) => `${n} ${now[n].length}`).join(', ')})`)
} else {
  const file = out('snapshot-antes.json')
  if (!existsSync(file)) throw new Error('falta o "antes": rode com antes primeiro')
  const before = JSON.parse(readFileSync(file, 'utf8'))
  let failed = 0
  for (const name of endpoints) {
    const a = JSON.stringify(byId(name, before[name] ?? []))
    const b = JSON.stringify(byId(name, now[name]))
    const same = a === b
    if (!same) failed++
    console.log(`${same ? 'OK    ' : 'FALHOU'} GET /${name} igual ao de antes (${now[name].length} itens)`)
  }
  // Campo ignorado por rota é campo NOVO: tem que estar em todo item do "depois" (ignorar não esconde ausência)
  const scoped = ignored.filter((f) => f.includes(':'))
  for (const field of scoped) {
    const [route, key] = field.split(':')
    const present = now[route].length > 0 && now[route].every((item) => key in item)
    if (!present) failed++
    console.log(`${present ? 'OK    ' : 'FALHOU'} GET /${route}: ${key} presente em todos os ${now[route].length} itens`)
  }
  if (ignored.length) console.log(`(campos ignorados: ${ignored.join(', ')})`)
  console.log(`\n${endpoints.length + scoped.length - failed} de ${endpoints.length + scoped.length}`)
  process.exitCode = failed ? 1 : 0
}

// --painel: as 8 rotas do Painel com períodos já passados (o "até" nunca passa da meia-noite de hoje, então a
// sessão rodando conta até ele, igual nas duas fotos) e o TEXTO da resposta comparado byte a byte, sem ordenar
// nem ignorar campo. O "depois" refaz os MESMOS pedidos gravados no "antes" (o dia pode ter virado entre os dois).
// Pedidos recusados (400/404) entram: a mensagem também é contrato. Cada rota precisa ter ao menos uma resposta
// com tempo ou quantidade, senão a foto não prova nada
async function painelSnapshot(label) {
  const file = (name) => out(`snapshot-painel-${name}.json`)
  let asked
  if (label === 'antes') asked = await painelRequests()
  else {
    if (!existsSync(file('antes'))) throw new Error('falta o "antes": rode com antes --painel primeiro')
    asked = JSON.parse(readFileSync(file('antes'), 'utf8')).map(({ path, expect }) => ({ path, expect }))
  }
  const shots = []
  for (const { path, expect } of asked) {
    const res = await apiFetch(`${API}${path}`)
    shots.push({ path, expect, status: res.status, body: await res.text() })
  }
  writeFileSync(file(label), JSON.stringify(shots, null, 2))

  const routeOf = (path) => path.split('?')[0]
  const routes = [...new Set(shots.map((s) => routeOf(s.path)))]
  const before = label === 'depois' ? JSON.parse(readFileSync(file('antes'), 'utf8')) : null
  let ok = 0
  let total = 0
  const check = (cond, text) => {
    total++
    if (cond) ok++
    console.log(`${cond ? 'OK    ' : 'FALHOU'} ${text}`)
  }
  check(routes.length === 8, `as 8 rotas do Painel foram pedidas (${routes.join(', ')})`)
  const wrong = shots.filter((s) => s.status !== s.expect)
  check(wrong.length === 0, `todo pedido com o status esperado (${shots.length} pedidos)${wrong.length ? `: ${wrong.slice(0, 3).map((s) => `${s.status} ${s.path}`).join(' | ')}` : ''}`)
  for (const route of routes) {
    const mine = shots.filter((s) => routeOf(s.path) === route)
    const withData = mine.filter((s) => s.status === 200 && /"(seconds|totalSeconds|unionSeconds|total)":[1-9]/.test(s.body))
    const refused = mine.filter((s) => s.status !== 200).length
    if (!before) {
      check(withData.length > 0, `${route}: ${mine.length} pedidos, ${withData.length} com dado, ${refused} recusados de propósito`)
      continue
    }
    const old = new Map(before.filter((s) => routeOf(s.path) === route).map((s) => [s.path, s]))
    const diff = mine.filter((s) => old.get(s.path)?.status !== s.status || old.get(s.path)?.body !== s.body)
    const first = diff[0] && { path: diff[0].path, antes: old.get(diff[0].path)?.body.slice(0, 160), depois: diff[0].body.slice(0, 160) }
    check(withData.length > 0 && diff.length === 0, first
      ? `${route}: ${diff.length} de ${mine.length} pedidos diferentes do "antes", o 1º: ${JSON.stringify(first)}`
      : `${route}: ${mine.length} pedidos iguais byte a byte (${withData.length} com dado)`)
  }
  console.log(`\n${ok} de ${total}`)
  process.exitCode = ok === total ? 0 : 1
}

// Os pedidos da foto do Painel. Datas na meia-noite de São Paulo, com -03:00 fixo (sem horário de verão desde 2019)
async function painelRequests() {
  const FUSO = 'America/Sao_Paulo'
  const NOWHERE = '00000000-0000-4000-8000-000000000000'
  const tags = (await (await apiFetch(`${API}/tags`)).json()).sort((a, b) => (a.id < b.id ? -1 : 1))
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO }).format(new Date()).split('-').map(Number)
  const at = (yy, mm, dd) => `${new Date(Date.UTC(yy, mm - 1, dd)).toISOString().slice(0, 10)}T00:00:00-03:00`
  const monday = d - ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7)
  const periods = [
    [at(y, m, d - 1), at(y, m, d)],
    [at(y, m, monday - 7), at(y, m, monday)],
    [at(y, m - 1, 1), at(y, m, 1)],
    ...(d > 1 ? [[at(y, m, 1), at(y, m, d)]] : []),
    ...(m > 1 || d > 1 ? [[at(y, 1, 1), at(y, m, d)]] : []),
  ]
  const roots = tags.filter((t) => t.level === 1)
  const phased = roots.filter((t) => t.tracksPhase)
  const leaf = tags.find((t) => t.level === 3)
  const parentOf = (tag) => tags.find((t) => t.id === tag.parentId)
  const nested = leaf ? [parentOf(parentOf(leaf)).id, leaf.parentId, leaf.id] : []
  const q = (de, ate, extra = {}) => new URLSearchParams({ de, ate, fuso: FUSO, ...extra }).toString()
  const ok = (path) => ({ path, expect: 200 })
  const list = []
  for (const [de, ate] of periods) {
    list.push(ok(`/dashboard/tempo-por-contexto?${q(de, ate)}`))
    for (const por of ['dia', 'semana', 'mes']) list.push(ok(`/dashboard/tempo-por-periodo?${q(de, ate, { por })}`))
    for (const root of roots) list.push(ok(`/dashboard/tempo-por-subtag?${q(de, ate, { contexto: root.id })}`))
    for (const root of phased) list.push(ok(`/dashboard/tempo-por-fase?${q(de, ate, { contexto: root.id })}`))
    for (const tag of tags) list.push(ok(`/dashboard/tempo-por-tags?${q(de, ate, { tags: tag.id })}`))
    list.push(ok(`/dashboard/tempo-por-tags?${q(de, ate, { tags: tags.slice(0, 5).map((t) => t.id).join(',') })}`))
    if (nested.length) list.push(ok(`/dashboard/tempo-por-tags?${q(de, ate, { tags: nested.join(',') })}`))
    list.push(ok(`/dashboard/medidas?${q(de, ate)}`))
    list.push(ok(`/dashboard/medidas-por-contexto?${q(de, ate)}`))
    list.push(ok(`/dashboard/tempo-por-selecao?${q(de, ate)}`))
    for (const root of roots) list.push(ok(`/dashboard/tempo-por-selecao?${q(de, ate, { tag: root.id })}`))
  }
  const [de, ate] = periods[1]
  const level2 = tags.find((t) => t.level === 2)
  const flat = roots.find((t) => !t.tracksPhase)
  const refused = (path, expect = 400) => list.push({ path, expect })
  refused('/dashboard/tempo-por-contexto')
  refused(`/dashboard/tempo-por-contexto?${q(de, ate, { fuso: 'Marte/Base' })}`)
  refused(`/dashboard/tempo-por-contexto?${q(ate, de)}`)
  refused(`/dashboard/tempo-por-contexto?${q(at(y - 2, m, 1), ate)}`)
  refused(`/dashboard/tempo-por-subtag?${q(de, ate, { contexto: level2.id })}`)
  refused(`/dashboard/tempo-por-subtag?${q(de, ate, { contexto: NOWHERE })}`, 404)
  refused(`/dashboard/tempo-por-subtag?${q(de, ate, { contexto: 'abc' })}`)
  refused(`/dashboard/tempo-por-fase?${q(de, ate, { contexto: flat.id })}`)
  refused(`/dashboard/tempo-por-periodo?${q(de, ate, { por: 'hora' })}`)
  refused(`/dashboard/tempo-por-tags?${q(de, ate, { tags: `${level2.id},${level2.id}` })}`)
  refused(`/dashboard/tempo-por-tags?${q(de, ate, { tags: tags.slice(0, 6).map((t) => t.id).join(',') })}`)
  refused(`/dashboard/tempo-por-tags?${q(de, ate, { tags: NOWHERE })}`, 404)
  refused(`/dashboard/tempo-por-tags?${q(de, ate, { tags: '' })}`)
  refused(`/dashboard/medidas?${new URLSearchParams({ de, ate })}`)
  refused(`/dashboard/tempo-por-selecao?${q(de, ate, { tag: 'abc' })}`)
  refused(`/dashboard/tempo-por-selecao?${q(de, ate, { tag: NOWHERE })}`, 404)
  return list
}
