// Unidade: a mensagem da lista vazia do Histórico (frontend/src/emptyMessage.ts, módulo sem imports). Cobre as 5 × 5
// combinações de Período × Frequência, o ?dia= sozinho e o ?dia= com cada Frequência, com a gramática de cada uma.
// Sem banco, API, seed nem navegador. Uso (raiz de tests/): node unidade/historico-vazio.mjs
import { emptyHistoryMessage } from '../../frontend/src/emptyMessage.ts'

const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const same = (name, got, want) => check(name, got === want, `obtido "${got}", esperado "${want}"`)
const msg = (day, period, frequency) => emptyHistoryMessage({ day, period, frequency })

// Frases inteiras, escritas à mão (âncoras)
same('nada filtrado: a frase de sempre', msg(null, 'all', 'all'), 'Nenhuma execução encontrada com esses filtros.')
same('só Período "Hoje"', msg(null, 'today', 'all'), 'Nenhum registro hoje.')
same('só Período "7 dias"', msg(null, '7d', 'all'), 'Nenhum registro nos últimos 7 dias.')
same('só Período "Este mês"', msg(null, 'month', 'all'), 'Nenhum registro neste mês.')
same('só Período "Este ano"', msg(null, 'year', 'all'), 'Nenhum registro neste ano.')
same('só Frequência semanal', msg(null, 'all', 'weekly'), 'Nenhum registro com frequência semanal.')
same('só Frequência diária', msg(null, 'all', 'daily'), 'Nenhum registro com frequência diária.')
same('só Frequência mensal', msg(null, 'all', 'monthly'), 'Nenhum registro com frequência mensal.')
same('só Frequência "sem frequência" usa "sem", não "com"', msg(null, 'all', 'none'), 'Nenhum registro sem frequência.')
same('os dois: Hoje + semanal', msg(null, 'today', 'weekly'), 'Nenhum registro hoje com frequência semanal.')
same('os dois: 7 dias + sem frequência', msg(null, '7d', 'none'), 'Nenhum registro nos últimos 7 dias sem frequência.')
same('?dia= sozinho, hoje', msg('hoje', 'all', 'all'), 'Nenhum registro hoje.')
same('?dia= sozinho, ontem', msg('ontem', 'all', 'all'), 'Nenhum registro ontem.')
same('?dia= sozinho, outro dia', msg('sex, 20 nov', 'all', 'all'), 'Nenhum registro em sex, 20 nov.')
same('?dia= com Frequência, hoje', msg('hoje', 'all', 'weekly'), 'Nenhum registro hoje com frequência semanal.')
same('?dia= com Frequência, outro dia (sem vírgula extra)', msg('sex, 20 nov', 'all', 'monthly'), 'Nenhum registro em sex, 20 nov com frequência mensal.')
same('?dia= com "sem frequência"', msg('ontem', 'all', 'none'), 'Nenhum registro ontem sem frequência.')

// Com tags (caminhos já em texto): entram antes do quando e do como
const t = (tags, day, period, frequency) => emptyHistoryMessage({ day, period, frequency, tags })
same('uma tag', t(['Idiomas › Inglês'], null, 'month', 'all'), 'Nenhum registro de Idiomas › Inglês neste mês.')
same('duas tags, Hoje e diária', t(['Idiomas', 'Música'], null, 'today', 'daily'), 'Nenhum registro de Idiomas ou Música hoje com frequência diária.')
same('três tags com ?dia=', t(['A', 'B', 'C'], 'sex, 20 nov', 'all', 'all'), 'Nenhum registro das 3 tags escolhidas em sex, 20 nov.')
same('só tags, sem Período nem Frequência', t(['Música'], null, 'all', 'all'), 'Nenhum registro de Música.')
same('lista de tags vazia = sem tags', t([], null, 'all', 'all'), 'Nenhuma execução encontrada com esses filtros.')

// Com obras (títulos já em texto): "da obra X" sozinhas; "com a obra X" depois das tags
const o = (works, tags, day, period, frequency) => emptyHistoryMessage({ day, period, frequency, tags, works })
same('uma obra', o(['Berserk'], [], null, 'all', 'all'), 'Nenhum registro da obra Berserk.')
same('duas obras, Hoje', o(['Berserk', 'Dune'], [], null, 'today', 'all'), 'Nenhum registro das obras Berserk ou Dune hoje.')
same('três obras', o(['A', 'B', 'C'], [], null, 'all', 'all'), 'Nenhum registro das 3 obras escolhidas.')
same('tag e uma obra, Este mês', o(['Berserk'], ['Idiomas › Inglês'], null, 'month', 'all'), 'Nenhum registro de Idiomas › Inglês com a obra Berserk neste mês.')
same('tag e duas obras, com Frequência', o(['Berserk', 'Dune'], ['Idiomas'], null, 'all', 'daily'), 'Nenhum registro de Idiomas com as obras Berserk ou Dune com frequência diária.')
same('tag e três obras com ?dia=', o(['A', 'B', 'C'], ['Música'], 'sex, 20 nov', 'all', 'all'), 'Nenhum registro de Música com as 3 obras escolhidas em sex, 20 nov.')
same('lista de obras vazia = sem obras', o([], [], null, 'all', 'all'), 'Nenhuma execução encontrada com esses filtros.')

// As 25 combinações, pela regra de gramática (Período + Frequência), uma a uma
const periods = [['all', null], ['today', 'hoje'], ['7d', 'nos últimos 7 dias'], ['month', 'neste mês'], ['year', 'neste ano']]
const frequencies = [['all', null], ['none', 'sem frequência'], ['daily', 'com frequência diária'], ['weekly', 'com frequência semanal'], ['monthly', 'com frequência mensal']]
const wrong = []
for (const [period, p] of periods) {
  for (const [frequency, f] of frequencies) {
    const want = p === null && f === null ? 'Nenhuma execução encontrada com esses filtros.' : `Nenhum registro ${[p, f].filter(Boolean).join(' ')}.`
    const got = msg(null, period, frequency)
    if (got !== want) wrong.push(`${period}+${frequency}: "${got}" ≠ "${want}"`)
  }
}
check('as 25 combinações de Período × Frequência têm a frase certa', wrong.length === 0, wrong.slice(0, 2).join(' || '))
// O dia substitui o Período, nunca soma com ele
const withDay = []
for (const [period] of periods) {
  if (msg('hoje', period, 'all') !== 'Nenhum registro hoje.') withDay.push(period)
}
check('com ?dia=, o Período (qualquer um) não aparece na frase', withDay.length === 0, withDay.join(','))
// Gramática: nunca vírgula antes de "com", nunca duplo espaço, sempre termina em ponto
const all = []
for (const [period] of periods) for (const [frequency] of frequencies) for (const day of [null, 'hoje', 'sex, 20 nov']) all.push(msg(day, period, frequency))
check('nenhuma frase tem duplo espaço, espaço antes do ponto ou termina sem ponto', all.every((s) => !/\s{2}|\s\.|[^.]$/.test(s)), all.find((s) => /\s{2}|\s\.|[^.]$/.test(s)))
check('nenhuma frase usa "com" para "sem frequência"', all.every((s) => !s.includes('com sem')), all.find((s) => s.includes('com sem')))
check('"Nenhuma execução…" só aparece sem nenhum filtro', all.filter((s) => s.startsWith('Nenhuma execução')).length === 1, `${all.filter((s) => s.startsWith('Nenhuma execução')).length}`)

const ok = results.filter(Boolean).length
console.log(`\n${ok} de ${results.length}`)
process.exitCode = ok === results.length && ok > 0 ? 0 : 1
