// Escala de raios (F5, commit 1): 4 (barras dos gráficos) · 8 (botão de texto e link) · 12 (controle) · 16 (cartão e superfície)
// · pílula. Em cada tela (Lista, Executar, Registrar, cronômetro, Histórico, Painel, Tags com Obras e Exercícios, e o menu ⋯
// aberto), janela real (barra de rolagem clássica), 320, 360 e 1280:
//  - todo elemento visível com raio tem os 4 cantos na escala (0, 4, 8, 12 ou 16 px) ou em pílula (raio ≥ metade da altura);
//  - por papel, achado pelo conteúdo e pela estrutura (nunca pela classe de raio): cartões do Histórico e da Lista (article),
//    cartões de tag, botões tracejados "+ Nova …" e o menu ⋯ com 16; campos (input, select, textarea), botão principal e
//    secundário com 12; "N sessões" do Histórico, logo e itens do menu ⋯ com 8;
//  - cada tela e cada papel tem que achar o que medir (contagem mínima): sem isso a bateria falha.
// Só leitura (GET). RL_RAPIDO=1: só 360 (para as mutações).
// Uso: node --env-file=backend/.env tests/layout/raios-layout.mjs
import { APP, CHROME } from '../config.mjs'
import { launch } from '../sessao.mjs'

let ok = 0
let bad = 0
const check = (cond, msg) => { cond ? ok++ : bad++; if (!cond) console.log('FALHOU', msg) }
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const widths = process.env.RL_RAPIDO === '1' ? [360] : [320, 360, 1280]

// Papéis: [nome, raio esperado, mínimo achado, função que acha (roda na página)]
const ROLES = {
  cartaoArticle: ['cartão (article)', 16, 3, () => [...document.querySelectorAll('main article')]],
  cartaoTag: ['cartão de tag', 16, 3, () => [...document.querySelectorAll('main ul > li')].filter((li) => li.querySelector('button[aria-label^="Mais ações de "]') && getComputedStyle(li).borderTopWidth === '1px')],
  tracejado: ['botão tracejado "+ Nova …"', 16, 1, () => [...document.querySelectorAll('main button')].filter((b) => getComputedStyle(b).borderTopStyle === 'dashed' && /^\+?\s*Nova /.test(b.textContent.trim()))],
  campo: ['campo', 12, 3, () => [...document.querySelectorAll('main input:not([type=checkbox]):not([type=radio]):not([type=hidden]), main select, main textarea')]],
  botaoPrincipal: ['botão principal', 12, 1, () => [...document.querySelectorAll('main button')].filter((b) => /^(▸\s*)?Iniciar cronômetro$|^Registrar$/.test(b.textContent.trim()))],
  botaoSecundario: ['botão secundário', 12, 1, () => [...document.querySelectorAll('main button')].filter((b) => /^(Pausar|Retomar|Finalizar)$/.test(b.textContent.trim()) && getComputedStyle(b).borderTopWidth === '1px')],
  sessoes: ['"N sessões"', 8, 3, () => [...document.querySelectorAll('main article button')].filter((b) => /^\d+ sess(ão|ões)$/.test(b.textContent.trim()))],
  logo: ['logo', 8, 1, () => [...document.querySelectorAll('header h1 a')]],
  menu: ['menu ⋯', 16, 1, () => [...document.querySelectorAll('[role="menu"]')]],
  itemMenu: ['item do menu ⋯', 8, 2, () => [...document.querySelectorAll('[role="menu"] [role="menuitem"]')]],
}
const SCREENS = [
  ['Lista', '/', ['cartaoArticle', 'tracejado', 'logo']],
  ['Executar', '/executar', ['logo']],
  ['Registrar', '/executar?tarefa=5eed0000-0000-4000-8000-000000000009', ['campo', 'botaoPrincipal', 'logo']],
  ['Cronômetro pausado', '/executar?tarefa=5eed0000-0000-4000-8000-000000000004', ['campo', 'botaoSecundario']],
  ['Histórico', '/historico', ['cartaoArticle', 'sessoes']],
  ['Painel', '/painel', ['logo']],
  ['Tags', '/tags', ['cartaoTag', 'tracejado']],
  ['Menu ⋯ aberto (Lista)', '/', ['menu', 'itemMenu'], () => document.querySelector('button[aria-label="Mais ações de Programar"]').click()],
]

// Todo elemento visível com raio: os 4 cantos na escala ou em pílula
const scan = () => {
  const SCALE = [0, 4, 8, 12, 16]
  const out = { rounded: 0, off: [] }
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) continue
    const s = getComputedStyle(el)
    if (s.display === 'none' || s.visibility === 'hidden') continue
    const corners = [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomRightRadius, s.borderBottomLeftRadius].map((v) => parseFloat(v) || 0)
    if (corners.every((c) => c === 0)) continue
    out.rounded++
    const pill = (c) => c >= Math.min(r.width, r.height) / 2 - 0.5
    const bad = corners.filter((c) => !SCALE.includes(c) && !pill(c))
    if (bad.length) out.off.push(`${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') || el.textContent).trim().replace(/\s+/g, ' ').slice(0, 30)}" ${corners.join('/')} (${Math.round(r.width)}×${Math.round(r.height)})`)
  }
  return out
}

let browser
try {
  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(15000)
  await page.setRequestInterception(true)
  page.on('request', (req) => (['GET', 'HEAD', 'OPTIONS'].includes(req.method()) ? req.continue() : req.abort()))
  for (const width of widths) {
    await page.setViewport({ width, height: 900 })
    for (const [name, path, roles, before] of SCREENS) {
      const t = `${name} ${width}`
      await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
      await page.evaluate(() => document.fonts.ready)
      if (before) { await page.evaluate(before); await pause(200) }
      await pause(150)
      const s = await page.evaluate(scan)
      check(s.rounded >= 5, `${t}: só ${s.rounded} elemento(s) com raio (a tela não carregou?)`)
      check(s.off.length === 0, `${t}: ${s.off.length} raio(s) fora da escala: ${s.off.slice(0, 3).join('; ')}`)
      for (const key of roles) {
        const [label, want, min, find] = ROLES[key]
        const found = await page.evaluate((src) => {
          const fn = new Function(`return (${src})()`)
          return fn().filter((el) => el.getBoundingClientRect().height > 0).map((el) => {
            const s = getComputedStyle(el)
            return { corners: [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomRightRadius, s.borderBottomLeftRadius].map((v) => parseFloat(v) || 0), text: (el.getAttribute('aria-label') || el.textContent).trim().replace(/\s+/g, ' ').slice(0, 30) }
          })
        }, find.toString())
        check(found.length >= min, `${t}: ${label}: ${found.length} achado(s), esperado pelo menos ${min}`)
        const wrong = found.filter((x) => x.corners.some((c) => c !== want))
        check(wrong.length === 0, `${t}: ${label}: ${wrong.length} de ${found.length} sem ${want} px (${wrong.slice(0, 2).map((x) => `"${x.text}" ${x.corners.join('/')}`).join('; ')})`)
      }
      if (width === 360) console.log(`  ${t}: ${s.rounded} elementos com raio, ${roles.length} papel(éis)`)
    }
  }
} catch (err) {
  check(false, `bateria sem erro inesperado: ${err.message}`)
} finally {
  await browser?.close().catch(() => {})
}
console.log(`\n${ok} de ${ok + bad}`)
process.exitCode = bad === 0 && ok > 0 ? 0 : 1
