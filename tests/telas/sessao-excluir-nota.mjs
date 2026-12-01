// Excluir sessão que tem nota (NB3b), no Histórico e no cartão da Lista: com nota, a confirmação avisa que a nota
// também será apagada (sem mostrar o texto dela); sem nota, a confirmação é a de sempre, igual letra por letra. Recusar
// a confirmação não apaga nada; aceitar apaga a sessão e a nota (banco), renumera as que sobram e atualiza a frase.
// A única sessão do registro segue sem confirmação. Erro do servidor depois de confirmar: a nota continua.
//
// Dados próprios (prefixo teste-notas-x), uma tarefa por registro, notas inventadas gravadas pelo PATCH, tudo
// apagado no fim; o seed não é tocado.
// Uso (raiz): node --env-file=backend/.env tests/telas/sessao-excluir-nota.mjs
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { API, APP, CHROME } from '../config.mjs'
import { apiFetch, launch } from '../sessao.mjs'
import { deleteExecutions } from '../limpeza.mjs'

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL ausente: rode com --env-file=backend/.env (a limpeza usa o banco)')
  process.exit(2)
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const P = 'teste-notas-x'
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const eq = (name, got, want) =>
  check(name, JSON.stringify(got) === JSON.stringify(want), `obtido ${JSON.stringify(got)}, esperado ${JSON.stringify(want)}`)
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
async function api(method, path, body) {
  const res = await apiFetch(API + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null }
}
const NOW = Date.now()
const min = (m) => new Date(NOW + m * 60_000).toISOString()
const ZONE = 'America/Sao_Paulo'
const hhmm = (iso) => new Intl.DateTimeFormat('pt-BR', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))
const clock = (minutes) => `00:${String(minutes).padStart(2, '0')}:00`

const NOTE_2 = 'Frase inventada zebra quartzo da segunda.'
const NOTE_3 = 'Outra frase inventada lampada girassol da terceira.'
const WORDS = ['zebra', 'quartzo', 'lampada', 'girassol', 'segunda', 'terceira', 'inventada']
const WARNING = 'A nota desta sessão também será apagada.'

