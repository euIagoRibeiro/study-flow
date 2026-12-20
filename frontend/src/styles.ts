export const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tinta'

// Área de toque de 44px em controle de 36px COM borda de 1px: o inset conta a partir da borda interna, então -5px = 4px além da borda (só na vertical: o vão
// entre vizinhos continua vão). Precisa de respiro de 4px no contêiner (py-1) pra não cortar
export const touchAreaY44 =
  'relative after:absolute after:inset-x-0 after:-inset-y-[5px]'

// O mesmo, nos dois eixos (botão só de ícone ao lado dos chips): 4px além da borda em cada lado. O vão de 6px até o vizinho deixa 2px livres
export const touchArea44 = 'relative after:absolute after:-inset-[5px]'

// Área de toque de 44px no botão de texto de 32px (textButtonClass sem altura própria): 6px acima e abaixo, só na vertical. Fica
// fora do textButtonClass: onde ele já tem 44 (tabela Dias, lista do treino) a área passaria da linha
export const touchAreaY44Text =
  'relative after:absolute after:inset-x-0 after:-inset-y-1.5'

// <a> não centraliza sozinho como <button> — precisa ser explícito
const centered = 'flex items-center justify-center'

// Campo é onde você escreve: fonte de texto, não a mono da interface
const fieldBase = `rounded-controle border border-tinta-suave/45 bg-papel px-3 font-texto text-base text-tinta aria-invalid:border-2 aria-invalid:border-alerta ${focusRing}`
export const fieldClass = `h-11 ${fieldBase}`

// Descrição com quebra de linha: cresce com o texto (field-sizing), de 2 a 12 linhas
// (66 a 306px: linhas de 24px + 18px de borda e respiro), e passando disso rola por
// dentro. Sem field-sizing no navegador, ficam as 2 linhas (rows) com rolagem interna
export const textareaClass = `field-sizing-content min-h-16.5 max-h-76.5 w-full resize-none py-2 ${fieldBase}`

// Botão primário: usa o marca-texto (um dos dois usos permitidos do amarelo)
export const primaryButtonClass = `h-11 ${centered} gap-2 rounded-controle bg-marca-texto px-4 font-semibold text-sobre-marca hover:brightness-95 active:brightness-90 disabled:cursor-wait disabled:opacity-60 aria-disabled:cursor-wait aria-disabled:opacity-75 aria-disabled:hover:brightness-100 aria-disabled:active:brightness-100 ${focusRing}`

export const secondaryButtonClass = `min-h-11 shrink-0 ${centered} gap-2 rounded-controle border border-tinta-suave/45 px-3 text-sm font-medium text-tinta hover:bg-tinta/[0.07] disabled:cursor-wait disabled:opacity-60 aria-disabled:cursor-wait aria-disabled:opacity-60 aria-disabled:hover:bg-transparent ${focusRing}`

// Item de lista, texto à esquerda — sem "centered" de propósito
export const pickerButtonClass = `min-h-11 w-full rounded-controle border border-linha bg-superficie px-3 py-2 text-left text-base text-tinta hover:bg-tinta/[0.04] ${focusRing}`

// Botão só-ícone, sem borda (tema, menu ⋯, editar): 44px de toque
export const quietIconButtonClass = `h-11 w-11 shrink-0 ${centered} rounded-controle text-tinta-suave hover:bg-tinta/[0.07] hover:text-tinta ${focusRing}`

// <button> estilizado como link — nunca <a>, não há navegação aqui
export const inlineButtonClass = `underline decoration-dotted underline-offset-2 hover:text-tinta ${focusRing}`

// Texto clicável discreto, sem sublinhado (ex.: "2 sessões ▾")
export const textButtonClass = `inline-flex min-h-8 items-center gap-0.5 rounded-texto hover:text-tinta ${focusRing}`

// Superfície de um item (tarefa, registro): borda, sem sombra. Sombra só
// em elemento que flutua por cima do conteúdo (menu, popover)
export const cardClass =
  'rounded-cartao border border-linha bg-superficie px-4 py-3.5'

// Etiqueta curta: frequência, estado
export const chipClass =
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-tinta/[0.07] px-2.5 py-0.5 font-dados text-xs font-medium text-tinta-suave'

// Tag com o caminho completo: pode ser longa, então quebra linha
export const tagChipClass =
  'inline-flex max-w-full flex-wrap items-center gap-x-1.5 rounded-controle bg-tinta/[0.07] px-2.5 py-0.5 font-dados text-xs/[1.35] font-medium text-tinta-suave'

export const chipAndamentoClass =
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-andamento/[0.13] px-2.5 py-0.5 font-dados text-xs font-medium text-andamento'
