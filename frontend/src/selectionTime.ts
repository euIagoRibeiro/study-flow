import type { Selection, SelectionTimeItem, Tag } from './types'

// Painel, seção Seleções: os blocos a partir da resposta de /dashboard/tempo-por-selecao e do catálogo
// de seleções e tags que a tela já tem. Sem import de valor (a bateria de unidade importa este arquivo
// direto): a cor sai como ÍNDICE da ordem da tabela (o componente usa o categoryAt; da 6ª em diante,
// "outros"), e a duração é formatada por quem chama

export const OTHERS_FROM = 5

export type SelectionTimeRow = {
  key: string // id da opção, ou "nenhuma"
  name: string
  seconds: number
  category: number // índice da cor, pela ordem da tabela
}

export type SelectionTimeSegment = {
  key: string
  seconds: number
  category: number
}

export type SelectionTimeBlock = {
  key: string
  name: string
  multiple: boolean
  archived: boolean
  scope: string | null // "Vale em …"; null = seleção que a lista não tem
  baseSeconds: number
  chosenSeconds: number
  rows: SelectionTimeRow[]
  // % da tabela: na múltipla, sobre a base (a soma das linhas pode passar dela); na única, a soma das linhas
  percentOf: number | undefined
  // Barra empilhada da única: as 5 primeiras com cor e o resto numa fatia "outros"; vazia na múltipla
  segments: SelectionTimeSegment[]
}

export const NONE_NAME = '(nenhuma)'
export const REMOVED_SELECTION = 'Seleção removida'
export const REMOVED_OPTION = 'Opção removida'
export const MULTIPLE_WARNING =
  'Uma sessão com mais de uma opção conta em cada uma: a soma pode passar de 100%.'
export const INTRO =
  'Tempo dedicado por sessão: vale a escolha da sessão ou, sem escolha própria, a do registro.'

function pathOf(tag: Tag, tagsById: Map<string, Tag>): string {
  const names = [tag.name]
  let parent = tag.parentId ? tagsById.get(tag.parentId) : undefined
  while (parent) {
    names.unshift(parent.name)
    parent = parent.parentId ? tagsById.get(parent.parentId) : undefined
  }
  return names.join(' › ')
}

export function scopeOf(
  selection: Selection | undefined,
  tagsById: Map<string, Tag>,
): string | null {
  if (!selection) return null
  if (selection.tagId === null) return 'Vale em todos os contextos'
  const tag = tagsById.get(selection.tagId)
  return tag ? `Vale em ${pathOf(tag, tagsById)}` : null
}

// "Vale em Idiomas · 3h50", com " · arquivada" no fim; sem escopo, só a duração
export function scopeLine(block: SelectionTimeBlock, duration: string): string {
  const parts = [block.scope, duration, block.archived ? 'arquivada' : null]
  return parts.filter((part) => part !== null).join(' · ')
}

export function segmentsOf(rows: SelectionTimeRow[]): SelectionTimeSegment[] {
  const shown = rows.slice(0, OTHERS_FROM).map((row) => ({
    key: row.key,
    seconds: row.seconds,
    category: row.category,
  }))
  const rest = rows
    .slice(OTHERS_FROM)
    .reduce((sum, row) => sum + row.seconds, 0)
  return rest > 0
    ? [...shown, { key: 'outros', seconds: rest, category: OTHERS_FROM }]
    : shown
}

export function selectionBlocks(
  items: SelectionTimeItem[],
  selections: Selection[],
  tagsById: Map<string, Tag>,
): SelectionTimeBlock[] {
  const byId = new Map(selections.map((s) => [s.id, s]))
  const blocks = items.map((item): SelectionTimeBlock => {
    const selection = byId.get(item.selectionId)
    const rows = item.options.map((option, i): SelectionTimeRow => {
      const found =
        option.optionId === null
          ? undefined
          : selection?.options.find((o) => o.id === option.optionId)
      const name =
        option.optionId === null
          ? NONE_NAME
          : !found
            ? REMOVED_OPTION
            : found.active
              ? found.name
              : `${found.name} (arquivada)`
      return {
        key: option.optionId ?? 'nenhuma',
        name,
        seconds: option.seconds,
        category: i,
      }
    })
    return {
      key: item.selectionId,
      name: selection?.name ?? REMOVED_SELECTION,
      multiple: item.multiple,
      archived: selection ? !selection.active : false,
      scope: scopeOf(selection, tagsById),
      baseSeconds: item.baseSeconds,
      chosenSeconds: item.chosenSeconds,
      rows,
      percentOf: item.multiple ? item.baseSeconds : undefined,
      segments: item.multiple ? [] : segmentsOf(rows),
    }
  })
  // Pelo nome (pt-BR, como o resto do app); o sort é estável: nomes iguais ("Meio" em duas raízes)
  // ficam na ordem da API
  return blocks.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
}
