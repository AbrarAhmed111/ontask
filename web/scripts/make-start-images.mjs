// Draws public/icons/start/*.png, the first thing an iPhone shows when the
// installed app opens: the first frame of components/start/StartScreen.tsx.
//
//   node scripts/make-start-images.mjs
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { START_IMAGE_SIZES } from '../src/lib/startScreen.ts'

const folder = fileURLToPath(new URL('../public/icons/start/', import.meta.url))
await mkdir(folder, { recursive: true })

for (const [width, height, ratio] of START_IMAGE_SIZES) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width * ratio}" height="${height * ratio}" viewBox="0 0 ${width} ${height}">
    <rect width="100%" height="100%" fill="#f5f6f1"/>
    <svg x="${width / 2 - 56}" y="${height / 2 - 56}" width="112" height="112" viewBox="0 0 512 512">
      <rect width="512" height="512" rx="114" fill="#375b4b"/>
      <circle cx="243" cy="256" r="28" fill="#daf0dc"/>
    </svg>
  </svg>`
  await sharp(Buffer.from(svg))
    .png({ palette: true })
    .toFile(`${folder}${width * ratio}x${height * ratio}.png`)
}
