// Respiro dos formulários (F5, commit 3). Cada formulário aberto (Registrar, cronômetro pausado com "Esta sessão" aberta, lápis do
// registro e da sessão, Nova tarefa, Nova tag, Medida, Nova seleção, Nova obra, "Buscar tag" do Painel e a entrada), janela real
// (barra de rolagem clássica), 320, 360 e 1280. Vão MEDIDO entre as caixas, achadas pela estrutura (nunca pela classe):
//  - rótulo → campo 8: label em coluna com campo dentro, do texto do rótulo ao elemento seguinte;
//  - legenda → 1º conteúdo 8: legend visível de um fieldset;
//  - entre campos 16: coluna (flex ou grade) com 2 ou mais filhos que são campos (label com campo, fieldset, ou bloco com um deles e sem
//    form/section dentro), entre todos os filhos visíveis;
//  - guardas de exagero: campo → linha de ajuda continua 6 e campos → botões continua 8 (formulário que não é bloco de campos);
//  - cada estado tem que achar o mínimo de cada papel, senão a bateria falha.
// Só leitura (GET). RF_RAPIDO=1: só 360 (para as mutações).
// Uso: node --env-file=backend/.env tests/layout/respiro-formulario-layout.mjs
import puppeteer from 'puppeteer-core'
import { APP, CHROME } from '../config.mjs'
import { launch } from '../sessao.mjs'

let ok = 0
let bad = 0
const check = (cond, msg) => { cond ? ok++ : bad++; if (!cond) console.log('FALHOU', msg) }
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const widths = process.env.RF_RAPIDO === '1' ? [360] : [320, 360, 1280]

// [nome, caminho, passos (funções que devolvem o elemento a clicar), sem sessão, mínimos { rotulo, legenda, bloco, ajuda } e fora: [mínimo, vão de sempre]]
const STATES = [
  ['Registrar', '/executar?tarefa=5eed0000-0000-4000-8000-000000000009', [], false, { rotulo: 8, bloco: 10, ajuda: 1 }],
  ['Cronômetro pausado', '/executar?tarefa=5eed0000-0000-4000-8000-000000000004', [() => document.querySelector('[data-timer-choices] button[aria-expanded]')], false, { rotulo: 6, bloco: 7, ajuda: 1, fora: [1, 12] }],
  ['Lápis do registro', '/historico', [() => document.querySelector('button[aria-label^="Editar registro de"]')], false, { rotulo: 9, bloco: 10, ajuda: 1, fora: [1, 12] }],
  ['Lápis da sessão', '/historico', [
    () => [...document.querySelectorAll('main article button')].find((b) => /^\d+ sess(ão|ões)$/.test(b.textContent.trim())),
    () => document.querySelector('button[aria-label^="Editar sessão das"]'),
  ], false, { rotulo: 4, bloco: 4, ajuda: 1 }],
  ['Nova tarefa', '/', [() => [...document.querySelectorAll('main button')].find((b) => /Nova tarefa$/.test(b.textContent.trim()))], false, { rotulo: 2, bloco: 2 }],
  ['Nova tag', '/tags', [() => [...document.querySelectorAll('main button')].find((b) => /Nova tag$/.test(b.textContent.trim()))], false, { rotulo: 1, fora: [2, 8] }],
  ['Medida', '/tags', [
    () => document.querySelector('button[aria-label="Mais ações de Idiomas"]'),
    () => [...document.querySelectorAll('[role="menuitem"]')].find((b) => /medida$/.test(b.textContent.trim())),
  ], false, { rotulo: 2, legenda: 1, bloco: 6 }],
  ['Nova seleção', '/tags', [() => [...document.querySelectorAll('main button')].find((b) => /Nova seleção geral$/.test(b.textContent.trim()))], false, { rotulo: 1, legenda: 1, bloco: 4 }],
  ['Nova obra', '/tags', [() => [...document.querySelectorAll('main button')].find((b) => /Nova obra$/.test(b.textContent.trim()))], false, { rotulo: 5, bloco: 5 }],
  ['Buscar tag (Painel)', '/painel', [], false, { rotulo: 1 }],
  ['Entrada', '/', [], true, { rotulo: 1, fora: [1, 12] }],
]

