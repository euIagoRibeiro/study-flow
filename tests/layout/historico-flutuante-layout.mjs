// Painéis flutuantes de Tags e Obras do Histórico (F2): folha inferior modal com a janela estreita (< 640) ou baixa (< 512), popover
// ancorado ao gatilho no resto. Respostas INJETADAS de GET /executions, /time-entries, /tags e /works (nada é gravado): 11 contextos
// (nomes longos, um arquivado, um com subtag e tema), 8 obras (uma com título de 100 caracteres). Janela real (barra de rolagem clássica).
// Em cada largura (320, 360, 375, 414, 640, 768, 1280 e 740×360), claro e escuro, Tags e Obras, sem escolha, uma, várias, (Tags) um
// contexto aberto e (Obras) com a tag de nome longo escolhida, que empurra o gatilho de Obras para a direita:
//  - nada é empurrado: a faixa de filtros tem a mesma altura aberta e fechada (181 abaixo de 640, 137 a partir dele) e o que vem
//    depois dela fica no mesmo lugar; sem rolagem lateral; linhas de 44 px; contagem de linhas esperada (falha se não achar);
//  - folha: <dialog> modal, role dialog, aria-modal, nome "Tags"/"Obras" pelo título visível, alça aria-hidden, fundo escurecido,
//    até 85% da altura com rolagem interna, "Pronto" na tela e fora da área que rola, margem segura declarada, página travada;
//  - popover: não modal, borda esquerda na do gatilho (limitada à faixa), 6 px abaixo (ou acima), dentro da janela e da coluna,
//    no máximo 22rem, com sombra; o topo fixo passa por cima dele ao rolar; com o calendário aberto, abre para cima;
//  - contraste da dica e de "(arquivada)" ≥ 4,5 no fundo do painel; anel de foco do ▸ inteiro dentro da área que rola.
// Comportamento (claro): folha com foco preso (Tab e Shift+Tab), roda do mouse não move a página, rolagem igual ao fechar, toque no
// fundo / Escape / "Pronto" fecham e devolvem o foco ao gatilho, o outro gatilho fica inerte, a escolha vale na hora (URL), animação
// ≤ 200 ms e nenhuma com reduced-motion; popover com Tab do gatilho para dentro, Tab para fora fecha sem mover o foco, Shift+Tab volta
// ao gatilho aberto, clique fora fecha sem mover o foco, o outro gatilho abre num clique, Escape dentro, no gatilho e com o foco
// fora dos dois devolve o foco ao gatilho;
// cruzar o limite com o painel aberto fecha e devolve o foco.
// Folhas em tests/out/f2-prints/flutuante-light.png e -dark.png (320, 360 e 1280 × Tags e Obras × uma e várias).
// FFL_RAPIDO=1: só 320×568, 640×800, 1280×800 e 740×360, claro, sem folhas (para as mutações).
// Uso: node --env-file=backend/.env tests/layout/historico-flutuante-layout.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import pngjs from 'pngjs'
import { API, APP, CHROME, out } from '../config.mjs'
import { apiFetch, launch } from '../sessao.mjs'

const { PNG } = pngjs
let ok = 0
let bad = 0
const check = (cond, msg) => { cond ? ok++ : bad++; if (!cond) console.log('FALHOU', msg) }
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const outDir = out('f2-prints')
mkdirSync(outDir, { recursive: true })

