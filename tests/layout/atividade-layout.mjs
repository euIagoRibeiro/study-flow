// Layout da Atividade e do botão do topo. Janela real (barra de rolagem clássica), 320 a 1280, claro e escuro. Respostas
// INJETADAS de GET /atividade (nomes de 60 caracteres, palavra de 40 sem espaço, caminho de 3 níveis com tags inventadas "ZL …",
// muitos campos, cascata) e estados vazio, falha e filtro (Tipo e Ação); nada é gravado. Confere:
//  - sem rolagem lateral; nada além da coluna; nada saindo do cartão; texto sem vazar da própria caixa;
//  - toque de 44 px (elementFromPoint) no botão do topo, nos seletores, no "Carregar mais" e no "Tentar de novo", sem invadir o vizinho;
//  - anel de foco (4 px) sem corte por ancestral com overflow nem pela janela;
//  - contraste no pixel ≥ 4,5 (título, nome, linhas do "o que mudou", cabeçalho do dia, hora, nota do topo, vazio, aviso);
//  - topo numa linha abaixo de 640 (o botão novo não quebra a linha em 320), nenhum ícone além da janela, e 107 px a partir de 640;
//  - mínimos por estado (falha se não achar o que medir).
// Todo print com captureBeyondViewport: false (sem isso a barra de rolagem some e a página se rearranja no meio da medida).
// Folhas em tests/out/atv-prints/ (320, 360 e 1280). AL_RAPIDO=1: só 320 e 1280 no claro, sem folhas (mutações).
// Uso: node --env-file=backend/.env tests/layout/atividade-layout.mjs
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import pngjs from 'pngjs'
import { API, APP, CHROME, OUT } from '../config.mjs'
import { apiFetch, launch } from '../sessao.mjs'

const { PNG } = pngjs
let ok = 0
let bad = 0
const check = (cond, msg) => { cond ? ok++ : bad++; if (!cond) console.log('FALHOU', msg) }
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const FAST = process.env.AL_RAPIDO === '1'
const WIDTHS = FAST ? [320, 1280] : [320, 360, 375, 414, 640, 768, 1280]
const SCHEMES = FAST ? ['light'] : ['light', 'dark']
const SHEET = [320, 360, 1280]
const DIR = join(OUT, 'atv-prints')
mkdirSync(DIR, { recursive: true })
const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const ratio = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05) }

const realTags = await (await apiFetch(`${API}/tags`)).json()
const template = realTags[0]
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const L = { a: id(801), b: id(802), c: id(803) }
const tag = (tid, name, parentId, level) => ({ ...template, id: tid, name, parentId, level, active: true, tracksPhase: false, tracksWorkout: false })
const MINE = [
  tag(L.a, 'ZL Contexto com um nome bem comprido para quebrar', null, 1),
  tag(L.b, 'Subtag também bem longa no segundo nível', L.a, 2),
  tag(L.c, 'Tema do terceiro nível com nome longo', L.b, 3),
]
const LONG = 'Tarefa com um título de sessenta caracteres para medir a quebra'
const WORD = 'Palavrasemespacoquetemquarentacaracteres'
const now = new Date()
const at = (offset, h, m) => { const d = new Date(now); d.setDate(d.getDate() - offset); d.setHours(h, m, 0, 0); return d }
const dk = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
let n = 5000
const group = (offset, h, m, events) => ({ key: `g${n}`, day: dk(at(offset, h, m)), occurredAt: at(offset, h, m).toISOString(), events: events.map((e) => ({ id: n--, entityId: id(900), executionId: null, before: null, after: null, ...e })) })
const DATA = {
  groups: [
    group(0, 10, 5, [{ action: 'registro.editado', entity: 'registro', executionId: id(900), before: { rootTagId: null, tagIds: [], descriptionChars: null, phase: null, estimatedSeconds: null, completedAt: at(1, 22, 0).toISOString() },
      after: { rootTagId: L.a, tagIds: [L.b, L.c], descriptionChars: 1830, phase: 'implementacao', estimatedSeconds: 5400, completedAt: at(0, 9, 0).toISOString(), label: LONG } }]),
    group(0, 9, 40, [
      { action: 'tag.arquivada', entity: 'tag', entityId: L.a, before: { active: true }, after: { active: false, label: MINE[0].name } },
      { action: 'tag.arquivada', entity: 'tag', entityId: L.b, before: { active: true }, after: { active: false, label: MINE[1].name, cascadeOf: L.a } },
      { action: 'tag.arquivada', entity: 'tag', entityId: L.c, before: { active: true }, after: { active: false, label: MINE[2].name, cascadeOf: L.a } },
    ]),
    group(0, 8, 0, [{ action: 'tag.editada', entity: 'tag', before: { name: WORD }, after: { name: `${WORD} e mais`, label: `${WORD} e mais` } }]),
    group(1, 21, 30, [{ action: 'sessao.nota_editada', entity: 'sessao', executionId: id(900), before: { noteChars: null }, after: { noteChars: 2000, label: LONG } }]),
    group(1, 20, 0, [{ action: 'selecao.criada', entity: 'selecao', after: { name: 'Natureza da atividade', multiple: true, options: ['estudo', 'pesquisa', 'prática', 'criação', 'lazer'] } }]),
    group(1, 19, 0, [{ action: 'registro.treino_salvo', entity: 'registro', executionId: id(900), after: { workout: { exercises: 30, sets: 1500 }, summarized: true, label: LONG } }]),
  ],
  next: 4000,
}
const EMPTY = { groups: [], next: null }

