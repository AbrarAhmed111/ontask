// The film's own background, so the page around it can be the same colour at
// every moment. Measured
// at its edges; the times are the `short30` track in OnTask-Advertisement.
type Colour = [number, number, number]
type Ground = [top: Colour, bottom: Colour]

const NIGHT: Ground = [
  [10, 18, 16],
  [8, 12, 11],
]
const FIELD: Ground = [
  [24, 66, 48],
  [16, 49, 34],
]
const GREEN: Ground = [
  [33, 84, 62],
  [18, 47, 35],
]
const PAPER: Ground = [
  [248, 249, 243],
  [224, 236, 224],
]
const VIOLET: Ground = [
  [28, 37, 57],
  [14, 30, 36],
]

// When each one starts, in seconds, with a soft change around that moment.
const TRACK: [number, Ground][] = [
  [0, NIGHT],
  [3.8, FIELD],
  [7.8, GREEN],
  [11.9, PAPER],
  [15.9, GREEN],
  [21.6, VIOLET],
  [25.8, GREEN],
]
const CHANGE = 0.7

// `ink` is readable on `bottom`.
export function filmGround(time: number) {
  let index = TRACK.length - 1
  while (index > 0 && time < TRACK[index][0] - CHANGE / 2) index--
  const [start, now] = TRACK[index]
  const before = index > 0 ? TRACK[index - 1][1] : now
  const linear = Math.min(1, (time - start + CHANGE / 2) / CHANGE)
  const part =
    linear < 0.5 ? 4 * linear ** 3 : 1 - Math.pow(2 - 2 * linear, 3) / 2
  const mix = (edge: 0 | 1) =>
    now[edge].map((value, i) =>
      Math.round(before[edge][i] + (value - before[edge][i]) * part),
    )
  const [top, bottom] = [mix(0), mix(1)]
  return {
    top: `rgb(${top.join(' ')})`,
    bottom: `rgb(${bottom.join(' ')})`,
    ink: bottom[1] > 125 ? '#18221f' : '#fff',
  }
}
