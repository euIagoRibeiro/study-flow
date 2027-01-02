// Tela da Atividade (/atividade) e o botão do topo. Respostas INJETADAS de GET /atividade (uma linha do tempo inventada, paginada
// pelo cursor `antes` e filtrada por entidade/ação como a rota); nada é gravado (pedido que não é GET é abortado e contado).
// Confere: botão do topo (nome, título, antes do de Tags no DOM e no Tab, destino, marcado, nenhuma aba marcada); textos do topo;
// o 1º pedido (fuso, limite, sem filtro); cabeçalho por dia igual ao do Histórico; cartão por pedido com a hora; "Carregar mais"
// com `antes` acrescentando, sem cabeçalho de dia repetido; "Isso é tudo."; filtros Tipo e Ação na URL (replace) e no pedido, Tipo
// limpando a Ação, URL inválida ignorada; acesso (0019) sem linha de nome, o tipo "Acessos" e o vazio dele; os vazios; falha e "Tentar de novo"; falha do "Carregar mais" mantendo a lista;
// "Carregando…"; nomes pelo catálogo de hoje e "(removido)"; cascata; nenhum id nem link no texto; e, no fim, com a API REAL, os
// cartões iguais aos pedidos da 1ª página da rota. Uso: node --env-file=backend/.env tests/telas/atividade.mjs
import { API, APP, CHROME } from '../config.mjs'
import { apiFetch, launch } from '../sessao.mjs'
import { formatDayLabel } from '../../frontend/src/dates.ts'

const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms))
const FUSO = 'America/Sao_Paulo'
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

const [tasks, tags] = await Promise.all(['tasks', 'tags'].map(async (p) => (await apiFetch(`${API}/${p}`)).json()))
const task = tasks[0]
const root = tags.find((t) => t.level === 1)
const gone = '00000000-0000-4000-8000-000000000999'
const NIL = '00000000-0000-0000-0000-000000000000'

// Linha do tempo inventada: 3 dias (hoje, ontem, 5 dias atrás), pedidos de 1 evento (e um com cascata), ids decrescentes
const now = new Date()
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const onDay = (offset, h, m) => { const d = new Date(now); d.setDate(d.getDate() - offset); d.setHours(h, m, 0, 0); return d }
let nextId = 1000
const mk = (offset, h, m, events) => {
  const at = onDay(offset, h, m)
  return { key: `k${nextId}`, day: dayKey(at), occurredAt: at.toISOString(), events: events.map((e) => ({ id: nextId--, entityId: gone, executionId: null, before: null, after: null, ...e })) }
}
const ALL = [
  mk(0, 9, 30, [{ action: 'tarefa.editada', entity: 'tarefa', before: { title: 'ZA velho' }, after: { title: task.title, label: task.title } }]),
  mk(0, 9, 0, [
    { action: 'tag.arquivada', entity: 'tag', entityId: root.id, before: { active: true }, after: { active: false, label: 'ZA Raiz' } },
    { action: 'tag.arquivada', entity: 'tag', before: { active: true }, after: { active: false, label: 'ZA Filha', cascadeOf: root.id } },
  ]),
  mk(0, 8, 0, [{ action: 'registro.editado', entity: 'registro', executionId: gone, before: { taskId: gone, workId: gone }, after: { taskId: task.id, workId: null, label: 'ZA Estudo', linkUrl: 'https://www.exemplo.com/um/caminho?is=x' } }]),
  ...Array.from({ length: 40 }, (_, i) => mk(1, 20, 59 - i, [{ action: 'obra.criada', entity: 'obra', after: { title: `ZA Obra ${i}`, status: 'em_andamento', defaultTagId: root.id } }])),
  ...Array.from({ length: 30 }, (_, i) => mk(5, 18, 59 - i, [{ action: 'sessao.pausada', entity: 'sessao', executionId: gone, before: { endedAt: null }, after: { endedAt: onDay(5, 18, 59 - i).toISOString(), label: `ZA Sessão ${i}` } }])),
  // Acesso (0019): senhas erradas agregadas e a entrada no mesmo pedido, sem entidade (o UUID nulo)
  mk(5, 17, 0, [
    { action: 'acesso.recusado', entity: 'acesso', entityId: NIL, after: { attempts: 3, firstAt: onDay(5, 16, 51).toISOString(), lastAt: onDay(5, 16, 58).toISOString(), windowMinutes: 10 } },
    { action: 'acesso.aberto', entity: 'acesso', entityId: NIL, after: { expiresAt: onDay(-25, 17, 0).toISOString() } },
  ]),
]
const PAGE = 50
function serve(url) {
  const entity = url.searchParams.get('entidade')
  const action = url.searchParams.get('acao')
  const before = Number(url.searchParams.get('antes') || Infinity)
  const list = ALL.map((g) => ({ ...g, events: g.events.filter((e) => (!entity || e.entity === entity) && (!action || e.action === action)) }))
    .filter((g) => g.events.length && g.events[g.events.length - 1].id < before)
  const page = []
  let count = 0
  for (const g of list) {
    if (count >= PAGE) break
    page.push(g)
    count += g.events.length
  }
  const more = list.length > page.length
  return { groups: page, next: more ? page.at(-1).events.at(-1).id : null }
}

