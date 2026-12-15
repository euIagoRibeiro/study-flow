import type { Tag, Work } from '../types'
import { workFilterParts, workGroups } from '../works'

// As caixinhas do filtro por obra do Histórico: lista plana na ordem do campo Obra do Registrar (em
// andamento primeiro; as outras pelo status, com ele no nome). O gatilho e o painel são do FilterMenu
function WorkFilter(props: {
  works: Work[]
  tags: Tag[]
  repeated: Set<string>
  chosen: string[]
  onChange: (ids: string[]) => void
}) {
  const { inProgress, others } = workGroups(props.works)
  return (
    <>
      {[...inProgress, ...others].map((work) => {
        const parts = workFilterParts(work, props.repeated, props.tags)
        return (
          <li key={work.id}>
            <label className="flex min-h-11 min-w-0 items-center gap-2 text-sm text-tinta">
              <input
                type="checkbox"
                checked={props.chosen.includes(work.id)}
                onChange={() =>
                  props.onChange(
                    props.chosen.includes(work.id)
                      ? props.chosen.filter((id) => id !== work.id)
                      : [...props.chosen, work.id],
                  )
                }
                className="h-4 w-4 shrink-0"
              />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {parts.title}
                {parts.status && (
                  <span className="text-tinta-suave"> {parts.status}</span>
                )}
                {parts.type && (
                  <span className="text-tinta-suave"> · {parts.type}</span>
                )}
              </span>
            </label>
          </li>
        )
      })}
    </>
  )
}

export default WorkFilter
