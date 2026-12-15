// Layout do B1 no Histórico: o botão "Ver tudo" da lista vazia e o marcador do seletor de Frequência, em 5 larguras
// (320 a 1280), claro e escuro, janela real (com a barra de rolagem clássica). A memória é posta direto no localStorage
// (nada é gravado no servidor). Confere:
//  - "Ver tudo": um só botão, dentro da tela, ≥ 44 px de altura, sem rolagem lateral, contraste do texto ≥ 4,5:1 no pixel,
//    anel de foco inteiro (por Tab); aparece com o dia sem registro, com Período/Frequência sem registro, só com tags (?tags=) e
//    só com obras (?obras=) sem registro; some com tudo padrão;
//  - marcador: com Frequência ≠ Todas o texto do seletor fica num chip (fundo com ≥ 3:1 contra o fundo da página, texto
//    ≥ 4,5:1 contra o fundo do chip, 36 px de altura, alvo do <select> ≥ 44 px) e com Todas não há fundo; a faixa de filtros
//    NÃO muda de altura entre as duas; o anel de foco do seletor aparece inteiro;
//  - o chip do marcador usa as mesmas cores do chip de Período marcado.
// Prints em tests/out/b1-prints/. Uso: node --env-file=backend/.env tests/layout/ver-tudo-layout.mjs
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { API, APP, CHROME, OUT } from '../config.mjs'
import { apiFetch, launch } from '../sessao.mjs'

let ok = 0
let bad = 0
const check = (cond, msg) => { cond ? ok++ : bad++; if (!cond) console.log('FALHOU', msg) }
const TZ = 'America/Sao_Paulo'
const KEY = 'studyflow:historico-filtros'
const keyOf = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(iso))
const shots = join(OUT, 'b1-prints')
mkdirSync(shots, { recursive: true })

const executions = (await (await apiFetch(`${API}/executions`)).json()).filter((e) => e.completedAt !== null)
const days = new Set(executions.map((e) => keyOf(e.completedAt)))
const todayKey = keyOf(new Date().toISOString())
// Um dia recente sem nenhum registro
const emptyDay = Array.from({ length: 60 }, (_, i) => keyOf(new Date(Date.now() - (i + 2) * 86400000).toISOString())).find((d) => !days.has(d))
// Uma frequência sem registro hoje (Hoje + ela = lista vazia)
const freqToday = new Set(executions.filter((e) => keyOf(e.completedAt) === todayKey).map((e) => e.taskFrequencyAtTime))
const freqEmptyToday = ['monthly', 'weekly', 'daily', 'none'].find((f) => !freqToday.has(f))
if (!emptyDay || !freqEmptyToday) throw new Error(`o seed não oferece dia vazio (${emptyDay}) nem frequência sem registro hoje (${freqEmptyToday})`)
const someFreq = 'weekly'
// Uma tag sem registro (nem como raiz nem no caminho): ?tags= dela = lista vazia só pelas tags
const emptyTag = (await (await apiFetch(`${API}/tags`)).json()).find((t) => !executions.some((e) => e.rootTagId === t.id || e.tagIds.includes(t.id)))
if (!emptyTag) throw new Error('o seed não oferece tag sem registro')
// Uma obra sem registro concluído: ?obras= dela = lista vazia só pelas obras
const emptyWork = (await (await apiFetch(`${API}/works`)).json()).find((w) => !executions.some((e) => e.workId === w.id))
if (!emptyWork) throw new Error('o seed não oferece obra sem registro concluído')

const widths = [320, 360, 640, 768, 1280]

// Roda na página: cores no pixel (canvas), como nas outras baterias de contraste
const helpers = `
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const solid = (css) => { ctx.globalAlpha = 1; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 1, 1); ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3) }
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05) }
  const backdrop = (el) => { for (let a = el; a; a = a.parentElement) { const bg = getComputedStyle(a).backgroundColor; if (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return solid(bg) } return solid(getComputedStyle(document.body).backgroundColor) }
`

