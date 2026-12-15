// Histórico: os filtros que já existiam (Período e Frequência), fixados ANTES do filtro por dia (?dia=, commit C2).
// Respostas INJETADAS de GET /executions e GET /time-entries (nada é gravado), fuso fixo America/Sao_Paulo. O esperado
// sai de contas de data feitas aqui (Intl e texto), nunca de matchesPeriod nem de localDayKey do app.
// 1) estado inicial; 2) cada chip de Período × cada Frequência (25 combinações): quais registros aparecem; 3) a Frequência
// filtra pelo snapshot (taskFrequencyAtTime), não pela frequência atual da tarefa; 4) mensagem de lista vazia;
// 5) o registro aberto não aparece; 6) o estado fica na memória do navegador (B1: localStorage), não na URL: ir à Lista e voltar,
// ou recarregar, devolve Período e Frequência; o ?dia= manda e nunca é gravado; valor inválido ou storage com erro cai nos padrões;
// "Ver tudo" na lista vazia com filtro; a Frequência fora de "Todas" aparece marcada como chip ativo. (Antes do B1 este item
// afirmava o contrário, "voltar ao Histórico pela aba reinicia": mudou de propósito.)
// Uso: node --env-file=backend/.env tests/telas/historico-filtros.mjs
import { API, APP, CHROME } from '../config.mjs'
import { apiFetch, launch } from '../sessao.mjs'

const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))

const executions = await (await apiFetch(`${API}/executions`)).json()
const tasks = await (await apiFetch(`${API}/tasks`)).json()
const template = executions.find((e) => e.completedAt !== null)
if (!template) throw new Error('seed sem registro concluído (o molde das respostas)')

