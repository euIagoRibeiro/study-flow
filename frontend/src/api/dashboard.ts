import type {
  MeasuresByContext,
  MeasureTotal,
  Phase,
  SelectionTimeItem,
  TagDaysItem,
  TimeByContext,
} from '../types'
import { request } from './client'

// O período vai como instantes (a tela calcula as bordas no fuso dela) e o
// fuso do aparelho, que a API valida
export function getTimeByContext(
  de: Date,
  ate: Date,
  fuso: string,
): Promise<TimeByContext> {
  const query = new URLSearchParams({
    de: de.toISOString(),
    ate: ate.toISOString(),
    fuso,
  })
  return request<TimeByContext>(`/dashboard/tempo-por-contexto?${query}`)
}

function query(de: Date, ate: Date, fuso: string, extra = {}) {
  return new URLSearchParams({
    de: de.toISOString(),
    ate: ate.toISOString(),
    fuso,
    ...extra,
  })
}

// Subtags (nível 2) de um contexto; tagId null = "(sem subtag)"
export function getTimeBySubtag(
  de: Date,
  ate: Date,
  fuso: string,
  contexto: string,
): Promise<{ items: { tagId: string | null; seconds: number }[] }> {
  return request(
    `/dashboard/tempo-por-subtag?${query(de, ate, fuso, { contexto })}`,
  )
}

// Fases de um contexto que usa fases; phase null = "(sem fase)"
export function getTimeByPhase(
  de: Date,
  ate: Date,
  fuso: string,
  contexto: string,
): Promise<{ items: { phase: Phase | null; seconds: number }[] }> {
  return request(
    `/dashboard/tempo-por-fase?${query(de, ate, fuso, { contexto })}`,
  )
}

// Faixas de 1 dia (semana), 1 semana (mês) ou 1 mês (ano), no fuso
export function getTimeByPeriod(
  de: Date,
  ate: Date,
  fuso: string,
  por: 'dia' | 'semana' | 'mes',
): Promise<{ items: { start: string; seconds: number }[] }> {
  return request(
    `/dashboard/tempo-por-periodo?${query(de, ate, fuso, { por })}`,
  )
}

// Tempo sob tags escolhidas (1 a 5, qualquer nível), na ordem pedida, e o da
// união (cada sessão uma vez: aninhadas não somam)
export function getTimeByTags(
  de: Date,
  ate: Date,
  fuso: string,
  tags: string[],
): Promise<{
  items: { tagId: string; seconds: number }[]
  unionSeconds: number
}> {
  return request(
    `/dashboard/tempo-por-tags?${query(de, ate, fuso, { tags: tags.join(',') })}`,
  )
}

// Quantidades das medidas dos registros concluídos no período, uma entrada por medida
export function getMeasureTotals(
  de: Date,
  ate: Date,
  fuso: string,
): Promise<{ items: MeasureTotal[] }> {
  return request(`/dashboard/medidas?${query(de, ate, fuso)}`)
}

// Tempo de cada seleção por opção, contado por sessão (a escolha da sessão, senão a do registro)
export function getTimeBySelection(
  de: Date,
  ate: Date,
  fuso: string,
): Promise<{ items: SelectionTimeItem[] }> {
  return request(`/dashboard/tempo-por-selecao?${query(de, ate, fuso)}`)
}

// Em quantos dias cada tag teve tempo no período (toda tag, de qualquer nível, com ao menos um dia)
export function getDaysByTag(
  de: Date,
  ate: Date,
  fuso: string,
): Promise<{ items: TagDaysItem[] }> {
  return request(`/dashboard/dias-por-tag?${query(de, ate, fuso)}`)
}

// As mesmas quantidades, por contexto (raiz do registro), pra linha de cada contexto do Tempo
export function getMeasuresByContext(
  de: Date,
  ate: Date,
  fuso: string,
): Promise<MeasuresByContext> {
  return request(`/dashboard/medidas-por-contexto?${query(de, ate, fuso)}`)
}
