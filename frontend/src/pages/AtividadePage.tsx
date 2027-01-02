import { useState } from 'react'
import { useSearchParams } from 'react-router'
import {
  ENTITIES,
  ENTITY_FILTER_LABEL,
  actionOptions,
  cascadeNote,
  dayBlocks,
  dayLabel,
  emptyText,
  eventLines,
  eventName,
  eventTitle,
  readFilters,
  timeLabel,
  type ActivityCatalog,
  type ActivityGroup,
} from '../activityText'
import { getActivity } from '../api/activity'
import { ChevronDownIcon } from '../components/icons'
import { cardClass, secondaryButtonClass } from '../styles'
import { useFetched } from '../useFetched'

// Filtro compacto no molde da Frequência: o texto à vista, o <select> nativo invisível por cima (toque de 44 px)
function CompactSelect(props: {
  label: string
  value: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
}) {
  const filtering = props.value !== ''
  const shown =
    props.options.find((o) => o.value === props.value)?.label ?? 'Todos'
  return (
    <div className="flex h-9 min-w-0 items-center gap-2 font-dados text-meta text-tinta-suave">
      <span className="shrink-0">{props.label}</span>
      <span
        className={`relative inline-flex h-7 min-w-0 items-center gap-1 border-b-2 px-0.5 font-interface text-sm has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-tinta ${
          filtering
            ? 'border-tinta font-semibold text-tinta'
            : 'border-transparent font-medium hover:text-tinta'
        }`}
      >
        <span className="truncate">{shown}</span>
        <ChevronDownIcon className="h-3.5 w-3.5 shrink-0" />
        <select
          aria-label={props.label}
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
          className="absolute inset-x-0 -top-2 -bottom-2.5 cursor-pointer bg-superficie text-base font-normal text-tinta opacity-0"
        >
          <option value="">Todos</option>
          {props.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </span>
    </div>
  )
}

type Load = 'loading' | 'ready' | 'error'
type More = {
  key: string
  groups: ActivityGroup[]
  next: number | null
  state: Load
}

function AtividadePage(props: ActivityCatalog) {
  const [params, setParams] = useSearchParams()
  const filters = readFilters(params.get('tipo'), params.get('acao'))
  const [attempt, setAttempt] = useState(0)
  const fuso = Intl.DateTimeFormat().resolvedOptions().timeZone
  const now = new Date()
  // A 1ª página e as seguintes ficam marcadas com a chave do pedido: trocar o filtro (ou tentar de novo) recomeça
  const key = `${filters.entity ?? ''}|${filters.action ?? ''}|${attempt}`
  const first = useFetched(key, () =>
    getActivity({ fuso, entidade: filters.entity, acao: filters.action }),
  )
  const [extra, setExtra] = useState<More | null>(null)
  const more = extra?.key === key ? extra : null
  const status: Load =
    first === null ? 'loading' : first.failed ? 'error' : 'ready'
  const groups = [...(first?.data?.groups ?? []), ...(more?.groups ?? [])]
  const next = more ? more.next : (first?.data?.next ?? null)
  const moreState = more?.state ?? 'ready'

  function loadMore() {
    if (next === null || moreState === 'loading') return
    const kept = more?.groups ?? []
    setExtra({ key, groups: kept, next, state: 'loading' })
    getActivity({
      fuso,
      entidade: filters.entity,
      acao: filters.action,
      antes: next,
    }).then(
      (page) =>
        setExtra((current) =>
          current?.key === key
            ? {
                key,
                groups: [...current.groups, ...page.groups],
                next: page.next,
                state: 'ready',
              }
            : current,
        ),
      (error: unknown) => {
        console.error(error)
        setExtra((current) =>
          current?.key === key ? { ...current, state: 'error' } : current,
        )
      },
    )
  }

  function setFilter(tipo: string | null, acao: string | null) {
    const nextParams = new URLSearchParams(params)
    if (tipo) nextParams.set('tipo', tipo)
    else nextParams.delete('tipo')
    if (acao) nextParams.set('acao', acao)
    else nextParams.delete('acao')
    setParams(nextParams, { replace: true })
  }

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-1.5 border-b border-linha pb-3.5">
        <h2 className="font-titulo text-lg font-bold">Atividade</h2>
        <p className="text-sm text-tinta-suave">
          O que mudou no app, do mais novo ao mais velho.
        </p>
        <p className="text-meta text-tinta-suave" data-activity-names>
          Nos detalhes, tags, tarefas, obras e seleções aparecem com o nome de
          hoje.
        </p>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <CompactSelect
            label="Tipo"
            value={filters.entity ?? ''}
            options={ENTITIES.map((e) => ({
              value: e,
              label: ENTITY_FILTER_LABEL[e],
            }))}
            onChange={(value) => setFilter(value || null, null)}
          />
          {filters.entity && (
            <CompactSelect
              label="Ação"
              value={filters.action ?? ''}
              options={actionOptions(filters.entity)}
              onChange={(value) => setFilter(filters.entity, value || null)}
            />
          )}
        </div>
      </div>
      {status === 'loading' && (
        <p className="text-sm text-tinta-suave">Carregando…</p>
      )}
      {status === 'error' && (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 rounded-cartao border border-alerta/40 bg-alerta/[0.08] px-4 py-4"
        >
          <p className="font-semibold text-alerta">
            Não foi possível carregar a atividade.
          </p>
          <button
            type="button"
            onClick={() => setAttempt((n) => n + 1)}
            className={secondaryButtonClass}
          >
            Tentar de novo
          </button>
        </div>
      )}
      {status === 'ready' && groups.length === 0 && (
        <p className="py-6 text-center text-sm text-tinta-suave">
          {emptyText(filters)}
        </p>
      )}
      {status === 'ready' &&
        dayBlocks(groups).map((block) => (
          <section key={block.day} aria-label={dayLabel(block.day, now)}>
            <h3 className="mb-2 font-dados text-xs font-bold tracking-wider text-tinta-suave uppercase">
              {dayLabel(block.day, now)}
            </h3>
            <ul className="flex flex-col gap-3">
              {block.groups.map((group) => (
                <li key={group.key} className={cardClass} data-activity-group>
                  <ul className="flex flex-col gap-3">
                    {group.events.map((event, index) => {
                      const cascade = cascadeNote(event, group)
                      const name = eventName(event)
                      return (
                        <li
                          key={event.id}
                          className={`min-w-0 ${index > 0 ? 'border-t border-linha pt-3' : ''}`}
                        >
                          <div className="flex items-baseline justify-between gap-3">
                            <p className="min-w-0 font-semibold break-words">
                              {eventTitle(event)}
                            </p>
                            {index === 0 && (
                              <span className="shrink-0 font-dados text-meta text-tinta-suave tabular-nums">
                                {timeLabel(group.occurredAt)}
                              </span>
                            )}
                          </div>
                          {name !== null && (
                            <p className="text-sm break-words">
                              {name}
                              {cascade && (
                                <span className="text-tinta-suave">
                                  {' '}
                                  · {cascade}
                                </span>
                              )}
                            </p>
                          )}
                          <ul className="mt-1 flex flex-col gap-0.5 text-sm text-tinta-suave">
                            {eventLines(event, props, now, group.day).map(
                              (line, i) => (
                                <li key={i} className="break-words">
                                  {line}
                                </li>
                              ),
                            )}
                          </ul>
                        </li>
                      )
                    })}
                  </ul>
                </li>
              ))}
            </ul>
          </section>
        ))}
      {status === 'ready' && groups.length > 0 && (
        <div className="flex flex-col items-center gap-3">
          {moreState === 'error' && (
            <p role="alert" className="text-sm font-semibold text-alerta">
              Não foi possível carregar mais.
            </p>
          )}
          {next !== null ? (
            <button
              type="button"
              onClick={loadMore}
              aria-disabled={moreState === 'loading'}
              className={secondaryButtonClass}
            >
              {moreState === 'loading'
                ? 'Carregando…'
                : moreState === 'error'
                  ? 'Tentar de novo'
                  : 'Carregar mais'}
            </button>
          ) : (
            <p className="text-meta text-tinta-suave">Isso é tudo.</p>
          )}
        </div>
      )}
    </div>
  )
}

export default AtividadePage
