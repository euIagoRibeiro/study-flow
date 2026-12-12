// Notas e escolhas de sessão que a tela não gravou, juntas por sessão (o que o UnsavedNotes mostra)
export type UnsavedItem = {
  id: string
  number: number | null
  note: boolean // a nota não foi salva
  tooLong: boolean // ...porque passa do limite (não adianta tentar de novo)
  choices: boolean // as escolhas da sessão não foram salvas
}

// Junta, por sessão, as notas e as escolhas que a tela não gravou (a ordem é a das sessões dadas)
export function mergeUnsaved(
  ids: string[],
  notes: { id: string; tooLong: boolean }[],
  choices: { id: string }[],
  numberOf: (id: string) => number | null,
): UnsavedItem[] {
  return ids.flatMap((id) => {
    const note = notes.find((item) => item.id === id)
    const choice = choices.some((item) => item.id === id)
    if (!note && !choice) return []
    return [
      {
        id,
        number: numberOf(id),
        note: Boolean(note),
        tooLong: note?.tooLong ?? false,
        choices: choice,
      },
    ]
  })
}
