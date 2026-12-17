import type { ReactNode, Ref } from 'react'
import { focusRing, secondaryButtonClass } from '../styles'
import { ChevronDownIcon } from './icons'

// As peças comuns dos filtros de escolha do Histórico (Tags, Obras): o gatilho no molde do seletor de
// Frequência, que vira chip quando há escolha, e o painel de caixinhas no fluxo (nada flutua). O que
// cada filtro lista fica com ele; a escolha mora na URL (quem usa)

export function FilterTrigger({
  ref,
  ...props
}: {
  kind: string
  label: string
  visible: string
  accessible: string
  active: boolean
  open: boolean
  panelId: string
  ref: Ref<HTMLButtonElement>
  onToggle: () => void
  onClose: () => void
}) {
  return (
    <div
      {...{ [`data-${props.kind}-filter`]: true }}
      className="flex h-9 min-w-0 items-center gap-2 font-dados text-meta text-tinta-suave sm:max-w-[calc(50%-0.75rem)]"
    >
      <span aria-hidden="true" className="shrink-0">
        {props.label}
      </span>
      <button
        ref={ref}
        type="button"
        aria-label={`${props.label}: ${props.accessible}`}
        aria-expanded={props.open}
        aria-controls={props.open ? props.panelId : undefined}
        onClick={props.onToggle}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && props.open) {
            event.preventDefault()
            event.stopPropagation()
            props.onClose()
          }
        }}
        className={`relative inline-flex max-w-full min-w-0 items-center gap-1 font-interface text-sm after:absolute after:inset-x-0 ${focusRing} ${
          props.active
            ? 'h-9 rounded-full border border-tinta bg-tinta px-3 font-semibold text-papel after:-top-px after:-bottom-[9px]'
            : 'h-7 border-b-2 border-transparent px-0.5 font-medium hover:text-tinta after:-top-1 after:-bottom-3.5'
        }`}
      >
        <span className="min-w-0 truncate">{props.visible}</span>
        <ChevronDownIcon className="h-3.5 w-3.5 shrink-0" />
      </button>
    </div>
  )
}

export function FilterPanel(props: {
  id: string
  legend: string
  hint: string
  clearLabel: string
  showClear: boolean
  onClear: () => void
  onClose: () => void
  children: ReactNode
}) {
  return (
    <fieldset
      id={props.id}
      className="flex min-w-0 flex-col"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          props.onClose()
        }
      }}
    >
      <legend className="sr-only">{props.legend}</legend>
      <p className="pb-1 text-sm text-tinta-suave">{props.hint}</p>
      <ul className="flex flex-col">{props.children}</ul>
      <div className="mt-1 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={props.onClose}
          className={`flex-1 ${secondaryButtonClass}`}
        >
          Pronto
        </button>
        {props.showClear && (
          <button
            type="button"
            onClick={props.onClear}
            className={`inline-flex min-h-11 items-center rounded-md px-1 font-interface text-sm font-medium text-tinta underline decoration-dotted underline-offset-2 ${focusRing}`}
          >
            {props.clearLabel}
          </button>
        )}
      </div>
    </fieldset>
  )
}
