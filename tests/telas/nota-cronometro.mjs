// Nota de texto da sessão no cronômetro (NB4). A nota é da sessão em curso: grava sozinha 2 s depois da última tecla (relógio
// controlado no navegador: o setTimeout de 2000 ms fica numa fila que o teste dispara), ao sair do campo e, no Pausar e no
// Finalizar, DEPOIS de fechar a sessão (o fim é a hora do clique, mesmo com o PATCH da nota lento). Uma gravação por vez, a
// mais nova na sequência; limite de 2000 como no lápis; falha não perde o texto nem bloqueia Pausar e Finalizar; Retomar abre a
// sessão seguinte com o campo vazio; resposta atrasada do PATCH não desfaz o Pausar; nada de texto em storage, console ou erro.
// Frases inventadas. Dados próprios (prefixo teste-nota-cron), apagados no fim; pausa a sessão do seed e a devolve.
// Uso (raiz do repo): node --env-file=backend/.env tests/telas/nota-cronometro.mjs
import pg from 'pg'
import { API, APP, CHROME } from '../config.mjs'
import { apiFetch, launch } from '../sessao.mjs'
import { deleteExecutions, pauseRunning, resumeRunning } from '../limpeza.mjs'

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL ausente: rode com --env-file=backend/.env (a limpeza usa o banco)')
  process.exit(2)
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const P = 'teste-nota-cron'
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
async function api(method, path, body) {
  const res = await apiFetch(API + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${text}`)
  return text ? JSON.parse(text) : null
}
// "hh:mm" do estado contra o relógio de agora (a bateria roda na mesma máquina e fuso do navegador)
const minutesApart = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number)
  const now = new Date()
  const diff = Math.abs(h * 60 + m - (now.getHours() * 60 + now.getMinutes()))
  return Math.min(diff, 1440 - diff)
}
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString()
// Frases inventadas (nunca aparecem em storage, console, erro ou URL)
const F1 = 'primeira frase inventada da sessão'
const F2 = 'segunda frase inventada da sessão'
const F3 = 'terceira frase inventada da sessão'
const ALL = [F1, F2, F3, 'um dois', 'antes de pausar', 'antes de finalizar', 'texto que falha', 'texto longo atrasado']

const seedSession = await pauseRunning(pool)
let taskId = null
let browser
try {
  taskId = (await api('POST', '/tasks', { title: `${P} tarefa` })).id
  let n = 0
  const openRecord = async (startedAt = ago(10)) => {
    n += 1
    const rec = await api('POST', '/executions', { taskId, description: `${P} reg ${n}`, completedAt: null })
    const entry = await api('POST', '/time-entries', { taskExecutionId: rec.id, startedAt })
    return { id: rec.id, description: `${P} reg ${n}`, entry }
  }
  const sessionsOf = async (id) => (await pool.query('SELECT id, started_at, ended_at, note, estimated FROM time_entries WHERE task_execution_id = $1 ORDER BY started_at', [id])).rows
  const closeOpen = async () => {
    await pool.query('UPDATE time_entries SET ended_at = now() WHERE ended_at IS NULL AND task_execution_id IN (SELECT id FROM task_executions WHERE task_id = $1)', [taskId])
    await deleteExecutions(pool, (await pool.query('SELECT id FROM task_executions WHERE task_id = $1', [taskId])).rows.map((r) => r.id))
  }

  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.setViewport({ width: 390, height: 900 })
  // Fila controlada do debounce: com window.__fake ligado, setTimeout(…, 2000) vai pra uma fila que o teste dispara
  await page.evaluateOnNewDocument(() => {
    window.__fake = false
    window.__queue = []
    window.__armedTotal = 0
    let seq = 0
    const realSet = window.setTimeout.bind(window)
    const realClear = window.clearTimeout.bind(window)
    window.setTimeout = (fn, ms, ...rest) => {
      if (window.__fake && ms === 2000) {
        const id = `fake${++seq}`
        window.__queue.push({ id, fn })
        window.__armedTotal += 1
        return id
      }
      return realSet(fn, ms, ...rest)
    }
    window.clearTimeout = (id) => {
      if (typeof id === 'string' && id.startsWith('fake')) {
        window.__queue = window.__queue.filter((t) => t.id !== id)
        return
      }
      return realClear(id)
    }
    window.__fire = () => {
      const due = window.__queue
      window.__queue = []
      due.forEach((t) => t.fn())
    }
  })
  const consoleLines = []
  const pageErrors = []
  page.on('console', (msg) => consoleLines.push(msg.text()))
  page.on('pageerror', (error) => pageErrors.push(String(error)))

  // PATCH e PUT das sessões: registro, e o que fazer com o PATCH
  const patchLog = []
  const putLog = []
  const held = []
  let patchMode = 'pass'
  let patchFail = { status: 500, error: 'erro interno' }
  await page.setRequestInterception(true)
  page.on('request', async (req) => {
    const url = new URL(req.url())
    const isEntry = /\/api\/time-entries\/[0-9a-f-]+$/.test(url.pathname)
    if (req.method() === 'PATCH' && isEntry) {
      const body = JSON.parse(req.postData() ?? '{}')
      patchLog.push({ id: url.pathname.split('/').pop(), note: body.note, at: Date.now() })
      if (patchMode === 'fail') {
        return req.respond({ status: patchFail.status, contentType: 'application/json', body: JSON.stringify({ error: patchFail.error }) })
      }
      if (patchMode === 'hold') {
        await new Promise((resolve) => held.push(resolve))
        return req.continue()
      }
      if (patchMode === 'slow') {
        await pause(3000)
        return req.continue()
      }
      if (patchMode === 'stale') {
        // O servidor aplica já, mas a RESPOSTA (com a sessão como estava, ainda rodando) só chega depois do Pausar
        const real = await apiFetch(req.url(), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: req.postData() })
        const text = await real.text()
        await new Promise((resolve) => held.push(resolve))
        return req.respond({ status: real.status, contentType: 'application/json', body: text })
      }
      return req.continue()
    }
    if (req.method() === 'PUT' && isEntry) putLog.push({ id: url.pathname.split('/').pop(), ...JSON.parse(req.postData() ?? '{}'), at: Date.now() })
    return req.continue()
  })
  const release = () => held.splice(0).forEach((resolve) => resolve())

  const open = async () => {
    await page.goto(`${APP}/executar?tarefa=${taskId}`, { waitUntil: 'domcontentloaded' })
    await page.evaluate(() => sessionStorage.clear())
    await page.goto(`${APP}/executar?tarefa=${taskId}`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('[data-session-note] textarea')
    await pause(150)
  }
  // Tudo o que já apareceu em sessionStorage/localStorage logo depois de cada digitação (a página é recarregada várias vezes)
  let storageSeen = ''
  const type = async (text) => {
    storageSeen += await page.evaluate((v) => {
      const el = document.querySelector('[data-session-note] textarea')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      return JSON.stringify([{ ...sessionStorage }, { ...localStorage }])
    }, text)
    await pause(30)
    storageSeen += await page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]))
  }
  const blur = () => page.evaluate(() => document.querySelector('[data-session-note] textarea').blur())
  const focusField = () => page.evaluate(() => document.querySelector('[data-session-note] textarea').focus())
  const field = () => page.evaluate(() => {
    const block = document.querySelector('[data-session-note]')
    const el = block?.querySelector('textarea')
    return {
      present: !!el,
      value: el?.value ?? null,
      name: el?.labels?.[0]?.querySelector('span')?.textContent.trim() ?? null,
      describedBy: el ? document.getElementById(el.getAttribute('aria-describedby') ?? '')?.textContent.trim() : null,
      invalid: el?.getAttribute('aria-invalid') ?? null,
      status: block?.querySelector('[data-note-status]')?.textContent.trim() ?? null,
      statusRole: block?.querySelector('[data-note-status]')?.getAttribute('role') ?? null,
      alert: block?.querySelector('[role="alert"]')?.textContent.trim() ?? null,
      retry: [...(block?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Tentar de novo')?.getBoundingClientRect().height ?? null,
      others: block?.querySelector('[data-notes-others]')?.textContent.trim() ?? null,
      focused: document.activeElement === el,
      pill: document.querySelector('main')?.innerText.includes('Pausado') ? 'Pausado' : document.querySelector('main')?.innerText.includes('Rodando') ? 'Rodando' : null,
    }
  })
  const armed = () => page.evaluate(() => window.__queue.length)
  const fire = () => page.evaluate(() => window.__fire())
  const fake = (on) => page.evaluate((v) => { window.__fake = v; window.__queue = [] }, on)
  const click = (label) => page.evaluate((t) => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === t || (t === 'Desfazer' && b.textContent.trim().startsWith('Desfazer'))).click(), label)
  const waitText = (label) => page.waitForFunction((t) => [...document.querySelectorAll('main button')].some((b) => b.textContent.trim() === t), {}, label)
  const settle = async () => { await pause(400) }
  const since = (list, from) => list.slice(from)

  // ---------- 1. o campo: nome, posição, contador
  let r = await openRecord()
  await open()
  let f = await field()
  check('o campo se chama "Nota da sessão 1", vazio, com o contador "0 de 2000"', f.present && f.name === 'Nota da sessão 1' && f.value === '' && f.describedBy === '0 de 2000', JSON.stringify(f))
  check('a região de estado é role="status" (sempre presente, vazia no começo)', f.statusRole === 'status' && f.status === '', JSON.stringify(f))
  const order = await page.evaluate(() => {
    const note = document.querySelector('[data-session-note]')
    const desc = [...document.querySelectorAll('main label')].find((l) => l.textContent.includes('O que foi feito'))
    const pausar = [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Pausar')
    return { afterPausar: !!(pausar.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING), beforeDescription: !!(note.compareDocumentPosition(desc) & Node.DOCUMENT_POSITION_FOLLOWING) }
  })
  check('a nota fica entre o cartão do relógio e o "O que foi feito"', order.afterPausar && order.beforeDescription, JSON.stringify(order))
  check('abrir a tela não grava nada', patchLog.length === 0 && (await sessionsOf(r.id))[0].note === null)

  // ---------- 2. debounce real: nada em 1 s, grava por volta de 2 s
  let from = patchLog.length
  await type(F1)
  f = await field()
  check('digitando: o estado é "Não salva" (curto) e o contador anda', f.status === 'Não salva' && f.describedBy === `${F1.length} de 2000`, JSON.stringify(f))
  await pause(1000)
  check('com 1 s depois da tecla ainda não saiu nenhum PATCH', since(patchLog, from).length === 0, JSON.stringify(patchLog))
  await page.waitForFunction(() => document.querySelector('[data-note-status]')?.textContent.startsWith('Salva '), { timeout: 5000 }).catch(() => {})
  f = await field()
  check('depois do prazo: um PATCH com a frase, e o estado vira "Salva hh:mm" (a hora de agora)', since(patchLog, from).length === 1 && since(patchLog, from)[0].note === F1 && /^Salva \d\d:\d\d$/.test(f.status ?? '') && minutesApart(f.status.slice(6)) <= 1, `${JSON.stringify(since(patchLog, from))} ${f.status}`)
  check('a nota está na sessão certa, no banco', (await sessionsOf(r.id))[0].note === F1)

  // ---------- 3. relógio controlado: um timer só, a última tecla vale
  await fake(true)
  from = patchLog.length
  const armedBefore = await page.evaluate(() => window.__armedTotal)
  await type('a')
  await type('ab')
  await type(F2)
  check('3 teclas = 3 armadas, 1 só na fila (cada tecla desarma a anterior)', (await page.evaluate(() => window.__armedTotal)) - armedBefore === 3 && (await armed()) === 1, `${await armed()}`)
  check('antes de disparar o timer não sai PATCH', since(patchLog, from).length === 0)
  await fire()
  await settle()
  check('disparado o timer, sai UM PATCH com o último texto (a última tecla não se perde)', since(patchLog, from).length === 1 && since(patchLog, from)[0].note === F2, JSON.stringify(since(patchLog, from)))
  // sair do campo grava na hora e desarma o timer
  from = patchLog.length
  await focusField()
  await type(F3)
  check('digitar arma o timer', (await armed()) === 1)
  await blur()
  await settle()
  check('sair do campo grava na hora, e o timer foi desarmado', since(patchLog, from).length === 1 && since(patchLog, from)[0].note === F3 && (await armed()) === 0, `${JSON.stringify(since(patchLog, from))} ${await armed()}`)
  from = patchLog.length
  await fire()
  await settle()
  check('disparar de novo não repete o PATCH', since(patchLog, from).length === 0)

  // ---------- 4. uma gravação por vez; a mais nova na sequência
  patchMode = 'hold'
  from = patchLog.length
  await focusField()
  await type('um')
  await blur()
  await pause(300)
  await focusField()
  await type('um dois')
  await blur()
  await pause(300)
  f = await field()
  check('PATCH em andamento: o segundo não sai junto (uma gravação por vez) e o estado é "Salvando…"', since(patchLog, from).length === 1 && f.status === 'Salvando…', `${since(patchLog, from).length} ${f.status}`)
  patchMode = 'pass'
  release()
  await pause(700)
  check('depois da primeira, o texto mais novo vai na sequência', since(patchLog, from).length === 2 && since(patchLog, from)[1].note === 'um dois' && (await sessionsOf(r.id))[0].note === 'um dois', `${JSON.stringify(since(patchLog, from))}`)

  // ---------- 5. espaços das pontas, vazio apaga
  from = patchLog.length
  await focusField()
  await type('   com espaços   ')
  await blur()
  await settle()
  check('espaços das pontas saem antes de gravar', since(patchLog, from)[0]?.note === 'com espaços', JSON.stringify(since(patchLog, from)))
  await focusField()
  await type('')
  f = await field()
  check('campo vazio sobre nota gravada: avisa que apaga', f.describedBy === 'A nota será apagada ao salvar.', f.describedBy)
  await blur()
  await settle()
  check('esvaziar grava null e apaga a nota', since(patchLog, from).at(-1)?.note === null && (await sessionsOf(r.id))[0].note === null, JSON.stringify(since(patchLog, from)))

  // ---------- 6. limite de 2000
  from = patchLog.length
  await focusField()
  await type('x'.repeat(2001))
  f = await field()
  check('2001: contador com o excesso, campo inválido, nenhum timer armado', f.describedBy === '2001 de 2000 (1 a mais)' && f.invalid === 'true' && (await armed()) === 0, JSON.stringify(f))
  check('2001: o estado diz que não será salva', f.status === 'Não será salva', f.status)
  await blur()
  await settle()
  check('2001: nada é enviado, nem ao sair do campo', since(patchLog, from).length === 0)
  await focusField()
  await type('y'.repeat(2000))
  await blur()
  await settle()
  check('2000 cabe e grava', since(patchLog, from).length === 1 && since(patchLog, from)[0].note.length === 2000)
  await focusField()
  await type('')
  await blur()
  await settle()

  // ---------- 7. Pausar com a nota ainda não salva: pausa primeiro, grava depois, na sessão fechada
  await closeOpen()
  r = await openRecord()
  await open()
  await fake(true)
  patchMode = 'slow'
  from = patchLog.length
  const putFrom = putLog.length
  await type('antes de pausar')
  const t0 = Date.now()
  await click('Pausar')
  await waitText('Retomar')
  await pause(3800)
  const stop = putLog[putFrom]
  const rows1 = await sessionsOf(r.id)
  check('Pausar: o fim da sessão é a hora do clique, mesmo com o PATCH da nota lento (3 s)', !!stop && Math.abs(new Date(stop.endedAt).getTime() - t0) < 1500, `${stop?.endedAt} x ${new Date(t0).toISOString()}`)
  check('Pausar: o PATCH saiu DEPOIS do PUT, para a mesma sessão, com o texto', since(patchLog, from).length === 1 && since(patchLog, from)[0].note === 'antes de pausar' && since(patchLog, from)[0].id === rows1[0].id && since(patchLog, from)[0].at >= stop.at, JSON.stringify(since(patchLog, from)))
  check('Pausar: sessão fechada e a nota gravada nela', rows1[0].ended_at !== null && rows1[0].note === 'antes de pausar')
  patchMode = 'pass'
  f = await field()
  check('Pausado: o campo continua, da sessão 1, com o texto e "Salva hh:mm"', f.name === 'Nota da sessão 1' && f.value === 'antes de pausar' && /^Salva \d\d:\d\d$/.test(f.status ?? '') && f.pill === 'Pausado', JSON.stringify(f))

  // ---------- 8. Retomar: sessão nova, campo vazio; a anterior mantém a dela
  await pause(1700)
  await click('Retomar')
  await page.waitForFunction(() => [...document.querySelectorAll('main button')].some((b) => b.textContent.trim() === 'Pausar'))
  await pause(300)
  f = await field()
  const rows2 = await sessionsOf(r.id)
  check('Retomar: "Nota da sessão 2", vazia, e a linha "Sessão 1 tem texto"', f.name === 'Nota da sessão 2' && f.value === '' && f.others === 'Sessão 1 tem texto' && rows2.length === 2, JSON.stringify(f))
  check('Retomar: a sessão 1 mantém a nota e a nova começa sem', rows2[0].note === 'antes de pausar' && rows2[1].note === null)
  from = patchLog.length
  await fake(false)
  await focusField()
  await type(F1)
  await blur()
  await settle()
  const rows3 = await sessionsOf(r.id)
  check('a nota da sessão 2 vai para a sessão 2, sem tocar a 1', since(patchLog, from).length === 1 && since(patchLog, from)[0].id === rows3[1].id && rows3[1].note === F1 && rows3[0].note === 'antes de pausar', JSON.stringify(since(patchLog, from)))

  // ---------- 9. Finalizar: fecha primeiro com a hora do clique, grava depois (PATCH lento)
  await fake(true)
  patchMode = 'slow'
  from = patchLog.length
  await type('antes de finalizar')
  const t1 = Date.now()
  await click('Finalizar')
  await page.waitForFunction(() => document.body.innerText.includes('Finalizado.'))
  await pause(3800)
  const rows4 = await sessionsOf(r.id)
  check('Finalizar: o fim da sessão é a hora do clique, mesmo com o PATCH da nota lento (3 s)', rows4[1].ended_at !== null && Math.abs(new Date(rows4[1].ended_at).getTime() - t1) < 1500, `${rows4[1].ended_at} x ${new Date(t1).toISOString()}`)
  check('Finalizar: a nota foi gravada depois, na sessão que fechou', since(patchLog, from).length === 1 && since(patchLog, from)[0].note === 'antes de finalizar' && rows4[1].note === 'antes de finalizar')
  patchMode = 'pass'
  // O Histórico, sem recarregar, já mostra "Sessões 1 e 2 têm texto"
  await page.evaluate(() => [...document.querySelectorAll('nav a')].find((a) => a.textContent.trim() === 'Histórico').click())
  await page.waitForFunction((d) => document.body.innerText.includes(d), {}, r.description)
  const hist = await page.evaluate((d) => {
    const art = [...document.querySelectorAll('main article')].find((a) => a.textContent.includes(d))
    return art?.textContent ?? ''
  }, r.description)
  check('Histórico, sem recarregar: a frase "Sessões 1 e 2 têm texto"', hist.includes('Sessões 1 e 2 têm texto'), hist.slice(0, 200))

  // ---------- 10. Desfazer devolve o painel com a nota da sessão
  await closeOpen()
  r = await openRecord()
  await open()
  await focusField()
  await type(F2)
  await blur()
  await settle()
  await click('Finalizar')
  await page.waitForFunction(() => document.body.innerText.includes('Finalizado.'))
  await click('Desfazer')
  await page.waitForSelector('[data-session-note] textarea')
  await pause(300)
  f = await field()
  check('Desfazer: o painel volta rodando, com a nota da sessão no campo', f.pill === 'Rodando' && f.value === F2 && f.name === 'Nota da sessão 1', JSON.stringify(f))

  // ---------- 11. a resposta atrasada do PATCH não desfaz o Pausar
  await closeOpen()
  r = await openRecord()
  await open()
  patchMode = 'stale'
  await focusField()
  await type('texto longo atrasado')
  await blur()
  await pause(500)
  await click('Pausar')
  await waitText('Retomar')
  release()
  await pause(700)
  patchMode = 'pass'
  f = await field()
  check('PATCH com resposta atrasada (sessão ainda "rodando") chega depois do Pausar: a tela continua pausada', f.pill === 'Pausado' && (await sessionsOf(r.id))[0].ended_at !== null, JSON.stringify(f))
  check('e a nota continua gravada', (await sessionsOf(r.id))[0].note === 'texto longo atrasado')

  // ---------- 12. falha: o texto fica, nada trava
  await closeOpen()
  r = await openRecord()
  await open()
  patchMode = 'fail'
  await focusField()
  await type('texto que falha')
  await blur()
  await settle()
  f = await field()
  check('PATCH com 500: o texto fica no campo, aparece o aviso com "Tentar de novo" de pelo menos 44 px', f.value === 'texto que falha' && f.alert === 'Não foi possível salvar a nota. Ela some se você sair desta tela.' && f.retry >= 44, JSON.stringify(f))
  check('o aviso não cita o texto da nota', !ALL.some((t) => (f.alert ?? '').includes(t)))
  await click('Pausar')
  await waitText('Retomar')
  await settle()
  f = await field()
  check('falha não bloqueia o Pausar: pausou, e o texto continua no campo, com o aviso', f.pill === 'Pausado' && f.value === 'texto que falha' && f.alert !== null && (await sessionsOf(r.id))[0].ended_at !== null, JSON.stringify(f))
  patchMode = 'pass'
  await page.evaluate(() => [...document.querySelectorAll('[data-session-note] button')].find((b) => b.textContent.trim() === 'Tentar de novo').click())
  await settle()
  f = await field()
  check('"Tentar de novo": grava, o aviso some e o foco volta ao campo', f.alert === null && /^Salva \d\d:\d\d$/.test(f.status ?? '') && f.focused && (await sessionsOf(r.id))[0].note === 'texto que falha', JSON.stringify(f))
  // Retomar com uma nota que não gravou: a linha de aviso da sessão anterior
  await closeOpen()
  r = await openRecord()
  await open()
  patchMode = 'fail'
  await focusField()
  await type('texto que falha')
  await blur()
  await settle()
  await click('Pausar')
  await waitText('Retomar')
  await settle()
  await pause(1700)
  await click('Retomar')
  await page.waitForFunction(() => [...document.querySelectorAll('main button')].some((b) => b.textContent.trim() === 'Pausar'))
  await pause(300)
  const unsavedLine = await page.evaluate(() => document.querySelector('[data-unsaved-notes]')?.textContent.trim() ?? null)
  check('Retomar com a nota da sessão 1 sem gravar: o campo da 2 é novo e a linha avisa da 1', (await field()).name === 'Nota da sessão 2' && unsavedLine?.startsWith('A nota da sessão 1 não foi salva. Ela some se você sair desta tela.'), unsavedLine)
  // A pessoa já escreveu na sessão 2 quando toca em "Tentar de novo" da sessão 1: cada nota vai para a sua sessão
  await type(F3)
  patchMode = 'pass'
  await page.evaluate(() => [...document.querySelectorAll('[data-unsaved-notes] button')].find((b) => b.textContent.trim() === 'Tentar de novo').click())
  await settle()
  const rowsRetry = await sessionsOf(r.id)
  check('"Tentar de novo" da linha: grava na sessão 1 (não na 2, onde já se escrevia) e a linha some', rowsRetry[0].note === 'texto que falha' && rowsRetry[1].note !== 'texto que falha' && (await page.evaluate(() => document.querySelector('[data-unsaved-notes]'))) === null, JSON.stringify(rowsRetry.map((x) => x.note)))
  // Finalizar com a nota que não gravou
  await closeOpen()
  r = await openRecord()
  await open()
  patchMode = 'fail'
  await focusField()
  await type('texto que falha')
  await blur()
  await settle()
  await click('Finalizar')
  await page.waitForFunction(() => document.body.innerText.includes('Finalizado.'))
  await settle()
  const afterFinish = await page.evaluate(() => document.querySelector('[data-unsaved-notes]')?.textContent.trim() ?? null)
  check('Finalizar com a nota sem gravar: finaliza, e o aviso de "Finalizado." traz a linha da nota', (await sessionsOf(r.id))[0].ended_at !== null && afterFinish?.startsWith('A nota da sessão 1 não foi salva. Ela some se você sair desta tela.'), afterFinish)
  patchMode = 'pass'
  await page.evaluate(() => [...document.querySelectorAll('[data-unsaved-notes] button')].find((b) => b.textContent.trim() === 'Tentar de novo').click())
  await settle()
  check('"Tentar de novo" depois do Finalizar: grava na sessão já fechada', (await sessionsOf(r.id))[0].note === 'texto que falha')
  // Finalizar e Desfazer com a nota sem gravar: o aviso do Finalizar traz a frase inteira, e o Desfazer devolve o painel com o texto e a falha
  await closeOpen()
  r = await openRecord()
  await open()
  patchMode = 'fail'
  await focusField()
  await type('texto que falha')
  await blur()
  await settle()
  await click('Finalizar')
  await page.waitForFunction(() => document.body.innerText.includes('Finalizado.'))
  await settle()
  const finishLine = await page.evaluate(() => document.querySelector('[data-unsaved-notes] [role="alert"]')?.textContent.trim() ?? null)
  check('aviso do Finalizar, frase inteira: "A nota da sessão 1 não foi salva. Ela some se você sair desta tela."', finishLine === 'A nota da sessão 1 não foi salva. Ela some se você sair desta tela.', finishLine)
  await click('Desfazer')
  await page.waitForSelector('[data-session-note] textarea')
  await settle()
  f = await field()
  check('Desfazer com a nota sem gravar: o texto segue no campo e o aviso diz, por inteiro, que a nota não foi salva', f.value === 'texto que falha' && f.alert === 'Não foi possível salvar a nota. Ela some se você sair desta tela.' && f.retry >= 44, JSON.stringify(f))
  patchMode = 'pass'

  // ---------- 13. outros erros: 400 com o motivo, 404, 401
  for (const [status, error, want] of [
    [400, 'note pode ter no máximo 2000 caracteres', 'note pode ter no máximo 2000 caracteres Ela some se você sair desta tela.'],
    [404, 'Sessão não encontrada', 'Esta sessão não existe mais. Ela some se você sair desta tela.'],
    [401, 'não autorizado', 'Sua sessão terminou. Entre e toque de novo. Ela some se você sair desta tela.'],
  ]) {
    await closeOpen()
    r = await openRecord()
    await open()
    patchMode = 'fail'
    patchFail = { status, error }
    await focusField()
    await type('texto que falha')
    await blur()
    await settle()
    f = await field()
    check(`PATCH com ${status}: ${status === 400 ? 'o motivo do servidor' : status === 404 ? 'a frase fixa da sessão que não existe' : 'a frase da sessão que terminou'}, sem citar a nota`, f.alert === want && f.value === 'texto que falha', f.alert)
    patchMode = 'pass'
  }
  patchFail = { status: 500, error: 'erro interno' }

  // ---------- 14. recarregar no meio: a nota gravada volta; o texto sem gravar não
  await closeOpen()
  r = await openRecord()
  await open()
  await focusField()
  await type(F1)
  await blur()
  await settle()
  await focusField()
  await type(`${F1} e mais`)
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('[data-session-note] textarea')
  f = await field()
  check('recarregar: volta a nota que estava gravada; o que não foi gravado se perde', f.value === F1, f.value)

  // ---------- 15. estimada nunca tem campo; fechada real é a sessão da nota
  await closeOpen()
  r = await openRecord(ago(30))
  await pool.query('UPDATE time_entries SET ended_at = started_at + interval \'5 minutes\' WHERE id = $1', [r.entry.id])
  await pool.query(`INSERT INTO time_entries (task_execution_id, started_at, ended_at, estimated) VALUES ($1, now() - interval '20 minutes', now() - interval '15 minutes', true)`, [r.id])
  await open()
  f = await field()
  check('registro pausado com uma sessão estimada depois da real: o campo é da sessão real (1), nunca da estimada', f.name === 'Nota da sessão 1', JSON.stringify(f))

  // ---------- 16. nada do texto em storage, console, erro ou URL
  const stores = storageSeen + (await page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }])))
  check('nenhuma frase de nota em sessionStorage nem localStorage, em nenhum momento', !ALL.some((t) => stores.includes(t)), stores.slice(0, 200))
  check('nenhuma frase de nota no console nem em erro de página', !ALL.some((t) => consoleLines.concat(pageErrors).join('\n').includes(t)), consoleLines.concat(pageErrors).join(' | ').slice(0, 300))
  check('sem erro de página durante toda a bateria', pageErrors.length === 0, pageErrors.join(' | '))
} catch (error) {
  // Uma espera que estoura (ex.: o Pausar travado) é falha com motivo, não um "N de N" que parece verde
  check(`bateria terminou sem erro inesperado: ${String(error?.message ?? error).split('\n')[0].slice(0, 150)}`, false)
} finally {
  await browser?.close().catch(() => {})
  if (taskId) {
    await pool.query('UPDATE time_entries SET ended_at = now() WHERE ended_at IS NULL AND task_execution_id IN (SELECT id FROM task_executions WHERE task_id = $1)', [taskId])
    await deleteExecutions(pool, (await pool.query('SELECT id FROM task_executions WHERE task_id = $1', [taskId])).rows.map((r) => r.id))
    await pool.query('DELETE FROM tasks WHERE id = $1', [taskId])
  }
  await resumeRunning(pool, seedSession)
  const left = await pool.query(`SELECT count(*)::int AS n FROM tasks WHERE title LIKE '${P}%'`)
  const running = await pool.query('SELECT count(*)::int AS n FROM time_entries WHERE ended_at IS NULL')
  check('dados de teste apagados', left.rows[0].n === 0, `${left.rows[0].n} sobrando`)
  check('sessão do seed devolvida', running.rows[0].n === seedSession.length, `${running.rows[0].n} x ${seedSession.length}`)
  await pool.end()
  const ok = results.filter(Boolean).length
  console.log(`\n${ok} de ${results.length}`)
  process.exitCode = ok === results.length ? 0 : 1
}
