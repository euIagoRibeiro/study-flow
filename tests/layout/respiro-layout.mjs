// Respiro dos cartões e das listas (F5, commit 2). Em cada tela (Lista, Executar, cronômetro pausado, Histórico, Painel com contexto
// aberto e tags comparadas, Tags com Obras e Exercícios), janela real (barra de rolagem clássica), 320, 360 e 1280:
//  - padding por papel, achado pela estrutura e pela borda (nunca pela classe de padding): cartão (article) e cartão-seção (Executar,
//    detalhe do contexto no Painel) 16 em cima e embaixo e 18 dos lados; cartão do relógio 28 × 18; cartão de tag e caixas dos
//    catálogos (Seleções gerais, Obras, Exercícios) 8 em cima e embaixo e 16 à esquerda;
//  - vão MEDIDO entre as caixas: 12 entre cartões da mesma lista (Lista, dias do Histórico, Tags); 28 entre as seções (dias do
//    Histórico, filtros → lista do Histórico, seções do Executar); 10 entre as barras horizontais (não são lista de cartões);
//  - cada papel tem que achar o mínimo do que medir, senão a bateria falha.
// Só leitura (GET). RR_RAPIDO=1: só 360 (para as mutações).
// Uso: node --env-file=backend/.env tests/layout/respiro-layout.mjs
import { APP, CHROME } from '../config.mjs'
import { launch } from '../sessao.mjs'

let ok = 0
let bad = 0
const check = (cond, msg) => { cond ? ok++ : bad++; if (!cond) console.log('FALHOU', msg) }
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const widths = process.env.RR_RAPIDO === '1' ? [360] : [320, 360, 1280]
const T = (n) => `5eed0000-0000-4000-9000-000000000${n}`

// Papéis de padding: [nome, [cima, direita, baixo, esquerda], mínimo, função que acha]
const PADS = {
  article: ['cartão (article)', [16, 18, 16, 18], 3, () => [...document.querySelectorAll('main article')]],
  secao: ['cartão-seção', [16, 18, 16, 18], 1, () => [...document.querySelectorAll('main section')].filter((s) => getComputedStyle(s).borderTopWidth === '1px')],
  relogio: ['cartão do relógio', [28, 18, 28, 18], 1, () => [...document.querySelectorAll('main div')].filter((d) => getComputedStyle(d).borderTopWidth === '1px' && [...d.children].some((p) => p.tagName === 'P' && /^(Rodando|Pausado)$/.test(p.textContent.trim())))],
  tag: ['cartão de tag', [8, 0, 8, 16], 3, () => [...document.querySelectorAll('main ul > li')].filter((li) => li.querySelector('button[aria-label^="Mais ações de "]') && getComputedStyle(li).borderTopWidth === '1px')],
  catalogo: ['caixa de catálogo', [8, 0, 8, 16], 3, () => [...document.querySelectorAll('main section[aria-label="Seleções gerais"] > *, main section[aria-label="Obras"] > *, main section[aria-label="Exercícios"] > *')].filter((el) => { const s = getComputedStyle(el); return s.borderTopWidth === '1px' && s.borderTopStyle === 'solid' })],
}
// Vãos: [nome, esperado, mínimo de vãos, função que devolve grupos de irmãos (cada grupo = lista de elementos em ordem)]
const GAPS = {
  listaTarefas: ['vão entre cartões da Lista', 12, 2, () => [...document.querySelectorAll('main ul')].filter((ul) => ul.querySelector(':scope > li > article')).map((ul) => [...ul.children])],
  listaDias: ['vão entre cartões do mesmo dia', 12, 5, () => [...document.querySelectorAll('main section[aria-label] > ul')].filter((ul) => ul.querySelector(':scope > li > article')).map((ul) => [...ul.children])],
  listaTags: ['vão entre cartões de tag', 12, 3, () => [...document.querySelectorAll('main ul')].filter((ul) => [...ul.children].some((li) => li.querySelector(':scope button[aria-label^="Mais ações de "]') && getComputedStyle(li).borderTopWidth === '1px')).map((ul) => [...ul.children])],
  dias: ['vão entre os dias', 28, 5, () => { const s = document.querySelector('main section[aria-label="Hoje"], main section[aria-label="Ontem"]'); return s ? [[...s.parentElement.children]] : [] }],
  filtrosLista: ['vão filtros → lista', 28, 1, () => [...document.querySelectorAll('main > div')].filter((d) => d.querySelector('section[aria-label="Hoje"], section[aria-label="Ontem"]')).map((d) => [...d.children])],
  secoesExecutar: ['vão entre as seções do Executar', 28, 2, () => [...document.querySelectorAll('main > div')].filter((d) => d.querySelector(':scope > section')).map((d) => [...d.children])],
  barras: ['vão entre as barras', 10, 2, () => [...document.querySelectorAll('main [role="img"]')].filter((x) => /^Barras do tempo por (tag escolhida|opção)/.test(x.getAttribute('aria-label') ?? '')).map((x) => [...x.children])],
}
const SCREENS = [
  ['Lista', '/', ['article'], ['listaTarefas']],
  ['Executar', '/executar', ['secao'], ['secoesExecutar']],
  ['Cronômetro pausado', '/executar?tarefa=5eed0000-0000-4000-8000-000000000004', ['relogio'], []],
  ['Histórico', '/historico', ['article'], ['listaDias', 'dias', 'filtrosLista']],
  ['Painel', `/painel?periodo=mes&contexto=${T('100')}&tags=${['100', '110', '312'].map(T).join(',')}`, ['secao'], ['barras']],
  ['Tags', '/tags', ['tag', 'catalogo'], ['listaTags']],
]

