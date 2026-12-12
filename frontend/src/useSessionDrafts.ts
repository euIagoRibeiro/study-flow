import { useEffect, useReducer, useRef } from 'react'

// Depois da última mudança, o rascunho é gravado sozinho; sair do campo, Pausar e Finalizar gravam na hora
export const NOTE_AUTOSAVE_MS = 2000

// O que é de cada tipo de rascunho (a nota, as escolhas da sessão): o valor da tela (V) e o que se grava (S)
export type DraftAdapter<V, S> = {
  initial: (server: S) => V // o que o campo mostra ao abrir, a partir do que o servidor tem
  toSend: (value: V) => S // o que a tela mandaria agora
  same: (a: S, b: S) => boolean
  canSend: (value: V) => boolean // inválido (ex.: passou do limite) não sai, nem sozinho
  errorText: (error: unknown) => string // nunca cita o conteúdo
}

type Draft<V, S> = {
  value: V // o que está na tela
  saved: S // o que o servidor tem
  savedAt: number | null // quando esta tela gravou pela última vez
  status: 'idle' | 'dirty' | 'saving' | 'failed' | 'saved'
  error: string
  inFlight: boolean
}

// Rascunhos por sessão, só na memória desta tela (nada em sessionStorage nem em log). Uma gravação por vez
// por sessão: o que mudar durante ela vai na sequência. Ao terminar, reafirma no estado o que gravou (`keep`):
// uma resposta de Pausar ou Finalizar que chegou depois pode ter trazido o valor de antes
export function useSessionDrafts<V, S>(
  adapter: DraftAdapter<V, S>,
  save: (entryId: string, sent: S) => Promise<unknown>,
  keep: (entryId: string, saved: S) => void,
) {
  const drafts = useRef(new Map<string, Draft<V, S>>())
  const timers = useRef(new Map<string, number>())
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const saveRef = useRef(save)
  const keepRef = useRef(keep)
  const adapterRef = useRef(adapter)
  useEffect(() => {
    saveRef.current = save
    keepRef.current = keep
    adapterRef.current = adapter
  })
  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const timer of pending.values()) window.clearTimeout(timer)
      pending.clear()
    }
  }, [])

  function draftOf(entryId: string, server: S): Draft<V, S> {
    let draft = drafts.current.get(entryId)
    if (!draft) {
      const value = adapterRef.current.initial(server)
      draft = {
        value,
        saved: adapterRef.current.toSend(value),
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
    const a = adapterRef.current
    while (
      a.canSend(draft.value) &&
      !a.same(a.toSend(draft.value), draft.saved)
    ) {
      const sending = a.toSend(draft.value)
      draft.inFlight = true
      draft.status = 'saving'
      draft.error = ''
      rerender()
      try {
        await saveRef.current(entryId, sending)
      } catch (error) {
        draft.inFlight = false
        draft.status = 'failed'
        draft.error = a.errorText(error)
        rerender()
        return
      }
      draft.inFlight = false
      draft.saved = sending
      draft.savedAt = Date.now()
    }
    if (draft.savedAt !== null) keepRef.current(entryId, draft.saved)
    draft.status = !a.same(a.toSend(draft.value), draft.saved)
      ? 'dirty'
      : draft.savedAt !== null
        ? 'saved'
        : 'idle'
    rerender()
  }

  function change(entryId: string, server: S, value: V) {
    const draft = draftOf(entryId, server)
    const a = adapterRef.current
    draft.value = value
    draft.error = ''
    clearTimer(entryId)
    if (a.same(a.toSend(value), draft.saved)) {
      if (!draft.inFlight)
        draft.status = draft.savedAt !== null ? 'saved' : 'idle'
    } else {
      if (!draft.inFlight) draft.status = 'dirty'
      if (a.canSend(value)) {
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

  function view(entryId: string, server: S) {
    const draft = drafts.current.get(entryId)
    if (!draft) {
      const value = adapterRef.current.initial(server)
      return {
        value,
        saved: adapterRef.current.toSend(value),
        status: 'idle' as const,
        error: '',
        savedAt: null,
      }
    }
    return {
      value: draft.value,
      saved: draft.saved,
      status: draft.status,
      error: draft.error,
      savedAt: draft.savedAt,
    }
  }

  // Rascunhos que a tela ainda não gravou (falha, ou mudados e inválidos), das sessões dadas
  function unsaved(entryIds: string[]) {
    const a = adapterRef.current
    return entryIds.flatMap((id) => {
      const draft = drafts.current.get(id)
      if (!draft || a.same(a.toSend(draft.value), draft.saved)) return []
      if (draft.status !== 'failed' && draft.status !== 'dirty') return []
      return [{ id, invalid: !a.canSend(draft.value), error: draft.error }]
    })
  }

  return { view, change, flush, unsaved }
}
