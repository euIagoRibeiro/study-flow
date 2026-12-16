// Layout da seção "Dias por tag" do Painel em 7 larguras (320 a 1280), claro e escuro, janela real (barra de rolagem
// clássica). Resposta INJETADA de GET /dashboard/dias-por-tag e tags inventadas ("ZD …") somadas às reais (nada é
// gravado), com valores no limite: 365 dias, "1 jan a 31 dez", 312h45 e nomes de 30 caracteres. Estados: contextos (com
// a arquivada), contexto aberto (caminho longo e a linha "Em X · 365 dias · 1 jan a 31 dez"), vazio e falha. Confere:
// sem rolagem lateral; a tabela e a linha do contexto dentro da coluna; Dias e Tempo numa linha só; o intervalo numa linha,
// ou em duas (cortado no " a ") só abaixo de 360 e com 13 caracteres ou mais; o nome
// quebra dentro da própria célula sem invadir a vizinha; o alvo do nome que abre o contexto com ≥ 44 px, sem passar da
// própria linha da tabela; anel de foco inteiro; contraste no pixel ≥ 4,5 (introdução, intervalo, "(arquivada)", linha do
// contexto, vazio), e intervalo, "(arquivada)" e introdução na cor do token tinta-suave. Imprime quantas linhas a linha do contexto ocupa em cada largura. DTL_SO_320=1: só 320, sem folha.
// Folhas em tests/out/dt-prints/dias-light.png e -dark.png (320, 360 e 1280 × 4 estados).
// Uso: node --env-file=backend/.env tests/layout/dias-tag-layout.mjs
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
const outDir = out('dt-prints')
mkdirSync(outDir, { recursive: true })

const realTags = await (await apiFetch(`${API}/tags`)).json()
const template = realTags[0]
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const T = { L: id(801), LS: id(802), LSS: id(803), V: id(804), X: id(805), E: id(806) }
const tag = (tid, name, parentId, level, active = true) => ({ ...template, id: tid, name, parentId, level, active, tracksPhase: false, tracksWorkout: false })
const MINE = [
  tag(T.L, 'ZDContextoComNomeLongoSemEspac', null, 1), tag(T.LS, 'SubtagComNomeLongoTambemXYZW1', T.L, 2),
  tag(T.LSS, 'TemaDeTerceiroNivelBemLongoZZ', T.LS, 3), tag(T.V, 'ZD Vestibular', null, 1),
  tag(T.X, 'ZDArquivadaComNomeLongoSemEsp', null, 1, false), tag(T.E, 'Inglês', T.V, 2),
]
const item = (tagId, days, firstDay, lastDay, seconds) => ({ tagId, days, firstDay, lastDay, seconds })
const ITEMS = [
  item(T.L, 365, '2025-01-01', '2025-12-31', 1125900), item(T.LS, 300, '2025-01-01', '2025-12-30', 900000),
  item(T.LSS, 120, '2025-02-28', '2025-11-30', 400000), item(T.V, 12, '2025-06-02', '2025-06-14', 52200),
  item(T.X, 1, '2025-06-05', '2025-06-05', 600), item(T.E, 2, '2025-05-31', '2025-06-03', 3000),
]
const ONLY_320 = process.env.DTL_SO_320 === '1'
const WIDTHS = ONLY_320 ? [320] : [320, 360, 375, 414, 640, 768, 1280]
const PRINT_WIDTHS = [320, 360, 1280]
const WEEK = '/painel?periodo=semana&inicio=2025-06-02'
const STATES = {
  contextos: { mode: 'dados', path: WEEK },
  contexto: { mode: 'dados', path: `${WEEK}&contexto=${T.L}` },
  vazio: { mode: 'vazio', path: WEEK },
  falha: { mode: 'falha', path: WEEK },
}

