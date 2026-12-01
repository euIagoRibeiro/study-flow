// Nota por sessão no Histórico (NB2, só leitura), no Histórico e no cartão da Lista: "Sessão N" só entre as
// reais, na ordem de início (empate pelo id), "Estimada" sem número; a frase "Sessão N tem texto" logo depois da
// descrição (ou no lugar dela), com a lista fechada; o texto da nota só com a lista aberta, sob a sessão dele, com
// as quebras de linha e como texto puro (HTML digitado aparece escrito). Excluir e mudar horário renumeram. Editar o
// registro não leva a frase pra descrição nem apaga nota. A frase sai das sessões já carregadas: nenhum pedido por
// cartão, e abrir as sessões não pede nada.
//
// Dados próprios (prefixo teste-notas-t), uma tarefa por registro (o título identifica o cartão), notas inventadas
// gravadas pelo PATCH, tudo apagado no fim; o seed não é tocado.
// Uso (raiz): node --env-file=backend/.env tests/telas/notas-historico.mjs
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { API, APP, CHROME } from '../config.mjs'
import { apiFetch, launch } from '../sessao.mjs'
import { deleteExecutions } from '../limpeza.mjs'

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL ausente: rode com --env-file=backend/.env (a limpeza usa o banco)')
  process.exit(2)
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
const P = 'teste-notas-t'
const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const eq = (name, got, want) =>
  check(name, JSON.stringify(got) === JSON.stringify(want), `obtido ${JSON.stringify(got)}, esperado ${JSON.stringify(want)}`)
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
async function api(method, path, body) {
  const res = await apiFetch(API + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null }
}
const NOW = Date.now()
const min = (m) => new Date(NOW + m * 60_000).toISOString()
const ZONE = 'America/Sao_Paulo'
const hhmm = (iso) => new Intl.DateTimeFormat('pt-BR', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso))
// valor de um campo datetime-local no fuso da página
const localInput = (iso) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
}
const clock = (minutes) => `00:${String(minutes).padStart(2, '0')}:00`

const NOTE_1 = 'Frase inventada da primeira sessão.'
const NOTE_3 = 'Primeira linha inventada,\nsegunda linha inventada.\n<img src=x onerror="window.__nota=1"> <b>negrito</b> &amp; fim'
const DESC_A = `${P} descrição do registro A\ncom duas linhas`

