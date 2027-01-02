// Unidade: o texto da Atividade (frontend/src/activityText.ts, módulo sem import de valor). Os 53 títulos contra as listas da API,
// ação e entidade desconhecidas, nome, cascata, cada campo do "o que mudou", ids pelo catálogo ("(removido)"), nenhum id nem link
// cru, campo desconhecido só contado, resumo, dia e hora locais, dias juntados entre páginas e os filtros da URL.
// Sem banco, API, seed nem navegador. Uso (raiz de tests/): node unidade/atividade-texto.mjs
import {
  ACTION_TITLES,
  ENTITIES,
  actionOptions,
  cascadeNote,
  dayBlocks,
  dayLabel,
  emptyText,
  eventLines,
  eventName,
  eventTitle,
  localDay,
  readFilters,
  timeLabel,
} from '../../frontend/src/activityText.ts'
import { formatDayLabel } from '../../frontend/src/dates.ts'
import { ACTIONS, ENTITIES as API_ENTITIES } from '../../backend/src/activity.js'

const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), `obtido ${JSON.stringify(got)}, esperado ${JSON.stringify(want)}`)
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

// Catálogo inventado; ids em formato de uuid para a checagem de "nenhum id cru" valer
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const T = { root: id(1), mat: id(2), alg: id(3), fis: id(4), gone: id(99) }
const catalog = {
  tasks: [{ id: id(10), title: 'Estudar' }],
  tags: [
    { id: T.root, name: 'Vestibular', parentId: null },
    { id: T.mat, name: 'Matemática', parentId: T.root },
    { id: T.alg, name: 'Álgebra', parentId: T.mat },
    { id: T.fis, name: 'Física', parentId: T.root },
  ],
  works: [{ id: id(20), title: 'Dune' }],
  measures: [{ id: id(30), name: 'questões', singular: 'questão', kinds: [{ id: id(31), name: 'acertos' }, { id: id(32), name: 'erros' }] }],
  selections: [{ id: id(40), name: 'Natureza', options: [{ id: id(41), name: 'estudo' }, { id: id(42), name: 'prática' }] }],
  exercises: [{ id: id(50), name: 'Supino' }, { id: id(51), name: 'Remada' }, { id: id(52), name: 'Agachamento' }, { id: id(53), name: 'Prancha' }],
}
const now = new Date(2026, 11, 31, 15, 0)
const today = localDay(now.toISOString())
const ev = (action, before, after, extra = {}) => ({ id: 1, action, entity: action.split('.')[0], entityId: id(900), executionId: null, before, after, ...extra })
const lines = (e, day = today) => eventLines(e, catalog, now, day)
const allText = (e, day) => [eventTitle(e), eventName(e), ...lines(e, day)].join('\n')