const measureVerTudo = (page) => page.evaluate(`(() => {
  ${helpers}
  const all = [...document.querySelectorAll('main button')].filter((b) => b.textContent.trim() === 'Ver tudo')
  const b = all[0]
  if (!b) return { count: 0 }
  b.scrollIntoView({ block: 'center' })
  const r = b.getBoundingClientRect()
  const vw = document.documentElement.clientWidth
  const msgEl = b.parentElement.querySelector('p')
  const mr = msgEl.getBoundingClientRect()
  return { count: all.length, msg: msgEl.textContent.trim(), msgInside: mr.left >= 0 && mr.right <= vw + 0.5, h: r.height, w: r.width, inside: r.left >= 0 && r.right <= vw && r.top >= 0 && r.bottom <= innerHeight,
    contrast: contrast(solid(getComputedStyle(b).color), backdrop(b)), overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth }
})()`)

const measureMarker = (page) => page.evaluate(`(() => {
  ${helpers}
  const select = document.querySelector('select[aria-label="Frequência"]')
  const box = select.parentElement
  const cs = getComputedStyle(box)
  const r = box.getBoundingClientRect()
  const sr = select.getBoundingClientRect()
  const row = box.closest('.border-b')
  const chip = document.querySelector('[role="group"][aria-label="Período"] button[aria-pressed="true"]')
  const cc = chip ? getComputedStyle(chip) : null
  const transparent = cs.backgroundColor === 'rgba(0, 0, 0, 0)'
  return {
    transparent, h: r.height, selectH: sr.height, rowH: row.getBoundingClientRect().height,
    fillVsPage: transparent ? null : contrast(solid(cs.backgroundColor), solid(getComputedStyle(row).backgroundColor === 'rgba(0, 0, 0, 0)' ? getComputedStyle(document.body).backgroundColor : getComputedStyle(row).backgroundColor)),
    textVsFill: transparent ? null : contrast(solid(cs.color), solid(cs.backgroundColor)),
    sameAsChip: !transparent && !!cc && cs.backgroundColor === cc.backgroundColor && cs.color === cc.color,
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }
})()`)

const focusRing = (page, js) => page.evaluate(`(() => {
  const el = ${js}
  el.focus({ focusVisible: true })
  const s = getComputedStyle(el)
  const r = el.getBoundingClientRect()
  const off = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth)
  const vw = document.documentElement.clientWidth
  return { focused: document.activeElement === el, style: s.outlineStyle, width: parseFloat(s.outlineWidth), inside: r.left - off >= 0 && r.right + off <= vw }
})()`)

