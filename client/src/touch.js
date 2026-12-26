import { ref, watchEffect } from 'vue'
import { remoteKey } from './remote'

/**
 * Whether the viewer is using fingers rather than a remote, keyboard or mouse.
 * Media queries alone are not enough: some TV browsers claim to have a touch screen,
 * and an iPad may have a keyboard. So the last input used decides.
 */
export const touch = ref(
  navigator.maxTouchPoints > 0 && window.matchMedia('(pointer: coarse)').matches,
)

watchEffect(() => {
  document.documentElement.classList[touch.value ? 'add' : 'remove']('touch')
})

// Delayed, so that the layout does not change under the finger before its click arrives.
window.addEventListener('touchend', () => setTimeout(() => { touch.value = true }, 400), true)
window.addEventListener('keydown', (event) => {
  if (remoteKey(event)) touch.value = false
}, true)
