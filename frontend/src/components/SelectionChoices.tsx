import type { ReactElement } from 'react'
import { MENU_MIN_OPTIONS, optionLabel } from '../selections'
import { fieldClass, inlineButtonClass } from '../styles'
import type { Selection } from '../types'
import SelectionMenu from './SelectionMenu'

// Lápis da sessão: cada campo mostra o que vale na sessão, e o registro é o padrão.
// Sem esta prop (os formulários do registro), tudo fica como sempre foi
export type InheritFromRecord = {
  // 1ª opção do <select>, no lugar de "Nenhuma": "Como no registro: estudo"
  noneLabel: (selection: Selection) => string
  // A sessão difere do registro nesta seleção
  own: (selection: Selection) => boolean
  // Volta a seguir o registro (só a múltipla tem o botão; a única tem a 1ª opção)
  reset: (selectionId: string) => void
}

const OWN_MARKER = ' · só nesta sessão'

// Um grupo de seleções do formulário. Quem decide quais aparecem, e onde, é o
// formulário; o valor vem do useSelectionChoices. Sempre empilhado: mora
// dentro de cartões estreitos
function SelectionChoices(props: {
  selections: Selection[]
  valueOf: (selection: Selection) => string[]
  onChange: (selectionId: string, optionIds: string[]) => void
  // Arquivadas que já estavam no registro: continuam escolhíveis aqui
  keptOptionIds?: string[]
  inherit?: InheritFromRecord
}) {
  if (props.selections.length === 0) return null
  const { inherit } = props
  const marker = (selection: Selection) =>
    inherit?.own(selection) ? (
      <span data-own-marker="">{OWN_MARKER}</span>
    ) : null
  // A múltipla que difere do registro ganha, embaixo, o caminho de volta
  const withReset = (selection: Selection, field: ReactElement) =>
    inherit?.own(selection) ? (
      <div key={selection.id} className="flex flex-col gap-1">
        {field}
        <button
          type="button"
          data-inherit-reset=""
          onClick={() => inherit.reset(selection.id)}
          className={`inline-flex min-h-11 items-center self-start text-sm text-tinta-suave ${inlineButtonClass}`}
        >
          Voltar ao registro
        </button>
      </div>
    ) : (
      field
    )
  return (
    <div data-selection-block className="flex flex-col gap-3">
      {props.selections.map((selection) => {
        const value = props.valueOf(selection)
        const options = selection.options
          .filter(
            (option) =>
              option.active || props.keptOptionIds?.includes(option.id),
          )
          .sort((a, b) => a.position - b.position)
        // 3 ou mais opções mostradas: menu; com 1 ou 2, as caixinhas de sempre
        if (selection.multiple && options.length >= MENU_MIN_OPTIONS) {
          return withReset(
            selection,
            <SelectionMenu
              key={selection.id}
              name={selection.name}
              options={options}
              value={value}
              onChange={(optionIds) => props.onChange(selection.id, optionIds)}
              marker={marker(selection)}
            />,
          )
        }
        return selection.multiple ? (
          withReset(
            selection,
            <fieldset key={selection.id} className="flex flex-col">
              <legend className="mb-1.5 text-sm text-tinta-suave [overflow-wrap:anywhere]">
                {selection.name}
                {marker(selection)}
              </legend>
              {options.map((option) => (
                <label
                  key={option.id}
                  className="flex min-h-11 items-center gap-2 text-sm"
                >
                  <input
                    type="checkbox"
                    checked={value.includes(option.id)}
                    onChange={(event) =>
                      props.onChange(
                        selection.id,
                        event.target.checked
                          ? [...value, option.id]
                          : value.filter((id) => id !== option.id),
                      )
                    }
                    className="h-4 w-4 shrink-0"
                  />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {optionLabel(option)}
                  </span>
                </label>
              ))}
            </fieldset>,
          )
        ) : (
          <label key={selection.id} className="flex flex-col gap-1.5">
            <span className="text-sm text-tinta-suave [overflow-wrap:anywhere]">
              {selection.name}
              {marker(selection)}
            </span>
            <select
              value={value[0] ?? ''}
              onChange={(event) =>
                props.onChange(
                  selection.id,
                  event.target.value ? [event.target.value] : [],
                )
              }
              className={fieldClass}
            >
              <option value="">
                {inherit ? inherit.noneLabel(selection) : 'Nenhuma'}
              </option>
              {options.map((option) => (
                <option key={option.id} value={option.id}>
                  {optionLabel(option)}
                </option>
              ))}
            </select>
          </label>
        )
      })}
    </div>
  )
}

export default SelectionChoices
