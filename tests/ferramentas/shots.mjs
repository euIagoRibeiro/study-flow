// Prints das telas pra comparar antes × depois, em tests/out/<rótulo>/.
// Uso: node ferramentas/shots.mjs antes|depois (passo a passo no README)
// Relógio congelado (out/clock.txt): o cronômetro rodando do seed não muda
// entre as rodadas. Apagar o clock.txt pra começar uma comparação nova.
// Com --sem-selecoes, esconde os blocos de seleção, os chips delas e a seção Seleções do Painel: o resto
// tem que dar 0 pixels contra o "antes" (só o campo novo mudou); --sem-obras,
// o mesmo pra seção Obras; --sem-obra-campo, pros campos Obra e Link e o chip e
// o link do Histórico
// --sem-duracao, pro "Durou" do Finalizar e o aviso de sessão longa;
// --sem-atalhos, pras seções "Obras em andamento" e "Recentes" do Executar (O5);
// --sem-estimativa, pro campo da duração estimada (Registrar e lápis);
// --sem-descricao, pro campo e o texto da descrição;
// --sem-segundos, pros tempos do Histórico e o "antes:" do cronômetro;
// --sem-medidas-linhas, pras linhas de medida da tabela de contextos do Painel (MA2b);
// --sem-medidas, pra seção "Medidas" do Painel (MA4): as outras telas têm que dar 0 pixels, e no
// Painel só muda a partir da seção (o "antes" é a mesma árvore com a seção escondida, sem stash);
// --sem-tag-filtro, pro gatilho "Tags" do Histórico (a linha dele some e a faixa volta à altura de antes);
// --sem-obra-filtro, pro gatilho "Obras" do Histórico (abaixo de 640 a faixa volta à altura de antes);
// --sem-dias, pra seção "Dias por tag" do Painel (o Painel volta a ser o de antes da seção);
// --escuro tira todos os prints no tema escuro (sem ela, no claro; a Comparar tags sai nos dois de qualquer jeito);
// --sem-atividade esconde o botão da Atividade no topo, sem tirar o lugar dele (o resto tem que dar 0 pixels contra o "antes");
// --linha-antiga devolve ao token --linha o valor de antes do 4b (#bcd0e3 / #383c45): o escuro tem que dar 0 pixels contra o "antes"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { APP, CHROME, OUT as here } from '../config.mjs'
import { launch } from '../sessao.mjs'

const label = process.argv[2]
const clockFile = join(here, 'clock.txt')
if (!existsSync(clockFile)) writeFileSync(clockFile, String(Date.now()))
const frozen = Number(readFileSync(clockFile, 'utf8'))
const out = join(here, label)
mkdirSync(out, { recursive: true })