const executions = []
const taskIds = []
let browser
try {
  const record = async (key, { estimatedSeconds } = {}) => {
    const title = `${P} ${key}`
    const task = (await api('POST', '/tasks', { title })).body
    taskIds.push(task.id)
    const r = await api('POST', '/executions', { taskId: task.id, description: `${P} descrição ${key}`, completedAt: min(-5), ...(estimatedSeconds ? { estimatedSeconds } : {}) })
    if (r.status !== 201) throw new Error(`registro ${key} não criado: ${r.status} ${JSON.stringify(r.body)}`)
    executions.push(r.body.id)
    return { id: r.body.id, title }
  }
  const add = async (executionId, from, to, note = null) => {
    const id = randomUUID()
    await pool.query('INSERT INTO time_entries (id, task_execution_id, started_at, ended_at) VALUES ($1, $2, $3, $4)', [id, executionId, min(from), min(to)])
    if (note !== null) {
      const r = await api('PATCH', `/time-entries/${id}`, { note })
      if (r.status !== 200) throw new Error(`PATCH da nota falhou: ${r.status} ${JSON.stringify(r.body)}`)
    }
    return { id, label: `${hhmm(min(from))}–${hhmm(min(to))}`, start: hhmm(min(from)), minutes: to - from }
  }
  // 'LINHA-AUSENTE' = a sessão não existe mais (null é a sessão sem nota)
  const noteInDb = async (entry) => {
    const row = (await pool.query('SELECT note FROM time_entries WHERE id = $1', [entry.id])).rows[0]
    return row ? row.note : 'LINHA-AUSENTE'
  }
  const confirmFor = (entry, withNote) => `Excluir a sessão das ${entry.start} (${clock(entry.minutes)})? ${withNote ? `${WARNING} ` : ''}Não dá pra desfazer.`

  // A: três reais (a 1ª sem nota, as outras duas com) e uma estimada
  const A = await record('A', { estimatedSeconds: 600 })
  const a1 = await add(A.id, -300, -290)
  const a2 = await add(A.id, -200, -190, NOTE_2)
  const a3 = await add(A.id, -100, -90, NOTE_3)
  // B: uma só, com nota. C: duas, a de baixo com nota. D: duas, uma "com nota" de só espaços (a API grava null)
  const B = await record('B')
  const b1 = await add(B.id, -60, -50, 'Nota inventada da única sessão.')
  const C = await record('C')
  const c1 = await add(C.id, -80, -70)
  const c2 = await add(C.id, -40, -30, 'Nota inventada do cartão da Lista.')
  const D = await record('D')
  const d1 = await add(D.id, -80, -70, '   \n\t ')
  await add(D.id, -40, -30)
  // E: para o erro do servidor depois de confirmar
  const E = await record('E')
  const e1 = await add(E.id, -80, -70)
  const e2 = await add(E.id, -40, -30, 'Nota inventada que precisa sobreviver ao erro.')

  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.emulateTimezone(ZONE)
  await page.setViewport({ width: 390, height: 900 })
  const dialogs = []
  let answer = 'accept'
  page.on('dialog', async (d) => {
    dialogs.push(d.message())
    if (answer === 'accept') await d.accept()
    else await d.dismiss()
  })
  const requests = []
  let failDelete = false
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    const url = new URL(req.url())
    if (url.pathname.startsWith('/api/')) requests.push({ method: req.method(), path: url.pathname })
    if (failDelete && req.method() === 'DELETE') {
      return req.respond({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Sessão rodando: pause antes de excluir.' }) })
    }
    return req.continue()
  })
  const deletes = () => requests.filter((q) => q.method === 'DELETE')
  const open = async (path) => {
    await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
    await page.evaluate(() => sessionStorage.clear())
    await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
  }
  const CARD = (r) => `[...document.querySelectorAll('article')].find((a) => a.querySelector(':scope > div > h4')?.textContent.trim() === ${JSON.stringify(r.title)})`
  const history = async (r) => {
    await open('/historico')
    await page.waitForFunction(`Boolean(${CARD(r)})`)
  }
  const listCard = async (r) => {
    await open('/')
    await page.evaluate((t) => document.querySelector(`button[aria-label="Mais ações de ${t}"]`).click(), r.title)
    await page.waitForFunction(() => [...document.querySelectorAll('[role="menuitem"]')].some((x) => x.textContent.trim() === 'Ver histórico'))
    await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].find((x) => x.textContent.trim() === 'Ver histórico').click())
    await page.waitForFunction(`Boolean(${CARD(r)})`)
  }
  const openSessions = async (r) => {
    await page.evaluate(`(() => { const t = [...${CARD(r)}.querySelectorAll('button[aria-expanded]')].find((b) => /\\d+ sess(ão|ões)/.test(b.textContent)); if (t.getAttribute('aria-expanded') !== 'true') t.click() })()`)
    await page.waitForFunction(`[...${CARD(r)}.querySelectorAll('li')].some((li) => /\\d{2}:\\d{2}–\\d{2}:\\d{2}/.test(li.textContent))`)
  }
  const read = (r) => page.evaluate(`(() => {
    const a = ${CARD(r)}
    return {
      summary: a.querySelector('[data-note-summary]')?.textContent ?? null,
      rows: [...a.querySelectorAll('li')].filter((li) => /\\d{2}:\\d{2}–\\d{2}:\\d{2}/.test(li.textContent)).map((li) => ({
        label: li.querySelector('span').textContent.replace(/\\s+/g, ' ').trim().split(' · ')[0],
        note: li.querySelector('[data-session-note]')?.textContent ?? null,
        error: li.querySelector('[role="alert"]')?.textContent ?? null,
      })),
    }
  })()`)
  const pressDelete = (r, index) => page.evaluate(`(() => { const lis = [...${CARD(r)}.querySelectorAll('li')].filter((li) => /\\d{2}:\\d{2}–\\d{2}:\\d{2}/.test(li.textContent)); lis[${index}].querySelector('button[aria-label^="Excluir sessão"]').click() })()`)
  const settle = async () => { await pause(500) }
  // O texto de nenhuma nota aparece na mensagem
  const leaks = (message) => WORDS.filter((w) => message.toLowerCase().includes(w))

  // ---------- Histórico, registro A
  await history(A)
  await openSessions(A)
  let a = await read(A)
  eq('A: três reais e uma estimada, notas só nas sessões 2 e 3', [a.rows.filter((x) => x.label.startsWith('Sessão')).length, a.rows.filter((x) => x.label === 'Estimada').length, a.rows.filter((x) => x.note).map((x) => x.label)], [3, 1, ['Sessão 2', 'Sessão 3']])
  eq('A: a frase antes de excluir', a.summary, 'Sessões 2 e 3 têm texto')

  // sem nota (a Sessão 1), com notas nas outras: a confirmação é a de sempre
  const idx = (label) => a.rows.findIndex((x) => x.label === label)
  dialogs.length = 0
  answer = 'dismiss'
  requests.length = 0
  await pressDelete(A, idx('Sessão 1'))
  await settle()
  eq('sem nota: a confirmação é exatamente a de antes (e não cita nota nem texto)', dialogs, [confirmFor(a1, false)])
  eq('sem nota, recusada: nenhum DELETE e as 3 sessões continuam', [deletes().length, (await read(A)).rows.length], [0, 4])
  answer = 'accept'
  dialogs.length = 0
  await pressDelete(A, idx('Sessão 1'))
  await page.waitForFunction(`(${CARD(A)}.querySelector('[data-note-summary]')?.textContent ?? null) === 'Sessões 1 e 2 têm texto'`, { timeout: 5000 }).catch(() => {})
  a = await read(A)
  eq('sem nota, aceita: um DELETE, a frase renumera para "Sessões 1 e 2" e cada texto vai com a sua sessão', [deletes().length, a.summary, a.rows.filter((x) => x.label !== 'Estimada').map((x) => [x.label, x.note])], [1, 'Sessões 1 e 2 têm texto', [['Sessão 1', NOTE_2], ['Sessão 2', NOTE_3]]])
  eq('sem nota, aceita: a sessão saiu do banco', (await pool.query('SELECT count(*)::int AS n FROM time_entries WHERE id = $1', [a1.id])).rows[0].n, 0)

  // com nota: a confirmação avisa
  dialogs.length = 0
  answer = 'dismiss'
  requests.length = 0
  await pressDelete(A, idx('Sessão 1')) // a antiga 2, com NOTE_2
  await settle()
  eq('com nota: a confirmação é a de antes com o aviso da nota, no meio', dialogs, [confirmFor(a2, true)])
  eq('com nota: a mensagem não mostra nenhuma palavra do texto da nota', leaks(dialogs[0] ?? ''), [])
  eq('com nota, recusada: nenhum DELETE, a nota continua na tela e no banco', [deletes().length, (await read(A)).rows[0].note, await noteInDb(a2)], [0, NOTE_2, NOTE_2])
  answer = 'accept'
  dialogs.length = 0
  await pressDelete(A, idx('Sessão 1'))
  await page.waitForFunction(`(${CARD(A)}.querySelector('[data-note-summary]')?.textContent ?? null) === 'Sessão 1 tem texto'`, { timeout: 5000 }).catch(() => {})
  a = await read(A)
  eq('com nota, aceita: um DELETE e a mesma mensagem', [deletes().length, dialogs], [1, [confirmFor(a2, true)]])
  eq('com nota, aceita: a que sobrou vira a Sessão 1 com o texto dela, e a frase acompanha', [a.summary, a.rows.filter((x) => x.label !== 'Estimada').map((x) => [x.label, x.note])], ['Sessão 1 tem texto', [['Sessão 1', NOTE_3]]])
  eq('com nota, aceita: a sessão e a nota saíram do banco; a outra nota ficou', [await noteInDb(a2), await noteInDb(a3)], ['LINHA-AUSENTE', NOTE_3])
  eq('a nota apagada não aparece mais em lugar nenhum da página', await page.evaluate((t) => document.body.textContent.includes(t), NOTE_2), false)

  // ---------- a única sessão do registro: sem confirmação, com a frase de sempre
  await history(B)
  await openSessions(B)
  dialogs.length = 0
  requests.length = 0
  await pressDelete(B, 0)
  await settle()
  const b = await read(B)
  eq('única sessão com nota: sem confirmação, sem DELETE, com a frase de recusa', [dialogs, deletes().length, b.rows[0].error], [[], 0, 'Esta é a única sessão do registro.'])
  eq('única sessão com nota: a nota continua na tela e no banco', [b.rows[0].note, await noteInDb(b1)], ['Nota inventada da única sessão.', 'Nota inventada da única sessão.'])

  // ---------- nota só com espaços (virou null): confirmação simples
  await history(D)
  await openSessions(D)
  dialogs.length = 0
  await pressDelete(D, 0)
  await settle()
  eq('nota de só espaços é nenhuma nota: confirmação simples', dialogs, [confirmFor(d1, false)])

  // ---------- erro do servidor depois de confirmar: a nota continua
  await history(E)
  await openSessions(E)
  dialogs.length = 0
  requests.length = 0
  failDelete = true
  await pressDelete(E, 1) // a 2ª, com nota
  await page.waitForFunction(`${CARD(E)}.querySelector('li [role="alert"]')`)
  failDelete = false
  const e = await read(E)
  eq('erro depois de confirmar: o aviso foi dado, a mensagem do servidor aparece na linha', [dialogs, e.rows[1].error], [[confirmFor(e2, true)], 'Sessão rodando: pause antes de excluir.'])
  eq('erro depois de confirmar: a nota continua na tela e no banco; as duas sessões também', [e.rows[1].note, await noteInDb(e2), (await pool.query('SELECT count(*)::int AS n FROM time_entries WHERE id = ANY($1::uuid[])', [[e1.id, e2.id]])).rows[0].n], ['Nota inventada que precisa sobreviver ao erro.', 'Nota inventada que precisa sobreviver ao erro.', 2])

  // ---------- cartão da Lista
  await listCard(C)
  await openSessions(C)
  let c = await read(C)
  eq('Lista: a frase e a nota antes de excluir', [c.summary, c.rows.map((x) => x.note)], ['Sessão 2 tem texto', [null, 'Nota inventada do cartão da Lista.']])
  dialogs.length = 0
  requests.length = 0
  await pressDelete(C, 1)
  await page.waitForFunction(`!${CARD(C)}.querySelector('[data-note-summary]')`, { timeout: 5000 }).catch(() => {})
  c = await read(C)
  eq('Lista: a mesma confirmação com o aviso, um DELETE, e a frase some', [dialogs, deletes().length, c.summary, c.rows.length], [[confirmFor(c2, true)], 1, null, 1])
  eq('Lista: a sessão sem nota ficou, e a nota saiu do banco', [await noteInDb(c1), await noteInDb(c2)], [null, 'LINHA-AUSENTE'])

  check(`checagens feitas: ${results.length}, esperado 21`, results.length === 21, String(results.length))
} catch (err) {
  check('bateria sem erro inesperado', false, String(err.stack).split('\n').slice(0, 4).join(' | '))
} finally {
  await browser?.close()
  await deleteExecutions(pool, executions)
  if (taskIds.length) await pool.query('DELETE FROM tasks WHERE id = ANY($1::uuid[])', [taskIds])
  const left = await pool.query(`SELECT (SELECT count(*) FROM tasks WHERE title LIKE $1)::int + (SELECT count(*) FROM task_executions WHERE task_title_at_time LIKE $1)::int AS n`, [`${P}%`])
  check('dados de teste apagados', left.rows[0].n === 0, `${left.rows[0].n} sobrando`)
  await pool.end()
  const ok = results.filter(Boolean).length
  console.log(`\n${ok} de ${results.length}`)
  process.exitCode = ok === results.length ? 0 : 1
}
