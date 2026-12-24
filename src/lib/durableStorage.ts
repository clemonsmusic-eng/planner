// If quota is exhausted, keep reads consistent with the most recent edit.
// Never pull over these values or silently discard them on navigation.
const unsaved = new Map<string, string>();

export const plannerStorage = {
  getItem(key: string) {
    return unsaved.get(key) ?? localStorage.getItem(key);
  },
  setItem(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
      unsaved.delete(key);
    } catch {
      if (!unsaved.size) {
        queueMicrotask(() => window.alert('Browser storage is full or blocked. Some changes are only in this window. Keep it open and download a backup from Settings → Sync.'));
      }
      unsaved.set(key, value);
    }
  },
};

export function flushStorage() {
  for (const [key, value] of unsaved) {
    localStorage.setItem(key, value);
    unsaved.delete(key);
  }
}

window.addEventListener('beforeunload', (event) => {
  if (unsaved.size) {
    event.preventDefault();
    event.returnValue = true;
  }
});