const helpers = `
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const solid = (css) => { ctx.globalAlpha = 1; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 1, 1); ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3) }
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05) }
  // Opaca: a mesma cor sobre preto e sobre branco
  const opaque = (css) => { const over = (base) => { ctx.globalAlpha = 1; ctx.fillStyle = base; ctx.fillRect(0, 0, 1, 1); ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).join() }; return over('#000') === over('#fff') }
  // O fundo de verdade: as camadas transparentes (ex.: o cartão de falha a 8%) compostas sobre a primeira opaca
  const backdrop = (el) => {
    const layers = []
    for (let a = el; a; a = a.parentElement) { const bg = getComputedStyle(a).backgroundColor; if (bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent') continue; layers.push(bg); if (opaque(bg)) break }
    if (!layers.length || !opaque(layers.at(-1))) layers.push(getComputedStyle(document.body).backgroundColor)
    ctx.globalAlpha = 1; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 1, 1)
    for (const css of layers.reverse()) { ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1) }
    return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3)
  }
  const textContrast = (el) => el ? contrast(solid(getComputedStyle(el).color), backdrop(el)) : 0
  // Linhas do TEXTO (não da célula, que cresce com a linha da tabela): as alturas distintas das caixas de linha
  const lines = (el) => { const r = document.createRange(); r.selectNodeContents(el); return new Set([...r.getClientRects()].filter((q) => q.width > 0).map((q) => Math.round(q.top))).size || 1 }
`

const measure = (page) => page.evaluate(`(() => {
  ${helpers}
  const section = document.querySelector('section[aria-label="Dias por tag"]')
  if (!section) return { found: false }
  section.scrollIntoView({ block: 'start' })
  const vw = document.documentElement.clientWidth
  const sr = section.getBoundingClientRect()
  const table = section.querySelector('table')
  const ctxLine = section.querySelector('[data-days-context]')
  const rows = table ? [...table.querySelectorAll('tbody tr')] : []
  // Dias e Tempo numa linha só; o intervalo em 1 linha, ou em 2 só onde ele tem o ponto de quebra (13+ caracteres)
  const cells = rows.map((tr) => { const range = tr.children[1].querySelector('span.block + span.block'); return { days: lines(tr.children[1].querySelector('span.block')), tempo: lines(tr.children[2]), range: lines(range), text: range.textContent } })
  const overlaps = rows.filter((tr) => {
    const [a, b, c] = [...tr.children].map((td) => td.getBoundingClientRect())
    return a.right > b.left + 0.5 || b.right > c.left + 0.5 || c.right > sr.right + 0.5
  }).length
  // Alvo do nome que abre o contexto: pixels seguidos, na vertical pelo centro, em que o toque cai no próprio botão
  const targets = rows.map((tr) => tr.querySelector('button')).filter(Boolean).map((btn) => {
    btn.scrollIntoView({ block: 'center' })
    const r = btn.getBoundingClientRect(); const row = btn.closest('tr').getBoundingClientRect(); const x = r.left + Math.min(20, r.width / 2)
    let top = null; let bottom = null
    for (let y = Math.floor(r.top) - 14; y <= Math.ceil(r.bottom) + 14; y++) {
      const hit = document.elementFromPoint(x, y)
      const mine = !!hit && (hit === btn || btn.contains(hit))
      if (mine && top === null) top = y
      if (mine) bottom = y
    }
    return { h: top === null ? 0 : bottom - top + 1, inside: top !== null && top >= row.top - 0.5 && bottom <= row.bottom + 0.5 }
  })
  section.scrollIntoView({ block: 'start' })
  const archived = [...section.querySelectorAll('span')].find((s) => s.textContent.trim() === '(arquivada)')
  const range = rows[0]?.children[1].querySelector('span.block + span.block')
  // A cor do token tinta-suave, lida de uma sonda com a classe dele (a sonda sai logo depois)
  const probe = document.createElement('span'); probe.className = 'text-tinta-suave'; section.append(probe)
  const suave = getComputedStyle(probe).color; probe.remove()
  const intro = section.querySelector(':scope > p')
  const empty = [...section.querySelectorAll('p')].find((p) => p.textContent.trim().startsWith('Nenhum dia'))
  const alert = section.querySelector('[role="alert"] p')
  return {
    found: true, rows: rows.length,
    overflowX: document.documentElement.scrollWidth - vw,
    tableInside: !table || table.getBoundingClientRect().right <= sr.right + 0.5,
    ctx: ctxLine ? { text: ctxLine.textContent.trim(), lines: lines(ctxLine), inside: ctxLine.getBoundingClientRect().right <= sr.right + 0.5, contrast: textContrast(ctxLine) } : null,
    cells, overlaps, targets,
    token: { introducao: getComputedStyle(intro).color === suave, intervalo: range ? getComputedStyle(range).color === suave : null, arquivada: archived ? getComputedStyle(archived).color === suave : null },
    contrast: { introducao: textContrast(intro), intervalo: range ? textContrast(range) : null, arquivada: archived ? textContrast(archived) : null, vazio: empty ? textContrast(empty) : null, falha: alert ? textContrast(alert) : null },
  }
})()`)