let browser
try {
  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(15000)
  await page.setRequestInterception(true)
  page.on('request', (req) => (['GET', 'HEAD', 'OPTIONS'].includes(req.method()) ? req.continue() : req.abort()))
  for (const width of widths) {
    await page.setViewport({ width, height: 900 })
    for (const [name, path, pads, gaps] of SCREENS) {
      const t = `${name} ${width}`
      await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
      await page.evaluate(() => document.fonts.ready)
      await pause(150)
      for (const key of pads) {
        const [label, want, min, find] = PADS[key]
        const found = await page.evaluate((src) => {
          return new Function(`return (${src})()`)().filter((el) => el.getBoundingClientRect().height > 0).map((el) => {
            const s = getComputedStyle(el)
            return { pad: [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map((v) => parseFloat(v)), text: (el.getAttribute('aria-label') || el.textContent).trim().replace(/\s+/g, ' ').slice(0, 30) }
          })
        }, find.toString())
        check(found.length >= min, `${t}: ${label}: ${found.length} achado(s), esperado pelo menos ${min}`)
        const wrong = found.filter((x) => x.pad.some((v, i) => Math.abs(v - want[i]) > 0.01))
        check(wrong.length === 0, `${t}: ${label}: ${wrong.length} de ${found.length} sem padding ${want.join('/')} (${wrong.slice(0, 2).map((x) => `"${x.text}" ${x.pad.join('/')}`).join('; ')})`)
      }
      for (const key of gaps) {
        const [label, want, min, find] = GAPS[key]
        const measured = await page.evaluate((src) => new Function(`return (${src})()`)().flatMap((group) => {
          const boxes = group.map((el) => el.getBoundingClientRect()).filter((r) => r.height > 0)
          return boxes.slice(1).map((r, i) => +(r.top - boxes[i].bottom).toFixed(2))
        }), find.toString())
        check(measured.length >= min, `${t}: ${label}: ${measured.length} vão(s) medido(s), esperado pelo menos ${min}`)
        const wrong = measured.filter((g) => Math.abs(g - want) > 0.5)
        check(wrong.length === 0, `${t}: ${label}: ${wrong.length} de ${measured.length} diferentes de ${want} px (${wrong.slice(0, 4).join(', ')})`)
      }
      if (width === 360) console.log(`  ${t}: ${pads.length} papel(éis) de padding, ${gaps.length} de vão`)
    }
  }
} catch (err) {
  check(false, `bateria sem erro inesperado: ${err.message}`)
} finally {
  await browser?.close().catch(() => {})
}
console.log(`\n${ok} de ${ok + bad}`)
process.exitCode = bad === 0 && ok > 0 ? 0 : 1
