/**
 * Protocol-neutral streaming client for OpenAI- and Anthropic-compatible
 * chat completion servers. Uses plain fetch + SSE parsing; no dependencies.
 */

export interface AiConfig {
  protocol: 'openai' | 'anthropic'
  baseUrl: string
  apiKey: string
  model: string
  maxTokens: number
}

export class AiRequestError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'AiRequestError'
    this.status = status
  }
}

const ANTHROPIC_VERSION = '2023-06-01'
const DEFAULT_ANTHROPIC_MAX_TOKENS = 4096
/** Time allowed for the server to return response headers. */
const STREAM_CONNECT_TIMEOUT_MS = 30_000
/** Max silence between stream chunks before the request is treated as stalled. */
const STREAM_IDLE_TIMEOUT_MS = 90_000

/** Trim whitespace and trailing slashes from a user-entered base URL. */
export function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '')
}

export function providerUrl(baseUrl: string): URL | null {
  try {
    const value = normalizeBaseUrl(baseUrl)
    const url = new URL(value)
    // Keep keys and document contents off plaintext remote connections.
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return null
    if (url.username || url.password || /[?#]/.test(value)) return null
    return url
  } catch {
    return null
  }
}

/** Compute the request endpoint, avoiding a doubled `/v1` path segment. */
export function buildEndpoint(config: Pick<AiConfig, 'protocol' | 'baseUrl'>): string {
  const url = providerUrl(config.baseUrl)
  if (!url) throw new AiRequestError(0, 'Use an HTTPS or localhost base URL without credentials, query or fragment.')
  const base = normalizeBaseUrl(url.href)
  if (config.protocol === 'anthropic') {
    return base.endsWith('/v1') ? `${base}/messages` : `${base}/v1/messages`
  }
  return base.endsWith('/v1') ? `${base}/chat/completions` : `${base}/v1/chat/completions`
}

export interface SseLine {
  kind: 'event' | 'data'
  value: string
}

/** Parse a single SSE line into an event-name or data payload line. */
export function parseSseLine(line: string): SseLine | null {
  if (line.startsWith('event:')) {
    return { kind: 'event', value: line.slice('event:'.length).trim() }
  }
  if (line.startsWith('data:')) {
    return { kind: 'data', value: line.slice('data:'.length).trim() }
  }
  return null
}

export interface SseEvent {
  /** Event name from the preceding `event:` line, if any. */
  event: string | null
  /** Raw data payload (JSON text or `[DONE]`). */
  data: string
}

/** Structural subset of ReadableStreamDefaultReader, so callers can wrap reads. */
export interface SseReader {
  read(): Promise<ReadableStreamReadResult<Uint8Array>>
  cancel(): Promise<void>
  releaseLock(): void
}

/**
 * Read an SSE byte stream to completion, invoking `onEvent` per `data:` line.
 * Returns early if `onEvent` returns `false` (stream is cancelled).
 */
export async function consumeSseStream(
  reader: SseReader,
  onEvent: (event: SseEvent) => boolean | void,
): Promise<void> {
  const decoder = new TextDecoder()
  let buffer = ''
  let currentEvent: string | null = null

  const handleLine = (rawLine: string): boolean => {
    const line = rawLine.replace(/\r$/, '')
    if (line === '') {
      currentEvent = null
      return true
    }
    const parsed = parseSseLine(line)
    if (!parsed) return true
    if (parsed.kind === 'event') {
      currentEvent = parsed.value
      return true
    }
    return onEvent({ event: currentEvent, data: parsed.value }) !== false
  }

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let newlineIndex = buffer.indexOf('\n')
      while (newlineIndex !== -1) {
        const line = buffer.slice(0, newlineIndex)
        buffer = buffer.slice(newlineIndex + 1)
        if (!handleLine(line)) {
          await reader.cancel().catch(() => {})
          return
        }
        newlineIndex = buffer.indexOf('\n')
      }
    }
    buffer += decoder.decode()
    if (buffer.length > 0) handleLine(buffer)
  } finally {
    reader.releaseLock()
  }
}

interface ErrorBody {
  error?: { message?: string; type?: string } | string
  message?: string
}

function extractErrorMessage(bodyText: string): string | null {
  try {
    const parsed = JSON.parse(bodyText) as ErrorBody
    if (parsed && typeof parsed === 'object') {
      if (typeof parsed.error === 'object' && parsed.error && typeof parsed.error.message === 'string') {
        return parsed.error.message
      }
      if (typeof parsed.error === 'string') return parsed.error
      if (typeof parsed.message === 'string') return parsed.message
    }
  } catch {
    // Not JSON — fall through to raw text.
  }
  const trimmed = bodyText.trim()
  return trimmed.length > 0 ? trimmed.slice(0, 500) : null
}

