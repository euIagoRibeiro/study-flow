// Dados das baterias da seção Seleções do Painel (telas/tempo-selecao, layout/tempo-selecao-layout) e da folha de
// prints: semana de 02/06/2025 (o seed nunca cai lá), ids com o prefixo a1a2 a a1a8, inseridos pelo banco e
// apagados no fim. Contas à mão (semana de 02 a 08/06/2025, fuso de São Paulo):
//   TS Ritmo (global, única): calmo, intenso, misto (arquivada depois de usada)
//   TS Habilidade (em TS Idiomas › TS Inglês, múltipla): escuta, leitura, escrita
//   R1 TS Idiomas › TS Inglês, registro Ritmo=calmo, Hab={escuta, leitura}: E1 60min (herda), E2 30min (própria:
//      Ritmo=intenso, Hab={escrita})
//   R2 TS Idiomas, registro Ritmo=misto: E3 45min (Habilidade não vale: sem TS Inglês)
//   R3 TS Idiomas › TS Inglês, sem escolha: E4 15min
//   Ritmo: base 150 (2h30) = calmo 60 (40%) · misto (arquivada) 45 (30%) · intenso 30 (20%) · (nenhuma) 15 (10%)
//   Habilidade: base 105 (1h45); escuta 60 (57%) · leitura 60 (57%) · escrita 30 (29%) · (nenhuma) 15 (14%);
//     com alguma opção 90 (1h30). Tempo da semana: 150 (2h30).
// Com { layout: true }, nomes longos, a múltipla arquivada e a única com 7 opções mais a "(nenhuma)" da E4
// (8 linhas: 60, 45, 30, 25, 20, 15 (nenhuma), 10 e 5 min; as 3 últimas no cinza, numa fatia "outros" de 30 min).
const u = (p, n) => `00000000-0000-4000-${p}-${String(n).padStart(12, '0')}`
const local = (t) => new Date(`${t.replace(' ', 'T')}:00-03:00`)
export const WEEK = '2025-06-02'
export const EMPTY_WEEK = '2025-06-16'
export const TABLES = ['tags', 'selections', 'selection_options', 'tasks', 'task_executions', 'time_entries',
  'task_execution_tags', 'execution_selections', 'time_entry_selections']

