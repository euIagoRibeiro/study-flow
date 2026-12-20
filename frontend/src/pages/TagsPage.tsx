import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import ActionMenu, { type MenuAction } from '../components/ActionMenu'
import {
  ArchiveIcon,
  ChevronDownIcon,
  DumbbellIcon,
  PencilIcon,
  PhasesIcon,
  PlusIcon,
  RulerIcon,
  TrashIcon,
  UnarchiveIcon,
} from '../components/icons'
import ExerciseCatalog from '../components/ExerciseCatalog'
import GeneralSelections from '../components/GeneralSelections'
import MeasureForm from '../components/MeasureForm'
import SelectionForm from '../components/SelectionForm'
import SignOut from '../components/SignOut'
import TagForm from '../components/TagForm'
import WorkCatalog from '../components/WorkCatalog'
import { describeSelection, selectionError, selectionNote } from '../selections'
import { cardClass, chipClass, focusRing } from '../styles'
import { compareNames, indexTags, tagPath } from '../tags'
import type {
  Exercise,
  ExerciseActions,
  Measure,
  MeasureActions,
  Selection,
  SelectionActions,
  Tag,
  Task,
  TaskExecution,
  Work,
  WorkActions,
} from '../types'

// Quais tags estão abertas: conveniência de quem olha a tela (só neste
// navegador), não dado do app — por isso localStorage, não o banco. Se o
// armazenamento estiver bloqueado, começa tudo fechado
const OPEN_KEY = 'studyflow:tags-abertas'

function readOpen(existing: Tag[]): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]')
    if (!Array.isArray(saved)) return new Set()
    // Tags apagadas desde a última visita saem da lista
    const ids = new Set(existing.map((tag) => tag.id))
    return new Set(saved.filter((id) => ids.has(id)))
  } catch {
    return new Set()
  }
}

// Peso por nível: a hierarquia aparece pela posição (recuo + linha-guia)
// e pela fonte, sem rótulo "nível 2"
const nameClass = {
  1: 'font-titulo text-base font-semibold',
  2: 'text-conteudo font-medium',
  3: 'text-sm',
}

// Mesma superfície do cardClass, com menos respiro: as linhas já têm 44px
const tagCardClass =
  'rounded-[14px] border border-linha bg-superficie py-1.5 pl-3.5'

function registros(count: number) {
  return count === 1 ? '1 registro' : `${count} registros`
}

function obras(count: number) {
  return count === 1 ? '1 obra' : `${count} obras`
}

type FormState =
  | { kind: 'root' }
  | { kind: 'child'; parentId: string }
  | { kind: 'rename'; tagId: string }
  | { kind: 'measure'; tagId: string }
  | { kind: 'selection-new'; tagId: string | null }
  | { kind: 'selection-edit'; selectionId: string; error?: string }
  | null

