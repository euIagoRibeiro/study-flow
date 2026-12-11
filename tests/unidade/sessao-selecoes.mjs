// Unidade: escolhas próprias da sessão contra as do registro (frontend/src/sessionSelections.ts, sem import de
// valor). Diferenças, "varia por sessão", o estado do lápis (seguir o registro, única, múltipla, vazia), a lista do
// PUT (com as não mexidas e as desconhecidas), os textos (Como no registro, falha parcial, excluir, aviso do lápis do
// registro). Dados inventados. Sem banco, API, seed nem navegador. Uso (raiz de tests/): node unidade/sessao-selecoes.mjs
import {
  choicesErrorText, deleteConfirmText, differs, EMPTY_OWN_ERROR, emptyOwn, finalOwn, inheritLabel, ownDifferences,
  pathWarningWithSessions, recordOptions, sessionLosses, shownValue, toSend, touch, variesBySession,
} from '../../frontend/src/sessionSelections.ts'

const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const same = (name, got, want) =>
  check(name, JSON.stringify(got) === JSON.stringify(want), `obtido ${JSON.stringify(got)}, esperado ${JSON.stringify(want)}`)

const option = (id, position, active = true) => ({ id, name: id, position, active })
const NAT = { id: 'nat', tagId: null, name: 'Natureza', multiple: false, active: true, options: [option('estudo', 1), option('pratica', 2), option('lazer', 3, false)] }
const MEIO = { id: 'meio', tagId: 'root', name: 'Meio', multiple: true, active: true, options: [option('papel', 1), option('digital', 2)] }
const HAB = { id: 'hab', tagId: 'sub', name: 'Habilidade', multiple: true, active: true, options: [option('escuta', 1), option('leitura', 2), option('escrita', 3)] }
const sel = (selectionId, ...optionIds) => ({ selectionId, optionIds })
const entry = (id, selections, estimated = false) => ({ id, estimated, selections })
const state = (own, record, touched = {}) => ({ own, record, touched })

// ---------- o que difere e o "varia por sessão"
const record = [sel('nat', 'estudo'), sel('meio', 'papel', 'digital')]
same('diferença: a igual ao registro (em outra ordem) não conta', ownDifferences([sel('meio', 'digital', 'papel'), sel('nat', 'pratica')], record), [sel('nat', 'pratica')])
same('diferença: seleção que o registro não tem conta', ownDifferences([sel('hab', 'escuta')], record), [sel('hab', 'escuta')])
same('varia: alguma sessão real difere', variesBySession([entry('a', []), entry('b', [sel('nat', 'pratica')])], record), ['nat'])
same('varia: sessão igual ao registro não conta', variesBySession([entry('a', [sel('nat', 'estudo')])], record), [])
same('varia: estimada nunca conta', variesBySession([entry('a', [sel('nat', 'pratica')], true)], record), [])
same('varia: sessão sem o campo selections (resposta antiga) não quebra', variesBySession([{ id: 'x', estimated: false }], record), [])
same('varia: uma vez por seleção', variesBySession([entry('a', [sel('nat', 'pratica')]), entry('b', [sel('nat', 'lazer')])], record), ['nat'])

