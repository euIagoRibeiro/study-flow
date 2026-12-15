// Filtro por obra do Histórico (?obras=id1,id2). Sem import de valor: a bateria de unidade importa o arquivo
// direto. A obra não tem hierarquia (uma por registro, em workId): várias obras = qualquer uma.

// Da URL: só as que existem, sem repetir, na ordem; o resto é ignorado em silêncio
export function readWorkParam(
  raw: string | null,
  known: Set<string>,
): string[] {
  const ids = (raw ?? '').split(',').filter((id) => known.has(id))
  return [...new Set(ids)]
}

export function matchesWorks(
  execution: { workId: string | null },
  chosen: string[],
): boolean {
  return (
    chosen.length === 0 ||
    (execution.workId !== null && chosen.includes(execution.workId))
  )
}

// O que o gatilho mostra: "Todas", o título ou "N obras"
export function workTriggerText(titles: string[]): string {
  if (titles.length === 0) return 'Todas'
  if (titles.length === 1) return titles[0]
  return `${titles.length} obras`
}

// Obras cujo título se repete (o título só é único por tipo): essas ganham o caminho do tipo no rótulo
export function repeatedTitleIds(
  works: { id: string; title: string }[],
): Set<string> {
  const key = (title: string) => title.trim().toLowerCase()
  const counts = new Map<string, number>()
  for (const work of works)
    counts.set(key(work.title), (counts.get(key(work.title)) ?? 0) + 1)
  return new Set(
    works
      .filter((work) => (counts.get(key(work.title)) ?? 0) > 1)
      .map((work) => work.id),
  )
}