// Títulos: as 53 ações da API, cada uma com o texto do plano
const WANT = {
  'tarefa.criada': 'Tarefa criada', 'tarefa.editada': 'Tarefa editada', 'tarefa.arquivada': 'Tarefa arquivada', 'tarefa.reativada': 'Tarefa reativada',
  'tag.criada': 'Tag criada', 'tag.editada': 'Tag editada', 'tag.arquivada': 'Tag arquivada', 'tag.reativada': 'Tag reativada', 'tag.apagada': 'Tag apagada',
  'exercicio.criado': 'Exercício criado', 'exercicio.editado': 'Exercício editado', 'exercicio.arquivado': 'Exercício arquivado', 'exercicio.reativado': 'Exercício reativado', 'exercicio.apagado': 'Exercício apagado',
  'medida.criada': 'Medida criada', 'medida.editada': 'Medida editada', 'medida.arquivada': 'Medida arquivada', 'medida.reativada': 'Medida reativada', 'medida.apagada': 'Medida apagada',
  'tipo_medida.criado': 'Tipo de medida criado', 'tipo_medida.editado': 'Tipo de medida editado', 'tipo_medida.arquivado': 'Tipo de medida arquivado', 'tipo_medida.reativado': 'Tipo de medida reativado', 'tipo_medida.apagado': 'Tipo de medida apagado',
  'selecao.criada': 'Seleção criada', 'selecao.editada': 'Seleção editada', 'selecao.arquivada': 'Seleção arquivada', 'selecao.reativada': 'Seleção reativada', 'selecao.apagada': 'Seleção apagada',
  'opcao.criada': 'Opção criada', 'opcao.editada': 'Opção editada', 'opcao.arquivada': 'Opção arquivada', 'opcao.reativada': 'Opção reativada', 'opcao.apagada': 'Opção apagada',
  'obra.criada': 'Obra criada', 'obra.editada': 'Obra editada', 'obra.apagada': 'Obra apagada',
  'registro.criado': 'Registro criado', 'registro.iniciado': 'Cronômetro iniciado', 'registro.finalizado': 'Registro finalizado',
  'registro.reaberto': 'Finalização desfeita', 'registro.editado': 'Registro editado', 'registro.treino_salvo': 'Treino salvo',
  'sessao.iniciada': 'Sessão iniciada', 'sessao.pausada': 'Sessão pausada', 'sessao.reaberta': 'Sessão reaberta', 'sessao.editada': 'Horário da sessão editado',
  'sessao.nota_editada': 'Nota da sessão editada', 'sessao.selecoes_editadas': 'Seleções da sessão editadas', 'sessao.excluida': 'Sessão excluída',
  'acesso.aberto': 'Entrada no app', 'acesso.encerrado': 'Saída do app', 'acesso.recusado': 'Senha errada',
}
same('as ações da tela são as 53 da API, na mesma ordem', Object.keys(ACTION_TITLES), ACTIONS)
same('as entidades da tela são as 11 da API', ENTITIES, API_ENTITIES)
check('53 títulos', ACTIONS.length === 53 && Object.keys(WANT).length === 53, `${ACTIONS.length}`)
const wrong = ACTIONS.filter((a) => eventTitle(ev(a, null, { name: 'x' })) !== WANT[a])
same('cada ação com o título do plano', wrong, [])
same('ação desconhecida de entidade conhecida', eventTitle(ev('tag.fundida', null, {})), 'Tag: alteração')
same('entidade desconhecida', eventTitle({ ...ev('usuario.entrou', null, {}), entity: 'usuario' }), 'Alteração')
same('ação desconhecida de acesso', eventTitle(ev('acesso.trancou', null, {})), 'Acesso: alteração')
same('acesso não tem linha de nome (nem "(sem nome)"), nas 3 ações', ['acesso.aberto', 'acesso.encerrado', 'acesso.recusado'].map((a) => eventName(ev(a, null, { expiresAt: now.toISOString() }))), [null, null, null])
same('nome de propriedade do Object não vira título', eventTitle({ ...ev('tag.constructor', null, {}), entity: 'constructor' }), 'Alteração')

// A sessão iniciada tem título único, com ou sem registro.iniciado no mesmo pedido ou no anterior (o Iniciar faz dois pedidos)
const started = ev('sessao.iniciada', null, { label: 'Estudar', startedAt: now.toISOString() }, { id: 7, executionId: id(900) })
const opened = ev('registro.iniciado', null, { label: 'Estudar' }, { id: 6, entityId: id(900), executionId: id(900) })
same('1ª sessão (registro.iniciado no pedido anterior): "Sessão iniciada"', eventTitle(started), 'Sessão iniciada')
same('sessão no mesmo pedido do registro.iniciado: "Sessão iniciada"', [opened, started].map(eventTitle), ['Cronômetro iniciado', 'Sessão iniciada'])
same('Retomar (sem registro.iniciado por perto): "Sessão iniciada"', eventTitle({ ...started, id: 30 }), 'Sessão iniciada')

// Nome
same('nome pelo rótulo gravado', eventName(ev('tag.editada', { name: 'A' }, { name: 'B', label: 'B' })), 'B')
same('ao criar, o nome do próprio lado', eventName(ev('tag.criada', null, { name: 'Nova', level: 1 })), 'Nova')
same('ao apagar, o título do lado de antes', eventName(ev('obra.apagada', { title: 'Dune' }, null)), 'Dune')
same('sem nome', eventName(ev('tag.editada', { active: true }, { active: false })), '(sem nome)')
same('nome só de espaços conta como sem nome', eventName(ev('tag.criada', null, { name: '  ' })), '(sem nome)')

