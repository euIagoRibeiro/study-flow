import { useSyncExternalStore } from 'react'

// Folha inferior em tela estreita OU baixa (celular deitado: em 740×360 o popover não mostrava nenhuma linha)
const SHEET_QUERY = '(width < 40rem), (height < 32rem)'

function subscribe(onChange: () => void) {
  const query = window.matchMedia(SHEET_QUERY)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

export function useSheetMode() {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(SHEET_QUERY).matches,
  )
}
