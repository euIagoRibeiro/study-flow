// ATENÇÃO: ferramenta MANUAL, fora do `npm run tudo`. Cria um banco TEMPORÁRIO (TODAS as migrations de backend/migrations,
// dados inventados), apaga no fim; o banco de verdade não é tocado. Sem corte de número: a sonda prova a ordem de trava com o
// esquema de hoje, e o --codigo roda o backend real, que precisa dele inteiro (até a 0017, as rotas com evento davam 500 aqui).
//
// Prova por intercalação a ordem de trava das escritas em escolhas de seleção (seleções por sessão, passo 3):
// duas conexões rodam os comandos SQL das rotas, passo a passo. Para cada par (A, B) e cada ponto de corte k de A,
// A roda os k primeiros passos, B roda inteira até terminar ou ficar ESPERANDO (pg_blocking_pids), e então A segue
// até o COMMIT. Depois a ordem inversa. Conta deadlock (40P01), espera de trava estourada e erro fora do previsto.
// Recusa da rota (o que vira 400) e FK do banco num apagar em uso (o que vira 409) são resultados previstos.
//
// Os passos são CÓPIAS dos comandos das rotas (backend/src), com as conferências reduzidas ao que decide a
// recusa. A gravação da sessão, as cascatas e a trava das seleções são as do código desde o passo 3 (mudou o
// código, muda a cópia aqui e a sonda roda de novo).
//
// Grupos:
//   sessao     gravação da sessão (com as travas) contra cada escrita que encosta nela
//   controle   a mesma gravação SEM a trava das seleções: TEM que dar deadlock (senão a sonda não enxerga)
//   registro   o PUT do registro com escolhas SEM a trava (o código de antes de aa8e31f): TEM que dar deadlock
//   correcao   o PUT do registro com a trava das seleções (a correção, aa8e31f) e as cascatas das sessões
// Uso (em tests/): node --env-file=../backend/.env ferramentas/sonda-sessao-selecoes.mjs [grupo...]
// Os quatro grupos juntos passam de 10 minutos (cada deadlock custa 1 s de deadlock_timeout): rode um grupo por vez.
// Interrompida no meio, a sonda deixa o banco temporário; a próxima rodada o apaga antes de começar.
// Sai com 1 se houver deadlock ou erro fora do previsto em sessao/correcao, ou se controle ou registro (as versões
// sem trava) não derem deadlock: aí a sonda deixou de enxergar o ciclo.
//
// --codigo: o BACKEND DE VERDADE (em processo, numa porta própria, de BACKEND_DIR ou de backend/) contra o mesmo
// banco temporário, com um gatilho de pg_sleep(1,5 s) depois de cada DELETE em execution_selections e em
// time_entry_selections (só nesse banco). O PUT do registro (ou o da sessão) com escolhas apaga as dele e dorme;
// 300 ms depois chega um PATCH /selections que troca única ↔ múltipla. Sem a trava das seleções (lockSelectionRows), o PATCH espera as escolhas apagadas, o PUT espera a
// seleção na FK e um dos dois sai com 500 (deadlock). Com ela, o PATCH espera o PUT terminar. Sai com 1 se houver 5xx.
// Uso: node --env-file=../backend/.env ferramentas/sonda-sessao-selecoes.mjs --codigo
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as later } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import pg from 'pg'
import { TESTS } from '../config.mjs'
import { sessionCookie } from '../sessao.mjs'

const TEMP = 'studyflow_sonda_sessao'
if (!process.env.DATABASE_URL) throw new Error('rodar com --env-file=../backend/.env')
const original = new URL(process.env.DATABASE_URL)
if (original.pathname !== '/studyflow') throw new Error(`banco inesperado: ${original.pathname}`)
const at = (db) => { const u = new URL(original); u.pathname = `/${db}`; return u.toString() }
const CODE = process.argv.includes('--codigo')
const named = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const groups = CODE ? [] : named.length ? named : ['sessao', 'controle', 'registro', 'correcao']

// ---------- ids inventados
const u = (kind, n) => `00000000-0000-4000-${kind}-${String(n).padStart(12, '0')}`
const TAG = { R: u(8001, 1), A: u(8001, 2), A1: u(8001, 3), R2: u(8001, 4) }
const TASK = { T1: u(8002, 1), T2: u(8002, 2) }
const EX = { E1: u(8003, 1), E2: u(8003, 2) }
const TE = { s1: u(8004, 1), s2: u(8004, 2), s3: u(8004, 3) }
const SEL = { G: u(8005, 1), SR: u(8005, 2), SA: u(8005, 3), SA1: u(8005, 4), SN: u(8005, 5) }
const OPT = {
  g1: u(8006, 11), g2: u(8006, 12), r1: u(8006, 21), r2: u(8006, 22),
  a1: u(8006, 31), a2: u(8006, 32), a3: u(8006, 33), x1: u(8006, 41), x2: u(8006, 42), n1: u(8006, 51), n2: u(8006, 52),
}

