// Whether somebody hid the "Install OnTask" banner on this device.
const KEY = 'ontask-install-hidden-v1'

export function installHidden(): boolean {
  try {
    return window.localStorage.getItem(KEY) === 'true'
  } catch {
    return false
  }
}

export function hideInstall() {
  try {
    window.localStorage.setItem(KEY, 'true')
  } catch {
    // Storage is blocked: it comes back next time.
  }
}
