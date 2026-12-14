// Painel, seção "Seleções" (passo 6, fase 4): o tempo de cada seleção por opção, contado por sessão. Dados próprios
// (semana de 02/06/2025, tests/selecoes-tempo-dados.mjs, com a conta à mão lá) inseridos pelo banco e apagados no
// fim, com a conferência por prefixo e pelas contagens totais. Confere: lugar da seção (entre Medidas e Comparar
// tags), textos (introdução, "Vale em…", "(nenhuma)", arquivada, aviso só na múltipla, "Com alguma opção"),
// linhas e %, barra empilhada na única e barras horizontais na múltipla (rótulos acessíveis), a cor da bolinha =
// a do segmento/barra na mesma ordem, a tela = a API, o pedido (período e fuso), o Tempo sem mudança, que ?contexto=
// e ?tags= não refazem o pedido, carregando, vazio, falha própria (o Tempo segue) e Tentar de novo. Também o
// rótulo acessível das barras da Comparar tags (a mutação do rótulo sobrevivia a todas as baterias).
import pg from 'pg'
import { API, APP, CHROME } from '../config.mjs'
import { apiFetch, launch } from '../sessao.mjs'
import { cleanSelecoesTempo, counts, EMPTY_WEEK, leftovers, NORMAL, seedSelecoesTempo, WEEK } from '../selecoes-tempo-dados.mjs'

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL ausente: rode com --env-file=backend/.env (os dados são inseridos pelo banco)')
  process.exit(2)
}
const FUSO = 'America/Sao_Paulo'
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
if (Object.values(await leftovers(pool)).some((n) => n > 0)) await cleanSelecoesTempo(pool) // rodada interrompida
const before = await counts(pool)

const { root, sub, single, multiple } = NORMAL
const EXPECTED = [
  {
    title: multiple, kind: 'multipla', scope: `Vale em ${root} › ${sub} · 1h45`,
    rows: [['escuta', '1h00', '57%'], ['leitura', '1h00', '57%'], ['escrita', '30min', '29%'], ['(nenhuma)', '15min', '14%']],
    caption: `Tempo dedicado por opção em ${multiple}`,
    chart: `Barras do tempo por opção em ${multiple} (os números estão na tabela abaixo)`,
    marks: 4, warning: true, chosen: 'Com alguma opção (cada sessão conta uma vez): 1h30',
  },
  {
    title: single, kind: 'unica', scope: 'Vale em todos os contextos · 2h30',
    rows: [['calmo', '1h00', '40%'], ['misto (arquivada)', '45min', '30%'], ['intenso', '30min', '20%'], ['(nenhuma)', '15min', '10%']],
    caption: `Tempo dedicado por opção em ${single}`,
    chart: `Barra do tempo por opção em ${single} (os números estão na tabela abaixo)`,
    marks: 4, warning: false, chosen: null,
  },
]
const WARNING = 'Uma sessão com mais de uma opção conta em cada uma: a soma pode passar de 100%.'
const INTRO = 'Tempo dedicado por sessão: vale a escolha da sessão ou, sem escolha própria, a do registro.'

