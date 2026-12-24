// One CSS colour that is `light` in light mode and `dark` in dark mode, for a
// colour that comes from data and is set in a `style` attribute (a workspace's
// accent), where a stylesheet rule can't choose between two values.
//
// It relies on two switches in globals.css. The one for the current mode is
// invalid, so its fallback is used; the other is empty and disappears.
export function themed(light: string, dark: string): string {
  return `var(--light-only,${light}) var(--dark-only,${dark})`
}
