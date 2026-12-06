// Nota por sessão no Histórico e no cartão da Lista (o lugar mais estreito), de 320 a 1280, janela real com a barra
// de rolagem, nos dois temas. Três registros: "comum" (descrição, três sessões e uma estimada), "sem descrição" e o
// pior caso (12 sessões com texto, uma de 1000 horas, nota de 2000 caracteres e palavra de 300 letras). Mede: sem
// rolagem lateral, frase, linhas e textos dentro do cartão, cada trecho da linha inteiro numa linha só ("10:00–10:30"
// não se parte), texto longe dos botões, sessões que não se encostam, botões ≥ 44px e folga do anel de foco. O texto
// da nota ocupa a linha toda abaixo de 640 e, a partir daí, fica junto da linha e para antes dos botões; com erro na
// linha, fica abaixo dele, e com o lápis aberto o texto daquela sessão some (o campo da nota o mostra). Contraste no pixel da frase, da linha e do texto (≥ 4,5).
// Grava em tests/out/nb2-prints/ uma folha por lugar e tema (320, 360 e 1280; fechado e aberto) e o pior caso em 320.
// Dados próprios (prefixo teste-notas-l), notas inventadas, apagados no fim.
// Uso (raiz do repo): node --env-file=backend/.env tests/layout/notas-historico-layout.mjs
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'
import pngjs from 'pngjs'
import { API, APP, CHROME, out } from '../config.mjs'
import { apiFetch, launch } from '../sessao.mjs'
import { deleteExecutions } from '../limpeza.mjs'

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL ausente: rode com --env-file=backend/.env (a limpeza usa o banco)')
  process.exit(2)
}
const { PNG } = pngjs
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const P = 'teste-notas-l'
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  if (!ok) console.log(`FALHOU ${name}${detail ? ` (${detail})` : ''}`)
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
// NH_WIDTHS=320,640 só nos roteiros de mutação (os dois lados do breakpoint, mais rápido); sem a variável vale a lista inteira
const PARTIAL = Boolean(process.env.NH_WIDTHS)
const WIDTHS = PARTIAL ? process.env.NH_WIDTHS.split(',').map(Number) : [320, 360, 375, 414, 640, 768, 1280]
const PRINT_WIDTHS = [320, 360, 1280]
async function api(method, path, body) {
  const res = await apiFetch(API + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null }
}
const NOW = Date.now()
const min = (m) => new Date(NOW + m * 60_000).toISOString()
const luminance = ([r, g, b]) => {
  const f = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
const ratio = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
const outDir = out('nb2-prints')
mkdirSync(outDir, { recursive: true })

// Folha: colunas = larguras, linhas = fechado e aberto; fundo cinza entre os recortes
function sheet(grid) {
  const gap = 24
  const columns = grid[0].map((_, c) => Math.max(...grid.map((r) => r[c].width)))
  const rows = grid.map((r) => Math.max(...r.map((x) => x.height)))
  const png = new PNG({ width: columns.reduce((s, w) => s + w + gap, gap), height: rows.reduce((s, h) => s + h + gap, gap) })
  for (let i = 0; i < png.data.length; i += 4) png.data.set([128, 128, 128, 255], i)
  let y = gap
  grid.forEach((row, r) => {
    let x = gap
    row.forEach((image, c) => {
      PNG.bitblt(image, png, 0, 0, image.width, image.height, x, y)
      x += columns[c] + gap
    })
    y += rows[r] + gap
  })
  return PNG.sync.write(png)
}

const executions = []
const taskIds = []
let browser
try {
  const record = async (key, title, description, minutesAgo, estimatedSeconds) => {
    const task = (await api('POST', '/tasks', { title: `${P} ${title}` })).body
    taskIds.push(task.id)
    const r = await api('POST', '/executions', { taskId: task.id, description, completedAt: min(-minutesAgo), ...(estimatedSeconds ? { estimatedSeconds } : {}) })
    if (r.status !== 201) throw new Error(`registro ${key} não criado: ${r.status} ${JSON.stringify(r.body)}`)
    executions.push(r.body.id)
    return { key, id: r.body.id, title: `${P} ${title}` }
  }
  const add = async (executionId, from, to, note) => {
    const id = randomUUID()
    await pool.query('INSERT INTO time_entries (id, task_execution_id, started_at, ended_at) VALUES ($1, $2, $3, $4)', [id, executionId, min(from), min(to)])
    if (note) {
      const r = await api('PATCH', `/time-entries/${id}`, { note })
      if (r.status !== 200) throw new Error(`PATCH da nota falhou: ${r.status}`)
    }
  }
  const common = await record('comum', 'Estudo', 'Descrição escrita no registro (exemplo inventado).', 5, 900)
  await add(common.id, -200, -170, 'Texto inventado da primeira sessão, um pouco mais longo para mostrar como a linha quebra.')
  await add(common.id, -150, -130)
  await add(common.id, -14, -8, 'Outro texto inventado,\nem duas linhas.')
  const bare = await record('sem descrição', 'Leitura', undefined, 20)
  await add(bare.id, -90, -60, 'Anotação inventada de um registro sem descrição.')
  await add(bare.id, -50, -40, 'Segunda anotação inventada.')
  const worst = await record('pior caso', 'Maratona', `${P} pior caso`, 30)
  await add(worst.id, -60 * 1000 - 600, -600, 'palavra '.repeat(250).trim()) // 1000 horas e 1999 caracteres
  await add(worst.id, -590, -580, 'x'.repeat(300))
  for (let n = 3; n <= 12; n++) await add(worst.id, -600 + n * 20, -600 + n * 20 + 5, `Texto inventado ${n}.`)
  const EXPECTED = {
    comum: { rows: 4, notes: 2, summary: 'Sessões 1 e 3 têm texto' },
    'sem descrição': { rows: 2, notes: 2, summary: 'Sessões 1 e 2 têm texto' },
    'pior caso': { rows: 12, notes: 12, summary: 'Sessões 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11 e 12 têm texto' },
  }

  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.emulateTimezone('America/Sao_Paulo')
  // Todo DELETE é respondido aqui (a mensagem de erro na linha); nada é apagado pela tela
  page.on('dialog', (d) => d.accept())
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    if (req.method() !== 'DELETE') return req.continue()
    return req.respond({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Sessão rodando: pause antes de excluir.' }) })
  })
  const CARD = (r) => `[...document.querySelectorAll('article')].find((a) => a.querySelector(':scope > div > h4')?.textContent.trim() === ${JSON.stringify(r.title)})`
  const clean = async (path) => {
    await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
    await page.evaluate(() => sessionStorage.clear())
    await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
  }
  const places = {
    historico: async (r) => {
      await clean('/historico')
      await page.waitForFunction(`Boolean(${CARD(r)})`)
    },
    lista: async (r) => {
      await clean('/')
      await page.evaluate((t) => document.querySelector(`button[aria-label="Mais ações de ${t}"]`).click(), r.title)
      await page.waitForFunction(() => [...document.querySelectorAll('[role="menuitem"]')].some((x) => x.textContent.trim() === 'Ver histórico'))
      await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].find((x) => x.textContent.trim() === 'Ver histórico').click())
      await page.waitForFunction(`Boolean(${CARD(r)})`)
    },
  }
  const openSessions = async (r) => {
    await page.evaluate(`(() => { const t = [...${CARD(r)}.querySelectorAll('button[aria-expanded]')].find((b) => /\\d+ sess(ão|ões)/.test(b.textContent)); if (t.getAttribute('aria-expanded') !== 'true') t.click() })()`)
    await page.waitForFunction(`[...${CARD(r)}.querySelectorAll('li')].some((li) => /\\d{2}:\\d{2}–\\d{2}:\\d{2}/.test(li.textContent))`)
    await pause(100)
  }
  const measure = (r) => page.evaluate(`(() => {
    const doc = document.documentElement
    const vw = doc.clientWidth
    const card = ${CARD(r)}
    const cr = card.getBoundingClientRect()
    const style = getComputedStyle(card)
    const left = cr.left + parseFloat(style.paddingLeft)
    const inner = cr.right - parseFloat(style.paddingRight)
    const scrollers = [...document.querySelectorAll('body *')].filter((x) => ['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(x).overflowX) && x !== doc && x !== document.body && !x.matches('.sr-only'))
    const ink = (el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      const found = []
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        // barra dobrada: este código é um texto avaliado na página
        for (const word of node.data.matchAll(/\\S+/g)) {
          const range = document.createRange()
          range.setStart(node, word.index)
          range.setEnd(node, word.index + word[0].length)
          found.push(...range.getClientRects())
        }
      }
      return found
    }
    const lines = (el) => new Set([...el.getClientRects()].map((x) => Math.round(x.top))).size
    const outside = (list) => Math.max(0, ...list.map((x) => Math.max(x.right - inner, left - x.left)))
    const hit = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5
    const ring = (el) => {
      el.focus()
      const b = el.getBoundingClientRect()
      let m = Math.min(b.left, vw - b.right)
      for (const p of scrollers) if (p.contains(el) && p !== el) { const c = p.getBoundingClientRect(); m = Math.min(m, b.left - c.left, c.right - b.right) }
      return Math.round(m * 10) / 10
    }
    const summary = card.querySelector('[data-note-summary]')
    const lis = [...card.querySelectorAll('li')].filter((li) => /\\d{2}:\\d{2}–\\d{2}:\\d{2}/.test(li.textContent))
    const rows = lis.map((li) => {
      const text = li.querySelector('span')
      const parts = [...text.children]
      const tr = parts.flatMap((p) => [...p.getClientRects()])
      const buttons = [...li.querySelectorAll('button')]
      const boxes = buttons.map((b) => b.getBoundingClientRect())
      const note = li.querySelector('[data-session-note]')
      const nr = note ? ink(note) : []
      const noteBox = note?.getBoundingClientRect()
      const lb = li.getBoundingClientRect()
      return {
        parts: parts.length,
        // a linha em dois níveis abaixo de 640 (a de cima só "Sessão N") e numa linha só a partir daí; o rótulo em semibold
        partTops: parts.map((p) => Math.round(p.getBoundingClientRect().top)),
        firstBottom: Math.round(parts[0].getBoundingClientRect().bottom),
        weights: [getComputedStyle(parts[0].firstElementChild ?? parts[0]).fontWeight, getComputedStyle(parts[1]).fontWeight, getComputedStyle(parts[2]).fontWeight].map(Number),
        sepDisplay: parts[0].children.length > 1 ? getComputedStyle(parts[0].lastElementChild).display : null,
        // um trecho partido ao meio ocupa mais de uma linha (o Chrome dá uma caixa por pedaço de texto)
        broken: parts.filter((p) => lines(p) !== 1).map((p) => p.textContent),
        textOut: outside(tr),
        textHitsButton: tr.some((t) => boxes.some((b) => hit(t, b))),
        buttons: boxes.length,
        small: Math.min(99, ...boxes.map((b) => Math.min(b.width, b.height))),
        // folga entre o texto da linha e as bordas dela: sessões seguidas não se encostam
        air: Math.min(Math.min(...tr.map((x) => x.top)) - lb.top, (noteBox ? noteBox.top : lb.bottom) - Math.max(...tr.map((x) => x.bottom))),
        note: Boolean(note),
        noteOut: outside(nr),
        noteInk: nr.length, // 0 = não achou o que medir
        noteLeft: noteBox ? noteBox.left - lb.left : null,
        // o filete: 2px na esquerda, na cor do token "linha" (a do tracejado da lista), recuo de 12px e sem enchimento embaixo
        rule: note ? { w: parseFloat(getComputedStyle(note).borderLeftWidth), style: getComputedStyle(note).borderLeftStyle, color: getComputedStyle(note).borderLeftColor, others: ['Top', 'Right', 'Bottom'].map((s) => parseFloat(getComputedStyle(note)['border' + s + 'Width'])).some((v) => v > 0), padL: parseFloat(getComputedStyle(note).paddingLeft), padB: parseFloat(getComputedStyle(note).paddingBottom), marB: parseFloat(getComputedStyle(note).marginBottom), inkGap: nr.length ? Math.min(...nr.map((x) => x.left)) - noteBox.left : null, token: getComputedStyle(li.parentElement).borderTopColor } : null,
        ruled: [...li.querySelectorAll('*')].filter((x) => parseFloat(getComputedStyle(x).borderLeftWidth) >= 2 && x !== note && !x.closest('form')).length,
        noteRight: noteBox ? lb.right - noteBox.right : null,
        gap: noteBox ? noteBox.top - Math.max(...tr.map((x) => x.bottom)) : null,
        // a caixa do texto não cobre o toque dos botões, e as letras não encostam nem na linha nem neles
        noteHits: noteBox ? boxes.some((b) => hit(noteBox, b)) || nr.some((t) => [...boxes, ...tr].some((b) => hit(t, b))) : false,
      }
    })
    const result = {
      scroll: doc.scrollWidth - vw,
      cardOut: Math.max(0, cr.right - vw),
      sideways: [...card.querySelectorAll('*')].filter((x) => !x.matches('.sr-only') && getComputedStyle(x).overflowX !== 'visible' && x.scrollWidth > x.clientWidth + 1).length,
      summary: summary?.textContent ?? null,
      summaryOut: summary ? outside(ink(summary)) : null,
      summaryInk: summary ? ink(summary).length : 0,
      rows,
    }
    // o foco rola a página: só depois de todas as medidas
    lis.forEach((li, i) => { rows[i].ring = Math.min(99, ...[...li.querySelectorAll('button')].map(ring)) })
    return result
  })()`)

  for (const width of WIDTHS) {
    await page.setViewport({ width, height: 800 })
    for (const [place, enter] of Object.entries(places)) {
      for (const r of [common, bare, worst]) {
        const tag = `${place}, ${r.key}, ${width}px`
        const want = EXPECTED[r.key]
        await enter(r)
        const shut = await measure(r)
        check(`${tag}, fechado: a frase certa, sem linhas nem textos`, shut.summary === want.summary && shut.rows.length === 0, JSON.stringify([shut.summary, shut.rows.length]))
        check(`${tag}, fechado: sem rolagem lateral e frase dentro do cartão`, shut.scroll <= 0 && shut.summaryInk >= want.summary.split(' ').length && shut.summaryOut <= 0.5, `${shut.scroll}px, ${shut.summaryOut}px, ${shut.summaryInk} palavras medidas`)
        await openSessions(r)
        const m = await measure(r)
        const notes = m.rows.filter((x) => x.note)
        check(`${tag}: ${want.rows} linhas e ${want.notes} textos`, m.rows.length === want.rows && notes.length === want.notes, `${m.rows.length} linhas, ${notes.length} textos`)
        if (m.rows.length !== want.rows || notes.length !== want.notes) continue
        check(`${tag}: sem rolagem lateral (página e dentro do cartão)`, m.scroll <= 0 && m.sideways === 0, `${m.scroll}px, ${m.sideways}`)
        check(`${tag}: cartão dentro da janela`, m.cardOut <= 0.5, `${m.cardOut}px`)
        check(`${tag}: cada linha em três trechos`, m.rows.every((x) => x.parts === 3), JSON.stringify(m.rows.map((x) => x.parts)))
        if (width < 640) {
          check(`${tag}: linha em dois níveis: "Sessão N" sozinha em cima, hora e duração embaixo`, m.rows.every((x) => x.partTops[1] >= x.firstBottom - 1 && x.partTops[2] >= x.partTops[1]), JSON.stringify(m.rows.map((x) => [x.partTops, x.firstBottom])))
          check(`${tag}: o " ·" depois de "Sessão N" fica escondido`, m.rows.every((x) => x.sepDisplay === 'none'), JSON.stringify(m.rows.map((x) => x.sepDisplay)))
        } else {
          check(`${tag}: a partir de 640 a linha é uma só (os três trechos no mesmo topo)`, m.rows.every((x) => Math.abs(x.partTops[0] - x.partTops[1]) <= 2 && Math.abs(x.partTops[1] - x.partTops[2]) <= 2), JSON.stringify(m.rows.map((x) => x.partTops)))
          check(`${tag}: o " ·" depois de "Sessão N" aparece`, m.rows.every((x) => x.sepDisplay !== 'none'), JSON.stringify(m.rows.map((x) => x.sepDisplay)))
        }
        check(`${tag}: "Sessão N" e "Estimada" em semibold (≥ 600) e o resto da linha normal (≤ 500)`, m.rows.every((x) => x.weights[0] >= 600 && x.weights[1] <= 500 && x.weights[2] <= 500), JSON.stringify(m.rows.map((x) => x.weights)))
        check(`${tag}: nenhum trecho partido ao meio`, m.rows.every((x) => x.broken.length === 0), JSON.stringify(m.rows.flatMap((x) => x.broken)))
        check(`${tag}: texto das linhas dentro do cartão`, m.rows.every((x) => x.textOut <= 0.5), JSON.stringify(m.rows.map((x) => x.textOut)))
        check(`${tag}: texto da linha longe dos botões`, m.rows.every((x) => !x.textHitsButton))
        check(`${tag}: botões ≥ 44px (a estimada não tem)`, m.rows.every((x) => x.buttons === 0 || (x.buttons === 2 && x.small >= 44)) && m.rows.filter((x) => x.buttons === 0).length === (r.key === 'comum' ? 1 : 0), JSON.stringify(m.rows.map((x) => [x.buttons, x.small])))
        check(`${tag}: folga do anel de foco ≥ 4px`, m.rows.every((x) => x.ring >= 4), JSON.stringify(m.rows.map((x) => x.ring)))
        check(`${tag}: sessões não se encostam (≥ 3px acima e abaixo do texto da linha)`, m.rows.every((x) => x.air >= 3), JSON.stringify(m.rows.map((x) => Math.round(x.air * 10) / 10)))
        check(`${tag}: textos das notas dentro do cartão`, notes.every((x) => x.noteInk > 0 && x.noteOut <= 0.5), JSON.stringify(notes.map((x) => [x.noteInk, x.noteOut])))
        check(`${tag}: nota com filete de 2px na esquerda, sólido, na cor do token linha, sem outras bordas`, notes.every((x) => x.rule.w === 2 && x.rule.style === 'solid' && x.rule.color === x.rule.token && !x.rule.others), JSON.stringify(notes.map((x) => x.rule)))
        check(`${tag}: nota recuada 12px do filete e as letras começam depois dele (≥ 14px da borda)`, notes.every((x) => x.rule.padL === 12 && x.rule.inkGap >= 14 - 0.5), JSON.stringify(notes.map((x) => [x.rule.padL, x.rule.inkGap])))
        check(`${tag}: o filete acaba com o texto (sem enchimento embaixo) e o respiro de 8px é margem`, notes.every((x) => x.rule.padB === 0 && x.rule.marB === 8), JSON.stringify(notes.map((x) => [x.rule.padB, x.rule.marB])))
        check(`${tag}: só as notas têm filete (linhas sem nota e o resto da linha não)`, m.rows.every((x) => x.ruled === 0), JSON.stringify(m.rows.map((x) => x.ruled)))
        // abaixo de 640 o texto ocupa a linha toda; a partir daí para antes da coluna dos botões (84px)
        const right = width >= 640 ? 84 : 0
        check(`${tag}: texto da margem esquerda até ${right}px da direita, sem sobrepor linha nem botão`, notes.every((x) => Math.abs(x.noteLeft) <= 0.5 && Math.abs(x.noteRight - right) <= 0.5 && !x.noteHits), JSON.stringify(notes.map((x) => [x.noteLeft, x.noteRight, x.noteHits])))
        // a partir de 640 o texto fica junto da linha dele (sem o ajuste seriam uns 13px)
        check(`${tag}: distância da linha ao texto ${width >= 640 ? 'entre 3 e 8px' : '≥ 3px'}`, notes.every((x) => x.gap >= 3 && (width < 640 || x.gap <= 8)), JSON.stringify(notes.map((x) => Math.round(x.gap * 10) / 10)))
      }
      // com o lápis aberto e com erro na linha, o texto não sobe por cima de nada
      const above = async (selector) => {
        await page.waitForFunction(`Boolean(${CARD(common)}.querySelector('li ${selector}'))`)
        return page.evaluate(`(() => {
          const li = ${CARD(common)}.querySelector('li ${selector}').closest('li')
          const note = li.querySelector('[data-session-note]')
          const other = li.querySelector('${selector}').getBoundingClientRect()
          return note ? Math.round((note.getBoundingClientRect().top - other.bottom) * 10) / 10 : null
        })()`)
      }
      const press = (prefix) => page.evaluate(`[...${CARD(common)}.querySelectorAll('li')].find((li) => li.querySelector('[data-session-note]')).querySelector('button[aria-label^="${prefix}"]').click()`)
      await enter(common)
      await openSessions(common)
      await press('Editar sessão')
      await page.waitForFunction(`Boolean(${CARD(common)}.querySelector('li form'))`)
      // NB3: o campo da nota já mostra o texto salvo, então o parágrafo some enquanto o formulário está aberto
      const withForm = await page.evaluate(`(() => {
        const li = ${CARD(common)}.querySelector('li form').closest('li')
        return { note: li.querySelector('[data-session-note]') !== null, others: [...${CARD(common)}.querySelectorAll('[data-session-note]')].length }
      })()`)
      check(`${place}, ${width}px: com o lápis aberto, o texto salvo daquela sessão some e o das outras fica`, !withForm.note && withForm.others === 1, JSON.stringify(withForm))
      // com o formulário aberto a linha dele não tem mais o texto: acha-se pelo formulário
      await page.evaluate(`${CARD(common)}.querySelector('li form').closest('li').querySelector('button[aria-label^="Cancelar edição"]').click()`)
      await page.waitForFunction(`!${CARD(common)}.querySelector('li form')`)
      await press('Excluir sessão') // respondido com 409 pela bateria: nada é apagado
      const underError = await above('[role="alert"]')
      check(`${place}, ${width}px: com erro na linha, o texto fica abaixo da mensagem`, underError !== null && underError >= -0.5, `${underError}px`)
    }
  }

  // ---------- contraste no pixel e prints
  const shot = async (r, height) => {
    await page.evaluate(`(() => { document.activeElement?.blur(); ${CARD(r)}.scrollIntoView({ block: 'start', behavior: 'instant' }) })()`)
    await pause(250)
    const box = await page.evaluate(`(() => { const b = ${CARD(r)}.getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height, view: innerHeight, scrolled: scrollY } })()`)
    if (box.y < -1 || box.y + box.height > box.view - 80) throw new Error(`cartão fora da área visível no print (${JSON.stringify(box)}, janela de ${height})`)
    // o clip do Puppeteer é em coordenadas do documento
    const clip = { x: box.x, y: Math.max(0, box.y) + box.scrolled, width: box.width, height: box.height }
    return PNG.sync.read(Buffer.from(await page.screenshot({ clip, captureBeyondViewport: false })))
  }
  for (const scheme of ['light', 'dark']) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }])
    for (const [place, enter] of Object.entries(places)) {
      const shut = []
      const open = []
      for (const width of PRINT_WIDTHS) {
        await page.setViewport({ width, height: 1400 })
        await enter(common)
        shut.push(await shot(common, 1400))
        await openSessions(common)
        open.push(await shot(common, 1400))
      }
      writeFileSync(join(outDir, `${place}-${scheme}.png`), sheet([shut, open]))
    }
    await page.setViewport({ width: 390, height: 1400 })
    await places.historico(common)
    await openSessions(common)
    await page.evaluate(`${CARD(common)}.scrollIntoView({ block: 'center', behavior: 'instant' })`)
    await pause(250)
    const areas = await page.evaluate(`(() => {
      const a = ${CARD(common)}
      const li = [...a.querySelectorAll('li')].find((x) => x.querySelector('[data-session-note]'))
      const box = (el) => { const range = document.createRange(); range.selectNodeContents(el); const r = [...range.getClientRects()][0]; return { left: Math.floor(r.left), top: Math.floor(r.top), right: Math.ceil(r.right), bottom: Math.ceil(r.bottom) } }
      return { frase: box(a.querySelector('[data-note-summary]')), linha: box(li.querySelector('span > span')), texto: box(li.querySelector('[data-session-note]')) }
    })()`)
    const png = PNG.sync.read(Buffer.from(await page.screenshot({ captureBeyondViewport: false })))
    const pixel = (x, y) => { const i = (png.width * y + x) * 4; return [png.data[i], png.data[i + 1], png.data[i + 2]] }
    for (const [name, area] of Object.entries(areas)) {
      const counts = new Map()
      for (let x = area.left; x < area.right; x++) for (let y = area.top; y < area.bottom; y++) {
        const key = pixel(x, y).join()
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
      const background = [...counts].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number)
      let best = 0
      let ink = 0
      for (let x = area.left; x < area.right; x++) for (let y = area.top; y < area.bottom; y++) {
        const v = ratio(pixel(x, y), background)
        best = Math.max(best, v)
        if (v >= 3) ink++
      }
      check(`contraste, ${name}, ${scheme}: ≥ 4,5, lido no texto`, best >= 4.5 && ink > 20, `${best.toFixed(2)} com ${ink} pixels`)
      console.log(`contraste ${scheme}, ${name}: ${best.toFixed(2)} (${ink} pixels de texto)`)
    }
  }
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }])
  for (const [place, enter] of Object.entries(places)) {
    // janela alta: o cartão inteiro cabe, e a barra de baixo não passa no meio do print
    await page.setViewport({ width: 320, height: 3600 })
    await enter(worst)
    await openSessions(worst)
    writeFileSync(join(outDir, `pior-caso-${place}-320.png`), PNG.sync.write(await shot(worst, 3600)))
  }
  // 7 larguras × 2 lugares × (3 registros × 15 checagens + lápis e erro), mais 6 de contraste
  if (!PARTIAL) check(`checagens feitas: ${results.length}, esperado 958`, results.length === 958, String(results.length))
} catch (err) {
  check(`bateria sem erro inesperado: ${err.message}`, false, String(err.stack).split(String.fromCharCode(10)).slice(0, 3).join(' | '))
} finally {
  await browser?.close()
  await deleteExecutions(pool, executions)
  if (taskIds.length) await pool.query('DELETE FROM tasks WHERE id = ANY($1::uuid[])', [taskIds])
  const left = await pool.query(`SELECT (SELECT count(*) FROM tasks WHERE title LIKE $1)::int + (SELECT count(*) FROM task_executions WHERE task_title_at_time LIKE $1)::int AS n`, [`${P}%`])
  check('dados de teste apagados', left.rows[0].n === 0, `${left.rows[0].n} sobrando`)
  await pool.end()
  const ok = results.filter(Boolean).length
  console.log(`\n${ok} de ${results.length}`)
  process.exitCode = ok === results.length ? 0 : 1
}
