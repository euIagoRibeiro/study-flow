// Área de toque dos chips do FilterChips (commit A0), nas 5 telas que os usam, em 5 larguras (320 a 1280), janela real
// (com a barra de rolagem clássica). Os chips têm 36 px visíveis; o alvo de toque tem que ter 44 px, só na vertical
// (4 px acima e 4 abaixo), sem mudar nenhum pixel visível. Confere, para CADA chip:
//  - o desenho continua com 36 px de altura;
//  - dentro dos 44 px (elementFromPoint a 3 px acima do topo e abaixo da base, em 3 posições horizontais e no meio) o
//    elemento é o próprio chip, e fora (a 5 px) não é (o alvo é inteiro: a ±4 px, e a medição tem 1 px de folga pro arredondamento do navegador);
//  - na horizontal NÃO há extensão (1 px à esquerda da borda e à direita não é o chip: o vão de 6 px entre chips é vão);
// e para cada grupo:
//  - o rolável não ganha rolagem vertical (a área extra cabe no respiro do anel de foco);
//  - EXCEÇÃO: na Lista o seletor "Frequência" tem o próprio alvo de 44 px, a 6 px dos chips: os dois alvos invisíveis se tocam e os
//    2 últimos px de baixo do chip ficam com o seletor (o chip fica com 42 px ali; ninguém fica sem alvo). Medido, não escondido;
//  - nenhum elemento interativo vizinho (a até 12 px do grupo) tem ponto de toque que caia num chip do grupo.
// "Bateria que não acha o que medir tem que falhar": cada tela precisa trazer seu grupo, com chips, e os vizinhos achados
// somam pelo menos 3.
// Controles pequenos (F3), achados pelo conteúdo, nas mesmas larguras: "Mostrar arquivadas" (Lista e Tags), logo, abas do topo
// (≥ 640), "gerenciar tags", "N sessões", "N exercícios" e o link do registro (Histórico; contagens pela API), nomes de contexto
// do Tempo, "Fechar" do contexto e "Tentar de novo" das medidas (falha injetada), "N arquivado(s)", o ▸ do nome da tag e os ⋯ da
// tag e da seleção (Tags), também em 360; no Histórico, os controles de cada cartão num grupo próprio, com 12 px entre as linhas
// quando ele quebra (em 320 tem que haver algum). Para cada
// um: o desenho com a altura de antes, o alvo de 44 a 46 px (elementFromPoint no centro e a 3 px das pontas), largura de toque
// ≥ 44 e nenhuma área (retângulo ∪ ::after) cruzando a de outro alvo (sem a barra fixa); a altura da página é a mesma com e sem
// as áreas; falha se a contagem não bate. Nada é gravado (só GET; a falha das medidas é injetada).
// Uso: node --env-file=backend/.env tests/layout/chips-alvo.mjs
import { API, APP, CHROME } from '../config.mjs'
import { apiFetch, launch } from '../sessao.mjs'

let ok = 0
let bad = 0
const check = (cond, msg) => { cond ? ok++ : bad++; if (!cond) console.log('FALHOU', msg) }

const screens = [
  ['Lista', '/', 'Contexto'],
  ['Executar', '/executar', 'Frequência'],
  ['Histórico', '/historico', 'Período'],
  ['Painel', '/painel', 'Período'],
  ['Obras', '/tags', 'Filtrar obras por status'],
]
// CA_SO_F3=1: só os controles pequenos, em 320, 360 e 1280 (para as mutações da F3)
const ONLY_F3 = process.env.CA_SO_F3 === '1'
const widths = ONLY_F3 ? [320, 1280] : [320, 375, 414, 768, 1280]
// Os controles pequenos também em 360: é onde os cartões do Histórico quebram de outro jeito que em 320
const smallWidths = ONLY_F3 ? [320, 360, 1280] : [320, 360, 375, 414, 768, 1280]

