import { Link } from 'react-router'
import { useId } from 'react'
import { fieldClass, focusRing } from '../styles'
import { compareNames, indexTags } from '../tags'
import type { Tag } from '../types'

const LEGACY = '__legacy'

// Um caminho só por registro: um campo por nível (contexto › subtag ›
// subtag). O 2º e o 3º só aparecem quando há o que escolher; trocar um
// campo limpa os de baixo. Controlado: quem guarda o caminho é o formulário
function TagFields(props: {
  tags: Tag[]
  value: string[]
  onChange: (path: string[]) => void
  // Arquivadas que já estavam no registro: continuam escolhíveis aqui
  keep?: string[]
  // Registro antigo com mais de uma folha: o campo logo abaixo de value
  // mostra "N temas (registro antigo)" até a pessoa mexer nas tags
  legacyCount?: number
  // Na tela de tags (obra): outro título, e sem o link pra própria tela
  title?: string
  manageLink?: boolean
  rootNone?: string // a 1ª opção do contexto (caminho obrigatório na obra)
}) {
  const titleId = useId()
  const byId = indexTags(props.tags)
  const available = (tag: Tag) => tag.active || props.keep?.includes(tag.id)
  const childrenOf = (parentId: string | null) =>
    props.tags
      .filter((tag) => tag.parentId === parentId && available(tag))
      .sort((a, b) => compareNames(a.name, b.name))

  const roots = childrenOf(null)
  // Nenhuma tag pra escolher: o formulário fica como era antes das tags
  if (roots.length === 0) return null

  const chosen = props.value.map((id) => byId.get(id))
  const [root, middle] = chosen
  const levels = [
    { label: 'Contexto', none: props.rootNone ?? 'Sem tag', options: roots },
    root && {
      label: `Em ${root.name}`,
      none: 'Nenhuma',
      options: childrenOf(root.id),
    },
    root &&
      middle && {
        label: `Em ${root.name} › ${middle.name}`,
        none: 'Nenhuma',
        options: childrenOf(middle.id),
      },
  ]

  const legacyLevel = props.legacyCount ? props.value.length : -1

  function choose(level: number, id: string) {
    if (id === LEGACY) return
    const next = props.value.slice(0, level)
    if (id) next.push(id)
    props.onChange(next)
  }

  return (
    <div role="group" aria-labelledby={titleId} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span
          id={titleId}
          className="text-sm whitespace-nowrap text-tinta-suave"
        >
          {props.title ?? 'Tags (opcional)'}
        </span>
        {props.manageLink !== false && (
          <Link
            to="/tags"
            className={`relative text-meta whitespace-nowrap text-tinta-suave underline decoration-dotted underline-offset-2 after:absolute after:inset-x-0 after:-top-3.5 after:-bottom-3 hover:text-tinta ${focusRing}`}
          >
            gerenciar tags
          </Link>
        )}
      </div>
      {levels.map(
        (level, index) =>
          level &&
          level.options.length > 0 && (
            <label key={level.label} className="flex flex-col gap-1.5">
              <span className="text-sm text-tinta-suave">{level.label}</span>
              <select
                value={
                  index === legacyLevel ? LEGACY : (props.value[index] ?? '')
                }
                onChange={(event) => choose(index, event.target.value)}
                className={fieldClass}
              >
                <option value="">{level.none}</option>
                {index === legacyLevel && (
                  <option value={LEGACY}>
                    {props.legacyCount} temas (registro antigo)
                  </option>
                )}
                {level.options.map((tag) => (
                  <option key={tag.id} value={tag.id}>
                    {tag.active ? tag.name : `${tag.name} (arquivada)`}
                  </option>
                ))}
              </select>
            </label>
          ),
      )}
      {legacyLevel >= 0 && (
        <p className="font-texto text-meta text-tinta-suave">
          Este registro tem {props.legacyCount} temas, de antes da regra de um
          por registro. Se você não mexer nas tags, eles continuam como estão.
        </p>
      )}
    </div>
  )
}

export default TagFields