const choose = (table, owner, opts) => table === 'execution_selections'
  ? `INSERT INTO execution_selections (task_execution_id, selection_id, option_id, selection_multiple, selection_global, tag_id, root_tag_id)
     SELECT e.id, s.id, o.id, s.multiple, s.is_global, s.tag_id, CASE WHEN s.is_global THEN NULL ELSE e.root_tag_id END
     FROM selection_options o JOIN selections s ON s.id = o.selection_id CROSS JOIN task_executions e
     WHERE o.id IN (${opts.map((o) => `'${o}'`).join(',')}) AND e.id = '${owner}';`
  : `INSERT INTO time_entry_selections (time_entry_id, task_execution_id, selection_id, option_id, selection_multiple, selection_global, tag_id, root_tag_id)
     SELECT te.id, te.task_execution_id, s.id, o.id, s.multiple, s.is_global, s.tag_id, CASE WHEN s.is_global THEN NULL ELSE e.root_tag_id END
     FROM selection_options o JOIN selections s ON s.id = o.selection_id
     CROSS JOIN time_entries te JOIN task_executions e ON e.id = te.task_execution_id
     WHERE o.id IN (${opts.map((o) => `'${o}'`).join(',')}) AND te.id = '${owner}';`

// Estado inicial de cada rodada: R › A › A1 e R2; E1 concluído em R › A › A1 com as sessões s1 e s2; E2 aberto em
// R › A com s3. G global múltipla, SR em R única, SA em A múltipla (a3 arquivada), SA1 em A1 única, SN global sem uso
const FIXTURE = `
TRUNCATE time_entry_selections, execution_selections, task_execution_tags, execution_measure_values, execution_measures,
  exercise_sets, execution_exercises, execution_workouts, time_entries, task_executions, tasks, selection_options,
  selections, works, measure_kinds, measures, exercises, tags;
INSERT INTO tags (id, name, level, parent_id, root_id) VALUES
  ('${TAG.R}', 'R', 1, NULL, NULL), ('${TAG.R2}', 'R2', 1, NULL, NULL);
INSERT INTO tags (id, name, level, parent_id, root_id) VALUES ('${TAG.A}', 'A', 2, '${TAG.R}', '${TAG.R}');
INSERT INTO tags (id, name, level, parent_id, root_id) VALUES ('${TAG.A1}', 'A1', 3, '${TAG.A}', '${TAG.R}');
INSERT INTO tasks (id, title) VALUES ('${TASK.T1}', 't1'), ('${TASK.T2}', 't2');
INSERT INTO task_executions (id, task_id, task_title_at_time, task_frequency_at_time, completed_at, root_tag_id) VALUES
  ('${EX.E1}', '${TASK.T1}', 't1', 'none', now() - interval '1 hour', '${TAG.R}'),
  ('${EX.E2}', '${TASK.T2}', 't2', 'none', NULL, '${TAG.R}');
INSERT INTO task_execution_tags (task_execution_id, tag_id, tag_parent_id, root_tag_id) VALUES
  ('${EX.E1}', '${TAG.A}', '${TAG.R}', '${TAG.R}'), ('${EX.E1}', '${TAG.A1}', '${TAG.A}', '${TAG.R}'),
  ('${EX.E2}', '${TAG.A}', '${TAG.R}', '${TAG.R}');
INSERT INTO time_entries (id, task_execution_id, started_at, ended_at) VALUES
  ('${TE.s1}', '${EX.E1}', now() - interval '3 hours', now() - interval '150 minutes'),
  ('${TE.s2}', '${EX.E1}', now() - interval '2 hours', now() - interval '90 minutes'),
  ('${TE.s3}', '${EX.E2}', now() - interval '50 minutes', now() - interval '40 minutes');
INSERT INTO selections (id, tag_id, name, multiple) VALUES
  ('${SEL.G}', NULL, 'G', true), ('${SEL.SR}', '${TAG.R}', 'SR', false), ('${SEL.SA}', '${TAG.A}', 'SA', true),
  ('${SEL.SA1}', '${TAG.A1}', 'SA1', false), ('${SEL.SN}', NULL, 'SN', true);
INSERT INTO selection_options (id, selection_id, name, position, active) VALUES
  ('${OPT.g1}', '${SEL.G}', 'g1', 1, true), ('${OPT.g2}', '${SEL.G}', 'g2', 2, true),
  ('${OPT.r1}', '${SEL.SR}', 'r1', 1, true), ('${OPT.r2}', '${SEL.SR}', 'r2', 2, true),
  ('${OPT.a1}', '${SEL.SA}', 'a1', 1, true), ('${OPT.a2}', '${SEL.SA}', 'a2', 2, true), ('${OPT.a3}', '${SEL.SA}', 'a3', 3, false),
  ('${OPT.x1}', '${SEL.SA1}', 'x1', 1, true), ('${OPT.x2}', '${SEL.SA1}', 'x2', 2, true),
  ('${OPT.n1}', '${SEL.SN}', 'n1', 1, true), ('${OPT.n2}', '${SEL.SN}', 'n2', 2, true);
${choose('execution_selections', EX.E1, [OPT.g1, OPT.r1, OPT.a1])}
${choose('time_entry_selections', TE.s1, [OPT.g2, OPT.a2, OPT.x1])}
${choose('time_entry_selections', TE.s2, [OPT.r2])}
${choose('time_entry_selections', TE.s3, [OPT.a1])}
`

