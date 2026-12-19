// Layout do filtro por obra do Histórico em 6 larguras (320, 360, 375, 640, 768, 1280), claro e escuro, janela real (barra de
// rolagem clássica). Respostas INJETADAS de GET /executions, /time-entries, /tags e /works (nada é gravado; obras e tags
// inventadas). Estados: fechado, aberto (painel de obras), uma, duas, título de 100 caracteres, Frequência marcada ("Sem
// frequência") + título de 100, vazio, obras + tags (tag de 30 letras e obra de 100). Confere:
//  - posição: o gatilho de Obras fica abaixo da Frequência; abaixo de 640, numa linha própria abaixo do de Tags; de 640 em diante,
//    ao lado dele, cada um com no máximo metade da linha; a faixa de filtros tem a MESMA altura em todos os estados fechados;
//  - alvos: Obras, Tags e Frequência com ≥ 44 px cada (elementFromPoint), sem um invadir o outro; linhas do painel ≥ 44 px;
//  - nada passa da coluna (a folha, abaixo de 640, da janela) nem da tela; o título longo quebra no painel e é cortado no gatilho
//    (numa linha só); a faixa não muda de altura com o painel aberto (ele flutua; o gatilho se mede antes de abrir);
//  - anel de foco do gatilho e do "Pronto"; contraste do chip ativo (≥ 3 com a página, texto ≥ 4,5, as cores do chip de Período),
//    da dica, do status, do tipo e da linha "N registros em N dias" (≥ 4,5).
// Imprime a largura dos blocos de Tags e Obras e da linha (claro) para o relatório. HOL_SO_320=1: só 320 e sem folha (mutações).
// Folhas em tests/out/ho-prints/obras-light.png e -dark.png (320, 360 e 1280 × 7 estados).
// Uso: node --env-file=backend/.env tests/layout/historico-obras-layout.mjs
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
const outDir = out('ho-prints')
mkdirSync(outDir, { recursive: true })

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
const T = { K: id(501), Mg: id(502), I: id(503), L: id(504) }
const tag = (tid, name, parentId, level) => ({ id: tid, name, parentId, level, active: true, tracksPhase: false, tracksWorkout: false })
const LONG_TAG = 'ZTContextoComNomeLongoSemEspac'
const TAGS = [tag(T.K, 'ZT Leitura', null, 1), tag(T.Mg, 'Mangá', T.K, 2), tag(T.I, 'ZT Idiomas', null, 1), tag(T.L, LONG_TAG, null, 1)]
const LONG_TITLE = 'ZTObraComTituloMuitoLongoSemEspacos'.padEnd(100, 'X')
const W = { B: id(601), D: id(602), S1: id(603), S2: id(604), L: id(605), N: id(606) }
const work = (wid, title, status, defaultTagId) => ({ ...realWork, id: wid, title, status, defaultTagId, measureId: null, total: null, url: null, progress: null, records: 0, seconds: 0 })
const WORKS = [
  work(W.B, 'ZT Berserk', 'em_andamento', T.Mg), work(W.D, 'ZT Dune', 'em_andamento', T.K),
  work(W.S1, 'ZT Soul Eater', 'pausado', T.Mg), work(W.S2, 'ZT Soul Eater', 'concluido', T.K),
  work(W.L, LONG_TITLE, 'em_andamento', T.L), work(W.N, 'ZT Sem registro', 'abandonado', T.K),
]
const RECORDS = [
  ['hol berserk', 0, T.K, [T.Mg], W.B], ['hol dune', -1, T.I, [], W.D], ['hol soul pausada', -2, T.K, [T.Mg], W.S1],
  ['hol soul concluída', -3, T.K, [], W.S2], ['hol longo', -1, T.L, [], W.L],
].map(([title, offset, rootTagId, tagIds, workId], i) => ({
  ...template, id: id(i + 1), taskTitleAtTime: title, taskFrequencyAtTime: 'none', description: null,
  completedAt: new Date(`${addDays(todayKey, offset)}T10:00:00-03:00`).toISOString(),
  rootTagId, tagIds, phase: null, measure: null, workout: null, selections: [], workId, linkUrl: null,
}))
const bodies = { '/api/executions': RECORDS, '/api/time-entries': [], '/api/tags': TAGS, '/api/works': WORKS }

