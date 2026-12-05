// Layout do botão de calendário só com ícone no Histórico (A1), em 5 larguras (320 a 1280), claro e escuro, em repouso e com
// ?dia= na URL, janela real (com a barra de rolagem clássica). Confere:
//  - um só botão "Calendário", fora do grupo que rola, sem texto visível, ícone aria-hidden, aria-expanded;
//  - 36 x 36 visíveis, à esquerda da coluna (a borda do contêiner dos filtros), centrado na linha dos chips, a 6 px do 1º chip;
//  - alvo de 44 x 44 por elementFromPoint: os 4 cantos e o meio das 4 bordas (3,5 px além do desenho) são o botão, e a 5,5 px não;
//    o alvo NÃO cobre o 1º chip (o ponto da borda do chip é o chip);
//  - no celular a faixa de chips segue até a borda direita da tela; sem rolagem lateral da página, sem rolagem vertical na faixa;
//  - anel de foco do botão e do 1º chip inteiros (sem corte pela janela nem por contêiner com overflow);
//  - contraste do ícone no pixel (>= 3:1), em repouso e ativo;
//  - estado: repouso igual a um chip parado (cor e borda) e, com ?dia=, igual a um chip ativo (fundo, cor e borda); aberto sem
//    ?dia= NÃO fica ativo; com ?dia= nenhum chip de Período fica marcado.
// Prints do desenho em tests/out/a1-prints/. Nada é gravado. Uso: node --env-file=backend/.env tests/layout/calendario-icone-layout.mjs
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { API, APP, CHROME, OUT } from '../config.mjs'
import { apiFetch, launch } from '../sessao.mjs'

let ok = 0
let bad = 0
const check = (cond, msg) => { cond ? ok++ : bad++; if (!cond) console.log('FALHOU', msg) }
const TZ = 'America/Sao_Paulo'
const keyOf = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(iso))
const shots = join(OUT, 'a1-prints')
mkdirSync(shots, { recursive: true })

const executions = (await (await apiFetch(`${API}/executions`)).json()).filter((e) => e.completedAt !== null)
const byDay = new Map()
for (const e of executions) byDay.set(keyOf(e.completedAt), (byDay.get(keyOf(e.completedAt)) ?? 0) + 1)
const busyDay = [...byDay].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1))[0]?.[0]
if (!busyDay) throw new Error('o seed não tem registro concluído')

const widths = [320, 360, 640, 768, 1280]

// Roda na página: tudo que se mede do botão e da fileira
const measure = (page) => page.evaluate(() => {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const solid = (css) => {
    ctx.globalAlpha = 1
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, 1, 1)
    ctx.fillStyle = css
    ctx.fillRect(0, 0, 1, 1)
    return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3)
  }
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const backdrop = (el) => {
    for (let a = el; a; a = a.parentElement) {
      const bg = getComputedStyle(a).backgroundColor
      if (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return solid(bg)
    }
    return solid(getComputedStyle(document.body).backgroundColor)
  }
  const ratio = (el) => {
    const fg = solid(getComputedStyle(el).color)
    const bg = backdrop(el)
    const [hi, lo] = [lum(fg), lum(bg)].sort((p, q) => q - p)
    return (hi + 0.05) / (lo + 0.05)
  }
  const rect = (el) => el.getBoundingClientRect()
  // todo botão que se chama "Calendário" (pelo aria-label ou pelo texto): sobrar o antigo, de texto, é falha
  const all = [...document.querySelectorAll('button')].filter((b) => (b.getAttribute('aria-label') ?? b.textContent.trim()) === 'Calendário')
  const btn = document.querySelector('button[aria-label="Calendário"]')
  if (!btn) return { count: 0 }
  btn.scrollIntoView({ block: 'center' })
  const group = document.querySelector('[role="group"][aria-label="Período"]')
  const chips = [...group.querySelectorAll('button[aria-pressed]')]
  const column = btn.closest('.border-b')
  const b = rect(btn)
  const first = rect(chips[0])
  const mid = (b.top + b.bottom) / 2
  const hit = (x, y) => document.elementFromPoint(x, y)
  const inside = [[b.left - 3.5, b.top - 3.5], [b.right + 3.5, b.top - 3.5], [b.left - 3.5, b.bottom + 3.5], [b.right + 3.5, b.bottom + 3.5],
    [b.left - 3.5, mid], [b.right + 3.5, mid], [(b.left + b.right) / 2, b.top - 3.5], [(b.left + b.right) / 2, b.bottom + 3.5]]
  const outside = [[b.left - 5.5, mid], [b.right + 5.5, mid], [(b.left + b.right) / 2, b.top - 5.5], [(b.left + b.right) / 2, b.bottom + 5.5]]
  const style = (el) => { const s = getComputedStyle(el); return { bg: s.backgroundColor, color: s.color, border: s.borderTopColor } }
  const pressed = chips.find((c) => c.getAttribute('aria-pressed') === 'true')
  const idle = chips.find((c) => c.getAttribute('aria-pressed') === 'false')
  const scroller = group
  return {
    count: all.length,
    inGroup: !!btn.closest('[role="group"]'),
    text: btn.textContent.trim(),
    svgHidden: btn.querySelector('svg')?.getAttribute('aria-hidden'),
    expanded: btn.getAttribute('aria-expanded'),
    w: b.width, h: b.height, left: b.left, right: b.right,
    columnLeft: rect(column).left,
    centerGap: Math.abs(mid - (first.top + first.bottom) / 2),
    gapToChip: first.left - b.right,
    hitsInside: inside.filter(([x, y]) => hit(x, y) === btn).length,
    hitsOutside: outside.filter(([x, y]) => hit(x, y) === btn).length,
    chipEdgeIsChip: hit(first.left + 0.5, mid) === chips[0],
    scrollerRight: rect(scroller).right,
    clientWidth: document.documentElement.clientWidth,
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    scrollerOverflowY: scroller.scrollHeight - scroller.clientHeight,
    pressedChips: chips.filter((c) => c.getAttribute('aria-pressed') === 'true').length,
    style: style(btn), pressedStyle: pressed ? style(pressed) : null, idleStyle: idle ? style(idle) : null,
    active: btn.classList.contains('bg-tinta'),
    ratio: ratio(btn),
  }
})