// ---------- estado do lápis
let s = state([], record)
same('abre seguindo o registro: única mostra a 1ª opção (vazio)', shownValue(s, NAT), [])
same('abre seguindo o registro: múltipla mostra as do registro', shownValue(s, MEIO), ['papel', 'digital'])
check('abre seguindo o registro: nada difere', !differs(s, 'nat') && !differs(s, 'meio'))
s = state([sel('nat', 'pratica')], record)
same('escolha própria aparece', shownValue(s, NAT), ['pratica'])
check('escolha própria difere', differs(s, 'nat'))
s = { ...s, touched: touch(s, NAT, []) }
same('única: 1ª opção = seguir o registro', s.touched, { nat: null })
check('...e deixa de diferir', !differs(s, 'nat') && finalOwn(s, 'nat') === null)
s = state([], record)
s = { ...s, touched: touch(s, NAT, ['estudo']) }
same('única: escolher a do registro = seguir o registro (não fixa)', s.touched, { nat: null })
s = { ...s, touched: touch(s, MEIO, ['papel']) }
same('múltipla: desmarcar uma = escolha própria', [s.touched.meio, differs(s, 'meio')], [['papel'], true])
s = { ...s, touched: touch(s, MEIO, ['digital', 'papel']) }
same('múltipla: voltar às do registro (em outra ordem) = seguir o registro', s.touched.meio, null)
s = { ...s, touched: touch(s, MEIO, []) }
same('múltipla vazia com o registro tendo valor: fica vazia e o Salvar recusa', [s.touched.meio, emptyOwn(s)], [[], true])
check('a frase da recusa', EMPTY_OWN_ERROR === 'Nenhuma opção só nesta sessão ainda não existe: escolha pelo menos uma, ou volte ao registro.')
s = state([], [])
s = { ...s, touched: touch(s, HAB, []) }
same('múltipla vazia com o registro sem valor: seguir o registro', [s.touched.hab, emptyOwn(s)], [null, false])
s = state([sel('nat', 'estudo')], record)
same('própria igual à do registro, não mexida: fica como está (não some sozinha)', [finalOwn(s, 'nat'), differs(s, 'nat')], [['estudo'], false])

// ---------- lista do PUT
s = state([sel('nat', 'pratica'), sel('desconhecida', 'x')], record)
same('nada mexido: sem pedido', toSend(s).changed, false)
s = { ...s, touched: touch(s, MEIO, ['papel']) }
same('mexida + não mexidas (inclusive a desconhecida) vão juntas', toSend(s).list, [sel('nat', 'pratica'), sel('desconhecida', 'x'), sel('meio', 'papel')])
same('optionIds na mesma ordem', toSend(s).optionIds, ['pratica', 'x', 'papel'])
check('mudou', toSend(s).changed)
s = state([sel('nat', 'pratica')], record)
s = { ...s, touched: touch(s, NAT, []) }
same('voltar ao registro tira a própria da lista', [toSend(s).list, toSend(s).changed], [[], true])
s = state([sel('nat', 'pratica')], record)
s = { ...s, touched: touch(s, NAT, ['pratica']) }
same('mexer e voltar ao mesmo valor: sem pedido', toSend(s).changed, false)

// ---------- textos
same('Como no registro: as do registro, na ordem de cadastro', recordOptions([sel('hab', 'escrita', 'escuta')], HAB).map((o) => o.id), ['escuta', 'escrita'])
same('Como no registro: com nomes', inheritLabel(['estudo']), 'Como no registro: estudo')
same('Como no registro: sem valor', inheritLabel([]), 'Como no registro: nenhuma')
same('falha só das escolhas', choicesErrorText(null, { times: false, note: false }), 'Não foi possível salvar as escolhas. Tente de novo.')
same('falha só das escolhas, com motivo', choicesErrorText('Motivo do servidor.', { times: false, note: false }), 'Motivo do servidor.')
same('horário salvo', choicesErrorText(null, { times: true, note: false }), 'O horário foi salvo, mas as escolhas não. Tente de novo.')
same('nota salva', choicesErrorText('Esta sessão não existe mais.', { times: false, note: true }), 'A nota foi salva, mas as escolhas não. Esta sessão não existe mais.')
same('horário e nota salvos', choicesErrorText(null, { times: true, note: true }), 'O horário e a nota foram salvos, mas as escolhas não. Tente de novo.')

const chip = (name, ...options) => ({ name, options })
const label = '10:00 (30min)'
same('excluir: sem nota nem escolha, a frase de sempre', deleteConfirmText(label, { note: null, selections: [] }, []),
  'Excluir a sessão das 10:00 (30min)? Não dá pra desfazer.')
