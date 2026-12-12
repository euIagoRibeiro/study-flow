import type { ExecutionSelection, Selection, TimeEntry } from './types'

// Escolhas próprias da sessão contra as do registro. A sessão sobrepõe só as
// seleções que escolhe; as outras ela herda (a regra é da leitura). Estimada
// nunca tem escolha própria. Nada daqui vai pra storage nem pra log. Sem import
// de valor (só de tipo): a bateria de unidade roda este arquivo direto no Node

// A mesma regra do sameIds de selections.ts: as mesmas opções, em qualquer ordem
const sameIds = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id) => b.includes(id))

const optionsIn = (list: ExecutionSelection[], selectionId: string) =>
  list.find((item) => item.selectionId === selectionId)?.optionIds ?? []

// As escolhas da sessão que diferem das do registro: o que o Histórico mostra
export function ownDifferences(
  own: ExecutionSelection[],
  record: ExecutionSelection[],
): ExecutionSelection[] {
  return own.filter(
    (item) => !sameIds(item.optionIds, optionsIn(record, item.selectionId)),
  )
}

// Seleções em que alguma sessão REAL difere do registro: o chip do registro
// ganha "varia por sessão"
export function variesBySession(
  entries: TimeEntry[],
  record: ExecutionSelection[],
): string[] {
  const ids = new Set<string>()
  for (const entry of entries) {
    if (entry.estimated) continue
    for (const item of ownDifferences(entry.selections ?? [], record)) {
      ids.add(item.selectionId)
    }
  }
  return [...ids]
}

// O que foi mexido no lápis: lista = escolha própria; null = seguir o registro
export type SessionTouched = Record<string, string[] | null>

export type SessionChoices = {
  own: ExecutionSelection[] // o que a sessão tinha ao abrir
  record: ExecutionSelection[]
  touched: SessionTouched
}

// A escolha própria que fica para a seleção (null = segue o registro). Mexida:
// igual à do registro também é seguir o registro (não se fixa por acidente).
// Não mexida: a que a sessão já tinha fica como está
export function finalOwn(
  state: SessionChoices,
  selectionId: string,
): string[] | null {
  if (selectionId in state.touched) {
    const value = state.touched[selectionId]
    if (value === null) return null
    return sameIds(value, optionsIn(state.record, selectionId)) ? null : value
  }
  const own = state.own.find((item) => item.selectionId === selectionId)
  return own ? own.optionIds : null
}

// Difere do registro: a marca " · só nesta sessão" e o "Voltar ao registro"
export function differs(state: SessionChoices, selectionId: string) {
  const value = finalOwn(state, selectionId)
  return value !== null && !sameIds(value, optionsIn(state.record, selectionId))
}

// O que o campo mostra. Única seguindo o registro: a 1ª opção ("Como no
// registro: …"), valor vazio. Múltipla seguindo o registro: as do registro
export function shownValue(
  state: SessionChoices,
  selection: Selection,
): string[] {
  const value = finalOwn(state, selection.id)
  if (value !== null) return value
  return selection.multiple ? optionsIn(state.record, selection.id) : []
}

// A mudança de um campo. Única com a 1ª opção (vazio) = seguir o registro.
// Múltipla vazia com o registro sem valor também; com o registro tendo valor,
// fica vazia (o Salvar recusa: "nenhuma só nesta sessão" ainda não existe)
export function touch(
  state: SessionChoices,
  selection: Selection,
  optionIds: string[],
): SessionTouched {
  const record = optionsIn(state.record, selection.id)
  const inherit =
    sameIds(optionIds, record) ||
    (optionIds.length === 0 && (!selection.multiple || record.length === 0))
  return { ...state.touched, [selection.id]: inherit ? null : optionIds }
}

export const EMPTY_OWN_ERROR =
  'Nenhuma opção só nesta sessão ainda não existe: escolha pelo menos uma, ou volte ao registro.'

// Alguma seleção ficou vazia só nesta sessão (não dá pra gravar)
export function emptyOwn(state: SessionChoices) {
  return Object.values(state.touched).some(
    (value) => value !== null && value.length === 0,
  )
}

// A lista que vai no PUT (a rota substitui todas): as escolhas próprias não
// mexidas (inclusive de seleção que a tela não conhece) e o resultado das
// mexidas. changed = falso, nenhum pedido
export function toSend(state: SessionChoices) {
  const ids = [
    ...new Set([
      ...state.own.map((item) => item.selectionId),
      ...Object.keys(state.touched),
    ]),
  ]
  const list = ids.flatMap((selectionId) => {
    const value = finalOwn(state, selectionId)
    return value === null ? [] : [{ selectionId, optionIds: value }]
  })
  const changed =
    list.length !== state.own.length ||
    list.some(
      (item) =>
        !sameIds(
          item.optionIds,
          state.own.find((o) => o.selectionId === item.selectionId)
            ?.optionIds ?? [],
        ) || !state.own.some((o) => o.selectionId === item.selectionId),
    )
  return { list, optionIds: list.flatMap((item) => item.optionIds), changed }
}

