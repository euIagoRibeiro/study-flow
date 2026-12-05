// Unidade: ordem, número e frase das sessões com texto (frontend/src/sessionNotes.ts, módulo sem imports). Frases
// de nota inventadas. Sem banco, API, seed nem navegador. Uso (raiz de tests/): node unidade/sessoes-nota.mjs
import { NOTE_MAX, noteCounter, noteLength, notesSummary, noteToSave, numberSessions, sortSessions } from '../../frontend/src/sessionNotes.ts'

const results = []
const check = (name, ok, detail = '') => {
  results.push(ok)
  console.log(`${ok ? 'OK    ' : 'FALHOU'} ${name}${ok ? '' : ` (${detail})`}`)
}
const same = (name, got, want) =>
  check(name, JSON.stringify(got) === JSON.stringify(want), `obtido ${JSON.stringify(got)}, esperado ${JSON.stringify(want)}`)

const at = (minute) => new Date(Date.UTC(2026, 0, 5, 10, minute)).toISOString()
const session = (id, minute, { note = null, estimated = false } = {}) => ({ id, startedAt: at(minute), estimated, note })
const ids = (list) => list.map((entry) => entry.id)
const numbered = (list) => Object.fromEntries(numberSessions(sortSessions(list)))
const summary = (list) => notesSummary(sortSessions(list))
// n sessões reais em ordem; as de `withNote` (números) com texto
const many = (n, withNote) =>
  Array.from({ length: n }, (_, i) => session(`s${String(i + 1).padStart(2, '0')}`, i, { note: withNote.includes(i + 1) ? 'anotação inventada' : null }))

// ---------- ordem
const shuffled = [session('c', 30), session('a', 10), session('b', 20)]
same('ordem: pelo início', ids(sortSessions(shuffled)), ['a', 'b', 'c'])
same('ordem: não mexe na lista recebida', ids(shuffled), ['c', 'a', 'b'])
same('ordem: empate no início desempata pelo id', ids(sortSessions([session('z', 10), session('m', 10), session('a', 10)])), ['a', 'm', 'z'])
same('ordem: o início vale mais que o id', ids(sortSessions([session('a', 20), session('z', 10)])), ['z', 'a'])
same('ordem: lista vazia', ids(sortSessions([])), [])

// ---------- número
same('número: 1, 2, 3 na ordem de início', numbered(shuffled), { a: 1, b: 2, c: 3 })
same('número: a estimada no meio não consome', numbered([session('a', 10), session('e', 15, { estimated: true }), session('b', 20)]), { a: 1, b: 2 })
same('número: a estimada primeiro não consome', numbered([session('e', 1, { estimated: true }), session('a', 10)]), { a: 1 })
same('número: só estimada, nenhum', numbered([session('e', 1, { estimated: true })]), {})
same('número: empate numerado pela ordem do id', numbered([session('z', 10), session('a', 10)]), { a: 1, z: 2 })
same('número: acima de 9', numbered(many(12, [])).s12, 12)

// ---------- frase
same('frase: sem sessão, nada', summary([]), null)
same('frase: sessões sem texto, nada', summary(many(3, [])), null)
same('frase: texto vazio ou campo ausente (API antiga) não conta', summary([session('a', 1, { note: '' }), { id: 'b', startedAt: at(2), estimated: false }]), null)
same('frase: estimada nunca conta, mesmo se viesse com texto', summary([session('e', 1, { estimated: true, note: 'não devia existir' })]), null)
same('frase: uma sessão', summary(many(1, [1])), 'Sessão 1 tem texto')
same('frase: uma só, que é a segunda', summary(many(3, [2])), 'Sessão 2 tem texto')
same('frase: duas', summary(many(2, [1, 2])), 'Sessões 1 e 2 têm texto')
same('frase: três, com salto', summary(many(4, [1, 2, 4])), 'Sessões 1, 2 e 4 têm texto')
same('frase: dez ou mais, sem zero à esquerda e sem abreviar', summary(many(12, [9, 10, 11, 12])), 'Sessões 9, 10, 11 e 12 têm texto')
same('frase: o número ignora a estimada antes', summary([session('e', 1, { estimated: true }), session('a', 10, { note: 'texto inventado' })]), 'Sessão 1 tem texto')
same('frase: o número ignora a estimada no meio', summary([session('a', 10), session('e', 15, { estimated: true }), session('b', 20, { note: 'texto inventado' })]), 'Sessão 2 tem texto')

// ---------- tamanho e texto gravado da nota (NB3): o mesmo trim e a mesma conta do servidor
same('limite: 2000, o do servidor', NOTE_MAX, 2000)
same('tamanho: vazio e só espaços, tabulação e quebra de linha contam 0', [noteLength(''), noteLength('   '), noteLength('\n\t \r\n')], [0, 0, 0])
same('tamanho: não conta os espaços das pontas', [noteLength('  abc  '), noteLength('\n abc\n')], [3, 3])
same('tamanho: espaço e quebra de linha no meio contam', [noteLength('a b'), noteLength('a\nb')], [3, 3])
same('tamanho: emoji conta 2 (UTF-16, como o `length` do servidor)', [noteLength('😀'), noteLength('😀'.repeat(1000))], [2, 2000])
same('tamanho: 2000 cabem e 2001 passam', [noteLength('x'.repeat(2000)) <= NOTE_MAX, noteLength('x'.repeat(2001)) <= NOTE_MAX], [true, false])
same('tamanho: 2000 letras com espaços nas pontas ainda cabem (o trim vem antes do limite)', noteLength(` ${'x'.repeat(2000)} `), 2000)
same('gravar: vazio e só espaços viram null (apagam a nota)', [noteToSave(''), noteToSave('   '), noteToSave('\n\t \r\n'), noteToSave(' ')], [null, null, null, null])
same('gravar: tira só as pontas e mantém o miolo, com quebras de linha', [noteToSave('  abc \n'), noteToSave(' a  b\n\nc ')], ['abc', 'a  b\n\nc'])
same('gravar: texto sem espaços nas pontas fica igual', noteToSave('Frase inventada.'), 'Frase inventada.')

// ---------- contador do campo (o do lápis e o do cronômetro)
same('contador: vazio e nada a apagar', noteCounter('', false), { length: 0, tooLong: false, text: '0 de 2000' })
same('contador: vazio sobre nota gravada avisa que apaga', noteCounter('  ', true).text, 'A nota será apagada ao salvar.')
same('contador: com texto, "apaga" não aparece', noteCounter('abc', true).text, '3 de 2000')
same('contador: 2000 cabe', [noteCounter('x'.repeat(2000), false).tooLong, noteCounter('x'.repeat(2000), false).text], [false, '2000 de 2000'])
same('contador: 2001 passa e diz quantos a mais', [noteCounter('x'.repeat(2001), false).tooLong, noteCounter('x'.repeat(2001), false).text], [true, '2001 de 2000 (1 a mais)'])
same('contador: conta em UTF-16, como o servidor (emoji = 2)', noteCounter('😀'.repeat(1000), false).length, 2000)

const ok = results.filter(Boolean).length
console.log(`\n${ok} de ${results.length}`)
process.exitCode = ok === results.length ? 0 : 1
