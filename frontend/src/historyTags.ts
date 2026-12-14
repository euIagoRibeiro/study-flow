// Filtro de tags do Histórico (?tags=id1,id2). Sem import de valor: a bateria de unidade importa o
// arquivo direto. Várias tags = qualquer uma; cada tag inclui a subárvore, pela regra do Painel.

// O pai de cada tag (null = contexto). Quem chama monta a partir da lista de tags
export type ParentOf = Map<string, string | null>

// Da URL: só as que existem, sem repetir, na ordem; o resto é ignorado em silêncio
export function readTagParam(raw: string | null, parentOf: ParentOf): string[] {
  const ids = (raw ?? '').split(',').filter((id) => parentOf.has(id))
  return [...new Set(ids)]
}

// A tag e os pais dela, do mais perto ao contexto
function withAncestors(id: string, parentOf: ParentOf): string[] {
  const out: string[] = []
  let current: string | null | undefined = id
  while (current && out.length < 3) {
    out.push(current)
    current = parentOf.get(current)
  }
  return out
}

// O registro entra pela tag X se a raiz dele é X, ou se alguma tag dele é X, tem X como pai
// ou como avô (cobre o registro gravado com o nível 3 sem o 2)
export function inTagSubtree(
  execution: { rootTagId: string | null; tagIds: string[] },
  tagId: string,
  parentOf: ParentOf,
): boolean {
  if (execution.rootTagId === tagId) return true
  return execution.tagIds.some((id) =>
    withAncestors(id, parentOf).includes(tagId),
  )
}

export function matchesTags(
  execution: { rootTagId: string | null; tagIds: string[] },
  chosen: string[],
  parentOf: ParentOf,
): boolean {
  return (
    chosen.length === 0 ||
    chosen.some((id) => inTagSubtree(execution, id, parentOf))
  )
}

// Algum pai (ou avô) da tag está escolhido: ela já está incluída
export function isIncluded(
  id: string,
  chosen: string[],
  parentOf: ParentOf,
): boolean {
  return withAncestors(id, parentOf)
    .slice(1)
    .some((ancestor) => chosen.includes(ancestor))
}

// Marcar a pai tira da lista as filhas e netas dela (já incluídas)
export function toggleTag(
  chosen: string[],
  id: string,
  parentOf: ParentOf,
): string[] {
  if (chosen.includes(id)) return chosen.filter((c) => c !== id)
  return [...chosen.filter((c) => !withAncestors(c, parentOf).includes(id)), id]
}

// O que o gatilho mostra: "Todas", o nome da tag ou "N tags"
export function tagTriggerText(names: string[]): string {
  if (names.length === 0) return 'Todas'
  if (names.length === 1) return names[0]
  return `${names.length} tags`
}

// "N registros em N dias": o dia LOCAL do "Quando" de cada registro (o mesmo dos cabeçalhos da lista)
function localDay(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
}

export function recordsAndDays(completedAts: string[]): string {
  const records = completedAts.length
  const days = new Set(completedAts.map(localDay)).size
  return `${records} ${records === 1 ? 'registro' : 'registros'} em ${days} ${days === 1 ? 'dia' : 'dias'}`
}
