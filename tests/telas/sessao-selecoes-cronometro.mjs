// Escolhas da sessão no cronômetro (seleções por sessão, passo 5): o bloco "Esta sessão", recolhido abaixo da nota,
// com as escolhas próprias da sessão em curso. Grava sozinho 2 s depois da última mudança e na hora ao recolher; Pausar
// e Finalizar fecham a sessão PRIMEIRO e gravam depois; Retomar começa seguindo o registro; a falha diz que as escolhas
// somem ao sair da tela, com "Tentar de novo"; as não salvas de sessões anteriores aparecem com a frase da nota.
// Corridas do R21: a resposta do Pausar (nota) e a do Finalizar (nota e escolhas) chegam DEPOIS da gravação trazendo o
// valor de antes, e a tela tem que reafirmar o que gravou (o `keep` do fim da gravação). "Como no registro" é o que os
// campos do registro mostram agora; com o caminho da tela diferente do gravado, o bloco avisa. Nada em storage.
//
// Dados próprios (prefixo teste-ssc): uma raiz com subtag, seleções declaradas nelas, um registro aberto por cenário;
// tudo apagado no fim; pausa a sessão rodando do seed e devolve a linha exata.
// Uso (raiz): node --env-file=backend/.env tests/telas/sessao-selecoes-cronometro.mjs
import pg from 'pg'
import { API, APP, CHROME } from '../config.mjs'
import { apiFetch, launch } from '../sessao.mjs'
import { deleteExecutions, pauseRunning, resumeRunning } from '../limpeza.mjs'

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL ausente: rode com --env-file=backend/.env (a limpeza usa o banco)')
  process.exit(2)
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const P = 'teste-ssc'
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
const must = async (...args) => {
  const r = await api(...args)
  if (r.status >= 300) throw new Error(`${args[0]} ${args[1]}: ${r.status} ${JSON.stringify(r.body)}`)
  return r.body
}
const sorted = (ids) => [...ids].sort()
const until = async (what, fn, ms = 8000) => {
  const end = Date.now() + ms
  while (Date.now() < end) { if (await fn()) return true; await pause(100) }
  throw new Error(`esperando: ${what}`)
}

