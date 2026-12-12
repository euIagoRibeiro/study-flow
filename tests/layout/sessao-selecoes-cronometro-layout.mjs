// O bloco "Esta sessão" do cronômetro (seleções por sessão, passo 5), de 320 a 1280, janela real com a barra de rolagem.
// Cinco estados: recolhido; aberto seguindo o registro; aberto com escolhas próprias (marca e "Voltar ao registro");
// falha da gravação (a frase e "Tentar de novo"); e as não salvas de uma sessão anterior depois do Retomar. Mede: sem
// rolagem lateral, tudo dentro da coluna, o bloco abaixo da nota, o botão Pausar/Retomar no MESMO lugar do estado
// recolhido (nada acima do bloco se mexe), alvos ≥ 44px, folga do anel de foco ≥ 4px em todo focável do bloco. Contraste
// no pixel (≥ 4,5) do resumo, do estado "Salvas", da marca e da frase do caminho, nos dois temas. Grava em
// tests/out/p5-prints/ uma folha por tema (320, 360 e 1280 × os cinco estados).
// Dados próprios (prefixo teste-sscl), apagados no fim; pausa a sessão rodando do seed e a devolve.
// Uso (raiz do repo): node --env-file=backend/.env tests/layout/sessao-selecoes-cronometro-layout.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'
import pngjs from 'pngjs'
import { API, APP, CHROME, out } from '../config.mjs'
import { apiFetch, launch } from '../sessao.mjs'
import { deleteExecutions, pauseRunning, resumeRunning } from '../limpeza.mjs'

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL ausente: rode com --env-file=backend/.env (a limpeza usa o banco)')
  process.exit(2)
}
const { PNG } = pngjs
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const P = 'teste-sscl'
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  if (!ok) console.log(`FALHOU ${name}${detail ? ` (${detail})` : ''}`)
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const WIDTHS = (process.env.SSCL_WIDTHS ?? '320,360,375,414,640,768,1280').split(',').map(Number)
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
const luminance = ([r, g, b]) => {
  const f = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
const ratio = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
const outDir = out('p5-prints')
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

const seedSession = await pauseRunning(pool)
const executions = []
const taskIds = []
const selectionIds = []
const tagIds = []
let browser
try {
  // Nomes longos de propósito: o resumo e a marca quebram dentro da coluna em 320
  const R = await must('POST', '/tags', { name: `${P} Contexto` })
  tagIds.push(R.id)
  const selection = async (name, multiple, options) => {
    const s = await must('POST', '/selections', { tagId: R.id, name, multiple, options })
    selectionIds.push(s.id)
    return { id: s.id, o: Object.fromEntries(s.options.map((o) => [o.name, o.id])) }
  }
  const SU = await selection(`${P} Material de apoio`, false, ['livro didático', 'apostila'])
  const SM = await selection(`${P} Meio`, true, ['papel', 'digital'])
  const task = await must('POST', '/tasks', { title: `${P} Estudo` })
  taskIds.push(task.id)
  const exec = await must('POST', '/executions', { taskId: task.id, description: `${P} registro`, completedAt: null, rootTagId: R.id, selectionOptionIds: [SU.o['livro didático'], SM.o.papel, SM.o.digital] })
  executions.push(exec.id)
  await must('POST', '/time-entries', { taskExecutionId: exec.id, startedAt: new Date(Date.now() - 15 * 60_000).toISOString() })
  const running = async () => (await pool.query('SELECT id FROM time_entries WHERE task_execution_id = $1 AND ended_at IS NULL', [exec.id])).rows[0]?.id ?? null

  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  let failSelections = false
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    const url = new URL(req.url())
    if (failSelections && req.method() === 'PUT' && /\/selections$/.test(url.pathname)) {
      return req.respond({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Erro interno' }) })
    }
    return req.continue()
  })
  const open = async () => {
    await page.goto(`${APP}/executar?tarefa=${task.id}`, { waitUntil: 'networkidle0' })
    await page.waitForFunction(() => Boolean(document.querySelector('[data-timer-choices] > button')))
    await pause(150)
  }
  const toggle = () => page.evaluate(() => document.querySelector('[data-timer-choices] > button').click())
  const setOwn = async (optionIds) => must('PUT', `/time-entries/${await running()}/selections`, { selectionOptionIds: optionIds })
  const button = (text) => page.evaluate((text) => [...document.querySelectorAll('main button')].find((x) => x.textContent.trim() === text)?.click(), text)
  const states = {
    recolhido: async () => { await setOwn([]); await open() },
    'aberto seguindo o registro': async () => { await setOwn([]); await open(); await toggle(); await pause(150) },
    'aberto com próprias': async () => { await setOwn([SU.o.apostila, SM.o.papel]); await open(); await toggle(); await pause(150) },
    falha: async () => {
      await setOwn([])
      await open()
      await toggle()
      await pause(150)
      failSelections = true
      await page.evaluate(() => {
        const select = document.querySelector('[data-timer-choices] select')
        select.value = select.options[2].value
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })
      await page.waitForFunction(() => Boolean(document.querySelector('[data-timer-choices] [role="alert"]')), { timeout: 6000 })
      failSelections = false
    },
    'não salvas depois do Retomar': async () => {
      await setOwn([])
      await open()
      await toggle()
      await pause(150)
      failSelections = true
      await page.evaluate(() => {
        const select = document.querySelector('[data-timer-choices] select')
        select.value = select.options[2].value
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })
      await button('Pausar')
      await page.waitForFunction(() => [...document.querySelectorAll('main button')].some((b) => b.textContent.trim() === 'Retomar'))
      await pause(1700)
      await button('Retomar')
      await page.waitForFunction(() => Boolean(document.querySelector('[data-unsaved-notes] [role="alert"]')), { timeout: 6000 })
      failSelections = false
      await pause(150)
    },
  }

  const measure = () => page.evaluate(() => {
    const doc = document.documentElement
    const vw = doc.clientWidth
    const block = document.querySelector('[data-timer-choices]')
    const note = document.querySelector('[data-session-note]')
    const column = block.parentElement.getBoundingClientRect()
    const box = (el) => el.getBoundingClientRect()
    const inside = (b) => b.left >= column.left - 0.5 && b.right <= column.right + 0.5
    const parts = [...block.querySelectorAll('*'), ...document.querySelectorAll('[data-unsaved-notes] *')].filter((x) => box(x).width > 0)
    const toggle = block.querySelector(':scope > button')
    const focusables = [...block.querySelectorAll('button, select, input'), ...document.querySelectorAll('[data-unsaved-notes] button')]
    const scrollers = [...document.querySelectorAll('body *')].filter((x) => ['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(x).overflowX) && x !== doc && x !== document.body && !x.matches('.sr-only'))
    const toggleButton = [...document.querySelectorAll('main button')].find((b) => ['Pausar', 'Retomar'].includes(b.textContent.trim()))
    const result = {
      scroll: doc.scrollWidth - vw,
      sideways: [...block.querySelectorAll('*')].filter((x) => !x.matches('.sr-only') && getComputedStyle(x).overflowX !== 'visible' && x.scrollWidth > x.clientWidth + 1).length,
      inside: parts.every((x) => inside(box(x))),
      belowNote: note ? box(block).top - box(note).bottom : null,
      toggleHeight: box(toggle).height,
      // A caixinha tem 16px; o alvo de toque dela é a linha do rótulo (min-h-11), o desenho de sempre do app
      small: Math.min(...focusables.map((el) => box(el.matches('input[type="checkbox"]') ? el.closest('label') : el).height)),
      pausarTop: toggleButton ? box(toggleButton).top + scrollY : null,
      errors: [...block.querySelectorAll('[role="alert"]'), ...document.querySelectorAll('[data-unsaved-notes] [role="alert"]')].map((x) => x.textContent.trim()),
      markers: block.querySelectorAll('[data-own-marker]').length,
      resets: block.querySelectorAll('[data-inherit-reset]').length,
      summary: toggle.textContent.trim(),
    }
    result.ring = Math.min(99, ...focusables.map((el) => {
      el.focus()
      const b = el.getBoundingClientRect()
      let m = Math.min(b.left, vw - b.right)
      for (const p of scrollers) if (p.contains(el) && p !== el) { const c = p.getBoundingClientRect(); m = Math.min(m, b.left - c.left, c.right - b.right) }
      return Math.round(m * 10) / 10
    }))
    return result
  })

  for (const width of WIDTHS) {
    await page.setViewport({ width, height: 1600 })
    let baseTop = null
    for (const [state, reach] of Object.entries(states)) {
      await reach()
      const m = await measure()
      const tag = `${width}px, ${state}`
      if (state === 'recolhido') baseTop = m.pausarTop
      check(`${tag}: sem rolagem lateral (página e no bloco)`, m.scroll <= 0 && m.sideways === 0, `${m.scroll}px, ${m.sideways}`)
      check(`${tag}: tudo dentro da coluna`, m.inside)
      check(`${tag}: o bloco abaixo da nota, sem encostar`, m.belowNote !== null && m.belowNote >= 2, String(m.belowNote))
      check(`${tag}: a linha do bloco e todo focável ≥ 44px`, m.toggleHeight >= 44 && m.small >= 44, `${m.toggleHeight}/${m.small}`)
      check(`${tag}: folga do anel de foco ≥ 4px`, m.ring >= 4, `${m.ring}px`)
      check(`${tag}: o Pausar/Retomar no mesmo lugar do recolhido (nada acima se mexe)`, state === 'não salvas depois do Retomar' || Math.abs(m.pausarTop - baseTop) <= 0.5, `${m.pausarTop} × ${baseTop}`)
      const want = {
        recolhido: () => m.summary === 'Esta sessão: segue o registro' && m.errors.length === 0,
        'aberto seguindo o registro': () => m.markers === 0 && m.resets === 0,
        'aberto com próprias': () => m.markers === 2 && m.resets === 1,
        falha: () => m.errors.includes('Não foi possível salvar as escolhas. Elas somem se você sair desta tela.'),
        'não salvas depois do Retomar': () => m.errors.some((e) => /^As escolhas da sessão \d+ não foram salvas\. Elas somem se você sair desta tela\.$/.test(e)),
      }[state]
      check(`${tag}: o estado é o esperado`, want(), JSON.stringify([m.summary, m.markers, m.resets, m.errors]))
    }
  }

  // ---------- prints e contraste no pixel
  const shot = async () => {
    await page.evaluate(() => { document.activeElement?.blur(); document.querySelector('[data-session-note]').scrollIntoView({ block: 'start', behavior: 'instant' }) })
    await pause(250)
    const box = await page.evaluate(() => {
      const top = document.querySelector('[data-session-note]').getBoundingClientRect()
      const block = document.querySelector('[data-timer-choices]').getBoundingClientRect()
      const unsaved = document.querySelector('[data-unsaved-notes]')?.getBoundingClientRect()
      const bottom = Math.max(block.bottom, unsaved?.bottom ?? 0)
      const column = document.querySelector('[data-timer-choices]').parentElement.getBoundingClientRect()
      return { x: Math.max(0, column.left - 8), y: top.top, width: column.width + 16, height: bottom - top.top + 8, scrolled: scrollY }
    })
    const clip = { x: box.x, y: box.y + box.scrolled, width: box.width, height: box.height }
    return PNG.sync.read(Buffer.from(await page.screenshot({ clip, captureBeyondViewport: true })))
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
  const textBox = (selector) => page.evaluate((selector) => {
    const el = document.querySelector(selector)
    const range = document.createRange()
    range.selectNodeContents(el)
    const r = [...range.getClientRects()].find((x) => x.width > 4)
    return { left: Math.floor(r.left), top: Math.floor(r.top), right: Math.ceil(r.right), bottom: Math.ceil(r.bottom) }
  }, selector)
  for (const scheme of ['light', 'dark']) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }])
    const grid = Object.keys(states).map(() => [])
    for (const width of PRINT_WIDTHS) {
      await page.setViewport({ width, height: 1600 })
      for (const [row, [, reach]] of Object.entries(states).entries()) {
        await reach()
        grid[row].push(await shot())
      }
    }
    writeFileSync(join(outDir, `cronometro-${scheme}.png`), sheet(grid))
    await page.setViewport({ width: 390, height: 1600 })
    await states['aberto com próprias']()
    await page.evaluate(() => document.querySelector('[data-timer-choices]').scrollIntoView({ block: 'center', behavior: 'instant' }))
    await pause(250)
    await readInk('resumo recolhido/aberto', scheme, await textBox('[data-timer-choices-summary]'))
    await readInk('marca " · só nesta sessão"', scheme, await textBox('[data-timer-choices] [data-own-marker]'))
    // "Salvas hh:mm": muda uma escolha e espera gravar
    await page.evaluate(() => {
      const select = document.querySelector('[data-timer-choices] select')
      select.value = select.options[1].value
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await page.waitForFunction(() => /^Salvas /.test(document.querySelector('[data-timer-choices-status]')?.textContent ?? ''), { timeout: 6000 })
    await readInk('estado "Salvas"', scheme, await textBox('[data-timer-choices-status]'))
  }
  const want = WIDTHS.length * 5 * 7 + 6
  check(`checagens feitas: ${results.length}, esperado ${want}`, results.length === want, String(results.length))
} catch (err) {
  check(`bateria sem erro inesperado: ${err.message}`, false, String(err.stack).split(String.fromCharCode(10)).slice(0, 3).join(' | '))
} finally {
  await browser?.close()
  await pool.query('UPDATE time_entries SET ended_at = now() WHERE ended_at IS NULL AND task_execution_id = ANY($1::uuid[])', [executions])
  await deleteExecutions(pool, executions)
  if (taskIds.length) await pool.query('DELETE FROM tasks WHERE id = ANY($1::uuid[])', [taskIds])
  if (selectionIds.length) {
    await pool.query('DELETE FROM selection_options WHERE selection_id = ANY($1::uuid[])', [selectionIds])
    await pool.query('DELETE FROM selections WHERE id = ANY($1::uuid[])', [selectionIds])
  }
  if (tagIds.length) await pool.query('DELETE FROM tags WHERE id = ANY($1::uuid[])', [tagIds])
  await resumeRunning(pool, seedSession)
  const left = await pool.query(`SELECT (SELECT count(*) FROM tasks WHERE title LIKE $1)::int + (SELECT count(*) FROM selections WHERE name LIKE $1)::int
    + (SELECT count(*) FROM tags WHERE name LIKE $1)::int AS n`, [`${P}%`])
  check('dados de teste apagados', left.rows[0].n === 0, `${left.rows[0].n} sobrando`)
  const runningNow = (await pool.query('SELECT count(*)::int AS n FROM time_entries WHERE ended_at IS NULL')).rows[0].n
  check('a sessão rodando do seed voltou', runningNow === seedSession.length, String(runningNow))
  await pool.end()
  const ok = results.filter(Boolean).length
  console.log(`\n${ok} de ${results.length}`)
  process.exitCode = ok === results.length && ok > 0 ? 0 : 1
}