class Refuse extends Error {}
const q = (sql, params = () => []) => async (c, ctx) => c.query(sql, typeof params === 'function' ? params(ctx) : params)
const step = (fn) => fn

// Conferência reduzida de checkChoices (selectionChoices.js): opção existe, caminho, arquivada nova, única
async function check(c, executionId, opts, previous) {
  if (!opts.length) return
  const rows = (await c.query(
    `SELECT o.id, o.active, o.selection_id AS sid, s.tag_id, s.multiple, s.is_global, s.active AS sactive
     FROM selection_options o JOIN selections s ON s.id = o.selection_id WHERE o.id = ANY($1::uuid[])`, [opts])).rows
  if (rows.length !== opts.length) throw new Refuse('opção não existe')
  const path = new Set((await c.query(
    `SELECT root_tag_id AS id FROM task_executions WHERE id = $1
     UNION SELECT tag_id FROM task_execution_tags WHERE task_execution_id = $1`, [executionId])).rows.map((r) => r.id))
  const kept = new Set(previous)
  const per = new Map()
  for (const r of rows) {
    if (!r.is_global && !path.has(r.tag_id)) throw new Refuse('fora do caminho')
    if (!kept.has(r.id) && (!r.active || !r.sactive)) throw new Refuse('arquivada')
    per.set(r.sid, (per.get(r.sid) ?? 0) + 1)
    if (!r.multiple && per.get(r.sid) > 1) throw new Refuse('escolha única')
  }
}

// ---------- operações (passos de UMA transação; BEGIN e COMMIT ficam com o executor)

// PUT /time-entries/:id/selections (timeEntries.js). Ordem: registro, sessão, tags, seleções, opções, escolhas
function selPut(entry, opts, { sels = true } = {}) {
  const steps = [
    step(async (c, ctx) => {
      const r = await c.query(
        `SELECT e.id FROM task_executions e JOIN time_entries te ON te.task_execution_id = e.id
         WHERE te.id = $1 FOR SHARE OF e`, [entry])
      if (!r.rowCount) throw new Refuse('sessão não existe')
      ctx.exec = r.rows[0].id
    }),
    step(async (c) => {
      const r = await c.query('SELECT estimated FROM time_entries WHERE id = $1 FOR NO KEY UPDATE', [entry])
      if (!r.rowCount) throw new Refuse('sessão não existe')
      if (r.rows[0].estimated) throw new Refuse('estimada')
    }),
    q(`SELECT id FROM tags WHERE id IN (
         SELECT s.tag_id FROM selection_options o JOIN selections s ON s.id = o.selection_id WHERE o.id = ANY($1::uuid[]))
       ORDER BY id FOR KEY SHARE`, [opts]),
  ]
  if (sels) {
    // lockSelectionRows (selectionChoices.js): as do registro, as das sessões dele e as das opções novas
    steps.push(q(`SELECT id FROM selections WHERE id IN (
        SELECT selection_id FROM execution_selections WHERE task_execution_id = $1
        UNION SELECT selection_id FROM time_entry_selections WHERE task_execution_id = $1
        UNION SELECT selection_id FROM selection_options WHERE id = ANY($2::uuid[]))
      ORDER BY id FOR SHARE`, (ctx) => [ctx.exec, opts]))
  }
  steps.push(
    q('SELECT id FROM selection_options WHERE id = ANY($1::uuid[]) ORDER BY id FOR KEY SHARE', [opts]),
    step(async (c, ctx) => {
      const previous = (await c.query('SELECT option_id FROM time_entry_selections WHERE time_entry_id = $1', [entry])).rows
      await check(c, ctx.exec, opts, previous.map((r) => r.option_id))
    }),
    q('DELETE FROM time_entry_selections WHERE time_entry_id = $1', [entry]),
    q(`INSERT INTO time_entry_selections (time_entry_id, task_execution_id, selection_id, option_id, selection_multiple,
         selection_global, tag_id, root_tag_id)
       SELECT te.id, te.task_execution_id, s.id, o.id, s.multiple, s.is_global, s.tag_id,
              CASE WHEN s.is_global THEN NULL ELSE e.root_tag_id END
       FROM selection_options o JOIN selections s ON s.id = o.selection_id
       CROSS JOIN time_entries te JOIN task_executions e ON e.id = te.task_execution_id
       WHERE o.id = ANY($2::uuid[]) AND te.id = $1`, [entry, opts]),
  )
  return { name: `gravar escolhas da sessão ${short(entry)}${sels ? '' : ' SEM a trava das seleções'}`, steps }
}

