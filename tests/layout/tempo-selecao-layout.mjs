// Painel, seção "Seleções" (passo 6, fase 4): layout em 7 larguras (320 a 1280) × claro e escuro, janela real, em 4
// estados: dados (única e múltipla), longo (nomes de 30 letras, caminho de 3 níveis, a única com 7 opções e a
// "(nenhuma)": 8 linhas, da 6ª em diante no cinza e numa fatia só; a múltipla arquivada), vazio e falha com "Tentar de novo". Dados próprios (tests/selecoes-tempo-dados.mjs),
// apagados no fim e conferidos por prefixo e pelas contagens totais. Confere: sem rolagem lateral (página e
// contêineres), nada fora da coluna, tabela dentro do contêiner, fonte >= 12px, folga do anel de foco e alvo de 44px
// do botão, o vão de 2px entre os segmentos, a barra com "outros" numa fatia só, e que o estado esperado montou.
// No pixel (390px, os dois temas): segmentos e barras >= 3:1 com o fundo e na cor do token, bolinhas >= 3,5:1, texto
// >= 4,5:1. Grava em tests/out/p6-prints/ uma folha por tema (320, 360 e 1280 × os 4 estados).
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'
import pngjs from 'pngjs'
import { API, APP, CHROME, out } from '../config.mjs'
import { launch } from '../sessao.mjs'
import { cleanSelecoesTempo, counts, EMPTY_WEEK, LAYOUT, leftovers, seedSelecoesTempo, WEEK } from '../selecoes-tempo-dados.mjs'

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL ausente: rode com --env-file=backend/.env (os dados são inseridos pelo banco)')
  process.exit(2)
}
const { PNG } = pngjs
let ok = 0, bad = 0
const check = (cond, msg) => { cond ? ok++ : bad++; if (!cond) console.log('FALHOU', msg) }
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
if (Object.values(await leftovers(pool)).some((n) => n > 0)) await cleanSelecoesTempo(pool) // rodada interrompida
const before = await counts(pool)

