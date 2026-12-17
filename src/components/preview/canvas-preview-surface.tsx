import { useCallback, useState } from 'react'
import type { PageDimension } from '@/lib/compiler'
import { computePixelPerPt, renderVectorPageToCanvas } from '@/lib/page-renderer'

const RESIZE_DEBOUNCE_MS = 150
const EAGER_RENDER_PAGE_COUNT = 2
const VISIBILITY_ROOT_MARGIN = '320px 0px'

let artifactRevisionCounter = 0
const artifactRevisions = new WeakMap<Uint8Array, number>()

/** Monotonically-increasing revision per compile artifact identity. */
function getArtifactRevision(vectorData: Uint8Array): number {
  let revision = artifactRevisions.get(vectorData)
  if (revision === undefined) {
    revision = ++artifactRevisionCounter
    artifactRevisions.set(vectorData, revision)
  }
  return revision
}

function CanvasPreviewPage({
  vectorData,
  page,
  pageIndex,
  pixelPerPt,
}: {
  vectorData: Uint8Array
  page: PageDimension
  pageIndex: number
  pixelPerPt: number
}) {
  // Without IntersectionObserver support, treat every page as visible.
  const [isVisible, setIsVisible] = useState(() => typeof IntersectionObserver === 'undefined')
  const pageOffset = page.pageOffset ?? pageIndex
  const renderKey = `${getArtifactRevision(vectorData)}:${pageOffset}:${pixelPerPt}`

  // Track live visibility so offscreen pages skip repaints on new compiles and
  // re-render lazily when scrolled back into view.
  const observeVisibility = useCallback((host: HTMLDivElement | null) => {
    if (!host || typeof IntersectionObserver === 'undefined') return

    const observer = new IntersectionObserver(
      (entries) => setIsVisible(entries.some((entry) => entry.isIntersecting)),
      { rootMargin: VISIBILITY_ROOT_MARGIN },
    )

    observer.observe(host)
    return () => observer.disconnect()
  }, [])

  const paint = useCallback((canvas: HTMLCanvasElement | null) => {
    if (!canvas) return

    // The first pages render eagerly so the initial paint does not wait for
    // the observer's first callback.
    const eagerInitial = pageIndex < EAGER_RENDER_PAGE_COUNT && !canvas.dataset.renderKey
    if (!isVisible && !eagerInitial) return
    if (canvas.dataset.renderKey === renderKey) return

    canvas.dataset.renderKey = renderKey

    void renderVectorPageToCanvas(
      vectorData,
      pageOffset,
      canvas,
      {
        backgroundColor: '#ffffff',
        pixelPerPt,
        widthPt: page.width,
        heightPt: page.height,
        renderKey,
      },
    ).catch((err) => {
      if (canvas.dataset.renderKey !== renderKey) return
      delete canvas.dataset.renderKey
      if (canvas.isConnected) console.error('Failed to render canvas preview page', pageIndex + 1, err)
    })
  }, [isVisible, renderKey, vectorData, pageOffset, pixelPerPt, pageIndex, page.width, page.height])

  return (
    <div
      ref={observeVisibility}
      className="canvas-preview-page"
      data-page-index={pageIndex}
      style={{
        background: '#ffffff',
        boxShadow: '0 1px 3px rgba(0,0,0,0.3), 0 0 0 1px rgba(0,0,0,0.08)',
        width: '100%',
        aspectRatio: `${page.width} / ${page.height}`,
      }}
    >
      <canvas
        role="img"
        aria-label={`Preview page ${pageIndex + 1}`}
        ref={paint}
        style={{
          display: 'block',
          width: '100%',
          height: 'auto',
        }}
      />
    </div>
  )
}

export function CanvasPreviewSurface({
  vectorData,
  pageDimensions,
}: {
  vectorData: Uint8Array
  pageDimensions: PageDimension[]
}) {
  const [surfaceWidth, setSurfaceWidth] = useState(0)
  const [devicePixelRatio, setDevicePixelRatio] = useState(() => window.devicePixelRatio || 1)

  const observeSurface = useCallback((el: HTMLDivElement | null) => {
    if (!el) return

    const measure = () => {
      setSurfaceWidth(el.clientWidth)
      setDevicePixelRatio(window.devicePixelRatio || 1)
    }
    measure()

    let debounceTimer: ReturnType<typeof setTimeout> | null = null
    const scheduleMeasure = () => {
      if (debounceTimer) clearTimeout(debounceTimer)
      debounceTimer = setTimeout(() => {
        debounceTimer = null
        measure()
      }, RESIZE_DEBOUNCE_MS)
    }

    const observer = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(scheduleMeasure)
      : null
    observer?.observe(el)
    window.addEventListener('resize', scheduleMeasure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', scheduleMeasure)
      if (debounceTimer) clearTimeout(debounceTimer)
    }
  }, [])

  return (
    <div
      ref={observeSurface}
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
      }}
    >
      {pageDimensions.map((page, pageIndex) => (
        <CanvasPreviewPage
          key={`${page.pageOffset ?? pageIndex}-${page.width}-${page.height}`}
          vectorData={vectorData}
          page={page}
          pageIndex={pageIndex}
          pixelPerPt={computePixelPerPt(surfaceWidth, page.width, devicePixelRatio)}
        />
      ))}
    </div>
  )
}