const executions = await (await apiFetch(`${API}/executions`)).json()
const template = executions.find((e) => e.completedAt !== null)
const realWork = (await (await apiFetch(`${API}/works`)).json())[0]
if (!template || !realWork) throw new Error('seed sem registro concluído ou sem obra (os moldes das respostas)')
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const tag = (tid, name, parentId, level, active = true) => ({ id: tid, name, parentId, level, active, tracksPhase: false, tracksWorkout: false })
const ROOTS = [
  'ZF Contexto com um nome bem comprido para testar', 'ZF Idiomas', 'ZF Vestibular', 'ZF Música', 'ZF Desenho',
  'ZFNomeSemEspacosParaQuebrarDe', 'ZF Exercícios', 'ZF Leitura', 'ZF Programação com nome longo', 'ZF Curta', 'ZF Antiga',
]
const TAGS = ROOTS.map((name, i) => tag(id(700 + i), name, null, 1, name !== 'ZF Antiga'))
TAGS.push(
  tag(id(750), 'Subtag de nome também bastante longo', id(700), 2), tag(id(751), 'Tema de terceiro nível com nome longo', id(750), 3),
  tag(id(752), 'Outra subtag', id(700), 2), tag(id(753), 'Inglês', id(701), 2), tag(id(754), 'Japonês', id(701), 2),
  tag(id(755), 'Matemática', id(702), 2), tag(id(756), 'Álgebra', id(755), 3),
)
const work = (wid, title, status) => ({ ...realWork, id: wid, title, status, defaultTagId: id(707), measureId: null, total: null, url: null, progress: null, records: 0, seconds: 0 })
const WORKS = [
  work(id(800), 'ZF Berserk', 'em_andamento'), work(id(801), 'ZF Dune', 'em_andamento'), work(id(802), 'ZF Soul Eater', 'pausado'),
  work(id(803), 'ZFObraComTituloMuitoLongoSemEspacos'.padEnd(100, 'X'), 'em_andamento'), work(id(804), 'ZF Vagabond', 'concluido'),
  work(id(805), 'ZF Monster', 'abandonado'), work(id(806), 'ZF Akira', 'em_andamento'), work(id(807), 'ZF Pluto', 'pausado'),
]
const now = Date.now()
const RECORDS = Array.from({ length: 30 }, (_, i) => ({
  ...template, id: id(i + 1), taskTitleAtTime: `zf registro ${i}`, taskFrequencyAtTime: 'none', description: null,
  completedAt: new Date(now - i * 0.7 * 86400000).toISOString(), rootTagId: id(700 + (i % 10)), tagIds: i === 0 ? [id(750)] : [],
  phase: null, measure: null, workout: null, selections: [], workId: id(800 + (i % 8)), linkUrl: null,
}))
const bodies = { '/api/executions': RECORDS, '/api/time-entries': [], '/api/tags': TAGS, '/api/works': WORKS }

const FAST = process.env.FFL_RAPIDO === '1'
const VIEWPORTS = FAST
  ? [[320, 568], [640, 800], [1280, 800], [740, 360]]
  : [[320, 568], [360, 640], [375, 667], [414, 736], [640, 800], [768, 1024], [1280, 800], [740, 360]]
const SCHEMES = FAST ? ['light'] : ['light', 'dark']
const PRINTS = [[320, 568], [360, 640], [1280, 800]]
const isSheet = (w, h) => w < 640 || h < 512
const STATES = {
  Tags: { nenhuma: { query: '' }, uma: { query: `?tags=${id(701)}` }, varias: { query: `?tags=${id(701)},${id(750)}` }, aberto: { query: '', expand: true } },
  // tagLonga: o chip de Tags com o nome de 29 letras empurra o gatilho de Obras para a direita, e o popover precisa do limite da faixa
  Obras: { nenhuma: { query: '' }, uma: { query: `?obras=${id(800)}` }, varias: { query: `?obras=${id(800)},${id(803)}` }, tagLonga: { query: `?tags=${id(705)}` } },
}
const ROWS = { Tags: 11, TagsAberto: 14, Obras: 8 }

const helpers = `
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const solid = (css) => { ctx.globalAlpha = 1; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 1, 1); ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3) }
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05) }
  const backdrop = (el) => { for (let a = el; a; a = a.parentElement) { const bg = getComputedStyle(a).backgroundColor; if (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return solid(bg) } return solid(getComputedStyle(document.body).backgroundColor) }
  const textContrast = (el) => el ? contrast(solid(getComputedStyle(el).color), backdrop(el)) : 0
`

