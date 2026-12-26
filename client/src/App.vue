<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { fetchMovies } from './api'
import MovieLibrary from './components/MovieLibrary.vue'
import MoviePlayer from './components/MoviePlayer.vue'

const movies = ref([])
const loading = ref(true)
const error = ref('')
const lastWatchedId = ref(null)

// The player lives at #/watch/<id>, so the TV's own Back button closes it.
const readHash = () => {
  const match = location.hash.match(/^#\/watch\/(\w+)$/)
  return match ? match[1] : null
}
const currentId = ref(readHash())
const current = computed(() => movies.value.find((m) => m.id === currentId.value))
let openedFromLibrary = false

async function load() {
  loading.value = true
  error.value = ''
  try {
    movies.value = await fetchMovies()
  } catch (e) {
    error.value = 'Cannot load the movie list. Check that the server is running.'
  } finally {
    loading.value = false
  }
}

function open(movie) {
  openedFromLibrary = true
  location.hash = `/watch/${movie.id}`
}

function close() {
  if (openedFromLibrary) history.back()
  else location.replace('#/')
}

function onHashChange() {
  if (currentId.value) lastWatchedId.value = currentId.value
  currentId.value = readHash()
  if (!currentId.value) openedFromLibrary = false
}

function onProgress(movie, position, duration) {
  movie.progress = { position, duration, updatedAt: Date.now() }
}

onMounted(() => {
  window.addEventListener('hashchange', onHashChange)
  load()
})
onBeforeUnmount(() => window.removeEventListener('hashchange', onHashChange))
</script>

<template>
  <MoviePlayer
    v-if="current"
    :key="current.id"
    :movie="current"
    @close="close"
    @progress="onProgress"
  />
  <MovieLibrary
    v-else
    :movies="movies"
    :loading="loading"
    :error="error"
    :focus-id="lastWatchedId"
    @open="open"
    @reload="load"
  />
</template>
