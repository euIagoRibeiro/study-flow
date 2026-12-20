import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react'
import { focusRing, secondaryButtonClass } from '../styles'
import { useSheetMode } from '../useSheetMode'
import { ChevronDownIcon } from './icons'

// As peças comuns dos filtros de escolha do Histórico (Tags, Obras): o gatilho no molde do seletor de
// Frequência, que vira chip quando há escolha, e o painel de caixinhas flutuante (folha ou popover), que
// não empurra a lista. O que cada filtro lista fica com ele; a escolha mora na URL (quem usa)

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

type PanelProps = {
  id: string
  legend: string
  hint: string
  clearLabel: string
  showClear: boolean
  anchor: RefObject<HTMLButtonElement | null>
  onClear: () => void
  // close devolve o foco ao gatilho; dismiss não move o foco (clique fora, Tab para fora do popover)
  onClose: () => void
  onDismiss: () => void
  children: ReactNode
}

// Folha inferior modal em tela estreita ou baixa, popover ancorado ao gatilho no resto. O modo é o da
// abertura: se a janela cruzar o limite com o painel aberto, ele fecha
export function FilterPanel(props: PanelProps) {
  const sheetNow = useSheetMode()
  const [sheet] = useState(sheetNow)
  const { onClose } = props
  useEffect(() => {
    if (sheetNow !== sheet) onClose()
  }, [sheetNow, sheet, onClose])
  return sheet ? <Sheet {...props} /> : <Popover {...props} />
}

// Dica e lista numa área com rolagem própria; "Pronto" e "Limpar" fora dela, sempre à vista. A área é
// uma div em volta do fieldset: o fieldset como contêiner flex não limita a altura (a lista não rolava)
function Choices(props: PanelProps & { pad: string; footPad: string }) {
  return (
    <>
      <div
        data-filter-scroll
        className={`min-h-0 flex-1 scroll-py-1 overflow-y-auto overscroll-contain ${props.pad}`}
      >
        <fieldset className="min-w-0">
          <legend className="sr-only">{props.legend}</legend>
          <p className="pb-1 text-sm text-tinta-suave">{props.hint}</p>
          <ul className="flex flex-col">{props.children}</ul>
        </fieldset>
      </div>
      <div
        className={`flex shrink-0 flex-wrap items-center gap-3 border-t border-linha ${props.footPad}`}
      >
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
            className={`inline-flex min-h-11 items-center rounded-texto px-1 font-interface text-sm font-medium text-tinta underline decoration-dotted underline-offset-2 ${focusRing}`}
          >
            {props.clearLabel}
          </button>
        )}
      </div>
    </>
  )
}

function Sheet(props: PanelProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  // Modal na camada de cima (acima da barra de vidro, o resto inerte) e a página parada embaixo
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const html = document.documentElement
    const saved = [html.style.overflow, html.style.scrollbarGutter]
    html.style.overflow = 'hidden'
    html.style.scrollbarGutter = 'stable'
    dialog.showModal()
    return () => {
      if (dialog.open) dialog.close()
      html.style.overflow = saved[0]
      html.style.scrollbarGutter = saved[1]
    }
  }, [])

  // O foco dá a volta dentro da folha nos dois sentidos
  function trapTab(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== 'Tab' || !ref.current) return
    const items = [
      ...ref.current.querySelectorAll<HTMLElement>('button, input'),
    ].filter(
      (el) =>
        !(el as HTMLButtonElement | HTMLInputElement).disabled &&
        el.getClientRects().length > 0,
    )
    if (items.length === 0) return
    const first = items[0]
    const last = items[items.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  // Escape (cancel nativo), toque no fundo (o alvo é o próprio dialog) e o fechamento nativo sem cancel
  // passam pelo mesmo onClose do "Pronto"
  return (
    <dialog
      ref={ref}
      id={props.id}
      data-filter-panel="folha"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault()
        props.onClose()
      }}
      // Só se ela continua fechada: o close() da limpeza (no StrictMode, montar de novo) chega depois
      onClose={() => {
        if (!ref.current?.open) props.onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose()
      }}
      onKeyDown={trapTab}
      className="inset-x-0 top-auto bottom-0 mx-auto mb-0 max-h-[85dvh] w-full max-w-xl animate-folha flex-col overflow-hidden rounded-t-cartao border-0 bg-superficie p-0 text-tinta backdrop:animate-folha-fundo backdrop:bg-black/40 open:flex"
    >
      <div className="flex min-h-0 flex-1 flex-col">
        <div
          aria-hidden="true"
          className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-tinta-suave/40"
        />
        <h2
          id={titleId}
          className="shrink-0 px-4 pt-3 pb-1 font-titulo text-base font-semibold"
        >
          {props.legend}
        </h2>
        <Choices
          {...props}
          pad="px-4 pb-1"
          footPad="px-4 pt-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
        />
      </div>
    </dialog>
  )
}

