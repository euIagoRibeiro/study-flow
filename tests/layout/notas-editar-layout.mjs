// Campo da nota no formulário do lápis da sessão (NB3), no Histórico e no cartão da Lista, de 320 a 1280, janela real
// com a barra de rolagem. Cinco estados do mesmo formulário: com nota, vazio, texto de 2000 com palavra de 300 letras,
// 5000 (estourado, com a mensagem do limite) e falha parcial (horário salvo, nota não). Mede: sem rolagem lateral (página
// e dentro do cartão), todos os campos, o contador e as mensagens dentro do cartão, a nota com a largura dos outros
// campos, a ordem vertical sem encostar (início, fim, nota, contador, botões), alvos ≥ 44px, folga do anel de foco em
// todo focável, e a altura máxima do campo que cresce. Contraste no pixel do rótulo, do contador (calmo e de excesso)
// e da mensagem de erro (≥ 4,5), nos dois temas.
// Os pedidos de PUT e PATCH são respondidos aqui (nada é gravado pela tela); a sessão dos dados é só leitura.
// Grava em tests/out/nb3-prints/ uma folha por lugar e tema (320, 360 e 1280; os quatro estados) e o pior caso em 320.
// Dados próprios (prefixo teste-notas-el), notas inventadas, apagados no fim.
// Uso (raiz do repo): node --env-file=backend/.env tests/layout/notas-editar-layout.mjs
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
const P = 'teste-notas-el'
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  if (!ok) console.log(`FALHOU ${name}${detail ? ` (${detail})` : ''}`)
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const WIDTHS = [320, 360, 375, 414, 640, 768, 1280]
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
const outDir = out('nb3-prints')
mkdirSync(outDir, { recursive: true })

// Folha: colunas = larguras, linhas = estados; fundo cinza entre os recortes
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

const NOTE_COMMON = 'Texto inventado da primeira sessão, um pouco mais longo para mostrar como o campo se comporta com a nota gravada.'
const LONG_TEXT = `${'linha inventada com algumas palavras\n'.repeat(40)}${'p'.repeat(300)}\n${'palavra '.repeat(150)}`.slice(0, 2000)
const OVER_TEXT = 'estouro inventado '.repeat(300).slice(0, 5000)
const SHORT_NOTE = 'Texto curto inventado.'

