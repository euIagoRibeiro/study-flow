// Escrever e editar a nota de uma sessão (NB3), pelo formulário do lápis da sessão, no Histórico e no cartão da Lista.
// O Salvar faz até dois pedidos, cada um SÓ se o seu pedaço mudou: o PUT dos horários (corpo só com início e fim) e,
// depois dele, o PATCH da nota ({ note }, null apaga). Nada mudou = nenhum pedido; só espaços = nenhuma nota. O contador
// conta o texto sem os espaços das pontas, em UTF-16 (como o servidor), e passar de 2000 não corta nada: bloqueia o
// Salvar. Falha: o texto fica no campo, a mensagem não cita a nota, o foco fica no Salvar; PUT ok e PATCH recusado
// diz que o horário foi salvo e a nova tentativa manda só o PATCH. A frase e o texto do NB2 atualizam sem recarregar.
//
// Dados próprios (prefixo teste-notas-e), uma tarefa por cenário, notas inventadas, tudo apagado no fim; o seed não
// é tocado. Uso (raiz): node --env-file=backend/.env tests/telas/notas-editar.mjs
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
const P = 'teste-notas-e'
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
const localInput = (iso) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
}

const NOTE_A = 'Frase inventada da primeira sessão.'
const NOTE_B = 'Segunda frase inventada, de outra sessão.'
const NOTE_NEW = 'Anotação inventada nova,\ncom duas linhas e acentuação: ação.'
const NOTE_HTML = 'Linha inventada <img src=x onerror="window.__nota=1"> e <b>negrito</b> &amp; fim\nsegunda linha'
const LEAK_WORDS = ['inventada', 'Anotação', 'acentuação', 'negrito']
const COUNTER_OVER = (n) => `${n} de 2000 (${n - 2000} a mais)`
const MSG_NOTE_FAILED = 'Não foi possível salvar a nota. Tente de novo.'
const MSG_PARTIAL = 'O horário foi salvo, mas a nota não. Tente de novo.'
const MSG_GONE = 'Esta sessão não existe mais.'
const MSG_LIMIT = 'A nota pode ter no máximo 2000 caracteres.'
const MSG_CLEARING = 'A nota será apagada ao salvar.'

