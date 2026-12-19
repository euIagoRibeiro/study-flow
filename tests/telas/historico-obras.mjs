// Histórico: filtro por obra (?obras=). Respostas INJETADAS de GET /executions, /time-entries, /tags e /works (nada é gravado;
// toda escrita é abortada e conta como falha), fuso fixo America/Sao_Paulo. Obras e tags inventadas; o esperado sai das listas
// montadas aqui. Cobre: gatilho e painel (ordem e rótulo do campo Obra do Registrar: em andamento primeiro, as outras pelo
// status com ele no nome; título repetido com o tipo), um painel de cada vez, URL com replace, OU entre obras, E com Tags,
// Frequência, Período e ?dia=, recarregar mantém, id desconhecido ignorado, obra abandonada filtrável, linha "N registros em
// N dias", lista vazia com as obras e "Ver tudo", calendário (marcadores e texto vazio), Escape/Pronto/Limpar, nada no
// localStorage. Em 390 o painel é a folha (modal, o gatilho de Tags fica atrás dela); "um painel de cada vez" e o Escape com o
// foco no gatilho (F0) se conferem em 1280, com o popover. Uso: node --env-file=backend/.env tests/telas/historico-obras.mjs
import { API, APP, CHROME } from '../config.mjs'
import { apiFetch, launch } from '../sessao.mjs'

const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))

const executions = await (await apiFetch(`${API}/executions`)).json()
const template = executions.find((e) => e.completedAt !== null)
const realWork = (await (await apiFetch(`${API}/works`)).json())[0]
if (!template || !realWork) throw new Error('seed sem registro concluído ou sem obra (os moldes das respostas)')

