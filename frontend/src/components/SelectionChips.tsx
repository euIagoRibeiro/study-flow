import { selectionChips } from '../selections'
import { tagChipClass } from '../styles'
import type { TagIndex } from '../tags'
import type { ExecutionSelection, Selection } from '../types'

// As escolhas de um registro: um chip por seleção, com todas as opções. Lista
// própria, fora da de tags: a seleção global vale em registro sem tag.
// `varies`: as seleções em que alguma sessão difere do registro ganham
// " · varia por sessão" (ou só "varia por sessão", se o registro não tem valor)
function SelectionChips(props: {
  recorded: ExecutionSelection[]
  selections: Selection[]
  tagsById: TagIndex
  varies?: string[]
  label?: string
}) {
  const varies = props.varies ?? []
  const chips = selectionChips(
    props.recorded,
    props.selections,
    props.tagsById,
    varies,
  )
  if (chips.length === 0) return null
  return (
    <ul
      data-selection-chips
      aria-label={props.label ?? 'Seleções'}
      className="flex flex-wrap gap-1.5 py-0.5"
    >
      {chips.map((chip) => (
        <li key={chip.id} className={tagChipClass}>
          <span className="wrap-anywhere">{`${chip.name}: `}</span>
          {chip.options.length > 0 && (
            <span className="font-semibold wrap-anywhere text-tinta">
              {chip.options.join(', ')}
            </span>
          )}
          {/* O espaço do começo não aparece (início de item flex), mas fica no
              texto: sem ele, "estudo· varia por sessão" */}
          {varies.includes(chip.id) && (
            <span data-varies="" className="wrap-anywhere">
              {chip.options.length > 0
                ? ' · varia por sessão'
                : 'varia por sessão'}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

export default SelectionChips
