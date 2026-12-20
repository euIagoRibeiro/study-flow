import { useState } from 'react'
import { getDaysByTag } from '../api/dashboard'
import { periodNoun, type Period } from '../painel'
import { secondaryButtonClass } from '../styles'
import { contextLine, dayRows } from '../tagDays'
import type { Tag } from '../types'
import { useFetched } from '../useFetched'
import DaysTable from './DaysTable'

// Painel, dias por tag: em quantos dias cada tag teve tempo no período. Sem contexto aberto, os contextos; com
// ?contexto=, as subtags dele e uma linha com o total do próprio contexto. A rota devolve todas as tags de uma vez:
// abrir ou fechar um contexto não refaz o pedido (só período e fuso na chave). Pedido e falha próprios
function DaysByTagSection(props: {
  period: Period
  zone: string
  tags: Tag[]
  context: Tag | null
  onOpen: (contextId: string) => void
}) {
  const { period, zone, context } = props
  const [attempt, setAttempt] = useState(0)
  const days = useFetched(
    `${period.start.toISOString()}|${period.end.toISOString()}|${zone}|${attempt}`,
    () => getDaysByTag(period.start, period.end, zone),
  )
  const noun = periodNoun[period.kind]
  const items = days?.data?.items ?? []
  const rows = days?.data ? dayRows(items, props.tags, context?.id ?? null) : []

  return (
    <section aria-label="Dias por tag" className="flex flex-col gap-3">
      <h2 className="font-titulo text-base font-semibold">Dias por tag</h2>
      <p className="font-texto text-meta text-tinta-suave">
        Dias com estudo em cada tag {noun}. A tag inclui as subtags.
      </p>
      {days === null ? (
        <p className="text-sm text-tinta-suave">Carregando…</p>
      ) : !days.data ? (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 rounded-cartao border border-alerta/40 bg-alerta/[0.08] px-4 py-4"
        >
          <p className="font-semibold text-alerta">
            Não foi possível carregar os dias por tag.
          </p>
          <button
            type="button"
            onClick={() => setAttempt((n) => n + 1)}
            className={secondaryButtonClass}
          >
            Tentar de novo
          </button>
        </div>
      ) : (
        <>
          {context && (
            <h3
              className="font-titulo text-sm font-semibold break-words"
              data-days-context
            >
              {contextLine(
                context.name,
                items.find((item) => item.tagId === context.id),
              )}
            </h3>
          )}
          {rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-tinta-suave">
              {context
                ? `Nenhum dia com estudo em ${context.name} ${noun}.`
                : `Nenhum dia com estudo ${noun}.`}
            </p>
          ) : (
            <DaysTable
              caption={
                context
                  ? `Dias com estudo por tag em ${context.name}`
                  : 'Dias com estudo por tag'
              }
              rows={rows}
              onOpen={props.onOpen}
            />
          )}
        </>
      )}
    </section>
  )
}

export default DaysByTagSection
