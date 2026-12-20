import { useState } from 'react'
import { getTimeBySelection } from '../api/dashboard'
import { formatDuration } from '../dates'
import { categoryAt, periodNoun, type Period } from '../painel'
import {
  INTRO,
  MULTIPLE_WARNING,
  scopeLine,
  selectionBlocks,
} from '../selectionTime'
import { secondaryButtonClass } from '../styles'
import type { Selection, Tag } from '../types'
import { useFetched } from '../useFetched'
import HorizontalBars from './HorizontalBars'
import StackedBar from './StackedBar'
import TimeTable from './TimeTable'

// Painel, seleções: o tempo de cada seleção por opção, contado por sessão. Só o período vale (como
// Medidas): o contexto aberto e as tags escolhidas não mudam esta seção. Pedido e falha próprios
function SelectionTimeSection(props: {
  period: Period
  zone: string
  selections: Selection[]
  tags: Tag[]
}) {
  const { period, zone } = props
  const [attempt, setAttempt] = useState(0)
  const times = useFetched(
    `${period.start.toISOString()}|${period.end.toISOString()}|${zone}|${attempt}`,
    () => getTimeBySelection(period.start, period.end, zone),
  )
  const tagsById = new Map(props.tags.map((tag) => [tag.id, tag]))
  const blocks = times?.data
    ? selectionBlocks(times.data.items, props.selections, tagsById)
    : []
  const duration = (seconds: number) => formatDuration(seconds * 1000)

  return (
    <section aria-label="Seleções" className="flex flex-col gap-3">
      <h2 className="font-titulo text-base font-semibold">Seleções</h2>
      <p className="font-texto text-meta text-tinta-suave">{INTRO}</p>
      {times === null ? (
        <p className="text-sm text-tinta-suave">Carregando…</p>
      ) : !times.data ? (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 rounded-cartao border border-alerta/40 bg-alerta/[0.08] px-4 py-4"
        >
          <p className="font-semibold text-alerta">
            Não foi possível carregar as seleções.
          </p>
          <button
            type="button"
            onClick={() => setAttempt((n) => n + 1)}
            className={secondaryButtonClass}
          >
            Tentar de novo
          </button>
        </div>
      ) : blocks.length === 0 ? (
        <p className="py-6 text-center text-sm text-tinta-suave">
          Nenhuma seleção escolhida {periodNoun[period.kind]}.
        </p>
      ) : (
        <div className="flex flex-col gap-5">
          {blocks.map((block) => (
            <div
              key={block.key}
              data-selection-time={block.multiple ? 'multipla' : 'unica'}
              className="flex flex-col gap-2"
            >
              <h3 className="font-titulo text-base font-semibold break-words">
                {block.name}
              </h3>
              <p className="-mt-1 font-dados text-meta text-tinta-suave tabular-nums break-words">
                {scopeLine(block, duration(block.baseSeconds))}
              </p>
              {block.multiple ? (
                <HorizontalBars
                  label={`Barras do tempo por opção em ${block.name} (os números estão na tabela abaixo)`}
                  bars={block.rows.map((row) => ({
                    key: row.key,
                    name: row.name,
                    seconds: row.seconds,
                    color: categoryAt(row.category).color,
                  }))}
                />
              ) : (
                <StackedBar
                  label={`Barra do tempo por opção em ${block.name} (os números estão na tabela abaixo)`}
                  segments={block.segments.map((segment) => ({
                    key: segment.key,
                    seconds: segment.seconds,
                    color: categoryAt(segment.category).color,
                  }))}
                />
              )}
              <TimeTable
                caption={`Tempo dedicado por opção em ${block.name}`}
                head="Opção"
                percentOf={block.percentOf}
                rows={block.rows.map((row) => ({
                  key: row.key,
                  name: row.name,
                  seconds: row.seconds,
                  dot: categoryAt(row.category).dot,
                }))}
              />
              {block.multiple && (
                <>
                  <p className="font-texto text-meta text-tinta-suave">
                    {MULTIPLE_WARNING}
                  </p>
                  <p className="text-sm">
                    <span className="text-tinta-suave">
                      Com alguma opção (cada sessão conta uma vez):
                    </span>{' '}
                    <span className="font-dados tabular-nums">
                      {duration(block.chosenSeconds)}
                    </span>
                  </p>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

export default SelectionTimeSection