const TZ = 'America/Sao_Paulo'
const todayKey = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())
const addDays = (key, n) => {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

// Tags: ZT Leitura › (Mangá, Anime) são os tipos das obras; ZT Idiomas › Inglês, para combinar com tags
const T = { K: id(301), Mg: id(302), An: id(303), I: id(304), E: id(305) }
const tag = (tid, name, parentId, level) => ({ id: tid, name, parentId, level, active: true, tracksPhase: false, tracksWorkout: false })
const TAGS = [tag(T.K, 'ZT Leitura', null, 1), tag(T.Mg, 'Mangá', T.K, 2), tag(T.An, 'Anime', T.K, 2), tag(T.I, 'ZT Idiomas', null, 1), tag(T.E, 'Inglês', T.I, 2)]
const W = { B: id(401), D: id(402), S1: id(403), S2: id(404), A: id(405), N: id(406) }
const work = (wid, title, status, defaultTagId) => ({ ...realWork, id: wid, title, status, defaultTagId, measureId: null, total: null, url: null, progress: null, records: 0, seconds: 0 })
const WORKS = [
  work(W.B, 'ZT Berserk', 'em_andamento', T.Mg), work(W.D, 'ZT Dune', 'em_andamento', T.K),
  work(W.S1, 'ZT Soul Eater', 'pausado', T.Mg), work(W.S2, 'ZT Soul Eater', 'concluido', T.An),
  work(W.A, 'ZT Abandonada', 'abandonado', T.K), work(W.N, 'ZT Sem registro', 'em_andamento', T.K),
]
const RECORDS = [
  ['ho berserk hoje', 0, 'daily', T.K, [T.Mg], W.B],
  ['ho berserk ontem', -1, 'none', T.K, [T.Mg], W.B],
  ['ho dune em inglês', 0, 'none', T.I, [T.E], W.D], // caminho livre: a obra fica mesmo fora do tipo
  ['ho soul pausada', -2, 'weekly', T.K, [T.Mg], W.S1],
  ['ho soul concluída', -3, 'none', T.K, [T.An], W.S2],
  ['ho inglês sem obra', -2, 'none', T.I, [T.E], null],
  ['ho abandonada', -9, 'monthly', T.K, [], W.A],
].map(([title, offset, frequency, rootTagId, tagIds, workId], i) => ({
  title, execution: {
    ...template, id: id(i + 1), taskTitleAtTime: title, taskFrequencyAtTime: frequency, description: null,
    completedAt: new Date(`${addDays(todayKey, offset)}T10:00:00-03:00`).toISOString(),
    rootTagId, tagIds, phase: null, measure: null, workout: null, selections: [], workId, linkUrl: null,
  },
}))
const bodies = { '/api/executions': RECORDS.map((r) => r.execution), '/api/time-entries': [], '/api/tags': TAGS, '/api/works': WORKS }
const titlesOf = (...names) => names.sort().join('|')
const ALL = titlesOf(...RECORDS.map((r) => r.title))

let browser
try {
  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.emulateTimezone(TZ)
  await page.setViewport({ width: 390, height: 900 })
  const writes = []
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(String(error)))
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
  await page.evaluateOnNewDocument(() => localStorage.removeItem('studyflow:historico-filtros'))

  const open = async (query = '') => {
    await page.goto(`${APP}/historico${query}`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('button[aria-label^="Obras:"]')
  }
  const state = () => page.evaluate(() => {
    const trigger = document.querySelector('button[aria-label^="Obras:"]')
    return {
      titles: [...document.querySelectorAll('main article h4')].map((h) => h.textContent.trim()).sort().join('|'),
      dayHeadings: document.querySelectorAll('main h3').length,
      trigger: trigger?.textContent.trim() ?? null,
      label: trigger?.getAttribute('aria-label') ?? null,
      expanded: trigger?.getAttribute('aria-expanded') ?? null,
      panels: [...document.querySelectorAll('[data-filter-panel]')].map((f) => f.querySelector('legend')?.textContent),
      line: [...document.querySelectorAll('main p')].map((p) => p.textContent.trim()).find((t) => /^\d+ registros? em \d+ dias?$/.test(t)) ?? null,
      emptyText: [...document.querySelectorAll('main p')].map((p) => p.textContent.trim()).find((t) => /^Nenhum(a execução| registro)/.test(t)) ?? null,
      verTudo: [...document.querySelectorAll('main button')].some((b) => b.textContent.trim() === 'Ver tudo'),
      where: location.pathname + location.search,
      historyLength: history.length,
    }
  })
  const param = async () => new URL(`http://x${(await state()).where}`).searchParams.get('obras')
  const rows = () => page.evaluate(() => [...document.querySelectorAll('[data-filter-panel] ul label')].map((l) => l.textContent.replace(/\s+/g, ' ').trim()))
  const clickRow = async (start) => {
    const ok = await page.evaluate((s) => {
      const label = [...document.querySelectorAll('[data-filter-panel] ul label')].find((l) => l.textContent.replace(/\s+/g, ' ').trim().startsWith(s))
      if (!label) return false
      label.querySelector('input').click()
      return true
    }, start)
    if (!ok) throw new Error(`caixinha "${start}" não encontrada`)
    await pause(80)
  }
  const toggle = async (label) => {
    await page.evaluate((l) => document.querySelector(`button[aria-label^="${l}:"]`).click(), label)
    await pause(60)
  }
  const stored = () => page.evaluate(() => Object.keys(localStorage).map((k) => `${k}=${localStorage.getItem(k)}`).join(' | '))

  // ---------- 1. gatilho e painel
  await open()
  let s = await state()
  check('gatilho "Todas", nome acessível "Obras: Todas", fechado, ao lado do de Tags', s.trigger === 'Todas' && s.label === 'Obras: Todas' && s.expanded === 'false' && !!(await page.$('button[aria-label^="Tags:"]')), JSON.stringify(s))
  check('sem obras escolhidas: todos os registros e nenhuma linha', s.titles === ALL && s.line === null, s.titles)
  await toggle('Obras')
  s = await state()
  const hint = await page.evaluate(() => document.querySelector('[data-filter-panel] p')?.textContent.trim())
  check('abrir: painel "Obras" com a dica', s.expanded === 'true' && s.panels.join('|') === 'Obras' && hint === 'Aparece o que estiver em qualquer uma.', `${s.panels} / ${hint}`)
  const r = await rows()
  check('ordem e rótulos do campo Obra do Registrar (em andamento; pausada, concluída, abandonada), tipo nos títulos repetidos',
    r.join('|') === 'ZT Berserk|ZT Dune|ZT Sem registro|ZT Soul Eater (pausada) · ZT Leitura › Mangá|ZT Soul Eater (concluída) · ZT Leitura › Anime|ZT Abandonada (abandonada)', r.join('|'))
  const sheet = await page.evaluate(() => {
    const p = document.querySelector('[data-filter-panel]')
    const t = document.querySelector('button[aria-label^="Tags:"]').getBoundingClientRect()
    const hit = document.elementFromPoint(t.left + t.width / 2, t.top + t.height / 2)
    return `${p?.dataset.filterPanel} ${p?.matches(':modal')} ${!!hit?.closest('[data-filter-panel]')}`
  })
  check('em 390, a folha de Obras é modal e o gatilho de Tags fica atrás dela', sheet === 'folha true true', sheet)
  // Um painel de cada vez, em 1280 (popover): um clique no outro gatilho troca o painel
  await page.keyboard.press('Escape')
  await page.setViewport({ width: 1280, height: 900 })
  await pause(150)
  await toggle('Obras')
  await page.click('button[aria-label^="Tags:"]')
  await pause(80)
  s = await state()
  check('abrir Tags fecha Obras (um painel de cada vez)', s.panels.join('|') === 'Tags' && s.expanded === 'false', s.panels.join('|'))
  await page.click('button[aria-label^="Obras:"]')
  await pause(80)
  s = await state()
  check('abrir Obras fecha Tags', s.panels.join('|') === 'Obras', s.panels.join('|'))
  // De volta a 390: cruzar o limite fecha o painel; abre de novo para seguir
  await page.setViewport({ width: 390, height: 900 })
  await pause(150)
  check('cruzar o limite fecha o painel', (await state()).panels.length === 0)
  await toggle('Obras')
  s = await state()

  // ---------- 2. uma obra, OU, replace, localStorage
  const len0 = s.historyLength
  await clickRow('ZT Berserk')
  s = await state()
  check('Berserk: URL ?obras= com o id', (await param()) === W.B, s.where)
  check('Berserk: só os registros dela', s.titles === titlesOf('ho berserk hoje', 'ho berserk ontem'), s.titles)
  check('gatilho com o título e nome acessível', s.trigger === 'ZT Berserk' && s.label === 'Obras: ZT Berserk', `${s.trigger} / ${s.label}`)
  check('linha "2 registros em 2 dias", igual aos cabeçalhos de dia', s.line === '2 registros em 2 dias' && s.dayHeadings === 2, `${s.line} / ${s.dayHeadings}`)
  await clickRow('ZT Soul Eater (pausada)')
  s = await state()
  check('Berserk OU Soul Eater (pausada); a outra Soul Eater fica de fora', s.titles === titlesOf('ho berserk hoje', 'ho berserk ontem', 'ho soul pausada'), s.titles)
  check('gatilho "2 obras" e nome acessível com o tipo do título repetido', s.trigger === '2 obras' && s.label === 'Obras: ZT Berserk, ZT Soul Eater · ZT Leitura › Mangá', `${s.trigger} / ${s.label}`)
  check('caixinhas trocam a URL com replace', s.historyLength === len0, `${len0} → ${s.historyLength}`)
  const afterClicks = await stored()
  check('tocar as caixinhas não grava as obras no localStorage', ![W.B, W.S1, 'obras'].some((x) => afterClicks.includes(x)), afterClicks)

  // ---------- 3. Escape, Pronto, Limpar obras
  await page.focus('[data-filter-panel] input')
  await page.keyboard.press('Escape')
  await pause(60)
  let focus = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
  check('Escape fecha e o foco volta ao gatilho de Obras', (await state()).panels.length === 0 && focus?.startsWith('Obras:'), String(focus))
  // Escape com o foco NO GATILHO (o padrão do seletor do Registrar): fecha; com o painel fechado, não abre. Em 1280 (popover):
  // com a folha aberta o gatilho está inerte
  await page.setViewport({ width: 1280, height: 900 })
  await pause(150)
  await toggle('Obras')
  await page.focus('button[aria-label^="Obras:"]')
  await page.keyboard.press('Escape')
  await pause(60)
  focus = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
  s = await state()
  check('Escape com o foco no gatilho de Obras fecha, aria-expanded false e o foco fica no gatilho', s.panels.length === 0 && s.expanded === 'false' && focus?.startsWith('Obras:'), `${s.expanded} ${focus}`)
  await page.keyboard.press('Escape')
  await pause(60)
  s = await state()
  check('Escape no gatilho de Obras com o painel fechado não abre', s.panels.length === 0 && s.expanded === 'false', String(s.expanded))
  await page.setViewport({ width: 390, height: 900 })
  await pause(150)
  await toggle('Obras')
  await page.evaluate(() => [...document.querySelectorAll('[data-filter-panel] button')].find((b) => b.textContent.trim() === 'Pronto').click())
  await pause(60)
  focus = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
  check('"Pronto" fecha e o foco volta ao gatilho', (await state()).panels.length === 0 && focus?.startsWith('Obras:'), String(focus))
  await toggle('Obras')
  await page.evaluate(() => [...document.querySelectorAll('[data-filter-panel] button')].find((b) => b.textContent.trim() === 'Limpar obras').click())
  await pause(80)
  s = await state()
  check('"Limpar obras" tira o ?obras= e a lista volta inteira', !s.where.includes('obras=') && s.titles === ALL, s.where)

  // ---------- 4. E com os outros filtros
  await open(`?tags=${T.I}&obras=${W.D}`)
  check('tags E obras', (await state()).titles === titlesOf('ho dune em inglês'), (await state()).titles)
  await open(`?tags=${T.I}&obras=${W.D},${W.B}`)
  check('tags E (Dune OU Berserk): Berserk não é de Idiomas', (await state()).titles === titlesOf('ho dune em inglês'), (await state()).titles)
  await open(`?obras=${W.B}`)
  await page.select('select[aria-label="Frequência"]', 'daily')
  await pause(80)
  check('obras E Frequência', (await state()).titles === titlesOf('ho berserk hoje'), (await state()).titles)
  await page.select('select[aria-label="Frequência"]', 'all')
  await pause(60)
  await page.evaluate(() => [...document.querySelectorAll('[role="group"][aria-label="Período"] button')].find((b) => b.textContent.trim() === 'Hoje').click())
  await pause(80)
  s = await state()
  check('obras E Período "Hoje", e o chip mantém o ?obras=', s.titles === titlesOf('ho berserk hoje') && (await param()) === W.B, `${s.titles} / ${s.where}`)
  await page.evaluate(() => [...document.querySelectorAll('[role="group"][aria-label="Período"] button')].find((b) => b.textContent.trim() === 'Tudo').click())
  await pause(60)
  // Hoje tem registro de Berserk e de Dune: com o dia, as obras continuam cortando
  await open(`?obras=${W.B}&dia=${todayKey}`)
  check('obras E ?dia= num dia com duas obras', (await state()).titles === titlesOf('ho berserk hoje'), (await state()).titles)
  await page.evaluate(() => document.querySelector('button[aria-label="Limpar filtro do dia"]').click())
  await pause(80)
  s = await state()
  check('"Limpar" do dia mantém as obras', (await param()) === W.B && !s.where.includes('dia='), s.where)

  // ---------- 5. recarregar, id desconhecido, abandonada
  await open(`?obras=${W.B}`)
  await page.reload({ waitUntil: 'networkidle0' })
  await page.waitForSelector('button[aria-label^="Obras:"]')
  s = await state()
  check('recarregar mantém o filtro', s.titles === titlesOf('ho berserk hoje', 'ho berserk ontem') && s.trigger === 'ZT Berserk', `${s.titles} / ${s.trigger}`)
  await open(`?obras=zzz,${W.D}`)
  s = await state()
  check('id desconhecido ignorado, o outro vale', s.titles === titlesOf('ho dune em inglês') && s.trigger === 'ZT Dune', `${s.titles} / ${s.trigger}`)
  await open('?obras=zzz')
  s = await state()
  check('só id desconhecido: como sem filtro', s.titles === ALL && s.trigger === 'Todas' && s.line === null, `${s.trigger} / ${s.line}`)
  await open(`?obras=${W.A}`)
  s = await state()
  check('obra abandonada continua filtrável', s.titles === titlesOf('ho abandonada') && s.line === '1 registro em 1 dia', `${s.titles} / ${s.line}`)

  // ---------- 6. lista vazia, calendário, "Ver tudo"
  await open(`?obras=${W.N}`)
  s = await state()
  check('vazia só com obras: a frase com a obra', s.emptyText === 'Nenhum registro da obra ZT Sem registro.', s.emptyText)
  check('vazia só com obras: "Ver tudo" aparece e não há linha', s.verTudo && s.line === null)
  await page.evaluate(() => document.querySelector('button[aria-label="Calendário"]').click())
  await pause(80)
  const cal = () => page.evaluate(() => [...document.querySelectorAll('main p')].map((p) => p.textContent.trim()).find((t) => t.startsWith('Nenhum registro com')))
  check('calendário vazio só com obras: "Nenhum registro com essas obras."', (await cal()) === 'Nenhum registro com essas obras.', await cal())
  await page.select('select[aria-label="Frequência"]', 'daily')
  await pause(80)
  check('calendário vazio com obras e Frequência: "Nenhum registro com esses filtros."', (await cal()) === 'Nenhum registro com esses filtros.', await cal())
  await page.evaluate(() => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Ver tudo').click())
  await pause(100)
  s = await state()
  check('"Ver tudo" limpa as obras (e a Frequência)', !s.where.includes('obras=') && s.titles === ALL, s.where)
  await open(`?tags=${T.I}&obras=${W.B}`)
  s = await state()
  check('vazia com tag e obra: a frase com as duas', s.emptyText === 'Nenhum registro de ZT Idiomas com a obra ZT Berserk.', s.emptyText)
  await page.evaluate(() => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Ver tudo').click())
  await pause(100)
  s = await state()
  check('"Ver tudo" limpa tags e obras juntas', !s.where.includes('obras=') && !s.where.includes('tags=') && s.titles === ALL, s.where)
  await open(`?obras=${W.B}`)
  await page.evaluate(() => document.querySelector('button[aria-label="Calendário"]').click())
  await page.waitForSelector(`button[data-day="${todayKey}"]`)
  const marks = await page.evaluate((keys) => keys.map((k) => document.querySelector(`button[data-day="${k}"]`)?.getAttribute('aria-disabled') ?? 'ausente'), [todayKey, addDays(todayKey, -2), addDays(todayKey, -3)])
  check('com Berserk, hoje tem marcador', marks[0] !== 'true', marks.join(','))
  check('com Berserk, os dias só de outras obras ficam sem registro', marks.slice(1).every((m) => m === 'true' || m === 'ausente') && marks.slice(1).some((m) => m === 'true'), marks.join(','))

  check('as obras nunca vão para o localStorage', !(await stored()).includes('obras'), await stored())
  check('nenhuma escrita na API', writes.length === 0, writes.join(' | '))
  check('nenhum erro de página', pageErrors.length === 0, pageErrors.join(' | '))
} catch (error) {
  check(`exceção: ${error.message}`, false)
} finally {
  await browser?.close()
}

const ok = results.filter(Boolean).length
console.log(`\n${ok} de ${results.length}`)
process.exitCode = ok === results.length && ok > 0 ? 0 : 1