// Anel de foco de UM elemento: estilo, largura e se cabe na janela e em todo ancestral com overflow
const ringOf = (selector) => `(() => {
  const el = ${selector}
  if (!el) return null
  el.focus({ preventScroll: true })
  const s = getComputedStyle(el)
  const g = parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset)
  const b = el.getBoundingClientRect()
  const ring = { left: b.left - g, right: b.right + g, top: b.top - g, bottom: b.bottom + g }
  const vw = document.documentElement.clientWidth
  let clippedBy = null
  for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
    const o = getComputedStyle(a)
    if (o.overflowX === 'visible' && o.overflowY === 'visible') continue
    const r = a.getBoundingClientRect()
    if (ring.left < r.left - 0.5 || ring.right > r.right + 0.5 || ring.top < r.top - 0.5 || ring.bottom > r.bottom + 0.5) { clippedBy = a.tagName + '.' + String(a.className).slice(0, 30); break }
  }
  return { focused: document.activeElement === el, style: s.outlineStyle, width: parseFloat(s.outlineWidth), insideWindow: ring.left >= 0 && ring.right <= vw, clippedBy }
})()`

const sameStyle = (a, b) => a && b && a.bg === b.bg && a.color === b.color && a.border === b.border

let browser
try {
  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.emulateTimezone(TZ)
  for (const scheme of ['light', 'dark']) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }])
    for (const width of widths) {
      await page.setViewport({ width, height: 900 })
      let rest = null
      for (const withDay of [false, true]) {
        const t = `${scheme} ${width} ${withDay ? 'com ?dia=' : 'em repouso'}`
        await page.goto(`${APP}/historico${withDay ? `?dia=${busyDay}` : ''}`, { waitUntil: 'networkidle0' })
        // espera curta: sem o botão, falha logo com a mensagem abaixo, em vez de expirar sem resumo
        await page.waitForFunction(() => !!document.querySelector('button[aria-label="Calendário"]'), { timeout: 3000 }).catch(() => {})
        const m = await measure(page)
        check(m.count === 1, m.count === 0 ? `${t}: botão "Calendário" não encontrado (sem button[aria-label="Calendário"])` : `${t}: botões "Calendário": ${m.count} (esperado 1)`)
        if (m.count !== 1) continue
        check(!m.inGroup && m.text === '' && m.svgHidden === 'true' && m.expanded === 'false', `${t}: fora da faixa, sem texto, ícone aria-hidden, aria-expanded false (${JSON.stringify({ g: m.inGroup, t: m.text, s: m.svgHidden, e: m.expanded })})`)
        check(Math.abs(m.w - 36) < 0.6 && Math.abs(m.h - 36) < 0.6, `${t}: tamanho ${m.w} x ${m.h} (esperado 36 x 36)`)
        check(Math.abs(m.left - m.columnLeft) <= 1, `${t}: borda esquerda ${m.left} fora da coluna (${m.columnLeft})`)
        check(m.centerGap < 0.6, `${t}: fora do centro da linha dos chips (${m.centerGap.toFixed(2)} px)`)
        check(Math.abs(m.gapToChip - 6) < 0.6, `${t}: vão até o 1º chip ${m.gapToChip.toFixed(2)} px (esperado 6)`)
        check(m.hitsInside === 8 && m.hitsOutside === 0, `${t}: alvo de 44 x 44: ${m.hitsInside} de 8 pontos dentro, ${m.hitsOutside} de 4 fora são o botão`)
        check(m.chipEdgeIsChip, `${t}: o alvo do botão cobre a borda do 1º chip`)
        if (width < 640) check(Math.abs(m.scrollerRight - m.clientWidth) <= 0.6, `${t}: a faixa termina em ${m.scrollerRight}, a janela em ${m.clientWidth}`)
        check(m.pageOverflow <= 0, `${t}: rolagem lateral da página ${m.pageOverflow}px`)
        check(m.scrollerOverflowY <= 0.5, `${t}: rolagem vertical na faixa ${m.scrollerOverflowY}px`)
        check(m.ratio >= 3, `${t}: contraste do ícone ${m.ratio.toFixed(2)} (>= 3)`)
        if (!withDay) {
          check(m.active === false && m.pressedChips === 1, `${t}: em repouso não é ativo e um chip de Período está marcado`)
          check(sameStyle(m.style, m.idleStyle) || (m.style.color === m.idleStyle.color && m.style.border === m.idleStyle.border && m.style.bg === m.idleStyle.bg), `${t}: repouso igual a um chip parado ${JSON.stringify(m.style)} x ${JSON.stringify(m.idleStyle)}`)
          rest = m
        } else {
          check(m.active === true && m.pressedChips === 0, `${t}: com ?dia= o botão é ativo e nenhum chip de Período fica marcado (ativo ${m.active}, marcados ${m.pressedChips})`)
          check(rest?.pressedStyle && sameStyle(m.style, rest.pressedStyle), `${t}: ativo igual a um chip ativo ${JSON.stringify(m.style)} x ${JSON.stringify(rest?.pressedStyle)}`)
        }
        // anel de foco: o teclado acabou de ser usado, então o foco programático é "focus-visible"
        await page.keyboard.press('Tab')
        const rings = [await page.evaluate(ringOf(`document.querySelector('button[aria-label="Calendário"]')`)), await page.evaluate(ringOf(`document.querySelector('[role="group"][aria-label="Período"] button')`))]
        check(rings.every((r) => r && r.focused && r.style !== 'none' && r.width >= 2 && !r.clippedBy && r.insideWindow), `${t}: anel de foco do botão e do 1º chip inteiros ${JSON.stringify(rings)}`)
        const row = await page.evaluateHandle(() => document.querySelector('button[aria-label="Calendário"]').closest('.border-b'))
        await page.evaluate(ringOf(`document.querySelector('button[aria-label="Calendário"]')`))
        await row.asElement().screenshot({ path: join(shots, `${scheme}-${width}-${withDay ? 'dia' : 'repouso'}-foco.png`) })
        await page.evaluate(() => document.activeElement?.blur())
        await row.asElement().screenshot({ path: join(shots, `${scheme}-${width}-${withDay ? 'dia' : 'repouso'}.png`) })
        // aberto: a mesma área com o mês embaixo; o botão não vira ativo só por estar aberto
        await page.evaluate(() => document.querySelector('button[aria-label="Calendário"]').click())
        await page.waitForFunction(() => document.querySelectorAll('[role="grid"] [data-day]').length > 0)
        const open = await page.evaluate(() => { const b = document.querySelector('button[aria-label="Calendário"]'); return { expanded: b.getAttribute('aria-expanded'), controls: !!document.getElementById(b.getAttribute('aria-controls')), active: b.classList.contains('bg-tinta') } })
        check(open.expanded === 'true' && open.controls && open.active === withDay, `${t}: aberto: aria-expanded true, aria-controls aponta para o painel e ativo só com ?dia= (${JSON.stringify(open)})`)
        await row.asElement().screenshot({ path: join(shots, `${scheme}-${width}-${withDay ? 'dia' : 'repouso'}-aberto.png`) })
      }
    }
  }
} finally {
  await browser?.close().catch(() => {})
}
console.log(`\n${ok} de ${ok + bad}`)
process.exitCode = bad === 0 && ok > 0 ? 0 : 1
