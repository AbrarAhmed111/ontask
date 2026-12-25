// Google's own file picker. It runs in the browser only: the person allows
// OnTask to see the files they pick and no others (drive.file), and the token
// for it never reaches our server.
// https://developers.google.com/workspace/drive/picker/guides/overview

const CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID
const API_KEY = process.env.NEXT_PUBLIC_GOOGLE_API_KEY
const PROJECT_NUMBER = process.env.NEXT_PUBLIC_GOOGLE_PROJECT_NUMBER
const SCOPE = 'https://www.googleapis.com/auth/drive.file'

export const DRIVE_AVAILABLE = Boolean(CLIENT_ID && API_KEY && PROJECT_NUMBER)

export type DriveFile = {
  name: string
  mimeType: string
  size: number
  url: string
}

type PickedDocument = {
  name?: string
  mimeType?: string
  sizeBytes?: number | string
  url?: string
}
type PickerResponse = { action?: string; docs?: PickedDocument[] }
type PickerBuilder = {
  [
    method in
      | 'setAppId'
      | 'setDeveloperKey'
      | 'setOAuthToken'
      | 'addView'
      | 'enableFeature'
  ]: (value: unknown) => PickerBuilder
} & {
  setCallback: (run: (response: PickerResponse) => void) => PickerBuilder
  build: () => { setVisible: (visible: boolean) => void }
}
type PickerApi = {
  PickerBuilder: new () => PickerBuilder
  DocsView: new () => { setIncludeFolders: (on: boolean) => unknown }
  Feature: { MULTISELECT_ENABLED: string }
}
type TokenResponse = { access_token?: string; error?: string }
type Loaded = {
  gapi?: { load: (what: string, run: () => void) => void }
  google?: {
    picker?: PickerApi
    accounts?: {
      oauth2?: {
        initTokenClient: (config: {
          client_id: string
          scope: string
          callback: (response: TokenResponse) => void
          error_callback: (error: { type?: string }) => void
        }) => { requestAccessToken: () => void }
      }
    }
  }
}
const loaded = () => window as unknown as Loaded

const scripts = new Map<string, Promise<void>>()
function loadScript(src: string): Promise<void> {
  let loading = scripts.get(src)
  if (!loading) {
    loading = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script')
      script.src = src
      script.async = true
      script.onload = () => resolve()
      script.onerror = () => {
        // The next press tries again.
        scripts.delete(src)
        script.remove()
        reject(new Error(`Couldn't load ${src}`))
      }
      document.head.appendChild(script)
    })
    scripts.set(src, loading)
  }
  return loading
}

// Loaded ahead of the press: a browser only lets Google's window open while it
// still counts as the answer to that press.
export async function preparePicker(): Promise<void> {
  await Promise.all([
    loadScript('https://accounts.google.com/gsi/client'),
    loadScript('https://apis.google.com/js/api.js').then(
      () =>
        new Promise<void>(resolve => loaded().gapi!.load('picker', resolve)),
    ),
  ])
}

// Good for this visit; asked for again when it runs out.
let token: { value: string; until: number } | null = null
const TOKEN_MS = 50 * 60 * 1000

function askForToken(): Promise<string | null> {
  if (token && token.until > Date.now()) return Promise.resolve(token.value)
  return new Promise((resolve, reject) => {
    loaded()
      .google!.accounts!.oauth2!.initTokenClient({
        client_id: CLIENT_ID!,
        scope: SCOPE,
        callback: response => {
          if (!response.access_token) return resolve(null)
          token = {
            value: response.access_token,
            until: Date.now() + TOKEN_MS,
          }
          resolve(token.value)
        },
        // Closing the window is changing one's mind, not a failure.
        error_callback: error =>
          error.type === 'popup_closed'
            ? resolve(null)
            : reject(new Error(error.type ?? 'Google sign-in failed')),
      })
      .requestAccessToken()
  })
}

export const isDriveLink = (value: string | undefined): value is string =>
  typeof value === 'string' &&
  value.length <= 2000 &&
  /^https:\/\/(docs|drive|sheets|slides)\.google\.com\/\S*$/.test(value)

export const readPicked = (docs: PickedDocument[]): DriveFile[] =>
  docs.flatMap(({ name, mimeType, sizeBytes, url }) =>
    isDriveLink(url)
      ? [
          {
            name: name?.trim() || 'Untitled',
            mimeType: mimeType || 'application/octet-stream',
            size: Math.max(0, Math.floor(Number(sizeBytes) || 0)),
            url,
          },
        ]
      : [],
  )

// Nothing chosen is an empty list.
export async function pickFromDrive(): Promise<DriveFile[]> {
  await preparePicker()
  const accessToken = await askForToken()
  if (!accessToken) return []
  const { PickerBuilder, DocsView, Feature } = loaded().google!.picker!
  return new Promise(resolve => {
    const view = new DocsView()
    view.setIncludeFolders(true)
    new PickerBuilder()
      .setAppId(PROJECT_NUMBER)
      .setDeveloperKey(API_KEY)
      .setOAuthToken(accessToken)
      .enableFeature(Feature.MULTISELECT_ENABLED)
      .addView(view)
      .setCallback(({ action, docs }) => {
        if (action === 'picked') resolve(readPicked(docs ?? []))
        else if (action === 'cancel') resolve([])
      })
      .build()
      .setVisible(true)
  })
}
