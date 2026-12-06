// Cabeçalho da tarefa na página Executar: "← Tarefas", o título e o chip de frequência. O chip fica NA LINHA do título
// quando cabe e desce (sem estourar) quando o título é longo; sem frequência não há chip. Em 320, 360 e 1280, claro e
// escuro, janela real (com a barra de rolagem clássica). Confere: sem rolagem lateral, título e chip dentro da tela, título
// com palavra de 120 letras quebrando dentro da palavra, "← Tarefas" com 44 px de altura e acima do título, e a posição do
// chip (mesma linha / abaixo). Dados próprios (prefixo teste-cab), apagados no fim. Prints em tests/out/cab-prints/.
// Uso: node --env-file=backend/.env tests/layout/executar-cabecalho-layout.mjs
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'
import { API, APP, CHROME, OUT } from '../config.mjs'
import { apiFetch, launch } from '../sessao.mjs'

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL ausente: rode com --env-file=backend/.env (a limpeza usa o banco)')
  process.exit(2)
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
let ok = 0
let bad = 0
const check = (cond, msg) => { cond ? ok++ : bad++; if (!cond) console.log('FALHOU', msg) }
const shots = join(OUT, 'cab-prints')
mkdirSync(shots, { recursive: true })
async function api(method, path, body) {
  const res = await apiFetch(API + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${text}`)
  return text ? JSON.parse(text) : null
}
const P = 'teste-cab'
const cases = [
  { name: 'curto', title: `${P} curto`, frequency: 'daily', chip: true, sameRow: true },
  { name: 'semanal', title: `${P} a`, frequency: 'weekly', chip: true, sameRow: true },
  { name: 'longo', title: `${P} ${'título bem comprido com várias palavras '.repeat(3).trim()}`, frequency: 'daily', chip: true, sameRow: false },
  { name: 'palavra', title: `${P} ${'x'.repeat(120)}`, frequency: 'monthly', chip: true, sameRow: false },
  { name: 'sem-frequencia', title: `${P} sem chip`, frequency: 'none', chip: false, sameRow: null },
]
const ids = []
let browser
try {
  for (const c of cases) c.id = (await api('POST', '/tasks', { title: c.title, frequency: c.frequency })).id
  ids.push(...cases.map((c) => c.id))
  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  for (const scheme of ['light', 'dark']) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }])
    for (const width of [320, 360, 1280]) {
      await page.setViewport({ width, height: 900 })
      for (const c of cases) {
        const tag = `${scheme} ${width} ${c.name}`
        await page.goto(`${APP}/executar?tarefa=${c.id}`, { waitUntil: 'networkidle0' })
        await page.waitForSelector('main h2')
        const m = await page.evaluate((title) => {
          const h2 = [...document.querySelectorAll('main h2')].find((h) => h.textContent.trim() === title)
          if (!h2) return null
          const box = h2.parentElement.parentElement
          const wrap = h2.parentElement
          const chip = [...wrap.querySelectorAll('span')].find((s) => ['Diária', 'Semanal', 'Mensal'].includes(s.textContent.trim()))
          const back = [...document.querySelectorAll('main button')].find((b) => b.textContent.includes('Tarefas'))
          const vw = document.documentElement.clientWidth
          const r = h2.getBoundingClientRect()
          const cr = chip?.getBoundingClientRect()
          const br = back.getBoundingClientRect()
          return {
            overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            h2Inside: r.left >= 0 && r.right <= vw + 0.5,
            chip: !!chip,
            chipInside: cr ? cr.left >= 0 && cr.right <= vw + 0.5 : null,
            sameRow: cr ? cr.top < r.bottom - 2 && cr.bottom > r.top + 2 : null,
            below: cr ? cr.top >= r.bottom - 1 : null,
            backH: br.height, backAbove: br.bottom <= r.top + 1,
            boxTop: box.getBoundingClientRect().top,
          }
        }, c.title)
        check(m !== null, `${tag}: título não achado`)
        if (!m) continue
        check(m.overflowX <= 0 && m.h2Inside && m.chipInside !== false, `${tag}: estoura a tela ${JSON.stringify({ o: m.overflowX, h: m.h2Inside, c: m.chipInside })}`)
        check(m.chip === c.chip, `${tag}: chip ${m.chip} (esperado ${c.chip})`)
        if (c.sameRow === true) check(m.sameRow === true, `${tag}: o chip devia estar na linha do título ${JSON.stringify(m)}`)
        if (c.sameRow === false) check(m.below === true && m.sameRow === false, `${tag}: o chip devia descer abaixo do título ${JSON.stringify(m)}`)
        check(m.backH >= 44 - 0.5 && m.backAbove, `${tag}: "← Tarefas" com ${m.backH}px ou não está acima do título`)
        const header = await page.evaluateHandle((title) => [...document.querySelectorAll('main h2')].find((h) => h.textContent.trim() === title).parentElement.parentElement, c.title)
        await header.asElement().screenshot({ path: join(shots, `${scheme}-${width}-${c.name}.png`) })
      }
    }
  }
} finally {
  await browser?.close().catch(() => {})
  if (ids.length) await pool.query('DELETE FROM tasks WHERE id = ANY($1::uuid[])', [ids])
  const left = (await pool.query('SELECT count(*)::int AS n FROM tasks WHERE title LIKE $1', [`${P}%`])).rows[0].n
  check(left === 0, `tarefas de teste sobrando: ${left}`)
  await pool.end()
  console.log(`\n${ok} de ${ok + bad}`)
  process.exitCode = bad === 0 && ok > 0 ? 0 : 1
}
