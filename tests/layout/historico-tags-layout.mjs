// Layout do filtro de tags do Histórico em 7 larguras (320 a 1280), claro e escuro, janela real (barra de rolagem clássica).
// Respostas INJETADAS de GET /executions, /time-entries e /tags (nada é gravado). Estados: fechado, aberto (contexto aberto, com
// filha incluída, arquivada e "· 1 escolhida"), uma tag, várias, nome longo e lista vazia. Confere:
//  - posição: o gatilho fica numa linha abaixo da Frequência; de 640 em diante, lado a lado com o de Obras, cada um com no máximo
//    metade da linha; a faixa de filtros tem a MESMA altura fechada, com uma, com várias, com o nome longo e com a Frequência
//    marcada ("Sem frequência") junto de um nome de 30 letras (o chip corta, não quebra);
//  - alvos: gatilho e seletor de Frequência com ≥ 44 px cada, medidos por elementFromPoint, sem um invadir o outro; linhas do painel
//    ≥ 44 px; ▸ com 44 × 44; "Pronto" ≥ 44;
//  - nada passa da coluna (a folha, abaixo de 640, da janela) nem da tela (sem rolagem lateral), nome longo quebra no painel e
//    trunca no gatilho; a faixa não muda de altura com o painel aberto (ele flutua; o gatilho se mede antes de abrir);
//  - anel de foco inteiro no gatilho, no ▸ e no "Pronto";
//  - contraste: chip ativo (fundo ≥ 3 com a página, texto ≥ 4,5, as mesmas cores do chip de Período marcado), textos do painel em
//    tinta-suave (dica, " · incluída", "(arquivada)", "· 1 escolhida") e a linha "N registros em N dias" ≥ 4,5;
//  - a linha fica abaixo da faixa e acima do primeiro cartão.
// Folhas em tests/out/ht-prints/tags-light.png e -dark.png (320, 360 e 1280 × os 6 estados).
// Uso: node --env-file=backend/.env tests/layout/historico-tags-layout.mjs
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
const outDir = out('ht-prints')
mkdirSync(outDir, { recursive: true })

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
const T = { I: id(201), E: id(202), V: id(203), J: id(204), M: id(205), L: id(206), LS: id(207), A: id(208), W: id(209) }
const tag = (tid, name, parentId, level, active = true) => ({ id: tid, name, parentId, level, active, tracksPhase: false, tracksWorkout: false })
const LONG = 'ZTContextoComNomeLongoSemEspac'
const TAGS = [
  tag(T.I, 'ZT Idiomas', null, 1), tag(T.E, 'Inglês', T.I, 2), tag(T.V, 'Verbos', T.E, 3), tag(T.W, 'Escrita', T.E, 3),
  tag(T.J, 'Japonês', T.I, 2), tag(T.M, 'ZT Música', null, 1), tag(T.L, LONG, null, 1), tag(T.LS, 'SubtagComNomeLongoTambemXYZW1', T.L, 2),
  tag(T.A, 'ZT Antiga', null, 1, false),
]
const RECORDS = [
  ['htl inglês verbos', 0, T.I, [T.E, T.V]], ['htl inglês', -1, T.I, [T.E]], ['htl japonês', -2, T.I, [T.J]],
  ['htl música', 0, T.M, []], ['htl longo', -3, T.L, [T.LS]], ['htl antiga', -9, T.A, []],
].map(([title, offset, rootTagId, tagIds], i) => ({
  ...template, id: id(i + 1), taskTitleAtTime: title, taskFrequencyAtTime: 'none', description: null,
  completedAt: new Date(`${addDays(todayKey, offset)}T10:00:00-03:00`).toISOString(),
  rootTagId, tagIds, phase: null, measure: null, workout: null, selections: [], workId: null, linkUrl: null,
}))
const bodies = { '/api/executions': RECORDS, '/api/time-entries': [], '/api/tags': TAGS }

// HTL_SO_320=1: só 320 e sem folha (para as mutações)
const ONLY_320 = process.env.HTL_SO_320 === '1'
const WIDTHS = ONLY_320 ? [320] : [320, 360, 375, 414, 640, 768, 1280]
const PRINT_WIDTHS = [320, 360, 1280]
// estado: query da URL e se abre o painel (com o contexto ZT Idiomas aberto)
const STATES = {
  fechado: { query: '' },
  aberto: { query: `?tags=${T.I},${T.LS}`, panel: true },
  uma: { query: `?tags=${T.E}` },
  varias: { query: `?tags=${T.E},${T.M}` },
  longo: { query: `?tags=${T.LS}` },
  // A Frequência marcada com o chip mais largo e um nome de 30 letras (o caso que quebrava a linha a partir de 640)
  freqLongo: { query: `?tags=${T.L}`, frequency: 'none' },
  vazia: { query: `?tags=${T.W}` },
}

