// Seleções por sessão (passo 4), no Histórico e no cartão da Lista, de 320 a 1280, janela real com a barra de rolagem.
// Quatro estados: lápis seguindo o registro; lápis com escolhas próprias (" · só nesta sessão", "Voltar ao registro");
// lápis com o menu aberto e a recusa da múltipla vazia; e as linhas das sessões (chips "Seleções desta sessão", a nota,
// e o chip do registro com "varia por sessão"). Mede: sem rolagem lateral (página e dentro do cartão), tudo dentro do
// cartão, Início, Fim, escolhas e Nota de cima pra baixo sem encostar, alvos ≥ 44px (inclusive "Voltar ao registro"),
// folga do anel de foco ≥ 4px em todo focável do formulário, os chips da linha sem encostar nos botões dela. Contraste
// no pixel (≥ 4,5) da explicação, da marca " · só nesta sessão", do "Voltar ao registro", do "varia por sessão" e dos
// chips da sessão, nos dois temas. Grava em tests/out/p4-prints/ uma folha por lugar e tema (320, 360 e 1280).
// Os PUT são respondidos aqui (nada é gravado pela tela). Dados próprios (prefixo teste-ssly), apagados no fim.
// Uso (raiz do repo): node --env-file=backend/.env tests/layout/sessao-selecoes-layout.mjs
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
const P = 'teste-ssly'
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  if (!ok) console.log(`FALHOU ${name}${detail ? ` (${detail})` : ''}`)
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const WIDTHS = (process.env.SSL_WIDTHS ?? '320,360,375,414,640,768,1280').split(',').map(Number)
const PRINT_WIDTHS = [320, 360, 1280]
async function api(method, path, body) {
  const res = await apiFetch(API + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null }
}
const must = async (...args) => {
  const r = await api(...args)
  if (r.status >= 300) throw new Error(`${args[0]} ${args[1]}: ${r.status} ${JSON.stringify(r.body)}`)
  return r.body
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
const outDir = out('p4-prints')
mkdirSync(outDir, { recursive: true })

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
const selectionIds = []
const tagIds = []
let browser
try {
  // Nomes longos de propósito: a marca e os chips têm que quebrar dentro do cartão em 320
  const R = await must('POST', '/tags', { name: `${P} Contexto` })
  tagIds.push(R.id)
  const selection = async (name, multiple, options) => {
    const s = await must('POST', '/selections', { tagId: R.id, name, multiple, options })
    selectionIds.push(s.id)
    return { id: s.id, o: Object.fromEntries(s.options.map((o) => [o.name, o.id])) }
  }
  const SU = await selection(`${P} Material de apoio`, false, ['livro didático', 'apostila', 'vídeo'])
  const SM = await selection(`${P} Meio`, true, ['papel', 'digital'])
  const SN = await selection(`${P} Habilidades`, true, ['leitura', 'escrita', 'escuta'])
  const title = `${P} Estudo`
  const task = await must('POST', '/tasks', { title })
  taskIds.push(task.id)
  const rec = await must('POST', '/executions', { taskId: task.id, description: 'Descrição inventada do registro.', completedAt: min(-5), rootTagId: R.id,
    selectionOptionIds: [SU.o['livro didático'], SM.o.papel, SM.o.digital, SN.o.leitura] })
  executions.push(rec.id)
  const ids = []
  for (const [from, to] of [[-200, -170], [-150, -130]]) {
    const id = randomUUID()
    await pool.query('INSERT INTO time_entries (id, task_execution_id, started_at, ended_at) VALUES ($1, $2, $3, $4)', [id, rec.id, min(from), min(to)])
    ids.push(id)
  }
  await must('PATCH', `/time-entries/${ids[0]}`, { note: 'Nota inventada da primeira sessão, para ver os chips e a nota juntos.' })
  await must('PUT', `/time-entries/${ids[0]}/selections`, { selectionOptionIds: [SU.o.apostila, SM.o.papel, SN.o.escrita, SN.o.escuta] })
  const entries = (await api('GET', '/time-entries')).body.filter((e) => e.taskExecutionId === rec.id)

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
  // Nada é gravado: qualquer PUT volta com a sessão como está
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    const url = new URL(req.url())
    if (url.pathname.startsWith('/api/time-entries/') && req.method() === 'PUT') {
      const id = url.pathname.split('/')[3]
      return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(entries.find((e) => e.id === id) ?? {}) })
    }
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
      await page.waitForFunction((t) => Boolean(window.__t.card(t)), {}, title)
    },
    lista: async () => {
      await clean('/')
      // A lista pode desenhar depois do networkidle: espera o botão aparecer
      await page.waitForFunction((t) => Boolean(document.querySelector(`button[aria-label="Mais ações de ${t}"]`)), {}, title)
      await page.evaluate((t) => document.querySelector(`button[aria-label="Mais ações de ${t}"]`).click(), title)
      await page.waitForFunction(() => [...document.querySelectorAll('[role="menuitem"]')].some((x) => x.textContent.trim() === 'Ver histórico'))
      await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].find((x) => x.textContent.trim() === 'Ver histórico').click())
      await page.waitForFunction((t) => Boolean(window.__t.card(t)), {}, title)
    },
  }
  const openSessions = async () => {
    await page.evaluate((t) => {
      const toggle = [...window.__t.card(t).querySelectorAll('button[aria-expanded]')].find((b) => /\d+ sess(ão|ões)/.test(b.textContent))
      if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click()
    }, title)
    await page.waitForFunction((t) => window.__t.rows(t).length === 2, {}, title)
    await pause(100)
  }
  const openForm = async (n) => {
    await page.evaluate((t, i) => window.__t.rows(t)[i].querySelector('button[aria-label^="Editar sessão"]').click(), title, n)
    await page.waitForFunction((t) => Boolean(window.__t.card(t).querySelector('li form [data-session-choices]')), {}, title)
    await pause(120)
  }
  const states = {
    'seguindo o registro': async () => { await openForm(1) },
    'com próprias': async () => { await openForm(0) },
    'menu aberto e vazia recusada': async () => {
      await openForm(0)
      await page.evaluate((t) => {
        const form = window.__t.card(t).querySelector('li form')
        const meio = [...form.querySelectorAll('fieldset')].find((f) => f.querySelector('legend')?.textContent.includes('Meio'))
        meio.querySelector('input').click()
        form.querySelector('[data-selection-menu] button[aria-expanded]').click()
      }, title)
      await pause(100)
      await page.evaluate((t) => [...window.__t.card(t).querySelectorAll('li form button')].find((b) => b.textContent.trim() === 'Salvar').click(), title)
      await page.waitForFunction((t) => Boolean(window.__t.card(t).querySelector('li form [role="alert"]')), {}, title)
    },
    'linhas das sessões': async () => {},
  }

  const measure = (withForm) => page.evaluate((title, withForm) => {
    const doc = document.documentElement
    const vw = doc.clientWidth
    const card = window.__t.card(title)
    const cr = card.getBoundingClientRect()
    const style = getComputedStyle(card)
    const left = cr.left + parseFloat(style.paddingLeft)
    const inner = cr.right - parseFloat(style.paddingRight)
    const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height } }
    const inside = (b) => b.left >= left - 0.5 && b.right <= inner + 0.5
    const result = {
      scroll: doc.scrollWidth - vw,
      cardOut: Math.max(0, cr.right - vw),
      sideways: [...card.querySelectorAll('*')].filter((x) => !x.matches('.sr-only') && getComputedStyle(x).overflowX !== 'visible' && x.scrollWidth > x.clientWidth + 1 && x.tagName !== 'TEXTAREA').length,
      recordChip: [...card.querySelectorAll(':scope > ul[data-selection-chips] li')].map((li) => li.textContent),
      recordChipsInside: [...card.querySelectorAll(':scope > ul[data-selection-chips] li')].every((li) => inside(box(li))),
    }
    if (withForm) {
      const form = card.querySelector('li form')
      const block = form.querySelector('[data-session-choices]')
      const dates = [...form.querySelectorAll('input[type="datetime-local"]')].map(box)
      const area = form.querySelector('textarea')
      const parts = [...block.querySelectorAll('select, input, button, legend, label > span, [data-selection-menu] > span, p'), ...form.querySelectorAll('[role="alert"]')]
      const controls = [...form.querySelectorAll('select, button, textarea, input[type="datetime-local"]')]
      const resets = [...form.querySelectorAll('[data-inherit-reset]')]
      result.inside = [...parts, ...controls].every((el) => inside(box(el)))
      result.order = [dates[0], dates[1], box(block), box(area)].map((b, i, all) => (i === 0 ? 99 : b.top - all[i - 1].bottom))
      result.small = Math.min(...controls.map((el) => box(el).height), ...[...form.querySelectorAll('[data-selection-block] label:has(input[type="checkbox"])')].map((el) => box(el).height))
      result.resets = resets.map((el) => box(el).height)
      result.markers = [...form.querySelectorAll('[data-own-marker]')].length
      // A marca e o "Voltar ao registro" na cor do rótulo (tinta-suave), nunca em tinta
      const labelColor = getComputedStyle(block.querySelector('label > span, legend, [data-selection-menu] > span')).color
      result.sameColor = [...form.querySelectorAll('[data-own-marker], [data-inherit-reset]')].every((el) => getComputedStyle(el).color === labelColor)
      result.error = form.querySelector('[role="alert"]')?.textContent ?? null
      const scrollers = [...document.querySelectorAll('body *')].filter((x) => ['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(x).overflowX) && x !== doc && x !== document.body && !x.matches('.sr-only'))
      const focusables = [...form.querySelectorAll('input, select, textarea, button')]
      result.ring = Math.min(99, ...focusables.map((el) => {
        el.focus()
        const b = el.getBoundingClientRect()
        let m = Math.min(b.left, vw - b.right)
        for (const p of scrollers) if (p.contains(el) && p !== el) { const c = p.getBoundingClientRect(); m = Math.min(m, b.left - c.left, c.right - b.right) }
        return Math.round(m * 10) / 10
      }))
    } else {
      const rows = window.__t.rows(title)
      const row = rows[0]
      const chips = row.querySelector('[data-session-selections]')
      const buttons = [...row.querySelectorAll(':scope > div > div button')].map(box)
      const note = row.querySelector('[data-session-note]')
      const cb = chips ? box(chips) : null
      result.rowChips = chips ? [...chips.querySelectorAll('li')].map((li) => li.textContent) : []
      result.rowChipsInside = chips ? [...chips.querySelectorAll('li')].every((li) => inside(box(li))) : false
      // não encosta nos botões da linha (lápis e lixeira): ou fica abaixo, ou à esquerda deles
      result.clearOfButtons = cb ? buttons.every((b) => cb.top >= b.bottom - 0.5 || cb.right <= b.left + 0.5) : false
      result.noteBelow = cb && note ? box(note).top - cb.bottom : null
      result.otherRowChips = rows[1].querySelector('[data-session-selections]') ? 1 : 0
    }
    return result
  }, title, withForm)

  const expectedRecord = [`${P} Habilidades: leitura · varia por sessão`, `${P} Material de apoio: livro didático · varia por sessão`, `${P} Meio: papel, digital · varia por sessão`]
  for (const width of WIDTHS) {
    await page.setViewport({ width, height: 1000 })
    for (const [place, enter] of Object.entries(places)) {
      for (const [state, reach] of Object.entries(states)) {
        await enter()
        await openSessions()
        await reach()
        const form = state !== 'linhas das sessões'
        const m = await measure(form)
        const tag = `${place}, ${width}px, ${state}`
        check(`${tag}: sem rolagem lateral (página e dentro do cartão) e cartão dentro da janela`, m.scroll <= 0 && m.sideways === 0 && m.cardOut <= 0.5, `${m.scroll}px, ${m.sideways}, ${m.cardOut}px`)
        check(`${tag}: chips do registro com "varia por sessão", dentro do cartão`, JSON.stringify(m.recordChip) === JSON.stringify(expectedRecord) && m.recordChipsInside, JSON.stringify(m.recordChip))
        if (form) {
          check(`${tag}: tudo do formulário dentro do cartão`, m.inside)
          check(`${tag}: Início, Fim, escolhas e Nota de cima pra baixo sem encostar (≥ 2px)`, m.order.slice(1).every((x) => x >= 2), JSON.stringify(m.order.map((x) => Math.round(x))))
          check(`${tag}: campos, opções e botões ≥ 44px`, m.small >= 44, `${m.small}px`)
          check(`${tag}: folga do anel de foco ≥ 4px`, m.ring >= 4, `${m.ring}px`)
          check(`${tag}: marca e "Voltar ao registro" na cor do rótulo`, m.sameColor)
          const want = state === 'seguindo o registro' ? [0, 0] : [3, 2]
          check(`${tag}: ${want[0]} marcas e ${want[1]} "Voltar ao registro" (≥ 44px)`, m.markers === want[0] && m.resets.length === want[1] && m.resets.every((h) => h >= 44), JSON.stringify([m.markers, m.resets]))
          if (state === 'menu aberto e vazia recusada') {
            check(`${tag}: a recusa da múltipla vazia aparece`, m.error === 'Nenhuma opção só nesta sessão ainda não existe: escolha pelo menos uma, ou volte ao registro.', String(m.error))
          }
        } else {
          check(`${tag}: a linha mostra só as próprias que diferem`, JSON.stringify(m.rowChips) === JSON.stringify([`${P} Habilidades: escrita, escuta`, `${P} Material de apoio: apostila`, `${P} Meio: papel`]) && m.otherRowChips === 0, JSON.stringify(m.rowChips))
          check(`${tag}: chips da linha dentro do cartão e sem encostar nos botões`, m.rowChipsInside && m.clearOfButtons)
          check(`${tag}: a nota vem abaixo dos chips, sem encostar`, m.noteBelow !== null && m.noteBelow >= 2, String(m.noteBelow))
        }
      }
    }
  }

  // ---------- prints e contraste no pixel
  const shot = async () => {
    await page.evaluate((t) => { document.activeElement?.blur(); window.__t.card(t).scrollIntoView({ block: 'start', behavior: 'instant' }) }, title)
    await pause(250)
    const box = await page.evaluate((t) => { const b = window.__t.card(t).getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height, view: innerHeight, scrolled: scrollY } }, title)
    if (box.y < -1 || box.y + box.height > box.view - 80) throw new Error(`cartão fora da área visível no print (${JSON.stringify(box)})`)
    const clip = { x: box.x, y: Math.max(0, box.y) + box.scrolled, width: box.width, height: box.height }
    return PNG.sync.read(Buffer.from(await page.screenshot({ clip, captureBeyondViewport: false })))
  }
  const readInk = async (name, scheme, area) => {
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
    check(`contraste, ${name}, ${scheme}: ≥ 4,5, lido no texto`, best >= 4.5 && ink > 15, `${best.toFixed(2)} com ${ink} pixels`)
    console.log(`contraste ${scheme}, ${name}: ${best.toFixed(2)} (${ink} pixels de texto)`)
  }
  // Caixa do texto (Range), longe da borda arredondada do chip
  const textBox = (selector) => page.evaluate((t, selector) => {
    const el = window.__t.card(t).querySelector(selector)
    const range = document.createRange()
    range.selectNodeContents(el)
    const r = [...range.getClientRects()].find((x) => x.width > 4)
    return { left: Math.floor(r.left), top: Math.floor(r.top), right: Math.ceil(r.right), bottom: Math.ceil(r.bottom) }
  }, title, selector)
  for (const scheme of ['light', 'dark']) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }])
    for (const [place, enter] of Object.entries(places)) {
      const grid = Object.keys(states).map(() => [])
      for (const width of PRINT_WIDTHS) {
        await page.setViewport({ width, height: 2400 })
        for (const [row, [, reach]] of Object.entries(states).entries()) {
          await enter()
          await openSessions()
          await reach()
          grid[row].push(await shot())
        }
      }
      writeFileSync(join(outDir, `${place}-${scheme}.png`), sheet(grid))
    }
    await page.setViewport({ width: 390, height: 2400 })
    await places.historico()
    await openSessions()
    await page.evaluate((t) => window.__t.card(t).scrollIntoView({ block: 'start', behavior: 'instant' }), title)
    await pause(250)
    await readInk('"varia por sessão" no chip do registro', scheme, await textBox(':scope > ul[data-selection-chips] [data-varies]'))
    await readInk('chip da sessão', scheme, await textBox('[data-session-selections] li span'))
    await openForm(0)
    await page.evaluate((t) => window.__t.card(t).querySelector('li form [data-session-choices]').scrollIntoView({ block: 'center', behavior: 'instant' }), title)
    await pause(250)
    await readInk('explicação "O que você não mudar…"', scheme, await textBox('li form [data-session-choices] > p'))
    await readInk('marca " · só nesta sessão"', scheme, await textBox('li form [data-own-marker]'))
    await readInk('"Voltar ao registro"', scheme, await textBox('li form [data-inherit-reset]'))
  }
  // 7 larguras × 2 lugares × (3 estados de formulário × 6 + 2 a mais no menu… ) : contagem fixa abaixo
  const perWidth = 2 * (3 * 8 + 1 + 5)
  const want = WIDTHS.length * perWidth + 10
  check(`checagens feitas: ${results.length}, esperado ${want}`, results.length === want, String(results.length))
} catch (err) {
  check(`bateria sem erro inesperado: ${err.message}`, false, String(err.stack).split(String.fromCharCode(10)).slice(0, 3).join(' | '))
} finally {
  await browser?.close()
  await deleteExecutions(pool, executions)
  if (taskIds.length) await pool.query('DELETE FROM tasks WHERE id = ANY($1::uuid[])', [taskIds])
  if (selectionIds.length) {
    await pool.query('DELETE FROM selection_options WHERE selection_id = ANY($1::uuid[])', [selectionIds])
    await pool.query('DELETE FROM selections WHERE id = ANY($1::uuid[])', [selectionIds])
  }
  if (tagIds.length) await pool.query('DELETE FROM tags WHERE id = ANY($1::uuid[])', [tagIds])
  const left = await pool.query(`SELECT (SELECT count(*) FROM tasks WHERE title LIKE $1)::int + (SELECT count(*) FROM selections WHERE name LIKE $1)::int
    + (SELECT count(*) FROM tags WHERE name LIKE $1)::int AS n`, [`${P}%`])
  check('dados de teste apagados', left.rows[0].n === 0, `${left.rows[0].n} sobrando`)
  await pool.end()
  const ok = results.filter(Boolean).length
  console.log(`\n${ok} de ${results.length}`)
  process.exitCode = ok === results.length && ok > 0 ? 0 : 1
}