// Roda na página: mede o grupo inteiro, chip por chip
const measureGroup = (label) => page => page.evaluate(async (label) => {
  const group = [...document.querySelectorAll('[role="group"]')].find((g) => g.getAttribute('aria-label') === label)
  if (!group) return null
  const chips = [...group.querySelectorAll('button[aria-pressed]')]
  const isInteractive = (el) => el.matches('button, a[href], select, input, textarea, [role="button"], summary')
  const hitChip = (x, y) => document.elementFromPoint(x, y)?.closest('button[aria-pressed]') ?? null
  // Respiro à esquerda do rolável antes de qualquer rolagem: sem o botão do A1 (todas as telas menos o Histórico) é o de sempre (16 px no celular, 4 no desktop)
  const padLeft = parseFloat(getComputedStyle(group).paddingLeft)
  const result = { group: true, scrollerOverflowY: group.scrollHeight - group.clientHeight, chips: [], neighbors: 0, neighborHits: [], padLeft, leadingWrap: group.parentElement?.classList.contains('min-w-0') === true }

  // Vizinhos: interativos fora do grupo a até 12 px dele, na vertical e na horizontal (A1: o ícone do Calendário fica ao lado, a 6 px)
  group.scrollIntoView({ block: 'center', inline: 'nearest' })
  const g = group.getBoundingClientRect()
  const near = [...document.querySelectorAll('button, a[href], select, input, textarea, [role="button"], summary')]
    .filter((el) => !group.contains(el) && isInteractive(el))
    .filter((el) => {
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && r.bottom > g.top - 12 && r.top < g.bottom + 12 && r.right > g.left - 12 && r.left < g.right + 12
    })
  result.neighbors = near.length

  for (const chip of chips) {
    chip.scrollIntoView({ block: 'center', inline: 'center' })
    // As setas de rolagem somem/aparecem num estado do React depois do scroll: esperar assentar, senão a seta (que cobre a ponta) mascara o chip
    await new Promise((done) => setTimeout(done, 150))
    const r = chip.getBoundingClientRect()
    const x = (f) => r.left + r.width * f
    const inside = [] // pontos que TÊM que ser o chip (o miolo e 1 px de alvo extra)
    const edge = [] // as pontas do alvo de 44 px (3 px além do desenho)
    const outside = [] // pontos que NÃO podem ser o chip
    for (const dx of [3, r.width / 2, r.width - 3]) {
      inside.push([r.left + dx, r.top + r.height / 2], [r.left + dx, r.top - 1], [r.left + dx, r.bottom + 1])
      edge.push([r.left + dx, r.top - 3], [r.left + dx, r.bottom + 3])
      outside.push([r.left + dx, r.top - 5], [r.left + dx, r.bottom + 5])
    }
    const who = (px, py) => {
      const e = document.elementFromPoint(px, py)
      if (!e) return 'nada'
      const owner = e.closest('select, button, a[href], input, textarea, summary, [role="button"]')
      return owner ? `${owner.tagName.toLowerCase()}[${owner.getAttribute('aria-label') ?? owner.textContent.trim().slice(0, 20)}]` : `${e.tagName.toLowerCase()} (sem alvo)`
    }
    outside.push([r.left - 1, r.top + r.height / 2], [r.right + 1, r.top + r.height / 2])
    result.chips.push({
      text: chip.textContent.trim(),
      height: r.height,
      missInside: inside.filter(([px, py]) => hitChip(px, py) !== chip).length,
      hitOutside: outside.filter(([px, py]) => hitChip(px, py) === chip).length,
      firstMiss: inside.find(([px, py]) => hitChip(px, py) !== chip) ?? null,
      // Ponta do alvo tomada por OUTRO controle (dois alvos invisíveis disputando o mesmo vão: ninguém fica sem alvo)
      // ou por área sem alvo (aí o chip tem menos de 44 px de verdade)
      edgeMiss: edge.filter(([px, py]) => hitChip(px, py) !== chip).map(([px, py]) => ({ side: py < r.top ? 'cima' : 'baixo', by: who(px, py) })),
      x: x(0),
    })
  }

  // Cada ponto de toque de cada vizinho (3 x 3, a 1 px das bordas) não pode cair num chip do grupo
  for (const el of near) {
    el.scrollIntoView({ block: 'center', inline: 'nearest' })
    const r = el.getBoundingClientRect()
    for (const fx of [0, 0.5, 1]) {
      for (const fy of [0, 0.5, 1]) {
        const px = Math.min(Math.max(r.left + r.width * fx, r.left + 1), r.right - 1)
        const py = Math.min(Math.max(r.top + r.height * fy, r.top + 1), r.bottom - 1)
        const top = document.elementFromPoint(px, py)
        const chip = top?.closest('button[aria-pressed]')
        if (chip && chips.includes(chip)) {
          result.neighborHits.push(`${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent).trim().slice(0, 30)}" em (${px.toFixed(1)}, ${py.toFixed(1)})`)
        }
      }
    }
  }
  return result
}, label)