// As opções do registro numa seleção, na ordem de cadastro (quem chama dá o rótulo)
export function recordOptions(
  record: ExecutionSelection[],
  selection: Selection,
) {
  return selection.options
    .filter((option) => optionsIn(record, selection.id).includes(option.id))
    .sort((a, b) => a.position - b.position)
}

// "Como no registro: estudo" / "Como no registro: nenhuma"
export function inheritLabel(names: string[]): string {
  return `Como no registro: ${names.length ? names.join(', ') : 'nenhuma'}`
}

// Falha das escolhas, dizendo o que já ficou salvo. `reason` = o motivo do
// servidor (400) ou a frase do 404; nunca o texto da nota
export function choicesErrorText(
  reason: string | null,
  saved: { times: boolean; note: boolean },
): string {
  const tail = reason ?? 'Tente de novo.'
  if (saved.times && saved.note) {
    return `O horário e a nota foram salvos, mas as escolhas não. ${tail}`
  }
  if (saved.times) return `O horário foi salvo, mas as escolhas não. ${tail}`
  if (saved.note) return `A nota foi salva, mas as escolhas não. ${tail}`
  return reason ?? 'Não foi possível salvar as escolhas. Tente de novo.'
}

const MAX_NAMED = 3

type Chip = { name: string; options: string[] }

// "Natureza: prática; Meio: papel" (até 3, e "e mais N"), na ordem dos chips
// (selectionChips, de quem chama)
function describeChoices(chips: Chip[]) {
  const named = chips
    .slice(0, MAX_NAMED)
    .map((chip) => `${chip.name}: ${chip.options.join(', ')}`)
  const more = chips.length - named.length
  return named.length === 0
    ? ''
    : `${named.join('; ')}${more > 0 ? ` e mais ${more}` : ''}`
}

// A confirmação de excluir sessão: a nota (sem o texto) e as escolhas próprias
// (com os nomes) vão junto. Sem nenhuma das duas, a frase de sempre
export function deleteConfirmText(
  label: string,
  entry: Pick<TimeEntry, 'note' | 'selections'>,
  chips: Chip[],
): string {
  const own = entry.selections ?? []
  const names = describeChoices(chips)
  const choices = own.length > 0
  const what = choices
    ? `${entry.note ? 'A nota e as escolhas próprias' : 'As escolhas próprias'} desta sessão${names ? ` (${names})` : ''} também serão apagadas.`
    : entry.note
      ? 'A nota desta sessão também será apagada.'
      : ''
  return `Excluir a sessão das ${label}?${what ? ` ${what}` : ''} Não dá pra desfazer.`
}

// Lápis do registro: as escolhas próprias das sessões cuja seleção deixa de
// valer no caminho novo (a declarante saiu dele; a global sempre vale). É a
// regra das cascatas do servidor
export function sessionLosses(
  sessions: ExecutionSelection[][],
  path: string[],
  selections: Selection[],
) {
  const names = new Set<string>()
  let count = 0
  for (const own of sessions) {
    const lost = own.flatMap((item) => {
      const selection = selections.find((s) => s.id === item.selectionId)
      return selection &&
        selection.tagId !== null &&
        !path.includes(selection.tagId)
        ? [selection]
        : []
    })
    if (lost.length === 0) continue
    count += 1
    for (const selection of lost) names.add(selection.name)
  }
  return { count, names: [...names] }
}

// O aviso do lápis do registro com as sessões: junta ao aviso das escolhas do
// registro (que termina em ponto), ou fica sozinho
export function pathWarningWithSessions(
  recordWarning: string | undefined,
  losses: { count: number; names: string[] },
): string | undefined {
  if (losses.count === 0) return recordWarning
  const sessions = `as escolhas próprias de ${losses.count} ${losses.count === 1 ? 'sessão' : 'sessões'} (${losses.names.join(', ')})`
  return recordWarning
    ? `${recordWarning.slice(0, -1)}, e ${sessions}.`
    : `Salvar com esse caminho vai remover ${sessions}.`
}

// As mesmas escolhas, em qualquer ordem (seleção a seleção, opções em qualquer ordem)
export function sameLists(a: ExecutionSelection[], b: ExecutionSelection[]) {
  return (
    a.length === b.length &&
    a.every((item) =>
      b.some(
        (other) =>
          other.selectionId === item.selectionId &&
          sameIds(other.optionIds, item.optionIds),
      ),
    )
  )
}

const SUMMARY_MAX = 2

// A linha recolhida do cronômetro: "Esta sessão: segue o registro", ou as próprias que diferem do registro,
// "Esta sessão: Natureza: prática · Meio: papel" (até 2, e "e mais N"), na ordem dos chips (de quem chama)
export function sessionSummary(chips: Chip[]): string {
  if (chips.length === 0) return 'Esta sessão: segue o registro'
  const named = chips
    .slice(0, SUMMARY_MAX)
    .map((chip) => `${chip.name}: ${chip.options.join(', ')}`)
  const more = chips.length - named.length
  return `Esta sessão: ${named.join(' · ')}${more > 0 ? ` e mais ${more}` : ''}`
}