function redact(message: string, config: AiConfig) {
  return config.apiKey ? message.replaceAll(config.apiKey, '[redacted]') : message
}

function buildHeaders(config: AiConfig): Record<string, string> {
  if (config.protocol === 'anthropic') {
    return {
      'content-type': 'application/json',
      ...(config.apiKey ? { 'x-api-key': config.apiKey } : {}),
      'anthropic-version': ANTHROPIC_VERSION,
      'anthropic-dangerous-direct-browser-access': 'true',
    }
  }
  return {
    'content-type': 'application/json',
    ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}),
  }
}

function buildRequestBody(
  config: AiConfig,
  system: string,
  userPrompt: string,
  options: { stream: boolean; maxTokensOverride?: number },
): Record<string, unknown> {
  const maxTokens = options.maxTokensOverride ?? config.maxTokens
  if (config.protocol === 'anthropic') {
    return {
      model: config.model,
      max_tokens: maxTokens > 0 ? maxTokens : DEFAULT_ANTHROPIC_MAX_TOKENS,
      system,
      messages: [{ role: 'user', content: userPrompt }],
      stream: options.stream,
    }
  }
  const body: Record<string, unknown> = {
    model: config.model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: userPrompt },
    ],
    stream: options.stream,
  }
  if (maxTokens > 0) body.max_tokens = maxTokens
  return body
}

async function postCompletion(
  config: AiConfig,
  body: Record<string, unknown>,
  signal: AbortSignal | undefined,
): Promise<Response> {
  signal?.throwIfAborted()
  const endpoint = buildEndpoint(config)
  let response: Response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      headers: buildHeaders(config),
      body: JSON.stringify(body),
      signal,
    })
  } catch (err) {
    signal?.throwIfAborted()
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new AiRequestError(
      0,
      `Could not reach ${endpoint}. Check the base URL, your network, and that the server allows browser (CORS) requests.`,
    )
  }
  if (!response.ok) {
    const bodyText = await response.text().catch(() => '')
    signal?.throwIfAborted()
    const raw = extractErrorMessage(bodyText) ?? response.statusText
    const message = redact(raw, config)
    throw new AiRequestError(response.status, `HTTP ${response.status}: ${message}`)
  }
  return response
}

interface AnthropicStreamEvent {
  type?: string
  delta?: { type?: string; text?: string; stop_reason?: string }
  error?: { type?: string; message?: string }
}

interface OpenAiStreamChunk {
  choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[]
  error?: { message?: string }
}

/**
 * Stream a completion from the configured server, invoking `onDelta` for each
 * text fragment. Resolves with the full accumulated text.
 */
