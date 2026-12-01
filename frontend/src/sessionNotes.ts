// Sessões de um registro no Histórico: ordem, número e a frase de quais têm texto.
// Sem imports: a bateria de unidade importa o arquivo direto

type Session = {
  id: string
  startedAt: string
  estimated: boolean
  note: string | null
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

// Ordem de início; no empate, o id (o servidor não garante ordem entre iguais)
export function sortSessions<T extends Pick<Session, 'id' | 'startedAt'>>(
  entries: T[],
): T[] {
  return [...entries].sort(
    (a, b) => compare(a.startedAt, b.startedAt) || compare(a.id, b.id),
  )
}

// "Sessão N": só as não estimadas, na ordem recebida (a de sortSessions)
export function numberSessions(
  sorted: Pick<Session, 'id' | 'estimated'>[],
): Map<string, number> {
  const real = sorted.filter((entry) => !entry.estimated)
  return new Map(real.map((entry, index) => [entry.id, index + 1]))
}

// null = nenhuma sessão com texto
export function notesSummary(sorted: Session[]): string | null {
  const numbers = numberSessions(sorted)
  const withText = sorted.flatMap((entry) => {
    const number = numbers.get(entry.id)
    return number !== undefined && entry.note ? [number] : []
  })
  if (withText.length === 0) return null
  if (withText.length === 1) return `Sessão ${withText[0]} tem texto`
  const last = withText[withText.length - 1]
  return `Sessões ${withText.slice(0, -1).join(', ')} e ${last} têm texto`
}