const helpers = `
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const solid = (css) => { ctx.globalAlpha = 1; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 1, 1); ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3) }
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05) }
  const backdrop = (el) => { for (let a = el; a; a = a.parentElement) { const bg = getComputedStyle(a).backgroundColor; if (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return solid(bg) } return solid(getComputedStyle(document.body).backgroundColor) }
  const textContrast = (el) => el ? contrast(solid(getComputedStyle(el).color), backdrop(el)) : 0
  // Altura do alvo: pixels seguidos, na vertical pelo centro, em que o toque cai no próprio controle
  const target = (el) => {
    const r = el.getBoundingClientRect(); const x = r.left + r.width / 2
    let top = null; let bottom = null
    for (let y = Math.floor(r.top) - 16; y <= Math.ceil(r.bottom) + 16; y++) {
      const hit = document.elementFromPoint(x, y)
      const mine = !!hit && (hit === el || el.contains(hit))
      if (mine && top === null) top = y
      if (mine) bottom = y
      if (!mine && top !== null && y > r.bottom) break
    }
    return top === null ? { h: 0, top: null, bottom: null } : { h: bottom - top + 1, top, bottom }
  }
`

const measure = (page) => page.evaluate(`(() => {
  ${helpers}
  const vw = document.documentElement.clientWidth
  const trigger = document.querySelector('button[aria-label^="Tags:"]')
  const select = document.querySelector('select[aria-label="Frequência"]')
  if (!trigger || !select) return { found: false }
  const strip = trigger.closest('.border-b')
  const column = document.querySelector('main').getBoundingClientRect()
  const tr = trigger.getBoundingClientRect()
  const sr = select.parentElement.getBoundingClientRect()
  trigger.scrollIntoView({ block: 'center' })
  const tt = target(trigger)
  const st = target(select)
  const cs = getComputedStyle(trigger)
  const chip = document.querySelector('[role="group"][aria-label="Período"] button[aria-pressed="true"]')
  const cc = chip ? getComputedStyle(chip) : null
  const filled = cs.backgroundColor !== 'rgba(0, 0, 0, 0)'
  const lineEl = [...document.querySelectorAll('main p')].find((p) => /^\\d+ registros? em \\d+ dias?$/.test(p.textContent.trim()))
  const firstCard = document.querySelector('main article')
  const label = trigger.querySelector('span')
  const block = trigger.closest('[data-tag-filter]')
  const works = document.querySelector('button[aria-label^="Obras:"]')
  const wr = works ? works.getBoundingClientRect() : null
  const row = block.parentElement.getBoundingClientRect()
  return {
    found: true,
    stripH: strip.getBoundingClientRect().height,
    tagsBelowFreq: tr.top >= sr.bottom - 0.5,
    besideWorks: !!wr && Math.abs((tr.top + tr.bottom) / 2 - (wr.top + wr.bottom) / 2) < 1 && tr.right <= wr.left,
    half: block.getBoundingClientRect().width <= (row.width - 24) / 2 + 0.5,
    blockW: block.getBoundingClientRect().width, rowW: row.width,
    trigger: { ...tt, w: tr.width, height: tr.height, right: tr.right, columnRight: column.right },
    select: st,
    overlap: tt.top !== null && st.top !== null && !(tt.top > st.bottom || st.top > tt.bottom),
    overflowX: document.documentElement.scrollWidth - vw,
    filled,
    fillVsPage: filled ? contrast(solid(cs.backgroundColor), backdrop(trigger.parentElement)) : null,
    textVsFill: filled ? contrast(solid(cs.color), solid(cs.backgroundColor)) : null,
    sameAsChip: filled && !!cc && cs.backgroundColor === cc.backgroundColor && cs.color === cc.color,
    truncated: label ? label.scrollWidth > label.clientWidth + 0.5 : false,
    line: lineEl ? { text: lineEl.textContent.trim(), contrast: textContrast(lineEl), below: lineEl.getBoundingClientRect().top >= strip.getBoundingClientRect().bottom - 0.5,
      aboveCard: !firstCard || lineEl.getBoundingClientRect().bottom <= firstCard.getBoundingClientRect().top + 0.5,
      inside: lineEl.getBoundingClientRect().right <= vw + 0.5 } : null,
  }
})()`)

