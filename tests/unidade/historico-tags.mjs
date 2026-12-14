// Unidade: o filtro de tags do Histórico (frontend/src/historyTags.ts, módulo sem import de valor). Leitura da URL,
// subárvore pela regra do Painel (inclusive o registro com o nível 3 sem o 2), OU entre as tags, marcar a pai tira a
// filha, resumo do gatilho, "N registros em N dias" pelo dia local. Sem banco, API, seed nem navegador.
// Uso (raiz de tests/): node unidade/historico-tags.mjs
import { inTagSubtree, isIncluded, matchesTags, readTagParam, recordsAndDays, tagTriggerText, toggleTag } from '../../frontend/src/historyTags.ts'

const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `obtido ${JSON.stringify(got)}, esperado ${JSON.stringify(want)}`)

// Árvore inventada: I (Idiomas) › E (English) › V (Verbs); I › J; M (Música) › T
const parentOf = new Map([['I', null], ['E', 'I'], ['V', 'E'], ['J', 'I'], ['M', null], ['T', 'M']])
const rec = (rootTagId, tagIds = []) => ({ rootTagId, tagIds })

// URL
same('URL vazia: nenhuma tag', readTagParam(null, parentOf), [])
same('URL "": nenhuma tag', readTagParam('', parentOf), [])
same('id inexistente é ignorado, os outros ficam na ordem', readTagParam('M,zzz,E', parentOf), ['M', 'E'])
same('repetido entra uma vez', readTagParam('E,E,M', parentOf), ['E', 'M'])
same('só ids inexistentes: como sem filtro', readTagParam('x,y', parentOf), [])

// Subárvore
check('contexto pela raiz do registro', inTagSubtree(rec('I'), 'I', parentOf))
check('contexto inclui o registro em I › E › V', inTagSubtree(rec('I', ['E', 'V']), 'I', parentOf))
check('nível 2 inclui o registro no nível 3', inTagSubtree(rec('I', ['E', 'V']), 'E', parentOf))
check('nível 2 inclui o registro gravado com o nível 3 SEM o 2 (pelo pai)', inTagSubtree(rec('I', ['V']), 'E', parentOf))
check('nível 2 não inclui o irmão', !inTagSubtree(rec('I', ['J']), 'E', parentOf))
check('nível 3 não inclui o registro só no pai dele', !inTagSubtree(rec('I', ['E']), 'V', parentOf))
check('registro sem tag nunca entra', !inTagSubtree(rec(null), 'I', parentOf))
check('outro contexto não entra', !inTagSubtree(rec('M', ['T']), 'I', parentOf))

// OU
check('sem tags escolhidas, tudo entra', matchesTags(rec(null), [], parentOf))
check('OU: entra pela segunda escolhida', matchesTags(rec('M', ['T']), ['E', 'M'], parentOf))
check('OU: entra pela primeira escolhida', matchesTags(rec('I', ['E']), ['E', 'M'], parentOf))
check('fora de todas não entra', !matchesTags(rec('I', ['J']), ['E', 'M'], parentOf))

// Pai com filha
same('marcar a pai tira a filha e a neta', toggleTag(['V', 'M', 'E'], 'I', parentOf), ['M', 'I'])
same('marcar de novo desmarca', toggleTag(['M', 'I'], 'I', parentOf), ['M'])
same('marcar a filha com outra tag não mexe na outra', toggleTag(['M'], 'E', parentOf), ['M', 'E'])
check('filha da escolhida está incluída', isIncluded('E', ['I'], parentOf))
check('neta da escolhida está incluída', isIncluded('V', ['I'], parentOf))
check('a própria escolhida não está "incluída"', !isIncluded('I', ['I'], parentOf))
check('irmã não está incluída', !isIncluded('J', ['E'], parentOf))

// Gatilho
same('nenhuma: "Todas"', tagTriggerText([]), 'Todas')
same('uma: o nome', tagTriggerText(['Inglês']), 'Inglês')
same('várias: "N tags"', tagTriggerText(['A', 'B', 'C']), '3 tags')

// Registros e dias (dia LOCAL do "Quando"), com o fuso fixado em São Paulo
process.env.TZ = 'America/Sao_Paulo'
same('singular', recordsAndDays(['2025-06-02T15:00:00.000Z']), '1 registro em 1 dia')
same('plural, dois no mesmo dia', recordsAndDays(['2025-06-02T13:00:00.000Z', '2025-06-02T20:00:00.000Z', '2025-06-03T15:00:00.000Z']), '3 registros em 2 dias')
// 23:30 de 02/06 e 00:10 de 03/06 em São Paulo: no UTC os dois caem no dia 03
same('23:30 e 00:10 locais são dois dias (no UTC seriam um)', recordsAndDays(['2025-06-03T02:30:00.000Z', '2025-06-03T03:10:00.000Z']), '2 registros em 2 dias')
// 22:00 de 02/06 e 01:00 de 03/06 em São Paulo: no UTC os dois caem no dia 03, aqui são dois dias
same('22:00 e 01:00 locais de dias seguidos contam dois dias', recordsAndDays(['2025-06-03T01:00:00.000Z', '2025-06-03T04:00:00.000Z']), '2 registros em 2 dias')
// 02:00 e 23:00 de 02/06 em São Paulo: no UTC seriam os dias 02 e 03, aqui é um dia só
same('mesmo dia local com horas espalhadas: um dia', recordsAndDays(['2025-06-02T05:00:00.000Z', '2025-06-03T02:00:00.000Z']), '2 registros em 1 dia')

const ok = results.filter(Boolean).length
console.log(`\n${ok} de ${results.length}`)
process.exitCode = ok === results.length && ok > 0 ? 0 : 1
