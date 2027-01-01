import type { ActivityPage } from '../activityText'
import { request } from './client'

// A linha do tempo da Atividade, do mais novo ao mais velho; `antes` = o id do último evento da página anterior
export function getActivity(params: {
  fuso: string
  entidade?: string | null
  acao?: string | null
  antes?: number | null
}): Promise<ActivityPage> {
  const query = new URLSearchParams({ fuso: params.fuso, limite: '50' })
  if (params.entidade) query.set('entidade', params.entidade)
  if (params.acao) query.set('acao', params.acao)
  if (params.antes) query.set('antes', String(params.antes))
  return request<ActivityPage>(`/atividade?${query}`)
}