const measurePanel = (page) => page.evaluate(`(() => {
  ${helpers}
  const fs = document.querySelector('[data-filter-panel]')
  if (!fs) return { found: false }
  const sheet = fs.dataset.filterPanel === 'folha'
  const vw = document.documentElement.clientWidth
  const column = document.querySelector('main').getBoundingClientRect()
  const fr = fs.getBoundingClientRect()
  const labels = [...fs.querySelectorAll('ul label')]
  const expand = [...fs.querySelectorAll('button[aria-label^="Subtags de"]')]
  const pronto = [...fs.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Pronto')
  const hint = fs.querySelector('p')
  const included = labels.find((l) => l.textContent.includes('· incluída'))
  const archived = [...fs.querySelectorAll('span')].find((s) => s.textContent.trim() === '(arquivada)')
  const chosen = [...fs.querySelectorAll('span')].find((s) => /· \\d+ escolhidas?$/.test(s.textContent.trim()))
  const longRow = labels.find((l) => l.textContent.includes('ZTContextoComNomeLongo'))
  return {
    found: true, labels: labels.length,
    shortLabels: labels.filter((l) => l.getBoundingClientRect().height < 44 - 0.5).map((l) => l.textContent.trim()),
    labelHits: labels.filter((l) => { const r = l.getBoundingClientRect(); l.scrollIntoView({ block: 'center' }); const q = l.getBoundingClientRect(); const h = document.elementFromPoint(q.left + Math.min(30, q.width / 2), q.top + q.height / 2); return !(h && l.contains(h)) }).map((l) => l.textContent.trim()),
    expand: expand.map((b) => { b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { w: r.width, h: r.height, hit: !!h && (h === b || b.contains(h)) } }),
    pronto: pronto ? pronto.getBoundingClientRect().height : 0,
    // A folha ocupa a largura da janela (até 576 px); o popover fica na coluna
    inside: sheet ? fr.left >= -0.5 && fr.right <= vw + 0.5 : fr.left >= column.left - 0.5 && fr.right <= column.right + 0.5 && fr.right <= vw + 0.5,
    labelsInside: labels.every((l) => l.getBoundingClientRect().right <= fr.right + 0.5),
    longRowInside: !!longRow && longRow.getBoundingClientRect().right <= fr.right + 0.5,
    overflowX: document.documentElement.scrollWidth - vw,
    contrast: { dica: textContrast(hint), incluida: textContrast(included), arquivada: textContrast(archived), escolhida: textContrast(chosen) },
  }
})()`)

const focusRing = (page, js) => page.evaluate(`(() => {
  const el = ${js}
  if (!el) return { focused: false }
  el.scrollIntoView({ block: 'center' })
  el.focus({ focusVisible: true })
  const s = getComputedStyle(el)
  const r = el.getBoundingClientRect()
  const off = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth)
  const vw = document.documentElement.clientWidth
  return { focused: document.activeElement === el, style: s.outlineStyle, width: parseFloat(s.outlineWidth), inside: r.left - off >= 0 && r.right + off <= vw }
})()`)

function sheet(grid) {
  const gap = 24
  const columns = grid[0].map((_, c) => Math.max(...grid.map((r) => r[c].width)))
  const rows = grid.map((r) => Math.max(...r.map((x) => x.height)))
  const png = new PNG({ width: columns.reduce((s, w) => s + w + gap, gap), height: rows.reduce((s, h) => s + h + gap, gap) })
  for (let i = 0; i < png.data.length; i += 4) png.data.set([128, 128, 128, 255], i)
  let y = gap
  grid.forEach((row, r) => {
    let x = gap
    row.forEach((image, c) => {
      PNG.bitblt(image, png, 0, 0, image.width, image.height, x, y)
      x += columns[c] + gap
    })
    y += rows[r] + gap
  })
  return PNG.sync.write(png)
}

