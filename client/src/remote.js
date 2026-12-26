// Remote controls send keyCodes that old TV browsers do not map to event.key.
const KEYS = {
  13: 'enter',
  27: 'back',
  8: 'back',
  461: 'back', // LG webOS
  10009: 'back', // Samsung Tizen
  32: 'playpause',
  37: 'left',
  38: 'up',
  39: 'right',
  40: 'down',
  179: 'playpause',
  10252: 'playpause',
  415: 'play',
  19: 'pause',
  413: 'stop',
  412: 'rewind',
  417: 'forward',
}

export const remoteKey = (event) => KEYS[event.keyCode]

/** Moves focus to the nearest element in the given direction. */
export function moveFocus(elements, direction) {
  const current = document.activeElement
  if (elements.indexOf(current) === -1) {
    if (elements[0]) elements[0].focus()
    return
  }

  const from = current.getBoundingClientRect()
  const horizontal = direction === 'left' || direction === 'right'
  const sign = direction === 'left' || direction === 'up' ? -1 : 1
  const centerX = (r) => r.left + r.width / 2
  const centerY = (r) => r.top + r.height / 2

  let best = null
  let bestScore = Infinity
  elements.forEach((element) => {
    if (element === current) return
    const to = element.getBoundingClientRect()
    const dx = centerX(to) - centerX(from)
    const dy = centerY(to) - centerY(from)
    const along = (horizontal ? dx : dy) * sign
    const across = Math.abs(horizontal ? dy : dx)
    if (along < 5) return
    if (horizontal && across > from.height / 2) return // stay in the row
    // Vertically, the closest row always wins; then the closest column.
    const score = horizontal ? along : along * 10 + across
    if (score < bestScore) {
      best = element
      bestScore = score
    }
  })

  if (best) {
    best.focus()
    best.scrollIntoView({ block: 'center' })
  }
}