const ONLY_320 = process.env.HOL_SO_320 === '1'
const WIDTHS = ONLY_320 ? [320] : [320, 360, 375, 640, 768, 1280]
const PRINT_WIDTHS = [320, 360, 1280]
const STATES = {
  fechado: { query: '' },
  aberto: { query: `?obras=${W.B},${W.L}`, panel: true },
  uma: { query: `?obras=${W.B}` },
  duas: { query: `?obras=${W.B},${W.D}` },
  longo: { query: `?obras=${W.L}` },
  freqLongo: { query: `?obras=${W.L}`, frequency: 'none' },
  vazio: { query: `?obras=${W.N}` },
  obrasTags: { query: `?tags=${T.L}&obras=${W.L}` },
}
const CLOSED = ['fechado', 'uma', 'duas', 'longo', 'freqLongo', 'vazio', 'obrasTags']
const PRINT_STATES = ['fechado', 'aberto', 'uma', 'duas', 'longo', 'vazio', 'obrasTags']

const helpers = `
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const solid = (css) => { ctx.globalAlpha = 1; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 1, 1); ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3) }
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05) }
  const backdrop = (el) => { for (let a = el; a; a = a.parentElement) { const bg = getComputedStyle(a).backgroundColor; if (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return solid(bg) } return solid(getComputedStyle(document.body).backgroundColor) }
  const textContrast = (el) => el ? contrast(solid(getComputedStyle(el).color), backdrop(el)) : 0
  // Faixa do alvo: pixels seguidos, na vertical pelo centro, em que o toque cai no próprio controle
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
  const crosses = (a, b) => a.top !== null && b.top !== null && !(a.top > b.bottom || b.top > a.bottom)
`

