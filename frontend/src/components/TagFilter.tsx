import type { ReactNode } from 'react'
import { isIncluded, toggleTag, type ParentOf } from '../historyTags'
import { focusRing } from '../styles'
import { compareNames } from '../tags'
import type { Tag } from '../types'
import { ChevronDownIcon } from './icons'

// Ativas primeiro, pelo nome; arquivadas no fim de cada nível
function ordered(tags: Tag[]): Tag[] {
  return [...tags].sort(
    (a, b) =>
      Number(!a.active) - Number(!b.active) || compareNames(a.name, b.name),
  )
}

// As caixinhas do filtro de tags do Histórico, em árvore: contextos recolhidos (o ▸ abre os filhos e
// netos), filha de uma escolhida aparece marcada e inativa (" · incluída"), arquivadas no fim de cada nível.
// O gatilho e o painel são do FilterMenu (quem usa monta); quais contextos estão abertos fica com quem usa
function TagFilter(props: {
  tags: Tag[]
  parentOf: ParentOf
  chosen: string[]
  onChange: (ids: string[]) => void
  expanded: string[]
  onExpandedChange: (ids: string[]) => void
}) {
  const childrenOf = (id: string | null) =>
    ordered(props.tags.filter((t) => t.parentId === id))
  const expanded = props.expanded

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
                props.onExpandedChange(
                  shown
                    ? expanded.filter((id) => id !== tag.id)
                    : [...expanded, tag.id],
                )
              }
              className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-controle text-tinta-suave hover:bg-tinta/[0.07] hover:text-tinta ${focusRing}`}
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

  return <>{childrenOf(null).map((root) => row(root, 0))}</>
}

export default TagFilter