let browser
try {
  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.emulateTimezone(FUSO)
  await page.setViewport({ width: 390, height: 900 })
  const requests = []
  const writes = []
  let mode = 'dados' // 'dados' | 'vazio' | 'falha' | 'segurar' | 'falhaMais' | null (API real)
  await page.setRequestInterception(true)
  page.on('request', (req) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) { writes.push(`${req.method()} ${req.url()}`); return req.abort() }
    const url = new URL(req.url())
    if (url.pathname !== '/api/atividade') return req.continue()
    requests.push(url)
    const json = (body, status = 200) => req.respond({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (mode === null) return req.continue()
    if (mode === 'vazio') return json({ groups: [], next: null })
    if (mode === 'falha') return json({ error: 'x' }, 500)
    if (mode === 'falhaMais' && url.searchParams.get('antes')) return json({ error: 'x' }, 500)
    if (mode === 'segurar') return setTimeout(() => json(serve(url)), 1500)
    return json(serve(url))
  })
  const last = () => requests.at(-1)
  const read = () => page.evaluate(() => {
    const main = document.querySelector('main')
    const cards = [...main.querySelectorAll('[data-activity-group]')]
    return {
      path: location.pathname + location.search,
      days: [...main.querySelectorAll('section > h3')].map((h) => h.textContent.trim()),
      cards: cards.length,
      titles: cards.map((c) => c.querySelector('p.font-semibold')?.textContent.trim()),
      times: cards.map((c) => c.querySelector('span.tabular-nums')?.textContent.trim()),
      text: main.innerText,
      alert: main.querySelector('[role="alert"]')?.innerText.replace(/\s+/g, ' ').trim() ?? null,
      buttons: [...main.querySelectorAll('button')].map((b) => b.textContent.trim()),
      selects: [...main.querySelectorAll('select')].map((s) => ({ label: s.getAttribute('aria-label'), value: s.value, options: [...s.options].map((o) => o.value) })),
      history: history.length,
    }
  })
  const waitCards = async (n) => {
    for (let i = 0; i < 50; i++) { const r = await read(); if (r.cards === n) return r; await pause(100) }
    return read()
  }
  const click = (text) => page.evaluate((t) => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === t)?.click(), text)
  const choose = (label, value) => page.evaluate((l, v) => {
    const s = document.querySelector(`main select[aria-label="${l}"]`)
    s.value = v
    s.dispatchEvent(new Event('change', { bubbles: true }))
  }, label, value)

  // 1. Botão do topo
  await page.goto(`${APP}/`, { waitUntil: 'networkidle0' })
  const top = await page.evaluate(() => {
    const header = document.querySelector('header')
    const btn = header.querySelector('a[aria-label="Atividade"]')
    const tagsBtn = header.querySelector('a[aria-label="Tags"]')
    return {
      exists: Boolean(btn), title: btn?.getAttribute('title'), href: btn?.getAttribute('href'),
      before: btn && tagsBtn ? Boolean(btn.compareDocumentPosition(tagsBtn) & Node.DOCUMENT_POSITION_FOLLOWING) : false,
      size: btn ? [btn.getBoundingClientRect().width, btn.getBoundingClientRect().height] : null,
      name: btn?.textContent.trim(),
    }
  })
  check('botão "Atividade" no topo, com título e destino', top.exists && top.title === 'Atividade' && top.href === '/atividade', JSON.stringify(top))
  check('o botão vem antes do de Tags no DOM', top.before)
  check('o botão tem 44×44 e só o ícone', JSON.stringify(top.size) === '[44,44]' && top.name === '', JSON.stringify(top))
  await page.evaluate(() => document.querySelector('header h1 a').focus())
  await page.keyboard.press('Tab')
  const tab1 = await page.evaluate(() => document.activeElement.getAttribute('aria-label'))
  await page.keyboard.press('Tab')
  const tab2 = await page.evaluate(() => document.activeElement.getAttribute('aria-label'))
  same('Tab: StudyFlow → Atividade → Tags', [tab1, tab2], ['Atividade', 'Tags'])
  await page.evaluate(() => document.querySelector('header a[aria-label="Atividade"]').click())
  const first = serve(new URL('http://x/api/atividade'))
  await waitCards(first.groups.length)
  const marked = await page.evaluate(() => ({
    path: location.pathname,
    active: document.querySelector('header a[aria-label="Atividade"]').className.includes('bg-tinta/[0.09]'),
    current: document.querySelector('header a[aria-label="Atividade"]').getAttribute('aria-current'),
    tabs: [...document.querySelectorAll('nav[aria-label="Principal"] a[aria-current="page"]')].length,
  }))
  check('tocar leva a /atividade, o botão fica marcado e nenhuma aba', marked.path === '/atividade' && marked.active && marked.current === 'page' && marked.tabs === 0, JSON.stringify(marked))

  // 2. Primeira página
  let r = await waitCards(first.groups.length)
  const q = last()
  check('1º pedido: fuso do aparelho, limite 50, sem filtro nem cursor', q.searchParams.get('fuso') === FUSO && q.searchParams.get('limite') === '50' && !q.searchParams.has('entidade') && !q.searchParams.has('acao') && !q.searchParams.has('antes'), q.search)
  check('textos do topo', r.text.includes('O que mudou no app, do mais novo ao mais velho.') && r.text.includes('Nos detalhes, tags, tarefas, obras e seleções aparecem com o nome de hoje.'))
  const label = (offset) => formatDayLabel(onDay(offset, 12, 0).toISOString(), now)
  same('cabeçalhos por dia, como no Histórico (o texto; as maiúsculas são do CSS)', r.days, [label(0), label(1), label(5)])
  check('um cartão por pedido', r.cards === first.groups.length, `${r.cards} × ${first.groups.length}`)
  same('hora local no cartão', r.times.slice(0, 3), ['09:30', '09:00', '08:00'])
  same('títulos', r.titles.slice(0, 4), ['Tarefa editada', 'Tag arquivada', 'Registro editado', 'Obra criada'])
  check('nome pelo catálogo de hoje e "(removido)"', r.text.includes(`Título: ZA velho → ${task.title}`) && r.text.includes(`Tarefa: (removido) → ${task.title}`) && r.text.includes('Obra: (removido) → nenhuma'), r.text.slice(0, 600))
  check('cascata: junto com a de cima', r.text.includes('ZA Filha · junto com ZA Raiz'))
  check('link só pelo domínio', r.text.includes('Link: nenhum → exemplo.com') && !/https?:|caminho|\?is=/.test(r.text))
  check('nenhum id cru na página', !UUID.test(r.text))
  check('"Carregar mais" à vista', r.buttons.includes('Carregar mais'), JSON.stringify(r.buttons))

  // 3. Carregar mais
  await click('Carregar mais')
  r = await waitCards(ALL.length)
  check('"Carregar mais" pede a partir do último evento', last().searchParams.get('antes') === String(first.next), last().search)
  check('a página nova se acrescenta', r.cards === ALL.length, `${r.cards}`)
  same('o dia que continua não repete o cabeçalho', r.days, [label(0), label(1), label(5)])
  check('fim: "Isso é tudo." e sem botão', r.text.includes('Isso é tudo.') && !r.buttons.includes('Carregar mais'))
  const access = await page.evaluate(() => {
    const card = [...document.querySelectorAll('[data-activity-group]')].find((c) => c.querySelector('p.font-semibold')?.textContent.trim() === 'Senha errada')
    return card ? { titles: [...card.querySelectorAll('p.font-semibold')].map((x) => x.textContent.trim()), names: card.querySelectorAll('p.text-sm').length } : null
  })
  check('acesso: um cartão com "Senha errada" e "Entrada no app", sem linha de nome', access?.names === 0 && JSON.stringify(access.titles) === JSON.stringify(['Senha errada', 'Entrada no app']), JSON.stringify(access))
  check('nenhum "(sem nome)" e nenhum id cru com o acesso na página', !r.text.includes('(sem nome)') && !UUID.test(r.text))

  // 4. Filtros
  const hist = r.history
  await choose('Tipo', 'tag')
  r = await waitCards(1)
  check('Tipo na URL (sem entrada nova no histórico) e no pedido', r.path === '/atividade?tipo=tag' && r.history === hist && last().searchParams.get('entidade') === 'tag' && !last().searchParams.has('acao'), `${r.path} ${r.history}/${hist} ${last().search}`)
  const acao = r.selects.find((s) => s.label === 'Ação')
  same('a Ação aparece com as ações de Tag', acao?.options, ['', 'tag.criada', 'tag.editada', 'tag.arquivada', 'tag.reativada', 'tag.apagada'])
  await choose('Ação', 'tag.arquivada')
  r = await waitCards(1)
  check('Ação na URL e no pedido', r.path === '/atividade?tipo=tag&acao=tag.arquivada' && last().searchParams.get('acao') === 'tag.arquivada', `${r.path} ${last().search}`)
  await choose('Tipo', 'obra')
  r = await waitCards(40)
  check('trocar o Tipo limpa a Ação', r.path === '/atividade?tipo=obra' && !last().searchParams.has('acao'), `${r.path} ${last().search}`)
  same('as ações passam a ser as de Obra', r.selects.find((s) => s.label === 'Ação')?.options, ['', 'obra.criada', 'obra.editada', 'obra.apagada'])
  await choose('Tipo', 'acesso')
  r = await waitCards(1)
  check('Tipo "Acessos" na URL e no pedido', r.path === '/atividade?tipo=acesso' && last().searchParams.get('entidade') === 'acesso', `${r.path} ${last().search}`)
  same('a Ação de Acessos: as 3 ações', r.selects.find((s) => s.label === 'Ação')?.options, ['', 'acesso.aberto', 'acesso.encerrado', 'acesso.recusado'])
  await choose('Tipo', '')
  r = await waitCards(first.groups.length)
  check('"Todos" tira o filtro e a Ação some', r.path === '/atividade' && r.selects.length === 1 && !last().searchParams.has('entidade'), `${r.path} ${r.selects.length}`)
  await page.goto(`${APP}/atividade?tipo=xpto&acao=tag.criada`, { waitUntil: 'networkidle0' })
  r = await waitCards(first.groups.length)
  check('URL inválida: ignorada (pedido sem filtro, Tipo "Todos")', !last().searchParams.has('entidade') && !last().searchParams.has('acao') && r.selects[0].value === '' && r.selects.length === 1, last().search)
  await page.goto(`${APP}/atividade?tipo=obra&acao=tag.criada`, { waitUntil: 'networkidle0' })
  await waitCards(40)
  check('ação de outro tipo: ignorada, o tipo fica', last().searchParams.get('entidade') === 'obra' && !last().searchParams.has('acao'), last().search)

  // 5. Vazios
  mode = 'vazio'
  const empty = async (path) => { await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' }); await pause(150); return (await read()).text }
  check('vazio sem filtro', (await empty('/atividade')).includes('Nada registrado ainda.'))
  check('vazio com tipo', (await empty('/atividade?tipo=tag')).includes('Nenhuma alteração em Tags.'))
  check('vazio de Acessos', (await empty('/atividade?tipo=acesso')).includes('Nenhum acesso registrado.'))
  check('vazio com ação', (await empty('/atividade?tipo=tag&acao=tag.arquivada')).includes('Nenhum evento «Tag arquivada».'))
  check('vazio: sem "Carregar mais" nem "Isso é tudo."', !(await read()).text.includes('Isso é tudo.') && !(await read()).buttons.includes('Carregar mais'))

  // 6. Falha e "Tentar de novo"
  mode = 'falha'
  await page.goto(`${APP}/atividade`, { waitUntil: 'networkidle0' })
  await pause(150)
  r = await read()
  check('falha: aviso e "Tentar de novo"', r.alert === 'Não foi possível carregar a atividade. Tentar de novo' && r.cards === 0, String(r.alert))
  mode = 'dados'
  const before6 = requests.length
  await click('Tentar de novo')
  r = await waitCards(first.groups.length)
  check('"Tentar de novo" pede de novo e mostra a lista', requests.length === before6 + 1 && r.cards === first.groups.length && r.alert === null, `${requests.length - before6} ${r.cards}`)

  // 7. Falha do "Carregar mais"
  mode = 'falhaMais'
  await click('Carregar mais')
  await pause(300)
  r = await read()
  check('falha do "Carregar mais": a lista fica, aviso e "Tentar de novo"', r.cards === first.groups.length && r.alert === 'Não foi possível carregar mais.' && r.buttons.includes('Tentar de novo'), `${r.cards} ${r.alert} ${r.buttons}`)
  mode = 'dados'
  await click('Tentar de novo')
  r = await waitCards(ALL.length)
  check('"Tentar de novo" acrescenta a página', r.cards === ALL.length && r.alert === null, `${r.cards}`)

  // 8. Carregando
  mode = 'segurar'
  await page.goto(`${APP}/atividade`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('Atividade'))
  check('"Carregando…" enquanto a resposta não chega', (await read()).text.includes('Carregando…'))
  r = await waitCards(first.groups.length)
  check('depois, a lista', r.cards === first.groups.length && !r.text.includes('Carregando…'))

  // 9. API real: os cartões são os pedidos da 1ª página da rota
  mode = null
  await page.goto(`${APP}/atividade`, { waitUntil: 'networkidle0' })
  const real = await (await apiFetch(`${API}/atividade?fuso=${encodeURIComponent(FUSO)}&limite=50`)).json()
  r = await waitCards(real.groups.length)
  check('API real: um cartão por pedido da 1ª página', real.groups.length > 0 && r.cards === real.groups.length, `${r.cards} × ${real.groups.length}`)
  check('API real: nenhum id cru nem link', !UUID.test(r.text) && !/https?:\/\//.test(r.text))
  check('nada gravado', writes.length === 0, writes.join('; '))
} catch (err) {
  check(`bateria sem erro inesperado: ${err.message}`, false)
} finally {
  await browser?.close().catch(() => {})
}

function same(name, got, want) { check(name, JSON.stringify(got) === JSON.stringify(want), `obtido ${JSON.stringify(got)}, esperado ${JSON.stringify(want)}`) }

const ok = results.filter(Boolean).length
console.log(`\n${ok} de ${results.length}`)
process.exitCode = ok === results.length && ok > 0 ? 0 : 1