// PUT /executions/:id (executions.js), na ordem do código: registro, (obra), escolhas de antes, [tags], estimativa,
// medida, treino, escolhas. opts = selectionOptionIds; root/tagIds = troca de caminho; planned = cascatas da sessão
// (passo 3); lockSels = a trava das seleções antes de apagar escolhas (lockSelectionRows)
function recPut(exec, { opts, root, tagIds, planned = false, lockSels = false } = {}) {
  const hasTags = root !== undefined
  const steps = [
    step(async (c, ctx) => {
      const r = await c.query(
        `UPDATE task_executions SET description = description, completed_at = COALESCE(completed_at, now())
         WHERE id = $1 RETURNING root_tag_id`, [exec])
      ctx.root = r.rows[0].root_tag_id
    }),
    q(`UPDATE time_entries SET ended_at = (SELECT completed_at FROM task_executions WHERE id = $1)
       WHERE task_execution_id = $1 AND ended_at IS NULL`, [exec]),
    step(async (c, ctx) => {
      ctx.previous = (await c.query('SELECT option_id FROM execution_selections WHERE task_execution_id = $1', [exec]))
        .rows.map((r) => r.option_id)
    }),
  ]
  if (lockSels) {
    steps.push(q(`SELECT id FROM selections WHERE id IN (
        SELECT selection_id FROM execution_selections WHERE task_execution_id = $1
        UNION SELECT selection_id FROM time_entry_selections WHERE task_execution_id = $1
        UNION SELECT selection_id FROM selection_options WHERE id = ANY($2::uuid[]))
      ORDER BY id FOR SHARE`, [exec, opts ?? []]))
  }
  if (hasTags) {
    steps.push(q('SELECT tag_id FROM task_execution_tags WHERE task_execution_id = $1', [exec]))
    steps.push(step(async (c, ctx) => {
      if (root === ctx.root) return
      await c.query('DELETE FROM execution_measure_values WHERE task_execution_id = $1', [exec])
      await c.query('DELETE FROM execution_measures WHERE task_execution_id = $1', [exec])
      await c.query(`DELETE FROM exercise_sets WHERE execution_exercise_id IN
        (SELECT id FROM execution_exercises WHERE task_execution_id = $1)`, [exec])
      await c.query('DELETE FROM execution_exercises WHERE task_execution_id = $1', [exec])
      await c.query('DELETE FROM execution_workouts WHERE task_execution_id = $1', [exec])
      await c.query('DELETE FROM execution_selections WHERE task_execution_id = $1 AND NOT selection_global', [exec])
      if (planned) {
        await c.query('DELETE FROM time_entry_selections WHERE task_execution_id = $1 AND NOT selection_global', [exec])
      }
    }))
    // applyTags
    steps.push(
      q('SELECT level, active FROM tags WHERE id = $1 FOR KEY SHARE', [root]),
      q('SELECT id, level, parent_id FROM tags WHERE id = ANY($1::uuid[]) FOR KEY SHARE', [tagIds]),
      q('DELETE FROM task_execution_tags WHERE task_execution_id = $1', [exec]),
      q('UPDATE task_executions SET root_tag_id = $1, phase = NULL WHERE id = $2', [root, exec]),
      q(`INSERT INTO task_execution_tags (task_execution_id, tag_id, tag_parent_id, root_tag_id)
         SELECT $1, id, parent_id, $2 FROM tags WHERE id = ANY($3::uuid[])`, [exec, root, tagIds]),
    )
    if (opts === undefined) {
      steps.push(q(`DELETE FROM execution_selections es WHERE es.task_execution_id = $1 AND es.tag_id <> es.root_tag_id
        AND NOT EXISTS (SELECT 1 FROM task_execution_tags et WHERE et.task_execution_id = es.task_execution_id
                        AND et.tag_id = es.tag_id)`, [exec]))
    }
    if (planned) {
      steps.push(q(`DELETE FROM time_entry_selections tes WHERE tes.task_execution_id = $1 AND tes.branch_tag_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM task_execution_tags et WHERE et.task_execution_id = tes.task_execution_id
                        AND et.tag_id = tes.branch_tag_id)`, [exec]))
    }
  }
  steps.push(q(`UPDATE time_entries te SET started_at = e.completed_at - (te.ended_at - te.started_at), ended_at = e.completed_at
    FROM task_executions e WHERE e.id = te.task_execution_id AND te.task_execution_id = $1 AND te.estimated`, [exec]))
  if (opts !== undefined) {
    steps.push(
      step(async (c, ctx) => check(c, exec, opts, ctx.previous)),
      q('DELETE FROM execution_selections WHERE task_execution_id = $1', [exec]),
      q(`INSERT INTO execution_selections (task_execution_id, selection_id, option_id, selection_multiple, selection_global,
           tag_id, root_tag_id)
         SELECT e.id, s.id, o.id, s.multiple, s.is_global, s.tag_id, CASE WHEN s.is_global THEN NULL ELSE e.root_tag_id END
         FROM selection_options o JOIN selections s ON s.id = o.selection_id CROSS JOIN task_executions e
         WHERE o.id = ANY($2::uuid[]) AND e.id = $1`, [exec, opts]),
    )
  }
  const what = [opts !== undefined && 'escolhas', hasTags && (root === TAG.R ? 'caminho' : 'raiz')].filter(Boolean).join(' + ')
  return { name: `PUT do registro ${short(exec)} (${what})${planned ? ' com as cascatas' : ''}${lockSels ? ' com a trava' : ''}`, steps }
}