export async function streamCompletion(opts: {
  config: AiConfig
  system: string
  userPrompt: string
  signal: AbortSignal
  onDelta: (text: string) => void
}): Promise<string> {
  const { config, system, userPrompt, signal, onDelta } = opts
  const body = buildRequestBody(config, system, userPrompt, { stream: true })

  // Guard against servers that accept the request but stop sending data: a
  // connect timeout until headers arrive, then an idle watchdog that resets on
  // every received chunk. A flat request timeout would kill legitimately long
  // generations, so only silence is treated as a stall.
  const watchdog = new AbortController()
  let timeoutMs = 0
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null
  const armWatchdog = (ms: number) => {
    if (watchdogTimer !== null) clearTimeout(watchdogTimer)
    watchdogTimer = setTimeout(() => {
      timeoutMs = ms
      watchdog.abort()
    }, ms)
  }
  const effectiveSignal = AbortSignal.any([signal, watchdog.signal])

  let accumulated = ''
  let streamError: AiRequestError | null = null
  let complete = false
  const fail = (message: string) => {
    streamError = new AiRequestError(0, redact(message, config))
    return false
  }
  try {
    armWatchdog(STREAM_CONNECT_TIMEOUT_MS)
    const response = await postCompletion(config, body, effectiveSignal)
    if (!response.body) {
      throw new AiRequestError(0, 'Server returned no response body.')
    }

    const reader = response.body.getReader()
    const watchedReader: SseReader = {
      read: () => {
        armWatchdog(STREAM_IDLE_TIMEOUT_MS)
        return reader.read()
      },
      cancel: () => reader.cancel(),
      releaseLock: () => reader.releaseLock(),
    }

    await consumeSseStream(watchedReader, ({ event, data }) => {
      if (config.protocol === 'openai') {
        if (data === '[DONE]') {
          complete = true
          return false
        }
        let chunk: OpenAiStreamChunk
        try {
          chunk = JSON.parse(data) as OpenAiStreamChunk
        } catch {
          return fail('The server returned invalid stream data.')
        }
        if (chunk.error?.message) return fail(chunk.error.message)
        const reason = chunk.choices?.[0]?.finish_reason
        if (reason === 'length' || reason === 'content_filter') return fail('The provider cut the response short.')
        if (reason === 'stop') complete = true
        const delta = chunk.choices?.[0]?.delta?.content ?? ''
        if (delta) {
          accumulated += delta
          onDelta(delta)
        }
        return true
      }

      // Anthropic protocol
      let parsed: AnthropicStreamEvent
      try {
        parsed = JSON.parse(data) as AnthropicStreamEvent
      } catch {
        return fail('The server returned invalid stream data.')
      }
      const type = parsed.type ?? event
      if (type === 'error' || event === 'error') {
        return fail(parsed.error?.message ?? 'Server reported a stream error.')
      }
      if (type === 'message_stop') {
        complete = true
        return false
      }
      if (parsed.delta?.stop_reason === 'max_tokens') return fail('The provider cut the response short.')
      if (type === 'content_block_delta' && parsed.delta?.type === 'text_delta') {
        const delta = parsed.delta.text ?? ''
        if (delta) {
          accumulated += delta
          onDelta(delta)
        }
      }
      // thinking_delta and other block types are intentionally ignored.
      return true
    })
  } catch (err) {
    if (timeoutMs === STREAM_CONNECT_TIMEOUT_MS) {
      throw new AiRequestError(0, `Connection timed out after ${timeoutMs / 1000}s. Check the server and try again.`)
    }
    if (timeoutMs) {
      throw new AiRequestError(
        0,
        `The stream stalled (no data for ${timeoutMs / 1000}s). Check the server and try again.`,
      )
    }
    throw err
  } finally {
    if (watchdogTimer !== null) clearTimeout(watchdogTimer)
  }

  if (streamError) throw streamError
  if (signal.aborted) {
    throw new DOMException('The request was aborted.', 'AbortError')
  }
  if (!complete) throw new AiRequestError(0, 'The stream closed before the edit was complete.')
  return accumulated
}

interface AnthropicMessageResponse {
  content?: { type?: string; text?: string }[]
}

interface OpenAiChatResponse {
  choices?: { message?: { content?: string | null } }[]
}

/**
 * Send a tiny non-streaming request to validate the configuration.
 * Never throws — reports the outcome for the settings UI.
 */
export async function testConnection(config: AiConfig, signal?: AbortSignal): Promise<{ ok: boolean; message: string }> {
  if (!normalizeBaseUrl(config.baseUrl)) return { ok: false, message: 'Enter a base URL first.' }
  if (!config.model.trim()) return { ok: false, message: 'Enter a model name first.' }
  try {
    const body = buildRequestBody(config, 'You are a connectivity check. Reply with the single word OK.', 'Say OK', {
      stream: false,
      maxTokensOverride: 8,
    })
    const timeout = AbortSignal.timeout(20_000)
    const response = await postCompletion(config, body, signal ? AbortSignal.any([signal, timeout]) : timeout)
    const json: unknown = await response.json()
    signal?.throwIfAborted()
    let reply = ''
    if (config.protocol === 'anthropic') {
      const parsed = json as AnthropicMessageResponse
      reply = (parsed.content ?? [])
        .map((block) => (typeof block.text === 'string' ? block.text : ''))
        .join('')
    } else {
      const parsed = json as OpenAiChatResponse
      reply = parsed.choices?.[0]?.message?.content ?? ''
    }
    reply = reply.trim()
    return {
      ok: true,
      message: reply ? `Connected — model replied: ${redact(reply, config).slice(0, 80)}` : 'Connected.',
    }
  } catch (err) {
    if (err instanceof AiRequestError) return { ok: false, message: err.message }
    if (err instanceof DOMException && err.name === 'TimeoutError') {
      return { ok: false, message: 'Connection timed out after 20s.' }
    }
    return { ok: false, message: err instanceof Error ? err.message : 'Connection failed.' }
  }
}
