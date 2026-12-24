import type { CSSProperties } from 'react'
import { themed } from '@/lib/appearance/themed'

// Curated accent presets for a workspace — deliberately not a free-form
// color picker, so every option is pre-checked for readable white-on-strong
// contrast and a soft tint that reads well as a badge/highlight background
// against the app's paper/panel surfaces. In dark mode `strong` is lighter and
// carries dark text (`text-on-accent`), and `soft` is a dark tint. `coral` (used for delete/danger/
// eyebrow accents everywhere) is intentionally left alone by every preset —
// it keeps its own fixed meaning regardless of the workspace's theme.
export type WorkspaceThemeId =
  'forest' | 'ocean' | 'sunset' | 'berry' | 'slate' | 'rose'

export type AccentColors = { strong: string; soft: string }

export const ACCENT_COLORS: Record<
  WorkspaceThemeId,
  { light: AccentColors; dark: AccentColors }
> = {
  forest: {
    light: { strong: '#375b4b', soft: '#e9f0ec' },
    dark: { strong: '#8fc0a6', soft: '#24352d' },
  },
  ocean: {
    light: { strong: '#2b6cb0', soft: '#e6f0fa' },
    dark: { strong: '#86b8ec', soft: '#1d3044' },
  },
  sunset: {
    light: { strong: '#c2650f', soft: '#faeee0' },
    dark: { strong: '#eba465', soft: '#3a2a1a' },
  },
  berry: {
    light: { strong: '#8b3a6b', soft: '#f5e7f0' },
    dark: { strong: '#dc9cc1', soft: '#382433' },
  },
  slate: {
    light: { strong: '#475569', soft: '#eceff3' },
    dark: { strong: '#a9b7ca', soft: '#29323d' },
  },
  rose: {
    light: { strong: '#b83c5c', soft: '#fbe7ec' },
    dark: { strong: '#ee95ab', soft: '#3d242b' },
  },
}

// `strong` and `soft` are CSS colours that follow light and dark mode by
// themselves (see lib/appearance/themed.ts): use them in a `style`, not where
// a plain hex value is needed.
export type WorkspaceTheme = {
  id: WorkspaceThemeId
  label: string
  strong: string
  soft: string
}

function workspaceTheme(id: WorkspaceThemeId, label: string): WorkspaceTheme {
  const { light, dark } = ACCENT_COLORS[id]
  return {
    id,
    label,
    strong: themed(light.strong, dark.strong),
    soft: themed(light.soft, dark.soft),
  }
}

export const WORKSPACE_THEMES: WorkspaceTheme[] = [
  workspaceTheme('forest', 'Forest'),
  workspaceTheme('ocean', 'Ocean'),
  workspaceTheme('sunset', 'Sunset'),
  workspaceTheme('berry', 'Berry'),
  workspaceTheme('slate', 'Slate'),
  workspaceTheme('rose', 'Rose'),
]

const DEFAULT_THEME = WORKSPACE_THEMES[0]

export function getWorkspaceTheme(
  id: string | null | undefined,
): WorkspaceTheme {
  return WORKSPACE_THEMES.find(theme => theme.id === id) ?? DEFAULT_THEME
}

// The CSS variables every accent-aware component reads (`var(--ws-accent, ...)`
// in Button, the shell, cards, ...). Kept here so the names exist in one place
// for whatever sets them: the workspace-wide scope and the edit form's preview.
export function workspaceThemeVars(theme: WorkspaceTheme): CSSProperties {
  return {
    '--ws-accent': theme.strong,
    '--ws-accent-soft': theme.soft,
    '--scrollbar-thumb': theme.strong,
    '--scrollbar-thumb-hover': theme.strong,
  } as CSSProperties
}
