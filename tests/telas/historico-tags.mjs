// Histórico: filtro de tags (?tags=). Respostas INJETADAS de GET /executions, /time-entries e /tags (nada é gravado; toda
// escrita é abortada e conta como falha), fuso fixo America/Sao_Paulo. O esperado sai das listas montadas aqui, nunca do app.
// Cobre: gatilho e painel (contextos recolhidos, ▸, "· 1 escolhida", arquivada no fim), subárvore (inclusive o registro com o
// nível 3 sem o 2), OU entre as tags, marcar a pai tira a filha ("· incluída"), URL com replace, E com Frequência, Período e
// ?dia=, "Limpar" do dia e chip de Período mantêm as tags, id inexistente ignorado, linha "N registros em N dias" = cabeçalhos
// de dia da lista, lista vazia com as tags e "Ver tudo", calendário (marcadores e texto vazio), Escape/Pronto devolvem o
// foco, nada de tags no localStorage. Em 390 o painel é a folha (dialog modal); o Escape com o foco no gatilho (F0) se confere em
// 1280, com o popover: com a folha aberta o gatilho fica inerte.
// Uso: node --env-file=backend/.env tests/telas/historico-tags.mjs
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
if (!template) throw new Error('seed sem registro concluído (o molde das respostas)')

const TZ = 'America/Sao_Paulo'
const todayKey = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())
const addDays = (key, n) => {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

// Árvore inventada: Idiomas › Inglês › (Verbos, Escrita sem registro); Idiomas › Japonês; Música › Teoria; Antiga (arquivada)
const T = { I: id(101), E: id(102), V: id(103), W: id(104), J: id(105), M: id(106), Te: id(107), A: id(108) }
const tag = (tid, name, parentId, level, active = true) => ({ id: tid, name, parentId, level, active, tracksPhase: false, tracksWorkout: false })
const TAGS = [
  tag(T.I, 'ZT Idiomas', null, 1), tag(T.E, 'Inglês', T.I, 2), tag(T.V, 'Verbos', T.E, 3), tag(T.W, 'Escrita', T.E, 3),
  tag(T.J, 'Japonês', T.I, 2), tag(T.M, 'ZT Música', null, 1), tag(T.Te, 'Teoria', T.M, 2), tag(T.A, 'ZT Antiga', null, 1, false),
]
const RECORDS = [
  ['ht inglês verbos', 0, '10:00:00', 'daily', T.I, [T.E, T.V]],
  ['ht inglês', -1, '10:00:00', 'none', T.I, [T.E]],
  ['ht japonês', -2, '10:00:00', 'weekly', T.I, [T.J]],
  ['ht idiomas', -2, '15:00:00', 'none', T.I, []],
  ['ht música teoria', 0, '08:00:00', 'none', T.M, [T.Te]],
  ['ht sem tag', -3, '10:00:00', 'none', null, []],
  ['ht só verbos', -5, '10:00:00', 'none', T.I, [T.V]], // nível 3 sem o 2: entra em Inglês pelo pai
  ['ht antiga', -40, '10:00:00', 'monthly', T.A, []],
].map(([title, offset, time, frequency, rootTagId, tagIds], i) => {
  const day = addDays(todayKey, offset)
  return { title, day, frequency, execution: {
    ...template, id: id(i + 1), taskTitleAtTime: title, taskFrequencyAtTime: frequency, description: null,
    completedAt: new Date(`${day}T${time}-03:00`).toISOString(),
    rootTagId, tagIds, phase: null, measure: null, workout: null, selections: [], workId: null, linkUrl: null,
  } }
})
const bodies = { '/api/executions': RECORDS.map((r) => r.execution), '/api/time-entries': [], '/api/tags': TAGS }
const titlesOf = (...names) => names.sort().join('|')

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
    await page.waitForSelector('button[aria-label^="Tags:"]')
  }
  const state = () => page.evaluate(() => {
    const trigger = document.querySelector('button[aria-label^="Tags:"]')
    const panel = trigger?.getAttribute('aria-controls') ? document.getElementById(trigger.getAttribute('aria-controls')) : null
    return {
      titles: [...document.querySelectorAll('main article h4')].map((h) => h.textContent.trim()).sort().join('|'),
      dayHeadings: document.querySelectorAll('main h3').length,
      trigger: trigger?.textContent.trim() ?? null,
      label: trigger?.getAttribute('aria-label') ?? null,
      expanded: trigger?.getAttribute('aria-expanded') ?? null,
      panel: !!panel,
      line: [...document.querySelectorAll('main p')].map((p) => p.textContent.trim()).find((t) => /^\d+ registros? em \d+ dias?$/.test(t)) ?? null,
      emptyText: [...document.querySelectorAll('main p')].map((p) => p.textContent.trim()).find((t) => /^Nenhum(a execução| registro)/.test(t)) ?? null,
      verTudo: [...document.querySelectorAll('main button')].some((b) => b.textContent.trim() === 'Ver tudo'),
      where: location.pathname + location.search,
      historyLength: history.length,
    }
  })
  const tagsParam = async () => new URL(`http://x${(await state()).where}`).searchParams.get('tags')
  const rows = () => page.evaluate(() => [...document.querySelectorAll('fieldset ul label')].map((l) => ({
    text: l.textContent.replace(/\s+/g, ' ').trim(),
    checked: l.querySelector('input').checked,
    disabled: l.querySelector('input').disabled,
    indent: parseFloat(l.style.paddingLeft || '0'),
  })))
  const clickRow = async (name) => {
    const ok = await page.evaluate((n) => {
      const label = [...document.querySelectorAll('fieldset ul label')].find((l) => l.textContent.trim().startsWith(n))
      if (!label) return false
      label.querySelector('input').click()
      return true
    }, name)
    if (!ok) throw new Error(`caixinha "${name}" não encontrada`)
    await pause(80)
  }
  const expand = async (name) => {
    await page.evaluate((n) => document.querySelector(`button[aria-label="Subtags de ${n}"]`).click(), name)
    await pause(60)
  }
  const toggleTrigger = async () => {
    await page.evaluate(() => document.querySelector('button[aria-label^="Tags:"]').click())
    await pause(60)
  }

  // ---------- 1. gatilho e painel
  await open()
  let s = await state()
  check('gatilho "Todas", nome acessível "Tags: Todas", fechado', s.trigger === 'Todas' && s.label === 'Tags: Todas' && s.expanded === 'false' && !s.panel, JSON.stringify(s))
  check('sem tags: todos os registros e nenhuma linha de contagem', s.titles === titlesOf(...RECORDS.map((r) => r.title)) && s.line === null, s.titles)
  await toggleTrigger()
  s = await state()
  check('abrir: aria-expanded e aria-controls apontam o painel', s.expanded === 'true' && s.panel)
  const mode = await page.evaluate(() => { const p = document.querySelector('[data-filter-panel]'); return p ? `${p.dataset.filterPanel} ${p.matches(':modal')}` : null })
  check('em 390, o painel é a folha modal', mode === 'folha true', mode)
  const hint = await page.evaluate(() => document.querySelector('fieldset p')?.textContent.trim())
  check('dica do painel', hint === 'Cada tag inclui as subtags. Aparece o que estiver em qualquer uma.', hint)
  let r = await rows()
  check('contextos recolhidos, ativos pelo nome e a arquivada no fim', r.map((x) => x.text).join('|') === 'ZT Idiomas|ZT Música|ZT Antiga (arquivada)', r.map((x) => x.text).join('|'))
  await expand('ZT Idiomas')
  r = await rows()
  check('▸ abre os filhos e netos de Idiomas, recuados 20 px por nível',
    r.map((x) => `${x.text}@${x.indent}`).join('|') === 'ZT Idiomas@0|Inglês@20|Escrita@40|Verbos@40|Japonês@20|ZT Música@0|ZT Antiga (arquivada)@0', r.map((x) => `${x.text}@${x.indent}`).join('|'))
  const exp = await page.evaluate(() => document.querySelector('button[aria-label="Subtags de ZT Idiomas"]').getAttribute('aria-expanded'))
  check('o ▸ diz que está aberto', exp === 'true', exp)

  // ---------- 2. uma tag (subárvore, inclusive o nível 3 sem o 2), replace
  const len0 = (await state()).historyLength
  await clickRow('Inglês')
  s = await state()
  check('Inglês: URL ?tags= com o id', (await tagsParam()) === T.E, s.where)
  check('Inglês: a subárvore, com o registro só no nível 3 (pelo pai)', s.titles === titlesOf('ht inglês verbos', 'ht inglês', 'ht só verbos'), s.titles)
  check('gatilho com o nome e o caminho no nome acessível', s.trigger === 'Inglês' && s.label === 'Tags: ZT Idiomas › Inglês', `${s.trigger} / ${s.label}`)
  check('linha "3 registros em 3 dias"', s.line === '3 registros em 3 dias', s.line)
  check('a linha bate com os cabeçalhos de dia da lista', s.dayHeadings === 3, String(s.dayHeadings))

  // ---------- 3. OU
  await clickRow('ZT Música')
  s = await state()
  check('Inglês OU Música', s.titles === titlesOf('ht inglês verbos', 'ht inglês', 'ht só verbos', 'ht música teoria'), s.titles)
  check('gatilho "2 tags" e nome acessível com as duas', s.trigger === '2 tags' && s.label === 'Tags: ZT Idiomas › Inglês, ZT Música', `${s.trigger} / ${s.label}`)
  check('linha "4 registros em 3 dias" (dois hoje)', s.line === '4 registros em 3 dias', s.line)
  check('caixinhas trocam a URL com replace (o histórico do navegador não cresce)', s.historyLength === len0, `${len0} → ${s.historyLength}`)
  // Logo depois de tocar as caixinhas (a cada navegação o teste limpa a memória do B1): nada das tags no localStorage
  const afterClicks = await page.evaluate(() => Object.keys(localStorage).map((k) => `${k}=${localStorage.getItem(k)}`).join(' | '))
  check('tocar as caixinhas não grava as tags no localStorage', ![T.E, T.M, 'tags'].some((x) => afterClicks.includes(x)), afterClicks)

  // ---------- 4. a pai tira a filha
  await clickRow('ZT Idiomas')
  check('marcar Idiomas tira Inglês da URL', (await tagsParam()) === `${T.M},${T.I}`, await tagsParam())
  r = await rows()
  const ingles = r.find((x) => x.text.startsWith('Inglês'))
  check('Inglês marcada, inativa e " · incluída"', ingles?.checked && ingles?.disabled && ingles?.text === 'Inglês · incluída', JSON.stringify(ingles))
  s = await state()
  check('Idiomas inteira + Música', s.titles === titlesOf('ht inglês verbos', 'ht inglês', 'ht japonês', 'ht idiomas', 'ht só verbos', 'ht música teoria'), s.titles)

  // ---------- 5. resumo do contexto recolhido
  await clickRow('ZT Idiomas')
  await clickRow('ZT Música')
  await clickRow('Japonês')
  await expand('ZT Idiomas')
  r = await rows()
  check('Idiomas recolhida com "· 1 escolhida"', r[0]?.text === 'ZT Idiomas · 1 escolhida', r[0]?.text)

  // ---------- 6. Escape, Pronto e Limpar tags
  await page.focus('fieldset input')
  await page.keyboard.press('Escape')
  await pause(60)
  let focus = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
  s = await state()
  check('Escape fecha e o foco volta ao gatilho', !s.panel && s.expanded === 'false' && focus?.startsWith('Tags:'), `${focus}`)
  // Escape com o foco NO GATILHO (o padrão do seletor do Registrar): fecha; com o painel fechado, não abre. Em 1280 (popover): com
  // a folha aberta o gatilho está inerte
  await page.setViewport({ width: 1280, height: 900 })
  await pause(150)
  await toggleTrigger()
  check('em 1280, o painel é o popover', (await page.evaluate(() => document.querySelector('[data-filter-panel]')?.dataset.filterPanel)) === 'popover')
  await page.focus('button[aria-label^="Tags:"]')
  await page.keyboard.press('Escape')
  await pause(60)
  focus = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
  s = await state()
  check('Escape com o foco no gatilho fecha, aria-expanded false e o foco fica no gatilho', !s.panel && s.expanded === 'false' && focus?.startsWith('Tags:'), `${s.expanded} ${focus}`)
  await page.keyboard.press('Escape')
  await pause(60)
  s = await state()
  check('Escape no gatilho com o painel fechado não abre', !s.panel && s.expanded === 'false' && (await page.evaluate(() => !document.querySelector('[data-filter-panel]'))), String(s.expanded))
  await page.setViewport({ width: 390, height: 900 })
  await pause(150)
  await toggleTrigger()
  await page.evaluate(() => [...document.querySelectorAll('[data-filter-panel] button')].find((b) => b.textContent.trim() === 'Pronto').click())
  await pause(60)
  focus = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))
  check('"Pronto" fecha e o foco volta ao gatilho', !(await state()).panel && focus?.startsWith('Tags:'), `${focus}`)
  await toggleTrigger()
  await page.evaluate(() => [...document.querySelectorAll('[data-filter-panel] button')].find((b) => b.textContent.trim() === 'Limpar tags').click())
  await pause(80)
  s = await state()
  check('"Limpar tags" tira o ?tags= e a lista volta inteira', !s.where.includes('tags=') && s.titles === titlesOf(...RECORDS.map((x) => x.title)), s.where)
  const hasClear = await page.evaluate(() => [...document.querySelectorAll('[data-filter-panel] button')].some((b) => b.textContent.trim() === 'Limpar tags'))
  check('sem tag escolhida, não há "Limpar tags"', !hasClear)

  // ---------- 7. E com Frequência, Período e ?dia=
  await open(`?tags=${T.I}`)
  await page.select('select[aria-label="Frequência"]', 'daily')
  await pause(80)
  s = await state()
  check('tags E Frequência', s.titles === titlesOf('ht inglês verbos'), s.titles)
  await page.select('select[aria-label="Frequência"]', 'all')
  await open(`?tags=${T.M}`)
  await page.evaluate(() => [...document.querySelectorAll('[role="group"][aria-label="Período"] button')].find((b) => b.textContent.trim() === 'Hoje').click())
  await pause(80)
  s = await state()
  check('tags E Período "Hoje"', s.titles === titlesOf('ht música teoria'), s.titles)
  check('tocar num chip de Período mantém o ?tags=', (await tagsParam()) === T.M, s.where)
  await page.evaluate(() => [...document.querySelectorAll('[role="group"][aria-label="Período"] button')].find((b) => b.textContent.trim() === 'Tudo').click())
  await pause(60)
  await open(`?tags=${T.I}&dia=${addDays(todayKey, -2)}`)
  s = await state()
  check('tags E ?dia=', s.titles === titlesOf('ht japonês', 'ht idiomas'), s.titles)
  // Hoje tem registro de Idiomas e de Música: com o dia, as tags continuam cortando
  await open(`?tags=${T.M}&dia=${todayKey}`)
  s = await state()
  check('tags E ?dia= num dia com dois contextos: só o escolhido', s.titles === titlesOf('ht música teoria'), s.titles)
  await open(`?tags=${T.I}&dia=${addDays(todayKey, -2)}`)
  await page.evaluate(() => document.querySelector('button[aria-label="Limpar filtro do dia"]').click())
  await pause(80)
  s = await state()
  check('"Limpar" do dia mantém as tags', (await tagsParam()) === T.I && !s.where.includes('dia='), s.where)

  // ---------- 8. id inexistente, arquivada
  await open(`?tags=zzz,${T.M}`)
  s = await state()
  check('id inexistente ignorado, o outro vale', s.titles === titlesOf('ht música teoria') && s.trigger === 'ZT Música', `${s.titles} / ${s.trigger}`)
  await open('?tags=zzz')
  s = await state()
  check('só id inexistente: como sem filtro (lista inteira, "Todas", sem linha)', s.titles === titlesOf(...RECORDS.map((x) => x.title)) && s.trigger === 'Todas' && s.line === null, `${s.trigger} / ${s.line}`)
  await open(`?tags=${T.A}`)
  s = await state()
  check('tag arquivada filtra normalmente', s.titles === titlesOf('ht antiga') && s.line === '1 registro em 1 dia', `${s.titles} / ${s.line}`)

  // ---------- 9. lista vazia e "Ver tudo"
  await open(`?tags=${T.W}`)
  s = await state()
  check('vazia só com tags: a frase com o caminho', s.emptyText === 'Nenhum registro de ZT Idiomas › Inglês › Escrita.', s.emptyText)
  check('vazia só com tags: "Ver tudo" aparece e não há linha', s.verTudo && s.line === null)
  await page.evaluate(() => document.querySelector('button[aria-label^="Calendário"], button[aria-label="Calendário"]').click())
  await pause(80)
  const calEmpty = await page.evaluate(() => [...document.querySelectorAll('main p')].map((p) => p.textContent.trim()).find((t) => t.startsWith('Nenhum registro com')))
  check('calendário vazio com tags: "Nenhum registro com essas tags."', calEmpty === 'Nenhum registro com essas tags.', calEmpty)
  await page.select('select[aria-label="Frequência"]', 'daily')
  await pause(80)
  const calEmpty2 = await page.evaluate(() => [...document.querySelectorAll('main p')].map((p) => p.textContent.trim()).find((t) => t.startsWith('Nenhum registro com')))
  check('calendário vazio com tags e Frequência: "Nenhum registro com esses filtros."', calEmpty2 === 'Nenhum registro com esses filtros.', calEmpty2)
  await page.evaluate(() => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Ver tudo').click())
  await pause(100)
  s = await state()
  check('"Ver tudo" limpa as tags (e a Frequência)', !s.where.includes('tags=') && s.titles === titlesOf(...RECORDS.map((x) => x.title)), s.where)
  await open(`?tags=${T.J},${T.M}`)
  await page.evaluate(() => [...document.querySelectorAll('[role="group"][aria-label="Período"] button')].find((b) => b.textContent.trim() === 'Hoje').click())
  await pause(80)
  await page.select('select[aria-label="Frequência"]', 'daily')
  await pause(80)
  s = await state()
  check('vazia com duas tags, Hoje e diária', s.emptyText === 'Nenhum registro de ZT Idiomas › Japonês ou ZT Música hoje com frequência diária.', s.emptyText)
  await page.evaluate(() => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Ver tudo').click())
  await pause(100)

  // ---------- 10. marcadores do calendário respeitam as tags
  await open(`?tags=${T.M}`)
  await page.evaluate(() => document.querySelector('button[aria-label="Calendário"]').click())
  await page.waitForSelector(`button[data-day="${todayKey}"]`)
  const marks = await page.evaluate((keys) => keys.map((k) => document.querySelector(`button[data-day="${k}"]`)?.getAttribute('aria-disabled') ?? 'ausente'), [todayKey, addDays(todayKey, -1), addDays(todayKey, -2)])
  check('com Música, hoje tem marcador', marks[0] !== 'true', marks.join(','))
  check('com Música, os dias só de Idiomas ficam sem registro', marks.slice(1).every((m) => m === 'true' || m === 'ausente') && marks.slice(1).some((m) => m === 'true'), marks.join(','))

  // ---------- 11. nada de tags na memória
  const stored = await page.evaluate(() => localStorage.getItem('studyflow:historico-filtros'))
  check('as tags nunca vão para o localStorage', stored === null || !stored.includes('tag'), String(stored))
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
