import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

/**
 * Minimal fixed-row-height windowing. Attach `ref` and `onScroll` to the scroll container; render rows
 * `start..end` between `padTop` and `padBottom` spacers.
 */
export function useVirtual(count: number, rowH: number, overscan = 10) {
  const ref = useRef<HTMLDivElement>(null)
  const [state, setState] = useState({ top: 0, height: 600 })

  const measure = useCallback(() => {
    const el = ref.current
    if (el) setState((s) => (s.top === el.scrollTop && s.height === el.clientHeight ? s : { top: el.scrollTop, height: el.clientHeight }))
  }, [])

  useLayoutEffect(measure, [measure, count])
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [measure])

  const start = Math.max(0, Math.floor(state.top / rowH) - overscan)
  const end = Math.min(count, Math.ceil((state.top + state.height) / rowH) + overscan)

  const scrollToIndex = useCallback(
    (i: number) => {
      const el = ref.current
      if (!el || i < 0) return
      const y = i * rowH
      if (y < el.scrollTop) el.scrollTop = y
      else if (y + rowH > el.scrollTop + el.clientHeight) el.scrollTop = y + rowH - el.clientHeight
    },
    [rowH],
  )

  return { ref, onScroll: measure, start, end, padTop: start * rowH, padBottom: Math.max(0, (count - end) * rowH), scrollToIndex }
}