const focusRing = (page) => page.evaluate(`(() => {
  const el = document.querySelector('section[aria-label="Dias por tag"] tbody button')
  if (!el) return { focused: false }
  el.scrollIntoView({ block: 'center' })
  el.focus({ focusVisible: true })
  const s = getComputedStyle(el)
  const r = el.getBoundingClientRect()
  const off = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth)
  return { focused: document.activeElement === el, style: s.outlineStyle, width: parseFloat(s.outlineWidth), inside: r.left - off >= 0 && r.right + off <= document.documentElement.clientWidth }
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
    row.forEach((image, c) => { PNG.bitblt(image, png, 0, 0, image.width, image.height, x, y); x += columns[c] + gap })
    y += rows[r] + gap
  })
  return PNG.sync.write(png)
}

let browser
try {
  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.emulateTimezone('America/Sao_Paulo')
  let mode = 'dados'
  const writes = []
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { writes.push(`${req.method()} ${req.url()}`); return req.abort() }
    const url = new URL(req.url())
    const json = (body, status = 200) => req.respond({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname === '/api/tags') return json([...realTags, ...MINE])
    if (url.pathname === '/api/dashboard/dias-por-tag') {
      if (mode === 'dados') return json({ items: ITEMS })
      if (mode === 'vazio') return json({ items: [] })
      return json({ error: 'x' }, 500)
    }
    req.continue()
  })
  const enter = async (state, width) => {
    mode = state.mode
    await page.setViewport({ width, height: 1400 })
    await page.goto(`${APP}${state.path}`, { waitUntil: 'networkidle0' })
    await page.waitForFunction(() => { const s = document.querySelector('section[aria-label="Dias por tag"]'); return s && !s.textContent.includes('Carregando') })
    await page.evaluate(() => document.activeElement?.blur())
    await pause(100)
  }

  for (const scheme of ['light', 'dark']) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }])
    for (const width of WIDTHS) {
      for (const [name, state] of Object.entries(STATES)) {
        const t = `${scheme} ${width} ${name}`
        await enter(state, width)
        const m = await measure(page)
        check(m.found, `${t}: seção não encontrada`)
        if (!m.found) continue
        check(m.overflowX <= 0, `${t}: rolagem lateral de ${m.overflowX} px`)
        check(m.tableInside, `${t}: a tabela passa da coluna`)
        check(m.contrast.introducao >= 4.5, `${t}: contraste da introdução ${m.contrast.introducao.toFixed(2)}`)
        if (name === 'contextos') {
          check(m.rows === 3, `${t}: ${m.rows} linhas (esperado 3)`)
          check(m.cells.every((c) => c.days === 1 && c.tempo === 1), `${t}: Dias ou Tempo quebrou ${JSON.stringify(m.cells)}`)
          check(m.cells.every((c) => c.range === (width < 360 && c.text.length >= 13 ? 2 : 1)), `${t}: intervalo em linhas erradas ${JSON.stringify(m.cells.map((c) => [c.text, c.range]))} (2 só abaixo de 360 e com 13+ caracteres)`)
          check(m.overlaps === 0, `${t}: ${m.overlaps} linha(s) com células encostando ou passando da coluna`)
          check(m.targets.length === 3 && m.targets.every((x) => x.h >= 44 && x.inside), `${t}: alvos dos nomes ${JSON.stringify(m.targets)} (esperado ≥ 44 e dentro da própria linha)`)
          check(m.contrast.intervalo >= 4.5, `${t}: contraste do intervalo ${m.contrast.intervalo?.toFixed(2)}`)
          check(m.token.intervalo === true && m.token.arquivada === true && m.token.introducao === true, `${t}: intervalo, "(arquivada)" ou introdução fora do token tinta-suave ${JSON.stringify(m.token)}`)
          check(m.contrast.arquivada >= 4.5, `${t}: contraste de "(arquivada)" ${m.contrast.arquivada?.toFixed(2)}`)
          const ring = await focusRing(page)
          check(ring.focused && ring.style !== 'none' && ring.width >= 2 && ring.inside, `${t}: anel de foco ${JSON.stringify(ring)}`)
          await page.evaluate(() => document.activeElement?.blur())
        }
        if (name === 'contexto') {
          check(m.rows === 2, `${t}: ${m.rows} linhas (esperado 2)`)
          check(!!m.ctx && m.ctx.text === 'Em ZDContextoComNomeLongoSemEspac · 365 dias · 1 jan a 31 dez', `${t}: linha do contexto "${m.ctx?.text}"`)
          check(!!m.ctx && m.ctx.inside, `${t}: a linha do contexto passa da coluna`)
          check(!!m.ctx && m.ctx.contrast >= 4.5, `${t}: contraste da linha do contexto ${m.ctx?.contrast.toFixed(2)}`)
          check(m.overlaps === 0 && m.cells.every((c) => c.days === 1 && c.tempo === 1 && c.range === (width < 360 && c.text.length >= 13 ? 2 : 1)), `${t}: células ${JSON.stringify(m.cells.map((c) => [c.text, c.range]))}, encostando ${m.overlaps}`)
          if (scheme === 'light') console.log(`linha do contexto em ${width}: ${m.ctx?.lines} linha(s)`)
        }
        if (name === 'vazio') check(m.contrast.vazio >= 4.5, `${t}: contraste do vazio ${m.contrast.vazio?.toFixed(2)}`)
        if (name === 'falha') check(m.contrast.falha >= 4.5, `${t}: contraste da falha ${m.contrast.falha?.toFixed(2)}`)
      }
    }
    if (ONLY_320) continue
    const grid = []
    for (const state of Object.values(STATES)) {
      const row = []
      for (const width of PRINT_WIDTHS) {
        await enter(state, width)
        await page.evaluate(() => document.querySelector('section[aria-label="Dias por tag"]').scrollIntoView({ block: 'start' }))
        await pause(150)
        const box = await page.evaluate(() => { const b = document.querySelector('section[aria-label="Dias por tag"]').getBoundingClientRect(); return { x: Math.max(0, b.left - 8), y: Math.max(0, b.top - 8), width: b.width + 16, height: b.height + 16 } })
        row.push(PNG.sync.read(Buffer.from(await page.screenshot({ clip: box, captureBeyondViewport: false }))))
      }
      grid.push(row)
    }
    writeFileSync(join(outDir, `dias-${scheme}.png`), sheet(grid))
  }
  check(writes.length === 0, `escritas na API: ${writes.join(' | ')}`)
} catch (error) {
  check(false, `exceção: ${error.message}`)
} finally {
  await browser?.close().catch(() => {})
}
console.log(`\n${ok} de ${ok + bad}`)
process.exitCode = bad === 0 && ok > 0 ? 0 : 1