same('excluir: só nota, a frase do NB3b', deleteConfirmText(label, { note: 'x', selections: [] }, []),
  'Excluir a sessão das 10:00 (30min)? A nota desta sessão também será apagada. Não dá pra desfazer.')
same('excluir: só escolhas', deleteConfirmText(label, { note: null, selections: [sel('nat', 'pratica'), sel('meio', 'papel')] }, [chip('Natureza', 'pratica'), chip('Meio', 'papel')]),
  'Excluir a sessão das 10:00 (30min)? As escolhas próprias desta sessão (Natureza: pratica; Meio: papel) também serão apagadas. Não dá pra desfazer.')
same('excluir: nota e escolhas', deleteConfirmText(label, { note: 'x', selections: [sel('nat', 'pratica')] }, [chip('Natureza', 'pratica')]),
  'Excluir a sessão das 10:00 (30min)? A nota e as escolhas próprias desta sessão (Natureza: pratica) também serão apagadas. Não dá pra desfazer.')
same('excluir: mais de 3 seleções, "e mais N"', deleteConfirmText(label, { note: null, selections: [sel('a'), sel('b'), sel('c'), sel('d'), sel('e')] },
  [chip('A', 'a1'), chip('B', 'b1', 'b2'), chip('C', 'c1'), chip('D', 'd1'), chip('E', 'e1')]),
  'Excluir a sessão das 10:00 (30min)? As escolhas próprias desta sessão (A: a1; B: b1, b2; C: c1 e mais 2) também serão apagadas. Não dá pra desfazer.')
same('excluir: escolhas que a tela não conhece, sem os nomes', deleteConfirmText(label, { note: null, selections: [sel('desconhecida', 'x')] }, []),
  'Excluir a sessão das 10:00 (30min)? As escolhas próprias desta sessão também serão apagadas. Não dá pra desfazer.')

// ---------- lápis do registro: o que sai das sessões com o caminho novo
const all = [NAT, MEIO, HAB]
same('caminho igual: nada sai', sessionLosses([[sel('hab', 'escuta'), sel('nat', 'pratica')]], ['root', 'sub'], all), { count: 0, names: [] })
same('a subtag sai do caminho: sai a dela, a global fica', sessionLosses([[sel('hab', 'escuta'), sel('nat', 'pratica')], [sel('meio', 'papel')]], ['root'], all),
  { count: 1, names: ['Habilidade'] })
same('raiz nova: saem todas as não globais, de cada sessão', sessionLosses([[sel('hab', 'escuta')], [sel('meio', 'papel')], [sel('nat', 'pratica')]], ['outra'], all),
  { count: 2, names: ['Habilidade', 'Meio'] })
same('desconhecida não conta (não dá pra saber o caminho dela)', sessionLosses([[sel('x', 'y')]], [], all), { count: 0, names: [] })
same('aviso: sem perdas, o do registro como está', pathWarningWithSessions('Salvar com esse caminho vai remover: Meio (papel).', { count: 0, names: [] }),
  'Salvar com esse caminho vai remover: Meio (papel).')
same('aviso: só das sessões', pathWarningWithSessions(undefined, { count: 1, names: ['Habilidade'] }),
  'Salvar com esse caminho vai remover as escolhas próprias de 1 sessão (Habilidade).')
same('aviso: registro e sessões juntos', pathWarningWithSessions('Salvar com esse caminho vai remover: Meio (papel).', { count: 2, names: ['Habilidade', 'Meio'] }),
  'Salvar com esse caminho vai remover: Meio (papel), e as escolhas próprias de 2 sessões (Habilidade, Meio).')
same('sem nada', pathWarningWithSessions(undefined, { count: 0, names: [] }), undefined)

const ok = results.filter(Boolean).length
console.log(`\n${ok} de ${results.length}`)
process.exitCode = ok === results.length && ok > 0 ? 0 : 1