let browser
try {
  await seedSelecoesTempo(pool)
  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.emulateTimezone(FUSO)
  await page.setViewport({ width: 390, height: 900 })
  const requests = []
  let hold = false
  let fail = false
  let empty = false
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    const url = new URL(req.url())
    const mine = req.url().startsWith(`${API}/dashboard/tempo-por-selecao`)
    if (req.url().startsWith(`${API}/dashboard/`)) requests.push(url)
    const headers = { 'Access-Control-Allow-Origin': '*' }
    if (mine && fail) return req.respond({ status: 500, contentType: 'application/json', headers, body: '{"error":"x"}' })
    if (mine && empty) return req.respond({ status: 200, contentType: 'application/json', headers, body: '{"items":[]}' })
    if (mine && hold) return setTimeout(() => req.continue(), 1500)
    req.continue()
  })
  const mineRequests = () => requests.filter((u) => u.pathname.endsWith('/dashboard/tempo-por-selecao'))

  const read = () => page.evaluate(() => {
    const section = document.querySelector('section[aria-label="Seleções"]')
    if (!section) return null
    const color = (el) => getComputedStyle(el).backgroundColor
    const blocks = [...section.querySelectorAll('[data-selection-time]')].map((div) => {
      const table = div.querySelector('table')
      const chart = div.querySelector('[role="img"]')
      const ps = [...div.querySelectorAll(':scope > p')].map((p) => p.textContent.replace(/\s+/g, ' ').trim())
      return {
        title: div.querySelector(':scope > h3')?.textContent.trim(),
        kind: div.dataset.selectionTime,
        scope: ps[0],
        rows: table ? [...table.querySelectorAll('tbody tr')].map((tr) => [tr.children[0].textContent.trim(), tr.children[1].querySelector('span.block').textContent.trim(), tr.children[1].querySelector('span.block + span.block')?.textContent.trim()]) : null,
        dots: table ? [...table.querySelectorAll('tbody tr span[aria-hidden="true"]')].map(color) : [],
        head: table?.querySelector('thead th')?.textContent.trim(),
        caption: table?.querySelector('caption')?.textContent.trim() ?? null,
        chart: chart?.getAttribute('aria-label') ?? null,
        // Única: os segmentos (filhos diretos); múltipla: a barra colorida de cada linha
        marks: chart ? (div.dataset.selectionTime === 'unica' ? [...chart.children].map(color) : [...chart.children].map((row) => color(row.querySelector('[style]')))) : [],
        barNames: div.dataset.selectionTime === 'multipla' && chart ? [...chart.children].map((row) => row.children[0].textContent.trim()) : [],
        warning: ps.includes('Uma sessão com mais de uma opção conta em cada uma: a soma pode passar de 100%.'),
        chosen: ps.find((p) => p.startsWith('Com alguma opção')) ?? null,
      }
    })
    return {
      text: section.textContent.replace(/\s+/g, ' ').trim(),
      h2: section.querySelector('h2')?.textContent.trim(),
      intro: section.querySelector(':scope > p')?.textContent.trim(),
      blocks,
      alert: section.querySelector('[role="alert"]')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
      url: location.pathname + location.search,
      timeText: document.querySelector('section[aria-label="Tempo"]')?.textContent.replace(/\s+/g, ' ').trim() ?? '',
      total: document.querySelector('section[aria-label="Tempo"] dd')?.textContent.trim() ?? null,
    }
  })
  const settle = async () => {
    for (let i = 0; i < 60; i++) {
      const s = await read()
      if (s && !s.text.includes('Carregando') && !s.timeText.includes('Carregando')) return s
      await pause(100)
    }
    return read()
  }
  const open = async (path) => {
    await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
    return settle()
  }
  const week = `/painel?periodo=semana&inicio=${WEEK}`

  // ---- lugar, título, introdução
  let s = await open(week)
  check('seção com h2 "Seleções" e a introdução confirmada', s?.h2 === 'Seleções' && s.intro === INTRO, `${s?.h2} | ${s?.intro}`)
  const order = await page.evaluate(() => [...document.querySelectorAll('section[aria-label]')].map((el) => el.getAttribute('aria-label')).filter((l) => ['Tempo', 'Medidas', 'Seleções', 'Comparar tags'].includes(l)))
  check('a seção fica entre "Medidas" e "Comparar tags"', JSON.stringify(order) === JSON.stringify(['Tempo', 'Medidas', 'Seleções', 'Comparar tags']), JSON.stringify(order))
  check('nada na seção diz "registros"', !/registros/.test(s.text), s.text)

  // ---- os blocos, contra a conta à mão
  check('2 blocos, pelo nome (a múltipla "TS Habilidade" antes da única "TS Ritmo")', s.blocks.length === 2 && s.blocks[0].title === multiple && s.blocks[1].title === single, JSON.stringify(s.blocks.map((b) => b.title)))
  for (const [i, want] of EXPECTED.entries()) {
    const got = s.blocks[i] ?? {}
    const label = want.kind === 'unica' ? 'única' : 'múltipla'
    check(`${label}: linha de escopo "${want.scope}"`, got.scope === want.scope, got.scope)
    check(`${label}: linhas (nome, tempo, %) com "(nenhuma)" na ordem do tempo${want.kind === 'unica' ? ' e a arquivada marcada' : ' e % sobre a base'}`,
      JSON.stringify(got.rows) === JSON.stringify(want.rows), JSON.stringify(got.rows))
    check(`${label}: coluna "Opção" e legenda "${want.caption}"`, got.head === 'Opção' && got.caption === want.caption, `${got.head} | ${got.caption}`)
    check(`${label}: ${want.kind === 'unica' ? 'barra empilhada' : 'barras horizontais'} com o rótulo acessível`, got.chart === want.chart, got.chart)
    check(`${label}: ${want.marks} marcas no gráfico, na cor da bolinha da mesma linha`, got.marks?.length === want.marks && JSON.stringify(got.marks) === JSON.stringify(got.dots), `${JSON.stringify(got.marks)} vs ${JSON.stringify(got.dots)}`)
    check(`${label}: ${want.warning ? 'com' : 'sem'} o aviso dos 100%`, got.warning === want.warning, String(got.warning))
    check(`${label}: ${want.chosen ? '"Com alguma opção" com o tempo de cada sessão uma vez' : 'sem a linha "Com alguma opção"'}`, got.chosen === want.chosen, String(got.chosen))
  }
  check('múltipla: os nomes das barras = os da tabela, na mesma ordem', JSON.stringify(s.blocks[0]?.barNames) === JSON.stringify(EXPECTED[0].rows.map((r) => r[0])), JSON.stringify(s.blocks[0]?.barNames))
  check('única: cada segmento tem largura proporcional ao tempo (60:45:30:15)', await page.evaluate(() => {
    const bar = document.querySelectorAll('section[aria-label="Seleções"] [data-selection-time="unica"] [role="img"]')[0]
    const w = [...bar.children].map((c) => c.getBoundingClientRect().width)
    const total = w.reduce((a, b) => a + b, 0)
    return w.length === 4 && [60, 45, 30, 15].every((m, i) => Math.abs(w[i] / total - m / 150) < 0.02)
  }))
  check('as cores das 4 linhas são as 4 primeiras da paleta (categoria-1 a 4), na ordem', await page.evaluate(() => {
    const probe = document.createElement('span'); document.body.append(probe)
    const palette = ['1', '2', '3', '4'].map((n) => { probe.style.backgroundColor = `var(--categoria-${n})`; return getComputedStyle(probe).backgroundColor })
    probe.remove()
    return [...document.querySelectorAll('section[aria-label="Seleções"] [data-selection-time]')].every((div) =>
      JSON.stringify([...div.querySelectorAll('tbody tr span[aria-hidden="true"]')].map((d) => getComputedStyle(d).backgroundColor)) === JSON.stringify(palette))
  }))

  // ---- a tela = a API, o pedido, o Tempo
  const q = new URLSearchParams({ de: new Date(`${WEEK}T00:00:00-03:00`).toISOString(), ate: new Date('2025-06-09T00:00:00-03:00').toISOString(), fuso: FUSO })
  const api = await (await apiFetch(`${API}/dashboard/tempo-por-selecao?${q}`)).json()
  const minutes = (sec) => { const m = Math.round(sec / 60); return m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : `${m}min` }
  check('tela = API: os tempos de cada linha, na ordem da API', JSON.stringify(api.items.map((i) => i.options.map((o) => minutes(o.seconds)))) === JSON.stringify(s.blocks.map((b) => b.rows.map((r) => r[1]))), JSON.stringify(api.items))
  const mine = mineRequests().at(-1)
  check('o pedido leva o período e o fuso do Tempo, sem tag', mine?.searchParams.get('de') === '2025-06-02T03:00:00.000Z' && mine.searchParams.get('ate') === '2025-06-09T03:00:00.000Z' && mine.searchParams.get('fuso') === FUSO && !mine.searchParams.has('tag'), String(mine))
  check('o Tempo da semana continua 2h30 (a seção não muda o total)', s.total === '2h30', String(s.total))

  // ---- ?contexto= e ?tags= não refazem o pedido (seção global)
  const tags = await (await apiFetch(`${API}/tags`)).json()
  const rootTag = tags.find((t) => t.level === 1 && t.name === root)
  const sent = mineRequests().length
  for (const query of [`&contexto=${rootTag.id}`, `&tags=${rootTag.id}`, `&contexto=${rootTag.id}&tags=${rootTag.id}`]) {
    await page.evaluate((url) => { history.pushState({}, '', url); window.dispatchEvent(new PopStateEvent('popstate')) }, `${week}${query}`)
    await pause(900)
  }
  s = await read()
  check('contexto e tags na URL: nenhum pedido novo de seleções, blocos iguais', mineRequests().length === sent && JSON.stringify(s.blocks.map((b) => b.rows)) === JSON.stringify(EXPECTED.map((b) => b.rows)), `${mineRequests().length - sent} novos`)
  // Abrir o contexto pela tabela do Tempo (o clique de verdade)
  await open(week)
  const sent2 = mineRequests().length
  await page.evaluate((name) => [...document.querySelectorAll('section[aria-label="Tempo"] tbody button')].find((b) => b.textContent.trim() === name).click(), root)
  for (let i = 0; i < 30 && !(await page.evaluate(() => location.search.includes('contexto='))); i++) await pause(50)
  await pause(900)
  check('abrir o contexto pela tabela do Tempo não refaz o pedido', (await page.evaluate(() => location.search.includes('contexto='))) && mineRequests().length === sent2, `${mineRequests().length - sent2} novos`)

  // ---- vazio (de verdade e pela resposta vazia)
  s = await open(`/painel?periodo=semana&inicio=${EMPTY_WEEK}`)
  check('semana sem sessão: "Nenhuma seleção escolhida nesta semana."', s.text.includes('Nenhuma seleção escolhida nesta semana.') && s.blocks.length === 0, s.text)
  empty = true
  s = await open(`/painel?periodo=dia&inicio=2025-06-03`)
  check('resposta vazia num dia: "Nenhuma seleção escolhida neste dia."', s.text.includes('Nenhuma seleção escolhida neste dia.') && s.blocks.length === 0, s.text)
  empty = false
  s = await open(`/painel?periodo=dia&inicio=2025-06-04`)
  check('dia 04/06: só a única (R2, misto 45min, 100%); a múltipla não vale nele', s.blocks.length === 1 && JSON.stringify(s.blocks[0].rows) === JSON.stringify([['misto (arquivada)', '45min', '100%']]), JSON.stringify(s.blocks))

  // ---- carregando: só a seção espera, o Tempo já está pronto
  hold = true
  await page.goto(`${APP}${week}`, { waitUntil: 'domcontentloaded' })
  let loading = null
  for (let i = 0; i < 40; i++) {
    const r = await read()
    if (r && r.text.includes('Carregando…') && r.total === '2h30') { loading = r; break }
    await pause(50)
  }
  check('carregando: "Carregando…" na seção, com o Tempo já pronto', loading !== null, JSON.stringify(await read()))
  hold = false
  s = await settle()
  check('depois da espera os 2 blocos aparecem', s.blocks.length === 2, s.text)

  // ---- falha só na seção: o Tempo segue; Tentar de novo carrega
  fail = true
  s = await open(week)
  check('falha: alerta próprio com "Não foi possível carregar as seleções." e "Tentar de novo"', s.alert?.includes('Não foi possível carregar as seleções.') && s.alert.includes('Tentar de novo'), String(s.alert))
  check('falha: o Tempo continua (2h30, sem alerta)', s.total === '2h30' && !s.timeText.includes('Não foi possível'), `${s.total} | ${s.timeText}`)
  fail = false
  const retry = mineRequests().length
  await page.evaluate(() => [...document.querySelector('section[aria-label="Seleções"]').querySelectorAll('button')].find((b) => b.textContent.trim() === 'Tentar de novo').click())
  for (let i = 0; i < 40 && mineRequests().length === retry; i++) await pause(50)
  s = await settle()
  check('Tentar de novo refaz o pedido e mostra os blocos', mineRequests().length === retry + 1 && s.blocks.length === 2 && s.alert === null, s.text)

  // ---- o rótulo acessível das barras da Comparar tags
  await open(`${week}&tags=${rootTag.id}`)
  const compareLabel = await page.evaluate(() => document.querySelector('section[aria-label="Comparar tags"] [role="img"]')?.getAttribute('aria-label'))
  check('Comparar tags: as barras têm o rótulo "Barras do tempo por tag escolhida (os números estão na tabela abaixo)"', compareLabel === 'Barras do tempo por tag escolhida (os números estão na tabela abaixo)', String(compareLabel))
} catch (err) {
  check('rodou sem erro', false, err.message)
} finally {
  await browser?.close()
  await cleanSelecoesTempo(pool)
  const left = await leftovers(pool)
  check('nenhuma linha com o prefixo dos dados temporários', Object.values(left).every((n) => n === 0), JSON.stringify(left))
  const after = await counts(pool)
  check('as contagens totais das tabelas voltaram ao valor de antes', JSON.stringify(after) === JSON.stringify(before), `${JSON.stringify(before)} -> ${JSON.stringify(after)}`)
  await pool.end()
  const ok = results.filter(Boolean).length
  console.log(`\n${ok} de ${results.length}`)
  process.exitCode = ok === results.length && ok > 0 ? 0 : 1
}
