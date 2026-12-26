import { remoteKey } from './remote'

const HIDE_AFTER = 4000
// A pointer remote is never perfectly still: only a real movement counts.
const MIN_DISTANCE = 10 // px
const WITHIN = 500 // ms

const { classList } = document.documentElement
let timer
let from = null // where and when the current movement started

function hide() {
  clearTimeout(timer)
  classList.add('no-cursor')
}

function wake() {
  classList.remove('no-cursor')
  clearTimeout(timer)
  timer = setTimeout(hide, HIDE_AFTER)
}

window.addEventListener('mousemove', (event) => {
  const now = Date.now()
  const { screenX: x, screenY: y } = event
  const isMovement = from && now - from.at <= WITHIN
    && Math.max(Math.abs(x - from.x), Math.abs(y - from.y)) >= MIN_DISTANCE
  if (!from || isMovement || now - from.at > WITHIN) from = { x, y, at: now }
  // Neither trembling, nor the mousemove that old browsers repeat when the page changes under a
  // still pointer, may bring the pointer or the player controls back.
  if (isMovement) wake()
  else event.stopPropagation()
}, true)
window.addEventListener('mousedown', wake, true)
// The arrows and OK are in use, so the pointer is not.
window.addEventListener('keydown', (event) => {
  if (remoteKey(event)) hide()
}, true)
wake()
