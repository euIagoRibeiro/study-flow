// Unidade: a seção "Dias por tag" do Painel (frontend/src/tagDays.ts, módulo sem import de valor). O intervalo ("14 dez",
// "2 a 14 dez", "28 dez a 3 jan"), "1 dia" × "N dias", as linhas (sem contexto, os contextos; com contexto, as subtags dele
// com o caminho a partir dele), a arquivada, a ordem da API mantida, a tag desconhecida de fora e a linha do contexto.
// Sem banco, API, seed nem navegador. Uso (raiz de tests/): node unidade/dias-tag.mjs
import { contextLine, dayRange, dayRows, daysLabel, LONG_RANGE, rangeParts } from '../../frontend/src/tagDays.ts'

const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `obtido ${JSON.stringify(got)}, esperado ${JSON.stringify(want)}`)

// Intervalo e dias
same('um dia só', dayRange('2026-12-14', '2026-12-14'), '14 dez')
same('mesmo mês', dayRange('2026-12-02', '2026-12-14'), '2 a 14 dez')
same('meses diferentes', dayRange('2026-11-28', '2026-12-03'), '28 nov a 3 dez')
same('virada de ano', dayRange('2025-12-28', '2026-01-03'), '28 dez a 3 jan')
same('dia 1 sem ordinal', dayRange('2026-01-01', '2026-01-31'), '1 a 31 jan')
same('ano inteiro', dayRange('2026-01-01', '2026-12-31'), '1 jan a 31 dez')
same('mesmo dia e mês em anos diferentes não é "um dia só"', dayRange('2025-12-15', '2026-12-15'), '15 dez a 15 dez')
// O ponto de quebra (só os de 13 caracteres ou mais, no " a "): quem decide se quebra é a largura
same('o limite é 13 caracteres', LONG_RANGE, 13)
same('intervalo curto: uma parte', rangeParts('2 a 28 jun'), ['2 a 28 jun'])
same('12 caracteres: uma parte', rangeParts('1 jan a 3 f.'), ['1 jan a 3 f.'])
same('13 caracteres: quebra no " a "', rangeParts('1 jan a 3 fev'), ['1 jan a', '3 fev'])
same('ano: quebra no " a "', rangeParts('1 jan a 31 dez'), ['1 jan a', '31 dez'])
same('pior caso: quebra no " a "', rangeParts('28 fev a 30 nov'), ['28 fev a', '30 nov'])
same('um dia só (sem " a "): uma parte', rangeParts('14 dez'), ['14 dez'])
same('1 dia no singular', daysLabel(1), '1 dia')
same('plural', daysLabel(12), '12 dias')

// Linhas
const tag = (id, name, parentId, level, active = true) => ({ id, name, parentId, level, active, tracksPhase: false, tracksWorkout: false })
const TAGS = [
  tag('V', 'Vestibular', null, 1), tag('M', 'Matemática', 'V', 2), tag('Al', 'Álgebra', 'M', 3), tag('R', 'Redação', 'V', 2),
  tag('I', 'Idiomas', null, 1), tag('E', 'Inglês', 'I', 2), tag('X', 'Antiga', null, 1, false),
]
const item = (tagId, days, firstDay, lastDay, seconds) => ({ tagId, days, firstDay, lastDay, seconds })
// Na ordem da API: dias, tempo, nome
const ITEMS = [
  item('V', 9, '2026-12-01', '2026-12-14', 40000), item('M', 7, '2026-12-01', '2026-12-13', 30000), item('I', 5, '2026-12-02', '2026-12-14', 20000),
  item('Al', 4, '2026-12-03', '2026-12-10', 9000), item('E', 3, '2026-12-02', '2026-12-04', 8000), item('X', 1, '2026-12-05', '2026-12-05', 600),
  item('R', 1, '2026-12-06', '2026-12-06', 500), item('NOVA', 2, '2026-12-01', '2026-12-02', 100),
]
const roots = dayRows(ITEMS, TAGS, null)
same('sem contexto: só os contextos, na ordem da API (tag desconhecida de fora)', roots.map((r) => r.key), ['V', 'I', 'X'])
same('sem contexto: o nome é o do contexto e abre o contexto', roots.map((r) => [r.name, r.opens]), [['Vestibular', true], ['Idiomas', true], ['Antiga', true]])
same('a arquivada vem marcada', roots.map((r) => r.archived), [false, false, true])
same('dias, intervalo e tempo da linha', [roots[0].days, roots[0].range, roots[0].seconds], ['9 dias', '1 a 14 dez', 40000])
same('a linha de 1 dia', [roots[2].days, roots[2].range], ['1 dia', '5 dez'])
const inV = dayRows(ITEMS, TAGS, 'V')
same('com contexto: as subtags dele (níveis 2 e 3), sem o próprio contexto, na ordem da API', inV.map((r) => r.key), ['M', 'Al', 'R'])
same('com contexto: o caminho a partir do contexto', inV.map((r) => r.name), ['Matemática', 'Matemática › Álgebra', 'Redação'])
same('com contexto: as subtags não abrem nada', inV.map((r) => r.opens), [false, false, false])
same('outro contexto: só as subtags dele', dayRows(ITEMS, TAGS, 'I').map((r) => r.name), ['Inglês'])
same('contexto sem subtags com dias: nenhuma linha', dayRows(ITEMS, TAGS, 'X'), [])
same('lista vazia: nenhuma linha', dayRows([], TAGS, null), [])

// A linha do contexto aberto
same('linha do contexto com o total dele', contextLine('Vestibular', ITEMS[0]), 'Em Vestibular · 9 dias · 1 a 14 dez')
same('linha do contexto de 1 dia', contextLine('Antiga', ITEMS[5]), 'Em Antiga · 1 dia · 5 dez')
same('contexto sem dias: só "Em …"', contextLine('Vestibular', undefined), 'Em Vestibular')

const ok = results.filter(Boolean).length
console.log(`\n${ok} de ${results.length}`)
process.exitCode = ok === results.length && ok > 0 ? 0 : 1
