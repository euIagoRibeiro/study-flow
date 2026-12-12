import { ApiError, SESSION_ENDED } from './api/client'
import { NOTE_MAX, noteLength, noteToSave } from './sessionNotes'
import { useSessionDrafts, type DraftAdapter } from './useSessionDrafts'

export { NOTE_AUTOSAVE_MS } from './useSessionDrafts'

// Nenhuma frase cita o texto da nota: o motivo do servidor (que nunca o cita) ou texto fixo
export function noteSaveError(error: unknown): string {
  if (error instanceof ApiError && error.status === 401) return SESSION_ENDED
  if (error instanceof ApiError && error.status === 400) return error.message
  if (error instanceof ApiError && error.status === 404) {
    return 'Esta sessão não existe mais.'
  }
  return 'Não foi possível salvar a nota.'
}

// A nota: o campo mostra o texto; grava-se o texto sem as pontas (vazio = null); passar de 2000 não sai
const NOTE_DRAFT: DraftAdapter<string, string | null> = {
  initial: (server) => server ?? '',
  toSend: noteToSave,
  same: (a, b) => a === b,
  canSend: (text) => noteLength(text) <= NOTE_MAX,
  errorText: noteSaveError,
}

// Rascunhos das notas das sessões, um por sessão, só na memória desta tela (o mecanismo é o de
// useSessionDrafts: uma gravação por vez por sessão, o que for digitado durante ela vai na sequência)
export function useSessionNotes(
  save: (entryId: string, note: string | null) => Promise<unknown>,
  keep: (entryId: string, note: string | null) => void,
) {
  const drafts = useSessionDrafts(NOTE_DRAFT, save, keep)
  return {
    view(entryId: string, serverNote: string | null) {
      const { value, ...rest } = drafts.view(entryId, serverNote)
      return { text: value, ...rest }
    },
    change: drafts.change,
    flush: drafts.flush,
    // Notas que a tela ainda não gravou (falha, ou digitadas e passando do limite), das sessões dadas
    unsaved(entryIds: string[]) {
      return drafts
        .unsaved(entryIds)
        .map(({ id, invalid, error }) => ({ id, tooLong: invalid, error }))
    },
  }
}

export type SessionNotes = ReturnType<typeof useSessionNotes>