const POPOVER_MAX = 448 // 28rem
const POPOVER_GAP = 6
const POPOVER_EDGE = 12
const POPOVER_MIN = 240

function Popover(props: PanelProps) {
  const ref = useRef<HTMLDivElement>(null)
  const { anchor, onDismiss } = props

  // Borda esquerda na do gatilho, limitada à faixa; para baixo, ou para cima se embaixo couber menos de
  // 240 px e em cima (abaixo do topo fixo, o scroll-padding-top) couber mais
  useLayoutEffect(() => {
    const panel = ref.current
    if (!panel) return
    function place() {
      const box = anchor.current?.getBoundingClientRect()
      const parent = panel?.offsetParent?.getBoundingClientRect()
      if (!panel || !box || !parent) return
      const reserved =
        parseFloat(
          getComputedStyle(document.documentElement).scrollPaddingTop,
        ) || 0
      const below = window.innerHeight - box.bottom - POPOVER_GAP - POPOVER_EDGE
      const above = box.top - reserved - POPOVER_GAP - POPOVER_EDGE
      const up = below < POPOVER_MIN && above > below
      panel.style.maxHeight = `${Math.max(0, Math.min(POPOVER_MAX, up ? above : below))}px`
      panel.style.left = `${Math.min(
        Math.max(box.left - parent.left, 0),
        Math.max(0, parent.width - panel.offsetWidth),
      )}px`
      panel.style.top = up
        ? 'auto'
        : `${box.bottom - parent.top + POPOVER_GAP}px`
      panel.style.bottom = up
        ? `${parent.bottom - box.top + POPOVER_GAP}px`
        : 'auto'
      panel.dataset.direction = up ? 'up' : 'down'
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor])

  // Clique fora (fora do painel e do gatilho) fecha sem mover o foco. Escape com o foco fora dos dois (no
  // Safari, clicar no gatilho não dá foco a ele) também fecha, e o foco vai ao gatilho
  const { onClose } = props
  useEffect(() => {
    function down(event: PointerEvent) {
      const target = event.target as Node
      if (ref.current?.contains(target) || anchor.current?.contains(target))
        return
      onDismiss()
    }
    function key(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      event.preventDefault()
      onClose()
    }
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('keydown', key)
    }
  }, [anchor, onDismiss, onClose])

  return (
    <div
      ref={ref}
      id={props.id}
      data-filter-panel="popover"
      className="absolute z-20 flex w-[22rem] max-w-full flex-col overflow-hidden rounded-cartao border border-linha bg-superficie text-tinta shadow-lg shadow-black/10"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          props.onClose()
        }
      }}
      // Tab para fora do painel (e não para o gatilho) fecha, sem mover o foco
      onBlur={(event) => {
        const next = event.relatedTarget
        if (
          next instanceof Node &&
          !event.currentTarget.contains(next) &&
          !anchor.current?.contains(next)
        )
          onDismiss()
      }}
    >
      <Choices {...props} pad="px-3.5 pt-3 pb-1" footPad="px-3.5 pt-2 pb-3" />
    </div>
  )
}
