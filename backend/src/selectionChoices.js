// Conferência das escolhas de seleção, a mesma pro registro (execution_selections) e, depois, pra sessão
// (time_entry_selections). Quem chama já está numa transação, com o caminho gravado, e grava depois
export class SelectionError extends Error {}
export const SELECTION_MISMATCH = 'Seleção não confere com o caminho'

// Antes de apagar e regravar escolhas: trava (FOR SHARE, por id) as seleções das escolhas que o registro e as
// sessões dele têm e as das opções novas. Um PATCH /selections segura a seleção FOR UPDATE e, pelo ON UPDATE
// CASCADE do "múltipla", espera as escolhas apagadas aqui; sem esta trava, a regravação espera a seleção dele
// na FK e fecha o ciclo (deadlock, provado em tests/ferramentas/sonda-sessao-selecoes.mjs). Ordem de trava:
// seleção antes das escolhas, como em selections.js
export async function lockSelectionRows(client, executionId, optionIds) {
  await client.query(
    `SELECT id FROM selections WHERE id IN (
       SELECT selection_id FROM execution_selections WHERE task_execution_id = $1
       UNION SELECT selection_id FROM time_entry_selections WHERE task_execution_id = $1
       UNION SELECT selection_id FROM selection_options WHERE id = ANY($2::uuid[]))
     ORDER BY id FOR SHARE`,
    [executionId, optionIds],
  )
}

// Vale a seleção global ou a declarada em qualquer tag do caminho (somam).
// Seleção ou opção arquivada: só se já estava (previous). Devolve as opções
export async function checkChoices(client, executionId, optionIds, previous) {
  const options = optionIds.length
    ? (
        await client.query(
          `SELECT o.id, o.active, o.selection_id AS "selectionId",
                  s.name AS "selectionName", s.tag_id AS "tagId", s.multiple,
                  s.is_global AS "isGlobal", s.active AS "selectionActive"
           FROM selection_options o JOIN selections s ON s.id = o.selection_id
           WHERE o.id = ANY($1)`,
          [optionIds],
        )
      ).rows
    : []
  if (options.length !== optionIds.length) {
    throw new SelectionError('Uma das opções não existe')
  }
  const path = await client.query(
    `SELECT root_tag_id AS id FROM task_executions WHERE id = $1
     UNION SELECT tag_id FROM task_execution_tags WHERE task_execution_id = $1`,
    [executionId],
  )
  const onPath = new Set(path.rows.map((row) => row.id))
  const kept = new Set(previous)
  const chosen = new Map()
  for (const option of options) {
    const name = option.selectionName
    if (!option.isGlobal && !onPath.has(option.tagId)) {
      throw new SelectionError(
        `A seleção "${name}" não vale para o caminho deste registro`,
      )
    }
    if (!kept.has(option.id) && !option.selectionActive) {
      throw new SelectionError(`A seleção "${name}" está arquivada`)
    }
    if (!kept.has(option.id) && !option.active) {
      throw new SelectionError(
        `Opção arquivada em "${name}" não pode ser escolhida`,
      )
    }
    const count = (chosen.get(option.selectionId) ?? 0) + 1
    chosen.set(option.selectionId, count)
    if (!option.multiple && count > 1) {
      throw new SelectionError(`"${name}" é de escolha única`)
    }
  }
  return options
}
