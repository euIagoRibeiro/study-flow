import { useEffect, useRef, useState, type ReactNode } from 'react'
import { focusRing, quietIconButtonClass } from '../styles'
import { LockIcon, MoreIcon } from './icons'

export type MenuAction = {
  label: string
  icon: ReactNode
  onSelect: () => void
  // Indisponível: continua na lista (com o motivo em `hint`) em vez de
  // sumir sem explicação
  disabled?: boolean
  hint?: string
}

function ActionMenu(props: {
  label: string
  actions: MenuAction[]
  // Margens negativas pensadas pro cabeçalho do cartão de tarefa
  placement?: string
}) {
  const [open, setOpen] = useState(false)
  // useRef guarda o elemento real da página, pra saber se um toque foi
  // dentro ou fora do menu — mudar o ref não re-renderiza
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  // Os ouvintes só existem enquanto está aberto; a limpeza tira os dois
  useEffect(() => {
    if (!open) return

    // Teclado: o foco vai pro primeiro item ao abrir
    rootRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()

    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div
      ref={rootRef}
      className={`relative ${props.placement ?? '-mt-2 -mr-2'}`}
    >
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={props.label}
        title="Mais ações"
        className={`${quietIconButtonClass} aria-expanded:bg-tinta/[0.07] aria-expanded:text-tinta`}
      >
        <MoreIcon />
      </button>
      {open && (
        // Flutua por cima do conteúdo: vidro + sombra (mais leve que a de
        // um menu sólido, o vidro já separa do fundo)
        <div
          role="menu"
          aria-label={props.label}
          className="absolute top-11 right-0 z-20 min-w-52 rounded-cartao border border-vidro-fio p-1.5 shadow-lg shadow-black/10 vidro"
        >
          {props.actions.map((action) =>
            action.disabled ? (
              // Em `tinta`, não em tinta-suave: sobre o vidro, suave não
              // chega a 4.5:1. O "indisponível" vem do cadeado, da falta de
              // hover/clique e do aria-disabled (continua focável, pro leitor
              // de tela chegar no motivo)
              <button
                key={action.label}
                type="button"
                role="menuitem"
                aria-disabled="true"
                className={`flex w-full cursor-not-allowed items-start gap-2.5 rounded-texto px-3 py-2.5 text-left text-sm ${focusRing}`}
              >
                <span className="text-tinta">
                  <LockIcon />
                </span>
                <span className="flex flex-col gap-0.5">
                  {action.label}
                  {action.hint && (
                    <span className="max-w-48 font-texto text-xs leading-snug">
                      {action.hint}
                    </span>
                  )}
                </span>
              </button>
            ) : (
              <button
                key={action.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false)
                  action.onSelect()
                }}
                className={`flex w-full ${action.hint ? 'items-start' : 'items-center whitespace-nowrap'} gap-2.5 rounded-texto px-3 py-2.5 text-left text-sm hover:bg-tinta/[0.07] ${focusRing}`}
              >
                {/* Sobre vidro, ícone também em `tinta` */}
                <span className="text-tinta">{action.icon}</span>
                {action.hint ? (
                  // Liberado com explicação (ex.: "Usar treino" vale pras
                  // subtags): mesmo arranjo do item travado
                  <span className="flex flex-col gap-0.5">
                    {action.label}
                    <span className="max-w-48 font-texto text-xs leading-snug">
                      {action.hint}
                    </span>
                  </span>
                ) : (
                  action.label
                )}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  )
}

export default ActionMenu