// Mede o painel aberto (e o que ficou fora dele)
const measure = (page, which) => page.evaluate(`(() => {
  ${helpers}
  const which = ${JSON.stringify(which)}
  const trigger = document.querySelector('button[aria-label^="' + which + ':"]')
  const panel = document.querySelector('[data-filter-panel]')
  if (!trigger || !panel) return { found: false }
  const strip = trigger.closest('.border-b')
  const main = document.querySelector('main').getBoundingClientRect()
  const vw = document.documentElement.clientWidth; const vh = innerHeight
  const p = panel.getBoundingClientRect(); const t = trigger.getBoundingClientRect(); const s = strip.getBoundingClientRect()
  const scroll = panel.querySelector('[data-filter-scroll]')
  const sc = scroll ? scroll.getBoundingClientRect() : null
  const pronto = [...panel.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Pronto')
  const pr = pronto ? pronto.getBoundingClientRect() : null
  const labels = [...panel.querySelectorAll('ul label')]
  const arrows = [...panel.querySelectorAll('button[aria-label^="Subtags de"]')]
  // Anel do ▸ (contorno de 2 px a 2 px): 4 px além da caixa, dentro do recorte da área que rola, com o ▸ trazido à vista
  const rings = []
  for (const a of [arrows[0], arrows[arrows.length - 1]].filter(Boolean)) {
    a.scrollIntoView({ block: 'nearest' })
    const r = a.getBoundingClientRect(); const c = scroll.getBoundingClientRect()
    rings.push(r.left - 4 >= c.left - 0.5 && r.right + 4 <= c.left + scroll.clientWidth + 0.5 && r.top - 4 >= c.top - 0.5 && r.bottom + 4 <= c.top + scroll.clientHeight + 0.5)
  }
  if (scroll) scroll.scrollTop = 0
  const footer = pronto?.parentElement
  // A margem segura: alguma regra que vale para o rodapé declara env(safe-area-inset-bottom) no padding de baixo
  let safeArea = false
  const walk = (rules) => { for (const rule of rules) { if (rule.cssRules) walk(rule.cssRules); if (rule.selectorText && rule.style && footer) { try { if (footer.matches(rule.selectorText) && /safe-area-inset-bottom/.test(rule.style.paddingBottom || rule.style.cssText)) safeArea = true } catch {} } } }
  for (const sheet of document.styleSheets) { try { walk(sheet.cssRules) } catch {} }
  const title = document.getElementById(panel.getAttribute('aria-labelledby') ?? '')
  const handle = panel.querySelector('[aria-hidden="true"]')
  const hint = scroll?.querySelector('p')
  const archived = [...panel.querySelectorAll('span')].find((x) => x.textContent.trim() === '(arquivada)')
  const backdropBg = getComputedStyle(panel, '::backdrop').backgroundColor
  const after = strip.nextElementSibling.getBoundingClientRect()
  return {
    found: true, mode: panel.dataset.filterPanel, tag: panel.tagName, modal: panel.matches(':modal'), role: panel.getAttribute('role'),
    ariaModal: panel.getAttribute('aria-modal'), title: title ? title.textContent.trim() : null, titleVisible: !!title && title.getBoundingClientRect().height > 0,
    handleHidden: !!handle && handle.closest('[data-filter-panel]') === panel && handle.textContent === '' && handle.getBoundingClientRect().width > 0,
    // O fundo pintado sobre branco: quanto ele escurece (0 = transparente)
    backdropAlpha: (() => { ctx.globalAlpha = 1; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 1, 1); ctx.fillStyle = backdropBg; ctx.fillRect(0, 0, 1, 1); return 1 - ctx.getImageData(0, 0, 1, 1).data[0] / 255 })(), backdropBg,
    controls: trigger.getAttribute('aria-controls') === panel.id, expanded: trigger.getAttribute('aria-expanded'),
    strip: Math.round(s.height * 10) / 10, after: Math.round((after.top + scrollY) * 10) / 10, sideways: document.documentElement.scrollWidth - vw,
    panel: { left: p.left, right: p.right, top: p.top, bottom: p.bottom, width: p.width, height: p.height },
    trigger: { left: t.left, top: t.top, bottom: t.bottom }, stripBox: { left: s.left, right: s.right }, main: { left: main.left, right: main.right },
    vw, vh, reserved: parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0,
    direction: panel.dataset.direction ?? null,
    scrollable: !!scroll && getComputedStyle(scroll).overflowY === 'auto', scrollOverflow: scroll ? scroll.scrollHeight - scroll.clientHeight : null,
    useful: sc ? Math.round(sc.height) : 0, rows: labels.length, shortRows: labels.filter((l) => l.getBoundingClientRect().height < 43.5).length,
    arrows: arrows.length, shortArrows: arrows.filter((a) => { const r = a.getBoundingClientRect(); return r.width < 43.5 || r.height < 43.5 }).length,
    rings, pronto: !!pr && pr.top >= -0.5 && pr.bottom <= vh + 0.5 && pr.height >= 43.5, prontoInScroll: !!pronto && !!scroll && scroll.contains(pronto),
    safeArea, htmlOverflow: getComputedStyle(document.documentElement).overflow, gutter: getComputedStyle(document.documentElement).scrollbarGutter,
    shadow: getComputedStyle(panel).boxShadow, hint: textContrast(hint), archived: archived ? textContrast(archived) : null,
    animation: [getComputedStyle(panel).animationName, getComputedStyle(panel).animationDuration, getComputedStyle(panel, '::backdrop').animationName, getComputedStyle(panel, '::backdrop').animationDuration],
  }
})()`)