// Pausar e lápis da sessão (PUT /time-entries/:id) e PATCH da nota: um UPDATE na sessão
const pause = (entry) => ({ name: `Pausar/lápis da sessão ${short(entry)}`, steps: [
  q(`UPDATE time_entries SET started_at = started_at, ended_at = ended_at WHERE id = $1 AND NOT estimated
     AND (ended_at IS NOT NULL OR EXISTS (SELECT 1 FROM task_executions WHERE id = time_entries.task_execution_id
                                          AND completed_at IS NULL))`, [entry])] })
const note = (entry) => ({ name: `PATCH da nota ${short(entry)}`, steps: [
  q("UPDATE time_entries SET note = 'nota inventada' WHERE id = $1 AND NOT estimated", [entry])] })
// Retomar (POST /time-entries)
const resume = (exec) => ({ name: `Retomar ${short(exec)}`, steps: [
  q(`INSERT INTO time_entries (task_execution_id, started_at) SELECT id, now() - interval '1 minute'
     FROM task_executions WHERE id = $1 AND completed_at IS NULL FOR SHARE RETURNING id`, [exec])] })
// DELETE /time-entries/:id, com a limpeza das escolhas da sessão
const deleteEntry = (entry) => ({ name: `excluir a sessão ${short(entry)} (com a limpeza)`, steps: [
  step(async (c, ctx) => {
    const r = await c.query('SELECT task_execution_id AS e FROM time_entries WHERE id = $1', [entry])
    if (!r.rowCount) throw new Refuse('sessão não existe')
    ctx.exec = r.rows[0].e
  }),
  q('SELECT id FROM task_executions WHERE id = $1 FOR NO KEY UPDATE', (ctx) => [ctx.exec]),
  q('SELECT ended_at, estimated FROM time_entries WHERE id = $1 FOR UPDATE', [entry]),
  step(async (c, ctx) => {
    const n = (await c.query('SELECT count(*)::int AS n FROM time_entries WHERE task_execution_id = $1', [ctx.exec])).rows[0].n
    if (n <= 1) throw new Refuse('única sessão')
  }),
  q('DELETE FROM time_entry_selections WHERE time_entry_id = $1', [entry]),
  q('DELETE FROM time_entries WHERE id = $1', [entry]),
  q('SELECT id FROM time_entries WHERE task_execution_id = $1', (ctx) => [ctx.exec]),
] })
// PATCH /selections/:id (selections.js); countSessions = a contagem também nas sessões (falso = código de antes)
function patchSelection(sel, { multiple, active, countSessions = true } = {}) {
  return { name: `PATCH da seleção ${nameOf(sel)} (${multiple !== undefined ? `multiple=${multiple}` : `active=${active}`})`, steps: [
    q('LOCK TABLE selections IN SHARE ROW EXCLUSIVE MODE'),
    step(async (c, ctx) => {
      ctx.cur = (await c.query('SELECT tag_id, multiple FROM selections WHERE id = $1 FOR UPDATE', [sel])).rows[0]
    }),
    step(async (c, ctx) => {
      if (!(multiple === false && ctx.cur.multiple)) return
      const n = (await c.query(`SELECT count(*)::int AS n FROM (SELECT 1 FROM execution_selections WHERE selection_id = $1
        GROUP BY task_execution_id HAVING count(*) > 1) d`, [sel])).rows[0].n
      const m = countSessions ? (await c.query(`SELECT count(*)::int AS n FROM (SELECT 1 FROM time_entry_selections
        WHERE selection_id = $1 GROUP BY time_entry_id HAVING count(*) > 1) d`, [sel])).rows[0].n : 0
      if (n + m > 0) throw new Refuse('há escolhas duplas')
    }),
    q(`UPDATE selections SET multiple = COALESCE($1, multiple), active = COALESCE($2, active) WHERE id = $3`,
      [multiple ?? null, active ?? null, sel]),
  ] }
}
const deleteSelection = (sel) => ({ name: `apagar a seleção ${nameOf(sel)}`, steps: [
  q('LOCK TABLE selections IN SHARE ROW EXCLUSIVE MODE'),
  q('SELECT 1 FROM selections WHERE id = $1 FOR NO KEY UPDATE', [sel]),
  q('DELETE FROM selection_options WHERE selection_id = $1', [sel]),
  q('DELETE FROM selections WHERE id = $1', [sel]),
] })
const newOption = (sel) => ({ name: `nova opção em ${nameOf(sel)}`, steps: [
  q('SELECT 1 FROM selections WHERE id = $1 FOR UPDATE', [sel]),
  q('SELECT count(*)::int AS n FROM selection_options WHERE selection_id = $1 AND active', [sel]),
  q(`INSERT INTO selection_options (selection_id, name, position)
     SELECT $1, 'nova', COALESCE(max(position), 0) + 1 FROM selection_options WHERE selection_id = $1`, [sel]),
] })
const reactivate = (opt, sel) => ({ name: `reativar a opção ${nameOf(opt)}`, steps: [
  q('SELECT selection_id FROM selection_options WHERE id = $1', [opt]),
  q('SELECT 1 FROM selections WHERE id = $1 FOR UPDATE', [sel]),
  q('SELECT active FROM selection_options WHERE id = $1', [opt]),
  q('SELECT count(*)::int AS n FROM selection_options WHERE selection_id = $1 AND active', [sel]),
  q('UPDATE selection_options SET active = true WHERE id = $1', [opt]),
] })
const deleteOption = (opt) => ({ name: `apagar a opção ${nameOf(opt)}`, steps: [
  q('DELETE FROM selection_options WHERE id = $1', [opt])] })
