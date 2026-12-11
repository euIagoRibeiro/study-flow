// Seleções por sessão no lápis da sessão e no Histórico (passo 4). O lápis mostra, entre Fim e Nota, as seleções que
// valem no registro com o valor de cada uma NA SESSÃO: a do registro é o padrão ("Como no registro: x" na única; as do
// registro marcadas na múltipla), e a que difere ganha " · só nesta sessão" e, na múltipla, "Voltar ao registro".
// Igual ao registro = seguir o registro (não grava). Múltipla vazia com o registro tendo valor: o Salvar recusa sem
// pedido. O Salvar manda até três pedidos, cada um só se mudou, nessa ordem: PUT dos horários, PATCH da nota, PUT das
// escolhas (a lista inteira das próprias). Falha das escolhas diz o que já ficou salvo, e a nova tentativa manda só
// elas. A resposta troca SÓ o campo selections no estado. O Histórico mostra as escolhas da sessão só quando diferem
// do registro, o chip do registro diz "varia por sessão", o excluir avisa (com os nomes), e o lápis do registro avisa
// que trocar o caminho apaga escolhas de sessões. Nada em storage.
//
// Dados próprios (prefixo teste-ssl): uma raiz com uma subtag, seleções declaradas nelas (nenhuma global nova), um
// registro por cenário; tudo apagado no fim, o seed não é tocado. Uso (raiz): node --env-file=backend/.env tests/telas/sessao-selecoes-lapis.mjs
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
const P = 'teste-ssl'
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
const NOW = Date.now()
const min = (m) => new Date(NOW + m * 60_000).toISOString()
const sorted = (ids) => [...ids].sort()