// Mede na página: devolve, por papel, a lista de vãos { gap, text }
const measure = () => {
  const CONTROL = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea'
  const root = [...document.querySelectorAll('main, dialog[open], body > div form')]
  const all = [...new Set(root.flatMap((r) => [r, ...r.querySelectorAll('*')]))]
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.width > 1 && getComputedStyle(el).position !== 'absolute' && getComputedStyle(el).position !== 'fixed' }
  const kids = (el) => [...el.children].filter(shown)
  const isColumn = (el) => { const s = getComputedStyle(el); return s.display.includes('flex') && s.flexDirection === 'column' }
  const fieldLabel = (el) => el.tagName === 'LABEL' && isColumn(el) && el.querySelector(CONTROL)
  const isField = (el) => fieldLabel(el) || el.tagName === 'FIELDSET' ||
    (!['FORM', 'SECTION'].includes(el.tagName) && !el.querySelector('form, section') && [...el.querySelectorAll('label, fieldset')].some((x) => x.tagName === 'FIELDSET' || fieldLabel(x)))
  const gap = (a, b) => +(b.getBoundingClientRect().top - a.getBoundingClientRect().bottom).toFixed(2)
  const name = (el) => (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28)
  const out = { rotulo: [], legenda: [], bloco: [], ajuda: [], fora: [] }
  for (const el of all) {
    if (!shown(el) && el.tagName !== 'LEGEND') continue
    if (fieldLabel(el)) {
      const k = kids(el)
      if (k.length >= 2) out.rotulo.push({ gap: gap(k[0], k[1]), text: name(k[0]) })
      // linha de ajuda dentro do próprio rótulo (ex.: a da duração estimada)
      if (k.length >= 3 && !k[2].querySelector(CONTROL) && !k[2].matches(CONTROL)) out.ajuda.push({ gap: gap(k[1], k[2]), text: name(k[2]) })
      continue
    }
    if (el.tagName === 'LEGEND' && el.parentElement.tagName === 'FIELDSET' && el.getBoundingClientRect().width > 1) {
      const first = kids(el.parentElement).find((x) => x !== el)
      if (first) out.legenda.push({ gap: gap(el, first), text: name(el) })
      continue
    }
    const s = getComputedStyle(el)
    const k = kids(el)
    if (el.tagName === 'FIELDSET' || k.length < 2) continue
    const grid = s.display === 'grid'
    if (!grid && !isColumn(el)) continue
    const fields = k.filter(isField).length
    if (fields >= 2) {
      if (grid) {
        // grade: vão entre linhas (filhos cujo topo muda)
        const rows = [...new Map(k.map((x) => [Math.round(x.getBoundingClientRect().top), x])).values()]
        for (let i = 1; i < rows.length; i++) out.bloco.push({ gap: gap(rows[i - 1], rows[i]), text: `grade: ${name(rows[i])}` })
      } else {
        for (let i = 1; i < k.length; i++) out.bloco.push({ gap: gap(k[i - 1], k[i]), text: name(k[i]) })
      }
      continue
    }
    // campo + linha de ajuda: embrulho (div) cujo 1º filho é um label com campo e o seguinte não tem campo nem botão
    if (el.tagName === 'DIV' && fieldLabel(k[0]) && !k[1].querySelector(CONTROL) && !k[1].matches('button') && !k[1].querySelector('button')) {
      out.ajuda.push({ gap: gap(k[0], k[1]), text: name(k[1]) })
      continue
    }
    // fora dos blocos: formulário que não é bloco de campos, ou embrulho com um form como filho direto e o botão dele por fora (form → treino → botão);
    // todos os vãos entre filhos continuam como eram
    const inner = k.find((x) => x.tagName === 'FORM' && x.id)
    if (el.tagName === 'FORM' || (inner && el.querySelector(`button[form="${inner.id}"]`))) {
      for (let i = 1; i < k.length; i++) out.fora.push({ gap: gap(k[i - 1], k[i]), text: name(k[i]) })
    }
  }
  return out
}
const WANT = { rotulo: [8, 'rótulo → campo'], legenda: [8, 'legenda → 1º conteúdo'], bloco: [16, 'entre campos'], ajuda: [6, 'campo → ajuda'], fora: [null, 'fora dos blocos'] }

let withCookie
let plain
try {
  withCookie = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  plain = await puppeteer.launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const setup = async (browser) => {
    const page = await browser.newPage()
    page.setDefaultTimeout(15000)
    await page.setRequestInterception(true)
    page.on('request', (req) => (['GET', 'HEAD', 'OPTIONS'].includes(req.method()) ? req.continue() : req.abort()))
    return page
  }
  const pages = { sessao: await setup(withCookie), sem: await setup(plain) }
  for (const width of widths) {
    for (const [title, path, steps, noSession, min] of STATES) {
      const page = noSession ? pages.sem : pages.sessao
      const t = `${title} ${width}`
      await page.setViewport({ width, height: 900 })
      await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
      await page.evaluate(() => document.fonts.ready)
      if (noSession) await page.waitForSelector('input[type=password]')
      if (title.startsWith('Buscar tag')) await page.waitForSelector('section[aria-label="Comparar tags"] label')
      await pause(150)
      let found = true
      for (const [i, step] of steps.entries()) {
        const hit = await page.evaluate((src) => { const el = new Function(`return (${src})()`)(); if (!el) return false; el.click(); return true }, step.toString())
        if (!hit) { found = false; check(false, `${t}: passo ${i + 1} não achou o botão`); break }
        await pause(350)
      }
      if (!found) continue
      const m = await page.evaluate(measure)
      for (const [key, [fixed, label]] of Object.entries(WANT)) {
        const list = m[key]
        const want = fixed ?? min.fora?.[1]
        if (want == null) { check(list.length === 0, `${t}: ${label}: ${list.length} vão(s) sem valor esperado (${list.slice(0, 3).map((x) => `"${x.text}" ${x.gap}`).join('; ')})`); continue }
        const need = key === 'fora' ? (min.fora?.[0] ?? 0) : (min[key] ?? 0)
        if (need > 0) check(list.length >= need, `${t}: ${label}: ${list.length} achado(s), esperado pelo menos ${need}`)
        const wrong = list.filter((x) => Math.abs(x.gap - want) > 0.5)
        check(wrong.length === 0, `${t}: ${label}: ${wrong.length} de ${list.length} diferentes de ${want} px (${wrong.slice(0, 4).map((x) => `"${x.text}" ${x.gap}`).join('; ')})`)
      }
      if (width === 360) console.log(`  ${t}: rótulos ${m.rotulo.length}, legendas ${m.legenda.length}, vãos entre campos ${m.bloco.length}, ajudas ${m.ajuda.length}, fora dos blocos ${m.fora.length}`)
    }
  }
} catch (err) {
  check(false, `bateria sem erro inesperado: ${err.message}`)
} finally {
  await withCookie?.close().catch(() => {})
  await plain?.close().catch(() => {})
}
console.log(`\n${ok} de ${ok + bad}`)
process.exitCode = bad === 0 && ok > 0 ? 0 : 1