// Dia local de hoje (Intl, fuso fixo) e contas de dia em texto
const TZ = 'America/Sao_Paulo'
const todayKey = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())
const addDays = (key, n) => {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

// Registros nas bordas de cada período (dia local, hora local, frequência do snapshot)
const RECORDS = [
  ['hf hoje 00:30', 0, '00:30:00', 'none'],
  ['hf hoje 07:00', 0, '07:00:00', 'daily'],
  ['hf ontem 23:30', -1, '23:30:00', 'weekly'],
  ['hf 6 dias 00:30', -6, '00:30:00', 'none'],
  ['hf 7 dias 23:30', -7, '23:30:00', 'daily'],
  ['hf 15 dias', -15, '12:00:00', 'monthly'],
  ['hf 45 dias', -45, '12:00:00', 'none'],
  ['hf 200 dias', -200, '12:00:00', 'weekly'],
  ['hf 400 dias', -400, '12:00:00', 'daily'],
].map(([title, offset, time, frequency], i) => {
  const day = addDays(todayKey, offset)
  return { title, day, frequency, execution: {
    ...template, id: id(i + 1), taskTitleAtTime: title, taskFrequencyAtTime: frequency, description: null,
    completedAt: new Date(`${day}T${time}-03:00`).toISOString(),
    rootTagId: null, tagIds: [], phase: null, measure: null, workout: null, selections: [], workId: null, linkUrl: null,
  } }
})
const openRecord = { ...RECORDS[0].execution, id: id(900), taskTitleAtTime: 'hf aberto', completedAt: null }
const bodies = { '/api/executions': [...RECORDS.map((r) => r.execution), openRecord], '/api/time-entries': [] }

// O esperado de cada período, por dia local (texto)
const inPeriod = {
  all: () => true,
  today: (day) => day === todayKey,
  '7d': (day) => day >= addDays(todayKey, -6),
  month: (day) => day.slice(0, 7) === todayKey.slice(0, 7),
  year: (day) => day.slice(0, 4) === todayKey.slice(0, 4),
}
const PERIODS = [['Tudo', 'all'], ['Hoje', 'today'], ['7 dias', '7d'], ['Este mês', 'month'], ['Este ano', 'year']]
const FREQUENCIES = ['all', 'none', 'daily', 'weekly', 'monthly']
// A frase da lista vazia, pela regra de gramática (independente do app): Período + Frequência, ou a de sempre sem filtro
const PERIOD_WORDS = { all: null, today: 'hoje', '7d': 'nos últimos 7 dias', month: 'neste mês', year: 'neste ano' }
const FREQUENCY_WORDS = { all: null, none: 'sem frequência', daily: 'com frequência diária', weekly: 'com frequência semanal', monthly: 'com frequência mensal' }
const emptyPhrase = (period, frequency) => {
  const parts = [PERIOD_WORDS[period], FREQUENCY_WORDS[frequency]].filter(Boolean)
  return parts.length === 0 ? 'Nenhuma execução encontrada com esses filtros.' : `Nenhum registro ${parts.join(' ')}.`
}
const expectedTitles = (period, frequency) =>
  RECORDS.filter((r) => inPeriod[period](r.day) && (frequency === 'all' || r.frequency === frequency)).map((r) => r.title).sort()

let browser
try {
  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.emulateTimezone(TZ)
  await page.setViewport({ width: 390, height: 900 })
  const writes = []
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) {
      writes.push(`${req.method()} ${req.url()}`)
      return req.abort()
    }
    const path = new URL(req.url()).pathname
    if (bodies[path]) return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(bodies[path]) })
    req.continue()
  })

  const open = async () => {
    await page.goto(`${APP}/historico`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('main article')
  }
  const state = () => page.evaluate(() => ({
    titles: [...document.querySelectorAll('main article h4')].map((h) => h.textContent.trim()).sort(),
    cards: document.querySelectorAll('main article').length,
    pressed: [...document.querySelectorAll('[role="group"][aria-label="Período"] button')]
      .filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent.trim()),
    chips: [...document.querySelectorAll('[role="group"][aria-label="Período"] button')].map((b) => b.textContent.trim()),
    frequency: document.querySelector('select[aria-label="Frequência"]')?.value ?? null,
    // a mensagem da lista vazia (o texto diz os filtros ativos: ver emptyPhrase)
    emptyText: [...document.querySelectorAll('main p')].map((p) => p.textContent.trim()).find((t) => /^Nenhum(a execução| registro)/.test(t)) ?? null,
    empty: [...document.querySelectorAll('main p')].some((p) => /^Nenhum(a execução| registro)/.test(p.textContent.trim())),
    where: location.pathname + location.search,
  }))
  const pickPeriod = async (label) => {
    await page.evaluate((text) => {
      [...document.querySelectorAll('[role="group"][aria-label="Período"] button')].find((b) => b.textContent.trim() === text).click()
    }, label)
    await pause(60)
  }
  const pickFrequency = async (value) => {
    await page.select('select[aria-label="Frequência"]', value)
    await pause(60)
  }

  const KEY = 'studyflow:historico-filtros'
  const stored = () => page.evaluate((k) => localStorage.getItem(k), KEY)
  const storedObj = async () => { const raw = await stored(); try { return JSON.parse(raw) } catch { return raw } }
  const setStored = (value) => page.evaluate((k, v) => (v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v)), KEY, value)
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(String(error)))
  // Fotografa o que os controles mostram a CADA mudança da página: o padrão não pode aparecer antes do lembrado
  await page.evaluateOnNewDocument(() => {
    window.__seen = []
    new MutationObserver(() => {
      const g = document.querySelector('[role="group"][aria-label="Período"]')
      if (!g) return
      window.__seen.push([...g.querySelectorAll('button[aria-pressed="true"]')].map((b) => b.textContent.trim()).join('+') + '/' + (document.querySelector('select[aria-label="Frequência"]')?.value ?? '?'))
    }).observe(document, { childList: true, subtree: true, attributes: true })
    // sessionStorage guarda a chave de "bloquear o localStorage" (assim ela sobrevive à navegação)
    if (sessionStorage.getItem('__blockLS')) {
      const fail = () => { throw new DOMException('bloqueado', 'SecurityError') }
      const { getItem, setItem, removeItem } = Storage.prototype
      Storage.prototype.getItem = function (k) { return this === localStorage ? fail() : getItem.call(this, k) }
      Storage.prototype.setItem = function (k, v) { return this === localStorage ? fail() : setItem.call(this, k, v) }
      Storage.prototype.removeItem = function (k) { return this === localStorage ? fail() : removeItem.call(this, k) }
    }
  })
  const seen = async () => [...new Set(await page.evaluate(() => window.__seen))]
  // O marcador do seletor de Frequência: fundo e cor do texto do que se vê (o <span> que envolve o <select>)
  const marker = () => page.evaluate(() => {
    const el = document.querySelector('select[aria-label="Frequência"]').parentElement
    const cs = getComputedStyle(el)
    const chip = [...document.querySelectorAll('[role="group"][aria-label="Período"] button[aria-pressed="true"]')][0]
    const cc = chip ? getComputedStyle(chip) : null
    return { bg: cs.backgroundColor, color: cs.color, radius: cs.borderTopLeftRadius, chipBg: cc?.backgroundColor ?? null, chipColor: cc?.color ?? null }
  })

  // ---------- 1. estado inicial
  await open()
  check('B1: só abrir o Histórico não grava nada na memória', (await stored()) === null, String(await stored()))
  let s = await state()
  check('os 5 chips de Período, na ordem', s.chips.join('|') === 'Tudo|Hoje|7 dias|Este mês|Este ano', s.chips.join('|'))
  check('estado inicial: "Tudo" marcado e só ele', s.pressed.join('|') === 'Tudo', s.pressed.join('|'))
  check('estado inicial: Frequência "Todas"', s.frequency === 'all', s.frequency)
  check('estado inicial: todos os registros concluídos, e só eles', s.titles.join('|') === expectedTitles('all', 'all').join('|'), s.titles.join('|'))
  check('o registro aberto não aparece', !s.titles.includes('hf aberto'))
  check('estado inicial: URL sem query', s.where === '/historico', s.where)
  check('as bordas dos dados de teste existem (hoje, 7 dias e mês têm menos que tudo)',
    expectedTitles('today', 'all').length < expectedTitles('7d', 'all').length && expectedTitles('7d', 'all').length < RECORDS.length)

  // ---------- 2. 5 períodos × 5 frequências
  let combos = 0
  const wrong = []
  const emptyWrong = []
  for (const [label, period] of PERIODS) {
    await pickPeriod(label)
    for (const frequency of FREQUENCIES) {
      await pickFrequency(frequency)
      const now = await state()
      const want = expectedTitles(period, frequency)
      combos++
      if (now.titles.join('|') !== want.join('|')) wrong.push(`${label}+${frequency}: ${now.titles.join(',')} ≠ ${want.join(',')}`)
      if (now.empty !== (want.length === 0)) emptyWrong.push(`${label}+${frequency}: mensagem ${now.empty}, esperado ${want.length === 0}`)
      if (want.length === 0 && now.emptyText !== emptyPhrase(period, frequency)) emptyWrong.push(`${label}+${frequency}: texto "${now.emptyText}", esperado "${emptyPhrase(period, frequency)}"`)
      if (now.pressed.join('|') !== label || now.frequency !== frequency) wrong.push(`${label}+${frequency}: marcas ${now.pressed} / ${now.frequency}`)
    }
  }
  check('as 25 combinações de Período × Frequência percorridas', combos === 25, `${combos}`)
  check('cada combinação mostra exatamente os registros esperados (e as marcas dos controles acompanham)', wrong.length === 0, wrong.slice(0, 3).join(' || '))
  check('a mensagem de lista vazia aparece quando não há registro, e só então, e diz os filtros ativos com a gramática certa', emptyWrong.length === 0, emptyWrong.slice(0, 3).join(' || '))
  const emptyCombos = PERIODS.flatMap(([, period]) => FREQUENCIES.filter((f) => expectedTitles(period, f).length === 0).map((f) => `${period}+${f}`))
  check('pelo menos uma combinação vazia e uma cheia foram exercitadas', emptyCombos.length > 0 && emptyCombos.length < 25, emptyCombos.join(','))

  // ---------- 3. a Frequência filtra pelo snapshot, não pela frequência atual da tarefa
  const currentFrequency = tasks.find((t) => t.id === template.taskId)?.frequency
  const snapshots = new Set(RECORDS.map((r) => r.frequency))
  check('a tarefa do molde tem UMA frequência atual, e os registros têm 4 snapshots diferentes (o filtro só passa pelo snapshot)',
    currentFrequency !== undefined && snapshots.size === 4 && [...snapshots].some((f) => f !== currentFrequency))
  await pickPeriod('Tudo')
  await pickFrequency('weekly')
  s = await state()
  check('Frequência "Semanal" mostra os dois registros com snapshot semanal, mesmo com a tarefa em outra frequência', s.titles.join('|') === ['hf 200 dias', 'hf ontem 23:30'].join('|'), s.titles.join('|'))

  // ---------- 4. a URL não muda com os filtros; o escolhido é lembrado (B1)
  check('depois de mexer nos filtros, a URL continua sem query', (await state()).where === '/historico')
  await pickPeriod('7 dias')
  await pickFrequency('weekly')
  check('a memória guarda Período e Frequência (e só eles)', JSON.stringify(await storedObj()) === JSON.stringify({ period: '7d', frequency: 'weekly' }), await stored())
  const want7w = expectedTitles('7d', 'weekly').join('|')
  await page.evaluate(() => [...document.querySelectorAll('nav a')].find((a) => a.textContent.trim() === 'Lista').click())
  await pause(300)
  await page.evaluate(() => [...document.querySelectorAll('nav a')].find((a) => a.textContent.trim() === 'Histórico').click())
  await page.waitForSelector('main article')
  s = await state()
  check('voltar ao Histórico pela aba: "7 dias" e "Semanal" continuam, com os registros esperados', s.pressed.join('|') === '7 dias' && s.frequency === 'weekly' && s.titles.join('|') === want7w, `${s.pressed} / ${s.frequency} / ${s.titles}`)
  check('voltar pela aba não mexe na URL', s.where === '/historico', s.where)
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('main article')
  s = await state()
  check('recarregar a página: "7 dias" e "Semanal" continuam', s.pressed.join('|') === '7 dias' && s.frequency === 'weekly' && s.titles.join('|') === want7w, `${s.pressed} / ${s.frequency}`)
  check('o 1º quadro já sai com o lembrado: nenhum instante mostrou o padrão (Tudo / Todas)', (await seen()).join(',') === '7 dias/weekly', (await seen()).join(','))

  // A URL manda: o ?dia= vale sobre o Período lembrado, a Frequência lembrada continua, e nada é gravado
  const before = await stored()
  await page.goto(`${APP}/historico?dia=${todayKey}`, { waitUntil: 'networkidle0' })
  await pause(300)
  s = await page.evaluate(() => ({
    pressed: [...document.querySelectorAll('[role="group"][aria-label="Período"] button')].filter((b) => b.getAttribute('aria-pressed') === 'true').length,
    frequency: document.querySelector('select[aria-label="Frequência"]').value,
    dayRow: !!document.querySelector('button[aria-label="Limpar filtro do dia"]'),
    titles: [...document.querySelectorAll('main article h4')].map((h) => h.textContent.trim()).sort().join('|'),
  }))
  check('?dia= com memória: nenhum chip de Período marcado, Frequência lembrada, linha do dia aparece', s.pressed === 0 && s.frequency === 'weekly' && s.dayRow, JSON.stringify(s))
  check('?dia= com memória: só o que é do dia e da Frequência lembrada', s.titles === RECORDS.filter((r) => r.day === todayKey && r.frequency === 'weekly').map((r) => r.title).sort().join('|'), s.titles)
  check('?dia= não grava nada (a memória fica como estava)', (await stored()) === before, `${before} → ${await stored()}`)
  await page.evaluate(() => document.querySelector('button[aria-label="Limpar filtro do dia"]').click())
  await pause(200)
  s = await state()
  check('Limpar só tira o dia: o Período lembrado ("7 dias") volta a valer', s.pressed.join('|') === '7 dias' && s.where === '/historico', `${s.pressed} ${s.where}`)
  check('Limpar não grava nada', (await stored()) === before, `${before} → ${await stored()}`)
  await page.goto(`${APP}/historico?dia=${todayKey}`, { waitUntil: 'networkidle0' })
  await pause(300)
  await pickPeriod('Tudo')
  s = await state()
  check('chip "Tudo" com ?dia= tira o dia e marca Tudo', s.pressed.join('|') === 'Tudo' && s.where === '/historico', `${s.pressed} ${s.where}`)
  check('o chip "Tudo" é lembrado (Período volta ao padrão na memória, Frequência fica)', JSON.stringify(await storedObj()) === JSON.stringify({ period: 'all', frequency: 'weekly' }), await stored())
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('main article')
  s = await state()
  check('depois de "Tudo", recarregar mostra Tudo e a Frequência lembrada', s.pressed.join('|') === 'Tudo' && s.frequency === 'weekly', `${s.pressed} / ${s.frequency}`)

  // Memória com lixo ou com valor que deixou de existir: ignorado, campo a campo
  for (const [name, raw, period, frequency] of [
    ['período que não existe mais', JSON.stringify({ period: '30d', frequency: 'weekly' }), 'Tudo', 'weekly'],
    ['frequência inventada', JSON.stringify({ period: 'today', frequency: 'yearly' }), 'Hoje', 'all'],
    ['JSON quebrado', '{period', 'Tudo', 'all'],
    ['só um número', '42', 'Tudo', 'all'],
  ]) {
    await setStored(raw)
    await page.reload({ waitUntil: 'networkidle0' })
    await page.waitForSelector('main article')
    s = await state()
    check(`memória com lixo (${name}): ${period} e ${frequency}, sem erro na tela`, s.pressed.join('|') === period && s.frequency === frequency && pageErrors.length === 0, `${s.pressed} / ${s.frequency} / ${pageErrors}`)
  }

  // localStorage que lança erro: o filtro funciona na sessão, só não persiste, e nada quebra
  await page.evaluate(() => sessionStorage.setItem('__blockLS', '1'))
  const consoleErrors = []
  const onConsole = (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()) }
  page.on('console', onConsole)
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('main article')
  s = await state()
  check('localStorage bloqueado: abre no padrão (Tudo, Todas) com todos os registros', s.pressed.join('|') === 'Tudo' && s.frequency === 'all' && s.titles.join('|') === expectedTitles('all', 'all').join('|'), `${s.pressed} / ${s.frequency}`)
  await pickPeriod('Hoje')
  await pickFrequency('daily')
  s = await state()
  check('localStorage bloqueado: os filtros continuam funcionando na sessão', s.pressed.join('|') === 'Hoje' && s.frequency === 'daily' && s.titles.join('|') === expectedTitles('today', 'daily').join('|'), `${s.pressed} / ${s.frequency} / ${s.titles}`)
  check('localStorage bloqueado: nenhum erro de página nem de console', pageErrors.length === 0 && consoleErrors.length === 0, `${pageErrors} ${consoleErrors}`)
  page.off('console', onConsole)
  await page.evaluate(() => sessionStorage.removeItem('__blockLS'))
  await page.reload({ waitUntil: 'networkidle0' }) // a página atual ainda está com o bloqueio
  await setStored(null)

  // O marcador da Frequência: chip ativo quando ≠ Todas, parado (sem fundo) com Todas
  await open()
  const marks = []
  for (const frequency of FREQUENCIES) {
    await pickFrequency(frequency)
    await pickPeriod('Tudo')
    const m = await marker()
    const active = frequency !== 'all'
    const isChip = m.bg === m.chipBg && m.color === m.chipColor && m.radius !== '0px'
    const isIdle = m.bg === 'rgba(0, 0, 0, 0)'
    if (active ? !isChip : !isIdle) marks.push(`${frequency}: ${JSON.stringify(m)}`)
  }
  check('seletor de Frequência: marcado como chip ativo (mesmo fundo e cor do chip marcado) com ≠ Todas, e sem marca com Todas', marks.length === 0, marks.slice(0, 2).join(' || '))

  // "Ver tudo": só na lista vazia com filtro, devolve os padrões e grava
  await open()
  await pickPeriod('Hoje')
  await pickFrequency('monthly')
  const verTudo = () => page.evaluate(() => {
    const b = [...document.querySelectorAll('main button')].find((x) => x.textContent.trim() === 'Ver tudo')
    return b ? { h: Math.round(b.getBoundingClientRect().height) } : null
  })
  s = await state()
  const vt = await verTudo()
  check('lista vazia com filtro: aparece a mensagem e o botão "Ver tudo" de pelo menos 44 px', s.empty && vt !== null && vt.h >= 44, JSON.stringify({ empty: s.empty, vt }))
  await pickPeriod('7 dias')
  await pickFrequency('all')
  check('lista com registros: o botão "Ver tudo" não existe', (await verTudo()) === null)
  await pickPeriod('Hoje')
  await pickFrequency('monthly')
  await page.evaluate(() => [...document.querySelectorAll('main button')].find((x) => x.textContent.trim() === 'Ver tudo').click())
  await pause(200)
  s = await state()
  check('"Ver tudo": Tudo e Todas, todos os registros, mensagem e botão somem', s.pressed.join('|') === 'Tudo' && s.frequency === 'all' && s.titles.join('|') === expectedTitles('all', 'all').join('|') && !s.empty && (await verTudo()) === null, `${s.pressed} / ${s.frequency} / ${s.empty}`)
  check('"Ver tudo" grava os padrões', JSON.stringify(await storedObj()) === JSON.stringify({ period: 'all', frequency: 'all' }), await stored())
  check('"Ver tudo": o foco vai ao chip "Tudo"', await page.evaluate(() => document.activeElement?.textContent?.trim() === 'Tudo'), await page.evaluate(() => document.activeElement?.textContent))
  // com dia sem registro
  const emptyDayKey = addDays(todayKey, -3)
  await page.goto(`${APP}/historico?dia=${emptyDayKey}`, { waitUntil: 'networkidle0' })
  await pause(300)
  check('dia sem registro: a mensagem do dia traz o botão "Ver tudo"', (await verTudo()) !== null)
  check('dia sem registro: a frase é "Nenhum registro em <dia>.", sem Frequência nem Período', /^Nenhum registro em [^,]+, [^.]+\.$/.test((await state()).emptyText ?? '') && !(await state()).emptyText.includes('frequência'), (await state()).emptyText)
  await page.evaluate(() => [...document.querySelectorAll('main button')].find((x) => x.textContent.trim() === 'Ver tudo').click())
  await pause(200)
  s = await state()
  check('"Ver tudo" com um dia: tira o ?dia= e mostra tudo', s.where === '/historico' && s.pressed.join('|') === 'Tudo' && s.titles.join('|') === expectedTitles('all', 'all').join('|'), `${s.where} ${s.pressed}`)
  // com tags (filtro de tags): os registros de teste não têm tag, então qualquer tag real esvazia a lista
  const anyTag = (await (await apiFetch(`${API}/tags`)).json())[0]
  if (!anyTag) throw new Error('sem tag no banco (o seed tem)')
  await page.goto(`${APP}/historico?tags=${anyTag.id}`, { waitUntil: 'networkidle0' })
  await pause(300)
  s = await state()
  check('só com tags: lista vazia traz o botão "Ver tudo"', s.empty && (await verTudo()) !== null, `${s.emptyText}`)
  await page.evaluate(() => [...document.querySelectorAll('main button')].find((x) => x.textContent.trim() === 'Ver tudo').click())
  await pause(200)
  s = await state()
  check('"Ver tudo" com tags: tira o ?tags= e mostra tudo', s.where === '/historico' && s.titles.join('|') === expectedTitles('all', 'all').join('|'), s.where)
  // com obras: os registros de teste não têm obra, então qualquer obra real esvazia a lista
  const anyWork = (await (await apiFetch(`${API}/works`)).json())[0]
  if (!anyWork) throw new Error('sem obra no banco (o seed tem)')
  await page.goto(`${APP}/historico?obras=${anyWork.id}`, { waitUntil: 'networkidle0' })
  await pause(300)
  s = await state()
  check('só com obras: lista vazia traz o botão "Ver tudo"', s.empty && (await verTudo()) !== null, `${s.emptyText}`)
  await page.evaluate(() => [...document.querySelectorAll('main button')].find((x) => x.textContent.trim() === 'Ver tudo').click())
  await pause(200)
  s = await state()
  check('"Ver tudo" com obras: tira o ?obras= e mostra tudo', s.where === '/historico' && s.titles.join('|') === expectedTitles('all', 'all').join('|'), s.where)
  check('tags e obras não entram na memória do B1 (só Período e Frequência)', JSON.stringify(Object.keys((await storedObj()) ?? {}).sort()) === JSON.stringify(['frequency', 'period']), await stored())
  await setStored(null)

  // ---------- 5. mensagem com a lista toda vazia
  bodies['/api/executions'] = []
  await page.goto(`${APP}/historico`, { waitUntil: 'networkidle0' })
  await pause(300)
  s = await state()
  check('sem nenhum registro, a mensagem de lista vazia aparece e não há cartões', s.empty && s.cards === 0, JSON.stringify({ empty: s.empty, cards: s.cards }))
  check('sem registro e sem filtro: não há botão "Ver tudo" (não resolveria nada)', (await verTudo()) === null)
  check('sem registro e sem filtro: a frase de sempre', s.emptyText === 'Nenhuma execução encontrada com esses filtros.', s.emptyText)
  await setStored(JSON.stringify({ period: 'all', frequency: 'weekly' }))
  await page.reload({ waitUntil: 'networkidle0' })
  await pause(300)
  check('sem registro e com uma Frequência lembrada: o botão "Ver tudo" aparece', (await verTudo()) !== null)
  check('sem registro e com uma Frequência lembrada: a frase diz a Frequência', (await state()).emptyText === 'Nenhum registro com frequência semanal.', (await state()).emptyText)

  check('nada foi gravado (todo pedido que não é de leitura foi abortado, e nenhum saiu)', writes.length === 0, writes.join(' | '))
} finally {
  await browser?.close().catch(() => {})
}

const ok = results.filter(Boolean).length
console.log(`\n${ok} de ${results.length}`)
process.exitCode = ok === results.length ? 0 : 1
