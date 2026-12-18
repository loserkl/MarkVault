import type {
  DailySummary,
  Folder,
  Note,
  NoteSummary,
  ReminderItem,
  Tag
} from '@shared/types'

const DB_NAME = 'markvault_mobile_cache_v1'
const DB_VERSION = 1

export interface OfflinePendingItem {
  id: string
  kind: 'daily_memo' | 'create_note' | 'create_reminder'
  payload: Record<string, unknown>
  createdAt: number
}

interface CacheMetaState {
  folders: Folder[]
  tags: Tag[]
  reminders: ReminderItem[]
  dailySummary: DailySummary | null
  updatedAt: number
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv')
      if (!db.objectStoreNames.contains('notes')) db.createObjectStore('notes', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('pending')) db.createObjectStore('pending', { keyPath: 'id' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function runTx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode)
    const store = tx.objectStore(storeName)
    const req = fn(store)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    tx.oncomplete = () => db.close()
    tx.onerror = () => db.close()
  })
}

export const offlineDb = {
  async saveNotesList(notes: NoteSummary[]): Promise<void> {
    try {
      await runTx('kv', 'readwrite', (s) => s.put(notes, 'notes_list'))
    } catch {
      // ignore quota/private-mode errors
    }
  },

  async getNotesList(): Promise<NoteSummary[]> {
    try {
      const res = await runTx<NoteSummary[] | undefined>('kv', 'readonly', (s) => s.get('notes_list'))
      return Array.isArray(res) ? res : []
    } catch {
      return []
    }
  },

  async saveNoteBody(note: Note): Promise<void> {
    if (note.lockedContentRedacted || note.isLocked) return
    try {
      await runTx('notes', 'readwrite', (s) => s.put(note))
    } catch {
      // ignore
    }
  },

  async getNoteBody(id: string): Promise<Note | null> {
    try {
      const res = await runTx<Note | undefined>('notes', 'readonly', (s) => s.get(id))
      return res ?? null
    } catch {
      return null
    }
  },

  async countCachedNotes(): Promise<number> {
    try {
      return await runTx<number>('notes', 'readonly', (s) => s.count())
    } catch {
      return 0
    }
  },

  async saveMeta(partial: Partial<CacheMetaState>): Promise<void> {
    try {
      const current = (await this.getMeta()) || {
        folders: [],
        tags: [],
        reminders: [],
        dailySummary: null,
        updatedAt: 0
      }
      await runTx('kv', 'readwrite', (s) =>
        s.put({ ...current, ...partial, updatedAt: Date.now() }, 'meta_state')
      )
    } catch {
      // ignore
    }
  },

  async getMeta(): Promise<CacheMetaState | null> {
    try {
      const res = await runTx<CacheMetaState | undefined>('kv', 'readonly', (s) => s.get('meta_state'))
      return res ?? null
    } catch {
      return null
    }
  },

  async enqueuePending(item: Omit<OfflinePendingItem, 'id' | 'createdAt'>): Promise<OfflinePendingItem> {
    const full: OfflinePendingItem = {
      id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: Date.now(),
      ...item
    }
    await runTx('pending', 'readwrite', (s) => s.put(full))
    return full
  },

  async listPending(): Promise<OfflinePendingItem[]> {
    try {
      const res = await runTx<OfflinePendingItem[]>('pending', 'readonly', (s) => s.getAll())
      return (res || []).sort((a, b) => a.createdAt - b.createdAt)
    } catch {
      return []
    }
  },

  async removePending(id: string): Promise<void> {
    try {
      await runTx('pending', 'readwrite', (s) => s.delete(id))
    } catch {
      // ignore
    }
  },

  async clearAll(): Promise<void> {
    try {
      const db = await openDb()
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(['kv', 'notes', 'pending'], 'readwrite')
        tx.objectStore('kv').clear()
        tx.objectStore('notes').clear()
        tx.objectStore('pending').clear()
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
        tx.onerror = () => {
          db.close()
          reject(tx.error)
        }
      })
    } catch {
      // ignore
    }
  }
}