const measure = (page) => page.evaluate(`(() => {
  ${helpers}
  const vw = document.documentElement.clientWidth
  const works = document.querySelector('button[aria-label^="Obras:"]')
  const tags = document.querySelector('button[aria-label^="Tags:"]')
  const select = document.querySelector('select[aria-label="Frequência"]')
  if (!works || !tags || !select) return { found: false }
  const strip = works.closest('.border-b')
  const column = document.querySelector('main').getBoundingClientRect()
  const wb = works.closest('[data-work-filter]'), tb = tags.closest('[data-tag-filter]')
  const row = wb.parentElement.getBoundingClientRect()
  const wr = works.getBoundingClientRect(), tr = tags.getBoundingClientRect(), sr = select.parentElement.getBoundingClientRect()
  works.scrollIntoView({ block: 'center' })
  const wt = target(works), tt = target(tags), st = target(select)
  const cs = getComputedStyle(works)
  const chip = document.querySelector('[role="group"][aria-label="Período"] button[aria-pressed="true"]')
  const cc = chip ? getComputedStyle(chip) : null
  const filled = cs.backgroundColor !== 'rgba(0, 0, 0, 0)'
  const lineEl = [...document.querySelectorAll('main p')].find((p) => /^\\d+ registros? em \\d+ dias?$/.test(p.textContent.trim()))
  const firstCard = document.querySelector('main article')
  const label = works.querySelector('span'), tagLabel = tags.querySelector('span')
  const cut = (l) => l.scrollWidth > l.clientWidth + 0.5
  return {
    found: true, stripH: strip.getBoundingClientRect().height,
    belowFreq: wr.top >= sr.bottom - 0.5 && tr.top >= sr.bottom - 0.5,
    belowTags: wr.top >= tr.bottom - 0.5,
    besideTags: Math.abs((wr.top + wr.bottom) / 2 - (tr.top + tr.bottom) / 2) < 1 && wb.getBoundingClientRect().left >= tb.getBoundingClientRect().right,
    half: wb.getBoundingClientRect().width <= (row.width - 24) / 2 + 0.5 && tb.getBoundingClientRect().width <= (row.width - 24) / 2 + 0.5,
    widths: { tags: Math.round(tb.getBoundingClientRect().width), obras: Math.round(wb.getBoundingClientRect().width), linha: Math.round(row.width) },
    works: { ...wt, w: wr.width, height: wr.height, right: wr.right }, tags: tt, select: st, columnRight: column.right,
    crossWT: crosses(wt, tt), crossWS: crosses(wt, st), crossTS: crosses(tt, st),
    overflowX: document.documentElement.scrollWidth - vw,
    filled,
    fillVsPage: filled ? contrast(solid(cs.backgroundColor), backdrop(works.parentElement)) : null,
    textVsFill: filled ? contrast(solid(cs.color), solid(cs.backgroundColor)) : null,
    sameAsChip: filled && !!cc && cs.backgroundColor === cc.backgroundColor && cs.color === cc.color,
    truncated: label ? cut(label) : false, tagTruncated: tagLabel ? cut(tagLabel) : false, tagHeight: tr.height,
    line: lineEl ? { contrast: textContrast(lineEl), below: lineEl.getBoundingClientRect().top >= strip.getBoundingClientRect().bottom - 0.5,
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
  const pronto = [...fs.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Pronto')
  const status = [...fs.querySelectorAll('span')].find((s) => s.textContent.trim() === '(pausada)')
  const type = [...fs.querySelectorAll('span')].find((s) => s.textContent.trim().startsWith('· '))
  const longRow = labels.find((l) => l.textContent.includes('ZTObraComTituloMuitoLongo'))
  return {
    found: true, labels: labels.length,
    shortLabels: labels.filter((l) => l.getBoundingClientRect().height < 44 - 0.5).map((l) => l.textContent.trim().slice(0, 30)),
    labelHits: labels.filter((l) => { l.scrollIntoView({ block: 'center' }); const q = l.getBoundingClientRect(); const h = document.elementFromPoint(q.left + Math.min(30, q.width / 2), q.top + q.height / 2); return !(h && l.contains(h)) }).map((l) => l.textContent.trim().slice(0, 30)),
    pronto: pronto ? pronto.getBoundingClientRect().height : 0,
    // A folha ocupa a largura da janela (até 576 px); o popover fica na coluna
    inside: sheet ? fr.left >= -0.5 && fr.right <= vw + 0.5 : fr.left >= column.left - 0.5 && fr.right <= column.right + 0.5 && fr.right <= vw + 0.5,
    labelsInside: labels.every((l) => l.getBoundingClientRect().right <= fr.right + 0.5),
    longRowInside: !!longRow && longRow.getBoundingClientRect().right <= fr.right + 0.5 && (() => { const sp = longRow.querySelector('span'); return sp.getBoundingClientRect().height > parseFloat(getComputedStyle(sp).lineHeight) * 1.5 })(),
    overflowX: document.documentElement.scrollWidth - vw,
    contrast: { dica: textContrast(fs.querySelector('p')), status: textContrast(status), tipo: textContrast(type) },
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
    await page.waitForSelector('button[aria-label^="Obras:"]')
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
    await page.evaluate(() => document.querySelector('button[aria-label^="Obras:"]').click())
    await page.waitForSelector('[data-filter-panel]')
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
        check(m.found, `${t}: gatilhos de Obras e Tags ou seletor de Frequência não encontrados`)
        if (!m.found) continue
        strips[name] = m.stripH
        if (scheme === 'light' && ['uma', 'longo', 'freqLongo', 'obrasTags'].includes(name)) console.log(`largura ${width} ${name}: Tags ${m.widths.tags} · Obras ${m.widths.obras} · linha ${m.widths.linha} · faixa ${Math.round(m.stripH)}`)
        check(m.belowFreq, `${t}: os gatilhos de Tags e Obras deviam ficar abaixo da Frequência`)
        if (width < 640) {
          check(m.belowTags, `${t}: abaixo de 640 o gatilho de Obras devia ficar numa linha própria, abaixo do de Tags`)
          check(!m.crossWT, `${t}: os alvos de Obras e Tags se sobrepõem (${JSON.stringify([m.works.top, m.works.bottom, m.tags.top, m.tags.bottom])})`)
        } else {
          check(m.besideTags, `${t}: de 640 em diante o gatilho de Obras devia ficar ao lado do de Tags, depois dele`)
          check(m.half, `${t}: de 640 em diante Tags e Obras devem ter no máximo metade da linha cada (${JSON.stringify(m.widths)})`)
        }
        check(!m.crossWS && !m.crossTS, `${t}: um alvo invade o da Frequência`)
        check(m.works.h >= 44 && m.tags.h >= 44 && m.select.h >= 44, `${t}: alvos com menos de 44 px (Obras ${m.works.h}, Tags ${m.tags.h}, Frequência ${m.select.h})`)
        check(m.works.w >= 44 - 0.5, `${t}: gatilho de Obras com ${m.works.w} px de largura`)
        check(m.works.right <= m.columnRight + 0.5, `${t}: o gatilho de Obras passa da coluna (${m.works.right} > ${m.columnRight})`)
        check(m.overflowX <= 0, `${t}: rolagem lateral de ${m.overflowX} px`)
        if (name === 'fechado') check(!m.filled, `${t}: o gatilho tem fundo sem obra escolhida`)
        else {
          check(m.filled && m.sameAsChip, `${t}: o gatilho com obra escolhida devia ser o chip marcado, com as cores do chip de Período`)
          check(m.fillVsPage >= 3, `${t}: fundo do chip contra a página ${m.fillVsPage?.toFixed(2)} (esperado ≥ 3)`)
          check(m.textVsFill >= 4.5, `${t}: texto do chip ${m.textVsFill?.toFixed(2)} (esperado ≥ 4,5)`)
        }
        if (['longo', 'freqLongo', 'obrasTags'].includes(name)) check(m.works.height <= 36.5 && m.truncated, `${t}: o título de 100 caracteres devia ficar numa linha só, cortado (altura ${m.works.height}, cortado ${m.truncated})`)
        if (name === 'obrasTags') check(m.tagHeight <= 36.5 && (width < 640 || m.tagTruncated), `${t}: a tag de 30 letras devia ficar numa linha só e, lado a lado, cortada (altura ${m.tagHeight}, cortada ${m.tagTruncated})`)
        if (['uma', 'duas', 'longo', 'freqLongo', 'obrasTags'].includes(name)) {
          check(!!m.line, `${t}: a linha "N registros em N dias" não apareceu`)
          if (m.line) {
            check(m.line.below && m.line.aboveCard && m.line.inside, `${t}: a linha devia ficar abaixo da faixa, acima do 1º cartão e dentro da tela`)
            check(m.line.contrast >= 4.5, `${t}: contraste da linha ${m.line.contrast.toFixed(2)}`)
          }
        }
        if (name === 'vazio' || name === 'fechado') check(m.line === null, `${t}: a linha de contagem não devia aparecer`)
        const ring = await focusRing(page, `document.querySelector('button[aria-label^="Obras:"]')`)
        check(ring.focused && ring.style !== 'none' && ring.width >= 2 && ring.inside, `${t}: anel de foco do gatilho ${JSON.stringify(ring)}`)
        await page.evaluate(() => document.activeElement?.blur())

        if (state.panel) {
          await openPanel()
          const stripOpen = await page.evaluate(() => document.querySelector('button[aria-label^="Obras:"]').closest('.border-b').getBoundingClientRect().height)
          check(Math.abs(stripOpen - m.stripH) < 0.6, `${t}: a faixa mudou de altura com o painel aberto (${m.stripH} → ${stripOpen})`)
          const p = await measurePanel(page)
          check(p.found && p.labels === 6, `${t}: painel com ${p.labels} linhas (esperado 6)`)
          if (!p.found) continue
          check(p.shortLabels.length === 0, `${t}: linhas do painel abaixo de 44 px: ${p.shortLabels.join(' | ')}`)
          check(p.labelHits.length === 0, `${t}: toque no meio da linha não cai nela: ${p.labelHits.join(' | ')}`)
          check(p.pronto >= 44 - 0.5, `${t}: "Pronto" com ${p.pronto} px`)
          check(p.inside && p.labelsInside && p.longRowInside, `${t}: o painel ou uma linha passa da coluna, ou o título longo não quebrou (painel ${p.inside}, linhas ${p.labelsInside}, longo ${p.longRowInside})`)
          check(p.overflowX <= 0, `${t}: rolagem lateral de ${p.overflowX} px com o painel aberto`)
          for (const [k, v] of Object.entries(p.contrast)) check(v >= 4.5, `${t}: contraste ${k} ${v.toFixed(2)} (esperado ≥ 4,5)`)
          const r = await focusRing(page, `[...document.querySelectorAll('[data-filter-panel] button')].find((b) => b.textContent.trim() === 'Pronto')`)
          check(r.focused && r.style !== 'none' && r.width >= 2 && r.inside, `${t}: anel de foco do "Pronto" ${JSON.stringify(r)}`)
          await page.evaluate(() => document.activeElement?.blur())
        }
      }
      const closed = CLOSED.map((n) => strips[n])
      check(closed.every((h) => h !== undefined && Math.abs(h - closed[0]) < 0.6), `${scheme} ${width}: a faixa de filtros muda de altura entre os estados (${CLOSED.map((n, i) => `${n} ${closed[i]}`).join(', ')})`)
    }

    // ---------- folha: 320, 360 e 1280 × 7 estados (da faixa até 220 px abaixo dela, ou até o fim do painel)
    if (ONLY_320) continue
    const grid = []
    for (const name of PRINT_STATES) {
      const row = []
      for (const width of PRINT_WIDTHS) {
        await enter(STATES[name], width)
        const box = await page.evaluate(() => {
          const main = document.querySelector('main').getBoundingClientRect()
          const strip = document.querySelector('button[aria-label^="Obras:"]').closest('.border-b').getBoundingClientRect()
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
    writeFileSync(join(outDir, `obras-${scheme}.png`), sheet(grid))
  }
  check(writes.length === 0, `escritas na API: ${writes.join(' | ')}`)
} catch (error) {
  check(false, `exceção: ${error.message}`)
} finally {
  await browser?.close().catch(() => {})
}
console.log(`\n${ok} de ${ok + bad}`)
process.exitCode = bad === 0 && ok > 0 ? 0 : 1
