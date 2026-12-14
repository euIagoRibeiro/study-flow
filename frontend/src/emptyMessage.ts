// A mensagem da lista vazia do Histórico: diz quais filtros estão ativos. Sem imports: a bateria de unidade
// importa o arquivo direto. `day` é o dia já em texto minúsculo ("hoje", "ontem", "sex, 20 nov"); o dia substitui o Período.
// `tags` são os caminhos das tags escolhidas, já em texto ("Idiomas › Inglês").
type Period = 'all' | 'today' | '7d' | 'month' | 'year'
type Frequency = 'all' | 'none' | 'daily' | 'weekly' | 'monthly'

const PERIOD_PHRASE: Record<Exclude<Period, 'all'>, string> = {
  today: 'hoje',
  '7d': 'nos últimos 7 dias',
  month: 'neste mês',
  year: 'neste ano',
}

const FREQUENCY_PHRASE: Record<Exclude<Frequency, 'all'>, string> = {
  none: 'sem frequência',
  daily: 'com frequência diária',
  weekly: 'com frequência semanal',
  monthly: 'com frequência mensal',
}

export function emptyHistoryMessage(filters: {
  day: string | null
  period: Period
  frequency: Frequency
  tags?: string[]
}): string {
  const when =
    filters.day !== null
      ? filters.day === 'hoje' || filters.day === 'ontem'
        ? filters.day
        : `em ${filters.day}`
      : filters.period !== 'all'
        ? PERIOD_PHRASE[filters.period]
        : null
  const how =
    filters.frequency !== 'all' ? FREQUENCY_PHRASE[filters.frequency] : null
  const tags = filters.tags ?? []
  const which =
    tags.length === 0
      ? null
      : tags.length <= 2
        ? `de ${tags.join(' ou ')}`
        : `das ${tags.length} tags escolhidas`
  // Nada filtrado (nenhum registro no app): a frase de sempre
  if (which === null && when === null && how === null) {
    return 'Nenhuma execução encontrada com esses filtros.'
  }
  return `Nenhum registro ${[which, when, how].filter((part) => part !== null).join(' ')}.`
}
