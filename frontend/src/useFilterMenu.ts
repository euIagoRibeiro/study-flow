import { useEffect, useId, useRef, useState } from 'react'

// Aberto/fechado de um filtro de escolha do Histórico (FilterMenu). close devolve o foco ao gatilho DEPOIS
// que o painel some (com a folha aberta o gatilho está inerte); dismiss fecha sem mover o foco
export function useFilterMenu() {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const refocus = useRef(false)
  useEffect(() => {
    if (!open && refocus.current) {
      refocus.current = false
      trigger.current?.focus()
    }
  }, [open])
  function close() {
    if (!open) return
    refocus.current = true
    setOpen(false)
  }
  function dismiss() {
    setOpen(false)
  }
  return { open, setOpen, close, dismiss, trigger, panelId }
}
