'use client'

import {
  IDEA_STATUS_LABELS,
  IDEA_TYPES,
  IdeaTypeIcon,
} from '@/components/ideas/IdeaBadges'
import { SelectMenu } from '@/components/ui/SelectMenu'
import type { Idea } from '@/types/workspace'

// Which idea a task or a Goal came from.
export function IdeaSelect({
  ideas,
  value,
  onChange,
  disabled = false,
}: {
  ideas: Idea[]
  value: string
  onChange: (ideaId: string) => void
  disabled?: boolean
}) {
  return (
    <div>
      <p className="mb-2 text-xs font-semibold text-muted">
        Reference idea{' '}
        <span className="font-normal text-muted/80">(optional)</span>
      </p>
      <SelectMenu
        label="Reference idea"
        value={value}
        placeholder="No reference idea"
        options={[
          { value: '', label: 'No reference idea' },
          ...ideas
            .filter(idea => idea.id === value || idea.status !== 'archived')
            .map(idea => ({
              value: idea.id,
              label: idea.title,
              description: `${(IDEA_TYPES[idea.type] ?? IDEA_TYPES.idea).label} · ${IDEA_STATUS_LABELS[idea.status]}`,
              icon: <IdeaTypeIcon type={idea.type} />,
            })),
        ]}
        onChange={onChange}
        disabled={disabled}
      />
    </div>
  )
}