const setMemory = (page, value) => page.evaluate((k, v) => (v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v)), KEY, value)
const openHistorico = async (page, query = '') => {
  await page.goto(`${APP}/historico${query}`, { waitUntil: 'networkidle0' })
  await page.waitForSelector('select[aria-label="Frequência"]')
}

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
      const t = `${scheme} ${width}`

      // --- "Ver tudo": três jeitos de a lista ficar vazia
      for (const [name, memory, query] of [
        ['periodo-frequencia', JSON.stringify({ period: 'today', frequency: freqEmptyToday }), ''],
        ['dia', null, `?dia=${emptyDay}`],
        ['dia-e-frequencia', JSON.stringify({ period: 'all', frequency: freqEmptyToday }), `?dia=${emptyDay}`],
        ['tags', null, `?tags=${emptyTag.id}`],
        ['obras', null, `?obras=${emptyWork.id}`],
      ]) {
        await page.goto(`${APP}/historico`, { waitUntil: 'domcontentloaded' })
        await setMemory(page, memory)
        await openHistorico(page, query)
        await page.waitForFunction(() => [...document.querySelectorAll('main button')].some((b) => b.textContent.trim() === 'Ver tudo'))
        const m = await measureVerTudo(page)
        const tag = `${t} (${name})`
        check(m.count === 1, `${tag}: botões "Ver tudo": ${m.count} (esperado 1)`)
        if (m.count !== 1) continue
        check(m.h >= 44 - 0.5, `${tag}: altura ${m.h} (esperado ≥ 44)`)
        check(m.msgInside, `${tag}: a frase da lista vazia estoura a tela ("${m.msg}")`)
        const want = { 'periodo-frequencia': /^Nenhum registro hoje (com|sem) frequência( \w+)?\.$/, dia: /^Nenhum registro em [^,]+, [^.]+\.$/, 'dia-e-frequencia': /^Nenhum registro em [^,]+, \S+ \S+ (com|sem) frequência( \w+)?\.$/, tags: /^Nenhum registro de \S[^.]*\.$/, obras: /^Nenhum registro da obra \S.*\.$/ }[name]
        check(want.test(m.msg) && (name !== 'dia' || !m.msg.includes('frequência')) && (!['tags', 'obras'].includes(name) || !m.msg.includes('frequência')), `${tag}: a frase não diz os filtros ativos como esperado: "${m.msg}"`)
        check(m.inside, `${tag}: o botão não cabe na tela`)
        check(m.overflowX <= 0, `${tag}: rolagem lateral de ${m.overflowX}px`)
        check(m.contrast >= 4.5, `${tag}: contraste do texto ${m.contrast.toFixed(2)} (esperado ≥ 4,5)`)
        const ring = await focusRing(page, `[...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Ver tudo')`)
        check(ring.focused && ring.style !== 'none' && ring.width >= 2 && ring.inside, `${tag}: anel de foco ${JSON.stringify(ring)}`)
        const main = await page.$('main')
        await main.screenshot({ path: join(shots, `${scheme}-${width}-vertudo-${name}.png`) })
      }

      // --- sem filtro nenhum a mensagem de "Ver tudo" não existe (lista cheia)
      await setMemory(page, null)
      await openHistorico(page)
      check((await measureVerTudo(page)).count === 0, `${t}: "Ver tudo" apareceu com tudo no padrão`)

      // --- marcador da Frequência: repouso e marcado
      const rows = {}
      for (const [state, memory] of [['repouso', null], ['marcado', JSON.stringify({ period: 'all', frequency: someFreq })]]) {
        await setMemory(page, memory)
        await openHistorico(page)
        await page.waitForSelector('main article')
        const m = await measureMarker(page)
        rows[state] = m
        check(m.overflowX <= 0, `${t} ${state}: rolagem lateral de ${m.overflowX}px`)
        check(m.selectH >= 44 - 0.5, `${t} ${state}: alvo do seletor com ${m.selectH}px (esperado ≥ 44)`)
        if (state === 'repouso') {
          check(m.transparent, `${t} repouso: o seletor tem fundo (devia estar sem marca)`)
        } else {
          check(!m.transparent && Math.abs(m.h - 36) < 0.6, `${t} marcado: chip com ${m.h}px de altura e fundo ${!m.transparent} (esperado 36 e fundo)`)
          check(m.fillVsPage >= 3, `${t} marcado: fundo do chip contra a página ${m.fillVsPage?.toFixed(2)} (esperado ≥ 3)`)
          check(m.textVsFill >= 4.5, `${t} marcado: texto contra o fundo do chip ${m.textVsFill?.toFixed(2)} (esperado ≥ 4,5)`)
          check(m.sameAsChip, `${t} marcado: fundo e cor diferentes do chip de Período marcado`)
        }
        const ring = await focusRing(page, `document.querySelector('select[aria-label="Frequência"]')`)
        check(ring.focused, `${t} ${state}: o seletor não recebeu foco`)
        const row = await page.evaluateHandle(() => document.querySelector('select[aria-label="Frequência"]').closest('.border-b'))
        await row.asElement().screenshot({ path: join(shots, `${scheme}-${width}-frequencia-${state}-foco.png`) })
        await page.evaluate(() => document.activeElement?.blur())
        await row.asElement().screenshot({ path: join(shots, `${scheme}-${width}-frequencia-${state}.png`) })
      }
      check(Math.abs(rows.repouso.rowH - rows.marcado.rowH) < 0.6, `${t}: a faixa de filtros mudou de altura (${rows.repouso.rowH} → ${rows.marcado.rowH})`)
    }
  }
} finally {
  await browser?.close().catch(() => {})
}
console.log(`\n${ok} de ${ok + bad}`)
process.exitCode = bad === 0 && ok > 0 ? 0 : 1
