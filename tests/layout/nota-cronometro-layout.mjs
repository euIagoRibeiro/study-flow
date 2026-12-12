// Layout da nota da sessão no cronômetro (NB4), em 320, 360 e 1280, claro e escuro, janela real (com a barra de rolagem
// clássica). Sete estados do mesmo painel: vazio, digitando (não salva), salva, perto do limite (1990), passou do limite
// (2100), erro de gravação (com "Tentar de novo") e sessão 2 depois de Retomar (com a linha "Sessão 1 tem texto"; mais uma
// nota não gravada da sessão 1). Mede: sem rolagem lateral, o bloco e todos os seus filhos dentro da tela, o campo com a
// largura do "O que foi feito", a ordem vertical sem encostar, alvos ≥ 44 px (botão de tentar de novo), folga do anel de foco
// (campo e botão), o bloco NÃO muda de altura entre vazio, digitando e salva (o estado divide a linha do contador),
// e o contraste no pixel (≥ 4,5:1) do rótulo, do contador (calmo e de excesso), do estado, da linha das outras sessões e do erro.
// Prints em tests/out/nb4-prints/. Dados próprios (prefixo teste-nota-cron-l), frases inventadas, apagados no fim.
// Uso: node --env-file=backend/.env tests/layout/nota-cronometro-layout.mjs
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'
import { API, APP, CHROME, OUT } from '../config.mjs'
import { apiFetch, launch } from '../sessao.mjs'
import { deleteExecutions, pauseRunning, resumeRunning } from '../limpeza.mjs'

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL ausente: rode com --env-file=backend/.env (a limpeza usa o banco)')
  process.exit(2)
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const P = 'teste-nota-cron-l'
let ok = 0
let bad = 0
const check = (cond, msg) => { cond ? ok++ : bad++; if (!cond) console.log('FALHOU', msg) }
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const shots = join(OUT, 'nb4-prints')
mkdirSync(shots, { recursive: true })
async function api(method, path, body) {
  const res = await apiFetch(API + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${text}`)
  return text ? JSON.parse(text) : null
}
const ago = (m) => new Date(Date.now() - m * 60_000).toISOString()
const widths = [320, 360, 1280]

const helpers = `
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const solid = (css) => { ctx.globalAlpha = 1; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 1, 1); ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3) }
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const contrast = (a, b) => { const [hi, lo] = [lum(a), lum(b)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05) }
  const backdrop = (el) => { for (let a = el; a; a = a.parentElement) { const bg = getComputedStyle(a).backgroundColor; if (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return solid(bg) } return solid(getComputedStyle(document.body).backgroundColor) }
  const ratio = (el) => contrast(solid(getComputedStyle(el).color), backdrop(el))
`

const measure = (page) => page.evaluate(`(() => {
  ${helpers}
  const block = document.querySelector('[data-session-note]')
  const vw = document.documentElement.clientWidth
  const rect = (el) => el.getBoundingClientRect()
  const b = rect(block)
  const kids = [...block.querySelectorAll('*')].map((el) => ({ el, r: rect(el) })).filter((x) => x.r.width > 0)
  const field = block.querySelector('textarea')
  const desc = [...document.querySelectorAll('main label')].find((l) => l.textContent.includes('O que foi feito'))?.querySelector('textarea')
  const label = block.querySelector('label > span')
  const counter = document.getElementById(field.getAttribute('aria-describedby'))
  const status = block.querySelector('[data-note-status]')
  const others = block.querySelector('[data-notes-others]')
  const alert = block.querySelector('[role="alert"]')
  const retry = [...block.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Tentar de novo')
  // ordem vertical: as caixas dos filhos diretos de linha não se sobrepõem
  const direct = [...block.children].map((el) => rect(el)).filter((r) => r.height > 0)
  let overlap = false
  for (let i = 1; i < direct.length; i++) if (direct[i].top < direct[i - 1].bottom - 0.5) overlap = true
  return {
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    blockInside: b.left >= 0 && b.right <= vw + 0.5,
    kidsInside: kids.every((x) => x.r.left >= -0.5 && x.r.right <= vw + 0.5),
    kidsInBlock: kids.every((x) => x.r.left >= b.left - 0.5 && x.r.right <= b.right + 0.5),
    fieldWidth: rect(field).width, descWidth: desc ? rect(desc).width : null,
    height: b.height, overlap,
    retryH: retry ? rect(retry).height : null,
    // o estado fica na linha do contador (mesmo topo) e o espaço até o "O que foi feito" não é um buraco
    statusRow: status && status.textContent.trim() ? Math.abs(rect(status).top - rect(counter).top) : null,
    statusRight: status ? rect(status).right <= b.right + 0.5 && rect(status).left >= rect(counter).right - 0.5 : null,
    // Desde o passo 5 das seleções por sessão o que vem logo depois da nota é o bloco "Esta sessão" (antes era o
    // "O que foi feito"): a regra continua a mesma, nenhuma linha vazia reservada embaixo da nota
    gapToNext: block.nextElementSibling ? rect(block.nextElementSibling).top - b.bottom : null,
    nextIsSessionBlock: block.nextElementSibling?.matches('[data-timer-choices]') ?? false,
    contrast: {
      label: ratio(label), counter: ratio(counter), status: status && status.textContent.trim() ? ratio(status) : null,
      others: others ? ratio(others) : null, alert: alert ? ratio(alert) : null,
    },
  }
})()`)

const ringOf = (page, js) => page.evaluate(`(() => {
  const el = ${js}
  el.focus({ focusVisible: true })
  const s = getComputedStyle(el)
  const r = el.getBoundingClientRect()
  const off = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth)
  const vw = document.documentElement.clientWidth
  return { focused: document.activeElement === el, style: s.outlineStyle, width: parseFloat(s.outlineWidth), inside: r.left - off >= 0 && r.right + off <= vw }
})()`)

const seedSession = await pauseRunning(pool)
let taskId = null
let browser
try {
  taskId = (await api('POST', '/tasks', { title: `${P} tarefa` })).id
  const reset = async () => {
    await pool.query('UPDATE time_entries SET ended_at = now() WHERE ended_at IS NULL AND task_execution_id IN (SELECT id FROM task_executions WHERE task_id = $1)', [taskId])
    await deleteExecutions(pool, (await pool.query('SELECT id FROM task_executions WHERE task_id = $1', [taskId])).rows.map((r) => r.id))
  }
  const openRecord = async () => {
    const rec = await api('POST', '/executions', { taskId, description: `${P} reg`, completedAt: null })
    await api('POST', '/time-entries', { taskExecutionId: rec.id, startedAt: ago(12) })
    return rec.id
  }

  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  let patchMode = 'pass'
  await page.evaluateOnNewDocument(() => {
    window.__fake = false
    window.__queue = []
    const realSet = window.setTimeout.bind(window)
    window.setTimeout = (fn, ms, ...rest) => (window.__fake && ms === 2000 ? (window.__queue.push(fn), 'fake') : realSet(fn, ms, ...rest))
  })
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    if (patchMode === 'fail' && req.method() === 'PATCH' && /\/api\/time-entries\//.test(req.url())) {
      return req.respond({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'erro interno' }) })
    }
    return req.continue()
  })
  const type = (text) => page.evaluate((v) => {
    const el = document.querySelector('[data-session-note] textarea')
    el.focus()
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, text)
  const blur = () => page.evaluate(() => document.querySelector('[data-session-note] textarea').blur())
  const go = async () => {
    await page.goto(`${APP}/executar?tarefa=${taskId}`, { waitUntil: 'domcontentloaded' })
    await page.evaluate(() => sessionStorage.clear())
    await page.goto(`${APP}/executar?tarefa=${taskId}`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('[data-session-note] textarea')
    await pause(150)
  }
  const photo = async (name) => {
    const clip = await page.evaluate(() => {
      const card = document.querySelector('main h2').closest('div').parentElement
      const block = document.querySelector('[data-session-note]')
      const top = [...document.querySelectorAll('main button')].find((x) => x.textContent.trim() === 'Pausar' || x.textContent.trim() === 'Retomar')
      const a = (top?.closest('div') ?? card).getBoundingClientRect()
      const b = block.getBoundingClientRect()
      const y = window.scrollY
      return { x: 0, y: Math.max(0, a.top + y - 20), width: document.documentElement.clientWidth, height: b.bottom - a.top + 40 }
    })
    await page.screenshot({ path: join(shots, name), clip, captureBeyondViewport: true })
  }

  for (const scheme of ['light', 'dark']) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }])
    for (const width of widths) {
      await page.setViewport({ width, height: 900 })
      const tag = `${scheme} ${width}`
      const heights = {}

      // vazio, digitando, salva (sessão 1 rodando)
      await reset()
      const id = await openRecord()
      patchMode = 'pass'
      await go()
      await page.evaluate(() => { window.__fake = true })
      let m = await measure(page)
      heights.vazio = m.height
      check(m.gapToNext !== null && m.gapToNext <= 20 && m.nextIsSessionBlock, `${tag} vazio: ${m.gapToNext}px entre a nota e o bloco "Esta sessão", logo abaixo dela (esperado ≤ 20: sem reserva de linha sobrando)`)
      const base = m
      check(m.overflowX <= 0 && m.blockInside && m.kidsInside && m.kidsInBlock && !m.overlap, `${tag} vazio: dentro da tela ${JSON.stringify({ o: m.overflowX, b: m.blockInside, k: m.kidsInside, kb: m.kidsInBlock, ov: m.overlap })}`)
      check(Math.abs(m.fieldWidth - m.descWidth) < 0.6, `${tag} vazio: o campo (${m.fieldWidth}) não tem a largura do "O que foi feito" (${m.descWidth})`)
      check(m.contrast.label >= 4.5 && m.contrast.counter >= 4.5, `${tag} vazio: contraste do rótulo ${m.contrast.label?.toFixed(2)} e do contador ${m.contrast.counter?.toFixed(2)}`)
      let ring = await ringOf(page, `document.querySelector('[data-session-note] textarea')`)
      check(ring.focused && ring.style !== 'none' && ring.width >= 2 && ring.inside, `${tag} vazio: anel de foco do campo ${JSON.stringify(ring)}`)
      await page.evaluate(() => document.activeElement?.blur())
      await photo(`${scheme}-${width}-vazio.png`)

      await type('Frase inventada da nota, só para ver o estado de digitando.')
      m = await measure(page)
      heights.digitando = m.height
      check(m.statusRow !== null && m.statusRow <= 2 && m.statusRight, `${tag} digitando: o estado não está na linha do contador, à direita ${JSON.stringify({ r: m.statusRow, d: m.statusRight })}`)
      check(m.contrast.status >= 4.5, `${tag} digitando: contraste do estado ${m.contrast.status?.toFixed(2)}`)
      check(m.overflowX <= 0 && m.kidsInside && !m.overlap, `${tag} digitando: dentro da tela`)
      await photo(`${scheme}-${width}-digitando.png`)

      await page.evaluate(() => { window.__fake = false })
      await blur()
      await page.waitForFunction(() => document.querySelector('[data-note-status]')?.textContent.startsWith('Salva '))
      m = await measure(page)
      heights.salva = m.height
      check(m.statusRow !== null && m.statusRow <= 2 && m.statusRight, `${tag} salva: o estado não está na linha do contador, à direita ${JSON.stringify({ r: m.statusRow, d: m.statusRight })}`)
      check(m.contrast.status >= 4.5, `${tag} salva: contraste do estado ${m.contrast.status?.toFixed(2)}`)
      check(Math.abs(heights.vazio - heights.digitando) < 0.6 && Math.abs(heights.vazio - heights.salva) < 0.6, `${tag}: o bloco muda de altura entre vazio, digitando e salva ${JSON.stringify(heights)}`)
      await photo(`${scheme}-${width}-salva.png`)

      // perto do limite e passou do limite
      await page.evaluate(() => { window.__fake = true })
      await type(`${'palavra '.repeat(248)}fim`)
      m = await measure(page)
      check(m.overflowX <= 0 && m.kidsInside && !m.overlap && m.contrast.counter >= 4.5, `${tag} perto do limite: dentro da tela, contador ${m.contrast.counter?.toFixed(2)}`)
      await photo(`${scheme}-${width}-perto-limite.png`)
      await type('palavra '.repeat(275))
      m = await measure(page)
      check(m.overflowX <= 0 && m.kidsInside && !m.overlap && m.contrast.counter >= 4.5 && m.contrast.status >= 4.5, `${tag} passou do limite: dentro da tela, contador ${m.contrast.counter?.toFixed(2)} e estado ${m.contrast.status?.toFixed(2)}`)
      await photo(`${scheme}-${width}-passou-limite.png`)
      await type('')
      await page.evaluate(() => { window.__fake = false })

      // erro de gravação
      patchMode = 'fail'
      await type('Frase inventada que não vai gravar.')
      await blur()
      await page.waitForSelector('[data-session-note] [role="alert"]')
      m = await measure(page)
      check(m.overflowX <= 0 && m.kidsInside && m.kidsInBlock && !m.overlap, `${tag} erro: dentro da tela`)
      check(m.retryH >= 44 - 0.5, `${tag} erro: "Tentar de novo" com ${m.retryH}px (esperado ≥ 44)`)
      check(m.contrast.alert >= 4.5, `${tag} erro: contraste da mensagem ${m.contrast.alert?.toFixed(2)}`)
      ring = await ringOf(page, `[...document.querySelectorAll('[data-session-note] button')].find((x) => x.textContent.trim() === 'Tentar de novo')`)
      check(ring.focused && ring.style !== 'none' && ring.width >= 2 && ring.inside, `${tag} erro: anel de foco do botão ${JSON.stringify(ring)}`)
      await page.evaluate(() => document.activeElement?.blur())
      await photo(`${scheme}-${width}-erro.png`)

      // sessão 2 depois de Retomar, com a linha das outras e uma nota da sessão 1 sem gravar
      await reset()
      const id2 = await openRecord()
      patchMode = 'pass'
      await go()
      await type('Nota inventada da primeira sessão.')
      await blur()
      await page.waitForFunction(() => document.querySelector('[data-note-status]')?.textContent.startsWith('Salva '))
      await page.evaluate(() => [...document.querySelectorAll('main button')].find((x) => x.textContent.trim() === 'Pausar').click())
      await page.waitForFunction(() => [...document.querySelectorAll('main button')].some((x) => x.textContent.trim() === 'Retomar'))
      await pause(1800)
      await page.evaluate(() => [...document.querySelectorAll('main button')].find((x) => x.textContent.trim() === 'Retomar').click())
      await page.waitForFunction(() => document.querySelector('[data-session-note] label > span')?.textContent.includes('sessão 2'))
      await pause(300)
      m = await measure(page)
      const text2 = await page.evaluate(() => document.querySelector('[data-notes-others]')?.textContent.trim())
      check(text2 === 'Sessão 1 tem texto', `${tag} sessão 2: linha das outras "${text2}"`)
      check(m.overflowX <= 0 && m.kidsInside && !m.overlap && m.contrast.others >= 4.5, `${tag} sessão 2: dentro da tela, linha das outras ${m.contrast.others?.toFixed(2)}`)
      await photo(`${scheme}-${width}-sessao-2.png`)
      void id; void id2
    }
  }
} finally {
  await browser?.close().catch(() => {})
  if (taskId) {
    await pool.query('UPDATE time_entries SET ended_at = now() WHERE ended_at IS NULL AND task_execution_id IN (SELECT id FROM task_executions WHERE task_id = $1)', [taskId])
    await deleteExecutions(pool, (await pool.query('SELECT id FROM task_executions WHERE task_id = $1', [taskId])).rows.map((r) => r.id))
    await pool.query('DELETE FROM tasks WHERE id = $1', [taskId])
  }
  await resumeRunning(pool, seedSession)
  const left = await pool.query(`SELECT count(*)::int AS n FROM tasks WHERE title LIKE '${P}%'`)
  const running = await pool.query('SELECT count(*)::int AS n FROM time_entries WHERE ended_at IS NULL')
  check(left.rows[0].n === 0, `dados de teste sobrando: ${left.rows[0].n}`)
  check(running.rows[0].n === seedSession.length, `sessão do seed não devolvida: ${running.rows[0].n} x ${seedSession.length}`)
  await pool.end()
  console.log(`\n${ok} de ${ok + bad}`)
  process.exitCode = bad === 0 && ok > 0 ? 0 : 1
}
