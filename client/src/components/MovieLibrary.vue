<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { stillUrl } from '../api'
import { isInProgress, timeLeft, watchedPercent } from '../progress'
import { moveFocus, remoteKey } from '../remote'
import { touch } from '../touch'
import AppIcon from './AppIcon.vue'
import MovieCard from './MovieCard.vue'

const props = defineProps({
  movies: { type: Array, required: true },
  loading: Boolean,
  error: { type: String, default: '' },
  focusId: { type: String, default: null },
})
const emit = defineEmits(['open', 'reload'])

const root = ref(null)

const started = computed(() =>
  props.movies
    .filter((m) => isInProgress(m.progress))
    .sort((a, b) => b.progress.updatedAt - a.progress.updatedAt),
)
// The movie to go on with, or else the next one not seen yet.
const featured = computed(
  () => started.value[0] || props.movies.filter((m) => !watchedPercent(m.progress))[0] || props.movies[0],
)
const featuredDetails = computed(() => {
  const { year, folder, progress } = featured.value
  return [year, folder, timeLeft(progress)].filter(Boolean).join(' · ')
})

const sections = computed(() => {
  const result = []
  // The first one is already featured.
  const others = started.value.slice(1, 9)
  if (others.length) result.push({ key: 'continue', name: 'Continue watching', movies: others })

  const folders = new Map()
  props.movies.forEach((movie) => {
    if (!folders.has(movie.folder)) folders.set(movie.folder, [])
    folders.get(movie.folder).push(movie)
  })
  folders.forEach((movies, folder) => {
    result.push({ key: `folder:${folder}`, name: folder || 'Movies', movies, count: movies.length })
  })
  result.forEach((section) => {
    // Upright posters only look right when the whole section has them.
    section.portrait = section.movies.every((m) => m.hasPoster)
  })
  return result
})

const hide = (event) => { event.target.style.display = 'none' }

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
    root.value.querySelector('[data-id]')
  if (target) {
    // Fingers need no starting point, and focusing would scroll the page.
    if (!touch.value) target.focus()
    if (props.focusId && !target.closest('.hero')) target.scrollIntoView({ block: 'center' })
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
  <main ref="root" class="library" :class="{ 'has-hero': featured }">
    <header class="library-header">
      <h1><img src="/favicon.svg" alt="" />Local Movies</h1>
      <button class="icon-button" :class="{ busy: loading }" :disabled="loading" aria-label="Refresh" @click="emit('reload')">
        <AppIcon name="refresh" />
      </button>
    </header>

    <div v-if="featured" class="hero">
      <img
        :key="featured.id"
        class="hero-picture"
        :src="stillUrl(featured.id, 'large')"
        alt=""
        @error="hide"
      />
      <div class="hero-content">
        <h2>{{ featured.title }}</h2>
        <p v-if="featuredDetails">{{ featuredDetails }}</p>
        <div v-if="started.length" class="hero-progress">
          <span :style="{ width: watchedPercent(featured.progress) + '%' }"></span>
        </div>
        <button class="button primary" :data-id="featured.id" @click="emit('open', featured)">
          <AppIcon name="play" /><span>{{ started.length ? 'Resume' : 'Play' }}</span>
        </button>
      </div>
    </div>

    <p v-if="error" class="notice" role="alert">{{ error }}</p>
    <p v-else-if="loading && !movies.length" class="notice">Loading movies…</p>
    <p v-else-if="!movies.length" class="notice">
      No MKV files found. Add them to your movies folder on the computer, then choose Refresh.
    </p>

    <section v-for="section in sections" :key="section.key">
      <h2>{{ section.name }}<span v-if="section.count" class="count">{{ section.count }}</span></h2>
      <div class="cards" :class="{ row: section.key === 'continue' }">
        <MovieCard
          v-for="movie in section.movies"
          :key="movie.id"
          :movie="movie"
          :portrait="section.portrait"
          @click="emit('open', movie)"
        />
      </div>
    </section>
  </main>
</template>