let browser
try {
  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(15000)
  await page.emulateTimezone('America/Sao_Paulo')
  let mode = 'dados'
  const writes = []
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { writes.push(req.url()); return req.abort() }
    const url = new URL(req.url())
    const json = (body, status = 200) => req.respond({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.pathname === '/api/tags') return json([...realTags, ...MINE])
    if (url.pathname === '/api/atividade') {
      if (mode === 'vazio') return json(EMPTY)
      if (mode === 'falha') return json({ error: 'x' }, 500)
      return json(DATA)
    }
    return req.continue()
  })
  const STATES = [
    ['dados', '/atividade', 6],
    ['filtro', '/atividade?tipo=tag&acao=tag.arquivada', 6],
    ['vazio', '/atividade?tipo=tag', 0],
    ['falha', '/atividade', 0],
  ]
  const shots = {}
  for (const scheme of SCHEMES) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }])
    for (const width of WIDTHS) {
      for (const [state, path, cards] of STATES) {
        const t = `${scheme} ${state} ${width}`
        mode = state === 'filtro' ? 'dados' : state
        await page.setViewport({ width, height: 900 })
        await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
        await page.evaluate(() => document.fonts.ready)
        await pause(150)
        const m = await page.evaluate(() => {
          const cw = document.documentElement.clientWidth
          const main = document.querySelector('main')
          const mainR = main.getBoundingClientRect()
          const out = []
          for (const el of main.querySelectorAll('*')) {
            const r = el.getBoundingClientRect()
            if (!r.width || getComputedStyle(el).position === 'absolute') continue
            if (r.right > mainR.right + 0.5 || r.left < mainR.left - 0.5) out.push(el.tagName)
          }
          const cardsEls = [...main.querySelectorAll('[data-activity-group]')]
          const leak = []
          for (const card of cardsEls) {
            const cr = card.getBoundingClientRect()
            for (const el of card.querySelectorAll('*')) {
              const r = el.getBoundingClientRect()
              if (r.width && (r.right > cr.right + 0.5 || r.left < cr.left - 0.5)) leak.push(el.textContent.slice(0, 20))
              if (el.children.length === 0 && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline') leak.push(`scroll ${el.textContent.slice(0, 20)}`)
            }
          }
          // Toque: a área do alvo pelo elementFromPoint, nas duas linhas do centro
          const hit = (el) => {
            const r = el.getBoundingClientRect()
            const cx = r.left + r.width / 2
            const cy = r.top + r.height / 2
            const mine = (x, y) => { const e = document.elementFromPoint(x, y); return Boolean(e && (e === el || el.contains(e))) }
            let l = cx; while (l > 0 && mine(l - 0.5, cy)) l -= 0.5
            let rr = cx; while (rr < innerWidth && mine(rr + 0.5, cy)) rr += 0.5
            let tp = cy; while (tp > 0 && mine(cx, tp - 0.5)) tp -= 0.5
            let b = cy; while (b < innerHeight && mine(cx, b + 0.5)) b += 0.5
            return { w: rr - l + 0.5, h: b - tp + 0.5 }
          }
          const targets = [
            ...[...document.querySelectorAll('header a[aria-label="Atividade"]')].map((e) => ['Atividade', e]),
            ...[...main.querySelectorAll('select')].map((e) => [e.getAttribute('aria-label'), e]),
            ...[...main.querySelectorAll('button')].map((e) => [e.textContent.trim(), e]),
          ]
          const touch = targets.map(([name, el]) => {
            el.scrollIntoView({ block: 'center', behavior: 'instant' })
            return { name, ...hit(el) }
          })
          scrollTo(0, 0)
          // Anel de foco: 4 px além da caixa, sem ancestral que corte
          const cut = []
          for (const [name, el] of targets) {
            const r = el.closest('span.relative') && el.tagName === 'SELECT' ? el.closest('span.relative').getBoundingClientRect() : el.getBoundingClientRect()
            const ring = { l: r.left - 4, r: r.right + 4, t: r.top - 4, b: r.bottom + 4 }
            if (ring.l < 0 || ring.r > cw) cut.push(`${name} janela`)
            for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
              const cs = getComputedStyle(a)
              if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue
              const ar = a.getBoundingClientRect()
              if (ring.l < ar.left || ring.r > ar.right || ring.t < ar.top || ring.b > ar.bottom) cut.push(`${name} ${a.tagName}`)
            }
          }
          const header = document.querySelector('header')
          const h1 = header.querySelector('h1').getBoundingClientRect()
          const icons = [...header.children].filter((e) => e.tagName !== 'H1' && e.tagName !== 'NAV').map((e) => e.getBoundingClientRect())
          // Textos a medir (o elemento e o ponto de fundo: 3 px à esquerda do texto, ainda no mesmo fundo)
          const texts = []
          const add = (kind, el) => {
            if (!el) return
            const range = document.createRange()
            range.selectNodeContents(el)
            const rr = range.getClientRects()[0]
            if (!rr) return
            texts.push({ kind, color: getComputedStyle(el).color, x: rr.left - 3, y: rr.top + rr.height / 2 })
          }
          const card = cardsEls[0]
          add('título', card?.querySelector('p.font-semibold'))
          add('hora', card?.querySelector('span.tabular-nums'))
          add('nome', card?.querySelector('p.text-sm'))
          add('linha', card?.querySelector('ul ul li'))
          add('dia', main.querySelector('section > h3'))
          add('nota do topo', main.querySelector('[data-activity-names]'))
          add('vazio', main.querySelector('p.text-center'))
          add('aviso', main.querySelector('[role="alert"] p'))
          return {
            sw: document.documentElement.scrollWidth, cw, out: out.length, leak, touch, cut, texts,
            cards: cardsEls.length, days: main.querySelectorAll('section > h3').length,
            lines: main.querySelectorAll('[data-activity-group] ul ul li').length,
            topoH: header.parentElement.getBoundingClientRect().height,
            oneRow: icons.every((b) => Math.abs(b.top + b.height / 2 - (h1.top + h1.height / 2)) < 4),
            headerRight: Math.max(...icons.map((b) => b.right)),
            selects: main.querySelectorAll('select').length,
            alert: main.querySelector('[role="alert"]')?.innerText.replace(/\s+/g, ' ').trim() ?? null,
            empty: main.querySelector('p.text-center')?.textContent.trim() ?? null,
          }
        })
        check(m.sw === m.cw, `${t}: rolagem lateral ${m.sw}/${m.cw}`)
        check(m.out === 0, `${t}: ${m.out} elemento(s) além da coluna`)
        check(m.leak.length === 0, `${t}: saindo do cartão: ${m.leak.slice(0, 3).join('; ')}`)
        const small = m.touch.filter((x) => x.w < 44 || x.h < 44)
        check(small.length === 0, `${t}: toque < 44: ${small.map((x) => `${x.name} ${x.w}×${x.h}`).join(', ')}`)
        check(m.cut.length === 0, `${t}: anel cortado: ${m.cut.join(', ')}`)
        check(m.cards === cards, `${t}: ${m.cards} cartões, esperado ${cards}`)
        if (width < 640) check(m.oneRow, `${t}: o topo quebrou de linha`)
        else check(m.topoH === 107, `${t}: topo com ${m.topoH} px`)
        // Limite aceito (Iago, 01/01): com a barra clássica, em 320 os ícones passam 10,5 px da área do topo (margem direita 5,5);
        // nenhum deles pode passar da janela
        check(m.headerRight <= m.cw, `${t}: ícone do topo além da janela (${m.headerRight} > ${m.cw})`)
        if (state === 'dados') {
          check(m.days === 2 && m.lines >= 14, `${t}: ${m.days} dias e ${m.lines} linhas`)
          check(m.touch.some((x) => x.name === 'Carregar mais'), `${t}: "Carregar mais" não achado`)
          check(m.selects === 1, `${t}: ${m.selects} seletores, esperado 1`)
        }
        if (state === 'filtro') check(m.selects === 2, `${t}: ${m.selects} seletores, esperado 2 (Tipo e Ação)`)
        if (state === 'vazio') check(m.empty === 'Nenhuma alteração em Tags.', `${t}: vazio "${m.empty}"`)
        if (state === 'falha') check(m.alert === 'Não foi possível carregar a atividade. Tentar de novo' && m.touch.some((x) => x.name === 'Tentar de novo'), `${t}: falha "${m.alert}"`)
        const need = { dados: 6, filtro: 6, vazio: 2, falha: 2 }[state]
        check(m.texts.length >= need, `${t}: ${m.texts.length} textos medidos, esperado pelo menos ${need}`)
        for (const x of m.texts) {
          const shot = PNG.sync.read(await page.screenshot({ clip: { x: Math.max(0, Math.floor(x.x)), y: Math.floor(x.y), width: 1, height: 1 }, captureBeyondViewport: false }))
          const bg = [shot.data[0], shot.data[1], shot.data[2]]
          const fg = x.color.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number)
          const c = ratio(fg, bg)
          check(c >= 4.5, `${t}: contraste de "${x.kind}" ${c.toFixed(2)}`)
        }
        if (!FAST && SHEET.includes(width)) {
          // A rolagem da medida (até o "Carregar mais" e de volta) pode deixar o topo de vidro sem repintar no print
          await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }))
          await pause(300)
          const file = join(DIR, `${state}-${scheme}-${width}.png`)
          await page.screenshot({ path: file, captureBeyondViewport: false })
          ;(shots[scheme] ??= []).push({ state, width, file })
        }
      }
    }
  }
  check(writes.length === 0, `nada gravado: ${writes.join('; ')}`)
  // Folhas: uma por tema, os estados × 320, 360 e 1280
  for (const [scheme, list] of Object.entries(shots)) {
    const img = (f) => `data:image/png;base64,${readFileSync(f).toString('base64')}`
    const rows = STATES.map(([state]) => `<h2>${state}</h2><div class="row">${list.filter((x) => x.state === state).map((x) => `<figure><figcaption>${x.width}</figcaption><img src="${img(x.file)}" style="width:${x.width === 1280 ? 700 : x.width}px"></figure>`).join('')}</div>`).join('')
    const sheet = await browser.newPage()
    await sheet.setViewport({ width: 1600, height: 800 })
    await sheet.setContent(`<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:20px;background:#8a8f98;font:14px system-ui}h1{margin:0 0 10px}h2{margin:14px 0 6px;font-size:15px}.row{display:flex;gap:14px;align-items:flex-start}figure{margin:0;background:#fff;padding:5px;border-radius:6px}figcaption{font-size:12px}img{display:block}</style><h1>Atividade (iv-b) · ${scheme === 'light' ? 'claro' : 'escuro'}</h1>${rows}`, { waitUntil: 'load' })
    const w = await sheet.evaluate(() => document.documentElement.scrollWidth)
    await sheet.setViewport({ width: w, height: 800 })
    await sheet.screenshot({ path: join(DIR, `atividade-${scheme === 'light' ? 'claro' : 'escuro'}.png`), fullPage: true })
    await sheet.close()
  }
} catch (err) {
  check(false, `bateria sem erro inesperado: ${err.message}`)
} finally {
  await browser?.close().catch(() => {})
}
console.log(`\n${ok} de ${ok + bad}`)
process.exitCode = bad === 0 && ok > 0 ? 0 : 1
