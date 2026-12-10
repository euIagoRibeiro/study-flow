import { ApiError } from './api/client'
import { compareNames, type TagIndex } from './tags'
import type {
  ExecutionSelection,
  Selection,
  SelectionOption,
  Tag,
} from './types'

export const MAX_ACTIVE_OPTIONS = 30
export const TOO_MANY_OPTIONS = `Esta seleção já tem ${MAX_ACTIVE_OPTIONS} opções ativas, o limite. Arquive ou apague uma antes de incluir outra.`
export const LAST_ACTIVE_OPTION =
  'A seleção precisa de pelo menos uma opção ativa. Para parar de usá-la, arquive a seleção.'

// A ordem dos campos nos formulários de registro: mudar é mexer só aqui
export const FORM_FIELD_ORDER = [
  'obra',
  'tags',
  'fase',
  'selecoes-caminho',
  'selecoes-gerais',
  'medida',
  'link',
] as const

export type FormField = (typeof FORM_FIELD_ORDER)[number]

// Escolhas por seleção; lista vazia = "Nenhuma" escolhida de propósito
export type SelectionChoiceMap = Record<string, string[]>

// `keep`: as que o registro já tem valem mesmo arquivadas
const canChoose = (selection: Selection, keep: string[]) =>
  keep.includes(selection.id) ||
  (selection.active && selection.options.some((option) => option.active))

// As declaradas no caminho, da raiz para a folha: a herança soma
export function pathSelections(
  path: string[],
  selections: Selection[],
  keep: string[] = [],
) {
  return path.flatMap((tagId) =>
    selections
      .filter(
        (selection) => selection.tagId === tagId && canChoose(selection, keep),
      )
      .sort((a, b) => compareNames(a.name, b.name)),
  )
}

export function generalSelections(
  selections: Selection[],
  keep: string[] = [],
) {
  return selections
    .filter(
      (selection) => selection.tagId === null && canChoose(selection, keep),
    )
    .sort((a, b) => compareNames(a.name, b.name))
}

export const sameIds = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id) => b.includes(id))

// O aviso do lápis: o que está gravado e vai sair com o caminho da tela. A
// seleção limpa de propósito não conta
export function removalWarning(
  hidden: ExecutionSelection[],
  touched: SelectionChoiceMap,
  selections: Selection[],
): string | undefined {
  const lost = hidden.flatMap((item) => {
    const selection = selections.find((s) => s.id === item.selectionId)
    if (!selection || touched[item.selectionId]?.length === 0) return []
    const names = item.optionIds.map(
      (id) => selection.options.find((option) => option.id === id)?.name,
    )
    return [`${selection.name} (${names.join(', ')})`]
  })
  return lost.length
    ? `Salvar com esse caminho vai remover: ${lost.join(', ')}.`
    : undefined
}

// O que volta de um rascunho: opção que saiu não conta (as de `keep`, que o
// registro já tem, contam mesmo arquivadas), e a seleção que perdeu a escolha
// toda deixa de estar tocada (a sugestão volta a valer). "Nenhuma" continua
// tocada
export function keepActiveChoices(
  choices: SelectionChoiceMap,
  selections: Selection[],
  keep: string[] = [],
): SelectionChoiceMap {
  return Object.fromEntries(
    Object.entries(choices).flatMap(([selectionId, optionIds]) => {
      const selection = selections.find((s) => s.id === selectionId)
      if (!selection) return []
      const kept = optionIds.filter((id) =>
        selection.options.some(
          (option) => option.id === id && (option.active || keep.includes(id)),
        ),
      )
      return optionIds.length > 0 && kept.length === 0
        ? []
        : [[selectionId, kept]]
    }),
  )
}

export const optionLabel = (option: SelectionOption) =>
  option.active ? option.name : `${option.name} (arquivada)`

// Seleção múltipla com este número de opções (as mostradas: ativas e as mantidas do
// registro) ou mais vira menu; com menos, ficam as caixinhas visíveis
export const MENU_MIN_OPTIONS = 3
// Resumo do menu fechado: até este número de escolhidas, os nomes; acima, "N escolhidas"
export const SUMMARY_MAX_NAMES = 3

