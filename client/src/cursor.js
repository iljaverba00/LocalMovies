const HIDE_AFTER = 10000

const { classList } = document.documentElement
let timer
let lastX
let lastY

function wake() {
  classList.remove('no-cursor')
  clearTimeout(timer)
  timer = setTimeout(() => classList.add('no-cursor'), HIDE_AFTER)
}

window.addEventListener('mousemove', (event) => {
  // Old browsers repeat the last mousemove when the page changes under a still pointer.
  // Those must not bring the pointer or the player controls back.
  if (event.screenX === lastX && event.screenY === lastY) return event.stopPropagation()
  lastX = event.screenX
  lastY = event.screenY
  wake()
}, true)
window.addEventListener('mousedown', wake, true)
wake()
