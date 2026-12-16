import { formatDuration } from '../dates'
import { textButtonClass } from '../styles'
import type { DayRow } from '../tagDays'

// Dias por tag: "Tag | Dias (o intervalo embaixo) | Tempo", no molde da TimeTable (nome com o mínimo de 10 caracteres e
// quebra só como último recurso; números à direita, sem quebrar). O nome do contexto abre o contexto: o botão tem no
// mínimo 44 px de altura e come o respiro da célula (-my-1), então o alvo cresce com o nome e nunca invade a linha vizinha
function DaysTable(props: {
  caption: string
  rows: DayRow[]
  onOpen: (key: string) => void
}) {
  return (
    // @container: o intervalo longo só quebra no " a " quando a coluna tem menos de 19rem (só em 320, com ou sem a barra de
    // rolagem: 273 ou 288 px; em 360 são 313 ou 328). O pior caso numa linha pede ~289 px; 19rem deixa folga
    <div className="@container">
      <table className="w-full text-left">
        <caption className="sr-only">{props.caption}</caption>
        <thead className="text-meta text-tinta-suave">
          <tr>
            <th scope="col" className="pb-1 font-normal">
              Tag
            </th>
            <th scope="col" className="pb-1 pl-1.5 text-right font-normal">
              Dias
            </th>
            <th scope="col" className="pb-1 pl-1.5 text-right font-normal">
              Tempo
            </th>
          </tr>
        </thead>
        <tbody className="font-dados tabular-nums">
          {props.rows.map((row) => (
            <tr key={row.key} className="border-t border-linha">
              <td className="py-1 pr-1.5 wrap-anywhere">
                <span className="flex min-h-9 items-center">
                  {row.opens ? (
                    <button
                      type="button"
                      onClick={() => props.onOpen(row.key)}
                      className={`-my-1 min-h-11 min-w-[10ch] text-left underline decoration-dotted underline-offset-2 ${textButtonClass}`}
                    >
                      <span>
                        {row.name}
                        {row.archived && (
                          <span className="text-tinta-suave"> (arquivada)</span>
                        )}
                      </span>
                    </button>
                  ) : (
                    <span className="min-w-[10ch]">
                      {row.name}
                      {row.archived && (
                        <span className="text-tinta-suave"> (arquivada)</span>
                      )}
                    </span>
                  )}
                </span>
              </td>
              <td className="py-1 pl-1.5 text-right whitespace-nowrap">
                <span className="block">{row.days}</span>
                <span className="block text-meta text-tinta-suave">
                  {row.rangeParts.length === 2 ? (
                    <>
                      {row.rangeParts[0]}{' '}
                      <span className="@max-[19rem]:block">
                        {row.rangeParts[1]}
                      </span>
                    </>
                  ) : (
                    row.range
                  )}
                </span>
              </td>
              <td className="py-1 pl-1.5 text-right whitespace-nowrap">
                {formatDuration(row.seconds * 1000)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default DaysTable
