import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { TaskPresenceLine } from './TaskPresenceLine'
import { TaskEditConflictBanner } from './TaskEditConflictBanner'

describe('TaskPresenceLine', () => {
  it('renders nothing when nobody else is here', () => {
    expect(renderToStaticMarkup(<TaskPresenceLine viewers={[]} />)).toBe('')
  })

  it('says who is typing, editing or just viewing', () => {
    const html = renderToStaticMarkup(
      <TaskPresenceLine
        viewers={[
          { userId: 'a', name: 'Ana', typing: true, editing: false },
          { userId: 'b', name: 'Ben', typing: false, editing: true },
          { userId: 'c', name: 'Cy', typing: false, editing: false },
        ]}
      />,
    )
    expect(html).toContain('Ana is typing…')
    expect(html).toContain('Ben is editing this task')
    expect(html).toContain('Cy has this task open')
  })
})

describe('TaskEditConflictBanner', () => {
  it('warns that saving overwrites the other change, with both choices', () => {
    const html = renderToStaticMarkup(
      <TaskEditConflictBanner
        onLoadTheirVersion={() => {}}
        onKeepMine={() => {}}
      />,
    )
    expect(html).toContain('Saving will overwrite their change.')
    expect(html).toContain('Load their version')
    expect(html).toContain('Keep mine')
    expect(html).toContain('role="alert"')
  })
})
