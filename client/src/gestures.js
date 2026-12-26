// Older browsers (Chrome < 55, Safari < 13) only get plain clicks.
export const hasPointerEvents = Boolean(window.PointerEvent)

const SLOP = 12 // px a finger may move and still count as a tap
const EDGE = 24 // px left to the browser's own "swipe to go back"
const DOUBLE_TAP = 280
const LONG_PRESS = 600

function capture(event) {
  try {
    event.currentTarget.setPointerCapture(event.pointerId)
  } catch (error) {
    // The finger is already gone
  }
}

/** Dragging along an element. Calls back with the position in it, from 0 to 1. */
export function dragHandlers({ onMove, onEnd, onCancel }) {
  let pointer = null
  const fraction = (event) => {
    const box = event.currentTarget.getBoundingClientRect()
    return Math.max(0, Math.min(1, (event.clientX - box.left) / box.width))
  }

  if (!hasPointerEvents) return { click: (event) => onEnd(fraction(event)) }
  return {
    pointerdown(event) {
      if (pointer !== null || !event.isPrimary || event.button !== 0) return
      event.preventDefault() // no text selection
      pointer = event.pointerId
      capture(event)
      onMove(fraction(event))
    },
    pointermove(event) {
      if (event.pointerId === pointer) onMove(fraction(event))
    },
    pointerup(event) {
      if (event.pointerId !== pointer) return
      pointer = null
      onEnd(fraction(event))
    },
    // Also follows pointercancel, or the element disappearing.
    lostpointercapture(event) {
      if (event.pointerId !== pointer) return
      pointer = null
      onCancel()
    },
  }
}

/**
 * Finger gestures on the picture. `side` is -1, 0 or 1 for the left, middle and right third.
 * Swipe distances are fractions of the width.
 */
export function pictureHandlers({ onTap, onDoubleTap, onSwipe, onSwipeEnd, onSwipeCancel }) {
  let pointer = null
  let start = null
  let swipeFrom = null
  let lastTap = null
  let tapTimer = null

  const distance = (event) => (event.clientX - swipeFrom) / event.currentTarget.clientWidth

  function release() {
    pointer = null
    swipeFrom = null
  }

  function cancel() {
    const wasSwiping = swipeFrom !== null
    release()
    if (wasSwiping) onSwipeCancel()
  }

  function tap(side) {
    clearTimeout(tapTimer)
    const now = Date.now()
    const repeated = side && lastTap && lastTap.side === side && now - lastTap.at < lastTap.wait
    // Once skipping, further taps continue it at a more relaxed pace.
    lastTap = { side, at: now, wait: repeated ? 600 : DOUBLE_TAP }
    if (repeated) onDoubleTap(side)
    else if (side) tapTimer = setTimeout(onTap, DOUBLE_TAP)
    else onTap()
  }

  const handlers = hasPointerEvents && {
    pointerdown(event) {
      if (event.pointerType === 'mouse') return
      if (!event.isPrimary) return cancel() // a second finger
      pointer = event.pointerId
      swipeFrom = null
      start = { x: event.clientX, y: event.clientY, at: Date.now(), moved: false }
      capture(event)
    },
    pointermove(event) {
      if (event.pointerId !== pointer) return
      if (swipeFrom === null) {
        if (start.moved) return
        const dx = Math.abs(event.clientX - start.x)
        const dy = Math.abs(event.clientY - start.y)
        if (Math.max(dx, dy) < SLOP) return
        start.moved = true
        const width = event.currentTarget.clientWidth
        if (dx < dy || start.x < EDGE || start.x > width - EDGE) return
        swipeFrom = event.clientX
      }
      onSwipe(distance(event))
    },
    pointerup(event) {
      if (event.pointerId !== pointer) return
      if (swipeFrom !== null) {
        const moved = distance(event)
        release()
        onSwipeEnd(moved)
        return
      }
      release()
      if (start.moved || Date.now() - start.at > LONG_PRESS) return
      const x = event.clientX / event.currentTarget.clientWidth
      tap(x < 1 / 3 ? -1 : x > 2 / 3 ? 1 : 0)
    },
    lostpointercapture(event) {
      if (event.pointerId === pointer) cancel()
    },
    // Otherwise the browser follows up with a click, possibly on a control that has just appeared.
    touchend(event) {
      if (event.cancelable) event.preventDefault()
    },
  }

  return { handlers: handlers || {}, stop: () => clearTimeout(tapTimer) }
}
