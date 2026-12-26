// The animated screen the installed app opens with
// (components/start/StartScreen.tsx). It is in every page the server sends and
// shows only while <html> has this attribute, so a browser tab never sees it.
export const STARTING = 'data-starting'
const STARTED_KEY = 'ontask-started-v1'
// The page takes it away itself. This is for a page whose scripts never load.
const AT_MOST_MS = 8000

// Runs in <head> before the first paint. Once for each window that opens: a
// reload, or coming back from signing in with Google, goes straight to the page.
export const START_SCRIPT = `(function(){try{if(!(matchMedia('(display-mode: standalone)').matches||navigator.standalone===true)||sessionStorage.getItem('${STARTED_KEY}'))return;sessionStorage.setItem('${STARTED_KEY}','1');var e=document.documentElement;e.setAttribute('${STARTING}','');setTimeout(function(){e.removeAttribute('${STARTING}')},${AT_MOST_MS})}catch(e){}})()`

// What an iPhone shows from the tap on the icon until the page is there; without
// a picture of exactly its size it shows a blank screen. Width, height and
// pixel ratio. scripts/make-start-images.mjs draws them: run it after a change.
export const START_IMAGE_SIZES = [
  [320, 568, 2],
  [375, 667, 2],
  [414, 736, 3],
  [375, 812, 3],
  [414, 896, 2],
  [414, 896, 3],
  [390, 844, 3],
  [428, 926, 3],
  [393, 852, 3],
  [430, 932, 3],
  [402, 874, 3],
  [420, 912, 3],
  [440, 956, 3],
] as const

export const startImages = START_IMAGE_SIZES.map(([width, height, ratio]) => ({
  url: `/icons/start/${width * ratio}x${height * ratio}.png`,
  media: `(device-width: ${width}px) and (device-height: ${height}px) and (-webkit-device-pixel-ratio: ${ratio}) and (orientation: portrait)`,
}))