// Cascata
const top = ev('tag.arquivada', { active: true }, { active: false, label: 'Vestibular' }, { id: 1, entityId: T.root })
const child = ev('tag.arquivada', { active: true }, { active: false, label: 'Matemática', cascadeOf: T.root }, { id: 2, entityId: T.mat })
same('cascata: junto com a de cima do mesmo pedido', cascadeNote(child, { events: [top, child] }), 'junto com Vestibular')
same('cascata sem a de cima carregada', cascadeNote(child, { events: [child] }), 'junto com outra tag')
same('sem cascata', cascadeNote(top, { events: [top, child] }), null)
same('arquivar não repete a Situação', lines(child), [])

// Campos
same('criar tarefa: frequência por extenso, sem repetir o nome nem a situação', lines(ev('tarefa.criada', null, { title: 'Ler', frequency: 'daily', active: true })), ['Frequência: Diária'])
same('editar tarefa', lines(ev('tarefa.editada', { title: 'Ler', frequency: 'none' }, { title: 'Ler mais', frequency: 'weekly', label: 'Ler mais' })), ['Título: Ler → Ler mais', 'Frequência: Sem frequência → Semanal'])
same('criar tag dentro de outra: o caminho de hoje', lines(ev('tag.criada', null, { name: 'Álgebra', parentId: T.mat, level: 3 })), ['Dentro de: Vestibular › Matemática', 'Nível: 3'])
same('criar contexto', lines(ev('tag.criada', null, { name: 'Música', level: 1 })), ['Nível: 1'])
same('apagar tag: situação e marcas', lines(ev('tag.apagada', { name: 'X', level: 1, active: false, tracksPhase: true, tracksWorkout: false }, null)), ['Situação: arquivada', 'Nível: 1', 'Usa fases: Sim', 'Usa treino: Não'])
same('editar tag: fases', lines(ev('tag.editada', { tracksPhase: false }, { tracksPhase: true, label: 'Código' })), ['Usa fases: Não → Sim'])
same('criar medida com tipos', lines(ev('medida.criada', null, { tagId: T.root, name: 'questões', singular: 'questão', allowsDecimal: false, kinds: ['acertos', 'erros'] })), ['Em: Vestibular', 'Singular: questão', 'Aceita decimal: Não', 'Tipos: acertos, erros'])
same('criar seleção global (sem tagId)', lines(ev('selecao.criada', null, { name: 'Meio', multiple: false, options: ['papel', 'digital'] })), ['Várias opções: Não', 'Opções: papel, digital', 'Vale em: todos os contextos'])
same('opção: a seleção pelo nome de hoje', lines(ev('opcao.criada', null, { selectionId: id(40), name: 'leitura', position: 3 })), ['Posição: 3', 'Seleção: Natureza'])
same('tipo de medida: a medida pelo nome de hoje', lines(ev('tipo_medida.criado', null, { measureId: id(30), name: 'brancos' })), ['Medida: questões'])
same('obra criada: tipo, tarefa, medida, total e link pelo domínio', lines(ev('obra.criada', null, { title: 'Dune', status: 'em_andamento', defaultTagId: T.fis, defaultTaskId: id(10), measureId: id(30), total: 12.5, urlDomain: 'exemplo.com' })),
  ['Status: Em andamento', 'Tipo: Vestibular › Física', 'Tarefa: Estudar', 'Medida: questões', 'Total: 12,5', 'Link: exemplo.com'])