const executions = []
const taskIds = []
let browser
try {
  // Um registro por cenário; o título identifica o cartão
  const scenario = async (key, sessions, { estimatedSeconds } = {}) => {
    const title = `${P} ${key}`
    const task = (await api('POST', '/tasks', { title })).body
    taskIds.push(task.id)
    const r = await api('POST', '/executions', { taskId: task.id, description: `${P} descrição ${key}`, completedAt: min(-5), ...(estimatedSeconds ? { estimatedSeconds } : {}) })
    if (r.status !== 201) throw new Error(`registro ${key} não criado: ${r.status} ${JSON.stringify(r.body)}`)
    executions.push(r.body.id)
    const entries = []
    for (const { from, to, note } of sessions) {
      const id = randomUUID()
      await pool.query('INSERT INTO time_entries (id, task_execution_id, started_at, ended_at) VALUES ($1, $2, $3, $4)', [id, r.body.id, min(from), min(to)])
      if (note) {
        const p = await api('PATCH', `/time-entries/${id}`, { note })
        if (p.status !== 200) throw new Error(`PATCH da nota falhou: ${p.status}`)
      }
      entries.push({ id, from, to, startedAt: min(from), endedAt: min(to) })
    }
    return { title, id: r.body.id, entries }
  }
  const db = async (entry) => {
    const row = (await pool.query('SELECT started_at, ended_at, note FROM time_entries WHERE id = $1', [entry.id])).rows[0]
    return { startedAt: row.started_at.toISOString(), endedAt: row.ended_at.toISOString(), note: row.note }
  }

  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.emulateTimezone(ZONE)
  await page.setViewport({ width: 390, height: 1100 })
  // Funções de página (sem texto avaliado: nada de barra dobrada)
  await page.evaluateOnNewDocument(() => {
    const t = {
      card: (title) => [...document.querySelectorAll('article')].find((a) => a.querySelector(':scope > div > h4')?.textContent.trim() === title),
      rows: (title) => [...t.card(title).querySelectorAll('li')].filter((li) => /\d{2}:\d{2}–\d{2}:\d{2}/.test(li.textContent)),
      form: (title, index) => t.rows(title)[index]?.querySelector('form') ?? null,
      field: (title, index, which) => {
        const form = t.form(title, index)
        if (which === 'note') return form.querySelector('textarea')
        return form.querySelectorAll('input[type="datetime-local"]')[which === 'start' ? 0 : 1]
      },
      button: (title, index, text) => [...t.form(title, index).querySelectorAll('button')].find((b) => b.textContent.trim() === text),
      describe: (el) => (el ? { tag: el.tagName, label: el.getAttribute('aria-label'), text: el.textContent.trim().slice(0, 20) } : null),
    }
    window.__t = t
  })
  const dialogs = []
  page.on('dialog', async (d) => { dialogs.push(d.message()); await d.accept() })
  const consoleTexts = []
  page.on('console', (m) => consoleTexts.push(m.text()))
  page.on('pageerror', (e) => consoleTexts.push(String(e.message)))
  const requests = []
  const rules = [] // { method, once, action: 'respond' | 'abort' | 'delay', status, body, ms }
  await page.setRequestInterception(true)
  page.on('request', async (req) => {
    const url = new URL(req.url())
    if (url.pathname.startsWith('/api/')) requests.push({ method: req.method(), path: url.pathname, body: req.postData() ?? null })
    const rule = url.pathname.startsWith('/api/time-entries/') ? rules.find((x) => x.method === req.method()) : undefined
    if (rule) {
      if (rule.once) rules.splice(rules.indexOf(rule), 1)
      if (rule.action === 'abort') return req.abort('failed')
      if (rule.action === 'respond') return req.respond({ status: rule.status, contentType: 'application/json', body: JSON.stringify(rule.body) })
      if (rule.action === 'delay') await pause(rule.ms)
    }
    return req.continue()
  })
  const writes = (since = 0) => requests.slice(since).filter((q) => q.method !== 'GET' && q.path.startsWith('/api/time-entries/'))
  const open = async (path) => {
    await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
    await page.evaluate(() => sessionStorage.clear())
    await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
  }
  const history = async (s) => {
    await open('/historico')
    await page.waitForFunction((t) => Boolean(window.__t.card(t)), {}, s.title)
    await openSessions(s)
  }
  const listCard = async (s) => {
    await open('/')
    await page.evaluate((t) => document.querySelector(`button[aria-label="Mais ações de ${t}"]`).click(), s.title)
    await page.waitForFunction(() => [...document.querySelectorAll('[role="menuitem"]')].some((x) => x.textContent.trim() === 'Ver histórico'))
    await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].find((x) => x.textContent.trim() === 'Ver histórico').click())
    await page.waitForFunction((t) => Boolean(window.__t.card(t)), {}, s.title)
    await openSessions(s)
  }
  async function openSessions(s) {
    await page.evaluate((title) => {
      const toggle = [...window.__t.card(title).querySelectorAll('button[aria-expanded]')].find((b) => /\d+ sess(ão|ões)/.test(b.textContent))
      if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click()
    }, s.title)
    await page.waitForFunction((t) => window.__t.rows(t).length > 0, {}, s.title)
  }
  const pencil = async (s, index) => {
    await page.evaluate((t, i) => window.__t.rows(t)[i].querySelector('button[aria-label^="Editar sessão"], button[aria-label^="Cancelar edição da"]').click(), s.title, index)
    await pause(120)
  }
  const openForm = async (s, index) => {
    await pencil(s, index)
    await page.waitForFunction((t, i) => Boolean(window.__t.form(t, i)), {}, s.title, index)
  }
  const setValue = (s, index, which, value) => page.evaluate((t, i, w, v) => {
    const el = window.__t.field(t, i, w)
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, s.title, index, which, value)
  // Colagem de verdade (substitui tudo): respeita um maxLength do campo, o que o valor posto pelo código não faz
  const paste = async (s, index, text) => {
    await page.evaluate((t, i) => { const el = window.__t.field(t, i, 'note'); el.focus(); el.select() }, s.title, index)
    await page.keyboard.sendCharacter(text)
  }
  // Foca e clica, como o toque de verdade (o click() sozinho não move o foco)
  const save = (s, index) => page.evaluate((t, i) => { const b = window.__t.button(t, i, 'Salvar'); b.focus(); b.click() }, s.title, index)
  const formState = (s, index) => page.evaluate((t, i) => {
    const form = window.__t.form(t, i)
    if (!form) return null
    const area = form.querySelector('textarea')
    const counter = area ? document.getElementById(area.getAttribute('aria-describedby') ?? '') : null
    const saveButton = [...form.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Salvar')
    return {
      label: area?.labels?.[0]?.querySelector('span')?.textContent.trim() ?? null,
      value: area?.value ?? null,
      counter: counter?.textContent ?? null,
      counterColor: counter ? getComputedStyle(counter).color : null,
      invalid: area?.getAttribute('aria-invalid') ?? null,
      error: form.querySelector('[role="alert"]')?.textContent ?? null,
      errorColor: form.querySelector('[role="alert"]') ? getComputedStyle(form.querySelector('[role="alert"]')).color : null,
      saveAriaDisabled: saveButton?.getAttribute('aria-disabled') ?? null,
      saveDisabled: saveButton?.disabled ?? null,
      focus: window.__t.describe(document.activeElement),
      saveFocused: document.activeElement === saveButton,
      order: [...form.querySelectorAll('input, textarea, button')].map((x) => x.tagName === 'BUTTON' ? x.textContent.trim() : x.tagName === 'TEXTAREA' ? 'textarea' : x.type),
    }
  }, s.title, index)
  const view = (s) => page.evaluate((t) => {
    const card = window.__t.card(t)
    return {
      summary: card.querySelector('[data-note-summary]')?.textContent ?? null,
      forms: card.querySelectorAll('li form').length,
      rows: window.__t.rows(t).map((li) => ({
        head: li.querySelector('span').textContent.replace(/\s+/g, ' ').trim(),
        note: li.querySelector('[data-session-note]')?.textContent ?? null,
        children: li.querySelector('[data-session-note]')?.children.length ?? 0,
        pencils: li.querySelectorAll('button[aria-label^="Editar sessão"], button[aria-label^="Cancelar edição da"]').length,
      })),
    }
  }, s.title)
  const closed = (s, index) => page.waitForFunction((t, i) => !window.__t.form(t, i), { timeout: 5000 }, s.title, index).then(() => true, () => false)
  const focusAfterClose = () => page.evaluate(() => window.__t.describe(document.activeElement))
  const bodies = (list) => list.map((q) => [q.method, JSON.parse(q.body)])

  // ---------- 1. o campo no formulário (duas sessões com nota + uma estimada)
  const S1 = await scenario('estrutura', [{ from: -200, to: -190, note: NOTE_A }, { from: -100, to: -90, note: NOTE_B }], { estimatedSeconds: 600 })
  await history(S1)
  let v = await view(S1)
  eq('S1: frase e as duas notas à vista, com o formulário fechado', [v.summary, v.rows.filter((x) => x.note).length], ['Sessões 1 e 2 têm texto', 2])
  check('S1: a estimada não tem lápis (nem, portanto, campo de nota)', v.rows.filter((x) => x.head.startsWith('Estimada')).every((x) => x.pencils === 0) && v.rows.filter((x) => !x.head.startsWith('Estimada')).every((x) => x.pencils === 1), JSON.stringify(v.rows.map((x) => [x.head.slice(0, 10), x.pencils])))
  await openForm(S1, 0)
  let f = await formState(S1, 0)
  eq('S1: ordem dos campos no formulário (Tab): início, fim, nota, Cancelar, Salvar', f.order, ['datetime-local', 'datetime-local', 'textarea', 'Cancelar', 'Salvar'])
  eq('S1: o rótulo é "Nota" e o campo abre com a nota gravada', [f.label, f.value], ['Nota', NOTE_A])
  eq('S1: o contador, ligado ao campo por aria-describedby, diz quantos de 2000', f.counter, `${NOTE_A.length} de 2000`)
  eq('S1: sem aviso de excesso e sem erro ao abrir', [f.invalid, f.error], [null, null])
  v = await view(S1)
  eq('S1: com o formulário aberto o texto salvo daquela sessão some (o campo já o mostra) e o da outra continua', v.rows.map((x) => x.note), [null, NOTE_B, null])
  eq('S1: um formulário só', v.forms, 1)

  // ---------- 2. só a nota: um PATCH, nenhum PUT, horários intactos no banco, tela atualizada sem recarregar
  const S2 = await scenario('so-nota', [{ from: -100, to: -90 }])
  await history(S2)
  const before2 = await db(S2.entries[0])
  await openForm(S2, 0)
  f = await formState(S2, 0)
  eq('S2: sessão sem nota abre com o campo vazio e "0 de 2000"', [f.value, f.counter], ['', '0 de 2000'])
  await setValue(S2, 0, 'note', NOTE_NEW)
  f = await formState(S2, 0)
  eq('S2: o contador acompanha o texto', f.counter, `${NOTE_NEW.length} de 2000`)
  let mark = requests.length
  dialogs.length = 0
  await save(S2, 0)
  check('S2: o formulário fecha', await closed(S2, 0))
  await pause(200)
  eq('S2: um PATCH só, com { note } e nada mais, e nenhum PUT', bodies(writes(mark)), [['PATCH', { note: NOTE_NEW }]])
  eq('S2: nenhum pedido de leitura depois do Salvar (a tela atualiza sozinha)', requests.slice(mark).filter((q) => q.method === 'GET').length, 0)
  eq('S2: no banco só a nota mudou (horários idênticos, com os segundos)', [await db(S2.entries[0])], [{ ...before2, note: NOTE_NEW }])
  v = await view(S2)
  eq('S2: a frase aparece e o texto aparece sob a sessão, sem recarregar', [v.summary, v.rows.map((x) => x.note)], ['Sessão 1 tem texto', [NOTE_NEW]])
  eq('S2: o foco volta ao lápis da sessão', (await focusAfterClose()).label?.startsWith('Editar sessão das '), true)
  eq('S2: nenhuma janela de confirmação', dialogs, [])

  // reabrir mostra o que foi gravado, com as quebras de linha
  await openForm(S2, 0)
  f = await formState(S2, 0)
  eq('S2: reabrir traz a nota gravada, igual', f.value, NOTE_NEW)
  await pencil(S2, 0) // "Cancelar edição da sessão"
  await pause(150)

  // ---------- 3. só o horário: um PUT sem nota, nenhum PATCH, a nota que já existia continua
  const S3 = await scenario('so-horario', [{ from: -100, to: -90, note: NOTE_A }])
  await history(S3)
  const before3 = await db(S3.entries[0])
  await openForm(S3, 0)
  await setValue(S3, 0, 'end', localInput(min(-87)))
  mark = requests.length
  await save(S3, 0)
  check('S3: o formulário fecha', await closed(S3, 0))
  await pause(200)
  const w3 = writes(mark)
  eq('S3: um PUT só, e o corpo é só { startedAt, endedAt } (o início exato, com os segundos)', [w3.map((q) => q.method), Object.keys(JSON.parse(w3[0]?.body ?? '{}')).sort(), JSON.parse(w3[0]?.body ?? '{}').startedAt], [['PUT'], ['endedAt', 'startedAt'], S3.entries[0].startedAt])
  const after3 = await db(S3.entries[0])
  eq('S3: a nota continua e só o fim mudou', [after3.note, after3.startedAt, after3.endedAt === before3.endedAt], [NOTE_A, before3.startedAt, false])
  v = await view(S3)
  eq('S3: a nota continua na tela', v.rows.map((x) => x.note), [NOTE_A])

  // ---------- 4. os dois: PUT e depois PATCH
  const S4 = await scenario('os-dois', [{ from: -100, to: -90 }])
  await history(S4)
  await openForm(S4, 0)
  await setValue(S4, 0, 'end', localInput(min(-87)))
  await setValue(S4, 0, 'note', NOTE_A)
  mark = requests.length
  await save(S4, 0)
  check('S4: o formulário fecha', await closed(S4, 0))
  await pause(200)
  eq('S4: primeiro o PUT, depois o PATCH', writes(mark).map((q) => q.method), ['PUT', 'PATCH'])
  const w4 = writes(mark)
  eq('S4: o PUT sem a nota e o PATCH só com a nota', [Object.keys(JSON.parse(w4[0].body)).sort(), JSON.parse(w4[1].body)], [['endedAt', 'startedAt'], { note: NOTE_A }])
  const d4 = await db(S4.entries[0])
  eq('S4: no banco, o novo fim e a nota', [d4.note, d4.endedAt !== S4.entries[0].endedAt], [NOTE_A, true])

  // ---------- 5. nada mudou: nenhum pedido
  const S5 = await scenario('nada', [{ from: -100, to: -90, note: NOTE_A }])
  await history(S5)
  const before5 = await db(S5.entries[0])
  await openForm(S5, 0)
  mark = requests.length
  await save(S5, 0)
  check('S5: o formulário fecha', await closed(S5, 0))
  await pause(250)
  eq('S5: nenhum PUT nem PATCH', writes(mark), [])
  eq('S5: o banco não mudou, o foco volta ao lápis', [await db(S5.entries[0]), (await focusAfterClose()).label?.startsWith('Editar sessão das ')], [before5, true])

  // ---------- 6. só espaços, vazio e espaços nas pontas
  const S6a = await scenario('espacos-sem-nota', [{ from: -100, to: -90 }])
  await history(S6a)
  await openForm(S6a, 0)
  await setValue(S6a, 0, 'note', '  \n \t  ')
  f = await formState(S6a, 0)
  eq('S6a: só espaços conta 0', f.counter, '0 de 2000')
  mark = requests.length
  await save(S6a, 0)
  check('S6a: fecha', await closed(S6a, 0))
  await pause(200)
  eq('S6a: sem nota antes e só espaços agora: nenhum pedido, nota continua nula', [writes(mark), (await db(S6a.entries[0])).note], [[], null])

  const S6b = await scenario('apagar-vazio', [{ from: -100, to: -90, note: NOTE_A }, { from: -50, to: -40, note: NOTE_B }])
  await history(S6b)
  await openForm(S6b, 0)
  await setValue(S6b, 0, 'note', '')
  f = await formState(S6b, 0)
  eq('S6b: com nota gravada e campo vazio, o contador avisa que a nota será apagada', f.counter, MSG_CLEARING)
  mark = requests.length
  await save(S6b, 0)
  check('S6b: fecha', await closed(S6b, 0))
  await pause(200)
  eq('S6b: um PATCH com { note: null }, nenhum PUT', bodies(writes(mark)), [['PATCH', { note: null }]])
  v = await view(S6b)
  eq('S6b: banco nulo; a frase passa a "Sessão 2 tem texto" e só a outra nota fica na tela', [(await db(S6b.entries[0])).note, v.summary, v.rows.map((x) => x.note)], [null, 'Sessão 2 tem texto', [null, NOTE_B]])

  const S6c = await scenario('apagar-espacos', [{ from: -100, to: -90, note: NOTE_A }])
  await history(S6c)
  await openForm(S6c, 0)
  await setValue(S6c, 0, 'note', '   \n  ')
  mark = requests.length
  await save(S6c, 0)
  check('S6c: fecha', await closed(S6c, 0))
  await pause(200)
  v = await view(S6c)
  eq('S6c: só espaços sobre uma nota existente apaga: PATCH { note: null }, sem frase', [bodies(writes(mark)), (await db(S6c.entries[0])).note, v.summary], [[['PATCH', { note: null }]], null, null])

  const S6d = await scenario('espacos-nas-pontas', [{ from: -100, to: -90, note: NOTE_A }])
  await history(S6d)
  await openForm(S6d, 0)
  await setValue(S6d, 0, 'note', `  ${NOTE_A}  \n`)
  f = await formState(S6d, 0)
  eq('S6d: o contador não conta os espaços das pontas', f.counter, `${NOTE_A.length} de 2000`)
  mark = requests.length
  await save(S6d, 0)
  check('S6d: fecha', await closed(S6d, 0))
  await pause(200)
  eq('S6d: espaços nas pontas não são mudança: nenhum pedido', writes(mark), [])

  // ---------- 7. contador e limite de 2000
  const S7 = await scenario('limite', [{ from: -100, to: -90 }])
  await history(S7)
  await openForm(S7, 0)
  await setValue(S7, 0, 'note', '  abc  ')
  f = await formState(S7, 0)
  eq('S7: "  abc  " conta 3', f.counter, '3 de 2000')
  const calmColor = f.counterColor
  await setValue(S7, 0, 'note', 'x'.repeat(2000))
  f = await formState(S7, 0)
  eq('S7: 2000 caracteres: "2000 de 2000", sem aviso de excesso', [f.counter, f.invalid, f.counterColor === calmColor], ['2000 de 2000', null, true])
  mark = requests.length
  await save(S7, 0)
  check('S7: 2000 salva', await closed(S7, 0))
  await pause(200)
  eq('S7: um PATCH com os 2000, gravado inteiro', [writes(mark).length, (await db(S7.entries[0])).note?.length], [1, 2000])
  await openForm(S7, 0)
  await paste(S7, 0, 'y'.repeat(2001))
  f = await formState(S7, 0)
  eq('S7: 2001: o contador diz "(1 a mais)" e o campo fica marcado como inválido', [f.counter, f.invalid, f.value.length], [COUNTER_OVER(2001), 'true', 2001])
  check('S7: o contador de excesso muda de cor (a de erro)', f.counterColor !== calmColor, `${f.counterColor} contra ${calmColor}`)
  mark = requests.length
  await save(S7, 0)
  await pause(300)
  f = await formState(S7, 0)
  eq('S7: Salvar com 2001: nenhum pedido, a mensagem do limite, o texto intacto e o formulário aberto', [writes(mark), f.error, f.value.length], [[], MSG_LIMIT, 2001])
  check('S7: o contador de excesso e a mensagem têm a mesma cor (a de erro)', f.counterColor === f.errorColor, `${f.counterColor} contra ${f.errorColor}`)
  await paste(S7, 0, 'y'.repeat(5000))
  f = await formState(S7, 0)
  eq('S7: colar 5000 não corta nada', [f.counter, f.value.length], [COUNTER_OVER(5000), 5000])
  await setValue(S7, 0, 'note', 'x'.repeat(2000))
  f = await formState(S7, 0)
  eq('S7: voltar a 2000 tira o aviso e a mensagem de erro', [f.invalid, f.error, f.counter], [null, null, '2000 de 2000'])
  mark = requests.length
  await save(S7, 0)
  check('S7: 2000 iguais aos gravados: fecha', await closed(S7, 0))
  eq('S7: igual ao gravado: nenhum pedido', writes(mark), [])
  // emoji conta 2, como no servidor
  await openForm(S7, 0)
  await setValue(S7, 0, 'note', '😀'.repeat(1000))
  f = await formState(S7, 0)
  eq('S7: 1000 emojis = 2000 unidades: cabe', [f.counter, f.invalid], ['2000 de 2000', null])
  mark = requests.length
  await save(S7, 0)
  check('S7: 1000 emojis salvam (o servidor aceita)', await closed(S7, 0))
  await pause(200)
  eq('S7: gravados inteiros', [writes(mark).length, [...((await db(S7.entries[0])).note ?? '')].length], [1, 1000])
  await openForm(S7, 0)
  await setValue(S7, 0, 'note', '😀'.repeat(1001))
  f = await formState(S7, 0)
  eq('S7: 1001 emojis = 2002: passou', [f.counter, f.invalid], [COUNTER_OVER(2002), 'true'])
  await pencil(S7, 0)
  await pause(150)

  // ---------- 8. falhas
  // 8a. PATCH 500, só a nota
  const S8a = await scenario('patch-500', [{ from: -100, to: -90 }])
  await history(S8a)
  await openForm(S8a, 0)
  await setValue(S8a, 0, 'note', NOTE_NEW)
  rules.push({ method: 'PATCH', once: true, action: 'respond', status: 500, body: { error: 'Erro interno' } })
  mark = requests.length
  await save(S8a, 0)
  await page.waitForFunction((t) => Boolean(window.__t.form(t, 0)?.querySelector('[role="alert"]')), {}, S8a.title)
  f = await formState(S8a, 0)
  eq('S8a: PATCH 500: a mensagem fixa, o texto no campo, o formulário aberto', [f.error, f.value, writes(mark).length], [MSG_NOTE_FAILED, NOTE_NEW, 1])
  eq('S8a: o foco continua no Salvar e ele destrava (aria-disabled sai)', [f.saveFocused, f.saveAriaDisabled, f.saveDisabled], [true, null, false])
  v = await view(S8a)
  eq('S8a: nada mudou na tela nem no banco', [v.summary, (await db(S8a.entries[0])).note], [null, null])
  mark = requests.length
  await save(S8a, 0)
  check('S8a: tentar de novo funciona', await closed(S8a, 0))
  await pause(200)
  eq('S8a: a nova tentativa manda só o PATCH', bodies(writes(mark)), [['PATCH', { note: NOTE_NEW }]])
  eq('S8a: gravado', (await db(S8a.entries[0])).note, NOTE_NEW)

  // 8b. PUT recusado (fim no futuro, pelo servidor de verdade): o PATCH nem sai
  const S8b = await scenario('put-400', [{ from: -100, to: -90 }])
  await history(S8b)
  await openForm(S8b, 0)
  const before8b = await db(S8b.entries[0])
  await setValue(S8b, 0, 'end', localInput(min(60 * 24 * 3)))
  await setValue(S8b, 0, 'note', NOTE_NEW)
  mark = requests.length
  await save(S8b, 0)
  await page.waitForFunction((t) => Boolean(window.__t.form(t, 0)?.querySelector('[role="alert"]')), {}, S8b.title)
  f = await formState(S8b, 0)
  eq('S8b: PUT recusado: só o PUT saiu (nenhum PATCH)', writes(mark).map((q) => q.method), ['PUT'])
  eq('S8b: a mensagem do servidor, o texto da nota no campo, o formulário aberto', [f.error, f.value], ['A sessão não pode terminar no futuro.', NOTE_NEW])
  eq('S8b: nada foi gravado', await db(S8b.entries[0]), before8b)

  // 8c. PUT ok e PATCH recusado
  const S8c = await scenario('parcial', [{ from: -100, to: -90 }])
  await history(S8c)
  await openForm(S8c, 0)
  await setValue(S8c, 0, 'end', localInput(min(-87)))
  await setValue(S8c, 0, 'note', NOTE_NEW)
  rules.push({ method: 'PATCH', once: true, action: 'respond', status: 500, body: { error: 'Erro interno' } })
  mark = requests.length
  await save(S8c, 0)
  await page.waitForFunction((t) => Boolean(window.__t.form(t, 0)?.querySelector('[role="alert"]')), {}, S8c.title)
  f = await formState(S8c, 0)
  eq('S8c: PUT e PATCH saíram; a mensagem diz que o horário foi salvo e a nota não', [writes(mark).map((q) => q.method), f.error], [['PUT', 'PATCH'], MSG_PARTIAL])
  const d8c = await db(S8c.entries[0])
  eq('S8c: no banco o horário novo e nenhuma nota', [d8c.endedAt !== S8c.entries[0].endedAt, d8c.note], [true, null])
  v = await view(S8c)
  check('S8c: a linha já mostra o horário novo (a tela diz a verdade) e o texto digitado continua no campo', v.rows[0].head.includes(localInput(min(-87)).slice(11)) && f.value === NOTE_NEW, `${v.rows[0].head} | ${f.value.length}`)
  mark = requests.length
  await save(S8c, 0)
  check('S8c: a nova tentativa fecha o formulário', await closed(S8c, 0))
  await pause(200)
  eq('S8c: a nova tentativa manda SÓ o PATCH (o horário já estava salvo)', bodies(writes(mark)), [['PATCH', { note: NOTE_NEW }]])

  // 8d. 404, 8e. rede, 8f. 400 do servidor
  for (const [key, rule, want] of [
    ['patch-404', { method: 'PATCH', once: true, action: 'respond', status: 404, body: { error: 'Sessão não encontrada' } }, MSG_GONE],
    ['patch-rede', { method: 'PATCH', once: true, action: 'abort' }, MSG_NOTE_FAILED],
    ['patch-400', { method: 'PATCH', once: true, action: 'respond', status: 400, body: { error: 'Sessão estimada não tem nota: use a descrição do registro' } }, 'Sessão estimada não tem nota: use a descrição do registro'],
    ['patch-429', { method: 'PATCH', once: true, action: 'respond', status: 429, body: { error: 'Muitos pedidos' } }, MSG_NOTE_FAILED],
  ]) {
    const S = await scenario(key, [{ from: -100, to: -90 }])
    await history(S)
    await openForm(S, 0)
    await setValue(S, 0, 'note', NOTE_NEW)
    rules.push(rule)
    await save(S, 0)
    await page.waitForFunction((t) => Boolean(window.__t.form(t, 0)?.querySelector('[role="alert"]')), {}, S.title)
    f = await formState(S, 0)
    eq(`${key}: a mensagem, o texto no campo, o foco no Salvar`, [f.error, f.value, f.saveFocused], [want, NOTE_NEW, true])
  }

  // ---------- 9. duas vezes seguidas no Salvar: um pedido só; o botão fica aria-disabled e mantém o foco
  const S9 = await scenario('duplo', [{ from: -100, to: -90 }])
  await history(S9)
  await openForm(S9, 0)
  await setValue(S9, 0, 'note', NOTE_NEW)
  rules.push({ method: 'PATCH', once: true, action: 'delay', ms: 900 })
  mark = requests.length
  await page.evaluate((t) => { const b = window.__t.button(t, 0, 'Salvar'); b.focus(); b.click(); b.click() }, S9.title)
  await pause(300)
  f = await formState(S9, 0)
  eq('S9: durante o envio o formulário continua aberto e o Salvar fica aria-disabled (não disabled) e com o foco', f ? [f.saveAriaDisabled, f.saveDisabled, f.saveFocused] : 'formulário já fechado', ['true', false, true])
  // um terceiro clique, ainda durante o envio
  await page.evaluate((t) => { const form = window.__t.form(t, 0); [...(form?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Salvar')?.click() }, S9.title)
  check('S9: depois, o formulário fecha', await closed(S9, 0))
  await pause(200)
  eq('S9: três cliques, um PATCH só', writes(mark).map((q) => q.method), ['PATCH'])

  // ---------- 10. Enter no campo da nota quebra a linha e não envia
  const S10 = await scenario('enter', [{ from: -100, to: -90 }])
  await history(S10)
  await openForm(S10, 0)
  await page.evaluate((t) => window.__t.field(t, 0, 'note').focus(), S10.title)
  mark = requests.length
  await page.keyboard.type('a')
  await page.keyboard.press('Enter')
  await page.keyboard.type('b')
  await pause(200)
  f = await formState(S10, 0)
  eq('S10: Enter vira quebra de linha, não envia, o formulário continua aberto', [f.value, writes(mark), f.counter], ['a\nb', [], '3 de 2000'])

  // ---------- 11. HTML digitado fica texto e a nota volta igual ao reabrir
  const S11 = await scenario('html', [{ from: -100, to: -90 }])
  await history(S11)
  await openForm(S11, 0)
  await setValue(S11, 0, 'note', NOTE_HTML)
  await save(S11, 0)
  check('S11: fecha', await closed(S11, 0))
  await pause(200)
  v = await view(S11)
  eq('S11: o texto aparece escrito, sem elementos dentro', [v.rows[0].note, v.rows[0].children], [NOTE_HTML, 0])
  eq('S11: nada do HTML rodou', await page.evaluate(() => [window.__nota ?? null, document.querySelectorAll('[data-session-note] img, [data-session-note] b').length]), [null, 0])
  await openForm(S11, 0)
  f = await formState(S11, 0)
  eq('S11: reabrir devolve o mesmo texto, com a quebra de linha', f.value, NOTE_HTML)
  await pencil(S11, 0)
  await pause(150)

  // ---------- 12. cancelar, trocar de lápis, nada guardado no navegador
  const S12 = await scenario('cancelar', [{ from: -200, to: -190, note: NOTE_A }, { from: -100, to: -90, note: NOTE_B }])
  await history(S12)
  await openForm(S12, 0)
  await setValue(S12, 0, 'note', 'Texto digitado inventado que não deve ser guardado')
  mark = requests.length
  await page.evaluate((t) => window.__t.button(t, 0, 'Cancelar').click(), S12.title)
  await pause(200)
  eq('S12: Cancelar fecha sem pedido nenhum e devolve o foco ao lápis', [await closed(S12, 0), writes(mark), (await focusAfterClose()).label?.startsWith('Editar sessão das ')], [true, [], true])
  await openForm(S12, 0)
  f = await formState(S12, 0)
  eq('S12: reabrir mostra a nota gravada, não o texto descartado', f.value, NOTE_A)
  await setValue(S12, 0, 'note', 'Outro texto digitado inventado, que vai ser descartado')
  await openForm(S12, 1) // trocar de lápis
  await page.waitForFunction((t) => window.__t.card(t).querySelectorAll('li form').length === 1, {}, S12.title)
  v = await view(S12)
  f = await formState(S12, 1)
  eq('S12: trocar de lápis: um formulário só, o da outra sessão, com a nota dela; o texto descartado sumiu', [v.forms, f.value, await page.evaluate(() => document.body.innerHTML.includes('vai ser descartado'))], [1, NOTE_B, false])
  const stores = await page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]))
  check('S12: nenhum texto digitado nem nota em sessionStorage ou localStorage', !stores.includes('descartado') && !stores.includes('não deve ser guardado') && !stores.includes('inventada'), stores.slice(0, 120))

  // ---------- 13. cartão da Lista
  const S13 = await scenario('lista', [{ from: -100, to: -90 }])
  await listCard(S13)
  await openForm(S13, 0)
  await setValue(S13, 0, 'note', NOTE_NEW)
  mark = requests.length
  await save(S13, 0)
  check('S13: Lista: fecha', await closed(S13, 0))
  await pause(200)
  v = await view(S13)
  eq('S13: Lista: um PATCH, frase e texto na hora, sem leitura nova', [bodies(writes(mark)), v.summary, v.rows[0].note, requests.slice(mark).filter((q) => q.method === 'GET').length], [[['PATCH', { note: NOTE_NEW }]], 'Sessão 1 tem texto', NOTE_NEW, 0])
  await history(S13)
  v = await view(S13)
  eq('S13: no Histórico, depois de recarregar, a mesma nota', [v.summary, v.rows[0].note], ['Sessão 1 tem texto', NOTE_NEW])

  // ---------- 14. só estimada: nenhum campo
  const S14 = await scenario('so-estimada', [], { estimatedSeconds: 900 })
  await history(S14)
  v = await view(S14)
  eq('S14: a sessão estimada não tem lápis nem lixeira, e o cartão não tem campo de nota', [v.rows.map((x) => [x.head.startsWith('Estimada'), x.pencils]), await page.evaluate((t) => window.__t.card(t).querySelectorAll('textarea, button[aria-label*="sessão das"]').length, S14.title)], [[[true, 0]], 0])

  // ---------- 15. o texto da nota nunca vai para o console nem para mensagem de erro
  const leaked = consoleTexts.filter((text) => LEAK_WORDS.some((w) => text.includes(w)))
  eq('o console da página nunca recebeu texto de nota', leaked, [])
  eq('nenhuma janela de confirmação em todos os cenários de salvar', dialogs, [])

  check(`checagens feitas: ${results.length}, esperado 93`, results.length === 93, String(results.length))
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
