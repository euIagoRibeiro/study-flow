import { ApiError, SESSION_ENDED } from './api/client'
import {
  emptyOwn,
  sameLists,
  toSend,
  type SessionChoices,
} from './sessionSelections'
import type { ExecutionSelection } from './types'
import { useSessionDrafts, type DraftAdapter } from './useSessionDrafts'

// Nenhuma frase cita as escolhas: o motivo do servidor ou texto fixo
export function choicesSaveError(error: unknown): string {
  if (error instanceof ApiError && error.status === 401) return SESSION_ENDED
  if (error instanceof ApiError && error.status === 400) return error.message
  if (error instanceof ApiError && error.status === 404) {
    return 'Esta sessão não existe mais.'
  }
  return 'Não foi possível salvar as escolhas.'
}

// As escolhas próprias da sessão: a tela guarda o que a sessão tinha, o que foi mexido e o registro de
// referência de quando mexeu; grava-se a lista inteira das próprias. Seleção múltipla vazia com o registro
// tendo valor não sai ("nenhuma só nesta sessão" não existe)
const CHOICES_DRAFT: DraftAdapter<SessionChoices, ExecutionSelection[]> = {
  initial: (server) => ({ own: server, record: [], touched: {} }),
  toSend: (value) => toSend(value).list,
  same: sameLists,
  canSend: (value) => !emptyOwn(value),
  errorText: choicesSaveError,
}

// Rascunhos das escolhas das sessões do cronômetro, só na memória desta tela (o mecanismo da nota)
export function useSessionChoices(
  save: (entryId: string, optionIds: string[]) => Promise<unknown>,
  keep: (entryId: string, selections: ExecutionSelection[]) => void,
) {
  return useSessionDrafts(
    CHOICES_DRAFT,
    (entryId, list) =>
      save(
        entryId,
        list.flatMap((item) => item.optionIds),
      ),
    keep,
  )
}

export type SessionChoicesDrafts = ReturnType<typeof useSessionChoices>