function TagsPage(props: {
  tags: Tag[]
  measures: Measure[]
  measureActions: MeasureActions
  selections: Selection[]
  selectionActions: SelectionActions
  exercises: Exercise[]
  exerciseActions: ExerciseActions
  works: Work[]
  workActions: WorkActions
  tasks: Task[]
  executions: TaskExecution[]
  onCreate: (name: string, parentId: string | null) => Promise<void>
  onRename: (id: string, name: string) => Promise<void>
  onArchive: (id: string) => void
  onReactivate: (id: string) => void
  onSetPhases: (id: string, tracksPhase: boolean) => void
  onSetWorkout: (id: string, tracksWorkout: boolean) => void
  onDelete: (id: string) => void
  onLogout: () => Promise<void>
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const [showArchived, setShowArchived] = useState(false)
  const [open, setOpen] = useState(() => readOpen(props.tags))
  // Um formulário por vez (criar raiz, criar subtag, renomear, medida ou seleção)
  const [form, setForm] = useState<FormState>(null)

  useEffect(() => {
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify([...open]))
    } catch {
      // Sem armazenamento: só não lembra na próxima visita
    }
  }, [open])

  function toggle(id: string) {
    setOpen((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const byId = indexTags(props.tags)
  const path = (tag: Tag) => tagPath(tag, byId)

  // Exibido: registros concluídos que passam pela tag (tagIds já é o
  // fechamento, então "Matemática" conta também Álgebra/Frações).
  // Pra liberar "Apagar": qualquer execução, aberta ou não — o banco
  // recusa as duas
  const counts = new Map<string, number>()
  const used = new Map<string, number>()
  // Registros com fase por contexto: com algum, "Parar de usar fases" trava
  const phased = new Map<string, number>()
  // Registros com treino por tag marcadora: com algum, "Parar de usar
  // treino" trava
  const trained = new Map<string, number>()
  // Medidas e tipos usados: com uso, apagar vira arquivar
  const usedMeasures = new Set<string>()
  const usedKinds = new Set<string>()
  // Registros por seleção e por opção: com uso, apagar vira arquivar
  const selectionUses = new Map<string, number>()
  const optionUses = new Map<string, number>()
  for (const execution of props.executions) {
    for (const choice of execution.selections) {
      selectionUses.set(
        choice.selectionId,
        (selectionUses.get(choice.selectionId) ?? 0) + 1,
      )
      for (const id of choice.optionIds) {
        optionUses.set(id, (optionUses.get(id) ?? 0) + 1)
      }
    }
    if (execution.measure) {
      usedMeasures.add(execution.measure.measureId)
      for (const value of execution.measure.values) {
        if (value.kindId) usedKinds.add(value.kindId)
      }
    }
    if (execution.workout) {
      const marker = [execution.rootTagId, ...execution.tagIds]
        .map((id) => (id ? byId.get(id) : undefined))
        .filter((tag) => tag?.tracksWorkout)
        .sort((a, b) => (b?.level ?? 0) - (a?.level ?? 0))[0]
      if (marker) trained.set(marker.id, (trained.get(marker.id) ?? 0) + 1)
    }
    if (execution.phase && execution.rootTagId) {
      phased.set(
        execution.rootTagId,
        (phased.get(execution.rootTagId) ?? 0) + 1,
      )
    }
    const ids = execution.rootTagId
      ? [execution.rootTagId, ...execution.tagIds]
      : execution.tagIds
    for (const id of ids) {
      used.set(id, (used.get(id) ?? 0) + 1)
      if (execution.completedAt !== null) {
        counts.set(id, (counts.get(id) ?? 0) + 1)
      }
    }
  }

  // Arquivar desce em cascata (T2): esconder a arquivada já esconde a
  // subárvore dela
  const visible = props.tags.filter((tag) => showArchived || tag.active)
  const byName = (a: Tag, b: Tag) => compareNames(a.name, b.name)
  const childrenOf = (parentId: string | null) =>
    visible.filter((tag) => tag.parentId === parentId).sort(byName)
  const roots = childrenOf(null)
  const activeRoots = props.tags.filter(
    (tag) => tag.parentId === null && tag.active,
  ).length

  const allChildrenOf = (id: string) =>
    props.tags.filter((tag) => tag.parentId === id)
  const measureByTag = new Map(
    props.measures.map((measure) => [measure.tagId, measure]),
  )
  // Caminho padrão e medida de obra não se apagam (o 409 da API é a rede)
  const worksByTag = new Map<string, number>()
  const worksByMeasure = new Map<string, number>()
  for (const work of props.works) {
    worksByTag.set(
      work.defaultTagId,
      (worksByTag.get(work.defaultTagId) ?? 0) + 1,
    )
    if (work.measureId) {
      worksByMeasure.set(
        work.measureId,
        (worksByMeasure.get(work.measureId) ?? 0) + 1,
      )
    }
  }

  // Arquivadas só com "Mostrar arquivadas", como as tags
  const visibleSelections = props.selections
    .filter((selection) => showArchived || selection.active)
    .sort((a, b) => compareNames(a.name, b.name))
  const generalSelections = visibleSelections.filter(
    (selection) => selection.tagId === null,
  )

  // A herança em uma linha: as herdeiras não mostram chip, então é aqui
  // que a substituição aparece
  function measureNote(tag: Tag): string {
    const below = allChildrenOf(tag.id).flatMap((child) => [
      child,
      ...allChildrenOf(child.id),
    ])
    const own = below.filter((t) => measureByTag.has(t.id)).map((t) => t.name)
    const scope = tag.level < 3 ? `${tag.name} e as subtags` : tag.name
    const overrides =
      own.length === 0
        ? ''
        : ` ${own.join(', ')} ${own.length === 1 ? 'tem' : 'têm'} medida própria.`
    let ancestor = tag.parentId ? byId.get(tag.parentId) : undefined
    while (ancestor && !measureByTag.has(ancestor.id)) {
      ancestor = ancestor.parentId ? byId.get(ancestor.parentId) : undefined
    }
    const inherited =
      !measureByTag.has(tag.id) && ancestor
        ? `Hoje herda "${measureByTag.get(ancestor.id)?.name}" de ${ancestor.name}; definida aqui, substitui. `
        : ''
    return `${inherited}Vale para ${scope}.${overrides}`
  }

  // Recursiva: o TypeScript precisa do tipo de retorno escrito
  const activeDescendants = (id: string): Tag[] =>
    allChildrenOf(id).flatMap((child) =>
      child.active ? [child, ...activeDescendants(child.id)] : [],
    )

  function handleArchive(tag: Tag) {
    const n = activeDescendants(tag.id).length
    const cascade =
      n === 0
        ? ''
        : n === 1
          ? '1 subtag dentro dela também será arquivada. '
          : `As ${n} subtags dentro dela também serão arquivadas. `
    const confirmed = window.confirm(
      `Arquivar "${tag.name}"? ${cascade}Os registros continuam no histórico com essas tags, e dá pra reativar depois ligando "Mostrar arquivadas".`,
    )
    if (confirmed) props.onArchive(tag.id)
  }

  function handleDelete(tag: Tag) {
    if (window.confirm(`Apagar "${tag.name}"? Não dá pra desfazer.`)) {
      props.onDelete(tag.id)
    }
  }

  // O menu não tem onde mostrar um erro: abre o formulário com a mensagem
  async function runOnSelection(id: string, action: () => Promise<void>) {
    try {
      await action()
    } catch (err) {
      setForm({
        kind: 'selection-edit',
        selectionId: id,
        error: selectionError(err),
      })
    }
  }

  function selectionActionsFor(selection: Selection): MenuAction[] {
    const tag = selection.tagId ? byId.get(selection.tagId) : undefined
    const blocked = tag !== undefined && !tag.active
    const uses = selectionUses.get(selection.id) ?? 0
    const { id, name } = selection
    const { update, remove } = props.selectionActions
    return [
      {
        label: 'Editar',
        icon: <PencilIcon />,
        onSelect: () => setForm({ kind: 'selection-edit', selectionId: id }),
      },
      selection.active
        ? {
            label: 'Arquivar',
            icon: <ArchiveIcon />,
            onSelect: () =>
              runOnSelection(id, () => update(id, { active: false })),
          }
        : {
            label: 'Reativar',
            icon: <UnarchiveIcon />,
            onSelect: () =>
              runOnSelection(id, () => update(id, { active: true })),
            disabled: blocked,
            hint: blocked ? `Reative ${tag.name} primeiro.` : undefined,
          },
      {
        label: 'Apagar',
        icon: <TrashIcon />,
        onSelect: () => {
          if (
            window.confirm(`Apagar a seleção "${name}"? Não dá pra desfazer.`)
          ) {
            runOnSelection(id, () => remove(id))
          }
        },
        disabled: uses > 0,
        hint:
          uses > 0
            ? `Em uso em ${registros(uses)}. Arquive em vez de apagar.`
            : undefined,
      },
    ]
  }

  function selectionForm(tag: Tag | null, selection?: Selection) {
    return (
      <SelectionForm
        key={selection?.id ?? `nova-${tag?.id}`}
        tag={tag}
        selection={selection}
        note={selectionNote(tag, props.selections, byId, selection?.id)}
        optionUses={optionUses}
        actions={props.selectionActions}
        initialError={form?.kind === 'selection-edit' ? form.error : undefined}
        onClose={() => setForm(null)}
      />
    )
  }

  const editing = (selection: Selection) =>
    form?.kind === 'selection-edit' && form.selectionId === selection.id

  function actionsFor(tag: Tag): MenuAction[] {
    const actions: MenuAction[] = [
      {
        label: 'Renomear',
        icon: <PencilIcon />,
        onSelect: () => setForm({ kind: 'rename', tagId: tag.id }),
      },
    ]
    if (tag.active && tag.level < 3) {
      actions.push({
        label: 'Nova subtag',
        icon: <PlusIcon />,
        onSelect: () => {
          // Abre a tag, pra o formulário (e a subtag nova) aparecer
          setOpen((current) => new Set(current).add(tag.id))
          setForm({ kind: 'child', parentId: tag.id })
        },
      })
    }
    if (tag.active && tag.level === 1) {
      const inUse = phased.get(tag.id) ?? 0
      actions.push(
        tag.tracksPhase
          ? {
              label: 'Parar de usar fases',
              icon: <PhasesIcon />,
              onSelect: () => props.onSetPhases(tag.id, false),
              disabled: inUse > 0,
              hint:
                inUse > 0
                  ? `Em uso em ${registros(inUse)} com fase.`
                  : undefined,
            }
          : {
              label: 'Usar fases de trabalho',
              icon: <PhasesIcon />,
              onSelect: () => props.onSetPhases(tag.id, true),
            },
      )
    }
    // Treino: qualquer nível; as subtags herdam
    if (tag.active) {
      const inUse = trained.get(tag.id) ?? 0
      const parent = tag.parentId ? byId.get(tag.parentId) : undefined
      const grandparent = parent?.parentId
        ? byId.get(parent.parentId)
        : undefined
      const inherited = [parent, grandparent].find((t) => t?.tracksWorkout)
      actions.push(
        tag.tracksWorkout
          ? {
              label: 'Parar de usar treino',
              icon: <DumbbellIcon />,
              onSelect: () => props.onSetWorkout(tag.id, false),
              disabled: inUse > 0,
              hint:
                inUse > 0
                  ? `Em uso em ${registros(inUse)} com treino.`
                  : undefined,
            }
          : inherited
            ? {
                label: 'Usar treino',
                icon: <DumbbellIcon />,
                onSelect: () => {},
                disabled: true,
                hint: `Já usa treino por ${inherited.name}.`,
              }
            : {
                label: 'Usar treino',
                icon: <DumbbellIcon />,
                onSelect: () => props.onSetWorkout(tag.id, true),
                hint: 'Vale também para as subtags.',
              },
      )
    }
    // Qualquer nível (neto também: Código › Empresa › X pode medir diferente)
    if (tag.active) {
      actions.push({
        label: measureByTag.has(tag.id) ? 'Editar medida' : 'Definir medida',
        icon: <RulerIcon />,
        onSelect: () => setForm({ kind: 'measure', tagId: tag.id }),
      })
      actions.push({
        label: 'Nova seleção',
        icon: <PlusIcon />,
        onSelect: () => setForm({ kind: 'selection-new', tagId: tag.id }),
      })
    }
    if (tag.active) {
      actions.push({
        label: 'Arquivar',
        icon: <ArchiveIcon />,
        onSelect: () => handleArchive(tag),
      })
    } else {
      const parent = tag.parentId ? byId.get(tag.parentId) : undefined
      const blocked = parent !== undefined && !parent.active
      actions.push({
        label: 'Reativar',
        icon: <UnarchiveIcon />,
        onSelect: () => props.onReactivate(tag.id),
        disabled: blocked,
        hint: blocked ? `Reative ${parent.name} primeiro.` : undefined,
      })
    }
    const hasChildren = allChildrenOf(tag.id).length > 0
    const uses = used.get(tag.id) ?? 0
    const deleteHint =
      hasChildren && uses > 0
        ? `Tem subtags e ${registros(uses)}. Arquive em vez de apagar.`
        : hasChildren
          ? 'Tem subtags: apague ou arquive as subtags antes.'
          : uses > 0
            ? `Em uso em ${registros(uses)}. Arquive em vez de apagar.`
            : worksByTag.has(tag.id)
              ? `É o caminho padrão de ${obras(worksByTag.get(tag.id) ?? 0)}.`
              : measureByTag.has(tag.id)
                ? 'Declara uma medida: apague a medida antes.'
                : props.selections.some((s) => s.tagId === tag.id)
                  ? 'Declara uma seleção: apague a seleção antes.'
                  : undefined
    actions.push({
      label: 'Apagar',
      icon: <TrashIcon />,
      onSelect: () => handleDelete(tag),
      disabled: deleteHint !== undefined,
      hint: deleteHint,
    })
    return actions
  }

  function renderTag(tag: Tag) {
    const children = childrenOf(tag.id)
    const isOpen = open.has(tag.id)
    const listId = `subtags-${tag.id}`
    const nameStyle = `${nameClass[tag.level]} ${tag.active ? '' : 'text-tinta-suave'}`
    const addingHere = form?.kind === 'child' && form.parentId === tag.id
    const closeForm = () => setForm(null)
    const measure = measureByTag.get(tag.id)
    return (
      <li key={tag.id}>
        {form?.kind === 'rename' && form.tagId === tag.id ? (
          <TagForm
            label="Nome"
            submitLabel="Salvar"
            initialName={tag.name}
            onSubmit={async (name) => {
              await props.onRename(tag.id, name)
              closeForm()
            }}
            onCancel={closeForm}
          />
        ) : form?.kind === 'measure' && form.tagId === tag.id ? (
          <MeasureForm
            tag={tag}
            measure={measure}
            note={measureNote(tag)}
            used={measure !== undefined && usedMeasures.has(measure.id)}
            works={measure ? (worksByMeasure.get(measure.id) ?? 0) : 0}
            usedKinds={usedKinds}
            actions={props.measureActions}
            onClose={closeForm}
          />
        ) : (
          <div className="flex min-h-11 items-center gap-2">
            {/* A contagem tem lugar fixo: abaixo de 640, sempre embaixo do nome
                (recuo 0, o nome com a largura toda); a partir de 640, numa
                coluna à direita, na linha de base da 1ª linha do nome. Os chips
                ficam junto do nome, no mesmo bloco com quebra */}
            <div className="grid min-w-0 flex-1 grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-baseline sm:gap-x-3">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                {children.length > 0 ? (
                  // Nome + seta = um botão só (mesmo padrão do "2 sessões ⌄"):
                  // alvo grande no celular, e o estado vai no aria-expanded. Camada
                  // própria (z-[1]): a linha "Medida:" sobe 6 px e cobria o pé do
                  // alvo; o texto dela fora dessa faixa continua selecionável
                  <button
                    type="button"
                    onClick={() => toggle(tag.id)}
                    aria-expanded={isOpen}
                    aria-controls={listId}
                    aria-label={`Subtags de ${tag.name}`}
                    className={`relative z-[1] flex min-h-11 min-w-0 items-center gap-1 rounded-md text-left ${nameStyle} ${focusRing}`}
                  >
                    {/* Span próprio: texto solto num flex não encolhe abaixo
                      da palavra, e a seta vazava do botão */}
                    <span className="min-w-0 break-words">{tag.name}</span>
                    <ChevronDownIcon
                      className={`h-4 w-4 shrink-0 text-tinta-suave transition-transform ${isOpen ? 'rotate-180' : ''}`}
                    />
                  </button>
                ) : (
                  <span className={`min-w-0 break-words ${nameStyle}`}>
                    {tag.name}
                  </span>
                )}
                {tag.tracksPhase && <span className={chipClass}>Fases</span>}
                {tag.tracksWorkout && <span className={chipClass}>Treino</span>}
                {!tag.active && <span className={chipClass}>Arquivada</span>}
              </div>
              {/* mb-2.5: folga até a linha "Medida" (que sobe com -mt-1.5) */}
              <span className="mb-2.5 font-dados text-meta text-tinta-suave tabular-nums sm:m-0 sm:text-right">
                {registros(counts.get(tag.id) ?? 0)}
              </span>
            </div>
            <ActionMenu
              label={`Mais ações de ${path(tag)}`}
              actions={actionsFor(tag)}
              placement=""
            />
          </div>
        )}
        {/* Linha própria, não chip na linha da tag: em 320px o chip não cabia
            junto de "Fases", da contagem e do menu (rolagem lateral, medido) */}
        {measure && form?.kind !== 'measure' && (
          <p className="-mt-1.5 pr-2 pb-1.5 font-dados text-meta break-words text-tinta-suave">
            Medida: {measure.name}
            {measure.kinds.some((kind) => kind.active) &&
              ` (${measure.kinds
                .filter((kind) => kind.active)
                .map((kind) => kind.name)
                .sort(compareNames)
                .join(', ')})`}
            {measure.active ? '' : ' · arquivada'}
          </p>
        )}
        {visibleSelections
          .filter((selection) => selection.tagId === tag.id)
          .map((selection) =>
            editing(selection) ? (
              selectionForm(tag, selection)
            ) : (
              <div
                key={selection.id}
                className="-mt-1.5 flex min-h-11 items-center gap-2 pb-1.5"
              >
                <p className="min-w-0 flex-1 font-dados text-meta break-words text-tinta-suave">
                  Seleção: {describeSelection(selection)}
                </p>
                <ActionMenu
                  label={`Mais ações da seleção ${selection.name}`}
                  actions={selectionActionsFor(selection)}
                  placement=""
                />
              </div>
            ),
          )}
        {form?.kind === 'selection-new' &&
          form.tagId === tag.id &&
          selectionForm(tag)}
        {/* Fechada: nem renderiza, então o Tab não para em nada escondido */}
        {((children.length > 0 && isOpen) || addingHere) && (
          <ul id={listId} className="ml-1.5 border-l border-linha pl-3">
            {isOpen && children.map(renderTag)}
            {addingHere && (
              <li>
                <TagForm
                  label={`Nova subtag em ${tag.name}`}
                  submitLabel="Adicionar"
                  onSubmit={async (name) => {
                    await props.onCreate(name, tag.id)
                    closeForm()
                  }}
                  onCancel={closeForm}
                />
              </li>
            )}
          </ul>
        )}
      </li>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col items-start gap-1.5">
        {/* Volta pra onde você estava (o ícone do topo e o "gerenciar
            tags" dos formulários trazem pra cá); aberta direto pela URL, sem
            histórico no app (key "default"), vai pra Lista */}
        <button
          type="button"
          onClick={() =>
            location.key === 'default' ? navigate('/') : navigate(-1)
          }
          className={`-mt-2 mb-1 inline-flex min-h-11 items-center rounded-md text-sm text-tinta-suave hover:text-tinta ${focusRing}`}
        >
          ← Voltar
        </button>
        <h2 className="font-titulo text-lg font-bold">Tags</h2>
      </div>
      {form?.kind === 'root' ? (
        <div className={cardClass}>
          <TagForm
            label="Nova tag"
            submitLabel="Adicionar"
            hint={
              activeRoots >= 3
                ? `Você já tem ${activeRoots} contextos. Antes de criar outro: se é um assunto, pode ser subtag de um deles; se é como, onde ou com o quê, pode ser seleção.`
                : undefined
            }
            onSubmit={async (name) => {
              await props.onCreate(name, null)
              setForm(null)
            }}
            onCancel={() => setForm(null)}
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setForm({ kind: 'root' })}
          className={`flex h-13 w-full items-center justify-center gap-2 rounded-[14px] border-[1.5px] border-dashed border-tinta-suave/55 font-semibold text-tinta-suave hover:bg-tinta/[0.07] hover:text-tinta ${focusRing}`}
        >
          <PlusIcon />
          Nova tag
        </button>
      )}
      {props.tags.length > 0 && (
        <label className="relative flex items-center gap-2 px-0.5 text-sm text-tinta-suave after:absolute after:inset-x-0 after:-top-2.5 after:-bottom-3.5">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(event) => setShowArchived(event.target.checked)}
          />
          Mostrar arquivadas
        </label>
      )}
      {roots.length === 0 ? (
        <p className="py-8 text-center text-sm text-tinta-suave">
          Nenhuma tag ainda. Tags organizam o que você registra: um contexto
          (ex.: Vestibular), as matérias dele e, se precisar, os temas de cada
          matéria.
        </p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {roots.map((root) => (
            // Raiz arquivada sem opacity no cartão: o nome já vem em
            // tinta-suave + chip; apagar duas vezes derrubava o contraste
            // (medido 3.6:1). Assim o menu também não herda opacidade
            <li key={root.id} className={tagCardClass}>
              <ul>{renderTag(root)}</ul>
            </li>
          ))}
        </ul>
      )}
      <GeneralSelections
        selections={generalSelections}
        actionsFor={selectionActionsFor}
        formFor={(selection) =>
          editing(selection) ? selectionForm(null, selection) : null
        }
        newForm={
          form?.kind === 'selection-new' && form.tagId === null
            ? selectionForm(null)
            : null
        }
        onNew={() => setForm({ kind: 'selection-new', tagId: null })}
      />
      <WorkCatalog
        works={props.works}
        tags={props.tags}
        tasks={props.tasks}
        measures={props.measures}
        actions={props.workActions}
      />
      <ExerciseCatalog
        exercises={props.exercises}
        executions={props.executions}
        actions={props.exerciseActions}
      />
      <SignOut onLogout={props.onLogout} />
    </div>
  )
}

export default TagsPage
