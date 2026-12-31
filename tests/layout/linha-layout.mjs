// Token --linha (F5, 4b: só o escuro, #383c45 → #3a3e47; o claro fica #bcd0e3). Janela real (barra de rolagem clássica), 320, 360 e
// 1280, claro e escuro, em Lista, Executar (atalhos e escolher tarefa), Registrar, cronômetro, Histórico com o calendário aberto,
// Painel (barras do período) e Tags/Obras. Confere:
//  - o token, lido numa sonda (borda border-linha), na cor do tema;
//  - todo elemento que usa linha pela classe (borda com largura, traço do SVG, ::before/::after com fundo) na cor do token;
//  - nenhuma cor calculada da página (bordas, fundos, traços, texto, pseudo-elementos) igual ao #383c45 antigo: pega cor fixa esquecida;
//  - o pixel do meio da aresta de cima de um cartão e do botão de escolher tarefa = o token (2 níveis de folga), e o de dentro, não;
//  - no escuro, a borda contrasta mais que a de antes com o papel e com a superfície (1,37 e 1,21);
//  - mínimos por tela (falha se não achar o que medir).
// Só leitura (GET). LL_RAPIDO=1: só 1280 (onde o calendário tem borda), para as mutações.
// Uso: node --env-file=backend/.env tests/layout/linha-layout.mjs
import pngjs from 'pngjs'
import { APP, CHROME } from '../config.mjs'
import { launch } from '../sessao.mjs'

