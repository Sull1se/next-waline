export type BoundedBodyResult =
  { ok: true; text: string } | { ok: false; reason: 'too-large' | 'timeout' | 'read-error' }

export interface ReadBoundedBodyOptions {
  contentLength?: string | null
  signal?: AbortSignal
  timeoutMs?: number
}

function cancelStreamWithoutWaiting(stream: ReadableStream<Uint8Array> | null): void {
  if (!stream || stream.locked) return
  try {
    void stream.cancel().catch(() => undefined)
  } catch {
    // Best effort. The caller has already abandoned the stream.
  }
}

function cancelReaderWithoutWaiting(reader: ReadableStreamDefaultReader<Uint8Array>): void {
  try {
    void reader.cancel().catch(() => undefined)
  } catch {
    // Best effort. The caller has already abandoned the stream.
  }
}

function releaseReader(reader: ReadableStreamDefaultReader<Uint8Array>): void {
  try {
    reader.releaseLock()
  } catch {
    // Best effort. The caller has already abandoned the stream.
  }
}

// Count actual bytes, even when the declared length is smaller. Never wait on a stalled cancellation.
export async function readBoundedUtf8Body(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  options: ReadBoundedBodyOptions = {}
): Promise<BoundedBodyResult> {
  const declaredLength = Number(options.contentLength ?? '')
  if (Number.isSafeInteger(declaredLength) && declaredLength >= 0 && declaredLength > maxBytes) {
    cancelStreamWithoutWaiting(stream)
    return { ok: false, reason: 'too-large' }
  }
  if (!stream) return { ok: true, text: '' }

  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let abortListener: (() => void) | undefined
  let pendingRead: Promise<ReadableStreamReadResult<Uint8Array>> | undefined
  let interrupted = false
  let resolveInterrupt!: () => void
  const interrupt = new Promise<void>((resolve) => {
    resolveInterrupt = resolve
  })
  const interruptOnce = () => {
    if (interrupted) return
    interrupted = true
    resolveInterrupt()
  }

  if (options.timeoutMs !== undefined) {
    timer = setTimeout(interruptOnce, Math.max(0, options.timeoutMs))
  }
  if (options.signal) {
    abortListener = interruptOnce
    if (options.signal.aborted) interruptOnce()
    else options.signal.addEventListener('abort', abortListener, { once: true })
  }

  try {
    if (interrupted) {
      cancelReaderWithoutWaiting(reader)
      return { ok: false, reason: 'timeout' }
    }

    while (true) {
      pendingRead = reader.read()
      const outcome = await Promise.race([
        pendingRead.then(
          (value) => ({ kind: 'read' as const, value }),
          () => ({ kind: 'error' as const })
        ),
        interrupt.then(() => ({ kind: 'timeout' as const })),
      ])
      if (outcome.kind === 'timeout') {
        cancelReaderWithoutWaiting(reader)
        return { ok: false, reason: 'timeout' }
      }
      pendingRead = undefined
      if (outcome.kind === 'error') return { ok: false, reason: 'read-error' }
      if (outcome.value.done) break

      const chunk = outcome.value.value
      if (!chunk) continue
      totalBytes += chunk.byteLength
      if (totalBytes > maxBytes) {
        cancelReaderWithoutWaiting(reader)
        return { ok: false, reason: 'too-large' }
      }
      chunks.push(chunk)
    }

    const bytes = new Uint8Array(totalBytes)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    return { ok: true, text: new TextDecoder().decode(bytes) }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    if (options.signal && abortListener) {
      options.signal.removeEventListener('abort', abortListener)
    }
    if (pendingRead) {
      void pendingRead.finally(() => releaseReader(reader)).catch(() => undefined)
    } else {
      releaseReader(reader)
    }
  }
}
