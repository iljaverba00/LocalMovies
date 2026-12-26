import { computed, ref } from 'vue'
import { fetchCues } from './api'

/** Subtitles are drawn by us, so they look the same on every TV and for every stream. */
export function useSubtitles(movie, time) {
  const track = ref(null)
  const cues = ref([])
  const failed = ref(false)
  let timer = null
  let request = 0

  async function poll(current) {
    try {
      const result = await fetchCues(movie.id, track.value)
      if (current !== request) return
      failed.value = false
      cues.value = Object.freeze(result.cues)
      // Embedded subtitles arrive while the server is still reading the file.
      if (!result.complete) timer = setTimeout(() => poll(current), 1500)
    } catch (error) {
      if (current === request) failed.value = true
    }
  }

  function select(id) {
    clearTimeout(timer)
    request++
    track.value = id
    cues.value = []
    failed.value = false
    if (id) poll(request)
  }

  const text = computed(() =>
    cues.value
      .filter((cue) => cue[0] <= time.value && time.value < cue[1])
      .map((cue) => cue[2])
      .join('\n'),
  )

  return { track, text, failed, select, stop: () => select(null) }
}