const { PNG } = pngjs
let ok = 0
let bad = 0
const check = (cond, msg) => { cond ? ok++ : bad++; if (!cond) console.log('FALHOU', msg) }
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const widths = process.env.LL_RAPIDO === '1' ? [1280] : [320, 360, 1280]
const TOKEN = { light: [188, 208, 227], dark: [58, 62, 71] }
const OLD_DARK = 'rgb(56, 60, 69)'
const BEFORE_CONTRAST = { papel: 1.37, superficie: 1.21 }
// [nome, caminho, mínimo de elementos com linha, o que preparar, pixel a medir]. O Registrar só tem o separador (::before e ::after)
// e o Painel, as bordas das linhas da tabela e o traço das barras: os dois ficam só pela cor calculada
const SCREENS = [
  ['Lista', '/', 3, null, 'card'],
  ['Executar', '/executar', 3, null, 'picker'],
  ['Registrar', '/executar?tarefa=5eed0000-0000-4000-8000-000000000009', 1, null, null],
  ['cronômetro', '/executar?tarefa=5eed0000-0000-4000-8000-000000000002', 1, null, 'card'],
  ['Histórico', '/historico', 3, 'calendar', 'card'],
  ['Painel', '/painel', 2, null, null],
  ['Tags', '/tags', 3, null, 'card'],
]
const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05) }
const rgb = (css) => css.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number)
const near = (a, b, tol = 2) => a.every((v, k) => Math.abs(v - b[k]) <= tol)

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
      for (const [name, path, min, prepare, pixel] of SCREENS) {
        const t = `${scheme} ${name} ${width}`
        await page.setViewport({ width, height: 900 })
        await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
        await page.evaluate(() => document.fonts.ready)
        if (prepare === 'calendar') {
          const opened = await page.evaluate(() => { const b = document.querySelector('button[aria-label="Calendário"]'); b?.click(); return Boolean(b) })
          check(opened, `${t}: botão Calendário não encontrado`)
          await pause(300)
        }
        const scan = await page.evaluate((oldDark) => {
          const probe = document.createElement('span')
          probe.className = 'border border-linha bg-papel'
          document.body.append(probe)
          const token = getComputedStyle(probe).borderTopColor
          const papel = getComputedStyle(probe).backgroundColor
          probe.className = 'bg-superficie'
          const superficie = getComputedStyle(probe).backgroundColor
          probe.remove()
          const users = []
          const wrong = []
          for (const el of document.querySelectorAll('header *, main *')) {
            const cls = el.getAttribute('class') ?? ''
            if (!/(^|[\s:])(border|stroke|bg)-linha(\s|$)/.test(cls)) continue
            const cs = getComputedStyle(el)
            const seen = []
            for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
              if (parseFloat(cs[`border${side}Width`]) > 0 && /(^|[\s:])border-linha(\s|$)/.test(cls)) seen.push(cs[`border${side}Color`])
            }
            if (/(^|\s)stroke-linha(\s|$)/.test(cls)) seen.push(cs.stroke)
            for (const pseudo of ['before', 'after']) {
              if (new RegExp(`(^|\\s)${pseudo}:bg-linha(\\s|$)`).test(cls)) seen.push(getComputedStyle(el, `::${pseudo}`).backgroundColor)
            }
            if (seen.length === 0) continue
            users.push(cls.slice(0, 40))
            for (const c of seen) if (c !== token) wrong.push(`${el.tagName.toLowerCase()} ${c}`)
          }
          const old = []
          for (const el of document.querySelectorAll('body *')) {
            for (const pseudo of [null, '::before', '::after']) {
              const cs = getComputedStyle(el, pseudo)
              for (const prop of ['borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor', 'backgroundColor', 'color', 'stroke', 'fill', 'outlineColor']) {
                if (cs[prop] === oldDark) old.push(`${el.tagName.toLowerCase()}${pseudo ?? ''} ${prop}`)
              }
            }
          }
          return { token, papel, superficie, users: users.length, wrong, old }
        }, OLD_DARK)
        const token = rgb(scan.token)
        check(near(token, TOKEN[scheme], 0), `${t}: token ${scan.token} (esperado ${TOKEN[scheme]})`)
        check(scan.users >= min, `${t}: ${scan.users} elemento(s) com linha, esperado pelo menos ${min}`)
        check(scan.wrong.length === 0, `${t}: fora do token: ${scan.wrong.slice(0, 4).join('; ')}`)
        check(scan.old.length === 0, `${t}: cor antiga ${OLD_DARK} em ${scan.old.slice(0, 4).join('; ')}`)
        if (scheme === 'dark') {
          const cp = ratio(token, rgb(scan.papel))
          const cs = ratio(token, rgb(scan.superficie))
          check(cp > BEFORE_CONTRAST.papel && cs > BEFORE_CONTRAST.superficie, `${t}: contraste da borda ${cp.toFixed(2)} × papel, ${cs.toFixed(2)} × superfície (antes 1,37 e 1,21)`)
        }
        // Pixel da aresta de cima (no meio, longe dos cantos) e o de dentro; o clip do print é em coordenadas da página
        if (!pixel) continue
        const box = await page.evaluate((kind) => {
          const pick = kind === 'picker'
            ? [...document.querySelectorAll('main button')].find((b) => /(^|\s)border-linha(\s|$)/.test(b.getAttribute('class') ?? '') && b.getBoundingClientRect().width > 100)
            : [...document.querySelectorAll('main *')].find((e) => /(^|\s)rounded-cartao(\s|$)/.test(e.getAttribute('class') ?? '') && /(^|\s)border-linha(\s|$)/.test(e.getAttribute('class') ?? '') && e.getBoundingClientRect().width > 100 && parseFloat(getComputedStyle(e).borderTopWidth) === 1)
          if (!pick) return null
          pick.scrollIntoView({ block: 'center', behavior: 'instant' })
          const r = pick.getBoundingClientRect()
          return { x: Math.round(r.left + r.width / 2 + scrollX), y: r.top + scrollY }
        }, pixel)
        check(box !== null, `${t}: ${pixel === 'picker' ? 'botão de escolher tarefa' : 'cartão com borda'} não encontrado`)
        if (box) {
          await pause(150)
          const y0 = Math.max(0, Math.floor(box.y) - 1)
          const shot = PNG.sync.read(await page.screenshot({ clip: { x: box.x, y: y0, width: 1, height: 6 }, captureBeyondViewport: false }))
          const px = (k) => [shot.data[k * 4], shot.data[k * 4 + 1], shot.data[k * 4 + 2]]
          const edge = [0, 1, 2].map(px).find((c) => near(c, token))
          const inside = px(5)
          check(edge !== undefined, `${t}: aresta de cima sem o token (pixels ${[0, 1, 2].map((k) => px(k).join(',')).join(' | ')}; token ${token})`)
          check(!near(inside, token), `${t}: o pixel de dentro tem a cor da borda (${inside})`)
          if (width === 360 && name === 'Lista') console.log(`  ${t}: token ${token}, aresta ${edge}, dentro ${inside}, ${scan.users} elementos com linha`)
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