const deleteTag = (tag) => ({ name: `apagar a tag ${nameOf(tag)}`, steps: [q('DELETE FROM tags WHERE id = $1', [tag])] })

const names = new Map(Object.entries({ ...TAG, ...EX, ...TE, ...SEL, ...OPT }).map(([k, v]) => [v, k]))
const short = (id) => names.get(id) ?? id.slice(-4)
const nameOf = short

// ---------- pares
const S1_NEW = [OPT.g1, OPT.a1, OPT.a2, OPT.x2, OPT.n1]
const REC_NEW = [OPT.g2, OPT.r2, OPT.a1, OPT.a2]
const writersOnSelections = (countSessions) => [
  patchSelection(SEL.SA, { multiple: false, countSessions }),
  patchSelection(SEL.G, { multiple: false, countSessions }),
  patchSelection(SEL.SR, { multiple: true, countSessions }),
  patchSelection(SEL.G, { active: false, countSessions }),
  deleteSelection(SEL.SN),
  newOption(SEL.SA),
  reactivate(OPT.a3, SEL.SA),
  deleteOption(OPT.x2),
  deleteOption(OPT.n2),
  deleteTag(TAG.A1),
]
const PAIRS = {
  sessao: [
    ...[
      selPut(TE.s1, [OPT.g2, OPT.a1, OPT.x1]),
      selPut(TE.s2, [OPT.g1, OPT.r1, OPT.n2]),
      recPut(EX.E1, { root: TAG.R2, tagIds: [], planned: true, lockSels: true }),
      recPut(EX.E1, { root: TAG.R, tagIds: [TAG.A], planned: true, lockSels: true }),
      recPut(EX.E1, { opts: REC_NEW, lockSels: true }),
      // Raiz nova com escolha que vale nela (só a global): o PUT chega ao COMMIT
      recPut(EX.E1, { opts: [OPT.g2], root: TAG.R2, tagIds: [], planned: true, lockSels: true }),
      pause(TE.s1), note(TE.s1), deleteEntry(TE.s1), deleteEntry(TE.s2),
      ...writersOnSelections(true),
    ].map((b) => [selPut(TE.s1, S1_NEW), b]),
    [selPut(TE.s3, [OPT.a1, OPT.a2, OPT.g1]), resume(EX.E2)],
    [selPut(TE.s3, [OPT.a1, OPT.a2, OPT.g1]), recPut(EX.E2, { opts: [OPT.g1], lockSels: true })],
  ],
  controle: writersOnSelections(true).map((b) => [selPut(TE.s1, S1_NEW, { sels: false }), b]),
  registro: writersOnSelections(false).map((b) => [recPut(EX.E1, { opts: REC_NEW }), b]),
  correcao: [
    ...writersOnSelections(true).map((b) => [recPut(EX.E1, { opts: REC_NEW, lockSels: true }), b]),
    ...writersOnSelections(true).map((b) => [recPut(EX.E1, { opts: REC_NEW, root: TAG.R, tagIds: [TAG.A], planned: true, lockSels: true }), b]),
    ...writersOnSelections(true).map((b) => [recPut(EX.E1, { root: TAG.R2, tagIds: [], planned: true, lockSels: true }), b]),
  ],
}

// ---------- executor
const outcome = (err) => {
  if (err instanceof Refuse) return 'recusa'
  return `${err.code ?? 'erro'}${err.constraint ? ` ${err.constraint}` : ''}`
}
// Previsto: COMMIT, recusa da rota, FK do banco num APAGAR em uso (a rota traduz em 409)
const expected = (op, out) => out === 'ok' || out === 'recusa' ||
  (out.startsWith('23503') && /^apagar|^excluir/.test(op.name))

