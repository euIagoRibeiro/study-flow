// Unidade: o filtro por obra do Histórico (frontend/src/historyWorks.ts, módulo sem import de valor). Leitura da URL, id
// desconhecido, OU entre obras, registro sem obra, texto do gatilho, títulos repetidos (o título só é único por tipo) e os
// dias pelo "Quando" local (recordsAndDays, o mesmo da linha das tags). A obra não tem hierarquia: não há regra de pai/filha.
// Sem banco, API, seed nem navegador. Uso (raiz de tests/): node unidade/historico-obras.mjs
import { matchesWorks, readWorkParam, repeatedTitleIds, workTriggerText } from '../../frontend/src/historyWorks.ts'
import { recordsAndDays } from '../../frontend/src/historyTags.ts'

const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `obtido ${JSON.stringify(got)}, esperado ${JSON.stringify(want)}`)

const known = new Set(['B', 'D', 'S1', 'S2'])
const rec = (workId) => ({ workId })

// URL
same('URL vazia: nenhuma obra', readWorkParam(null, known), [])
same('URL "": nenhuma obra', readWorkParam('', known), [])
same('id desconhecido é ignorado, os outros ficam na ordem', readWorkParam('D,zzz,B', known), ['D', 'B'])
same('repetido entra uma vez', readWorkParam('B,B,D', known), ['B', 'D'])
same('só ids desconhecidos: como sem filtro', readWorkParam('x,y', known), [])

// OU, pelo id
check('sem obras escolhidas, tudo entra', matchesWorks(rec(null), []))
check('sem obras escolhidas, registro com obra entra', matchesWorks(rec('B'), []))
check('OU: entra pela segunda escolhida', matchesWorks(rec('D'), ['B', 'D']))
check('OU: entra pela primeira escolhida', matchesWorks(rec('B'), ['B', 'D']))
check('obra fora das escolhidas não entra', !matchesWorks(rec('S1'), ['B', 'D']))
check('registro sem obra não entra com filtro', !matchesWorks(rec(null), ['B']))
check('mesmo título em outro tipo é outra obra (pelo id)', !matchesWorks(rec('S2'), ['S1']))

// Gatilho
same('nenhuma: "Todas"', workTriggerText([]), 'Todas')
same('uma: o título', workTriggerText(['Berserk']), 'Berserk')
same('várias: "N obras"', workTriggerText(['A', 'B', 'C']), '3 obras')

// Títulos repetidos (sem caixa e sem espaço nas pontas)
same('títulos repetidos em tipos diferentes', [...repeatedTitleIds([
  { id: 'S1', title: 'Soul Eater' }, { id: 'S2', title: ' soul eater ' }, { id: 'B', title: 'Berserk' },
])].sort(), ['S1', 'S2'])
same('sem repetição, nenhum', [...repeatedTitleIds([{ id: 'B', title: 'Berserk' }, { id: 'D', title: 'Dune' }])], [])

// Dias pelo "Quando" local (fuso fixado em São Paulo)
process.env.TZ = 'America/Sao_Paulo'
same('singular', recordsAndDays(['2025-06-02T15:00:00.000Z']), '1 registro em 1 dia')
same('23:30 e 00:10 locais são dois dias (no UTC seriam um)', recordsAndDays(['2025-06-03T02:30:00.000Z', '2025-06-03T03:10:00.000Z']), '2 registros em 2 dias')

const ok = results.filter(Boolean).length
console.log(`\n${ok} de ${results.length}`)
process.exitCode = ok === results.length && ok > 0 ? 0 : 1
