import { useState } from 'react'
import type {
  Measure,
  Selection,
  WorkoutCatalog,
  WorkPicker,
  ExecutionChanges,
  NewTask,
  Tag,
  TaskExecution,
  Task as TaskModel,
  TimeEntry,
} from '../types'
import Task, { type OpenForm } from './Task'

function Tasks(props: {
  tasks: TaskModel[]
  executions: TaskExecution[]
  timeEntries: TimeEntry[]
  tags: Tag[]
  measures: Measure[]
  selections: Selection[]
  workoutCatalog: WorkoutCatalog
  workPicker: WorkPicker
  onEdit: (taskId: string, changes: NewTask) => Promise<void>
  onArchive: (taskId: string) => void
  onReactivate: (taskId: string) => void
  onEditExecution: (
    executionId: string,
    changes: ExecutionChanges,
  ) => Promise<void>
  onEditTimeEntry: (
    entryId: string,
    changes: { startedAt: string; endedAt: string },
  ) => Promise<void>
  onSaveTimeEntryNote: (entryId: string, note: string | null) => Promise<void>
  onSaveTimeEntrySelections: (
    entryId: string,
    optionIds: string[],
  ) => Promise<void>
  onDeleteTimeEntry: (entryId: string) => Promise<void>
}) {
  // Um valor só pra lista inteira, não por linha (senão duas linhas abrem juntas)
  const [openTask, setOpenTask] = useState<{
    taskId: string
    form: NonNullable<OpenForm>
  } | null>(null)

  function toggle(taskId: string, form: NonNullable<OpenForm>) {
    setOpenTask(
      openTask?.taskId === taskId && openTask.form === form
        ? null
        : { taskId, form },
    )
  }

  return (
    <ul className="flex flex-col gap-2.5">
      {props.tasks.map((task) => (
        <Task
          key={task.id}
          task={task}
          executions={props.executions.filter(
            (execution) => execution.taskId === task.id,
          )}
          openForm={openTask?.taskId === task.id ? openTask.form : null}
          onToggle={(form) => toggle(task.id, form)}
          timeEntries={props.timeEntries}
          tags={props.tags}
          measures={props.measures}
          selections={props.selections}
          workoutCatalog={props.workoutCatalog}
          workPicker={props.workPicker}
          onEdit={props.onEdit}
          onArchive={props.onArchive}
          onReactivate={props.onReactivate}
          onEditExecution={props.onEditExecution}
          onEditTimeEntry={props.onEditTimeEntry}
          onSaveTimeEntryNote={props.onSaveTimeEntryNote}
          onSaveTimeEntrySelections={props.onSaveTimeEntrySelections}
          onDeleteTimeEntry={props.onDeleteTimeEntry}
        />
      ))}
    </ul>
  )
}

export default Tasks
