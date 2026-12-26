import { create } from 'zustand'
import { get as idbGet, set as idbSet, createStore } from 'idb-keyval'
import type { AiConfig } from '@/lib/ai/provider'

const aiDb = createStore('typsmthng-ai', 'ai')
const AI_SETTINGS_KEY = 'ai-settings'

export type AiProtocol = AiConfig['protocol']

interface AiSettings extends AiConfig {
  enabled: boolean
  rememberKey: boolean
}

interface AiState extends AiSettings {
  loaded: boolean
  setEnabled: (enabled: boolean) => void
  setProtocol: (protocol: AiProtocol) => void
  setBaseUrl: (baseUrl: string) => void
  setApiKey: (apiKey: string) => void
  setRememberKey: (rememberKey: boolean) => void
  setModel: (model: string) => void
  setMaxTokens: (maxTokens: number) => void
  loadAiSettings: () => Promise<void>
}

const defaults: AiSettings = {
  enabled: false,
  protocol: 'openai',
  baseUrl: '',
  apiKey: '',
  rememberKey: false,
  model: '',
  maxTokens: 4096,
}

let pending: { timer: ReturnType<typeof setTimeout>; settings: AiSettings } | null = null
let revision = 0

async function flush() {
  if (!pending) return
  const { timer, settings } = pending
  clearTimeout(timer)
  pending = null
  try {
    await idbSet(AI_SETTINGS_KEY, settings, aiDb)
  } catch {
    console.warn('Could not save AI settings in this browser.')
  }
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', flush)

function clampTokens(value: number) {
  return Math.min(1_000_000, Math.max(0, Math.floor(value) || 0))
}

export const useAiStore = create<AiState>((set, get) => {
  const update = (fields: Partial<AiSettings>) => {
    revision += 1
    set({ ...fields, loaded: true })
    const { enabled, protocol, baseUrl, apiKey, rememberKey, model, maxTokens } = get()
    const settings = { enabled, protocol, baseUrl, apiKey: rememberKey ? apiKey : '', rememberKey, model, maxTokens }
    if (pending) clearTimeout(pending.timer)
    pending = { settings, timer: setTimeout(flush, 300) }
    // Revoke stored secrets immediately, including on a change of provider.
    if (fields.rememberKey === false || fields.apiKey === '') void flush()
  }

  return {
    ...defaults,
    loaded: false,
    setEnabled: (enabled) => update({ enabled }),
    setProtocol: (protocol) => {
      if (protocol !== get().protocol) update({ protocol, apiKey: '', rememberKey: false })
    },
    setBaseUrl: (baseUrl) => {
      if (baseUrl !== get().baseUrl) {
        update(get().apiKey || get().rememberKey ? { baseUrl, apiKey: '', rememberKey: false } : { baseUrl })
      }
    },
    setApiKey: (apiKey) => update({ apiKey }),
    setRememberKey: (rememberKey) => update({ rememberKey }),
    setModel: (model) => update({ model }),
    setMaxTokens: (maxTokens) => update({ maxTokens: clampTokens(maxTokens) }),

    loadAiSettings: async () => {
      // Returning from home must preserve unsaved fields and a tab-only key.
      if (get().loaded) return
      const atStart = revision
      try {
        const saved = await idbGet<Partial<AiSettings>>(AI_SETTINGS_KEY, aiDb)
        if (revision !== atStart || get().loaded) return
        if (!saved) return set({ loaded: true })
        const rememberKey = saved.rememberKey === true
        set({
          loaded: true,
          enabled: saved.enabled === true,
          protocol: saved.protocol === 'anthropic' ? 'anthropic' : 'openai',
          baseUrl: typeof saved.baseUrl === 'string' ? saved.baseUrl : '',
          apiKey: rememberKey && typeof saved.apiKey === 'string' ? saved.apiKey : '',
          rememberKey,
          model: typeof saved.model === 'string' ? saved.model : '',
          maxTokens: clampTokens(saved.maxTokens ?? defaults.maxTokens),
        })
        // Prior previews saved keys by default. Discard those unconsented keys.
        if (saved.apiKey && !rememberKey) update({ apiKey: '' })
      } catch {
        console.warn('Could not load AI settings in this browser.')
      }
    },
  }
})

export function getAiConfig(): AiConfig {
  const { protocol, baseUrl, apiKey, model, maxTokens } = useAiStore.getState()
  return { protocol, baseUrl: baseUrl.trim(), apiKey: apiKey.trim(), model: model.trim(), maxTokens }
}