const executions = []
const taskIds = []
let browser
try {
  const task = (await api('POST', '/tasks', { title: `${P} Estudo` })).body
  taskIds.push(task.id)
  const rec = await api('POST', '/executions', { taskId: task.id, description: 'Descrição escrita no registro (exemplo inventado).', completedAt: min(-5), estimatedSeconds: 900 })
  if (rec.status !== 201) throw new Error(`registro não criado: ${rec.status} ${JSON.stringify(rec.body)}`)
  executions.push(rec.body.id)
  const common = { title: `${P} Estudo`, id: rec.body.id }
  for (const [from, to, note] of [[-200, -170, NOTE_COMMON], [-150, -130, null], [-60, -50, 'Outro texto inventado,\nem duas linhas.']]) {
    const id = randomUUID()
    await pool.query('INSERT INTO time_entries (id, task_execution_id, started_at, ended_at) VALUES ($1, $2, $3, $4)', [id, common.id, min(from), min(to)])
    if (note) {
      const r = await api('PATCH', `/time-entries/${id}`, { note })
      if (r.status !== 200) throw new Error(`PATCH da nota falhou: ${r.status}`)
    }
  }
  const entries = (await api('GET', '/time-entries')).body.filter((e) => e.taskExecutionId === common.id).sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1))
  if (entries.length !== 4) throw new Error(`esperava 3 reais e 1 estimada, achei ${entries.length}`)

  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.emulateTimezone('America/Sao_Paulo')
  await page.evaluateOnNewDocument(() => {
    window.__t = {
      card: (title) => [...document.querySelectorAll('article')].find((a) => a.querySelector(':scope > div > h4')?.textContent.trim() === title),
      rows: (title) => [...window.__t.card(title).querySelectorAll('li')].filter((li) => /\d{2}:\d{2}–\d{2}:\d{2}/.test(li.textContent)),
    }
  })
  // Nada é gravado: o PUT volta igual à sessão (a tela acha que salvou o horário) e o PATCH volta 500 quando pedido
  const real = (id) => entries.find((e) => e.id === id)
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    const url = new URL(req.url())
    const id = url.pathname.startsWith('/api/time-entries/') ? url.pathname.split('/').pop() : null
    if (id && req.method() === 'PUT') return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(real(id) ?? {}) })
    if (id && req.method() === 'PATCH') return req.respond({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Erro interno' }) })
    return req.continue()
  })
  const clean = async (path) => {
    await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
    await page.evaluate(() => sessionStorage.clear())
    await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
  }
  const places = {
    historico: async () => {
      await clean('/historico')
      await page.waitForFunction((t) => Boolean(window.__t.card(t)), {}, common.title)
    },
    lista: async () => {
      await clean('/')
      await page.evaluate((t) => document.querySelector(`button[aria-label="Mais ações de ${t}"]`).click(), common.title)
      await page.waitForFunction(() => [...document.querySelectorAll('[role="menuitem"]')].some((x) => x.textContent.trim() === 'Ver histórico'))
      await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].find((x) => x.textContent.trim() === 'Ver histórico').click())
      await page.waitForFunction((t) => Boolean(window.__t.card(t)), {}, common.title)
    },
  }
  const openSessions = async () => {
    await page.evaluate((t) => {
      const toggle = [...window.__t.card(t).querySelectorAll('button[aria-expanded]')].find((b) => /\d+ sess(ão|ões)/.test(b.textContent))
      if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click()
    }, common.title)
    await page.waitForFunction((t) => window.__t.rows(t).length === 4, {}, common.title)
    await pause(100)
  }
  // o formulário da n-ésima sessão REAL (0, 1 ou 2: a estimada não tem lápis)
  const openForm = async (n) => {
    await page.evaluate((t, i) => {
      const row = window.__t.rows(t).filter((li) => li.querySelector('button[aria-label^="Editar sessão"], button[aria-label^="Cancelar edição da"]'))[i]
      row.querySelector('button[aria-label^="Editar sessão"], button[aria-label^="Cancelar edição da"]').click()
    }, common.title, n)
    await page.waitForFunction((t) => Boolean(window.__t.card(t).querySelector('li form')), {}, common.title)
    await pause(120)
  }
  const setNote = (text) => page.evaluate((t, v) => {
    const el = window.__t.card(t).querySelector('li form textarea')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, common.title, text)
  const setEnd = (delta) => page.evaluate((t, d) => {
    const el = window.__t.card(t).querySelector('li form').querySelectorAll('input[type="datetime-local"]')[1]
    const [date, time] = el.value.split('T')
    const [h, m] = time.split(':').map(Number)
    const total = h * 60 + m + d
    const next = `${date}T${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, next)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, common.title, delta)
  const clickSave = () => page.evaluate((t) => [...window.__t.card(t).querySelectorAll('li form button')].find((b) => b.textContent.trim() === 'Salvar').click(), common.title)
  const waitError = () => page.waitForFunction((t) => Boolean(window.__t.card(t).querySelector('li form [role="alert"]')), {}, common.title)

  const measure = () => page.evaluate((title) => {
    const doc = document.documentElement
    const vw = doc.clientWidth
    const card = window.__t.card(title)
    const cr = card.getBoundingClientRect()
    const style = getComputedStyle(card)
    const left = cr.left + parseFloat(style.paddingLeft)
    const inner = cr.right - parseFloat(style.paddingRight)
    const form = card.querySelector('li form')
    const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height } }
    const area = form.querySelector('textarea')
    const counter = document.getElementById(area.getAttribute('aria-describedby'))
    const label = area.closest('label').querySelector('span')
    const inputs = [...form.querySelectorAll('input')].map(box)
    const buttons = [...form.querySelectorAll('button')].map(box)
    const err = form.querySelector('[role="alert"]')
    const scrollers = [...document.querySelectorAll('body *')].filter((x) => ['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(x).overflowX) && x !== doc && x !== document.body && !x.matches('.sr-only'))
    const inside = (b) => b.left >= left - 0.5 && b.right <= inner + 0.5
    const description = card.querySelector(':scope > p')
    const result = {
      scroll: doc.scrollWidth - vw,
      cardOut: Math.max(0, cr.right - vw),
      sideways: [...card.querySelectorAll('*')].filter((x) => !x.matches('.sr-only') && getComputedStyle(x).overflowX !== 'visible' && x.scrollWidth > x.clientWidth + 1 && x !== area).length,
      areaSideways: area.scrollWidth - area.clientWidth,
      inside: [...inputs, box(area), box(counter), box(label), ...buttons, ...(err ? [box(err)] : [])].every(inside),
      sameWidth: Math.abs(box(area).left - inputs[0].left) <= 0.5 && Math.abs(box(area).right - inputs[0].right) <= 0.5,
      // início, fim, rótulo, nota, contador e botões, de cima pra baixo, sem encostar
      order: [inputs[0], inputs[1], box(label), box(area), box(counter), buttons[0]].map((b, i, all) => (i === 0 ? 99 : b.top - all[i - 1].bottom)),
      small: Math.min(inputs[0].height, inputs[1].height, box(area).height, ...buttons.map((b) => b.height)),
      areaHeight: box(area).height,
      counterText: counter.textContent,
      counterFits: counter.scrollWidth <= counter.clientWidth + 1 && (!err || err.scrollWidth <= err.clientWidth + 1),
      font: [getComputedStyle(area).fontFamily, description ? getComputedStyle(description).fontFamily : null],
      error: err?.textContent ?? null,
    }
    // o foco rola a página: só depois de todas as medidas
    const focusables = [...form.querySelectorAll('input, textarea, button')]
    result.ring = Math.min(99, ...focusables.map((el) => {
      el.focus()
      const b = el.getBoundingClientRect()
      let m = Math.min(b.left, vw - b.right)
      for (const p of scrollers) if (p.contains(el) && p !== el) { const c = p.getBoundingClientRect(); m = Math.min(m, b.left - c.left, c.right - b.right) }
      return Math.round(m * 10) / 10
    }))
    return result
  }, common.title)
  const judge = (tag, m, { full = false, height = false } = {}) => {
    check(`${tag}: sem rolagem lateral (página e dentro do cartão) e cartão dentro da janela`, m.scroll <= 0 && m.sideways === 0 && m.cardOut <= 0.5 && m.areaSideways <= 1, `${m.scroll}px, ${m.sideways}, ${m.cardOut}px, campo ${m.areaSideways}px`)
    check(`${tag}: campos, rótulo, contador e mensagem dentro do cartão`, m.inside && m.counterFits, JSON.stringify([m.inside, m.counterFits]))
    check(`${tag}: a nota tem a largura dos outros campos`, m.sameWidth)
    check(`${tag}: de cima pra baixo (início, fim, rótulo, nota, contador, botões) sem encostar (≥ 2px)`, m.order.slice(1).every((x) => x >= 2), JSON.stringify(m.order.map((x) => Math.round(x * 10) / 10)))
    check(`${tag}: campos e botões ≥ 44px de altura`, m.small >= 44, `${m.small}px`)
    check(`${tag}: folga do anel de foco ≥ 4px em todo focável do formulário`, m.ring >= 4, `${m.ring}px`)
    if (full) check(`${tag}: o campo usa a fonte do texto escrito (a da descrição)`, m.font[0] === m.font[1], JSON.stringify(m.font))
    if (height) check(`${tag}: o campo que cresce para em 306px (e rola por dentro)`, m.areaHeight <= 306.5 && m.areaHeight >= 200, `${m.areaHeight}px`)
  }

  for (const width of WIDTHS) {
    await page.setViewport({ width, height: 900 })
    for (const [place, enter] of Object.entries(places)) {
      await enter()
      await openSessions()
      await openForm(0)
      let m = await measure()
      judge(`${place}, ${width}px, com nota`, m, { full: true })
      check(`${place}, ${width}px, com nota: contador "N de 2000" do tamanho do texto`, m.counterText === `${NOTE_COMMON.length} de 2000`, m.counterText)
      await openForm(1) // a sessão sem nota
      m = await measure()
      judge(`${place}, ${width}px, vazio`, m)
      check(`${place}, ${width}px, vazio: "0 de 2000"`, m.counterText === '0 de 2000', m.counterText)
      await setNote(LONG_TEXT)
      m = await measure()
      judge(`${place}, ${width}px, 2000 com palavra longa`, m, { height: true })
      check(`${place}, ${width}px, 2000: o contador diz "2000 de 2000"`, m.counterText === '2000 de 2000', m.counterText)
      await setNote(OVER_TEXT)
      await clickSave()
      await waitError()
      m = await measure()
      judge(`${place}, ${width}px, 5000 estourado`, m)
      check(`${place}, ${width}px, 5000: contador de excesso e mensagem do limite`, m.counterText === '5000 de 2000 (3000 a mais)' && m.error === 'A nota pode ter no máximo 2000 caracteres.', `${m.counterText} | ${m.error}`)
      await setNote(SHORT_NOTE)
      await setEnd(1)
      await clickSave()
      await page.waitForFunction((t) => /horário foi salvo/.test(window.__t.card(t).querySelector('li form [role="alert"]')?.textContent ?? ''), {}, common.title)
      m = await measure()
      judge(`${place}, ${width}px, falha parcial`, m)
      check(`${place}, ${width}px, falha parcial: a mensagem diz que o horário foi salvo e a nota não`, m.error === 'O horário foi salvo, mas a nota não. Tente de novo.', String(m.error))
    }
  }

  // ---------- contraste no pixel e prints
  const shot = async () => {
    await page.evaluate((t) => { document.activeElement?.blur(); window.__t.card(t).scrollIntoView({ block: 'start', behavior: 'instant' }) }, common.title)
    await pause(250)
    const box = await page.evaluate((t) => { const b = window.__t.card(t).getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height, view: innerHeight, scrolled: scrollY } }, common.title)
    if (box.y < -1 || box.y + box.height > box.view - 80) throw new Error(`cartão fora da área visível no print (${JSON.stringify(box)})`)
    // o clip do Puppeteer é em coordenadas do documento
    const clip = { x: box.x, y: Math.max(0, box.y) + box.scrolled, width: box.width, height: box.height }
    return PNG.sync.read(Buffer.from(await page.screenshot({ clip, captureBeyondViewport: false })))
  }
  // chega a cada estado de um formulário recém-aberto
  const states = {
    'com nota': async () => { await openForm(0) },
    vazio: async () => { await openForm(1) },
    'estourado com erro': async () => { await openForm(1); await setNote(OVER_TEXT); await clickSave(); await waitError() },
    'falha parcial': async () => {
      await openForm(1)
      await setNote(SHORT_NOTE)
      await setEnd(1)
      await clickSave()
      await page.waitForFunction((t) => /horário foi salvo/.test(window.__t.card(t).querySelector('li form [role="alert"]')?.textContent ?? ''), {}, common.title)
    },
  }
  for (const scheme of ['light', 'dark']) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }])
    for (const [place, enter] of Object.entries(places)) {
      const grid = Object.keys(states).map(() => [])
      for (const width of PRINT_WIDTHS) {
        await page.setViewport({ width, height: 1600 })
        for (const [row, [, reach]] of Object.entries(states).entries()) {
          await enter()
          await openSessions()
          await reach()
          grid[row].push(await shot())
        }
      }
      writeFileSync(join(outDir, `${place}-${scheme}.png`), sheet(grid))
    }
    // contraste: no 390, lido no pixel (fundo = a cor mais comum dentro da caixa do texto)
    await page.setViewport({ width: 390, height: 1600 })
    await places.historico()
    await openSessions()
    const readInk = async (name, area) => {
      const png = PNG.sync.read(Buffer.from(await page.screenshot({ captureBeyondViewport: false })))
      const pixel = (x, y) => { const i = (png.width * y + x) * 4; return [png.data[i], png.data[i + 1], png.data[i + 2]] }
      const counts = new Map()
      for (let x = area.left; x < area.right; x++) for (let y = area.top; y < area.bottom; y++) counts.set(pixel(x, y).join(), (counts.get(pixel(x, y).join()) ?? 0) + 1)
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
    const areas = () => page.evaluate((t) => {
      const form = window.__t.card(t).querySelector('li form')
      const area = form.querySelector('textarea')
      const box = (el) => { const range = document.createRange(); range.selectNodeContents(el); const r = [...range.getClientRects()][0]; return { left: Math.floor(r.left), top: Math.floor(r.top), right: Math.ceil(r.right), bottom: Math.ceil(r.bottom) } }
      return { rotulo: box(area.closest('label').querySelector('span')), contador: box(document.getElementById(area.getAttribute('aria-describedby'))), erro: form.querySelector('[role="alert"]') ? box(form.querySelector('[role="alert"]')) : null }
    }, common.title)
    await openForm(1)
    await page.evaluate((t) => window.__t.card(t).querySelector('li form').scrollIntoView({ block: 'center', behavior: 'instant' }), common.title)
    await pause(250)
    let a = await areas()
    await readInk('rótulo "Nota"', a.rotulo)
    await readInk('contador calmo', a.contador)
    await setNote(OVER_TEXT)
    await clickSave()
    await waitError()
    await page.evaluate((t) => window.__t.card(t).querySelector('li form').scrollIntoView({ block: 'center', behavior: 'instant' }), common.title)
    await pause(250)
    a = await areas()
    await readInk('contador de excesso', a.contador)
    await readInk('mensagem de erro', a.erro)
  }
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }])
  for (const place of Object.keys(places)) {
    // janela alta: o formulário inteiro cabe, com o campo no máximo de altura
    await page.setViewport({ width: 320, height: 3000 })
    await places[place]()
    await openSessions()
    await openForm(1)
    await setNote(LONG_TEXT)
    writeFileSync(join(outDir, `pior-caso-${place}-320.png`), PNG.sync.write(await shot()))
  }
  // 7 larguras × 2 lugares × 37 checagens (8 com nota, 7 vazio, 8 com 2000, 7 com 5000, 7 com falha parcial), mais 8 de contraste
  check(`checagens feitas: ${results.length}, esperado 526`, results.length === 526, String(results.length))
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
