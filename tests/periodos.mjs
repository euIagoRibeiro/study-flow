// Períodos das baterias que não podem depender do calendário. Sem imports: a unidade o testa direto.
// Ano mais cheio: o ano local (no fuso dado) do início com mais sessões; empate, o mais recente; sem sessões, o ano de hoje.
// Nunca "o ano atual": o seed cobre ~87 dias até hoje, então de 1º/01 até meados de fevereiro o ano atual quase não tem dado.
export function busiestYear(entries, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone, today = new Date()) {
  const yearOf = (moment) => Number(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric' }).format(moment))
  const perYear = new Map()
  for (const t of entries) {
    const y = yearOf(new Date(t.startedAt))
    perYear.set(y, (perYear.get(y) ?? 0) + 1)
  }
  return [...perYear].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? yearOf(today)
}
