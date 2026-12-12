// Unidade: o resumo recolhido do bloco "Esta sessão" e a comparação das listas (frontend/src/sessionSelections.ts) e a
// junção das notas e escolhas não salvas por sessão (frontend/src/unsavedItems.ts). Sem import de valor nos dois.
// Dados inventados. Sem banco, API, seed nem navegador. Uso (raiz de tests/): node unidade/sessao-selecoes-cronometro.mjs
import { sameLists, sessionSummary } from '../../frontend/src/sessionSelections.ts'
import { mergeUnsaved } from '../../frontend/src/unsavedItems.ts'

const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const same = (name, got, want) =>
  check(name, JSON.stringify(got) === JSON.stringify(want), `obtido ${JSON.stringify(got)}, esperado ${JSON.stringify(want)}`)
const chip = (name, ...options) => ({ name, options })
const sel = (selectionId, ...optionIds) => ({ selectionId, optionIds })

// ---------- resumo
same('sem escolha própria: segue o registro', sessionSummary([]), 'Esta sessão: segue o registro')
same('uma', sessionSummary([chip('Natureza', 'prática')]), 'Esta sessão: Natureza: prática')
same('duas, com " · "', sessionSummary([chip('Natureza', 'prática'), chip('Meio', 'papel')]), 'Esta sessão: Natureza: prática · Meio: papel')
same('múltipla: as opções com vírgula', sessionSummary([chip('Meio', 'papel', 'digital')]), 'Esta sessão: Meio: papel, digital')
same('três: as 2 primeiras e "e mais 1"', sessionSummary([chip('A', 'a'), chip('B', 'b'), chip('C', 'c')]), 'Esta sessão: A: a · B: b e mais 1')
same('cinco: "e mais 3"', sessionSummary([chip('A', 'a'), chip('B', 'b'), chip('C', 'c'), chip('D', 'd'), chip('E', 'e')]), 'Esta sessão: A: a · B: b e mais 3')

// ---------- listas iguais
check('iguais em outra ordem (seleções e opções)', sameLists([sel('a', '1', '2'), sel('b', '3')], [sel('b', '3'), sel('a', '2', '1')]))
check('vazias são iguais', sameLists([], []))
check('uma opção a mais: diferentes', !sameLists([sel('a', '1')], [sel('a', '1', '2')]))
check('uma seleção a mais: diferentes', !sameLists([sel('a', '1')], [sel('a', '1'), sel('b', '2')]))
check('mesma opção em outra seleção: diferentes', !sameLists([sel('a', '1')], [sel('b', '1')]))

// ---------- não salvas, juntas por sessão
const numberOf = (id) => ({ s1: 1, s2: 2, s3: 3 })[id] ?? null
same('nada não salvo: nenhuma linha', mergeUnsaved(['s1', 's2'], [], [], numberOf), [])
same('nota e escolhas da mesma sessão: uma linha com as duas, na ordem das sessões', mergeUnsaved(['s1', 's2', 's3'], [{ id: 's2', tooLong: false }], [{ id: 's2' }, { id: 's1' }], numberOf), [
  { id: 's1', number: 1, note: false, tooLong: false, choices: true },
  { id: 's2', number: 2, note: true, tooLong: false, choices: true },
])
same('nota longa demais: tooLong vai junto', mergeUnsaved(['s3'], [{ id: 's3', tooLong: true }], [], numberOf), [
  { id: 's3', number: 3, note: true, tooLong: true, choices: false },
])
same('sessão que não está na lista dada: fica de fora', mergeUnsaved(['s1'], [{ id: 's9', tooLong: false }], [{ id: 's9' }], numberOf), [])

const ok = results.filter(Boolean).length
console.log(`\n${ok} de ${results.length}`)
process.exitCode = ok === results.length && ok > 0 ? 0 : 1