// ---------- F3: os controles pequenos de cada tela, achados pelo conteúdo (desenho, quantos e as pontas do alvo de 44 px)
const SMALL = [
  { screen: 'Lista', path: '/', controls: [
    { name: '"Mostrar arquivadas"', height: 20, count: 1, find: { sel: 'label', text: '^Mostrar arquivadas$' } },
    { name: 'logo', height: 26, count: 1, find: { sel: 'header h1 a', text: '^StudyFlow$' } },
    { name: 'abas do topo', height: 40, count: 4, desktop: true, find: { sel: 'nav[aria-label="Principal"] a', text: '.' } },
  ] },
  { screen: 'Registrar', path: '/executar?tarefa=5eed0000-0000-4000-8000-000000000009', controls: [
    { name: '"gerenciar tags"', height: 18, count: 1, find: { sel: 'a', text: '^gerenciar tags$' } },
  ] },
  { screen: 'Histórico', path: '/historico', controls: [
    { name: '"N sessões"', height: 32, count: 'sessions', find: { sel: 'main article button', text: '^\\d+ sess(ão|ões)$' } },
    { name: '"N exercícios"', height: 32, count: 'workouts', find: { sel: 'main article button', text: '^\\d+ exercícios?$' } },
    { name: 'link do registro', height: 32, count: 'links', find: { sel: 'main article a[data-record-link]', text: '.' } },
  ] },
  // O Painel no ANO com mais sessões do seed (nunca a semana de hoje: numa segunda ela só tem o dia de hoje). A contagem vem das
  // respostas do tempo-por-contexto que a própria página recebeu (o período e o anterior: a tabela mostra a união)
  { screen: 'Painel', path: 'painelAno', contexts: true, controls: [
    { name: 'nome do contexto (Tempo)', height: 32, count: 'contexts', find: { sel: 'main table button', text: '.', notClass: 'min-h-11' } },
  ] },
  { screen: 'Painel contexto', path: 'painelAno', before: () => document.querySelector('main table button')?.click(), controls: [
    { name: '"Fechar" do contexto', height: 32, count: 1, find: { sel: 'main section button', text: '^Fechar$' } },
  ] },
  { screen: 'Painel sem medidas', path: '/painel', failMeasures: true, controls: [
    { name: '"Tentar de novo" das medidas', height: 32, count: 1, find: { sel: 'main p[role="alert"] button', text: '^Tentar de novo$' } },
  ] },
  { screen: 'Tags', path: '/tags', controls: [
    { name: '"Mostrar arquivadas"', height: 20, count: 1, find: { sel: 'label', text: '^Mostrar arquivadas$' } },
    { name: '"N arquivado(s)"', height: 32, count: 1, find: { sel: 'main button', text: '^\\d+ arquivados?$' } },
    // inset 8: o canto arredondado (rounded-texto, 8 px) conta no elementFromPoint; a 3 px da borda o arco come 1 px em cima e embaixo
    { name: '▸ do nome da tag', height: 44, count: 3, atLeast: true, find: { sel: 'main button[aria-label^="Subtags de"]', text: '.', inset: 8 } },
    // A linha "Seleção:" logo abaixo subia 6 px (-mt-1.5) e o ⋯ dela cobria o pé do ⋯ da tag. inset 12: o canto arredondado (12 px)
    // conta no elementFromPoint; a 3 px da borda o arco já come ~4 px em cima e embaixo
    { name: '⋯ da tag', height: 44, count: 3, atLeast: true, find: { sel: 'main button[aria-label^="Mais ações de "]', text: '', inset: 12 } },
    // 7 = as 6 linhas "Seleção:" das tags + a global (Natureza, no bloco das seleções gerais)
    { name: '⋯ da seleção', height: 44, count: 7, find: { sel: 'main button[aria-label^="Mais ações da seleção "]', text: '', inset: 12 } },
  ] },
]
let failMeasures = false
// Contagens pelo que a API devolve (registros concluídos com sessão, com treino e com link http/https com domínio)
async function smallCounts() {
  const executions = (await (await apiFetch(`${API}/executions`)).json()).filter((e) => e.completedAt !== null)
  const entries = await (await apiFetch(`${API}/time-entries`)).json()
  const withEntries = new Set(entries.map((t) => t.taskExecutionId))
  const host = (url) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) && u.hostname.includes('.') } catch { return false } }
  // O ano com mais sessões, no fuso do aparelho (o mesmo do Chrome de teste); empate: o mais recente
  const perYear = new Map()
  for (const t of entries) { const y = new Date(t.startedAt).getFullYear(); perYear.set(y, (perYear.get(y) ?? 0) + 1) }
  const year = [...perYear].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? new Date().getFullYear()
  return {
    painelAno: `/painel?periodo=ano&inicio=${year}-01-01`,
    sessions: executions.filter((e) => withEntries.has(e.id)).length,
    workouts: executions.filter((e) => Array.isArray(e.workout) && e.workout.length > 0).length,
    links: executions.filter((e) => e.linkUrl && host(e.linkUrl)).length,
  }
}
// Roda na página: para cada controle achado, o desenho, a área de toque (elementFromPoint, na vertical pelo centro e a 3 px das
// pontas, na horizontal pelo meio) e as áreas de outros alvos que ela cruza (retângulo ∪ ::after; sem os fixos, os aria-hidden e
// quem contém o outro)
async function measureSmall(find) {
  const re = new RegExp(find.text)
  const els = [...document.querySelectorAll(find.sel)].filter((el) => re.test(el.textContent.trim()) && (!find.notClass || !el.classList.contains(find.notClass)) && el.getBoundingClientRect().height > 0)
  const fixed = (el) => { for (let a = el; a; a = a.parentElement) if (getComputedStyle(a).position === 'fixed') return true; return false }
  const box = (el) => {
    const r = el.getBoundingClientRect(); let { top, bottom, left, right } = r
    const a = getComputedStyle(el, '::after')
    if (a.content !== 'none' && a.position === 'absolute' && a.display !== 'none') {
      const v = (s) => parseFloat(s)
      if (!isNaN(v(a.top))) top = Math.min(top, r.top + v(a.top)); if (!isNaN(v(a.bottom))) bottom = Math.max(bottom, r.bottom - v(a.bottom))
      if (!isNaN(v(a.left))) left = Math.min(left, r.left + v(a.left)); if (!isNaN(v(a.right))) right = Math.max(right, r.right - v(a.right))
    }
    return { top: top + scrollY, bottom: bottom + scrollY, left, right }
  }
  const targets = [...document.querySelectorAll('a[href], button, select, input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, summary, label')]
    .filter((el) => el.getBoundingClientRect().height > 0 && !fixed(el) && !el.closest('[aria-hidden="true"]') && (el.tagName !== 'LABEL' || el.querySelector('input, select, textarea')) && !(el.closest('label') && el.tagName !== 'LABEL'))
  const out = []
  for (const el of els) {
    el.scrollIntoView({ block: 'center', inline: 'nearest' })
    await new Promise((r) => requestAnimationFrame(r))
    const r = el.getBoundingClientRect()
    const mine = (x, y) => { const h = document.elementFromPoint(x, y); return !!h && (h === el || el.contains(h)) }
    const vertical = (x) => { let top = null; let bottom = null; for (let y = Math.floor(r.top) - 30; y <= Math.ceil(r.bottom) + 30; y++) if (mine(x, y)) { top ??= y; bottom = y } return top === null ? 0 : bottom - top + 1 }
    let left = null; let right = null
    for (let x = Math.floor(r.left) - 20; x <= Math.ceil(r.right) + 20; x++) if (mine(x, r.top + r.height / 2)) { left ??= x; right = x }
    const mb = box(el)
    const overlaps = targets.filter((o) => o !== el && !o.contains(el) && !el.contains(o)).filter((o) => {
      const ob = box(o)
      return Math.min(mb.right, ob.right) - Math.max(mb.left, ob.left) > 0.5 && Math.min(mb.bottom, ob.bottom) - Math.max(mb.top, ob.top) > 0.5
    }).map((o) => (o.getAttribute('aria-label') || o.textContent).trim().replace(/\s+/g, ' ').slice(0, 30))
    out.push({ height: Math.round(r.height * 10) / 10, width: r.width, hitH: Math.min(vertical(r.left + (find.inset ?? 3)), vertical(r.left + r.width / 2), vertical(r.right - (find.inset ?? 3))), hitW: left === null ? 0 : right - left + 1, overlaps })
  }
  return out
}

