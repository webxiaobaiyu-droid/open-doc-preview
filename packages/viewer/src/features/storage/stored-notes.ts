import { storageKey } from './local-settings.js'

export const notesCleared = new EventTarget()
export function clearStoredNotes() {
  const prefix = storageKey('notes:')
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const key = localStorage.key(i)
    if (key?.startsWith(prefix)) {
      localStorage.removeItem(key)
    }
  }
  notesCleared.dispatchEvent(new Event('clear'))
}
