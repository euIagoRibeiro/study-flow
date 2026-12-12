import { secondaryButtonClass } from '../styles'
import type { UnsavedItem } from '../unsavedItems'
import FormError from './FormError'

function messages(item: UnsavedItem): string[] {
  const which = item.number === null ? 'da sessão' : `da sessão ${item.number}`
  const gone = 'some se você sair desta tela.'
  if (item.note && item.choices && !item.tooLong) {
    return [
      `A nota e as escolhas ${which} não foram salvas. Elas somem se você sair desta tela.`,
    ]
  }
  return [
    ...(item.note
      ? [
          item.tooLong
            ? `A nota ${which} passa do limite e não foi salva. Ela ${gone}`
            : `A nota ${which} não foi salva. Ela ${gone}`,
        ]
      : []),
    ...(item.choices
      ? [
          `As escolhas ${which} não foram salvas. Elas somem se você sair desta tela.`,
        ]
      : []),
  ]
}

// Notas e escolhas de sessão que a tela não conseguiu gravar (das sessões anteriores, ou de uma já
// finalizada): só existem na memória desta tela e somem ao sair dela. Nunca mostra o texto nem as escolhas
function UnsavedNotes(props: {
  items: UnsavedItem[]
  onRetry: (entryId: string) => void
}) {
  if (props.items.length === 0) return null
  return (
    <div className="flex flex-col gap-2" data-unsaved-notes="">
      {props.items.map((item) => (
        <div key={item.id} className="flex flex-col items-start gap-2">
          {messages(item).map((text) => (
            <FormError key={text}>{text}</FormError>
          ))}
          {/* Nota longa demais sozinha: tentar de novo não adianta */}
          {(item.choices || !item.tooLong) && (
            <button
              type="button"
              onClick={() => props.onRetry(item.id)}
              className={secondaryButtonClass}
            >
              Tentar de novo
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

export default UnsavedNotes