same('obra editada: status', lines(ev('obra.editada', { status: 'em_andamento' }, { status: 'concluido', label: 'Dune' })), ['Status: Em andamento → Concluída'])
const rawLink = ev('obra.criada', null, { title: 'Dune', url: 'https://www.exemplo.com/um/caminho?is=segredo' })
same('link cru de evento antigo: só o domínio', lines(rawLink), ['Link: exemplo.com'])
check('link cru: nada do caminho nem do parâmetro', !/caminho|segredo|https?:/.test(allText(rawLink)), allText(rawLink))
same('link cru e domínio juntos: uma linha', lines(ev('registro.criado', null, { linkUrl: 'https://video.exemplo.com/v?x=1', linkDomain: 'video.exemplo.com', label: 'Estudar' })), ['Link: video.exemplo.com'])
same('link que não é http: nenhum', lines(ev('obra.criada', null, { title: 'Dune', url: 'javascript:alert(1)' })), ['Link: nenhum'])

const at = (h, m, dayOffset = 0) => new Date(2026, 11, 31 + dayOffset, h, m).toISOString()
const rec = ev('registro.criado', null, {
  label: 'Estudar', taskId: id(10), completedAt: at(10, 0), descriptionChars: 42, rootTagId: T.root, tagIds: [T.mat, T.alg], phase: 'prototipo',
  workId: id(20), linkDomain: 'exemplo.com', estimatedSeconds: 2700, measure: { measureId: id(30), values: [{ kindId: id(31), quantity: 3 }, { kindId: id(32), quantity: 1 }] },
  selections: [{ selectionId: id(40), optionIds: [id(41)] }], workout: [{ exerciseId: id(50), sets: [{}, {}] }, { exerciseId: id(51), sets: [{}] }],
})
same('registro criado, todos os campos', lines(rec), [
  'Tarefa: Estudar', 'Quando: 10:00', 'Caminho: Vestibular › Matemática › Álgebra', 'Descrição: 42 caracteres', 'Fase: Protótipo', 'Obra: Dune', 'Link: exemplo.com',
  'Duração estimada: 00:45:00', 'Medida: 3 acertos, 1 erros', 'Seleções: Natureza: estudo', 'Treino: 2 exercícios, 3 séries (Supino, Remada)',
])
same('Quando em outro dia: com o dia', lines(ev('registro.editado', { completedAt: at(10, 0, -1) }, { completedAt: at(11, 30), label: 'Estudar' })), ['Quando: Ontem, 10:00 → 11:30'])
same('caminho trocado (raiz e tags)', lines(ev('registro.editado', { rootTagId: T.root, tagIds: [T.mat] }, { rootTagId: T.root, tagIds: [T.fis], label: 'Estudar' })), ['Caminho: Vestibular › Matemática → Vestibular › Física'])
same('caminho: só as subtags mudaram, a raiz vem do outro lado', lines(ev('registro.editado', { tagIds: [T.mat] }, { tagIds: [], label: 'Estudar' })), ['Caminho: Vestibular › Matemática → sem subtag'])
same('caminho: sem tag', lines(ev('registro.editado', { rootTagId: T.root, tagIds: [] }, { rootTagId: null, tagIds: [], label: 'Estudar' })), ['Caminho: Vestibular → sem tag'])
same('caminho com a raiz no lado e sem subtag', lines(ev('registro.editado', { rootTagId: null }, { rootTagId: T.fis, label: 'Estudar' })), ['Caminho: sem tag → Vestibular › Física'])
same('fase e descrição limpas', lines(ev('registro.editado', { phase: 'requisitos', descriptionChars: 1 }, { phase: null, descriptionChars: null, label: 'Estudar' })), ['Descrição: 1 caractere → sem descrição', 'Fase: Requisitos → sem fase'])
same('obra e link tirados, estimativa', lines(ev('registro.editado', { workId: id(20), linkDomain: 'a.org', estimatedSeconds: null }, { workId: null, linkDomain: null, estimatedSeconds: 61, label: 'Estudar' })),
  ['Obra: Dune → nenhuma', 'Link: a.org → nenhum', 'Duração estimada: sem estimativa → 00:01:01'])
same('medida sem tipo: singular e plural', lines(ev('registro.editado', { measure: { measureId: id(30), values: [{ kindId: null, quantity: 1 }] } }, { measure: { measureId: id(30), values: [{ kindId: null, quantity: 2.5 }] }, label: 'Estudar' })),
  ['Medida: 1 questão → 2,5 questões'])