// ---------- --codigo: o backend real contra o banco temporário
async function codeProbe(setup) {
  await setup.query(`CREATE FUNCTION sonda_dorme() RETURNS trigger AS $$
    BEGIN PERFORM pg_sleep(1.5); RETURN NULL; END $$ LANGUAGE plpgsql`)
  await setup.query(`CREATE TRIGGER sonda_dorme AFTER DELETE ON execution_selections
    FOR EACH STATEMENT EXECUTE FUNCTION sonda_dorme()`)
  await setup.query(`CREATE TRIGGER sonda_dorme AFTER DELETE ON time_entry_selections
    FOR EACH STATEMENT EXECUTE FUNCTION sonda_dorme()`)
  // O pool do backend lê DATABASE_URL ao ser importado: aponta pro temporário ANTES
  process.env.DATABASE_URL = at(TEMP)
  const backendDir = process.env.BACKEND_DIR ?? join(TESTS, '..', 'backend')
  const mod = (file) => import(pathToFileURL(join(backendDir, 'src', file)).href)
  const auth = await mod('auth.js')
  const { createApp } = await mod('app.js')
  const { pool } = await mod('db.js')
  const server = createApp(auth.loadConfig(process.env)).listen(0, '127.0.0.1')
  await new Promise((done) => server.once('listening', done))
  const base = `http://127.0.0.1:${server.address().port}`
  const cookie = await sessionCookie(base)
  const api = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { Cookie: `sf_session=${cookie}`, 'X-StudyFlow': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const text = await res.text()
    return { status: res.status, error: res.ok ? '' : (JSON.parse(text || '{}').error ?? text).slice(0, 90) }
  }
  // registro: o PUT regrava as escolhas de E1 (G:g2, SR:r2, SA:a1+a2). sessao: o PUT da sessão s1 troca G:g2, SA:a2,
  // SA1:x1 por G:g1, SA:a1+a2. Nos dois, o PATCH troca única ↔ múltipla de uma seleção que já estava. Com a trava, o
  // previsto é PUT 200 e PATCH 200, ou 409 quando o PUT deixou SA com duas opções
  const cases = [
    ['registro', SEL.SA, { multiple: false }, [200], [200, 409]],
    ['registro', SEL.G, { multiple: false }, [200], [200]],
    ['registro', SEL.SR, { multiple: true }, [200], [200]],
    ['sessao', SEL.SA, { multiple: false }, [200], [200, 409]],
    ['sessao', SEL.G, { multiple: false }, [200], [200]],
  ]
  let bad = 0
  try {
    for (const [kind, sel, change, wantPut, wantPatch] of cases) {
      for (let round = 1; round <= 2; round++) {
        await setup.query(FIXTURE)
        const when = (await setup.query('SELECT completed_at FROM task_executions WHERE id = $1', [EX.E1])).rows[0].completed_at
        const started = Date.now()
        const put = kind === 'registro'
          ? api('PUT', `/executions/${EX.E1}`, { description: null, completedAt: when.toISOString(), selectionOptionIds: REC_NEW })
          : api('PUT', `/time-entries/${TE.s1}/selections`, { selectionOptionIds: [OPT.g1, OPT.a1, OPT.a2] })
        await later(300)
        const patch = api('PATCH', `/selections/${sel}`, change)
        const [a, b] = await Promise.all([put, patch])
        const ok = wantPut.includes(a.status) && wantPatch.includes(b.status)
        if (!ok) bad++
        console.log(`[codigo] ${ok ? 'ok   ' : 'FALHOU'} PUT ${kind === 'registro' ? 'do registro' : 'da sessão'} (escolhas) × PATCH da seleção ${nameOf(sel)} ${JSON.stringify(change)}, rodada ${round}: ` +
          `PUT ${a.status}${a.error ? ` (${a.error})` : ''}, PATCH ${b.status}${b.error ? ` (${b.error})` : ''}, ${Date.now() - started} ms`)
      }
    }
  } finally {
    await new Promise((done) => server.close(done))
    await pool.end()
  }
  console.log(`== codigo: ${cases.length * 2} rodadas, ${bad} fora do previsto (backend de ${process.env.BACKEND_DIR ? 'BACKEND_DIR' : 'backend/'})\n`)
  return bad > 0
}

