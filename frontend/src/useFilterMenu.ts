import { useId, useRef, useState } from 'react'

// Aberto/fechado de um filtro de escolha do Histórico (FilterMenu): fechar devolve o foco ao gatilho
export function useFilterMenu() {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  function close() {
    setOpen(false)
    trigger.current?.focus()
  }
  return { open, setOpen, close, trigger, panelId }
}