same('medida tirada', lines(ev('registro.editado', { measure: { measureId: id(30), values: [] } }, { measure: null, label: 'Estudar' })), ['Medida: questões → sem medida'])
same('treino com mais de 3 exercícios', lines(ev('registro.treino_salvo', { workout: null }, { workout: [50, 51, 52, 53].map((n) => ({ exerciseId: id(n), sets: [{}] })), label: 'Estudar' })),
  ['Treino: sem treino → 4 exercícios, 4 séries (Supino, Remada, Agachamento e mais 1)', 'Gravações seguidas em 10 minutos contam como uma.'])
same('treino resumido: só as contagens', lines(ev('registro.treino_salvo', null, { workout: { exercises: 30, sets: 1500 }, summarized: true, label: 'Estudar' })),
  ['Treino: 30 exercícios, 1500 séries', 'Detalhe resumido: só as contagens.', 'Gravações seguidas em 10 minutos contam como uma.'])
same('lado que só lista os campos', lines(ev('registro.editado', null, { summarized: true, fields: ['rootTagId', 'tagIds', 'workout', 'xpto'] })),
  ['Campos alterados: Caminho, Treino, outro', 'Detalhe resumido: só as contagens.'])
same('sessão: início antes do fim, rodando', lines(ev('sessao.reaberta', { endedAt: at(9, 30) }, { endedAt: null, label: 'Estudar' })), ['Fim: 09:30 → rodando'])
same('sessão excluída', lines(ev('sessao.excluida', { endedAt: at(9, 30), startedAt: at(9, 0, -1), noteChars: 25, selections: [], label: 'Estudar' }, null)),
  ['Início: Ontem, 09:00', 'Fim: 09:30', 'Seleções: nenhuma', 'Nota: 25 caracteres'])
same('nota editada: o aviso do texto e o da janela', lines(ev('sessao.nota_editada', { noteChars: null }, { noteChars: 1, label: 'Estudar' })),
  ['Nota: sem nota → 1 caractere', 'O texto da nota não fica guardado na Atividade.', 'Gravações seguidas em 10 minutos contam como uma.'])
same('seleções de várias opções', lines(ev('sessao.selecoes_editadas', { selections: [] }, { selections: [{ selectionId: id(40), optionIds: [id(41), id(42)] }], label: 'Estudar' })),
  ['Seleções: nenhuma → Natureza: estudo, prática'])

// Id fora do catálogo e campo desconhecido
const gone = ev('registro.editado', { taskId: T.gone, workId: T.gone, tagIds: [T.gone], selections: [{ selectionId: T.gone, optionIds: [T.gone] }] },
  { taskId: id(10), workId: id(20), tagIds: [T.alg], selections: [], measure: { measureId: T.gone, values: [{ kindId: T.gone, quantity: 2 }] }, label: 'Estudar' })
same('ids que não existem mais: "(removido)"', lines(gone), [
  'Tarefa: (removido) → Estudar', 'Caminho: (removido) → Vestibular › Matemática › Álgebra', 'Obra: (removido) → Dune', 'Medida: sem medida → 2 (removido)', 'Seleções: (removido): (removido) → nenhuma',
])
same('campo desconhecido: só contado, sem valor', lines(ev('tag.editada', { name: 'A', cor: 'azul', secreto: T.gone }, { name: 'B', cor: 'verde', secreto: id(5), label: 'B' })), ['Nome: A → B', 'Outros campos alterados: 2'])

// Nenhum id cru nem link em nenhum evento (todas as ações, lado cheio de ids)
const full = { label: 'Estudar', taskId: T.gone, tagIds: [T.gone], rootTagId: T.gone, workId: T.gone, measureId: T.gone, selectionId: T.gone, defaultTagId: T.gone, defaultTaskId: T.gone,
  parentId: T.gone, tagId: T.gone, measure: { measureId: T.gone, values: [{ kindId: T.gone, quantity: 1 }] }, selections: [{ selectionId: T.gone, optionIds: [T.gone] }],
  workout: [{ exerciseId: T.gone, sets: [{}] }], cascadeOf: T.gone, extra: T.gone, url: 'https://x.org/p?id=1', linkUrl: 'http://y.org/q' }
