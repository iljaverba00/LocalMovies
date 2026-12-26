<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { posterUrl } from '../api'
import { isInProgress, watchedPercent } from '../progress'
import { moveFocus, remoteKey } from '../remote'

const props = defineProps({
  movies: { type: Array, required: true },
  loading: Boolean,
  error: { type: String, default: '' },
  focusId: { type: String, default: null },
})
const emit = defineEmits(['open', 'reload'])

const root = ref(null)

const sections = computed(() => {
  const result = []
  const started = props.movies
    .filter((m) => isInProgress(m.progress))
    .sort((a, b) => b.progress.updatedAt - a.progress.updatedAt)
    .slice(0, 6)
  if (started.length) result.push({ key: 'continue', name: 'Continue watching', movies: started })

  const folders = new Map()
  props.movies.forEach((movie) => {
    if (!folders.has(movie.folder)) folders.set(movie.folder, [])
    folders.get(movie.folder).push(movie)
  })
  folders.forEach((movies, folder) => {
    result.push({ key: `folder:${folder}`, name: folder || 'Movies', movies })
  })
  return result
})

function onKeydown(event) {
  const key = remoteKey(event)
  if (['left', 'right', 'up', 'down'].indexOf(key) === -1) return
  event.preventDefault()
  moveFocus([].slice.call(root.value.querySelectorAll('button')), key)
}

async function focusInitial() {
  await nextTick()
  if (!root.value) return
  const target =
    (props.focusId && root.value.querySelector(`[data-id="${props.focusId}"]`)) ||
    root.value.querySelector('.card')
  if (target) {
    target.focus()
    if (props.focusId) target.scrollIntoView({ block: 'center' })
  }
}

watch(() => props.movies, focusInitial)
onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  focusInitial()
})
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <main ref="root" class="library">
    <header class="library-header">
      <h1>Local Movies</h1>
      <button class="button" :disabled="loading" @click="emit('reload')">Refresh</button>
    </header>

    <p v-if="error" class="notice" role="alert">{{ error }}</p>
    <p v-else-if="loading && !movies.length" class="notice">Loading movies…</p>
    <p v-else-if="!movies.length" class="notice">
      No MKV files found. Add them to your movies folder on the computer, then choose Refresh.
    </p>

    <section v-for="section in sections" :key="section.key">
      <h2>{{ section.name }}</h2>
      <div class="cards">
        <button
          v-for="movie in section.movies"
          :key="movie.id"
          class="card"
          :data-id="movie.id"
          @click="emit('open', movie)"
        >
          <span class="poster">
            <img v-if="movie.hasPoster" :src="posterUrl(movie.id)" alt="" loading="lazy" />
            <span v-else class="poster-title" aria-hidden="true">{{ movie.title }}</span>
            <span v-if="watchedPercent(movie.progress)" class="watched">
              <span :style="{ width: watchedPercent(movie.progress) + '%' }"></span>
            </span>
          </span>
          <span class="card-title">{{ movie.title }}</span>
          <span class="card-details">{{ movie.year }}</span>
        </button>
      </div>
    </section>
  </main>
</template>
