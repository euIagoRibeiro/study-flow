// Layout da contagem de registros na linha da tag (tela de Tags, F1) em 7 larguras (320 a 1280), claro e escuro, janela
// real (barra de rolagem clássica). Tags inventadas ("ZF …", 3 níveis de nome longo, um de 30 caracteres sem espaço, com
// Fases, com Treino, arquivada e uma curta) e registros inventados (contagens de 0 a 128) INJETADOS nas respostas de
// GET /tags e /executions: nada é gravado (toda escrita é recusada). Regra: abaixo de 640 a contagem fica sempre embaixo
// do nome (e dos chips), com o mesmo recuo em todas as linhas e o bloco do nome com a largura toda; a partir de 640 ela
// fica na 1ª linha do nome, numa coluna à direita, todas à mesma distância da borda direita, sem encostar no ⋯ nem no
// nome. Sempre: nenhum nome cortado (sem reticências, sem texto fora da caixa), nada passando da linha, sem rolagem
// lateral, o nome que abre subtags com ≥ 44 px, os chips junto do nome e o contraste da contagem ≥ 4,5 no pixel.
// Imprime a altura das linhas com chip a partir de 640. TCL_SO_320=1: só 320, sem folha.
// Folhas em tests/out/f1-prints/tags-light.png e -dark.png (320, 360 e 1280).
// Uso: node --env-file=backend/.env tests/layout/tags-contagem-layout.mjs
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
const outDir = out('f1-prints')
mkdirSync(outDir, { recursive: true })

const realTags = await (await apiFetch(`${API}/tags`)).json()
const realExec = await (await apiFetch(`${API}/executions`)).json()
const template = realTags[0]
const execTemplate = realExec.find((e) => e.completedAt)
if (!template || !execTemplate) throw new Error('sem tag ou registro concluído no seed para servir de molde')
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const T = { C: id(901), S: id(902), N: id(903), L30: id(904), A: id(905), F: id(906), CUR: id(907), W: id(908) }
const tag = (tid, name, parentId, level, extra = {}) => ({ ...template, id: tid, name, parentId, level, active: true, tracksPhase: false, tracksWorkout: false, ...extra })
const MINE = [
  tag(T.C, 'ZF Contexto com um nome bem comprido para testar', null, 1),
  tag(T.S, 'ZF Subtag de nome também bastante longo', T.C, 2),
  tag(T.N, 'ZF Tema de terceiro nível com nome longo', T.S, 3),
  tag(T.L30, 'ZFNomeSemEspacosParaQuebrarDe', null, 1),
  tag(T.A, 'ZF Arquivada com nome longo de verdade', null, 1, { active: false }),
  tag(T.F, 'ZF Com fases e nome longo', null, 1, { tracksPhase: true }),
  tag(T.W, 'ZF Treino', null, 1, { tracksWorkout: true }),
  tag(T.CUR, 'ZF Curta', null, 1),
]
const EXPECTED_ROWS = MINE.length
const execs = []
const addExec = (n, rootTagId, tagIds) => { for (let i = 0; i < n; i++) execs.push({ ...execTemplate, id: id(100000 + execs.length), rootTagId, tagIds, selections: [], measure: null, workout: null, phase: null }) }
addExec(128, T.C, [T.S, T.N]); addExec(12, T.L30, []); addExec(1, T.A, []); addExec(7, T.F, []); addExec(3, T.W, [])
const ONLY_320 = process.env.TCL_SO_320 === '1'
const WIDTHS = ONLY_320 ? [320] : [320, 360, 375, 414, 640, 768, 1280]
const PRINT_WIDTHS = [320, 360, 1280]

