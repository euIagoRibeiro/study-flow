// Unidade: os blocos da seção Seleções do Painel (frontend/src/selectionTime.ts, sem import de valor) a partir da
// resposta de /dashboard/tempo-por-selecao e do catálogo. "(nenhuma)", arquivadas, nomes removidos, "Vale em…",
// ordem dos blocos, cor pela ordem (outros da 6ª em diante, uma fatia só na barra), % da múltipla sobre a base,
// textos. Dados inventados. Sem banco, API, seed nem navegador. Uso (raiz de tests/): node unidade/tempo-selecao.mjs
import {
  INTRO, MULTIPLE_WARNING, NONE_NAME, OTHERS_FROM, REMOVED_OPTION, REMOVED_SELECTION, scopeLine, scopeOf,
  segmentsOf, selectionBlocks,
} from '../../frontend/src/selectionTime.ts'

const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const same = (name, got, want) =>
  check(name, JSON.stringify(got) === JSON.stringify(want), `obtido ${JSON.stringify(got)}, esperado ${JSON.stringify(want)}`)

const tag = (id, name, parentId = null, level = 1) => ({ id, name, parentId, level, active: true, tracksPhase: false, tracksWorkout: false })
const TAGS = new Map([tag('idi', 'Idiomas'), tag('ing', 'Inglês', 'idi', 2), tag('lis', 'Listening', 'ing', 3)].map((t) => [t.id, t]))
const option = (id, position, active = true) => ({ id, name: id, position, active })
const NAT = { id: 'nat', tagId: null, name: 'Natureza', multiple: false, active: true, options: [option('estudo', 1), option('pratica', 2), option('lazer', 3, false)] }
const HAB = { id: 'hab', tagId: 'lis', name: 'Habilidade', multiple: true, active: true, options: [option('escuta', 1), option('leitura', 2)] }
const MEIO_A = { id: 'meio-a', tagId: 'idi', name: 'Meio', multiple: false, active: false, options: [option('papel', 1)] }
const MEIO_B = { id: 'meio-b', tagId: 'ing', name: 'Meio', multiple: false, active: true, options: [option('papel2', 1)] }
const ABORD = { id: 'abord', tagId: null, name: 'Abordagem', multiple: false, active: true, options: [] }
const CATALOG = [NAT, HAB, MEIO_A, MEIO_B, ABORD]
const item = (selectionId, multiple, baseSeconds, chosenSeconds, options) => ({
  selectionId, multiple, baseSeconds, chosenSeconds, options: options.map(([optionId, seconds]) => ({ optionId, seconds })),
})

// ---------- única: linhas, (nenhuma), arquivada, % pela soma, barra
const nat = item('nat', false, 13800, 9900, [['estudo', 4800], [null, 3900], ['lazer', 3000], ['pratica', 2100]])
nat.chosenSeconds = 9900
const [natBlock] = selectionBlocks([nat], CATALOG, TAGS)
same('única: linhas na ordem da API, com "(nenhuma)" e a arquivada marcada', natBlock.rows.map((r) => [r.key, r.name, r.seconds]),
  [['estudo', 'estudo', 4800], ['nenhuma', NONE_NAME, 3900], ['lazer', 'lazer (arquivada)', 3000], ['pratica', 'pratica', 2100]])
same('única: cor pela ordem da tabela, "(nenhuma)" incluída (QV2)', natBlock.rows.map((r) => r.category), [0, 1, 2, 3])
check('única: % sobre a soma das linhas (percentOf indefinido)', natBlock.percentOf === undefined, String(natBlock.percentOf))
same('única: a barra tem um segmento por linha, na mesma ordem e cor', natBlock.segments, natBlock.rows.map((r) => ({ key: r.key, seconds: r.seconds, category: r.category })))
same('única: escopo da global', natBlock.scope, 'Vale em todos os contextos')
check('única: não é múltipla', natBlock.multiple === false)

// ---------- múltipla: % sobre a base, sem barra empilhada
const hab = item('hab', true, 8000, 6000, [['escuta', 5000], ['leitura', 4000], [null, 2000]])
const [habBlock] = selectionBlocks([hab], CATALOG, TAGS)
check('múltipla: % sobre a base (a soma das linhas passa dela)', habBlock.percentOf === 8000, String(habBlock.percentOf))
check('múltipla: as linhas somam mais que a base (o caso do aviso)', habBlock.rows.reduce((s, r) => s + r.seconds, 0) > habBlock.baseSeconds)
same('múltipla: sem segmentos (as barras são horizontais)', habBlock.segments, [])
same('múltipla: "com alguma" vem da API', habBlock.chosenSeconds, 6000)
same('múltipla: escopo com o caminho completo da tag declarante', habBlock.scope, 'Vale em Idiomas › Inglês › Listening')

