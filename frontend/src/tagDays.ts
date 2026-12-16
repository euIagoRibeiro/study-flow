// Painel, dias por tag: as linhas da tabela e a linha do contexto aberto. Sem import de valor: a bateria de unidade
// importa o arquivo direto. A ordem é a da API (dias, tempo, nome); aqui só se filtra e se escreve
import type { Tag, TagDaysItem } from './types'

const MONTHS = [
  'jan',
  'fev',
  'mar',
  'abr',
  'mai',
  'jun',
  'jul',
  'ago',
  'set',
  'out',
  'nov',
  'dez',
]

export function daysLabel(days: number): string {
  return days === 1 ? '1 dia' : `${days} dias`
}

// 'AAAA-MM-DD' → "14 dez" (um dia só), "2 a 14 dez" (mesmo mês), "28 dez a 3 jan" (meses diferentes). Sem ano: o
// período do Painel nunca passa de um ano
export function dayRange(first: string, last: string): string {
  const [y1, m1, d1] = first.split('-').map(Number)
  const [y2, m2, d2] = last.split('-').map(Number)
  if (first === last) return `${d1} ${MONTHS[m1 - 1]}`
  if (y1 === y2 && m1 === m2) return `${d1} a ${d2} ${MONTHS[m2 - 1]}`
  return `${d1} ${MONTHS[m1 - 1]} a ${d2} ${MONTHS[m2 - 1]}`
}

// Na coluna mais estreita (320 px, 273 a 288 de largura útil) a tabela só cabe com intervalo de até 12 caracteres (medido:
// fonte monoespaçada, nome no mínimo de 10 caracteres). Os mais longos ganham um ponto de quebra no " a ": "28 fev a" /
// "30 nov". Quem decide se quebra é a largura (consulta de contêiner, em DaysTable); aqui só se diz onde
export const LONG_RANGE = 13
export function rangeParts(range: string): string[] {
  const at = range.indexOf(' a ')
  if (range.length < LONG_RANGE || at < 0) return [range]
  return [range.slice(0, at + 2), range.slice(at + 3)]
}

export type DayRow = {
  key: string
  name: string
  archived: boolean
  days: string
  range: string
  rangeParts: string[]
  seconds: number
  // Só os contextos, sem contexto aberto: o nome abre o contexto (como na tabela do Tempo)
  opens: boolean
}

// Sem contexto aberto: os contextos (nível 1). Com contexto: as subtags dele (níveis 2 e 3), com o caminho a partir
// dele ("Matemática › Álgebra"). Tag que a lista carregada não conhece fica de fora
export function dayRows(
  items: TagDaysItem[],
  tags: Tag[],
  contextId: string | null,
): DayRow[] {
  const byId = new Map(tags.map((tag) => [tag.id, tag]))
  const lineage = (tag: Tag): Tag[] => {
    const parent = tag.parentId ? byId.get(tag.parentId) : undefined
    return parent ? [...lineage(parent), tag] : [tag]
  }
  return items.flatMap((item) => {
    const tag = byId.get(item.tagId)
    if (!tag) return []
    const line = lineage(tag)
    if (
      contextId === null
        ? tag.level !== 1
        : tag.id === contextId || line[0].id !== contextId
    )
      return []
    return [
      {
        key: tag.id,
        name:
          contextId === null
            ? tag.name
            : line
                .slice(1)
                .map((t) => t.name)
                .join(' › '),
        archived: !tag.active,
        days: daysLabel(item.days),
        range: dayRange(item.firstDay, item.lastDay),
        rangeParts: rangeParts(dayRange(item.firstDay, item.lastDay)),
        seconds: item.seconds,
        opens: contextId === null,
      },
    ]
  })
}

// A linha acima da tabela com o contexto aberto: "Em Vestibular · 12 dias · 2 a 14 dez"; sem dias, só "Em Vestibular"
export function contextLine(
  name: string,
  item: TagDaysItem | undefined,
): string {
  return item
    ? `Em ${name} · ${daysLabel(item.days)} · ${dayRange(item.firstDay, item.lastDay)}`
    : `Em ${name}`
}