// O que o menu fechado mostra. Sai da mesma lista (`valueOf`) que vai no envio, na ordem de
// posição das opções (não na do clique). `list` é a lista completa, sempre
export function selectionSummary(options: SelectionOption[], value: string[]) {
  const names = options
    .filter((option) => value.includes(option.id))
    .sort((a, b) => a.position - b.position)
    .map(optionLabel)
  if (names.length === 0) return { text: 'Nenhuma', list: 'Nenhuma', count: 0 }
  const list = names.join(', ')
  return {
    text:
      names.length <= SUMMARY_MAX_NAMES ? list : `${names.length} escolhidas`,
    list,
    count: names.length,
  }
}

// Os chips de um registro, na ordem dos formulários. O que a tela não conhece
// (criado em outra aba) fica de fora; sem nenhuma opção conhecida, sem chip.
// `alsoIds`: seleções que ganham chip mesmo sem opção no registro (as que variam
// por sessão); com opção ou não, entram uma vez só
export function selectionChips(
  recorded: ExecutionSelection[],
  selections: Selection[],
  byId: TagIndex,
  alsoIds: string[] = [],
) {
  const rank = (selection: Selection) =>
    FORM_FIELD_ORDER.indexOf(
      selection.tagId === null ? 'selecoes-gerais' : 'selecoes-caminho',
    )
  const level = (selection: Selection) =>
    byId.get(selection.tagId ?? '')?.level ?? 0
  const extra = alsoIds
    .filter((id) => !recorded.some((item) => item.selectionId === id))
    .map((selectionId) => ({ selectionId, optionIds: [] as string[] }))
  return [...recorded, ...extra]
    .flatMap((item) => {
      const selection = selections.find((s) => s.id === item.selectionId)
      if (!selection) return []
      const options = selection.options
        .filter((option) => item.optionIds.includes(option.id))
        .sort((a, b) => a.position - b.position)
        .map(optionLabel)
      return options.length > 0 || alsoIds.includes(selection.id)
        ? [{ selection, options }]
        : []
    })
    .sort(
      (a, b) =>
        rank(a.selection) - rank(b.selection) ||
        level(a.selection) - level(b.selection) ||
        compareNames(a.selection.name, b.selection.name),
    )
    .map(({ selection, options }) => ({
      id: selection.id,
      name: selection.active ? selection.name : `${selection.name} (arquivada)`,
      options,
    }))
}

// "Meio (digital, tradicional) · várias · arquivada": só as opções ativas
export function describeSelection(selection: Selection): string {
  const options = selection.options
    .filter((option) => option.active)
    .map((option) => option.name)
    .join(', ')
  return [
    options ? `${selection.name} (${options})` : selection.name,
    ...(selection.multiple ? ['várias'] : []),
    ...(selection.active ? [] : ['arquivada']),
  ].join(' · ')
}

// Mensagem do servidor quando ele explica (400/409); senão, genérica
export function selectionError(err: unknown) {
  return err instanceof ApiError && (err.status === 400 || err.status === 409)
    ? err.message
    : 'Não foi possível salvar. Tente de novo.'
}

// A opção repetida como foi escrita, com a mesma comparação do banco
export function findRepeated(names: string[]): string | undefined {
  const seen = new Set<string>()
  for (const name of names) {
    const key = name.trim().toLowerCase()
    if (seen.has(key)) return name.trim()
    seen.add(key)
  }
  return undefined
}

// A herança em uma linha. "Soma com": as declaradas no caminho até aqui;
// ownId tira a própria, ao editar
export function selectionNote(
  tag: Tag | null,
  selections: Selection[],
  byId: Map<string, Tag>,
  ownId?: string,
): string {
  const others = selections
    .filter((selection) => selection.active && selection.id !== ownId)
    .sort((a, b) => compareNames(a.name, b.name))
  const general = others
    .filter((selection) => selection.tagId === null)
    .map((selection) => `${selection.name} (geral)`)
  const alsoHere = general.length
    ? ` Também valem aqui: ${general.join(', ')}.`
    : ''
  if (!tag) return `Vale em todos os registros, com ou sem tag.${alsoHere}`

  const path = new Set<string>()
  for (
    let current: Tag | undefined = tag;
    current;
    current = current.parentId ? byId.get(current.parentId) : undefined
  ) {
    path.add(current.id)
  }
  const sums = others.flatMap((selection) =>
    selection.tagId && path.has(selection.tagId)
      ? [`${selection.name} (${byId.get(selection.tagId)?.name})`]
      : [],
  )
  const scope = tag.level < 3 ? `${tag.name} e as subtags` : tag.name
  const sumsWith = sums.length ? ` Soma com: ${sums.join(', ')}.` : ''
  return `Vale para ${scope}.${sumsWith}${alsoHere}`
}