async function main() {
  const admin = new pg.Client({ connectionString: at('postgres') })
  await admin.connect()
  await admin.query(`DROP DATABASE IF EXISTS ${TEMP} WITH (FORCE)`)
  await admin.query(`CREATE DATABASE ${TEMP}`)
  const clients = []
  let failed = false
  try {
    const setup = new pg.Client({ connectionString: at(TEMP) })
    await setup.connect()
    clients.push(setup)
    const dir = join(TESTS, '..', 'backend', 'migrations')
    for (const f of readdirSync(dir).filter((n) => /^\d{4}_.*\.sql$/.test(n)).sort()) {
      await setup.query('BEGIN')
      await setup.query(readFileSync(join(dir, f), 'utf8'))
      await setup.query('COMMIT')
    }
    await setup.query(FIXTURE)
    const counts = (await setup.query(`SELECT (SELECT count(*) FROM execution_selections)::int AS es,
      (SELECT count(*) FROM time_entry_selections)::int AS tes`)).rows[0]
    if (counts.es !== 3 || counts.tes !== 5) throw new Error(`fixture inesperada: ${JSON.stringify(counts)}`)
    if (CODE) failed = await codeProbe(setup)

    const cA = new pg.Client({ connectionString: at(TEMP) })
    const cB = new pg.Client({ connectionString: at(TEMP) })
    for (const c of [cA, cB]) {
      await c.connect()
      clients.push(c)
      await c.query("SET lock_timeout = '8s'")
      await c.query("SET statement_timeout = '15s'")
    }
    const pidA = (await cA.query('SELECT pg_backend_pid() AS p')).rows[0].p
    const pidB = (await cB.query('SELECT pg_backend_pid() AS p')).rows[0].p
    const waiting = async (pid) => (await setup.query('SELECT cardinality(pg_blocking_pids($1)) AS n', [pid])).rows[0].n > 0

    // Uma rodada: first roda k passos, second roda inteira até terminar ou esperar, first segue
    async function round(first, second, k, cFirst, cSecond, pidSecond, pidFirst) {
      await setup.query(FIXTURE)
      const r = { first: null, second: null, waited: false }
      const ctxF = {}
      const ctxS = {}
      await cFirst.query('BEGIN')
      try {
        for (let i = 0; i < k; i++) await first.steps[i](cFirst, ctxF)
      } catch (err) {
        r.first = outcome(err)
        await cFirst.query('ROLLBACK')
      }
      let secondDone = false
      const secondRun = (async () => {
        await cSecond.query('BEGIN')
        try {
          for (const s of second.steps) await s(cSecond, ctxS)
          await cSecond.query('COMMIT')
          r.second = 'ok'
        } catch (err) {
          r.second = outcome(err)
          await cSecond.query('ROLLBACK').catch(() => {})
        }
        secondDone = true
      })()
      while (!secondDone) {
        if (await waiting(pidSecond)) { r.waited = true; break }
        await later(3)
      }
      const firstRun = (async () => {
        if (r.first) return
        try {
          for (let i = k; i < first.steps.length; i++) await first.steps[i](cFirst, ctxF)
          await cFirst.query('COMMIT')
          r.first = 'ok'
        } catch (err) {
          r.first = outcome(err)
          await cFirst.query('ROLLBACK').catch(() => {})
        }
      })()
      // Espera também do lado de quem seguiu depois (vale como "houve espera")
      const watch = (async () => {
        while (!r.first || !secondDone) {
          if (!r.waited && ((await waiting(pidFirst)) || (await waiting(pidSecond)))) r.waited = true
          await later(5)
        }
      })()
      await Promise.all([firstRun, secondRun, watch])
      return r
    }

    const report = {}
    for (const group of groups) {
      const pairs = PAIRS[group]
      if (!pairs) throw new Error(`grupo desconhecido: ${group}`)
      const g = { runs: 0, waited: 0, deadlocks: 0, unexpected: 0, pairs: [] }
      for (const [A, B] of pairs) {
        const p = { name: `${A.name} × ${B.name}`, runs: 0, waited: 0, deadlocks: 0, unexpected: [], outcomes: new Set() }
        for (const [X, Y, cX, cY, pX, pY] of [[A, B, cA, cB, pidA, pidB], [B, A, cB, cA, pidB, pidA]]) {
          for (let k = 0; k <= X.steps.length; k++) {
            const r = await round(X, Y, k, cX, cY, pY, pX)
            p.runs++
            if (r.waited) p.waited++
            for (const [op, out] of [[X, r.first], [Y, r.second]]) {
              p.outcomes.add(`${op === A ? 'A' : 'B'}:${out}`)
              if (out.startsWith('40P01')) p.deadlocks++
              else if (!expected(op, out)) p.unexpected.push(`${op.name}: ${out} (corte ${k} de ${X === A ? 'A' : 'B'})`)
            }
          }
        }
        g.runs += p.runs
        g.waited += p.waited
        g.deadlocks += p.deadlocks
        g.unexpected += p.unexpected.length
        g.pairs.push(p)
        const flag = p.deadlocks ? 'DEADLOCK' : p.unexpected.length ? 'INESPERADO' : 'ok'
        console.log(`[${group}] ${flag.padEnd(10)} ${p.name}: ${p.runs} rodadas, ${p.waited} com espera, ${p.deadlocks} deadlocks; ${[...p.outcomes].sort().join(' ')}`)
        for (const x of p.unexpected.slice(0, 3)) console.log(`             ${x}`)
      }
      report[group] = g
      console.log(`== ${group}: ${g.pairs.length} pares, ${g.runs} rodadas, ${g.waited} com espera, ${g.deadlocks} deadlocks, ${g.unexpected} fora do previsto\n`)
    }
    for (const [group, g] of Object.entries(report)) {
      if (group === 'controle' && g.deadlocks === 0) { console.log('FALHOU o controle não deu deadlock: a sonda não enxerga o ciclo'); failed = true }
      if (['sessao', 'correcao'].includes(group) && (g.deadlocks || g.unexpected)) { console.log(`FALHOU ${group}: ${g.deadlocks} deadlocks, ${g.unexpected} fora do previsto`); failed = true }
    }
    if (report.registro && report.registro.deadlocks === 0) {
      console.log('FALHOU o registro sem a trava não deu deadlock: a sonda não enxerga o ciclo que a correção fecha')
      failed = true
    }
  } finally {
    for (const c of clients) await c.end().catch(() => {})
    await admin.query(`DROP DATABASE IF EXISTS ${TEMP} WITH (FORCE)`)
    const left = (await admin.query('SELECT count(*)::int AS n FROM pg_database WHERE datname = $1', [TEMP])).rows[0].n
    console.log(left === 0 ? 'banco temporário apagado' : 'BANCO TEMPORÁRIO SOBROU')
    await admin.end()
  }
  process.exitCode = failed ? 1 : 0
}
await main()
