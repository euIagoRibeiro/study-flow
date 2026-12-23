// Chip "Pausado"/"Rodando" (F5, commit 5): Lista e Executar (lista de tarefas e atalhos), janela real (barra de rolagem clássica),
// 320, 360 e 1280, claro e escuro. Para cada chip achado (pelo texto e pela forma de pílula, nunca pela classe):
//  - contraste no pixel ≥ 4,5: a cor do texto contra o fundo LIDO NO PRINT DA JANELA (sem captureBeyondViewport, que tira a barra de
//    rolagem e muda o layout) dentro do chip (no meio da altura, no respiro da
//    esquerda, longe do canto arredondado);
//  - identidade: o texto na cor do token andamento (sonda com text-andamento) e o fundo = andamento a 8% sobre o fundo de trás
//    (o cartão), com 2 níveis de folga por canal;
//  - mínimos: Lista com pelo menos 1 chip; Executar com pelo menos 2, os dois estados presentes. Sem eles a bateria falha.
// Só leitura (GET). CA_RAPIDO=1: só 360 (para as mutações).
// Uso: node --env-file=backend/.env tests/layout/chip-andamento-layout.mjs
import pngjs from 'pngjs'
import { APP, CHROME } from '../config.mjs'
import { launch } from '../sessao.mjs'

const { PNG } = pngjs
let ok = 0
let bad = 0
const check = (cond, msg) => { cond ? ok++ : bad++; if (!cond) console.log('FALHOU', msg) }
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const widths = process.env.CA_RAPIDO === '1' ? [360] : [320, 360, 1280]
const SCREENS = [['Lista', '/', 1, false], ['Executar', '/executar', 2, true]]
const ALPHA = 0.08
const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05) }
const rgb = (css) => css.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number)

let browser
try {
  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(15000)
  await page.setRequestInterception(true)
  page.on('request', (req) => (['GET', 'HEAD', 'OPTIONS'].includes(req.method()) ? req.continue() : req.abort()))
  for (const scheme of ['light', 'dark']) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }])
    for (const width of widths) {
      for (const [name, path, min, both] of SCREENS) {
        const t = `${scheme} ${name} ${width}`
        await page.setViewport({ width, height: 900 })
        await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
        await page.evaluate(() => document.fonts.ready)
        const chips = await page.evaluate(() => [...document.querySelectorAll('main span')]
          .filter((s) => /^(Rodando|Pausado)$/.test(s.textContent.trim()) && parseFloat(getComputedStyle(s).borderTopLeftRadius) >= s.getBoundingClientRect().height / 2 - 0.5)
          .map((s, i) => { s.dataset.caChip = String(i); return s.textContent.trim() }))
        check(chips.length >= min, `${t}: ${chips.length} chip(s) achado(s), esperado pelo menos ${min}`)
        if (both) check(chips.includes('Rodando') && chips.includes('Pausado'), `${t}: estados achados ${JSON.stringify(chips)} (esperado Rodando e Pausado)`)
        for (const [i, label] of chips.entries()) {
          const who = `${t}: chip "${label}" nº ${i + 1}`
          // rola sem animação e só depois mede (com rolagem suave, a medida no meio da animação cai fora do chip)
          await page.evaluate((idx) => document.querySelector(`[data-ca-chip="${idx}"]`).scrollIntoView({ block: 'center', behavior: 'instant' }), i)
          await pause(150)
          const info = await page.evaluate((idx) => {
            const s = document.querySelector(`[data-ca-chip="${idx}"]`)
            const r = s.getBoundingClientRect()
            const probe = document.createElement('span'); probe.className = 'text-andamento'; s.parentElement.append(probe)
            const token = getComputedStyle(probe).color; probe.remove()
            let a = s.parentElement
            while (a && !/^rgb\(\d+, \d+, \d+\)$/.test(getComputedStyle(a).backgroundColor)) a = a.parentElement
            return { x: r.left + 5 + scrollX, y: r.top + r.height / 2 + scrollY, color: getComputedStyle(s).color, token, behind: a ? getComputedStyle(a).backgroundColor : 'rgb(0, 0, 0)' }
          }, i)
          const shot = PNG.sync.read(await page.screenshot({ clip: { x: Math.round(info.x), y: Math.round(info.y), width: 1, height: 1 }, captureBeyondViewport: false }))
          const bg = [shot.data[0], shot.data[1], shot.data[2]]
          const text = rgb(info.color)
          const c = ratio(text, bg)
          check(c >= 4.5, `${who}: contraste ${c.toFixed(2)} (texto ${text} sobre ${bg})`)
          check(info.color === info.token, `${who}: texto ${info.color} fora do token andamento ${info.token}`)
          const expected = rgb(info.token).map((v, k) => Math.round(v * ALPHA + rgb(info.behind)[k] * (1 - ALPHA)))
          check(expected.every((v, k) => Math.abs(v - bg[k]) <= 2), `${who}: fundo ${bg} (esperado andamento a 8% sobre ${rgb(info.behind)}: ${expected})`)
          if (width === 360 && i === 0) console.log(`  ${t}: ${chips.length} chip(s); "${label}" contraste ${c.toFixed(2)}, fundo ${bg}`)
        }
      }
    }
  }
} catch (err) {
  check(false, `bateria sem erro inesperado: ${err.message}`)
} finally {
  await browser?.close().catch(() => {})
}
console.log(`\n${ok} de ${ok + bad}`)
process.exitCode = bad === 0 && ok > 0 ? 0 : 1