const measure = (page) => page.evaluate(`(() => {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const paint = (layers) => { ctx.globalAlpha = 1; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 1, 1); for (const c of layers) { ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1) } return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3) }
  const opaque = (c) => paint(['#000', c]).join() === paint(['#fff', c]).join()
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05) }
  const backdrop = (el) => { const layers = []; for (let a = el; a; a = a.parentElement) { const bg = getComputedStyle(a).backgroundColor; if (bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent') continue; layers.push(bg); if (opaque(bg)) break } if (!layers.length || !opaque(layers.at(-1))) layers.push(getComputedStyle(document.body).backgroundColor); return paint(layers.reverse()) }
  const contrast = (el) => { const bg = backdrop(el); return ratio(paint(['rgb(' + bg.join(',') + ')', getComputedStyle(el).color]), bg) }
  const vw = document.documentElement.clientWidth
  // A linha da tag: o embrulho com o ⋯ ("Mais ações de …"); a grade é o 1º filho dele
  const wraps = [...document.querySelectorAll('li > div')].filter((d) => d.querySelector(':scope > button[aria-label^="Mais ações de"], :scope > div > button[aria-label^="Mais ações de"]') && d.textContent.includes('ZF'))
  const rows = wraps.map((wrap) => {
    const grid = wrap.firstElementChild
    const block = grid.firstElementChild
    const btn = block.querySelector(':scope > button[aria-label^="Subtags de"]')
    const nameEl = btn ? btn.querySelector('span') : block.firstElementChild
    const count = grid.querySelector(':scope > span.tabular-nums')
    const menu = wrap.querySelector('button[aria-label^="Mais ações de"]')
    const chips = [...block.querySelectorAll(':scope > span.rounded-full')]
    const r = document.createRange(); r.selectNodeContents(nameEl)
    const lines = [...r.getClientRects()].filter((q) => q.width > 0)
    const g = grid.getBoundingClientRect(); const b = block.getBoundingClientRect(); const c = count ? count.getBoundingClientRect() : null
    const s = getComputedStyle(nameEl)
    const outside = [...grid.querySelectorAll('*')].filter((el) => { const q = el.getBoundingClientRect(); return q.width > 0 && (q.right > g.right + 0.5 || q.left < g.left - 0.5) }).length
    return {
      name: nameEl.textContent.trim(), chips: chips.map((x) => x.textContent.trim()), chipsInBlock: chips.length === [...grid.querySelectorAll('span.rounded-full')].length,
      count: count ? count.textContent.trim() : null, gridLeft: g.left, gridRight: g.right, gridW: g.width, blockW: b.width, blockBottom: b.bottom, blockRight: b.right,
      first: lines[0] ? { top: lines[0].top, bottom: lines[0].bottom } : null, lastBottom: lines.length ? lines.at(-1).bottom : 0, nameLines: new Set(lines.map((q) => Math.round(q.top))).size,
      c: c ? { top: c.top, bottom: c.bottom, left: c.left, right: c.right } : null, align: count ? getComputedStyle(count).textAlign : null,
      menuLeft: menu.getBoundingClientRect().left, btnH: btn ? btn.getBoundingClientRect().height : null, rowH: wrap.getBoundingClientRect().height,
      cut: nameEl.scrollWidth > nameEl.clientWidth + 1 || s.textOverflow === 'ellipsis' || s.whiteSpace === 'nowrap', outside,
      contrast: count ? contrast(count) : 0, chipBottom: Math.max(0, ...chips.map((x) => x.getBoundingClientRect().bottom)),
      // O toque no pé e no topo do botão do nome (perto da esquerda, onde a contagem fica embaixo) cai no próprio botão
      btnHit: btn ? (() => { const q = btn.getBoundingClientRect(); btn.scrollIntoView({ block: 'center' }); const z = btn.getBoundingClientRect(); return [z.top + 2, z.bottom - 2].every((y) => { const hit = document.elementFromPoint(z.left + 10, y); return hit === btn || btn.contains(hit) }) && q.height > 0 })() : null,
    }
  })
  return { vw, overflow: document.documentElement.scrollWidth - vw, rows }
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
  const writes = []
  // Abre o contexto longo e a subtag dele (estado da tela, só neste navegador)
  await page.evaluateOnNewDocument((open) => localStorage.setItem('studyflow:tags-abertas', JSON.stringify(open)), [T.C, T.S])
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { writes.push(`${req.method()} ${req.url()}`); return req.abort() }
    const p = new URL(req.url()).pathname
    const json = (body) => req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (p === '/api/tags') return json([...realTags, ...MINE])
    if (p === '/api/executions') return json([...realExec, ...execs])
    req.continue()
  })
  const enter = async (width) => {
    await page.setViewport({ width, height: 1200 })
    await page.goto(`${APP}/tags`, { waitUntil: 'networkidle0' })
    await page.evaluate(() => document.fonts.ready)
    await page.evaluate(() => { const box = [...document.querySelectorAll('label')].find((l) => l.textContent.trim() === 'Mostrar arquivadas')?.querySelector('input'); if (box && !box.checked) box.click() })
    await page.waitForFunction((n) => [...document.querySelectorAll('li')].filter((li) => li.textContent.includes('ZF')).length >= n, {}, 3)
    await pause(150)
  }

  for (const scheme of ['light', 'dark']) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }])
    const prints = []
    for (const width of WIDTHS) {
      const t = `${scheme} ${width}`
      await enter(width)
      const m = await measure(page)
      const rows = m.rows
      check(rows.length === EXPECTED_ROWS, `${t}: ${rows.length} linhas ZF (esperadas ${EXPECTED_ROWS})`)
      if (rows.length === 0) continue
      check(m.overflow <= 0, `${t}: rolagem lateral de ${m.overflow} px`)
      check(rows.every((r) => r.count && r.c && r.first), `${t}: linha sem contagem ou sem nome`)
      if (!rows.every((r) => r.count && r.c && r.first)) continue
      check(rows.every((r) => !r.cut), `${t}: nome cortado ${rows.filter((r) => r.cut).map((r) => r.name)}`)
      check(rows.every((r) => r.outside === 0), `${t}: algo passa da linha em ${rows.filter((r) => r.outside).map((r) => r.name)}`)
      check(rows.filter((r) => r.btnH !== null).length === 2 && rows.every((r) => r.btnH === null || r.btnH >= 44), `${t}: nome que abre subtags com menos de 44 px ${JSON.stringify(rows.map((r) => r.btnH))}`)
      check(rows.every((r) => r.chipsInBlock), `${t}: chip fora do bloco do nome`)
      check(rows.every((r) => r.btnHit !== false), `${t}: o toque no topo ou no pé do nome que abre subtags não cai nele ${rows.filter((r) => r.btnHit === false).map((r) => r.name)}`)
      check(rows.every((r) => r.contrast >= 4.5), `${t}: contraste da contagem ${Math.min(...rows.map((r) => r.contrast)).toFixed(2)}`)
      check(rows.every((r) => r.c.right <= r.menuLeft - 4), `${t}: contagem encosta no ⋯ ${JSON.stringify(rows.map((r) => +(r.menuLeft - r.c.right).toFixed(1)))}`)
      const expected = { [T.C]: '128 registros', [T.L30]: '12 registros', [T.A]: '1 registro', [T.CUR]: '0 registros' }
      check(rows.find((r) => r.name.startsWith('ZF Contexto'))?.count === expected[T.C] && rows.find((r) => r.name === 'ZF Curta')?.count === expected[T.CUR] && rows.find((r) => r.name.startsWith('ZF Arquivada'))?.count === expected[T.A], `${t}: contagens ${rows.map((r) => r.count)}`)
      if (width < 640) {
        check(rows.every((r) => r.c.top >= r.lastBottom - 0.5 && r.c.top >= r.chipBottom - 0.5), `${t}: contagem fora de baixo do nome e dos chips ${rows.filter((r) => r.c.top < r.lastBottom - 0.5 || r.c.top < r.chipBottom - 0.5).map((r) => r.name)}`)
        const indents = rows.map((r) => +(r.c.left - r.gridLeft).toFixed(1))
        check(Math.max(...indents) - Math.min(...indents) <= 0.5 && Math.abs(indents[0]) <= 0.5, `${t}: recuo da contagem diferente entre as linhas ${JSON.stringify(indents)}`)
        check(rows.every((r) => Math.abs(r.blockW - r.gridW) <= 0.5), `${t}: bloco do nome sem a largura toda ${JSON.stringify(rows.map((r) => [Math.round(r.blockW), Math.round(r.gridW)]))}`)
      } else {
        check(rows.every((r) => Math.abs((r.c.top + r.c.bottom) / 2 - (r.first.top + r.first.bottom) / 2) < (r.first.bottom - r.first.top) / 2), `${t}: contagem fora da 1ª linha do nome ${rows.filter((r) => Math.abs((r.c.top + r.c.bottom) / 2 - (r.first.top + r.first.bottom) / 2) >= (r.first.bottom - r.first.top) / 2).map((r) => r.name)}`)
        const fromRight = rows.map((r) => +(r.gridRight - r.c.right).toFixed(1))
        check(Math.max(...fromRight) - Math.min(...fromRight) <= 0.5, `${t}: contagens a distâncias diferentes da borda direita ${JSON.stringify(fromRight)}`)
        check(rows.every((r) => r.blockRight <= r.c.left - 8), `${t}: o bloco do nome encosta na contagem`)
        check(rows.every((r) => r.align === 'right'), `${t}: contagem sem alinhamento à direita`)
        const withChip = rows.filter((r) => r.chips.length)
        console.log(`${t}: linhas com chip ${withChip.map((r) => `${r.name.slice(0, 18)} [${r.chips}] ${Math.round(r.rowH)} px (nome em ${r.nameLines} l.)`).join('; ')}`)
      }
      if (!ONLY_320 && PRINT_WIDTHS.includes(width)) {
        const clip = await page.evaluate(() => {
          // Os cartões inteiros das tags ZF (o li de cada contexto), com 8 px de margem, sem passar da página
          // Print da JANELA real (sem esticar a página, que some com a barra de rolagem e alarga o layout em 15 px)
          const lis = [...document.querySelectorAll('li')].filter((li) => li.firstElementChild?.textContent.includes('ZF') && li.querySelector('button[aria-label^="Mais ações de"]'))
          lis[0].scrollIntoView({ block: 'start' })
          scrollBy(0, -12)
          const boxes = lis.map((li) => li.getBoundingClientRect())
          const docW = document.documentElement.clientWidth
          const left = Math.max(0, Math.min(...boxes.map((b) => b.left)) - 8)
          const right = Math.min(docW, Math.max(...boxes.map((b) => b.right)) + 8)
          const top = Math.max(0, Math.min(...boxes.map((b) => b.top)) - 8)
          const bottom = Math.min(innerHeight, Math.max(...boxes.map((b) => b.bottom)) + 8)
          // O clip do Puppeteer é em coordenadas da página: a janela rolada soma o scrollY
          return { x: left, y: top + scrollY, width: right - left, height: bottom - top, inteiro: Math.max(...boxes.map((b) => b.bottom)) + 8 <= innerHeight }
        })
        check(clip.inteiro, `${t}: a região das tags não coube na janela do print`)
        await pause(100)
        prints.push(PNG.sync.read(Buffer.from(await page.screenshot({ clip: { x: clip.x, y: clip.y, width: clip.width, height: clip.height }, captureBeyondViewport: false }))))
      }
    }
    if (!ONLY_320) writeFileSync(join(outDir, `tags-${scheme}.png`), sheet([prints]))
  }
  check(writes.length === 0, `escritas na API: ${writes.join(' | ')}`)
} catch (error) {
  check(false, `exceção: ${error.message}`)
} finally {
  await browser?.close().catch(() => {})
}
console.log(`\n${ok} de ${ok + bad}`)
process.exitCode = bad === 0 && ok > 0 ? 0 : 1