export async function counts(pool) {
  const out = {}
  for (const table of TABLES) out[table] = (await pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n
  return out
}

// Linhas com o prefixo dos dados temporários, por tabela (tem que ser 0 no fim)
export async function leftovers(pool) {
  const like = (col) => `${col}::text LIKE '00000000-0000-4000-a1a_-%'`
  const q = async (sql) => (await pool.query(sql)).rows[0].n
  return {
    tags: await q(`SELECT count(*)::int AS n FROM tags WHERE ${like('id')}`),
    selections: await q(`SELECT count(*)::int AS n FROM selections WHERE ${like('id')}`),
    selection_options: await q(`SELECT count(*)::int AS n FROM selection_options WHERE ${like('id')}`),
    tasks: await q(`SELECT count(*)::int AS n FROM tasks WHERE ${like('id')}`),
    task_executions: await q(`SELECT count(*)::int AS n FROM task_executions WHERE ${like('id')}`),
    time_entries: await q(`SELECT count(*)::int AS n FROM time_entries WHERE ${like('task_execution_id')}`),
    task_execution_tags: await q(`SELECT count(*)::int AS n FROM task_execution_tags WHERE ${like('task_execution_id')}`),
    execution_selections: await q(`SELECT count(*)::int AS n FROM execution_selections WHERE ${like('task_execution_id')}`),
    time_entry_selections: await q(`SELECT count(*)::int AS n FROM time_entry_selections WHERE ${like('task_execution_id')}`),
  }
}

export async function cleanSelecoesTempo(pool) {
  const ex = `task_execution_id::text LIKE '00000000-0000-4000-a1a6-%'`
  await pool.query(`DELETE FROM time_entry_selections WHERE ${ex}`)
  await pool.query(`DELETE FROM execution_selections WHERE ${ex}`)
  await pool.query(`DELETE FROM task_execution_tags WHERE ${ex}`)
  await pool.query(`DELETE FROM time_entries WHERE ${ex}`)
  await pool.query(`DELETE FROM task_executions WHERE id::text LIKE '00000000-0000-4000-a1a6-%'`)
  await pool.query(`DELETE FROM selection_options WHERE id::text LIKE '00000000-0000-4000-a1a4-%'`)
  await pool.query(`DELETE FROM selections WHERE id::text LIKE '00000000-0000-4000-a1a3-%'`)
  await pool.query(`DELETE FROM tags WHERE id::text LIKE '00000000-0000-4000-a1a2-%' AND level = 3`)
  await pool.query(`DELETE FROM tags WHERE id::text LIKE '00000000-0000-4000-a1a2-%' AND level = 2`)
  await pool.query(`DELETE FROM tags WHERE id::text LIKE '00000000-0000-4000-a1a2-%'`)
  await pool.query(`DELETE FROM tasks WHERE id::text LIKE '00000000-0000-4000-a1a8-%'`)
}

// Nomes e contas do modo normal (as telas leem daqui)
export const NORMAL = {
  root: 'TS Idiomas',
  sub: 'TS Inglês',
  single: 'TS Ritmo',
  multiple: 'TS Habilidade',
}

// Modo layout: nomes de 30 caracteres, caminho de 3 níveis longo, a única com 7 opções e a múltipla arquivada
export const LAYOUT = {
  root: 'TSContextoComNomeLongoSemEspa',
  sub: 'TSSubtagComUmNomeBemCompridoXY',
  leaf: 'TSTemaDeTerceiroNivelBemLongoZ',
  single: 'TSSelecaoUnicaComNomeDeTrinta',
  multiple: 'TSSelecaoMultiplaComNomeLongo',
  options: ['OpcaoUmComNomeDeTrintaLetrasX', 'opção dois com espaços no nome', 'tres', 'quatro', 'cinco', 'seis', 'sete'],
}

export async function seedSelecoesTempo(pool, { layout = false } = {}) {
  await cleanSelecoesTempo(pool)
  const names = layout ? LAYOUT : NORMAL
  const tag = (n, name, level, parent, root) =>
    pool.query('INSERT INTO tags (id, name, level, parent_id, root_id) VALUES ($1, $2, $3, $4, $5)', [u('a1a2', n), name, level, parent, root])
  const ROOT = u('a1a2', 1)
  const SUB = u('a1a2', 2)
  const LEAF = u('a1a2', 3)
  await tag(1, names.root, 1, null, null)
  await tag(2, names.sub, 2, ROOT, ROOT)
  if (layout) await tag(3, LAYOUT.leaf, 3, SUB, ROOT)
  // A múltipla é declarada na tag mais funda do caminho (o escopo mostra o caminho inteiro)
  const DECL = layout ? LEAF : SUB
  const SINGLE = u('a1a3', 1)
  const MULTI = u('a1a3', 2)
  await pool.query('INSERT INTO selections (id, tag_id, name, multiple) VALUES ($1, NULL, $2, false)', [SINGLE, names.single])
  await pool.query('INSERT INTO selections (id, tag_id, name, multiple) VALUES ($1, $2, $3, true)', [MULTI, DECL, names.multiple])
  const singleOptions = layout ? LAYOUT.options : ['calmo', 'intenso', 'misto']
  const opt = {}
  for (const [i, name] of singleOptions.entries()) {
    opt[`s${i}`] = u('a1a4', i + 1)
    await pool.query('INSERT INTO selection_options (id, selection_id, name, position) VALUES ($1, $2, $3, $4)', [opt[`s${i}`], SINGLE, name, i + 1])
  }
  for (const [i, name] of ['escuta', 'leitura', 'escrita'].entries()) {
    opt[`m${i}`] = u('a1a4', 20 + i)
    await pool.query('INSERT INTO selection_options (id, selection_id, name, position) VALUES ($1, $2, $3, $4)', [opt[`m${i}`], MULTI, name, i + 1])
  }
  await pool.query(`INSERT INTO tasks (id, title) VALUES ($1, 'TS tarefa')`, [u('a1a8', 1)])

  // closure: as tags do caminho além da raiz, cada uma com o pai
  const record = async (n, closure, when) => {
    await pool.query(
      `INSERT INTO task_executions (id, task_id, task_title_at_time, task_frequency_at_time, completed_at, root_tag_id)
       VALUES ($1, $2, 'TS tarefa', 'none', $3, $4)`, [u('a1a6', n), u('a1a8', 1), local(when), ROOT])
    for (const [tagId, parentId] of closure) {
      await pool.query('INSERT INTO task_execution_tags (task_execution_id, tag_id, tag_parent_id, root_tag_id) VALUES ($1, $2, $3, $4)',
        [u('a1a6', n), tagId, parentId, ROOT])
    }
  }
  const session = async (n, from, to) =>
    (await pool.query('INSERT INTO time_entries (task_execution_id, started_at, ended_at) VALUES ($1, $2, $3) RETURNING id',
      [u('a1a6', n), local(from), local(to)])).rows[0].id
  const chooseRecord = (n, selection, optionId) => pool.query(
    `INSERT INTO execution_selections (task_execution_id, selection_id, option_id, selection_multiple, selection_global, tag_id, root_tag_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    selection === SINGLE ? [u('a1a6', n), SINGLE, optionId, false, true, null, null] : [u('a1a6', n), MULTI, optionId, true, false, DECL, ROOT])
  const chooseSession = (entry, n, selection, optionId) => pool.query(
    `INSERT INTO time_entry_selections (time_entry_id, task_execution_id, selection_id, option_id, selection_multiple, selection_global, tag_id, root_tag_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    selection === SINGLE ? [entry, u('a1a6', n), SINGLE, optionId, false, true, null, null] : [entry, u('a1a6', n), MULTI, optionId, true, false, DECL, ROOT])
  const path = layout ? [[SUB, ROOT], [LEAF, SUB]] : [[SUB, ROOT]]

  // R1: registro Ritmo=1ª, Hab={escuta, leitura}; E1 60min herda; E2 30min com Ritmo=2ª e Hab={escrita}
  await record(1, path, '2025-06-03 12:00')
  await chooseRecord(1, SINGLE, opt.s0)
  await chooseRecord(1, MULTI, opt.m0)
  await chooseRecord(1, MULTI, opt.m1)
  await session(1, '2025-06-03 10:00', '2025-06-03 11:00')
  const e2 = await session(1, '2025-06-03 11:00', '2025-06-03 11:30')
  await chooseSession(e2, 1, SINGLE, opt.s1)
  await chooseSession(e2, 1, MULTI, opt.m2)
  // R2: só a raiz, Ritmo=3ª; E3 45min
  await record(2, [], '2025-06-04 12:00')
  await chooseRecord(2, SINGLE, opt.s2)
  await session(2, '2025-06-04 11:15', '2025-06-04 12:00')
  // R3: caminho, sem escolha; E4 15min
  await record(3, path, '2025-06-05 12:00')
  await session(3, '2025-06-05 11:45', '2025-06-05 12:00')
  if (layout) {
    // As outras 4 opções da única, em registros só da raiz: 25, 20, 10 e 5 min (as duas últimas viram "outros")
    for (const [i, minutes] of [[3, 25], [4, 20], [5, 10], [6, 5]]) {
      await record(10 + i, [], '2025-06-06 12:00')
      await chooseRecord(10 + i, SINGLE, opt[`s${i}`])
      await session(10 + i, `2025-06-06 ${String(11).padStart(2, '0')}:${String(60 - minutes).padStart(2, '0')}`, '2025-06-06 12:00')
    }
    await pool.query('UPDATE selections SET active = false WHERE id = $1', [MULTI])
  }
  // A 3ª da única arquivada DEPOIS de usada (continua contando)
  await pool.query('UPDATE selection_options SET active = false WHERE id = $1', [opt.s2])
}