const pages = [
  ['lista', '/'],
  ['historico', '/historico'],
  ['tags', '/tags'],
  ['executar-lista', '/executar'],
  ['executar-vestibular', '/executar?tarefa=5eed0000-0000-4000-8000-000000000009'],
  ['executar-aib', '/executar?tarefa=5eed0000-0000-4000-8000-000000000011'],
  ['timer-rodando', '/executar?tarefa=5eed0000-0000-4000-8000-000000000002'],
  ['timer-pausado', '/executar?tarefa=5eed0000-0000-4000-8000-000000000004'],
  ['executar-exfis', '/executar?tarefa=5eed0000-0000-4000-8000-000000000006'],
  ['painel', '/painel'],
  ['atividade', '/atividade'],
]
const browser = await launch({
  executablePath: CHROME,
  ignoreDefaultArgs: ['--hide-scrollbars'],
})
const page = await browser.newPage()
const SCHEME = process.argv.includes('--escuro') ? 'dark' : 'light'
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: SCHEME }])
await page.evaluateOnNewDocument((t) => {
  const Real = Date
  class Frozen extends Real {
    constructor(...a) { super(...(a.length ? a : [t])) }
    static now() { return t }
  }
  globalThis.Date = Frozen
}, frozen)
if (process.argv.includes('--linha-antiga')) {
  await page.evaluateOnNewDocument(() => addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = ':root { --linha: light-dark(#bcd0e3, #383c45) !important; }'
    document.head.append(style)
  }))
}
if (process.argv.includes('--sem-selecoes')) {
  await page.evaluateOnNewDocument(() => addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = '[data-selection-block], [data-selection-chips], [data-session-selections], [data-session-choices], [data-timer-choices], section[aria-label="Seleções"] { display: none !important; }'
    document.head.append(style)
  }))
}
// Com --sem-tag-filtro, esconde o gatilho do filtro de tags do Histórico (o painel só abre por ele)
if (process.argv.includes('--sem-tag-filtro')) {
  await page.evaluateOnNewDocument(() => addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = '[data-tag-filter] { display: none !important; }'
    document.head.append(style)
  }))
}
// Com --sem-obra-filtro, esconde o gatilho do filtro por obra do Histórico (o painel só abre por ele)
if (process.argv.includes('--sem-obra-filtro')) {
  await page.evaluateOnNewDocument(() => addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = '[data-work-filter] { display: none !important; }'
    document.head.append(style)
  }))
}
// Com --sem-atividade, esconde o botão "Atividade" do topo sem tirar o lugar dele (Tags e tema ficam onde estavam)
if (process.argv.includes('--sem-atividade')) {
  await page.evaluateOnNewDocument(() => addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = '[data-nav-atividade] { visibility: hidden !important; }'
    document.head.append(style)
  }))
}
// Com --sem-dias, esconde a seção "Dias por tag" do Painel
if (process.argv.includes('--sem-dias')) {
  await page.evaluateOnNewDocument(() => addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = 'section[aria-label="Dias por tag"] { display: none !important; }'
    document.head.append(style)
  }))
}
// Com --sem-obras, esconde a seção Obras da tela de tags (O3b)
if (process.argv.includes('--sem-obras')) {
  await page.evaluateOnNewDocument(() => addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = '[data-works-block] { display: none !important; }'
    document.head.append(style)
  }))
}
// Com --sem-obra-campo, esconde os campos Obra e Link (Registrar, painel e
// lápis) e o chip da obra e o link no Histórico (O4d)
if (process.argv.includes('--sem-obra-campo')) {
  await page.evaluateOnNewDocument(() => addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = '[data-work-field], [data-link-field], [data-work-chips], [data-record-link] { display: none !important; }'
    document.head.append(style)
  }))
}
// Com --sem-duracao, esconde o "Durou" do Finalizar e o aviso de sessão longa
if (process.argv.includes('--sem-duracao')) {
  await page.evaluateOnNewDocument(() => addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = '[data-duration-field], [data-long-warning] { display: none !important; }'
    document.head.append(style)
  }))
}
// Com --sem-atalhos, esconde "Obras em andamento" e "Recentes" (O5)
if (process.argv.includes('--sem-atalhos')) {
  await page.evaluateOnNewDocument(() => addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = '[data-shortcuts] { display: none !important; }'
    document.head.append(style)
  }))
}
// Com --sem-estimativa, esconde o campo da duração estimada (rótulo, campo e a
// linha de baixo), pelo começo do rótulo: o antigo e o novo têm textos diferentes
if (process.argv.includes('--sem-estimativa')) {
  await page.evaluateOnNewDocument(() => addEventListener('DOMContentLoaded', () => {
    const hide = () => document.querySelectorAll('label').forEach((l) => {
      if (l.querySelector('span')?.textContent.trim().startsWith('Duração estimada')) l.style.setProperty('display', 'none', 'important')
    })
    new MutationObserver(hide).observe(document.body, { childList: true, subtree: true })
    hide()
  }))
}
// Com --sem-medidas, esconde a seção "Medidas" do Painel (MA4)
if (process.argv.includes('--sem-medidas')) {
  await page.evaluateOnNewDocument(() => addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = 'section[aria-label="Medidas"] { display: none !important; }'
    document.head.append(style)
  }))
}
// Com --sem-medidas-linhas, esconde as linhas de medida da tabela de contextos do Painel (MA2b): as
// linhas-irmãs e as linhas só de medida. O resto do Painel tem que dar 0 pixels contra o "antes"
if (process.argv.includes('--sem-medidas-linhas')) {
  await page.evaluateOnNewDocument(() => addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = 'tr[data-measure-row], tr[data-measure-only] { display: none !important; }'
    document.head.append(style)
  }))
}
// Com --sem-descricao, esconde o campo "O que foi feito" (rótulo e campo, que passou de input
// a textarea) e o texto da descrição nos cartões: o resto tem que dar 0 pixels contra o "antes"
if (process.argv.includes('--sem-descricao')) {
  await page.evaluateOnNewDocument(() => addEventListener('DOMContentLoaded', () => {
    const hide = () => {
      document.querySelectorAll('label').forEach((l) => {
        if (l.querySelector('span')?.textContent.trim().startsWith('O que foi feito')) l.style.setProperty('display', 'none', 'important')
      })
      document.querySelectorAll('article p.text-conteudo').forEach((p) => p.style.setProperty('display', 'none', 'important'))
    }
    new MutationObserver(hide).observe(document.body, { childList: true, subtree: true })
    hide()
  }))
}
// Com --sem-segundos, esconde os tempos do Histórico (total do registro, cada
// sessão, total do dia) e a linha "Sessão N · antes:" do cronômetro. Pela
// estrutura da página, não por atributo: o "antes" (o código de antes) não teria
if (process.argv.includes('--sem-segundos')) {
  await page.evaluateOnNewDocument(() => addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style')
    style.textContent = 'article h4 + span.font-dados, article li > div.font-dados > span:first-child, section[aria-label] > h3 > span:nth-of-type(2) { display: none !important; }'
    document.head.append(style)
    const hide = () => document.querySelectorAll('main p.font-dados').forEach((p) => {
      if (/^(Sessão \d+ · antes: |Primeira sessão|\d+ sess(ão|ões) até agora)/.test(p.textContent)) p.style.setProperty('visibility', 'hidden', 'important')
    })
    new MutationObserver(hide).observe(document.body, { childList: true, subtree: true, characterData: true })
    hide()
  }))
}
// Formulário de edição aberto num registro SEM treino ("Desenho da fase de
// trabalho", Programar): no Histórico e no cartão da Lista
const openEditOn = (desc) => page.evaluate((desc) => {
  const a = [...document.querySelectorAll('article')].filter((x) => [...x.querySelectorAll(':scope > p')].some((p) => p.textContent.trim() === desc))[0]
  a.querySelector('button[aria-label^="Editar registro"]').click()
}, desc)
for (const width of [320, 375, 768, 1280]) {
  await page.setViewport({ width, height: 800 })
  await page.goto(`${APP}/historico`, { waitUntil: 'networkidle0' })
  await openEditOn('Desenho da fase de trabalho')
  await new Promise((r) => setTimeout(r, 300))
  await page.screenshot({ path: join(out, `editar-historico-${width}.png`), fullPage: true })
  await page.goto(`${APP}/`, { waitUntil: 'networkidle0' })
  await page.evaluate(() => document.querySelector('button[aria-label="Mais ações de Programar"]').click())
  await new Promise((r) => setTimeout(r, 100))
  await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].find((x) => x.textContent.trim() === 'Ver histórico').click())
  await new Promise((r) => setTimeout(r, 200))
  await openEditOn('Desenho da fase de trabalho')
  await new Promise((r) => setTimeout(r, 300))
  await page.screenshot({ path: join(out, `editar-lista-${width}.png`), fullPage: true })
}
// Lápis da sessão aberto (passo 4 das seleções por sessão): a 1ª sessão do registro do seed que tem escolha própria
for (const width of [320, 375, 768, 1280]) {
  await page.setViewport({ width, height: 800 })
  await page.goto(`${APP}/historico`, { waitUntil: 'networkidle0' })
  const opened = await page.evaluate(() => {
    const card = [...document.querySelectorAll('main article')].find((a) =>
      [...a.querySelectorAll(':scope > p')].some((p) => p.textContent.trim() === 'Hooks: useEffect e função de limpeza'))
    const toggle = card && [...card.querySelectorAll('button[aria-expanded]')].find((b) => /sess(ão|ões)/.test(b.textContent))
    if (!toggle) return false
    toggle.click()
    return true
  })
  if (!opened) throw new Error('cartão "Hooks: useEffect e função de limpeza" não encontrado no Histórico')
  await new Promise((r) => setTimeout(r, 200))
  const pencil = await page.evaluate(() => {
    const card = [...document.querySelectorAll('main article')].find((a) =>
      [...a.querySelectorAll(':scope > p')].some((p) => p.textContent.trim() === 'Hooks: useEffect e função de limpeza'))
    const button = card.querySelector('button[aria-label^="Editar sessão"]')
    button?.click()
    return Boolean(button)
  })
  if (!pencil) throw new Error('lápis da sessão não encontrado')
  await new Promise((r) => setTimeout(r, 300))
  await page.screenshot({ path: join(out, `lapis-sessao-${width}.png`), fullPage: true })
}
for (const [name, path] of pages) {
  for (const width of [320, 375, 768, 1280]) {
    await page.setViewport({ width, height: 800 })
    await page.goto(APP + path, { waitUntil: 'networkidle0' })
    await page.screenshot({ path: join(out, `${name}-${width}.png`), fullPage: true })
  }
}
// Comparar tags com as barras (fase 3 do passo 6): o mês do relógio congelado, 5 tags do seed (raiz e
// filha aninhadas, caminho longo de 3 níveis, uma de 2 níveis, uma sem tempo), claro e escuro
{
  const day = new Date(frozen)
  const start = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-01`
  const ids = ['100', '110', '312', '510', '621'].map((n) => `5eed0000-0000-4000-9000-000000000${n}`)
  for (const scheme of ['light', 'dark']) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }])
    for (const width of [320, 375, 768, 1280]) {
      await page.setViewport({ width, height: 800 })
      await page.goto(`${APP}/painel?periodo=mes&inicio=${start}&tags=${ids.join(',')}`, { waitUntil: 'networkidle0' })
      const bars = await page.evaluate(() => {
        const section = document.querySelector('section[aria-label="Comparar tags"]')
        return section ? section.querySelectorAll('[role="img"] > div').length : -1
      })
      if (bars !== 5) throw new Error(`Comparar tags: esperava 5 barras, achei ${bars}`)
      const name = `painel-comparar-${scheme === 'dark' ? 'escuro' : 'claro'}-${width}`
      await page.screenshot({ path: join(out, `${name}.png`), fullPage: true })
      const section = await page.$('section[aria-label="Comparar tags"]')
      await section.screenshot({ path: join(out, `${name}-secao.png`), captureBeyondViewport: true })
    }
  }
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: SCHEME }])
}
// Sessões abertas nos 10 primeiros cartões do Histórico (a página inteira ficaria alta demais)
for (const width of [320, 375, 768, 1280]) {
  await page.setViewport({ width, height: 800 })
  await page.goto(`${APP}/historico`, { waitUntil: 'networkidle0' })
  const bottom = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('main article')].slice(0, 10)
    for (const card of cards) [...card.querySelectorAll('button[aria-expanded]')].find((b) => /sess(ão|ões)/.test(b.textContent))?.click()
    return cards.length
  })
  if (bottom !== 10) throw new Error(`esperava 10 cartões no Histórico, achei ${bottom}`)
  await new Promise((r) => setTimeout(r, 300))
  const height = await page.evaluate(() => Math.ceil([...document.querySelectorAll('main article')][9].getBoundingClientRect().bottom + scrollY) + 8)
  const useful = await page.evaluate(() => document.documentElement.clientWidth)
  await page.screenshot({ path: join(out, `historico-sessoes-${width}.png`), clip: { x: 0, y: 0, width: useful, height }, captureBeyondViewport: true })
}
// Painel de Tags ou Obras aberto: o flutuante (folha ou popover, desde a F2) sai no print da janela, sem esticar a página; o antigo
// (no fluxo, no "antes" de antes da F2) sai da página até 16 px abaixo dele
const PANEL = '[data-filter-panel], fieldset[id]'
async function panelShot(path, useful) {
  const floating = await page.evaluate(() => !!document.querySelector('[data-filter-panel]'))
  if (floating) return page.screenshot({ path, clip: { x: 0, y: 0, width: useful, height: await page.evaluate(() => innerHeight) }, captureBeyondViewport: false })
  const bottom = await page.evaluate(() => Math.ceil(document.querySelector('fieldset[id]').getBoundingClientRect().bottom + scrollY) + 16)
  return page.screenshot({ path, clip: { x: 0, y: 0, width: useful, height: bottom }, captureBeyondViewport: true })
}
// Filtro de tags do Histórico: com uma tag (o contexto 5eed…100) e com o painel aberto e o 1º contexto aberto; só existe
// no código que tem o filtro (no "antes" do HEAD, sem o gatilho, não sai foto). Recorte dos primeiros 1000 px
for (const width of [320, 375, 768, 1280]) {
  if (process.argv.includes('--sem-tag-filtro')) break
  await page.setViewport({ width, height: 800 })
  await page.goto(`${APP}/historico?tags=5eed0000-0000-4000-9000-000000000100`, { waitUntil: 'networkidle0' })
  if (!(await page.$('button[aria-label^="Tags:"]'))) break
  const useful = await page.evaluate(() => document.documentElement.clientWidth)
  await page.screenshot({ path: join(out, `historico-tags-uma-${width}.png`), clip: { x: 0, y: 0, width: useful, height: 1000 }, captureBeyondViewport: true })
  await page.goto(`${APP}/historico`, { waitUntil: 'networkidle0' })
  await page.evaluate(() => document.querySelector('button[aria-label^="Tags:"]').click())
  await page.waitForSelector(PANEL)
  await page.evaluate((sel) => document.querySelector(sel).querySelector('button[aria-label^="Subtags de"]')?.click(), PANEL)
  await new Promise((r) => setTimeout(r, 300))
  await panelShot(join(out, `historico-tags-painel-${width}.png`), useful)
}
// Filtro por obra do Histórico: com uma obra (a 1ª em andamento do seed) e com o painel aberto; só existe no código que tem o
// filtro (no "antes" do HEAD, sem o gatilho, não sai foto). Recorte dos primeiros 1000 px
for (const width of [320, 375, 768, 1280]) {
  if (process.argv.includes('--sem-obra-filtro')) break
  await page.setViewport({ width, height: 800 })
  await page.goto(`${APP}/historico?obras=5eed0000-0000-4000-a400-000000000001`, { waitUntil: 'networkidle0' })
  if (!(await page.$('button[aria-label^="Obras:"]'))) break
  const useful = await page.evaluate(() => document.documentElement.clientWidth)
  await page.screenshot({ path: join(out, `historico-obras-uma-${width}.png`), clip: { x: 0, y: 0, width: useful, height: 1000 }, captureBeyondViewport: true })
  await page.goto(`${APP}/historico`, { waitUntil: 'networkidle0' })
  await page.evaluate(() => document.querySelector('button[aria-label^="Obras:"]').click())
  await page.waitForSelector(PANEL)
  await new Promise((r) => setTimeout(r, 300))
  await panelShot(join(out, `historico-obras-painel-${width}.png`), useful)
}
await browser.close()
console.log(`prints em ${label}/`)