let browser
let neighborsTotal = 0
let sharedPoints = 0
try {
  browser = await launch({ executablePath: CHROME, ignoreDefaultArgs: ['--hide-scrollbars'] })
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  for (const width of ONLY_F3 ? [] : widths) {
    await page.setViewport({ width, height: 900 })
    for (const [name, path, label] of screens) {
      const t = `${name} ${width}`
      await page.goto(`${APP}${path}`, { waitUntil: 'networkidle0' })
      await page.waitForFunction((l) => [...document.querySelectorAll('[role="group"]')].some((g) => g.getAttribute('aria-label') === l && g.querySelector('button[aria-pressed]')), {}, label)
      const m = await measureGroup(label)(page)
      check(m?.group === true, `${t}: grupo "${label}" não achado`)
      if (!m) continue
      if (name !== 'Histórico') check(m.padLeft === (width < 640 ? 16 : 4), `${t}: o grupo "${label}" mudou de respiro à esquerda (${m.padLeft}px): a mudança do A1 não pode alterar telas sem o botão`)
      if (name !== 'Histórico') check(m.leadingWrap === false, `${t}: o grupo "${label}" ganhou o embrulho do botão à esquerda: sem o botão o DOM tem que ser o de antes`)
      check(m.chips.length >= 3, `${t}: só ${m.chips.length} chips no grupo "${label}"`)
      check(m.scrollerOverflowY <= 0.5, `${t}: o rolável ganhou rolagem vertical (${m.scrollerOverflowY}px)`)
      neighborsTotal += m.neighbors
      check(m.neighborHits.length === 0, `${t}: ponto de toque de vizinho cai num chip (${m.neighborHits.slice(0, 2).join('; ')})`)
      for (const c of m.chips) {
        check(Math.abs(c.height - 36) < 0.1, `${t}: chip "${c.text}" com ${c.height}px de altura visível (esperado 36)`)
        check(c.missInside === 0, `${t}: chip "${c.text}": ${c.missInside} ponto(s) do miolo ou do 1º px extra não são o chip (primeiro: ${JSON.stringify(c.firstMiss)})`)
        // As pontas (3 px além do desenho) têm que ser o chip. ÚNICA exceção, documentada: na Lista o seletor "Frequência"
        // (alvo de 44 px dele, a 6 px dos chips) fica com os 2 últimos px de baixo; o chip fica com 42 px ali
        const shared = c.edgeMiss.filter((e) => name === 'Lista' && e.side === 'baixo' && e.by === 'select[Frequência]')
        sharedPoints += shared.length
        const lost = c.edgeMiss.filter((e) => !shared.includes(e))
        check(lost.length === 0, `${t}: chip "${c.text}": pontas do alvo de 44 px perdidas (${JSON.stringify(lost[0])})`)
        check(c.hitOutside === 0, `${t}: chip "${c.text}": ${c.hitOutside} ponto(s) fora dos 44 px × largura são o chip`)
      }
      if (width === 320) console.log(`  ${t}: ${m.chips.length} chips, ${m.neighbors} vizinho(s)`)
    }
  }
  if (!ONLY_F3) check(sharedPoints > 0, 'a exceção da Lista (seletor Frequência) não apareceu: se sumiu, tirar a exceção do teste')
  if (!ONLY_F3) check(neighborsTotal >= 3, `vizinhos achados no total: ${neighborsTotal} (esperado pelo menos 3: sem eles a checagem de invasão é vazia)`)

  // ---------- Controles pequenos (F3): área de toque de 44 px sem mudar o desenho
  const expected = await smallCounts()
  await page.setRequestInterception(true)
  // Cache desligado: período já fechado tem resposta fixa, e na revisita o Chrome revalidaria e receberia 304 (sem corpo para contar)
  await page.setCacheEnabled(false)
  // Só a falha das medidas do Painel é injetada (para o "Tentar de novo"); escrita nenhuma sai
  // TODA resposta do tempo-por-contexto que a página recebe, com o status (só nas telas com contexts: true)
  let contextBodies = []
  page.on('response', (res) => {
    if (new URL(res.url()).pathname === '/api/dashboard/tempo-por-contexto') contextBodies.push(res.json().then((body) => ({ status: res.status(), body }), () => ({ status: res.status(), body: null })))
  })
  page.on('request', (req) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method())) return req.abort()
    if (failMeasures && new URL(req.url()).pathname === '/api/dashboard/medidas-por-contexto') return req.respond({ status: 500, contentType: 'application/json', body: '{"error":"falha injetada"}' })
    req.continue()
  })
  for (const width of smallWidths) {
    await page.setViewport({ width, height: 900 })
    for (const s of SMALL) {
      const t = `${s.screen} ${width}`
      failMeasures = s.failMeasures === true
      contextBodies = []
      await page.goto(`${APP}${expected[s.path] ?? s.path}`, { waitUntil: 'networkidle0' })
      if (s.contexts) {
        const got = await Promise.all(contextBodies)
        const bodies = got.map((r) => (r.status === 200 ? r.body : null))
        const ids = new Set(bodies.flatMap((b) => (b?.items ?? []).map((item) => item.tagId)).filter(Boolean))
        check(got.length >= 2 && bodies.every(Boolean), `${s.screen} ${width}: respostas do tempo-por-contexto: ${got.length}, status ${got.map((r) => r.status).join(',') || 'nenhum'}, lidas ${bodies.filter(Boolean).length} (esperado pelo menos 2, o período e o anterior, todas 200 e legíveis)`)
        check(ids.size >= 3, `${s.screen} ${width}: contextos pela API no período ${expected[s.path]}: ${ids.size} (esperado pelo menos 3: sem eles a checagem fica rasa)`)
        expected.contexts = ids.size
      }
      if (s.before) await page.evaluate(s.before)
      await new Promise((done) => setTimeout(done, 300))
      for (const c of s.controls) {
        if (c.desktop && width < 640) continue
        const m = await page.evaluate(measureSmall, c.find)
        const count = typeof c.count === 'string' ? expected[c.count] : c.count
        const ok = c.atLeast ? m.length >= count : m.length === count
        check(ok, `${t}: ${c.name}: ${m.length} achado(s), esperado ${c.atLeast ? 'pelo menos ' : ''}${count}`)
        for (const [i, x] of m.entries()) {
          const who = `${t}: ${c.name}${m.length > 1 ? ` nº ${i + 1}` : ''}`
          check(Math.abs(x.height - c.height) <= 0.6, `${who}: desenho com ${x.height} px de altura (esperado ${c.height}: o desenho não muda)`)
          check(x.hitH >= 44 && x.hitH <= 46, `${who}: alvo com ${x.hitH} px de altura (esperado 44 a 46)`)
          check(x.hitW >= Math.min(44, x.width - 1), `${who}: alvo com ${x.hitW} px de largura`)
          check(x.overlaps.length === 0, `${who}: a área de toque invade a de ${x.overlaps.slice(0, 2).join(' e ')}`)
        }
      }
      // Histórico: "N exercícios", "N sessões" e o link de cada cartão num grupo só deles; quebrando, 12 px entre as linhas do
      // grupo (6 + 6 das áreas de toque: encostam sem se cruzar). Em 320 o seed tem cartões com o grupo em duas linhas
      if (s.screen === 'Histórico') {
        const g = await page.evaluate(() => [...document.querySelectorAll('main article')].map((a) => {
          const ctr = [...a.querySelectorAll('button, a[data-record-link]')].filter((el) => el.matches('a[data-record-link]') || /^\d+ (sess(ão|ões)|exercícios?)$/.test(el.textContent.trim()))
          if (!ctr.length) return null
          const parent = ctr[0].parentElement
          const lines = [...new Set(ctr.map((c) => Math.round(c.getBoundingClientRect().top * 10) / 10))].sort((p, q) => p - q)
          const gaps = []
          for (let i = 1; i < lines.length; i++) {
            const above = ctr.filter((c) => Math.round(c.getBoundingClientRect().top * 10) / 10 === lines[i - 1])
            gaps.push(Math.round((lines[i] - Math.max(...above.map((c) => c.getBoundingClientRect().bottom))) * 10) / 10)
          }
          return { own: ctr.every((c) => c.parentElement === parent) && parent.children.length === ctr.length, lines: lines.length, gaps }
        }).filter(Boolean))
        check(g.length > 0, `${t}: nenhum cartão com "N sessões", "N exercícios" ou link`)
        check(g.every((x) => x.own), `${t}: ${g.filter((x) => !x.own).length} cartão(ões) sem o grupo próprio dos controles`)
        const wrapped = g.filter((x) => x.lines > 1)
        for (const x of wrapped) check(x.gaps.every((v) => v >= 11.5), `${t}: grupo em ${x.lines} linhas com vão de ${x.gaps.join(', ')} px (esperado 12)`)
        if (width === 320) check(wrapped.length >= 1, `${t}: nenhum cartão com o grupo em duas linhas (o seed tem: sem ele a checagem do vão é vazia)`)
        if (width <= 360) console.log(`  ${t}: ${g.length} cartões com controles, ${wrapped.length} com o grupo em duas linhas`)
      }
      // A área invisível não muda a altura da página: com e sem ela, a mesma
      const heights = await page.evaluate(async () => {
        const a = document.documentElement.scrollHeight
        const style = document.createElement('style'); style.textContent = '*::after{display:none!important}'; document.head.append(style)
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        const b = document.documentElement.scrollHeight; style.remove()
        return [a, b]
      })
      check(heights[0] === heights[1], `${t}: a altura da página muda com as áreas de toque (${heights.join(' × ')})`)
    }
  }
  failMeasures = false
} finally {
  await browser?.close().catch(() => {})
}
console.log(`\n${ok} de ${ok + bad}`)
process.exitCode = bad === 0 && ok > 0 ? 0 : 1