const seedSession = await pauseRunning(pool)
const executions = []
const taskIds = []
const selectionIds = []
const tagIds = []
let browser
try {
  // ---------- catálogo: R › A; SU única, SM múltipla (2), SN única em R; SA em A
  const R = await must('POST', '/tags', { name: `${P} R` })
  tagIds.push(R.id)
  const A = await must('POST', '/tags', { name: `${P} A`, parentId: R.id })
  tagIds.push(A.id)
  const selection = async (key, tagId, multiple, options) => {
    const s = await must('POST', '/selections', { tagId, name: `${P} ${key}`, multiple, options })
    selectionIds.push(s.id)
    return { id: s.id, name: s.name, o: Object.fromEntries(s.options.map((o) => [o.name, o.id])) }
  }
  const SU = await selection('SU', R.id, false, ['u1', 'u2', 'u3'])
  const SM = await selection('SM', R.id, true, ['m1', 'm2'])
  const SN = await selection('SN', R.id, false, ['n1'])
  const SA = await selection('SA', A.id, false, ['a1'])

  // Um registro aberto por cenário, em R (sem subtag), com SU u1 no registro, e a sessão rodando dele
  const scenario = async (key, { tagIds: tags = [], record = [SU.o.u1] } = {}) => {
    const task = await must('POST', '/tasks', { title: `${P} ${key}` })
    taskIds.push(task.id)
    const exec = await must('POST', '/executions', { taskId: task.id, description: `${P} ${key}`, completedAt: null, rootTagId: R.id, tagIds: tags, selectionOptionIds: record })
    executions.push(exec.id)
    const entry = await must('POST', '/time-entries', { taskExecutionId: exec.id, startedAt: new Date(Date.now() - 10 * 60_000).toISOString() })
    return { taskId: task.id, exec: exec.id, entry: entry.id, title: `${P} ${key}` }
  }
  const ownOf = async (entry) => sorted((await pool.query('SELECT option_id FROM time_entry_selections WHERE time_entry_id = $1', [entry])).rows.map((x) => x.option_id))
  const noteOf = async (entry) => (await pool.query('SELECT note FROM time_entries WHERE id = $1', [entry])).rows[0]?.note ?? null
  const runningOf = async (exec) => (await pool.query('SELECT id FROM time_entries WHERE task_execution_id = $1 AND ended_at IS NULL', [exec])).rows[0]?.id ?? null

  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.setViewport({ width: 390, height: 1600 })
  await page.evaluateOnNewDocument(() => {
    const t = {
      block: () => document.querySelector('[data-timer-choices]'),
      toggle: () => t.block()?.querySelector(':scope > button'),
      field: (name) => [...(t.block()?.querySelectorAll('label, fieldset, [data-selection-menu]') ?? [])].find((x) =>
        (x.querySelector(':scope > span, :scope > legend')?.textContent ?? '').startsWith(name)),
    }
    window.__t = t
  })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const requests = []
  const rules = [] // { method, path: RegExp, once, run: async (req) => void }
  await page.setRequestInterception(true)
  page.on('request', async (req) => {
    const url = new URL(req.url())
    if (url.pathname.startsWith('/api/time-entries') || url.pathname.startsWith('/api/executions/')) {
      requests.push({ method: req.method(), path: url.pathname, body: req.postData() ?? null, at: Date.now() })
    }
    const rule = rules.find((x) => x.method === req.method() && x.path.test(url.pathname))
    if (rule) {
      if (rule.once) rules.splice(rules.indexOf(rule), 1)
      return rule.run(req, url)
    }
    return req.continue()
  })
  const SEL = /^\/api\/time-entries\/[^/]+\/selections$/
  const kind = (r) => (SEL.test(r.path) ? 'escolhas' : r.path.startsWith('/api/executions/') ? 'registro' : r.method === 'PATCH' ? 'nota' : r.method === 'POST' ? 'retomar' : 'sessão')
  const respondJson = (req, status, body) => req.respond({ status, contentType: 'application/json', body: JSON.stringify(body) })
  // Leva o pedido ao servidor de verdade, espera `waitFor` e responde com o corpo trocado por `alter`
  const forwardStale = (alter, waitFor) => async (req, url) => {
    const res = await apiFetch(API + url.pathname.replace(/^\/api/, ''), { method: req.method(), headers: { 'Content-Type': 'application/json' }, body: req.postData() })
    const body = await res.json()
    await waitFor()
    return respondJson(req, res.status, alter(body))
  }

  const openTimer = async (s) => {
    await page.goto(`${APP}/executar?tarefa=${s.taskId}`, { waitUntil: 'networkidle0' })
    await page.waitForFunction(() => Boolean(window.__t.toggle()))
  }
  const summary = () => page.evaluate(() => window.__t.toggle()?.textContent.trim())
  const expanded = () => page.evaluate(() => window.__t.toggle()?.getAttribute('aria-expanded'))
  const clickToggle = () => page.evaluate(() => window.__t.toggle().click())
  const selectValue = (name, value) => page.evaluate((name, value) => {
    const select = window.__t.field(name).querySelector('select')
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }, name, value)
  const checkbox = (name, option) => page.evaluate((name, option) => {
    ;[...window.__t.field(name).querySelectorAll('label')].find((l) => l.textContent.trim() === option).querySelector('input').click()
  }, name, option)
  const status = () => page.evaluate(() => window.__t.block()?.querySelector('[data-timer-choices-status]')?.textContent.trim() ?? null)
  const blockErrors = () => page.evaluate(() => [...(window.__t.block()?.querySelectorAll('[role="alert"]') ?? [])].map((x) => x.textContent.trim()))
  const button = (text) => page.evaluate((text) => {
    const b = [...document.querySelectorAll('main button')].find((x) => x.textContent.trim() === text)
    b?.click()
    return Boolean(b)
  }, text)
  const typeNote = (text) => page.evaluate((text) => {
    const area = document.querySelector('[data-session-note] textarea')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, text)
    area.dispatchEvent(new Event('input', { bubbles: true }))
  }, text)
  const firstOption = (name) => page.evaluate((name) => window.__t.field(name)?.querySelector('select')?.options[0].textContent ?? null, name)

  // ---------- cenário 1: recolhido, abrir, autosave, recolher grava, resumo
  const s1 = await scenario('basico')
  await openTimer(s1)
  const place = await page.evaluate(() => {
    const block = window.__t.block()
    const note = document.querySelector('[data-session-note]')
    return { afterNote: Boolean(note && block && (note.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING)), panel: block.children.length }
  })
  check('o bloco fica abaixo da nota', place.afterNote)
  eq('recolhido ao abrir a tela: "Esta sessão: segue o registro", aria-expanded=false, sem os campos',
    [await summary(), await expanded(), await page.evaluate(() => Boolean(window.__t.field('teste-ssc SU')))], ['Esta sessão: segue o registro', 'false', false])
  await clickToggle()
  await pause(150)
  eq('abre: aria-expanded=true e os campos do lápis, com o registro da tela como padrão', [await expanded(), await firstOption(`${P} SU`)], ['true', 'Como no registro: u1'])
  requests.length = 0
  await selectValue(`${P} SU`, SU.o.u2)
  await pause(300)
  eq('mudou: "Não salvas" e nenhum pedido ainda', [await status(), requests.filter((r) => kind(r) === 'escolhas').length], ['Não salvas', 0])
  await until('o autosave', async () => (await ownOf(s1.entry)).length === 1, 6000)
  await until('o estado "Salvas"', async () => /^Salvas \d{2}:\d{2}$/.test((await status()) ?? ''))
  eq('2 s depois: um PUT só, com a escolha', [requests.filter((r) => kind(r) === 'escolhas').map((r) => sorted(JSON.parse(r.body).selectionOptionIds)), await ownOf(s1.entry)], [[[SU.o.u2]], [SU.o.u2]])
  await checkbox(`${P} SM`, 'm1')
  await selectValue(`${P} SN`, SN.o.n1)
  requests.length = 0
  await clickToggle()
  await until('recolher grava na hora', async () => (await ownOf(s1.entry)).length === 3, 1500)
  eq('recolher grava na hora (sem esperar os 2 s)', [requests.filter((r) => kind(r) === 'escolhas').length, await ownOf(s1.entry)], [1, sorted([SU.o.u2, SM.o.m1, SN.o.n1])])
  eq('recolhido: o resumo, até 2 e "e mais N", na ordem dos chips', await summary(), `Esta sessão: ${P} SM: m1 · ${P} SN: n1 e mais 1`)
  // Pausar: fecha a sessão primeiro, grava depois
  await clickToggle()
  await pause(150)
  await selectValue(`${P} SU`, SU.o.u3)
  requests.length = 0
  await button('Pausar')
  await until('o Pausar e a gravação', async () => (await ownOf(s1.entry)).includes(SU.o.u3) && !(await runningOf(s1.exec)), 6000)
  eq('Pausar: o pedido de fechar sai ANTES da gravação das escolhas', requests.filter((r) => ['sessão', 'escolhas'].includes(kind(r))).map(kind), ['sessão', 'escolhas'])
  // Retomar: sessão nova seguindo o registro; a anterior fica com as dela
  await pause(1700) // a guarda do Retomar (TOGGLE_GUARD_MS)
  requests.length = 0
  await button('Retomar')
  await until('a sessão nova', async () => Boolean(await runningOf(s1.exec)))
  await pause(300)
  eq('Retomar: o bloco recomeça recolhido, seguindo o registro, sem pedido de escolhas', [await summary(), await expanded(), requests.filter((r) => kind(r) === 'escolhas').length],
    ['Esta sessão: segue o registro', 'false', 0])
  eq('...e a sessão anterior continua com as dela', await ownOf(s1.entry), sorted([SU.o.u3, SM.o.m1, SN.o.n1]))
  const s1b = await runningOf(s1.exec)

  // ---------- falha, "Tentar de novo" e as não salvas de sessão anterior
  await clickToggle()
  await pause(150)
  // A falha dura até o "Tentar de novo" (recolher também tenta gravar, e falha de novo)
  rules.push({ method: 'PUT', path: SEL, once: false, run: (req) => respondJson(req, 500, { error: 'Erro interno' }) })
  await selectValue(`${P} SU`, SU.o.u2)
  await until('a falha', async () => (await blockErrors()).includes('Não foi possível salvar as escolhas. Elas somem se você sair desta tela.'), 6000)
  check('falha: a frase com "Elas somem se você sair desta tela." e o botão', await page.evaluate(() => [...window.__t.block().querySelectorAll('button')].some((b) => b.textContent.trim() === 'Tentar de novo')))
  await clickToggle() // recolhido, a falha continua à vista
  await pause(150)
  await until('a nova falha ao recolher', async () => (await blockErrors()).length === 1)
  check('recolhido, a falha continua à vista', (await blockErrors()).length === 1 && (await expanded()) === 'false')
  rules.length = 0
  await page.evaluate(() => [...window.__t.block().querySelectorAll('button')].find((b) => b.textContent.trim() === 'Tentar de novo').click())
  await until('a nova tentativa', async () => (await ownOf(s1b)).includes(SU.o.u2))
  check('"Tentar de novo" grava e a falha some', (await blockErrors()).length === 0)
  // Nota e escolhas falhando, Pausar e Retomar: a linha das não salvas da sessão 2
  rules.push({ method: 'PUT', path: SEL, once: false, run: (req) => respondJson(req, 500, { error: 'Erro interno' }) })
  rules.push({ method: 'PATCH', path: /^\/api\/time-entries\/[^/]+$/, once: false, run: (req) => respondJson(req, 500, { error: 'Erro interno' }) })
  await clickToggle()
  await pause(150)
  await selectValue(`${P} SU`, SU.o.u3)
  await typeNote('Frase inventada que não vai ser salva.')
  await button('Pausar')
  await until('o Pausar', async () => !(await runningOf(s1.exec)))
  await pause(1700)
  await button('Retomar')
  await until('a sessão 3', async () => Boolean(await runningOf(s1.exec)))
  await pause(400)
  const unsaved = await page.evaluate(() => [...document.querySelectorAll('[data-unsaved-notes] [role="alert"]')].map((x) => x.textContent.trim()))
  eq('depois do Retomar: a nota e as escolhas da sessão 2 não salvas, numa frase só', unsaved, ['A nota e as escolhas da sessão 2 não foram salvas. Elas somem se você sair desta tela.'])
  rules.length = 0
  await page.evaluate(() => [...document.querySelectorAll('[data-unsaved-notes] button')].find((b) => b.textContent.trim() === 'Tentar de novo').click())
  await until('a nova tentativa das duas', async () => (await ownOf(s1b)).includes(SU.o.u3) && (await noteOf(s1b)) !== null)
  await pause(300)
  check('"Tentar de novo" grava as duas e a linha some', await page.evaluate(() => !document.querySelector('[data-unsaved-notes] [role="alert"]')))
  // só as escolhas não salvas: a frase das escolhas
  rules.push({ method: 'PUT', path: SEL, once: false, run: (req) => respondJson(req, 500, { error: 'Erro interno' }) })
  await clickToggle()
  await pause(150)
  await selectValue(`${P} SU`, SU.o.u2)
  await pause(1700) // a guarda depois do Retomar (TOGGLE_GUARD_MS)
  await button('Pausar')
  await until('o Pausar', async () => !(await runningOf(s1.exec)))
  await pause(1700)
  await button('Retomar')
  await until('a sessão 4', async () => Boolean(await runningOf(s1.exec)))
  await pause(400)
  eq('só as escolhas: a frase delas', await page.evaluate(() => [...document.querySelectorAll('[data-unsaved-notes] [role="alert"]')].map((x) => x.textContent.trim())),
    ['As escolhas da sessão 3 não foram salvas. Elas somem se você sair desta tela.'])
  rules.length = 0
  await pause(1700) // a guarda depois do Retomar
  await button('Pausar')
  await until('o Pausar', async () => !(await runningOf(s1.exec)))

  // ---------- R21, nota: a resposta do Pausar chega depois da gravação, com a nota de antes
  const s3 = await scenario('pausar-tarde')
  await openTimer(s3)
  await typeNote('Frase inventada da corrida do Pausar.')
  await until('o autosave da nota', async () => (await noteOf(s3.entry)) !== null, 6000)
  await pause(300)
  rules.push({ method: 'PUT', path: new RegExp(`^/api/time-entries/${s3.entry}$`), once: true,
    run: forwardStale((body) => ({ ...body, note: null }), () => pause(200)) })
  await button('Pausar')
  await until('o Pausar', async () => !(await runningOf(s3.exec)))
  await pause(1700)
  await button('Retomar')
  await until('a sessão nova', async () => Boolean(await runningOf(s3.exec)))
  await pause(400)
  const others = await page.evaluate(() => document.querySelector('[data-notes-others]')?.textContent.trim() ?? null)
  eq('R21 (nota, Pausar): a resposta atrasada com a nota de antes não apaga a nota no estado', others, 'Sessão 1 tem texto')

  // ---------- R21, nota e escolhas: a resposta do Finalizar chega depois da gravação, com as duas de antes
  await pause(1700) // a guarda depois do Retomar
  await button('Pausar') // a sessão do cenário anterior (uma rodando no app)
  await until('o Pausar', async () => !(await runningOf(s3.exec)))
  const s4 = await scenario('finalizar-tarde')
  await openTimer(s4)
  await typeNote('Frase inventada da corrida do Finalizar.')
  await clickToggle()
  await pause(150)
  await selectValue(`${P} SU`, SU.o.u3)
  await until('os autosaves', async () => (await noteOf(s4.entry)) !== null && (await ownOf(s4.entry)).length === 1, 6000)
  await pause(300)
  rules.push({ method: 'PUT', path: new RegExp(`^/api/executions/${s4.exec}$`), once: true,
    run: forwardStale((body) => ({ ...body, timeEntries: body.timeEntries.map((e) => (e.id === s4.entry ? { ...e, note: null, selections: [] } : e)) }), () => pause(200)) })
  await button('Finalizar')
  await until('o Finalizar', async () => (await pool.query('SELECT completed_at FROM task_executions WHERE id = $1', [s4.exec])).rows[0].completed_at !== null)
  await pause(500)
  // Histórico pela navegação do app (sem recarregar: o estado é o desta tela)
  await page.evaluate(() => [...document.querySelectorAll('a')].find((a) => a.getAttribute('href') === '/historico').click())
  await page.waitForFunction((t) => [...document.querySelectorAll('main article')].some((a) => a.querySelector(':scope > div > h4')?.textContent.trim() === t), {}, s4.title)
  await page.evaluate((t) => {
    const card = [...document.querySelectorAll('main article')].find((a) => a.querySelector(':scope > div > h4')?.textContent.trim() === t)
    ;[...card.querySelectorAll('button[aria-expanded]')].find((b) => /sess(ão|ões)/.test(b.textContent)).click()
  }, s4.title)
  await pause(300)
  const row = await page.evaluate((t) => {
    const card = [...document.querySelectorAll('main article')].find((a) => a.querySelector(':scope > div > h4')?.textContent.trim() === t)
    return { note: card.querySelector('[data-session-note]')?.textContent ?? null, chips: [...card.querySelectorAll('[data-session-selections] li')].map((li) => li.textContent) }
  }, s4.title)
  eq('R21 (nota e escolhas, Finalizar): a resposta atrasada com as de antes não apaga nada no estado', row, { note: 'Frase inventada da corrida do Finalizar.', chips: [`${P} SU: u3`] })

  // ---------- Finalizar com escolha pendente: fecha o registro PRIMEIRO, grava as escolhas depois
  const s6 = await scenario('finalizar-ordem')
  await openTimer(s6)
  await clickToggle()
  await pause(150)
  await selectValue(`${P} SU`, SU.o.u2)
  requests.length = 0
  await button('Finalizar')
  await until('o Finalizar e a gravação', async () => (await ownOf(s6.entry)).includes(SU.o.u2) &&
    (await pool.query('SELECT completed_at FROM task_executions WHERE id = $1', [s6.exec])).rows[0].completed_at !== null, 6000)
  eq('Finalizar: o pedido do registro sai ANTES da gravação das escolhas', requests.filter((r) => ['registro', 'escolhas'].includes(kind(r))).map(kind), ['registro', 'escolhas'])

  // ---------- a resposta da gravação chega DEPOIS do Pausar (com a sessão ainda rodando): troca só as escolhas
  const s7 = await scenario('gravacao-tarde')
  await openTimer(s7)
  await clickToggle()
  await pause(150)
  let release
  const held = new Promise((r) => { release = r })
  let saved = false
  rules.push({ method: 'PUT', path: SEL, once: true, run: async (req, url) => {
    const res = await apiFetch(API + url.pathname.replace(/^\/api/, ''), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: req.postData() })
    const body = await res.json()
    saved = true
    await held
    return respondJson(req, res.status, body)
  } })
  await selectValue(`${P} SU`, SU.o.u3)
  await until('a gravação chegar ao servidor (a resposta fica presa)', async () => saved, 6000)
  await button('Pausar')
  await until('o Pausar', async () => !(await runningOf(s7.exec)))
  await page.waitForFunction(() => [...document.querySelectorAll('main button')].some((b) => b.textContent.trim() === 'Retomar'))
  release()
  await pause(500)
  eq('a resposta atrasada da gravação (sessão ainda rodando) não desfaz o Pausar: só as escolhas mudam no estado',
    await page.evaluate(() => [...document.querySelectorAll('main button')].map((b) => b.textContent.trim()).filter((t) => ['Pausar', 'Retomar'].includes(t))), ['Retomar'])

  // ---------- caminho: referência à tela (Q5) e caminho trocado na tela (Q4)
  const s5 = await scenario('caminho')
  await openTimer(s5)
  await clickToggle()
  await pause(150)
  // Muda o SU do REGISTRO no formulário do Finalizar: o "Como no registro" acompanha
  await page.evaluate((name, value) => {
    const label = [...document.querySelectorAll('form label')].find((l) => !l.closest('[data-timer-choices]') && l.querySelector(':scope > span')?.textContent.trim() === name)
    const select = label.querySelector('select')
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }, `${P} SU`, SU.o.u3)
  await pause(150)
  eq('"Como no registro" é o que o campo do registro mostra agora', await firstOption(`${P} SU`), 'Como no registro: u3')
  check('caminho igual ao gravado: sem a frase do caminho', !(await page.evaluate(() => Boolean(document.querySelector('[data-timer-path-note]')))))
  check('a seleção da subtag ainda não vale (não está no caminho gravado)', !(await page.evaluate((n) => Boolean(window.__t.field(n)), `${P} SA`)))
  await page.evaluate((name) => {
    const label = [...document.querySelectorAll('form label')].find((l) => l.querySelector(':scope > span')?.textContent.trim() === `Em ${name}`)
    const select = label.querySelector('select')
    select.value = [...select.options].find((o) => o.textContent.includes('A')).value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }, R.name)
  await pause(200)
  check('caminho da tela diferente do gravado: a frase aparece e a seleção nova ainda não', await page.evaluate(() => document.querySelector('[data-timer-path-note]')?.textContent.trim() === 'As seleções do caminho novo entram depois de finalizar.') &&
    !(await page.evaluate((n) => Boolean(window.__t.field(n)), `${P} SA`)))
  await button('Pausar')
  await until('o Pausar', async () => !(await runningOf(s5.exec)))

  // ---------- nada em storage, nenhum erro
  // A memória do painel (campos do REGISTRO, studyflow:cronometro*) já existia e guarda o SU do registro que o cenário
  // "caminho" mudou: fica de fora; o resto não pode ter nenhuma opção
  const stores = await page.evaluate(() => JSON.stringify([sessionStorage, localStorage].map((store) =>
    Object.fromEntries(Object.entries({ ...store }).filter(([key]) => !key.startsWith('studyflow:cronometro'))))))
  check('nenhuma escolha de sessão em storage', ![...Object.values(SU.o), ...Object.values(SM.o), ...Object.values(SN.o)].some((id) => stores.includes(id)), stores.slice(0, 200))
  check('nenhum erro de página', errors.length === 0, errors.join(' | '))
} catch (err) {
  check('a bateria rodou até o fim sem exceção', false, err.stack?.split('\n').slice(0, 3).join(' '))
} finally {
  if (browser) await browser.close()
  await pool.query("UPDATE time_entries SET ended_at = now() WHERE ended_at IS NULL AND task_execution_id = ANY($1::uuid[])", [executions])
  await deleteExecutions(pool, executions)
  if (taskIds.length) await pool.query('DELETE FROM tasks WHERE id = ANY($1::uuid[])', [taskIds])
  if (selectionIds.length) {
    await pool.query('DELETE FROM selection_options WHERE selection_id = ANY($1::uuid[])', [selectionIds])
    await pool.query('DELETE FROM selections WHERE id = ANY($1::uuid[])', [selectionIds])
  }
  if (tagIds.length) {
    await pool.query('DELETE FROM tags WHERE id = ANY($1::uuid[]) AND level > 1', [tagIds])
    await pool.query('DELETE FROM tags WHERE id = ANY($1::uuid[])', [tagIds])
  }
  await resumeRunning(pool, seedSession)
  const left = (await pool.query(`SELECT (SELECT count(*) FROM tasks WHERE title LIKE $1)::int + (SELECT count(*) FROM selections WHERE name LIKE $1)::int
    + (SELECT count(*) FROM tags WHERE name LIKE $1)::int + (SELECT count(*) FROM task_executions WHERE description LIKE $1)::int AS n`, [`${P}%`])).rows[0].n
  check('dados de teste apagados', left === 0, `${left} sobrando`)
  const running = (await pool.query('SELECT count(*)::int AS n FROM time_entries WHERE ended_at IS NULL')).rows[0].n
  check('a sessão rodando do seed voltou', running === seedSession.length, String(running))
  const ok = results.filter(Boolean).length
  console.log(`\n${ok} de ${results.length}`)
  process.exitCode = ok === results.length && ok > 0 ? 0 : 1
  await pool.end()
}