const WIDTHS = Number(process.env.TSL_SO_320) ? [320] : [320, 360, 375, 414, 640, 768, 1280]
const PRINT_WIDTHS = [320, 360, 1280]
const states = {
  dados: { path: `/painel?periodo=semana&inicio=${WEEK}`, layout: false },
  longo: { path: `/painel?periodo=semana&inicio=${WEEK}`, layout: true },
  vazio: { path: `/painel?periodo=semana&inicio=${EMPTY_WEEK}`, layout: false },
  falha: { path: `/painel?periodo=semana&inicio=${WEEK}`, layout: false },
}
const luminance = ([r, g, b]) => {
  const f = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
const ratio = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
const rgb = (css) => css.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number)
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 2)
const outDir = out('p6-prints')
mkdirSync(outDir, { recursive: true })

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
  await page.emulateTimezone('America/Sao_Paulo')
  let failing = false
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    if (failing && req.url().startsWith(`${API}/dashboard/tempo-por-selecao`)) {
      return req.respond({ status: 500, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"error":"x"}' })
    }
    req.continue()
  })
  const enter = async (state, width, height = 900) => {
    failing = state === states.falha
    await page.setViewport({ width, height })
    await page.goto(`${APP}${state.path}`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('main section[aria-label="Seleções"]', { timeout: 15000 })
    for (let i = 0; i < 60; i++) {
      if (await page.evaluate(() => { const s = document.querySelector('section[aria-label="Seleções"]'); return !!s && !s.textContent.includes('Carregando') })) break
      await pause(100)
    }
    await pause(200)
  }
  const measure = () => page.evaluate(() => {
    const de = document.documentElement
    const main = document.querySelector('main').getBoundingClientRect()
    const section = document.querySelector('section[aria-label="Seleções"]')
    if (!section) return null
    const all = [...section.querySelectorAll('*')].filter((e) => !e.closest('.sr-only'))
    const outside = all.filter((e) => {
      const r = e.getBoundingClientRect()
      return r.width > 0 && (r.right > main.right + 0.5 || r.left < main.left - 0.5)
    }).map((e) => e.tagName + ':' + (e.textContent ?? '').slice(0, 15))
    const scrollers = all.filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => e.tagName + ':' + (e.textContent ?? '').slice(0, 15))
    const tables = [...section.querySelectorAll('table')].map((t) => {
      const st = getComputedStyle(t.parentElement)
      const content = t.parentElement.getBoundingClientRect().width - ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((sum, k) => sum + parseFloat(st[k]), 0)
      return t.getBoundingClientRect().width - content
    })
    const minFont = Math.min(...all.filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())).map((e) => parseFloat(getComputedStyle(e).fontSize)))
    const buttons = [...section.querySelectorAll('button')].map((el) => {
      const r = el.getBoundingClientRect()
      let a = el.parentElement, min = Math.min(de.clientWidth - r.right, r.left)
      while (a && a !== document.body) {
        const st = getComputedStyle(a)
        if (st.overflowX !== 'visible' || st.overflowY !== 'visible') {
          const b = a.getBoundingClientRect()
          min = Math.min(min, r.left - b.left, b.right - r.right, r.top - b.top, b.bottom - r.bottom)
        }
        a = a.parentElement
      }
      return { min, height: r.height }
    })
    const stacked = [...section.querySelectorAll('[data-selection-time="unica"] [role="img"]')].map((bar) => {
      const rects = [...bar.children].map((c) => c.getBoundingClientRect())
      return { count: rects.length, gaps: rects.slice(1).map((r, i) => r.left - rects[i].right), height: bar.getBoundingClientRect().height }
    })
    const bars = [...section.querySelectorAll('[data-selection-time="multipla"] [role="img"] > div')].length
    const lastDots = [...section.querySelectorAll('[data-selection-time="unica"] tbody tr span[aria-hidden="true"]')].map((d) => getComputedStyle(d).backgroundColor)
    const probe = document.createElement('span'); document.body.append(probe)
    probe.style.backgroundColor = 'var(--categoria-outros)'
    const others = getComputedStyle(probe).backgroundColor
    probe.remove()
    const lastSegment = section.querySelector('[data-selection-time="unica"] [role="img"] > div:last-child')
    return {
      scroll: de.scrollWidth - de.clientWidth, outside, scrollers, tables, minFont, buttons, stacked, bars,
      blocks: section.querySelectorAll('[data-selection-time]').length,
      rows: [...section.querySelectorAll('[data-selection-time="unica"] tbody tr')].length,
      othersDots: lastDots.filter((c) => c === others).length,
      lastSegmentOthers: lastSegment ? getComputedStyle(lastSegment).backgroundColor === others : false,
      text: section.textContent.replace(/\s+/g, ' '),
      alert: !!section.querySelector('[role="alert"]'),
    }
  })

  let seeded = null
  for (const scheme of ['light', 'dark']) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }])
    for (const [name, state] of Object.entries(states)) {
      if (seeded !== state.layout) { await seedSelecoesTempo(pool, { layout: state.layout }); seeded = state.layout }
      for (const width of WIDTHS) {
        await enter(state, width)
        const tag = `${width}px ${scheme} ${name}`
        const m = await measure()
        if (!m) { check(false, `${tag}: a seção Seleções não existe`); continue }
        check(m.scroll <= 0, `${tag}: rolagem lateral ${m.scroll}px`)
        check(m.outside.length === 0, `${tag}: fora da coluna ${m.outside.slice(0, 3)}`)
        check(m.scrollers.length === 0, `${tag}: contêiner com rolagem lateral ${m.scrollers.slice(0, 3)}`)
        check(m.tables.every((d) => d <= 0.5), `${tag}: tabela mais larga que o contêiner ${m.tables}`)
        check(m.minFont >= 12, `${tag}: fonte de ${m.minFont}px`)
        const tight = m.buttons.filter((b) => b.min < 4)
        check(tight.length === 0, `${tag}: foco com folga < 4px ${JSON.stringify(tight)}`)
        check(m.stacked.every((s) => s.gaps.every((g) => g >= 1.5 && g <= 2.5) && Math.abs(s.height - 12) < 0.5), `${tag}: vão entre os segmentos fora de 2px ou barra sem 12px ${JSON.stringify(m.stacked)}`)
        if (name === 'dados') check(m.blocks === 2 && m.stacked.length === 1 && m.stacked[0].count === 4 && m.bars === 4 && m.rows === 4 && m.text.includes('a soma pode passar de 100%'), `${tag}: dados não montaram ${JSON.stringify({ b: m.blocks, s: m.stacked, bars: m.bars })}`)
        if (name === 'longo') {
          check(m.blocks === 2 && m.rows === 8 && m.stacked[0]?.count === 6 && m.text.includes(LAYOUT.single) && m.text.includes(LAYOUT.options[0]) && m.text.includes(`${LAYOUT.root} › ${LAYOUT.sub} › ${LAYOUT.leaf}`) && m.text.includes('· arquivada'),
            `${tag}: longo não montou ${JSON.stringify({ b: m.blocks, r: m.rows, s: m.stacked })}`)
          check(m.othersDots === 3 && m.lastSegmentOthers, `${tag}: da 6ª à 8ª linha sem o cinza, ou a barra sem a fatia "outros" (${m.othersDots}, ${m.lastSegmentOthers})`)
        }
        if (name === 'vazio') check(m.blocks === 0 && m.text.includes('Nenhuma seleção escolhida nesta semana.'), `${tag}: vazio não montou`)
        if (name === 'falha') check(m.alert && m.buttons.length === 1 && m.buttons[0].height >= 44 && m.text.includes('Não foi possível carregar as seleções.'), `${tag}: falha com botão de 44px não montou ${JSON.stringify(m.buttons)}`)
      }
    }

    // ---------- contraste no pixel, em 390, com os dados normais
    if (seeded !== false) { await seedSelecoesTempo(pool, { layout: false }); seeded = false }
    await enter(states.dados, 390, 2400)
    await page.evaluate(() => document.querySelector('section[aria-label="Seleções"]').scrollIntoView({ block: 'start', behavior: 'instant' }))
    await pause(250)
    const png = PNG.sync.read(Buffer.from(await page.screenshot({ captureBeyondViewport: false })))
    const pixel = (x, y) => { const i = (png.width * Math.round(y) + Math.round(x)) * 4; return [png.data[i], png.data[i + 1], png.data[i + 2]] }
    const marks = await page.evaluate(() => {
      const box = (el) => { const r = el.getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, left: r.left, top: r.top, width: r.width, color: getComputedStyle(el).backgroundColor } }
      const s = document.querySelector('section[aria-label="Seleções"]')
      const chart = (kind) => s.querySelector(`[data-selection-time="${kind}"] [role="img"]`)
      return {
        segments: [...chart('unica').children].map(box),
        bars: [...chart('multipla').children].map((row) => box(row.querySelector('[style]'))),
        dots: [...s.querySelectorAll('tbody tr span[aria-hidden="true"]')].map(box),
        // O fundo: 4px acima da barra empilhada (o vão do bloco, sem nada desenhado)
        background: { x: chart('unica').getBoundingClientRect().left + 2, y: chart('unica').getBoundingClientRect().top - 4 },
        texts: ['intro', 'scope', 'warning'].map((k) => {
          const el = k === 'intro' ? s.querySelector(':scope > p') : k === 'scope' ? s.querySelector('[data-selection-time] > p') : [...s.querySelectorAll('[data-selection-time] > p')].find((p) => p.textContent.includes('100%'))
          const range = document.createRange(); range.selectNodeContents(el)
          const r = [...range.getClientRects()].find((x) => x.width > 4)
          return { k, left: Math.floor(r.left), top: Math.floor(r.top), right: Math.ceil(r.right), bottom: Math.ceil(r.bottom) }
        }),
      }
    })
    const bg = pixel(marks.background.x, marks.background.y)
    const worst = (list, min, label) => {
      const values = list.map((mk) => ({ v: ratio(pixel(mk.cx, mk.cy), bg), token: near(pixel(mk.cx, mk.cy), rgb(mk.color)) }))
      check(values.length >= 4 && values.every((x) => x.v >= min), `contraste ${scheme}, ${label}: ${values.map((x) => x.v.toFixed(2))} (mínimo ${min})`)
      check(values.every((x) => x.token), `${scheme}, ${label}: o pixel lido não é a cor do token`)
      console.log(`contraste ${scheme}, ${label}: menor ${Math.min(...values.map((x) => x.v)).toFixed(2)}`)
    }
    worst(marks.segments, 3, 'segmentos da barra empilhada')
    worst(marks.bars, 3, 'barras da múltipla')
    worst(marks.dots, 3.5, 'bolinhas da tabela')
    for (const area of marks.texts) {
      let best = 0, ink = 0
      for (let x = area.left; x < area.right; x++) for (let y = area.top; y < area.bottom; y++) {
        const v = ratio(pixel(x, y), bg)
        best = Math.max(best, v)
        if (v >= 3) ink++
      }
      check(best >= 4.5 && ink > 15, `contraste ${scheme}, texto ${area.k}: ${best.toFixed(2)} com ${ink} pixels`)
      console.log(`contraste ${scheme}, texto ${area.k}: ${best.toFixed(2)}`)
    }

    // ---------- folha: 320, 360 e 1280 × os 4 estados
    const grid = []
    for (const [name, state] of Object.entries(states)) {
      if (seeded !== state.layout) { await seedSelecoesTempo(pool, { layout: state.layout }); seeded = state.layout }
      const row = []
      for (const width of PRINT_WIDTHS) {
        await enter(state, width, 2400)
        await page.evaluate(() => { document.activeElement?.blur(); document.querySelector('section[aria-label="Seleções"]').scrollIntoView({ block: 'start', behavior: 'instant' }) })
        await pause(250)
        const box = await page.evaluate(() => { const b = document.querySelector('section[aria-label="Seleções"]').getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height, scrolled: scrollY, view: innerHeight } })
        if (box.y + box.height > box.view - 90) throw new Error(`${name} ${width}: a seção não coube na janela do print (${JSON.stringify(box)})`)
        row.push(PNG.sync.read(Buffer.from(await page.screenshot({ clip: { x: Math.max(0, box.x - 8), y: box.y + box.scrolled - 8, width: box.width + 16, height: box.height + 16 }, captureBeyondViewport: false }))))
      }
      grid.push(row)
    }
    writeFileSync(join(outDir, `selecoes-${scheme}.png`), sheet(grid))
  }
} catch (err) {
  check(false, `erro: ${err.message}`)
} finally {
  await browser?.close()
  await cleanSelecoesTempo(pool)
  const left = await leftovers(pool)
  check(Object.values(left).every((n) => n === 0), `linhas com o prefixo dos dados temporários: ${JSON.stringify(left)}`)
  const after = await counts(pool)
  check(JSON.stringify(after) === JSON.stringify(before), `contagens totais mudaram: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`)
  await pool.end()
  console.log(`${ok} de ${ok + bad}`)
  process.exitCode = bad === 0 && ok > 0 ? 0 : 1
}
