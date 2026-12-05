import { secondaryButtonClass } from '../styles'
import FormError from './FormError'

// Notas de sessão que a tela não conseguiu gravar (das sessões anteriores, ou de uma já finalizada): o texto
// só existe na memória desta tela e some ao sair dela. Nunca mostra o texto da nota
function UnsavedNotes(props: {
  items: { id: string; number: number | null; tooLong: boolean }[]
  onRetry: (entryId: string) => void
}) {
  if (props.items.length === 0) return null
  return (
    <div className="flex flex-col gap-2" data-unsaved-notes="">
      {props.items.map((item) => {
        const which =
          item.number === null ? 'da sessão' : `da sessão ${item.number}`
        return (
          <div key={item.id} className="flex flex-col items-start gap-2">
            <FormError>
              {item.tooLong
                ? `A nota ${which} passa do limite e não foi salva. Ela some se você sair desta tela.`
                : `A nota ${which} não foi salva. Ela some se você sair desta tela.`}
            </FormError>
            {!item.tooLong && (
              <button
                type="button"
                onClick={() => props.onRetry(item.id)}
                className={secondaryButtonClass}
              >
                Tentar de novo
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

export default UnsavedNotes
