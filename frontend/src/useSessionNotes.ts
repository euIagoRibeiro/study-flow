import { useEffect, useReducer, useRef } from 'react'
import { ApiError, SESSION_ENDED } from './api/client'
import { NOTE_MAX, noteLength, noteToSave } from './sessionNotes'

// Depois da última tecla, a nota é gravada sozinha; sair do campo, Pausar e Finalizar gravam na hora
export const NOTE_AUTOSAVE_MS = 2000

type Draft = {
  text: string // o que está no campo
  saved: string | null // o que o servidor tem (sem as pontas; null = sem nota)
  savedAt: number | null // quando esta tela gravou pela última vez
  status: 'idle' | 'dirty' | 'saving' | 'failed' | 'saved'
  error: string
  inFlight: boolean
}

// Nenhuma frase cita o texto da nota: o motivo do servidor (que nunca o cita) ou texto fixo
export function noteSaveError(error: unknown): string {
  if (error instanceof ApiError && error.status === 401) return SESSION_ENDED
  if (error instanceof ApiError && error.status === 400) return error.message
  if (error instanceof ApiError && error.status === 404) {
    return 'Esta sessão não existe mais.'
  }
  return 'Não foi possível salvar a nota.'
}

// Rascunhos das notas das sessões, um por sessão, só na memória desta tela (nada em sessionStorage nem em
// log). Uma gravação por vez por sessão: o que for digitado durante ela vai na sequência
export function useSessionNotes(
  save: (entryId: string, note: string | null) => Promise<unknown>,
  keep: (entryId: string, note: string | null) => void,
) {
  const drafts = useRef(new Map<string, Draft>())
  const timers = useRef(new Map<string, number>())
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const saveRef = useRef(save)
  const keepRef = useRef(keep)
  useEffect(() => {
    saveRef.current = save
    keepRef.current = keep
  })
  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const timer of pending.values()) window.clearTimeout(timer)
      pending.clear()
    }
  }, [])

  function draftOf(entryId: string, serverNote: string | null): Draft {
    let draft = drafts.current.get(entryId)
    if (!draft) {
      draft = {
        text: serverNote ?? '',
        saved: noteToSave(serverNote ?? ''),
        savedAt: null,
        status: 'idle',
        error: '',
        inFlight: false,
      }
      drafts.current.set(entryId, draft)
    }
    return draft
  }

  function clearTimer(entryId: string) {
    const timer = timers.current.get(entryId)
    if (timer !== undefined) window.clearTimeout(timer)
    timers.current.delete(entryId)
  }

  async function flush(entryId: string) {
    clearTimer(entryId)
    const draft = drafts.current.get(entryId)
    if (!draft || draft.inFlight) return
    while (
      noteLength(draft.text) <= NOTE_MAX &&
      noteToSave(draft.text) !== draft.saved
    ) {
      const sending = noteToSave(draft.text)
      draft.inFlight = true
      draft.status = 'saving'
      draft.error = ''
      rerender()
      try {
        await saveRef.current(entryId, sending)
      } catch (error) {
        draft.inFlight = false
        draft.status = 'failed'
        draft.error = noteSaveError(error)
        rerender()
        return
      }
      draft.inFlight = false
      draft.saved = sending
      draft.savedAt = Date.now()
    }
    // Outra resposta (Pausar, Finalizar) pode ter chegado depois e trazido a nota de antes
    if (draft.savedAt !== null) keepRef.current(entryId, draft.saved)
    draft.status =
      noteToSave(draft.text) !== draft.saved
        ? 'dirty'
        : draft.savedAt !== null
          ? 'saved'
          : 'idle'
    rerender()
  }

  function change(entryId: string, serverNote: string | null, text: string) {
    const draft = draftOf(entryId, serverNote)
    draft.text = text
    draft.error = ''
    clearTimer(entryId)
    if (noteToSave(text) === draft.saved) {
      if (!draft.inFlight)
        draft.status = draft.savedAt !== null ? 'saved' : 'idle'
    } else {
      if (!draft.inFlight) draft.status = 'dirty'
      if (noteLength(text) <= NOTE_MAX) {
        timers.current.set(
          entryId,
          window.setTimeout(() => {
            timers.current.delete(entryId)
            void flush(entryId)
          }, NOTE_AUTOSAVE_MS),
        )
      }
    }
    rerender()
  }

  function view(entryId: string, serverNote: string | null) {
    const draft = drafts.current.get(entryId)
    if (!draft) {
      return {
        text: serverNote ?? '',
        saved: noteToSave(serverNote ?? ''),
        status: 'idle' as const,
        error: '',
        savedAt: null,
      }
    }
    return {
      text: draft.text,
      saved: draft.saved,
      status: draft.status,
      error: draft.error,
      savedAt: draft.savedAt,
    }
  }

  // Notas que a tela ainda não gravou (falha, ou digitadas e passando do limite), das sessões dadas
  function unsaved(entryIds: string[]) {
    return entryIds.flatMap((id) => {
      const draft = drafts.current.get(id)
      if (!draft || noteToSave(draft.text) === draft.saved) return []
      if (draft.status !== 'failed' && draft.status !== 'dirty') return []
      return [
        {
          id,
          tooLong: noteLength(draft.text) > NOTE_MAX,
          error: draft.error,
        },
      ]
    })
  }

  return { view, change, flush, unsaved }
}

export type SessionNotes = ReturnType<typeof useSessionNotes>
