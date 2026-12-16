// Painel, seção "Dias por tag". Respostas INJETADAS de GET /dashboard/dias-por-tag (e tags inventadas, "ZD …", somadas às
// reais em GET /tags); nada é gravado. Confere: lugar (logo depois do Tempo), textos aprovados, linhas na ordem da API,
// "(arquivada)", o nome do contexto abre o contexto (?contexto=) e a seção passa às subtags dele com o caminho relativo e
// a linha "Em X · N dias · intervalo", SEM refazer o pedido; contexto sem dias; período "Dia" sem a seção e sem pedido;
// o pedido com o mesmo período e fuso do Tempo; carregando, falha com "Tentar de novo", vazio; e, no fim, com a API
// REAL, a tela igual à resposta da rota. Uso: node --env-file=backend/.env tests/telas/dias-tag.mjs
import { API, APP, CHROME } from '../config.mjs'
import { apiFetch, launch } from '../sessao.mjs'

const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const FUSO = 'America/Sao_Paulo'
const WEEK = '2025-06-02'

const realTags = await (await apiFetch(`${API}/tags`)).json()
const template = realTags[0]
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const T = { V: id(701), M: id(702), Al: id(703), R: id(704), I: id(705), E: id(706), X: id(707), Mu: id(708) }
const tag = (tid, name, parentId, level, active = true) => ({ ...template, id: tid, name, parentId, level, active, tracksPhase: false, tracksWorkout: false })
const MINE = [
  tag(T.V, 'ZD Vestibular', null, 1), tag(T.M, 'Matemática', T.V, 2), tag(T.Al, 'Álgebra', T.M, 3), tag(T.R, 'Redação', T.V, 2),
  tag(T.I, 'ZD Idiomas', null, 1), tag(T.E, 'Inglês', T.I, 2), tag(T.X, 'ZD Antiga', null, 1, false), tag(T.Mu, 'ZD Música', null, 1),
]
const item = (tagId, days, firstDay, lastDay, seconds) => ({ tagId, days, firstDay, lastDay, seconds })
// Na ordem da API (dias, tempo, nome)
const ITEMS = [
  item(T.V, 6, '2025-06-02', '2025-06-08', 40000), item(T.M, 5, '2025-06-02', '2025-06-07', 30000), item(T.I, 4, '2025-06-03', '2025-06-08', 20000),
  item(T.Al, 3, '2025-06-04', '2025-06-06', 9000), item(T.E, 2, '2025-05-31', '2025-06-03', 8000), item(T.X, 1, '2025-06-05', '2025-06-05', 600),
]

