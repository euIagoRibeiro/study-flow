import { useId, useRef, useState, type ReactNode } from 'react'
import {
  isIncluded,
  tagTriggerText,
  toggleTag,
  type ParentOf,
} from '../historyTags'
import { focusRing, secondaryButtonClass } from '../styles'
import { compareNames, indexTags, tagPath } from '../tags'
import type { Tag } from '../types'
import { ChevronDownIcon } from './icons'

// Ativas primeiro, pelo nome; arquivadas no fim de cada nível
function ordered(tags: Tag[]): Tag[] {
  return [...tags].sort(
    (a, b) =>
      Number(!a.active) - Number(!b.active) || compareNames(a.name, b.name),
  )
}

// Filtro de tags do Histórico: o gatilho na linha da Frequência (`before`) e as caixinhas no
// fluxo, abaixo da linha (nada flutua). Contextos recolhidos; a escolha mora na URL (quem usa)
function TagFilter(props: {
  tags: Tag[]
  parentOf: ParentOf
  chosen: string[]
  onChange: (ids: string[]) => void
  before: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState<string[]>([])
  const trigger = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const byId = indexTags(props.tags)
  const chosenTags = props.chosen.map((id) => byId.get(id)).filter((t) => !!t)
  const childrenOf = (id: string | null) =>
    ordered(props.tags.filter((t) => t.parentId === id))
  const active = chosenTags.length > 0
  const visible = tagTriggerText(chosenTags.map((t) => t.name))
  const accessible = active
    ? chosenTags.map((t) => tagPath(t, byId)).join(', ')
    : 'Todas'

  function close() {
    setOpen(false)
    trigger.current?.focus()
  }

  function row(tag: Tag, depth: number): ReactNode {
    const included = isIncluded(tag.id, props.chosen, props.parentOf)
    const checked = included || props.chosen.includes(tag.id)
    const kids = childrenOf(tag.id)
    const isRoot = depth === 0
    const shown = !isRoot || expanded.includes(tag.id)
    const inside = isRoot
      ? props.chosen.filter(
          (id) => id !== tag.id && isIncluded(id, [tag.id], props.parentOf),
        ).length
      : 0
    return (
      <li key={tag.id}>
        <div className="flex items-center gap-1">
          <label
            className={`flex min-h-11 min-w-0 flex-1 items-center gap-2 text-sm ${
              included ? 'text-tinta-suave' : 'text-tinta'
            }`}
            style={{ paddingLeft: `${depth * 20}px` }}
          >
            <input
              type="checkbox"
              checked={checked}
              disabled={included}
              onChange={() =>
                props.onChange(toggleTag(props.chosen, tag.id, props.parentOf))
              }
              className="h-4 w-4 shrink-0"
            />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {tag.name}
              {!tag.active && (
                <span className="text-tinta-suave"> (arquivada)</span>
              )}
              {included && ' · incluída'}
              {isRoot && !shown && inside > 0 && (
                <span className="text-tinta-suave">
                  {' '}
                  · {inside} {inside === 1 ? 'escolhida' : 'escolhidas'}
                </span>
              )}
            </span>
          </label>
          {isRoot && kids.length > 0 && (
            <button
              type="button"
              aria-expanded={shown}
              aria-label={`Subtags de ${tag.name}`}
              onClick={() =>
                setExpanded((list) =>
                  shown
                    ? list.filter((id) => id !== tag.id)
                    : [...list, tag.id],
                )
              }
              className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-tinta-suave hover:bg-tinta/[0.07] hover:text-tinta ${focusRing}`}
            >
              <ChevronDownIcon
                className={`h-5 w-5 ${shown ? '' : '-rotate-90'}`}
              />
            </button>
          )}
        </div>
        {shown && kids.length > 0 && (
          <ul className="flex flex-col">
            {kids.map((kid) => row(kid, depth + 1))}
          </ul>
        )}
      </li>
    )
  }

  if (props.tags.length === 0) return <>{props.before}</>

  return (
    <>
      <div className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-6">
        {props.before}
        <div
          data-tag-filter
          className="flex h-9 min-w-0 items-center gap-2 font-dados text-meta text-tinta-suave"
        >
          <span aria-hidden="true" className="shrink-0">
            Tags
          </span>
          <button
            ref={trigger}
            type="button"
            aria-label={`Tags: ${accessible}`}
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            onClick={() => (open ? close() : setOpen(true))}
            className={`relative inline-flex max-w-full min-w-0 items-center gap-1 font-interface text-sm after:absolute after:inset-x-0 ${focusRing} ${
              active
                ? 'h-9 rounded-full border border-tinta bg-tinta px-3 font-semibold text-papel after:-top-px after:-bottom-[9px]'
                : 'h-7 border-b-2 border-transparent px-0.5 font-medium hover:text-tinta after:-top-1 after:-bottom-3.5'
            }`}
          >
            <span className="min-w-0 truncate">{visible}</span>
            <ChevronDownIcon className="h-3.5 w-3.5 shrink-0" />
          </button>
        </div>
      </div>
      {open && (
        <fieldset
          id={panelId}
          className="flex min-w-0 flex-col"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              close()
            }
          }}
        >
          <legend className="sr-only">Tags</legend>
          <p className="pb-1 text-sm text-tinta-suave">
            Cada tag inclui as subtags. Aparece o que estiver em qualquer uma.
          </p>
          <ul className="flex flex-col">
            {childrenOf(null).map((root) => row(root, 0))}
          </ul>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={close}
              className={`flex-1 ${secondaryButtonClass}`}
            >
              Pronto
            </button>
            {active && (
              <button
                type="button"
                onClick={() => props.onChange([])}
                className={`inline-flex min-h-11 items-center rounded-md px-1 font-interface text-sm font-medium text-tinta underline decoration-dotted underline-offset-2 ${focusRing}`}
              >
                Limpar tags
              </button>
            )}
          </div>
        </fieldset>
      )}
    </>
  )
}

export default TagFilter
