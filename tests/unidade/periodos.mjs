// Unidade: o "ano mais cheio" das baterias do Painel (tests/periodos.mjs). Maioria, empate pelo mais recente, sem sessões
// (o ano de hoje, no fuso), e a virada no fuso: o mesmo instante cai em anos diferentes em São Paulo, UTC e Tóquio.
// Sem banco, API, seed nem navegador. Uso (raiz de tests/): node unidade/periodos.mjs
import { busiestYear } from '../periodos.mjs'

const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const same = (name, got, want) => check(name, got === want, `obtido ${got}, esperado ${want}`)
const at = (...isos) => isos.map((startedAt) => ({ startedAt }))
const SP = 'America/Sao_Paulo'

same('maioria: 3 sessões em 2026 contra 1 em 2027', busiestYear(at('2026-10-06T12:00:00Z', '2026-11-10T12:00:00Z', '2026-12-31T12:00:00Z', '2027-01-01T12:00:00Z'), SP), 2026)
same('maioria no ano seguinte: 1 em 2026 contra 2 em 2027', busiestYear(at('2026-12-20T12:00:00Z', '2027-01-05T12:00:00Z', '2027-02-10T12:00:00Z'), SP), 2027)
same('empate: o mais recente', busiestYear(at('2026-12-31T12:00:00Z', '2027-01-01T12:00:00Z'), SP), 2027)
same('empate com a ordem trocada: o mais recente', busiestYear(at('2027-01-01T12:00:00Z', '2026-12-31T12:00:00Z'), SP), 2027)
same('empate de três anos: o mais recente', busiestYear(at('2024-06-01T12:00:00Z', '2026-06-01T12:00:00Z', '2025-06-01T12:00:00Z'), SP), 2026)
same('sem sessões: o ano de hoje', busiestYear([], SP, new Date('2027-03-10T12:00:00Z')), 2027)
same('sem sessões: o ano de hoje no fuso (02h30 UTC de 1º/01 ainda é 31/12 em São Paulo)', busiestYear([], SP, new Date('2027-01-01T02:30:00Z')), 2026)
// 02h30 UTC de 1º/01/2027 = 23h30 de 31/12/2026 em São Paulo = 11h30 de 1º/01/2027 em Tóquio
const virada = at('2027-01-01T02:30:00Z', '2027-01-01T02:40:00Z', '2026-06-01T12:00:00Z')
same('virada em São Paulo: as duas sessões de 02h30 UTC contam em 2026', busiestYear(virada, SP), 2026)
same('virada em UTC: contam em 2027', busiestYear(virada, 'UTC'), 2027)
same('virada em Tóquio: contam em 2027', busiestYear(virada, 'Asia/Tokyo'), 2027)
same('fuso padrão é o do aparelho', busiestYear(virada), busiestYear(virada, Intl.DateTimeFormat().resolvedOptions().timeZone))

const ok = results.filter(Boolean).length
console.log(`\n${ok} de ${results.length}`)
process.exitCode = ok === results.length && results.length > 0 ? 0 : 1