const executions = []
const taskIds = []
let browser
try {
  // Um registro por tarefa: o título identifica o cartão, mesmo sem descrição
  const record = async (key, { description, minutesAgo = 5, estimatedSeconds } = {}) => {
    const title = `${P} ${key}`
    const task = (await api('POST', '/tasks', { title })).body
    taskIds.push(task.id)
    const r = await api('POST', '/executions', { taskId: task.id, description, completedAt: min(-minutesAgo), ...(estimatedSeconds ? { estimatedSeconds } : {}) })
    if (r.status !== 201) throw new Error(`registro ${key} não criado: ${r.status} ${JSON.stringify(r.body)}`)
    executions.push(r.body.id)
    return { id: r.body.id, title }
  }
  // sessão real de `from` a `to` minutos (negativos = atrás)
  const add = async (executionId, from, to, id = randomUUID()) => {
    await pool.query('INSERT INTO time_entries (id, task_execution_id, started_at, ended_at) VALUES ($1, $2, $3, $4)', [id, executionId, min(from), min(to)])
    return { id, from, to, label: `${hhmm(min(from))}–${hhmm(min(to))}` }
  }
  const patch = async (entry, note) => {
    const r = await api('PATCH', `/time-entries/${entry.id}`, { note })
    if (r.status !== 200) throw new Error(`PATCH da nota falhou: ${r.status} ${JSON.stringify(r.body)}`)
    return r.body
  }

  // A: três reais (inseridas fora de ordem) e uma estimada no meio (começa depois da 2ª e antes da 3ª)
  const A = await record('A', { description: DESC_A, minutesAgo: 10, estimatedSeconds: 600 })
  const a3 = await add(A.id, -15, -12)
  const a1 = await add(A.id, -200, -190)
  const a2 = await add(A.id, -150, -130)
  const aEstimate = { label: `${hhmm(min(-20))}–${hhmm(min(-10))}` }
  await patch(a3, NOTE_3)
  await patch(a1, NOTE_1)
  // B: sem descrição, uma sessão com nota
  const B = await record('B')
  const b1 = await add(B.id, -40, -30)
  await patch(b1, 'Nota inventada do registro sem descrição.')
  // C: duas sessões sem texto (uma recebeu só espaços: a API grava null)
  const C = await record('C', { description: `${P} descrição C` })
  const c1 = await add(C.id, -90, -80)
  await add(C.id, -70, -60)
  const spaces = await patch(c1, '   \n\t  ')
  eq('API: nota só com espaços é gravada como null', spaces.note, null)
  // D: só estimada. E: sem sessão
  const D = await record('D', { description: `${P} descrição D`, estimatedSeconds: 900 })
  const E = await record('E', { description: `${P} descrição E` })
  // F: doze sessões, texto nas 1, 2, 4, 10, 11 e 12
  const F = await record('F', { description: `${P} descrição F` })
  const f = []
  for (let n = 1; n <= 12; n++) f.push(await add(F.id, -600 + n * 20, -600 + n * 20 + 5))
  for (const n of [12, 4, 1, 11, 2, 10]) await patch(f[n - 1], `Texto inventado número ${n}.`)
  // G: duas sessões com o MESMO início; o id maior entra primeiro no banco, e o texto é só do menor
  const G = await record('G', { description: `${P} descrição G` })
  const [low, high] = [randomUUID(), randomUUID()].sort()
  const gHigh = await add(G.id, -300, -280, high)
  const gLow = await add(G.id, -300, -290, low)
  await patch(gLow, 'Texto inventado da de id menor.')

  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.emulateTimezone(ZONE)
  await page.setViewport({ width: 390, height: 900 })
  const dialogs = []
  page.on('dialog', async (d) => { dialogs.push(d.message()); await d.accept() })
  const requests = []
  let stripNote = null // lista sem o campo note (API de antes da nota)
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    const url = new URL(req.url())
    if (url.pathname.startsWith('/api/')) requests.push({ method: req.method(), path: url.pathname + url.search, body: req.postData() ?? null })
    if (stripNote && req.method() === 'GET' && url.pathname === '/api/time-entries') {
      return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(stripNote) })
    }
    return req.continue()
  })
  const open = async (path) => {
    await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
    await page.evaluate(() => sessionStorage.clear())
    requests.length = 0
    await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
  }
  const history = async () => {
    await open('/historico')
    await page.waitForFunction((title) => [...document.querySelectorAll('article h4')].some((h) => h.textContent.trim() === title), {}, A.title)
  }
  const CARD = (r) => `[...document.querySelectorAll('article')].find((a) => a.querySelector(':scope > div > h4')?.textContent.trim() === ${JSON.stringify(r.title)})`
  const read = (r) => page.evaluate(`(() => {
    const a = ${CARD(r)}
    const p = [...a.querySelectorAll(':scope > p')]
    const summary = a.querySelector('[data-note-summary]')
    const toggle = [...a.querySelectorAll('button[aria-expanded]')].find((b) => /\\d+ sess(ão|ões)/.test(b.textContent))
    const rows = [...a.querySelectorAll('li')].filter((li) => /\\d{2}:\\d{2}–\\d{2}:\\d{2}/.test(li.textContent)).map((li) => {
      const note = li.querySelector('[data-session-note]')
      return {
        text: li.querySelector('span').textContent.replace(/\\s+/g, ' ').trim(),
        note: note?.textContent ?? null,
        noteChildren: note?.children.length ?? 0,
        noteSpace: note ? getComputedStyle(note).whiteSpace : null,
        noteLines: note ? (() => { const range = document.createRange(); range.selectNodeContents(note); return new Set([...range.getClientRects()].map((x) => Math.round(x.top))).size })() : 0,
        order: [...li.children].map((x) => x.matches('[data-session-note]') ? 'texto' : x.querySelector('form') || x.matches('form') ? 'formulario' : x.querySelector('[role="alert"]') ? 'erro' : 'linha'),
        buttons: [...li.querySelectorAll('button[aria-label]')].map((b) => b.getAttribute('aria-label')).filter((l) => /sessão das/.test(l)),
      }
    })
    return {
      paragraphs: p.map((x) => (x.matches('[data-note-summary]') ? 'frase' : 'descricao')),
      description: p.find((x) => !x.matches('[data-note-summary]'))?.textContent ?? null,
      summary: summary?.textContent ?? null,
      summaryCount: a.querySelectorAll('[data-note-summary]').length,
      afterHeader: summary?.previousElementSibling ? (summary.previousElementSibling.querySelector('h4') ? 'cabecalho' : summary.previousElementSibling.tagName) : null,
      toggle: toggle?.textContent.trim() ?? null,
      notes: a.querySelectorAll('[data-session-note]').length,
      rows,
    }
  })()`)
  const openSessions = async (r) => {
    await page.evaluate(`(() => { const t = [...${CARD(r)}.querySelectorAll('button[aria-expanded]')].find((b) => /\\d+ sess(ão|ões)/.test(b.textContent)); if (t.getAttribute('aria-expanded') !== 'true') t.click() })()`)
    await page.waitForFunction(`[...${CARD(r)}.querySelectorAll('li')].some((li) => /\\d{2}:\\d{2}–\\d{2}:\\d{2}/.test(li.textContent))`)
  }
  const summaryBecomes = (r, text) => page.waitForFunction(`(${CARD(r)}?.querySelector('[data-note-summary]')?.textContent ?? null) === ${JSON.stringify(text)}`, { timeout: 5000 }).then(() => true, () => false)
  const press = (r, index, prefix) => page.evaluate(`(() => { const lis = [...${CARD(r)}.querySelectorAll('li')].filter((li) => /\\d{2}:\\d{2}–\\d{2}:\\d{2}/.test(li.textContent)); lis[${index}].querySelector('button[aria-label^="${prefix}"]').click() })()`)
  const row = (kind, entry, minutes) => `${kind} · ${entry.label} · ${clock(minutes)}`
  const ALL = [A, B, C, D, F, G]

  // ---------- 1. lista fechada
  await history()
  const shut = {}
  for (const r of [...ALL, E]) shut[r.title.slice(-1)] = await read(r)
  eq('A fechado: "Sessões 1 e 3 têm texto"', shut.A.summary, 'Sessões 1 e 3 têm texto')
  eq('A: descrição e depois a frase, em parágrafos separados', shut.A.paragraphs, ['descricao', 'frase'])
  eq('A: o texto da descrição não muda', shut.A.description, DESC_A)
  eq('B sem descrição: a frase sozinha, logo depois do cabeçalho', [shut.B.summary, shut.B.paragraphs, shut.B.afterHeader], ['Sessão 1 tem texto', ['frase'], 'cabecalho'])
  eq('C sem texto (inclusive a que recebeu só espaços): nenhuma frase', [shut.C.summaryCount, shut.C.paragraphs, shut.C.toggle], [0, ['descricao'], '2 sessões'])
  eq('D só estimada: nenhuma frase, "1 sessão"', [shut.D.summaryCount, shut.D.toggle], [0, '1 sessão'])
  eq('E sem sessão: nenhuma frase e nenhum botão de sessões', [shut.E.summaryCount, shut.E.toggle, shut.E.paragraphs], [0, null, ['descricao']])
  eq('F: doze sessões, "Sessões 1, 2, 4, 10, 11 e 12 têm texto"', [shut.F.summary, shut.F.toggle], ['Sessões 1, 2, 4, 10, 11 e 12 têm texto', '12 sessões'])
  eq('G empate: o texto é da Sessão 1 (id menor)', shut.G.summary, 'Sessão 1 tem texto')
  eq('lista fechada: nenhum texto de nota na tela', Object.values(shut).map((c) => c.notes), Array(7).fill(0))
  eq('lista fechada: o texto da nota não aparece em lugar nenhum da página', await page.evaluate((a) => document.body.textContent.includes(a), NOTE_1), false)

  // ---------- 2. pedidos: a frase sai das listas carregadas uma vez
  const cards = await page.evaluate(() => document.querySelectorAll('main article').length)
  const gets = requests.filter((q) => q.method === 'GET')
  const count = (path) => gets.filter((q) => q.path === path).length
  check(`há muitos cartões na tela (${cards}) pra o pedido por cartão aparecer`, cards >= 7, String(cards))
  check(`um carregamento de sessões, como o de registros (${count('/api/time-entries')} e ${count('/api/executions')}; 2 = StrictMode do dev)`,
    count('/api/time-entries') >= 1 && count('/api/time-entries') <= 2 && count('/api/time-entries') === count('/api/executions'), JSON.stringify(gets.map((q) => q.path)))
  const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/
  eq('nenhum pedido com id de registro ou de sessão, e nenhum com consulta', requests.filter((q) => uuid.test(q.path) || q.path.includes('?')).map((q) => q.path), [])
  // pelo caminho SEM a consulta e sem o id: um pedido por cartão não se esconde mudando o endereço
  const perPath = new Map()
  for (const q of requests) {
    const path = q.path.split('?')[0].replace(uuid, ':id')
    perPath.set(path, (perPath.get(path) ?? 0) + 1)
  }
  check(`ao todo, no máximo 2 pedidos por caminho (${requests.length} pedidos em ${perPath.size} caminhos, ${cards} cartões)`,
    [...perPath.values()].every((n) => n <= 2), JSON.stringify([...perPath]))
  const before = requests.length
  for (const r of ALL) await openSessions(r)
  await pause(400)
  eq('abrir as sessões de 6 cartões não faz nenhum pedido', requests.slice(before).map((q) => `${q.method} ${q.path}`), [])

  // ---------- 3. lista aberta
  let a = await read(A)
  eq('A aberto: Sessão 1, Sessão 2, Estimada (no meio, sem número) e Sessão 3, na ordem de início', a.rows.map((x) => x.text), [
    row('Sessão 1', a1, 10), row('Sessão 2', a2, 20), `Estimada · ${aEstimate.label} · ${clock(10)}`, row('Sessão 3', a3, 3),
  ])
  eq('A: o texto sob a sessão dele, e só nas que têm', a.rows.map((x) => x.note), [NOTE_1, null, null, NOTE_3])
  check('A: as quebras de linha aparecem (pre-wrap, três linhas ou mais)', a.rows[3].noteSpace === 'pre-wrap' && a.rows[3].noteLines >= 3, `${a.rows[3].noteSpace}, ${a.rows[3].noteLines}`)
  eq('A: HTML digitado fica texto: nenhum elemento dentro da nota', a.rows.map((x) => x.noteChildren), [0, 0, 0, 0])
  eq('A: nada do HTML da nota rodou', await page.evaluate(() => [window.__nota ?? null, document.querySelectorAll('[data-session-note] img, [data-session-note] b').length]), [null, 0])
  eq('A: a nota vem depois da linha', a.rows[0].order, ['linha', 'texto'])
  eq('A: os nomes dos botões não mudaram; a estimada não tem botões', [a.rows[0].buttons, a.rows[2].buttons], [[`Editar sessão das ${hhmm(min(-200))}`, `Excluir sessão das ${hhmm(min(-200))}`], []])
  const d = await read(D)
  eq('D aberto: a linha diz "Estimada", sem número', d.rows.map((x) => x.text.replace(/\d{2}:\d{2}–\d{2}:\d{2}/, 'H–H')), ['Estimada · H–H · 00:15:00'])
  const fo = await read(F)
  eq('F aberto: numeradas de 1 a 12', fo.rows.map((x) => x.text.split(' · ')[0]), Array.from({ length: 12 }, (_, i) => `Sessão ${i + 1}`))
  eq('F: cada texto na sessão do mesmo número', fo.rows.map((x) => x.note), Array.from({ length: 12 }, (_, i) => ([1, 2, 4, 10, 11, 12].includes(i + 1) ? `Texto inventado número ${i + 1}.` : null)))
  const g = await read(G)
  eq('G empate: a de id menor é a Sessão 1 (10 min) e a outra a 2 (20 min)', g.rows.map((x) => [x.text, x.note]), [
    [row('Sessão 1', gLow, 10), 'Texto inventado da de id menor.'], [row('Sessão 2', gHigh, 20), null],
  ])

  // fechar de novo esconde o texto
  await page.evaluate(`[...${CARD(A)}.querySelectorAll('button[aria-expanded]')].find((b) => /\\d+ sess(ão|ões)/.test(b.textContent)).click()`)
  await pause(200)
  a = await read(A)
  eq('fechar a lista tira o texto e mantém a frase', [a.notes, a.rows.length, a.summary], [0, 0, 'Sessões 1 e 3 têm texto'])
  await openSessions(A)

  // ---------- 4. erro na linha: linha, erro, texto
  await press(B, 0, 'Excluir sessão')
  await pause(250)
  const b = await read(B)
  eq('B: a recusa de excluir a única aparece entre a linha e o texto', b.rows[0].order, ['linha', 'erro', 'texto'])

  // ---------- 5. mudar o horário reordena e o texto vai junto
  await press(A, 3, 'Editar sessão') // a Sessão 3
  await page.waitForFunction(`Boolean(${CARD(A)}.querySelector('li form'))`)
  a = await read(A)
  // NB3: o campo da nota já mostra o texto salvo, então o parágrafo some enquanto o formulário está aberto
  eq('lápis aberto: linha e formulário, sem o texto salvo (o campo da nota o mostra)', [a.rows[3].order, a.rows[3].note], [['linha', 'formulario'], null])
  eq('lápis aberto: o texto das outras sessões continua à vista', a.rows.filter((x, i) => i !== 3).map((x) => x.note), [NOTE_1, null, null])
  const setInputs = (r, values) => page.evaluate(`(() => {
    const inputs = ${CARD(r)}.querySelectorAll('li form input[type="datetime-local"]')
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    ${JSON.stringify(values)}.forEach((v, i) => { set.call(inputs[i], v); inputs[i].dispatchEvent(new Event('input', { bubbles: true })) })
  })()`)
  await setInputs(A, [localInput(min(-400)), localInput(min(-390))])
  await page.evaluate(`[...${CARD(A)}.querySelectorAll('li form button')].find((x) => x.textContent.trim() === 'Salvar').click()`)
  check('depois do Salvar, a movida é a Sessão 1: "Sessões 1 e 2 têm texto"', await summaryBecomes(A, 'Sessões 1 e 2 têm texto'), (await read(A)).summary)
  a = await read(A)
  eq('o texto acompanha a sessão movida', a.rows.map((x) => [x.text.split(' · ')[0], x.note]), [['Sessão 1', NOTE_3], ['Sessão 2', NOTE_1], ['Sessão 3', null], ['Estimada', null]])
  const kept = await pool.query('SELECT note FROM time_entries WHERE id = ANY($1::uuid[]) ORDER BY started_at', [[a1.id, a3.id]])
  eq('no banco as duas notas continuam iguais', kept.rows.map((x) => x.note), [NOTE_3, NOTE_1])

  // ---------- 6. excluir renumera
  dialogs.length = 0
  await press(A, 0, 'Excluir sessão') // a movida (NOTE_3)
  check('excluída a primeira, sobra "Sessão 1 tem texto"', await summaryBecomes(A, 'Sessão 1 tem texto'), (await read(A)).summary)
  // NB3b: a sessão excluída tem nota, então a confirmação avisa que a nota vai junto (sem mostrar o texto)
  eq('a confirmação de sessão com nota avisa que a nota também será apagada', dialogs, [`Excluir a sessão das ${hhmm(min(-400))} (${clock(10)})? A nota desta sessão também será apagada. Não dá pra desfazer.`])
  a = await read(A)
  eq('as que sobraram são renumeradas, cada uma com o seu texto', a.rows.map((x) => [x.text.split(' · ')[0], x.note]), [['Sessão 1', NOTE_1], ['Sessão 2', null], ['Estimada', null]])

  // ---------- 7. lápis do registro: a frase não entra na descrição
  const editRecord = async (r) => {
    await page.evaluate(`${CARD(r)}.querySelector('button[aria-label^="Editar registro"]').click()`)
    await page.waitForFunction(`Boolean(${CARD(r)}.querySelector('textarea'))`)
    return page.evaluate(`${CARD(r)}.querySelector('textarea').value`)
  }
  const save = async (r) => {
    requests.length = 0
    await page.evaluate(`[...${CARD(r)}.querySelectorAll('button[type="submit"], form button')].find((x) => x.textContent.trim() === 'Salvar').click()`)
    await page.waitForFunction(`!${CARD(r)}.querySelector('textarea')`)
    return requests.filter((q) => q.method === 'PUT')
  }
  eq('editar o registro: o campo abre só com a descrição', await editRecord(A), DESC_A)
  let puts = await save(A)
  check('salvar sem mexer: o pedido não leva a frase', puts.length === 1 && !puts[0].body.includes('tem texto') && !puts[0].body.includes('têm texto') && JSON.parse(puts[0].body).description === DESC_A, JSON.stringify(puts))
  const stored = async (r) => (await pool.query('SELECT description FROM task_executions WHERE id = $1', [r.id])).rows[0].description
  eq('salvar sem mexer: a descrição no banco é a mesma', await stored(A), DESC_A)
  eq('registro sem descrição: o campo abre vazio', await editRecord(B), '')
  puts = await save(B)
  check('salvar sem descrição: o pedido não leva a frase', puts.length === 1 && !/t[eê]m texto/.test(puts[0].body), JSON.stringify(puts))
  eq('registro sem descrição continua sem descrição no banco', await stored(B), null)
  await editRecord(A)
  await page.evaluate(`(() => { const t = ${CARD(A)}.querySelector('textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ${JSON.stringify(`${P} descrição nova`)}); t.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  await save(A)
  a = await read(A)
  eq('descrição nova: no banco só ela; a frase continua na tela', [await stored(A), a.description, a.summary], [`${P} descrição nova`, `${P} descrição nova`, 'Sessão 1 tem texto'])
  eq('editar o registro não apaga a nota', (await pool.query('SELECT note FROM time_entries WHERE id = $1', [a1.id])).rows[0].note, NOTE_1)

  // ---------- 8. cartão da Lista
  const listCard = async (r) => {
    await open('/')
    await page.evaluate((t) => document.querySelector(`button[aria-label="Mais ações de ${t}"]`).click(), r.title)
    await page.waitForFunction(() => [...document.querySelectorAll('[role="menuitem"]')].some((x) => x.textContent.trim() === 'Ver histórico'))
    await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].find((x) => x.textContent.trim() === 'Ver histórico').click())
    await page.waitForFunction(`Boolean(${CARD(r)})`)
  }
  await listCard(F)
  let l = await read(F)
  eq('Lista: a mesma frase com a lista fechada', [l.summary, l.paragraphs, l.notes], ['Sessões 1, 2, 4, 10, 11 e 12 têm texto', ['descricao', 'frase'], 0])
  const mark = requests.length
  await openSessions(F)
  await pause(300)
  l = await read(F)
  eq('Lista: linhas numeradas e cada texto na sua', l.rows.map((x) => [x.text.split(' · ')[0], x.note]).filter((x) => x[1] !== null).map((x) => x[0]), [1, 2, 4, 10, 11, 12].map((n) => `Sessão ${n}`))
  eq('Lista: abrir as sessões não faz pedido', requests.slice(mark).map((q) => q.path), [])
  await listCard(D)
  await openSessions(D)
  l = await read(D)
  eq('Lista, só estimada: "Estimada" e nenhuma frase', [l.rows[0].text.split(' · ')[0], l.summaryCount], ['Estimada', 0])

  // ---------- 9. resposta sem o campo note (API de antes da nota)
  stripNote = (await api('GET', '/time-entries')).body.map(({ note: _note, ...entry }) => entry)
  await history()
  await openSessions(F)
  const old = await read(F)
  eq('sem o campo note: nenhuma frase, nenhum texto, linhas normais', [old.summaryCount, old.notes, old.rows.length], [0, 0, 12])
  check(`checagens feitas: ${results.length}, esperado ao menos 50`, results.length >= 50, String(results.length))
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