// ---------- cor: da 6ª em diante, "outros"; na barra, uma fatia só somada
const many = item('nat', false, 2800, 2100, [['a', 700], ['b', 600], ['c', 500], [null, 400], ['d', 300], ['e', 200], ['f', 100]])
const [manyBlock] = selectionBlocks([many], CATALOG, TAGS)
same('7 linhas: índices 0 a 6 (o componente pinta a 6ª e a 7ª com o cinza)', manyBlock.rows.map((r) => r.category), [0, 1, 2, 3, 4, 5, 6])
same('7 linhas: 5 segmentos com cor e um "outros" com a soma das duas últimas',
  manyBlock.segments.map((s) => [s.key, s.seconds, s.category]), [['a', 700], ['b', 600], ['c', 500], ['nenhuma', 400], ['d', 300], ['outros', 300]].map(([k, v], i) => [k, v, i]))
check('outros começa no índice 5 (o mesmo do categoryAt)', OTHERS_FROM === 5)
same('5 linhas: sem fatia "outros"', segmentsOf(manyBlock.rows.slice(0, 5)).map((s) => s.key), ['a', 'b', 'c', 'nenhuma', 'd'])

// ---------- nomes removidos, arquivada, escopo
const [gone] = selectionBlocks([item('sumiu', false, 600, 600, [['x', 600]])], CATALOG, TAGS)
same('seleção que a lista não tem: "Seleção removida", sem escopo', [gone.name, gone.scope, gone.archived], [REMOVED_SELECTION, null, false])
same('opção da seleção removida: "Opção removida"', gone.rows[0].name, REMOVED_OPTION)
const [natGone] = selectionBlocks([item('nat', false, 600, 600, [['nao-existe', 600]])], CATALOG, TAGS)
same('opção que a seleção não tem: "Opção removida"', natGone.rows[0].name, REMOVED_OPTION)
same('linha de escopo: "Vale em … · duração"', scopeLine(habBlock, '2h13'), 'Vale em Idiomas › Inglês › Listening · 2h13')
const [meioArch] = selectionBlocks([item('meio-a', false, 600, 600, [['papel', 600]])], CATALOG, TAGS)
same('linha de escopo da arquivada: " · arquivada" no fim', scopeLine(meioArch, '10min'), 'Vale em Idiomas · 10min · arquivada')
same('linha de escopo sem escopo: só a duração', scopeLine(gone, '10min'), '10min')
same('escopo de tag que a lista não tem: null', scopeOf({ ...NAT, tagId: 'nenhuma-tag' }, TAGS), null)

// ---------- ordem dos blocos
const order = selectionBlocks([
  item('nat', false, 60, 60, [['estudo', 60]]),
  item('meio-b', false, 60, 60, [['papel2', 60]]),
  item('abord', false, 60, 60, [[null, 0], ['zz', 60]]),
  item('meio-a', false, 60, 60, [['papel', 60]]),
  item('hab', true, 60, 60, [['escuta', 60]]),
], CATALOG, TAGS)
same('blocos pelo nome (pt-BR); "Meio" das duas raízes na ordem da API', order.map((b) => b.key), ['abord', 'hab', 'meio-b', 'meio-a', 'nat'])
same('"Meio" em duas raízes: dois blocos, cada um com o seu escopo', order.filter((b) => b.name === 'Meio').map((b) => b.scope), ['Vale em Idiomas › Inglês', 'Vale em Idiomas'])
same('lista vazia: nenhum bloco', selectionBlocks([], CATALOG, TAGS), [])

// ---------- textos confirmados (QV5)
same('introdução', INTRO, 'Tempo dedicado por sessão: vale a escolha da sessão ou, sem escolha própria, a do registro.')
same('aviso da múltipla', MULTIPLE_WARNING, 'Uma sessão com mais de uma opção conta em cada uma: a soma pode passar de 100%.')
check('nenhum texto diz "registros"', ![INTRO, MULTIPLE_WARNING, NONE_NAME, REMOVED_OPTION, REMOVED_SELECTION].some((t) => /registros/.test(t)))

const ok = results.filter(Boolean).length
console.log(`\n${ok} de ${results.length}`)
if (ok !== results.length || results.length === 0) process.exitCode = 1