let browser
try {
  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.emulateTimezone(FUSO)
  await page.setViewport({ width: 390, height: 900 })
  const requests = []
  let mode = 'dados' // 'dados' | 'vazio' | 'falha' | 'segurar' | null (API real)
  const writes = []
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { writes.push(`${req.method()} ${req.url()}`); return req.abort() }
    const url = new URL(req.url())
    if (url.pathname.startsWith('/api/dashboard/')) requests.push(url)
    const json = (body, status = 200) => req.respond({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (mode && url.pathname === '/api/tags') return json([...realTags, ...MINE])
    if (url.pathname === '/api/dashboard/dias-por-tag') {
      if (mode === 'dados') return json({ items: ITEMS })
      if (mode === 'vazio') return json({ items: [] })
      if (mode === 'falha') return json({ error: 'x' }, 500)
      if (mode === 'segurar') return setTimeout(() => json({ items: ITEMS }), 1500)
    }
    req.continue()
  })
  const mine = () => requests.filter((u) => u.pathname === '/api/dashboard/dias-por-tag')

  const read = () => page.evaluate(() => {
    const section = document.querySelector('section[aria-label="Dias por tag"]')
    if (!section) return null
    const table = section.querySelector('table')
    return {
      text: section.textContent.replace(/\s+/g, ' ').trim(),
      h2: section.querySelector('h2')?.textContent.trim(),
      intro: section.querySelector(':scope > p')?.textContent.trim(),
      context: section.querySelector('[data-days-context]')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
      caption: table?.querySelector('caption')?.textContent.trim() ?? null,
      head: table ? [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim()) : [],
      rows: table ? [...table.querySelectorAll('tbody tr')].map((tr) => ({
        name: tr.children[0].textContent.replace(/\s+/g, ' ').trim(),
        opens: !!tr.children[0].querySelector('button'),
        days: tr.children[1].querySelector('span.block')?.textContent.trim(),
        range: tr.children[1].querySelector('span.block + span.block')?.textContent.trim(),
        time: tr.children[2].textContent.trim(),
      })) : [],
      empty: [...section.querySelectorAll('p')].map((p) => p.textContent.trim()).find((t) => t.startsWith('Nenhum dia')) ?? null,
      alert: section.querySelector('[role="alert"]') ? [...section.querySelectorAll('[role="alert"] p, [role="alert"] button')].map((el) => el.textContent.trim()).join(' | ') : null,
      url: location.pathname + location.search,
    }
  })
  const settle = async () => {
    for (let i = 0; i < 60; i++) {
      const s = await read()
      if (s && !s.text.includes('Carregando')) return s
      await pause(100)
    }
    return read()
  }
  const open = async (path) => {
    await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
    return settle()
  }
  const week = `/painel?periodo=semana&inicio=${WEEK}`

  // ---------- lugar e textos
  let s = await open(week)
  check('seção com h2 "Dias por tag" e a introdução aprovada', s?.h2 === 'Dias por tag' && s.intro === 'Dias com estudo em cada tag nesta semana. A tag inclui as subtags.', `${s?.h2} | ${s?.intro}`)
  const order = await page.evaluate(() => [...document.querySelectorAll('section[aria-label]')].map((el) => el.getAttribute('aria-label')).filter((l) => ['Tempo', 'Dias por tag', 'Medidas', 'Seleções', 'Comparar tags'].includes(l)))
  check('a seção fica logo depois do Tempo', JSON.stringify(order) === JSON.stringify(['Tempo', 'Dias por tag', 'Medidas', 'Seleções', 'Comparar tags']), JSON.stringify(order))
  check('tabela "Tag | Dias | Tempo" com o caption aprovado', JSON.stringify(s.head) === '["Tag","Dias","Tempo"]' && s.caption === 'Dias com estudo por tag', `${s.head} | ${s.caption}`)
  // ---------- as linhas, contra a resposta injetada (escritas à mão)
  check('sem contexto: só os contextos, na ordem da API', JSON.stringify(s.rows.map((r) => r.name)) === JSON.stringify(['ZD Vestibular', 'ZD Idiomas', 'ZD Antiga (arquivada)']), JSON.stringify(s.rows.map((r) => r.name)))
  check('dias e intervalo de cada linha', JSON.stringify(s.rows.map((r) => [r.days, r.range])) === JSON.stringify([['6 dias', '2 a 8 jun'], ['4 dias', '3 a 8 jun'], ['1 dia', '5 jun']]), JSON.stringify(s.rows.map((r) => [r.days, r.range])))
  check('o tempo de cada linha', JSON.stringify(s.rows.map((r) => r.time)) === JSON.stringify(['11h07', '5h33', '10min']), JSON.stringify(s.rows.map((r) => r.time)))
  check('os nomes dos contextos abrem o contexto', s.rows.every((r) => r.opens))
  // O Tempo pede o período atual e o anterior (a comparação): o dos dias tem que ser igual ao do período atual
  const key = (u) => `${u.searchParams.get('de')}|${u.searchParams.get('ate')}|${u.searchParams.get('fuso')}`
  const daysKey = mine().length ? key(mine().at(-1)) : null
  const tempoKeys = requests.filter((u) => u.pathname === '/api/dashboard/tempo-por-contexto').map(key)
  check('o pedido usa o mesmo período e fuso do Tempo (o do período atual)', daysKey !== null && tempoKeys.includes(daysKey) && daysKey === '2025-06-02T03:00:00.000Z|2025-06-09T03:00:00.000Z|America/Sao_Paulo', `${daysKey} × ${tempoKeys.join(' ; ')}`)

  // ---------- abrir um contexto: as subtags dele, sem refazer o pedido
  const before = mine().length
  await page.evaluate(() => [...document.querySelectorAll('section[aria-label="Dias por tag"] tbody button')].find((b) => b.textContent.includes('ZD Vestibular')).click())
  await page.waitForFunction(() => location.search.includes('contexto='))
  s = await settle()
  check('tocar no contexto abre o ?contexto= dele', new URL(`http://x${s.url}`).searchParams.get('contexto') === T.V, s.url)
  check('com contexto: a linha "Em X · N dias · intervalo"', s.context === 'Em ZD Vestibular · 6 dias · 2 a 8 jun', s.context)
  check('com contexto: as subtags com o caminho relativo, na ordem da API', JSON.stringify(s.rows.map((r) => r.name)) === JSON.stringify(['Matemática', 'Matemática › Álgebra']), JSON.stringify(s.rows.map((r) => r.name)))
  check('com contexto: as subtags não abrem nada', s.rows.every((r) => !r.opens))
  check('com contexto: o caption cita o contexto', s.caption === 'Dias com estudo por tag em ZD Vestibular', s.caption)
  check('abrir o contexto NÃO refaz o pedido dos dias', mine().length === before, `${before} → ${mine().length}`)
  s = await open(`${week}&contexto=${T.X}`)
  check('contexto com 1 dia e sem subtags: a linha no singular e o vazio do contexto', s.context === 'Em ZD Antiga · 1 dia · 5 jun' && s.empty === 'Nenhum dia com estudo em ZD Antiga nesta semana.' && s.rows.length === 0, `${s.context} | ${s.empty}`)
  s = await open(`${week}&contexto=${T.Mu}`)
  check('contexto sem nenhum dia: só "Em X" e o vazio', s.context === 'Em ZD Música' && s.empty === 'Nenhum dia com estudo em ZD Música nesta semana.', `${s.context} | ${s.empty}`)

  // ---------- período "Dia": sem a seção e sem pedido; mês: o texto do período
  const daysBefore = mine().length
  await page.goto(`${APP}/painel?periodo=dia&inicio=2025-06-03`, { waitUntil: 'networkidle0' })
  await pause(300)
  check('período "Dia": a seção não aparece', (await read()) === null)
  check('período "Dia": nenhum pedido dos dias', mine().length === daysBefore, `${daysBefore} → ${mine().length}`)
  s = await open('/painel?periodo=mes&inicio=2025-06-01')
  check('período "Mês": a introdução diz "neste mês"', s?.intro === 'Dias com estudo em cada tag neste mês. A tag inclui as subtags.', s?.intro)

  // ---------- estados
  mode = 'vazio'
  s = await open(week)
  check('vazio: "Nenhum dia com estudo nesta semana." e sem tabela', s.empty === 'Nenhum dia com estudo nesta semana.' && s.rows.length === 0, s.empty)
  mode = 'segurar'
  await page.goto(`${APP}${week}`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelector('section[aria-label="Dias por tag"]'))
  check('carregando: "Carregando…" enquanto o pedido não volta', (await read())?.text.includes('Carregando…'))
  await settle()
  mode = 'falha'
  s = await open(week)
  check('falha: o cartão com a frase aprovada e "Tentar de novo"', s.alert === 'Não foi possível carregar os dias por tag. | Tentar de novo', s.alert)
  const tempoOk = await page.evaluate(() => !document.querySelector('section[aria-label="Tempo"] [role="alert"]'))
  check('falha: só a seção; o Tempo continua sem erro', tempoOk)
  const beforeRetry = mine().length
  mode = 'dados'
  await page.evaluate(() => [...document.querySelectorAll('section[aria-label="Dias por tag"] button')].find((b) => b.textContent.trim() === 'Tentar de novo').click())
  s = await settle()
  check('"Tentar de novo" refaz o pedido e mostra os dias', mine().length === beforeRetry + 1 && s.rows.length === 3 && !s.alert, `${beforeRetry} → ${mine().length}, ${s.rows.length} linhas`)

  // ---------- com a API REAL: a tela igual à resposta da rota (semana atual, com dados do seed)
  mode = null
  s = await open('/painel?periodo=semana')
  const last = mine().at(-1)
  const api = await (await apiFetch(`${API}/dashboard/dias-por-tag?${last.searchParams}`)).json()
  const byId = new Map(realTags.map((t) => [t.id, t]))
  const want = api.items.filter((i) => byId.get(i.tagId)?.level === 1).map((i) => `${byId.get(i.tagId).name}${byId.get(i.tagId).active ? '' : ' (arquivada)'}|${i.days === 1 ? '1 dia' : `${i.days} dias`}`)
  const got = s.rows.map((r) => `${r.name}|${r.days}`)
  check(`API real: as linhas da tela são os contextos da resposta, na ordem (${want.length})`, want.length > 0 && JSON.stringify(got) === JSON.stringify(want), `${JSON.stringify(got).slice(0, 160)} × ${JSON.stringify(want).slice(0, 160)}`)
  check('nenhuma escrita na API', writes.length === 0, writes.join(' | '))
} catch (error) {
  check(`exceção: ${error.message}`, false)
} finally {
  await browser?.close()
}

const ok = results.filter(Boolean).length
console.log(`\n${ok} de ${results.length}`)
process.exitCode = ok === results.length && ok > 0 ? 0 : 1
