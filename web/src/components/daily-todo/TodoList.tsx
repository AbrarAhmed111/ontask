'use client'

import { DragDropProvider } from '@dnd-kit/react'
import { isSortable } from '@dnd-kit/react/sortable'
import { TodoRow } from '@/components/daily-todo/TodoRow'
import {
  handleSensors,
  planningPlugins,
} from '@/components/planning/dragAndDrop'
import type { DailyTodo } from '@/lib/dailyTodos'

export function TodoList({
  label,
  todos,
  today,
  quiet = false,
  onComplete,
  onRename,
  onRepeat,
  onDelete,
  onCreateTask,
  onMove,
}: {
  label: string
  todos: DailyTodo[]
  today: string
  // Tomorrow's list, which stays in the background.
  quiet?: boolean
  // Omitted for tomorrow: nothing on it can be done yet.
  onComplete?: (id: string, done: boolean) => void
  onRename: (id: string, title: string) => void
  // Omitted while the database can't do it.
  onRepeat?: (id: string, repeats: boolean) => void
  onDelete: (id: string) => void
  onCreateTask: (id: string, name: string) => void
  onMove: (from: number, to: number) => void
}) {
  return (
    <DragDropProvider
      sensors={handleSensors}
      plugins={planningPlugins}
      onDragEnd={({ operation, canceled }) => {
        if (canceled || !isSortable(operation.source)) return
        onMove(operation.source.initialIndex, operation.source.index)
      }}
    >
      <ul aria-label={label} className={quiet ? 'mt-2' : 'mt-1'}>
        {todos.map((todo, index) => (
          <TodoRow
            key={todo.id}
            todo={todo}
            index={index}
            count={todos.length}
            today={today}
            quiet={quiet}
            onComplete={onComplete && (done => onComplete(todo.id, done))}
            onRename={title => onRename(todo.id, title)}
            onRepeat={onRepeat && (repeats => onRepeat(todo.id, repeats))}
            onDelete={() => onDelete(todo.id)}
            onCreateTask={name => onCreateTask(todo.id, name)}
            onMove={to => onMove(index, to)}
          />
        ))}
      </ul>
    </DragDropProvider>
  )
}
