import { useEffect, useRef, useState } from 'react'
import { useAiStore, getAiConfig, type AiProtocol } from '@/stores/ai-store'
import { providerUrl, testConnection } from '@/lib/ai/provider'
import '../ai-editing.css'

export function AiSettingsSection() {
  const {
    enabled, setEnabled, protocol, setProtocol, baseUrl, setBaseUrl,
    apiKey, setApiKey, rememberKey, setRememberKey, model, setModel,
    maxTokens, setMaxTokens,
  } = useAiStore()
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)
  const requestRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const cancel = () => {
      requestRef.current?.abort()
      requestRef.current = null
    }
    const unsubscribe = useAiStore.subscribe(() => {
      cancel()
      setTesting(false)
      setResult(null)
    })
    return () => {
      unsubscribe()
      cancel()
    }
  }, [])

  const runTest = async () => {
    if (!useAiStore.getState().enabled || requestRef.current) return
    const request = new AbortController()
    requestRef.current = request
    setTesting(true)
    setResult(null)
    const reply = await testConnection(getAiConfig(), request.signal)
    if (requestRef.current !== request) return
    requestRef.current = null
    setTesting(false)
    setResult(reply)
  }

  return (
    <section className="ai-settings" aria-label="AI Assist">
      <div className="ai-heading">AI Assist</div>
      <div className="ai-setting">
        <span>AI Editing</span>
        <button type="button" role="switch" aria-label="AI Editing" aria-checked={enabled}
          className="ai-switch" onClick={() => setEnabled(!enabled)} />
      </div>
      <p className="ai-caption">
        Cmd+I or Ctrl+I opens an edit. Generate sends your instruction and selected text
        directly to your chosen provider. You can also choose to share nearby text, file paths
        and compiler diagnostics for each edit. Check the provider’s data retention policy first.
      </p>
      {enabled && (
        <>
          <label className="ai-setting">
            Protocol
            <select className="ai-input" value={protocol}
              onChange={(e) => setProtocol(e.target.value as AiProtocol)}>
              <option value="openai">OpenAI-compatible</option>
              <option value="anthropic">Anthropic-compatible</option>
            </select>
          </label>
          <label className="ai-setting">
            Base URL
            <input type="url" className="ai-input" value={baseUrl} spellCheck={false}
              autoComplete="off" placeholder="http://localhost:11434"
              onChange={(e) => setBaseUrl(e.target.value)} />
          </label>
          <p className="ai-caption">
            Use a trusted HTTPS server or HTTP on localhost. The server must allow browser
            requests (CORS). Changing the URL or protocol clears your key.
          </p>
          {baseUrl && !providerUrl(baseUrl) && (
            <p className="ai-error" role="alert">Use HTTPS or localhost without credentials, query or fragment.</p>
          )}
          <label className="ai-setting">
            API key
            <input type="password" className="ai-input" value={apiKey} autoComplete="off"
              placeholder="Optional for local servers" spellCheck={false}
              onChange={(e) => setApiKey(e.target.value)} />
          </label>
          <label className="ai-check">
            <input type="checkbox" checked={rememberKey} onChange={(e) => setRememberKey(e.target.checked)} />
            Save key on this device in unencrypted browser storage. Otherwise the key stays in this tab until reload.
          </label>
          <label className="ai-setting">
            Model
            <input className="ai-input" value={model} autoComplete="off" spellCheck={false}
              placeholder="Model identifier" onChange={(e) => setModel(e.target.value)} />
          </label>
          <label className="ai-setting">
            Max tokens
            <input type="number" className="ai-input" min={0} max={1_000_000}
              value={maxTokens} onChange={(e) => setMaxTokens(e.target.valueAsNumber)} />
          </label>
          <p className="ai-caption">
            Test connection sends a short sample prompt and any key you entered to your provider.
            It uses no project data.
          </p>
          <div className="ai-actions">
            <button type="button" className="ai-btn" disabled={testing || !providerUrl(baseUrl) || !model.trim()}
              onClick={() => void runTest()}>
              {testing ? 'Testing…' : 'Test connection'}
            </button>
          </div>
          {result && <div role="status" className={result.ok ? 'ai-success' : 'ai-error'}>{result.message}</div>}
        </>
      )}
    </section>
  )
}