const sheetGrid = (grid) => {
  const gap = 24
  const columns = grid[0].map((_, c) => Math.max(...grid.map((r) => r[c].width)))
  const rows = grid.map((r) => Math.max(...r.map((x) => x.height)))
  const png = new PNG({ width: columns.reduce((s, w) => s + w + gap, gap), height: rows.reduce((s, h) => s + h + gap, gap) })
  for (let i = 0; i < png.data.length; i += 4) png.data.set([128, 128, 128, 255], i)
  let y = gap
  grid.forEach((row, r) => {
    let x = gap
    row.forEach((image, c) => { PNG.bitblt(image, png, 0, 0, image.width, image.height, x, y); x += columns[c] + gap })
    y += rows[r] + gap
  })
  return PNG.sync.write(png)
}

const panelOpen = (page) => page.evaluate(() => !!document.querySelector('[data-filter-panel]'))
const activeLabel = (page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName ?? null)
const inPanel = (page) => page.evaluate(() => { const p = document.querySelector('[data-filter-panel]'); return !!p && p.contains(document.activeElement) })

let browser
try {
  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.emulateTimezone('America/Sao_Paulo')
  await page.evaluateOnNewDocument(() => localStorage.removeItem('studyflow:historico-filtros'))
  const writes = []
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { writes.push(`${req.method()} ${req.url()}`); return req.abort() }
    const path = new URL(req.url()).pathname
    if (bodies[path]) return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(bodies[path]) })
    req.continue()
  })

  const enter = async (w, h, query = '') => {
    await page.setViewport({ width: w, height: h })
    await page.goto(`${APP}/historico${query}`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('button[aria-label^="Obras:"]')
    await page.evaluate(() => document.fonts.ready)
    await pause(120)
  }
  const closedBox = (page) => page.evaluate(() => {
    const strip = document.querySelector('button[aria-label^="Tags:"]').closest('.border-b')
    const after = strip.nextElementSibling.getBoundingClientRect()
    return { strip: Math.round(strip.getBoundingClientRect().height * 10) / 10, after: Math.round((after.top + scrollY) * 10) / 10 }
  })
  const openPanel = async (which) => {
    await page.click(`button[aria-label^="${which}:"]`)
    await page.waitForSelector('[data-filter-panel]')
    await pause(260)
  }

  for (const scheme of SCHEMES) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'no-preference' }])
    const prints = { Tags: { uma: [], varias: [] }, Obras: { uma: [], varias: [] } }
    for (const [w, h] of VIEWPORTS) {
      const sheet = isSheet(w, h)
      const expectedStrip = w < 640 ? 181 : 137
      for (const [which, states] of Object.entries(STATES)) {
        for (const [name, state] of Object.entries(states)) {
          const where = `${scheme} ${w}×${h} ${which} ${name}`
          await enter(w, h, state.query)
          const closed = await closedBox(page)
          check(closed.strip === expectedStrip, `${where}: faixa fechada ${closed.strip}, esperado ${expectedStrip}`)
          await openPanel(which)
          if (state.expand) {
            const arrow = await page.$('[data-filter-panel] button[aria-label="Subtags de ZF Contexto com um nome bem comprido para testar"]')
            check(!!arrow, `${where}: ▸ do contexto longo não encontrado`)
            if (arrow) { await arrow.click(); await pause(120) }
          }
          const m = await measure(page, which)
          const dark = await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)
          check(dark === (scheme === 'dark'), `${where}: a página está no tema ${dark ? 'escuro' : 'claro'}`)
          check(m.found, `${where}: painel não encontrado`)
          if (!m.found) continue
          check(m.mode === (sheet ? 'folha' : 'popover'), `${where}: modo ${m.mode}, esperado ${sheet ? 'folha' : 'popover'}`)
          check(m.strip === closed.strip, `${where}: a faixa mudou com o painel aberto (${closed.strip} → ${m.strip})`)
          check(Math.abs(m.after - closed.after) <= 0.5, `${where}: o que vem depois da faixa se moveu (${closed.after} → ${m.after})`)
          check(m.sideways <= 0, `${where}: rolagem lateral de ${m.sideways} px`)
          check(m.controls && m.expanded === 'true', `${where}: aria-controls/aria-expanded do gatilho (${m.controls}, ${m.expanded})`)
          const rows = which === 'Obras' ? ROWS.Obras : state.expand ? ROWS.TagsAberto : ROWS.Tags
          check(m.rows === rows, `${where}: ${m.rows} linhas no painel, esperado ${rows}`)
          check(m.shortRows === 0 && m.shortArrows === 0, `${where}: linhas < 44 px (${m.shortRows}) ou ▸ < 44 (${m.shortArrows})`)
          if (which === 'Tags') check(m.arrows >= 3 && m.rings.length === 2 && m.rings.every(Boolean), `${where}: anel do ▸ cortado pela área que rola (${m.rings})`)
          check(m.scrollable, `${where}: a lista não rola dentro do painel`)
          check(m.pronto && !m.prontoInScroll, `${where}: "Pronto" fora da tela, < 44 px ou dentro da área que rola`)
          check(m.hint >= 4.5, `${where}: contraste da dica ${m.hint.toFixed(2)}`)
          if (which === 'Tags') check(m.archived !== null && m.archived >= 4.5, `${where}: contraste de "(arquivada)" ${m.archived?.toFixed(2)}`)
          if (sheet) {
            check(m.tag === 'DIALOG' && m.modal && m.role === 'dialog' && m.ariaModal === 'true', `${where}: folha não é dialog modal (${m.tag} ${m.modal} ${m.role} ${m.ariaModal})`)
            check(m.title === which && m.titleVisible, `${where}: nome da folha "${m.title}" (visível ${m.titleVisible})`)
            check(m.handleHidden, `${where}: alça ausente ou sem aria-hidden`)
            check(m.backdropAlpha > 0.2, `${where}: fundo escurecido ausente (${m.backdropBg}, escurece ${m.backdropAlpha})`)
            check(m.panel.left >= -0.5 && m.panel.right <= w + 0.5 && m.panel.top >= -0.5 && Math.abs(m.panel.bottom - h) <= 0.5, `${where}: folha fora da janela ou solta do pé (${JSON.stringify(m.panel)})`)
            check(m.panel.height <= 0.85 * h + 1, `${where}: folha com ${m.panel.height} px, acima de 85% de ${h}`)
            if (m.scrollOverflow > 0) check(m.panel.height >= 0.85 * h - 2, `${where}: a lista rola mas a folha não chegou ao máximo (${m.panel.height})`)
            check(m.safeArea, `${where}: rodapé sem env(safe-area-inset-bottom)`)
            check(m.htmlOverflow === 'hidden' && m.gutter === 'stable', `${where}: página não travada (${m.htmlOverflow}, ${m.gutter})`)
            check(m.animation[0] === 'folha-sobe' && parseFloat(m.animation[1]) <= 0.2 && m.animation[2] === 'folha-fundo' && parseFloat(m.animation[3]) <= 0.2, `${where}: animação ${m.animation.join(' ')}`)
          } else {
            check(m.tag === 'DIV' && !m.modal && m.ariaModal === null, `${where}: popover modal (${m.tag} ${m.modal} ${m.ariaModal})`)
            check(m.htmlOverflow !== 'hidden', `${where}: a página travou com o popover`)
            check(m.panel.width <= 352.5, `${where}: popover com ${m.panel.width} px, acima de 22rem`)
            const left = Math.min(Math.max(m.trigger.left, m.stripBox.left), m.stripBox.right - m.panel.width)
            check(Math.abs(m.panel.left - left) <= 1, `${where}: popover em x ${m.panel.left}, esperado ${left}`)
            check(m.direction === 'down' && Math.abs(m.panel.top - (m.trigger.bottom + 6)) <= 1, `${where}: popover não está 6 px abaixo do gatilho (${m.direction}, ${m.panel.top} × ${m.trigger.bottom})`)
            check(m.panel.left >= m.main.left - 0.5 && m.panel.right <= m.main.right + 0.5 && m.panel.right <= m.vw + 0.5 && m.panel.bottom <= m.vh + 0.5, `${where}: popover fora da coluna ou da janela (${JSON.stringify(m.panel)} coluna ${JSON.stringify(m.main)})`)
            check(m.shadow !== 'none', `${where}: popover sem sombra`)
          }
          if (scheme === 'light' && name === 'nenhuma' && (which === 'Tags' || !sheet)) console.log(`  ${w}×${h} ${which}: ${m.mode}, painel ${Math.round(m.panel.top)}–${Math.round(m.panel.bottom)} × ${Math.round(m.panel.left)}–${Math.round(m.panel.right)}, útil ${m.useful} px, ${Math.floor(m.useful / 44)} de ${m.rows} linhas`)
          if (!FAST && PRINTS.some(([pw, ph]) => pw === w && ph === h) && (name === 'uma' || name === 'varias')) {
            const clip = w < 640 ? { x: 0, y: 0, width: w, height: h } : { x: Math.max(0, Math.floor(m.main.left - 24)), y: 0, width: Math.ceil(m.main.right - m.main.left + 48), height: h }
            await page.evaluate(() => document.activeElement?.blur())
            await pause(250)
            prints[which][name].push(PNG.sync.read(Buffer.from(await page.screenshot({ clip, captureBeyondViewport: false }))))
          }
          await page.keyboard.press('Escape')
          await pause(150)
          check(!(await panelOpen(page)), `${where}: Escape não fechou`)
        }
      }

      if (scheme !== 'light') continue
      const where = `${w}×${h}`
      if (sheet) {
        // ---------- Folha: foco preso, página parada, fechamentos, escolha na hora, outro gatilho inerte, animação reduzida
        await enter(w, h)
        await page.evaluate(() => window.scrollTo(0, 60))
        await pause(100)
        const y0 = await page.evaluate(() => scrollY)
        check(y0 === 60, `${where}: a página não rolou até 60 antes de abrir (${y0})`)
        await openPanel('Tags')
        check(await inPanel(page), `${where}: o foco não entrou na folha ao abrir`)
        const n = await page.evaluate(() => [...document.querySelectorAll('[data-filter-panel] button, [data-filter-panel] input')].filter((e) => !e.disabled).length)
        let inside = true
        for (let i = 0; i < n + 2; i++) { await page.keyboard.press('Tab'); if (!(await inPanel(page))) inside = false }
        for (let i = 0; i < n + 2; i++) { await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift'); if (!(await inPanel(page))) inside = false }
        check(n >= 12 && inside, `${where}: o foco saiu da folha com Tab/Shift+Tab (${n} focáveis)`)
        await page.mouse.move(w / 2, 6)
        await page.mouse.wheel({ deltaY: 500 })
        await pause(250)
        check((await page.evaluate(() => scrollY)) === y0, `${where}: a roda do mouse sobre o fundo rolou a página`)
        const other = await page.evaluate(() => { const t = document.querySelector('button[aria-label^="Obras:"]').getBoundingClientRect(); const hit = document.elementFromPoint(t.left + t.width / 2, t.top + t.height / 2); return hit?.closest('[data-filter-panel]') ? 'folha' : hit?.closest('button[aria-label^="Obras:"]') ? 'gatilho' : hit?.tagName })
        check(other === 'folha', `${where}: o gatilho de Obras não está atrás da folha (${other})`)
        await page.click('[data-filter-panel] ul label input')
        await pause(200)
        check((await page.evaluate(() => new URLSearchParams(location.search).get('tags'))) !== null && (await panelOpen(page)), `${where}: a escolha não foi para a URL na hora, ou a folha fechou`)
        await page.mouse.click(w / 2, 6)
        await pause(250)
        check(!(await panelOpen(page)) && (await activeLabel(page))?.startsWith('Tags:'), `${where}: toque no fundo não fechou ou o foco não voltou (${await activeLabel(page)})`)
        check((await page.evaluate(() => [getComputedStyle(document.documentElement).overflow, document.querySelector('button[aria-label^="Tags:"]').getAttribute('aria-expanded')].join())) === 'visible,false', `${where}: página continua travada ou aria-expanded não voltou`)
        check((await page.evaluate(() => scrollY)) === y0, `${where}: a rolagem mudou depois de fechar a folha`)
        await openPanel('Obras')
        await page.evaluate(() => [...document.querySelectorAll('[data-filter-panel] button')].find((b) => b.textContent.trim() === 'Pronto').focus())
        await page.keyboard.press('Enter')
        await pause(200)
        check(!(await panelOpen(page)) && (await activeLabel(page))?.startsWith('Obras:'), `${where}: "Pronto" não fechou ou o foco não voltou ao gatilho de Obras`)
        await openPanel('Obras')
        await page.keyboard.press('Escape')
        await pause(200)
        check(!(await panelOpen(page)) && (await activeLabel(page))?.startsWith('Obras:') && (await page.evaluate(() => document.querySelector('button[aria-label^="Obras:"]').getAttribute('aria-expanded'))) === 'false', `${where}: Escape na folha não fechou pelo mesmo caminho`)
        // O tema vai junto: emular só uma preferência zera as outras (a passada clara seguia no tema da máquina)
        await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }])
        await openPanel('Tags')
        const reduced = await page.evaluate(() => { const p = document.querySelector('[data-filter-panel]'); return [getComputedStyle(p).animationName, getComputedStyle(p, '::backdrop').animationName] })
        check(reduced.every((x) => x === 'none'), `${where}: animação com reduced-motion (${reduced})`)
        await page.keyboard.press('Escape')
        await pause(150)
        await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'no-preference' }])
      } else {
        // ---------- Popover: Tab para dentro e para fora, clique fora, outro gatilho, Escape, topo fixo por cima
        await enter(w, h)
        await openPanel('Tags')
        check((await activeLabel(page))?.startsWith('Tags:'), `${where}: abrir o popover tirou o foco do gatilho`)
        await page.keyboard.press('Tab')
        check(await inPanel(page), `${where}: Tab do gatilho não entrou no popover`)
        await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift')
        check((await activeLabel(page))?.startsWith('Tags:') && (await panelOpen(page)), `${where}: Shift+Tab não voltou ao gatilho com o popover aberto`)
        const n = await page.evaluate(() => [...document.querySelectorAll('[data-filter-panel] button, [data-filter-panel] input')].filter((e) => !e.disabled).length)
        for (let i = 0; i < n + 1; i++) await page.keyboard.press('Tab')
        await pause(150)
        check(!(await panelOpen(page)) && (await activeLabel(page))?.startsWith('Obras:'), `${where}: Tab para fora não fechou o popover ou moveu o foco (${await activeLabel(page)})`)
        await openPanel('Tags')
        // Fora do painel e da barra de rolagem: a margem à esquerda da coluna, no pé da janela
        await page.mouse.click(8, h - 8)
        await pause(150)
        check(!(await panelOpen(page)) && !(await activeLabel(page))?.startsWith('Tags:'), `${where}: clique fora não fechou ou levou o foco ao gatilho`)
        await openPanel('Tags')
        await page.click('button[aria-label^="Obras:"]')
        await pause(200)
        check((await page.evaluate(() => document.querySelector('[data-filter-panel]')?.id === document.querySelector('button[aria-label^="Obras:"]').getAttribute('aria-controls') && document.querySelector('button[aria-label^="Tags:"]').getAttribute('aria-expanded') === 'false')), `${where}: o gatilho de Obras não abriu o seu painel num clique só`)
        await page.click('[data-filter-panel] ul label input')
        await pause(200)
        check((await page.evaluate(() => new URLSearchParams(location.search).get('obras'))) !== null && (await panelOpen(page)), `${where}: a escolha não foi para a URL na hora, ou o popover fechou`)
        await page.keyboard.press('Escape')
        await pause(150)
        check(!(await panelOpen(page)) && (await activeLabel(page))?.startsWith('Obras:'), `${where}: Escape dentro do popover não devolveu o foco`)
        await openPanel('Obras')
        await page.focus('button[aria-label^="Obras:"]')
        await page.keyboard.press('Escape')
        await pause(150)
        check(!(await panelOpen(page)) && (await activeLabel(page))?.startsWith('Obras:'), `${where}: Escape no gatilho não fechou o popover`)
        // Foco fora do painel e do gatilho (no Safari, clicar no gatilho não dá foco a ele): Escape fecha e leva o foco ao gatilho
        await openPanel('Tags')
        await page.evaluate(() => document.activeElement?.blur())
        await page.keyboard.press('Escape')
        await pause(150)
        check(!(await panelOpen(page)) && (await activeLabel(page))?.startsWith('Tags:'), `${where}: Escape com o foco no body não fechou o popover ou não levou o foco ao gatilho (${await activeLabel(page)})`)
        // Sem filtro (a lista longa deixa a página rolar), o popover aberto e a página rolada 200 px
        await enter(w, h)
        await openPanel('Tags')
        const covered = await page.evaluate(() => {
          window.scrollBy(0, 200)
          const bar = document.querySelector('header').parentElement
          const p = document.querySelector('[data-filter-panel]').getBoundingClientRect()
          const y = Math.max(p.top, 0) + 4
          if (y >= bar.getBoundingClientRect().bottom) return 'sem sobreposição'
          const hit = document.elementFromPoint(p.left + p.width / 2, y)
          return hit?.closest('[data-filter-panel]') ? 'popover' : bar.contains(hit) ? 'topo' : hit?.tagName
        })
        check(covered === 'topo', `${where}: ao rolar, o popover passa por cima do topo fixo (${covered})`)
        await page.keyboard.press('Escape')
        await pause(150)
      }
    }
    // A folha do tema: as linhas são Tags e Obras × uma e várias; as colunas, 320, 360 e 1280
    if (!FAST) {
      const grid = [prints.Tags.uma, prints.Tags.varias, prints.Obras.uma, prints.Obras.varias]
      check(grid.every((row) => row.length === PRINTS.length), `${scheme}: prints incompletos (${grid.map((r) => r.length)})`)
      writeFileSync(join(outDir, `flutuante-${scheme}.png`), sheetGrid(grid))
    }
  }

  if (SCHEMES.includes('light')) {
    // ---------- Calendário aberto em 1280×800: o gatilho desce e o popover abre para cima, sob o topo fixo e por cima do calendário
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }])
    await page.setViewport({ width: 1280, height: 800 })
    await page.goto(`${APP}/historico`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('button[aria-label^="Obras:"]')
    await page.click('button[aria-label="Calendário"]')
    await pause(200)
    const closed = await closedBox(page)
    await openPanel('Tags')
    const m = await measure(page, 'Tags')
    check(m.found && m.direction === 'up' && Math.abs(m.panel.bottom - (m.trigger.top - 6)) <= 1, `calendário aberto: popover não abriu para cima 6 px acima do gatilho (${m.direction}, ${m.panel?.bottom} × ${m.trigger?.top})`)
    check(m.found && m.panel.top >= m.reserved - 0.5 && m.panel.left >= m.main.left - 0.5 && m.panel.right <= m.main.right + 0.5, `calendário aberto: popover fora da área (${JSON.stringify(m.panel)}, topo ${m.reserved})`)
    check(m.found && m.strip === closed.strip, `calendário aberto: a faixa mudou com o popover (${closed.strip} → ${m.strip})`)
    const onTop = await page.evaluate(() => { const b = document.querySelector('button[aria-label="Calendário"]').getBoundingClientRect(); const p = document.querySelector('[data-filter-panel]').getBoundingClientRect(); const x = b.left + b.width / 2; const y = b.top + b.height / 2; if (x < p.left || x > p.right || y < p.top || y > p.bottom) return 'fora'; return document.elementFromPoint(x, y)?.closest('[data-filter-panel]') ? 'popover' : 'calendário' })
    check(onTop !== 'calendário', `calendário aberto: o botão do calendário aparece por cima do popover`)
    console.log(`  calendário aberto 1280×800: popover ${m.direction}, ${Math.round(m.panel.top)}–${Math.round(m.panel.bottom)}, útil ${m.useful} px`)
    await page.keyboard.press('Escape')
    await pause(150)

    // ---------- Cruzar o limite com o painel aberto fecha e devolve o foco
    await openPanel('Tags')
    await page.setViewport({ width: 600, height: 800 })
    await pause(300)
    check(!(await panelOpen(page)) && (await activeLabel(page))?.startsWith('Tags:'), `popover em 1280 → 600: não fechou ou o foco não voltou (${await activeLabel(page)})`)
    await openPanel('Obras')
    const mode = await page.evaluate(() => document.querySelector('[data-filter-panel]')?.dataset.filterPanel)
    await page.setViewport({ width: 1280, height: 800 })
    await pause(300)
    check(mode === 'folha' && !(await panelOpen(page)) && (await activeLabel(page))?.startsWith('Obras:'), `folha em 600 → 1280: não fechou ou o foco não voltou (${mode})`)
    check((await page.evaluate(() => getComputedStyle(document.documentElement).overflow)) === 'visible', 'depois de cruzar o limite a página continua travada')
  }

  check(errors.length === 0, `erros na página: ${errors.join(' | ')}`)
  check(writes.length === 0, `escritas na API: ${writes.join(' | ')}`)
} catch (error) {
  check(false, `exceção: ${error.message}`)
} finally {
  await browser?.close().catch(() => {})
}
console.log(`\n${ok} de ${ok + bad}`)
process.exitCode = bad === 0 && ok > 0 ? 0 : 1
