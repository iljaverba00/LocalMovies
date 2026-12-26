<script setup>
import { computed } from 'vue'
import { posterUrl, stillUrl } from '../api'
import { timeLeft, watchedPercent } from '../progress'
import AppIcon from './AppIcon.vue'

const props = defineProps({
  movie: { type: Object, required: true },
  portrait: Boolean,
})

const percent = computed(() => watchedPercent(props.movie.progress))
const details = computed(() =>
  [props.movie.year, timeLeft(props.movie.progress)].filter(Boolean).join(' · '),
)
const hide = (event) => { event.target.style.display = 'none' }
</script>

<template>
  <button class="card" :class="{ portrait }" :data-id="movie.id">
    <span class="art">
      <!-- Stays visible when there is no picture -->
      <span class="art-title" aria-hidden="true">{{ movie.title }}</span>
      <template v-if="movie.hasPoster">
        <template v-if="!portrait">
          <span class="art-base"></span>
          <img class="art-backdrop" :src="posterUrl(movie.id)" alt="" loading="lazy" @error="hide" />
        </template>
        <img :class="{ whole: !portrait }" :src="posterUrl(movie.id)" alt="" loading="lazy" @error="hide" />
      </template>
      <img v-else :src="stillUrl(movie.id)" alt="" loading="lazy" @error="hide" />
      <span v-if="percent === 100" class="seen" role="img" aria-label="Watched"><AppIcon name="check" /></span>
      <span v-else-if="percent" class="watched"><span :style="{ width: percent + '%' }"></span></span>
    </span>
    <span class="card-title">{{ movie.title }}</span>
    <span class="card-details">{{ details }}</span>
  </button>
</template>