const executions = []
const taskIds = []
const selectionIds = []
const tagIds = []
let browser
try {
  // ---------- catálogo próprio: R › A; SU única e SM múltipla (2 opções) em R, SN múltipla de 3 (menu) em R, SA em A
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
  const SN = await selection('SN', R.id, true, ['n1', 'n2', 'n3'])
  const SA = await selection('SA', A.id, false, ['a1', 'a2'])

  // Um registro por cenário em R › A, com escolhas do registro, e as sessões dele
  const scenario = async (key, recordOptions, sessions) => {
    const title = `${P} ${key}`
    const task = await must('POST', '/tasks', { title })
    taskIds.push(task.id)
    const r = await api('POST', '/executions', { taskId: task.id, description: `${P} descrição ${key}`, completedAt: min(-5), rootTagId: R.id, tagIds: [A.id], selectionOptionIds: recordOptions })
    if (r.status !== 201) throw new Error(`registro ${key}: ${r.status} ${JSON.stringify(r.body)}`)
    executions.push(r.body.id)
    const entries = []
    for (const [i, s] of sessions.entries()) {
      const id = randomUUID()
      await pool.query('INSERT INTO time_entries (id, task_execution_id, started_at, ended_at) VALUES ($1, $2, $3, $4)', [id, r.body.id, min(-120 + i * 30), min(-100 + i * 30)])
      if (s.note) await must('PATCH', `/time-entries/${id}`, { note: s.note })
      if (s.own) await must('PUT', `/time-entries/${id}/selections`, { selectionOptionIds: s.own })
      entries.push(id)
    }
    return { title, id: r.body.id, entries }
  }
  const ownOf = async (entry) => sorted((await pool.query('SELECT option_id FROM time_entry_selections WHERE time_entry_id = $1', [entry])).rows.map((x) => x.option_id))

  const S1 = await scenario('principal', [SU.o.u1, SM.o.m1, SM.o.m2, SN.o.n1, SA.o.a1], [{}, { own: [SU.o.u2] }])
  const S2 = await scenario('sem-valor', [], [{ own: [SM.o.m1] }, {}])
  const S3 = await scenario('igual', [SU.o.u1], [{ own: [SU.o.u1] }, {}])
  const S4 = await scenario('falhas', [SU.o.u1], [{ note: 'Frase inventada da sessão.' }, {}])
  const S5 = await scenario('excluir', [SU.o.u1], [{ own: [SU.o.u3, SN.o.n2] }, { note: 'Outra frase inventada.', own: [SM.o.m2] }, {}])
  const S6 = await scenario('caminho', [SU.o.u1, SA.o.a1], [{ own: [SA.o.a2] }, {}])

  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.setViewport({ width: 390, height: 1400 })
  await page.evaluateOnNewDocument(() => {
    const t = {
      card: (title) => [...document.querySelectorAll('main article')].find((a) => a.querySelector(':scope > div > h4')?.textContent.trim() === title),
      rows: (title) => [...t.card(title).querySelectorAll('li')].filter((li) => /\d{2}:\d{2}–\d{2}:\d{2}/.test(li.textContent)),
      form: (title, i) => t.rows(title)[i]?.querySelector('form') ?? null,
      recordChips: (title) => [...t.card(title).querySelectorAll(':scope > ul[data-selection-chips] li')].map((li) => li.textContent),
      sessionChips: (title, i) => [...(t.rows(title)[i]?.querySelectorAll('[data-session-selections] li') ?? [])].map((li) => li.textContent),
      byLabel: (title, i, name) => {
        const block = t.form(title, i).querySelector('[data-session-choices]')
        return [...block.querySelectorAll('label, fieldset, [data-selection-menu]')].find((x) =>
          (x.querySelector(':scope > span, :scope > legend')?.textContent ?? '').startsWith(name))
      },
    }
    window.__t = t
  })
  const dialogs = []
  page.on('dialog', async (d) => { dialogs.push(d.message()); await d.accept() })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const requests = []
  const rules = [] // { method, path: RegExp, once, status, body }
  await page.setRequestInterception(true)
  page.on('request', async (req) => {
    const url = new URL(req.url())
    if (url.pathname.startsWith('/api/time-entries/')) requests.push({ method: req.method(), path: url.pathname, body: req.postData() ?? null })
    const rule = rules.find((x) => x.method === req.method() && x.path.test(url.pathname))
    if (rule) {
      if (rule.once) rules.splice(rules.indexOf(rule), 1)
      return req.respond({ status: rule.status, contentType: 'application/json', body: JSON.stringify(typeof rule.body === 'function' ? rule.body() : rule.body) })
    }
    return req.continue()
  })
  const SEL_PATH = /\/selections$/
  const TIMES_PATH = /^\/api\/time-entries\/[^/]+$/

  const open = async () => {
    await page.goto(`${APP}/historico`, { waitUntil: 'networkidle0' })
  }
  const toggleSessions = (title) => page.evaluate((title) => {
    ;[...window.__t.card(title).querySelectorAll('button[aria-expanded]')].find((b) => /sess(ão|ões)/.test(b.textContent)).click()
  }, title)
  const pencil = (title, i) => page.evaluate((title, i) => window.__t.rows(title)[i].querySelector('button[aria-label^="Editar sessão"]').click(), title, i)
  const openPencil = async (title, i) => {
    await toggleSessions(title)
    await pause(150)
    await pencil(title, i)
    await page.waitForFunction((title, i) => window.__t.form(title, i)?.querySelector('[data-session-choices]'), {}, title, i)
  }
  const formButton = (title, i, text) => page.evaluate((title, i, text) => {
    ;[...window.__t.form(title, i).querySelectorAll('button')].find((b) => b.textContent.trim() === text).click()
  }, title, i, text)
  const save = async (title, i) => {
    await page.evaluate((title, i) => {
      const b = [...window.__t.form(title, i).querySelectorAll('button')].find((x) => x.textContent.trim() === 'Salvar')
      b.focus()
      b.click()
    }, title, i)
    await pause(600)
  }
  const selectValue = (title, i, name, value) => page.evaluate((title, i, name, value) => {
    const select = window.__t.byLabel(title, i, name).querySelector('select')
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }, title, i, name, value)
  const checkbox = (title, i, name, option) => page.evaluate((title, i, name, option) => {
    const field = window.__t.byLabel(title, i, name)
    ;[...field.querySelectorAll('label')].find((l) => l.textContent.trim() === option).querySelector('input').click()
  }, title, i, name, option)
  const fieldState = (title, i, name) => page.evaluate((title, i, name) => {
    const field = window.__t.byLabel(title, i, name)
    if (!field) return null
    const select = field.querySelector('select')
    const head = field.querySelector(':scope > span, :scope > legend')
    const wrapper = field.parentElement
    return {
      marker: Boolean(head.querySelector('[data-own-marker]')),
      reset: Boolean(wrapper.querySelector(':scope > [data-inherit-reset]')) && wrapper !== field.closest('[data-selection-block]'),
      value: select ? select.value : [...field.querySelectorAll('input[type="checkbox"]')].filter((x) => x.checked).map((x) => x.closest('label').textContent.trim()),
      first: select ? select.options[0].textContent : null,
      summary: field.querySelector('button[aria-expanded] span')?.textContent ?? null,
    }
  }, title, i, name)
  const sentSelections = () => requests.filter((r) => r.method === 'PUT' && SEL_PATH.test(r.path))
  const bodyIds = (r) => sorted(JSON.parse(r.body).selectionOptionIds)

  // ---------- Histórico em leitura
  await open()
  eq('cartão: a seleção em que uma sessão difere ganha "varia por sessão"; as outras não',
    await page.evaluate((t) => window.__t.recordChips(t), S1.title),
    [`${P} SM: m1, m2`, `${P} SN: n1`, `${P} SU: u1 · varia por sessão`, `${P} SA: a1`])
  eq('cartão: registro sem valor e sessão com valor = só "varia por sessão"',
    await page.evaluate((t) => window.__t.recordChips(t), S2.title), [`${P} SM: varia por sessão`])
  eq('cartão: sessão com escolha IGUAL à do registro não marca', await page.evaluate((t) => window.__t.recordChips(t), S3.title), [`${P} SU: u1`])
  await toggleSessions(S1.title)
  await toggleSessions(S3.title)
  await pause(200)
  eq('linha da sessão: só as escolhas que diferem, numa lista própria', await page.evaluate((t) => [window.__t.sessionChips(t, 0), window.__t.sessionChips(t, 1)], S1.title), [[], [`${P} SU: u2`]])
  eq('linha da sessão: escolha igual à do registro não aparece', await page.evaluate((t) => window.__t.sessionChips(t, 0), S3.title), [])
  check('a lista da sessão tem nome próprio', await page.evaluate((t) => window.__t.rows(t)[1].querySelector('[data-session-selections] ul')?.getAttribute('aria-label') === 'Seleções desta sessão', S1.title))

  // ---------- lápis: o padrão é o registro
  await open()
  await openPencil(S1.title, 0)
  const order = await page.evaluate((t) => {
    const form = window.__t.form(t, 0)
    const parts = [...form.querySelectorAll('input[type="datetime-local"], [data-session-choices], textarea')]
    return parts.map((x) => (x.matches('[data-session-choices]') ? 'escolhas' : x.tagName === 'TEXTAREA' ? 'nota' : 'horário'))
  }, S1.title)
  eq('ordem: Início, Fim, escolhas, Nota', order, ['horário', 'horário', 'escolhas', 'nota'])
  check('a explicação aparece', await page.evaluate((t) => window.__t.form(t, 0).querySelector('[data-session-choices] > p')?.textContent === 'O que você não mudar segue o registro.', S1.title))
  eq('única seguindo o registro: 1ª opção "Como no registro: u1", sem marca', await fieldState(S1.title, 0, `${P} SU`),
    { marker: false, reset: false, value: '', first: 'Como no registro: u1', summary: null })
  eq('múltipla seguindo o registro: as do registro marcadas, sem marca nem "Voltar"', await fieldState(S1.title, 0, `${P} SM`),
    { marker: false, reset: false, value: ['m1', 'm2'], first: null, summary: null })
  eq('menu seguindo o registro: o resumo é o do registro', (await fieldState(S1.title, 0, `${P} SN`)).summary, 'n1')
  check('a seleção da subtag do caminho também aparece', (await fieldState(S1.title, 0, `${P} SA`))?.first === 'Como no registro: a1')
  requests.length = 0
  await formButton(S1.title, 0, 'Cancelar')
  await pause(200)
  check('Cancelar: nenhum pedido e o foco volta ao lápis', requests.length === 0 &&
    await page.evaluate(() => document.activeElement?.getAttribute('aria-label')?.startsWith('Editar sessão')), JSON.stringify(requests))

  // Salvar sem mexer: nada sai
  await pencil(S1.title, 0)
  await page.waitForFunction((t) => window.__t.form(t, 0), {}, S1.title)
  requests.length = 0
  await save(S1.title, 0)
  check('Salvar sem mexer: nenhum pedido, o lápis fecha', requests.length === 0 && await page.evaluate((t) => !window.__t.form(t, 0), S1.title), JSON.stringify(requests))

  // Única: escolher outra = escolha própria; a do registro = seguir o registro
  await pencil(S1.title, 0)
  await page.waitForFunction((t) => window.__t.form(t, 0), {}, S1.title)
  await selectValue(S1.title, 0, `${P} SU`, SU.o.u3)
  await pause(100)
  check('única com outra opção: " · só nesta sessão"', (await fieldState(S1.title, 0, `${P} SU`)).marker)
  await selectValue(S1.title, 0, `${P} SU`, SU.o.u1)
  await pause(100)
  check('única de volta à opção do registro: a marca some', !(await fieldState(S1.title, 0, `${P} SU`)).marker)
  await selectValue(S1.title, 0, `${P} SU`, SU.o.u3)
  await checkbox(S1.title, 0, `${P} SM`, 'm2')
  await pause(100)
  eq('múltipla desmarcada: marca e "Voltar ao registro"', await fieldState(S1.title, 0, `${P} SM`), { marker: true, reset: true, value: ['m1'], first: null, summary: null })
  requests.length = 0
  await save(S1.title, 0)
  eq('só as escolhas mudaram: um PUT só, o das escolhas, com a lista das próprias', [requests.map((r) => `${r.method} ${r.path.endsWith('/selections') ? 'escolhas' : 'sessão'}`), sentSelections()[0] && bodyIds(sentSelections()[0])],
    [['PUT escolhas'], sorted([SU.o.u3, SM.o.m1])])
  eq('gravado no banco', await ownOf(S1.entries[0]), sorted([SU.o.u3, SM.o.m1]))
  eq('o Histórico atualiza sem recarregar: a linha mostra as próprias', await page.evaluate((t) => window.__t.sessionChips(t, 0), S1.title), [`${P} SM: m1`, `${P} SU: u3`])
  eq('...e o cartão marca as duas', await page.evaluate((t) => window.__t.recordChips(t), S1.title),
    [`${P} SM: m1, m2 · varia por sessão`, `${P} SN: n1`, `${P} SU: u1 · varia por sessão`, `${P} SA: a1`])
  check('o foco volta ao lápis da sessão', await page.evaluate(() => document.activeElement?.getAttribute('aria-label')?.startsWith('Editar sessão')))

  // Voltar ao registro (múltipla) e "Como no registro" (única)
  await pencil(S1.title, 0)
  await page.waitForFunction((t) => window.__t.form(t, 0), {}, S1.title)
  eq('reabre com as próprias', [(await fieldState(S1.title, 0, `${P} SU`)).value, (await fieldState(S1.title, 0, `${P} SM`)).value], [SU.o.u3, ['m1']])
  await page.evaluate((t, name) => window.__t.byLabel(t, 0, name).parentElement.querySelector('[data-inherit-reset]').click(), S1.title, `${P} SM`)
  await pause(100)
  eq('"Voltar ao registro": as do registro, sem marca', await fieldState(S1.title, 0, `${P} SM`), { marker: false, reset: false, value: ['m1', 'm2'], first: null, summary: null })
  await selectValue(S1.title, 0, `${P} SU`, '')
  requests.length = 0
  await save(S1.title, 0)
  eq('as duas de volta ao registro: PUT com a lista vazia', sentSelections().map(bodyIds), [[]])
  eq('no banco: nenhuma própria', await ownOf(S1.entries[0]), [])
  eq('a linha deixa de mostrar escolhas', await page.evaluate((t) => window.__t.sessionChips(t, 0), S1.title), [])

  // A outra sessão (u2 própria) não foi tocada por nada disso
  eq('a irmã continua com a dela', await ownOf(S1.entries[1]), [SU.o.u2])

  // Múltipla vazia com o registro tendo valor: recusa sem pedido
  await pencil(S1.title, 0)
  await page.waitForFunction((t) => window.__t.form(t, 0), {}, S1.title)
  await checkbox(S1.title, 0, `${P} SM`, 'm1')
  await checkbox(S1.title, 0, `${P} SM`, 'm2')
  requests.length = 0
  await save(S1.title, 0)
  const alert = await page.evaluate((t) => window.__t.form(t, 0)?.querySelector('[role="alert"]')?.textContent.trim(), S1.title)
  check('múltipla vazia: a frase, nenhum pedido, o formulário fica aberto', alert === 'Nenhuma opção só nesta sessão ainda não existe: escolha pelo menos uma, ou volte ao registro.' && requests.length === 0,
    `${alert} ${JSON.stringify(requests)}`)
  await checkbox(S1.title, 0, `${P} SM`, 'm1')
  await pause(100)
  check('mexer de novo nas escolhas tira a frase', !(await page.evaluate((t) => window.__t.form(t, 0)?.querySelector('[role="alert"]'), S1.title)))
  await formButton(S1.title, 0, 'Cancelar')

  // ---------- ordem dos pedidos e falhas parciais (cenário "falhas", sessão com nota)
  await open()
  const shift = async (title, i) => page.evaluate((title, i) => {
    const input = window.__t.form(title, i).querySelectorAll('input[type="datetime-local"]')[1]
    const [d, t] = input.value.split('T')
    const [h, m] = t.split(':').map(Number)
    const total = h * 60 + m - 1
    const value = `${d}T${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, title, i)
  const typeNote = async (title, i, text) => page.evaluate((title, i, text) => {
    const area = window.__t.form(title, i).querySelector('textarea')
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    setter.call(area, text)
    area.dispatchEvent(new Event('input', { bubbles: true }))
  }, title, i, text)
  const formAlert = (title, i) => page.evaluate((title, i) => window.__t.form(title, i)?.querySelector('[role="alert"]')?.textContent.trim() ?? null, title, i)

  await openPencil(S4.title, 0)
  await shift(S4.title, 0)
  await typeNote(S4.title, 0, 'Frase inventada nova.')
  await selectValue(S4.title, 0, `${P} SU`, SU.o.u2)
  requests.length = 0
  rules.push({ method: 'PUT', path: SEL_PATH, once: true, status: 400, body: { error: 'Motivo inventado.' } })
  await save(S4.title, 0)
  eq('ordem: PUT dos horários, PATCH da nota, PUT das escolhas', requests.map((r) => `${r.method} ${SEL_PATH.test(r.path) ? 'escolhas' : 'sessão'}`), ['PUT sessão', 'PATCH sessão', 'PUT escolhas'])
  eq('falha das escolhas depois do horário e da nota', await formAlert(S4.title, 0), 'O horário e a nota foram salvos, mas as escolhas não. Motivo inventado.')
  requests.length = 0
  await save(S4.title, 0)
  eq('nova tentativa: só o PUT das escolhas', requests.map((r) => `${r.method} ${SEL_PATH.test(r.path) ? 'escolhas' : 'sessão'}`), ['PUT escolhas'])
  check('...e fecha', await page.evaluate((t) => !window.__t.form(t, 0), S4.title))
  eq('gravado', await ownOf(S4.entries[0]), [SU.o.u2])

  const partial = async (name, prepare, status, body, want) => {
    await pencil(S4.title, 0)
    await page.waitForFunction((t) => window.__t.form(t, 0), {}, S4.title)
    await prepare()
    rules.push({ method: 'PUT', path: SEL_PATH, once: true, status, body })
    await save(S4.title, 0)
    eq(name, await formAlert(S4.title, 0), want)
    await formButton(S4.title, 0, 'Cancelar')
    await pause(150)
  }
  await partial('só as escolhas falham (500)', () => selectValue(S4.title, 0, `${P} SU`, SU.o.u3), 500, { error: 'Erro interno' }, 'Não foi possível salvar as escolhas. Tente de novo.')
  await partial('só as escolhas falham (404)', () => selectValue(S4.title, 0, `${P} SU`, SU.o.u3), 404, { error: 'Sessão não encontrada' }, 'Esta sessão não existe mais.')
  await partial('horário salvo, escolhas não', async () => { await shift(S4.title, 0); await selectValue(S4.title, 0, `${P} SU`, SU.o.u3) }, 500, { error: 'x' },
    'O horário foi salvo, mas as escolhas não. Tente de novo.')
  await partial('nota salva, escolhas não', async () => { await typeNote(S4.title, 0, 'Mais uma frase inventada.'); await selectValue(S4.title, 0, `${P} SU`, SU.o.u3) }, 500, { error: 'x' },
    'A nota foi salva, mas as escolhas não. Tente de novo.')
  // Só o horário mudou: nenhum PUT de escolhas
  await pencil(S4.title, 0)
  await page.waitForFunction((t) => window.__t.form(t, 0), {}, S4.title)
  await shift(S4.title, 0)
  requests.length = 0
  await save(S4.title, 0)
  eq('só o horário mudou: só o PUT dos horários', requests.map((r) => `${r.method} ${SEL_PATH.test(r.path) ? 'escolhas' : 'sessão'}`), ['PUT sessão'])

  // A resposta troca SÓ selections: uma resposta com nota e fim velhos não desfaz o que está na tela
  const before = (await api('GET', '/time-entries')).body.find((e) => e.id === S4.entries[0])
  await pencil(S4.title, 0)
  await page.waitForFunction((t) => window.__t.form(t, 0), {}, S4.title)
  await selectValue(S4.title, 0, `${P} SU`, SU.o.u3)
  rules.push({ method: 'PUT', path: SEL_PATH, once: true, status: 200,
    body: () => ({ ...before, note: 'NOTA VELHA DA RESPOSTA', endedAt: min(-200), selections: [{ selectionId: SU.id, optionIds: [SU.o.u3] }] }) })
  await save(S4.title, 0)
  const after = await page.evaluate((t) => ({ note: window.__t.rows(t)[0].querySelector('[data-session-note]')?.textContent ?? null, chips: window.__t.sessionChips(t, 0), line: window.__t.rows(t)[0].textContent }), S4.title)
  check('a resposta troca só as escolhas: a nota e o horário da tela ficam', after.note !== 'NOTA VELHA DA RESPOSTA' && after.chips.join() === `${P} SU: u3`, JSON.stringify(after))

  // ---------- excluir: o aviso cita as escolhas
  await open()
  await toggleSessions(S5.title)
  await pause(150)
  dialogs.length = 0
  rules.push({ method: 'DELETE', path: /^\/api\/time-entries\//, once: false, status: 409, body: { error: 'Recusado pela bateria.' } })
  for (const i of [0, 1, 2]) {
    await page.evaluate((t, i) => window.__t.rows(t)[i].querySelector('button[aria-label^="Excluir sessão"]').click(), S5.title, i)
    await pause(200)
  }
  rules.splice(rules.findIndex((x) => x.method === 'DELETE'), 1)
  check('excluir com escolhas: cita as próprias, na ordem dos chips', /^Excluir a sessão das \d{2}:\d{2} \([^)]+\)\? As escolhas próprias desta sessão \(teste-ssl SN: n2; teste-ssl SU: u3\) também serão apagadas\. Não dá pra desfazer\.$/.test(dialogs[0] ?? ''), dialogs[0])
  check('nota e escolhas: as duas', /\? A nota e as escolhas próprias desta sessão \(teste-ssl SM: m2\) também serão apagadas\. Não dá pra desfazer\.$/.test(dialogs[1] ?? ''), dialogs[1])
  check('sem nenhuma das duas: a frase de sempre', /^Excluir a sessão das \d{2}:\d{2} \([^)]+\)\? Não dá pra desfazer\.$/.test(dialogs[2] ?? ''), dialogs[2])

  // ---------- nada em storage (antes do lápis do registro, que tem rascunho próprio desde o P5)
  const stores = await page.evaluate(() => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]))
  const sessionOptionIds = [...Object.values(SU.o), ...Object.values(SM.o), ...Object.values(SN.o)]
  check('nenhuma escolha de sessão em storage', !sessionOptionIds.some((id) => stores.includes(id)) && !stores.includes(P), stores.slice(0, 200))

  // ---------- lápis do registro: trocar o caminho avisa das sessões
  await open()
  await page.evaluate((t) => window.__t.card(t).querySelector('button[aria-label^="Editar registro"]').click(), S6.title)
  await page.waitForFunction((t) => window.__t.card(t).querySelector('form'), {}, S6.title)
  const subtag = await page.evaluate((t, name) => {
    const select = [...window.__t.card(t).querySelectorAll('form label')].find((l) => l.querySelector('span')?.textContent.trim() === `Em ${name}`)?.querySelector('select')
    if (!select) return false
    select.value = ''
    select.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  }, S6.title, R.name)
  await pause(200)
  const warning = await page.evaluate((t) => window.__t.card(t).querySelector('form').textContent, S6.title)
  check('lápis do registro: tirar a subtag avisa que a escolha da sessão sai', subtag && warning.includes('as escolhas próprias de 1 sessão (teste-ssl SA)'), warning.slice(0, 300))
  check('nenhum erro de página', errors.length === 0, errors.join(' | '))
  check('...junto com a do registro', warning.includes('Salvar com esse caminho vai remover: teste-ssl SA (a1), e as escolhas próprias de 1 sessão (teste-ssl SA).'), warning.slice(0, 300))

} catch (err) {
  check('a bateria rodou até o fim sem exceção', false, err.stack?.split('\n').slice(0, 2).join(' '))
} finally {
  if (browser) await browser.close()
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
  const left = (await pool.query(`SELECT (SELECT count(*) FROM tasks WHERE title LIKE $1)::int + (SELECT count(*) FROM task_executions WHERE description LIKE $1)::int
    + (SELECT count(*) FROM selections WHERE name LIKE $1)::int + (SELECT count(*) FROM tags WHERE name LIKE $1)::int AS n`, [`${P}%`])).rows[0].n
  check('dados de teste apagados', left === 0, `${left} sobrando`)
  const ok = results.filter(Boolean).length
  console.log(`\n${ok} de ${results.length}`)
  process.exitCode = ok === results.length && ok > 0 ? 0 : 1
  await pool.end()
}