let browser
try {
  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.emulateTimezone(TZ)
  await page.evaluateOnNewDocument(() => localStorage.removeItem('studyflow:historico-filtros'))
  const writes = []
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { writes.push(`${req.method()} ${req.url()}`); return req.abort() }
    const path = new URL(req.url()).pathname
    if (bodies[path]) return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(bodies[path]) })
    req.continue()
  })

  const enter = async (state, width, withPanel = true) => {
    await page.setViewport({ width, height: 1100 })
    await page.goto(`${APP}/historico${state.query}`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('button[aria-label^="Tags:"]')
    if (state.frequency) {
      await page.select('select[aria-label="Frequência"]', state.frequency)
      await page.waitForFunction(() => document.querySelector('select[aria-label="Frequência"]').parentElement.className.includes('bg-tinta'))
    }
    await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0) })
    if (state.panel && withPanel) await openPanel()
    await pause(120)
  }
  // O painel flutua (folha abaixo de 640, popover a partir dele); com a folha aberta o gatilho fica inerte, então o gatilho se
  // mede antes de abrir
  const openPanel = async () => {
    await page.evaluate(() => document.querySelector('button[aria-label^="Tags:"]').click())
    await page.waitForSelector('[data-filter-panel]')
    await page.evaluate(() => document.querySelector('button[aria-label="Subtags de ZT Idiomas"]').click())
    await page.waitForFunction(() => [...document.querySelectorAll('[data-filter-panel] ul label')].some((l) => l.textContent.includes('Inglês')))
    await page.evaluate(() => document.activeElement?.blur())
    await pause(250)
  }

  for (const scheme of ['light', 'dark']) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }])
    for (const width of WIDTHS) {
      const strips = {}
      for (const [name, state] of Object.entries(STATES)) {
        const t = `${scheme} ${width} ${name}`
        await enter(state, width, false)
        const m = await measure(page)
        check(m.found, `${t}: gatilho ou seletor de Frequência não encontrado`)
        if (!m.found) continue
        strips[name] = m.stripH
        check(m.tagsBelowFreq, `${t}: o gatilho devia ficar numa linha abaixo da Frequência`)
        if (width >= 640) {
          check(m.besideWorks, `${t}: de 640 em diante o gatilho devia ficar ao lado do de Obras, antes dele`)
          check(m.half, `${t}: de 640 em diante o bloco de Tags passa da metade da linha (${m.blockW} de ${m.rowW})`)
        }
        check(m.trigger.h >= 44, `${t}: alvo do gatilho com ${m.trigger.h} px de altura (esperado ≥ 44)`)
        check(m.trigger.w >= 44 - 0.5, `${t}: gatilho com ${m.trigger.w} px de largura (esperado ≥ 44)`)
        check(m.select.h >= 44, `${t}: alvo do seletor de Frequência com ${m.select.h} px (esperado ≥ 44; o gatilho não pode roubar)`)
        // A Frequência fica numa linha acima: as faixas verticais dos dois alvos não se cruzam
        check(!m.overlap, `${t}: os alvos do gatilho e da Frequência se sobrepõem (${JSON.stringify([m.trigger.top, m.trigger.bottom, m.select.top, m.select.bottom])})`)
        check(m.trigger.right <= m.trigger.columnRight + 0.5, `${t}: o gatilho passa da coluna (${m.trigger.right} > ${m.trigger.columnRight})`)
        check(m.overflowX <= 0, `${t}: rolagem lateral de ${m.overflowX} px`)
        if (name === 'fechado') check(!m.filled, `${t}: o gatilho tem fundo sem tag escolhida`)
        if (name !== 'fechado') {
          check(m.filled && m.sameAsChip, `${t}: o gatilho com tag escolhida devia ser o chip marcado, com as cores do chip de Período`)
          check(m.fillVsPage >= 3, `${t}: fundo do chip contra a página ${m.fillVsPage?.toFixed(2)} (esperado ≥ 3)`)
          check(m.textVsFill >= 4.5, `${t}: texto do chip ${m.textVsFill?.toFixed(2)} (esperado ≥ 4,5)`)
        }
        if (name === 'longo' || name === 'freqLongo') check(m.trigger.height <= 36.5 && (width > 320 || m.truncated), `${t}: o nome longo devia ficar numa linha só no chip (altura ${m.trigger.height}), cortado em 320 (${m.truncated})`)
        if (name === 'uma' || name === 'varias' || name === 'longo' || name === 'freqLongo') {
          check(!!m.line, `${t}: a linha "N registros em N dias" não apareceu`)
          if (m.line) {
            check(m.line.below && m.line.aboveCard, `${t}: a linha devia ficar abaixo da faixa e acima do 1º cartão`)
            check(m.line.inside, `${t}: a linha passa da tela`)
            check(m.line.contrast >= 4.5, `${t}: contraste da linha ${m.line.contrast.toFixed(2)} (esperado ≥ 4,5)`)
          }
        }
        if (name === 'vazia' || name === 'fechado') check(m.line === null, `${t}: a linha de contagem não devia aparecer`)
        const ring = await focusRing(page, `document.querySelector('button[aria-label^="Tags:"]')`)
        check(ring.focused && ring.style !== 'none' && ring.width >= 2 && ring.inside, `${t}: anel de foco do gatilho ${JSON.stringify(ring)}`)
        await page.evaluate(() => document.activeElement?.blur())

        if (state.panel) {
          await openPanel()
          const stripOpen = await page.evaluate(() => document.querySelector('button[aria-label^="Obras:"]').closest('.border-b').getBoundingClientRect().height)
          check(Math.abs(stripOpen - m.stripH) < 0.6, `${t}: a faixa mudou de altura com o painel aberto (${m.stripH} → ${stripOpen})`)
          const p = await measurePanel(page)
          check(p.found && p.labels >= 7, `${t}: painel com ${p.labels} linhas (esperado ≥ 7)`)
          if (!p.found) continue
          check(p.shortLabels.length === 0, `${t}: linhas do painel abaixo de 44 px: ${p.shortLabels.join(' | ')}`)
          check(p.labelHits.length === 0, `${t}: toque no meio da linha não cai na própria linha: ${p.labelHits.join(' | ')}`)
          check(p.expand.length >= 2 && p.expand.every((b) => b.w >= 44 - 0.5 && b.h >= 44 - 0.5 && b.hit), `${t}: ▸ ${JSON.stringify(p.expand)} (esperado 44 × 44 e o toque nele)`)
          check(p.pronto >= 44 - 0.5, `${t}: "Pronto" com ${p.pronto} px`)
          check(p.inside && p.labelsInside && p.longRowInside, `${t}: o painel ou uma linha passa da coluna (painel ${p.inside}, linhas ${p.labelsInside}, nome longo ${p.longRowInside})`)
          check(p.overflowX <= 0, `${t}: rolagem lateral de ${p.overflowX} px com o painel aberto`)
          for (const [k, v] of Object.entries(p.contrast)) check(v >= 4.5, `${t}: contraste ${k} ${v.toFixed(2)} (esperado ≥ 4,5)`)
          for (const js of [`document.querySelector('button[aria-label="Subtags de ZT Idiomas"]')`, `[...document.querySelectorAll('[data-filter-panel] button')].find((b) => b.textContent.trim() === 'Pronto')`]) {
            const r = await focusRing(page, js)
            check(r.focused && r.style !== 'none' && r.width >= 2 && r.inside, `${t}: anel de foco ${js.slice(0, 50)} ${JSON.stringify(r)}`)
          }
          await page.evaluate(() => document.activeElement?.blur())
        }
      }
      const closed = ['fechado', 'uma', 'varias', 'longo', 'freqLongo'].map((n) => strips[n])
      check(closed.every((h) => h !== undefined && Math.abs(h - closed[0]) < 0.6), `${scheme} ${width}: a faixa de filtros muda de altura entre fechado, uma, várias, nome longo e Frequência marcada com nome longo (${closed.join(', ')})`)
    }

    // ---------- folha: 320, 360 e 1280 × os 6 estados (da faixa até 220 px abaixo dela, ou até o fim do painel)
    if (ONLY_320) continue
    const grid = []
    for (const state of Object.values(STATES)) {
      const row = []
      for (const width of PRINT_WIDTHS) {
        await enter(state, width)
        const box = await page.evaluate(() => {
          const main = document.querySelector('main').getBoundingClientRect()
          const strip = document.querySelector('button[aria-label^="Tags:"]').closest('.border-b').getBoundingClientRect()
          const el = document.querySelector('[data-filter-panel]')
          if (el?.dataset.filterPanel === 'folha') return { x: 0, y: 0, width: document.documentElement.clientWidth, height: innerHeight }
          const panel = el?.getBoundingClientRect()
          const bottom = Math.min(main.bottom, (panel ? panel.bottom : strip.bottom) + 220)
          return { x: Math.max(0, main.left - 8), y: Math.max(0, strip.top - 60), width: Math.min(main.width + 16, document.documentElement.clientWidth), height: bottom - Math.max(0, strip.top - 60) }
        })
        row.push(PNG.sync.read(Buffer.from(await page.screenshot({ clip: box, captureBeyondViewport: false }))))
      }
      grid.push(row)
    }
    writeFileSync(join(outDir, `tags-${scheme}.png`), sheet(grid))
  }
  check(writes.length === 0, `escritas na API: ${writes.join(' | ')}`)
} catch (error) {
  check(false, `exceção: ${error.message}`)
} finally {
  await browser?.close().catch(() => {})
}
console.log(`\n${ok} de ${ok + bad}`)
process.exitCode = bad === 0 && ok > 0 ? 0 : 1
