import type { FrequencyFilter } from './components/FrequencySelect'
import type { PeriodFilter } from './dates'

// O que o Histórico lembra entre visitas: Período e Frequência, em localStorage (vale entre
// abas e depois de fechar o navegador). O dia (?dia=) nunca entra: um dia escolhido não persiste.
// Armazenamento indisponível, cheio ou com lixo: como se não houvesse memória, sem erro na tela
export type HistoryFilters = {
  period: PeriodFilter
  frequency: FrequencyFilter
}

export const DEFAULT_HISTORY_FILTERS: HistoryFilters = {
  period: 'all',
  frequency: 'all',
}

const KEY = 'studyflow:historico-filtros'
const PERIODS: readonly string[] = ['all', 'today', '7d', 'month', 'year']
const FREQUENCIES: readonly string[] = [
  'all',
  'none',
  'daily',
  'weekly',
  'monthly',
]

// Campo a campo: um valor que deixou de existir é ignorado e o outro campo continua valendo
export function readHistoryFilters(): HistoryFilters {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return DEFAULT_HISTORY_FILTERS
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null) {
      return DEFAULT_HISTORY_FILTERS
    }
    const { period, frequency } = value as Record<string, unknown>
    return {
      period:
        typeof period === 'string' && PERIODS.includes(period)
          ? (period as PeriodFilter)
          : DEFAULT_HISTORY_FILTERS.period,
      frequency:
        typeof frequency === 'string' && FREQUENCIES.includes(frequency)
          ? (frequency as FrequencyFilter)
          : DEFAULT_HISTORY_FILTERS.frequency,
    }
  } catch {
    return DEFAULT_HISTORY_FILTERS
  }
}

// Só no gesto de quem filtra. Relê o que está guardado e troca só os campos de `change`:
// duas abas mexendo em campos diferentes não desfazem uma à outra
export function writeHistoryFilters(change: Partial<HistoryFilters>): void {
  try {
    const next = { ...readHistoryFilters(), ...change }
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Cheio ou bloqueado: tira o valor velho (se der) pra ele não voltar enganoso
    try {
      localStorage.removeItem(KEY)
    } catch {
      // sem memória nesta sessão
    }
  }
}