const leaked = ACTIONS.filter((a) => [ev(a, null, full), ev(a, full, null), ev(a, full, { ...full, label: 'Outro' })].some((e) => UUID.test(allText(e)) || /https?:|\/p\?|\/q/.test(allText(e))))
same('nenhuma ação mostra id cru ou link', leaked, [])

// Dia e hora
same('hora local', timeLabel(new Date(2026, 11, 31, 7, 5).toISOString()), '07:05')
same('dia local (não o UTC)', localDay(new Date(2026, 11, 31, 23, 30).toISOString()), '2026-12-31')
const days = ['2026-12-31', '2026-12-30', '2026-12-26', '2026-01-02', '2025-12-31']
same('cabeçalho do dia igual ao do Histórico', days.map((d) => dayLabel(d, now)), days.map((d) => formatDayLabel(new Date(`${d}T12:00:00`).toISOString(), now)))
same('Hoje, Ontem, dia e ano', days.map((d) => dayLabel(d, now)), ['Hoje', 'Ontem', 'sáb, 26 dez', 'sex, 2 jan', 'qua, 31 dez 2025'])
const g = (key, day) => ({ key, day, occurredAt: `${day}T12:00:00Z`, events: [] })
same('pedidos do mesmo dia num bloco, também vindos de páginas diferentes', dayBlocks([g('a', '2026-12-31'), g('b', '2026-12-31'), g('c', '2026-12-30'), g('d', '2026-12-30')]).map((b) => [b.day, b.groups.map((x) => x.key)]),
  [['2026-12-31', ['a', 'b']], ['2026-12-30', ['c', 'd']]])

// Filtros da URL
same('sem filtro', readFilters(null, null), { entity: null, action: null })
same('tipo válido', readFilters('tag', null), { entity: 'tag', action: null })
same('tipo desconhecido: ignorado (e a ação junto)', readFilters('xpto', 'tag.criada'), { entity: null, action: null })
same('ação sem tipo: ignorada', readFilters(null, 'tag.criada'), { entity: null, action: null })
same('ação de outro tipo: ignorada', readFilters('obra', 'tag.criada'), { entity: 'obra', action: null })
same('ação desconhecida do tipo: ignorada', readFilters('tag', 'tag.fundida'), { entity: 'tag', action: null })
same('tipo e ação válidos', readFilters('sessao', 'sessao.pausada'), { entity: 'sessao', action: 'sessao.pausada' })
same('tipo Acessos com a ação', readFilters('acesso', 'acesso.recusado'), { entity: 'acesso', action: 'acesso.recusado' })
same('ações do tipo Acessos', actionOptions('acesso'), [{ value: 'acesso.aberto', label: 'Entrada no app' }, { value: 'acesso.encerrado', label: 'Saída do app' }, { value: 'acesso.recusado', label: 'Senha errada' }])
same('ações do tipo Obra', actionOptions('obra'), [{ value: 'obra.criada', label: 'Obra criada' }, { value: 'obra.editada', label: 'Obra editada' }, { value: 'obra.apagada', label: 'Obra apagada' }])
same('vazios', [emptyText({ entity: null, action: null }), emptyText({ entity: 'tag', action: null }), emptyText({ entity: 'tag', action: 'tag.arquivada' })],
  ['Nada registrado ainda.', 'Nenhuma alteração em Tags.', 'Nenhum evento «Tag arquivada».'])
same('vazios de Acessos', [emptyText({ entity: 'acesso', action: null }), emptyText({ entity: 'acesso', action: 'acesso.recusado' })],
  ['Nenhum acesso registrado.', 'Nenhum evento «Senha errada».'])

const ok = results.filter(Boolean).length
console.log(`\n${ok} de ${results.length}`)
process.exitCode = ok === results.length && ok > 0 ? 0 : 1
