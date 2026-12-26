<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { fetchInfo, saveProgress } from '../api'
import { usePlayback } from '../playback'
import { preferences, setPreference } from '../preferences'
import { isInProgress } from '../progress'
import { moveFocus, remoteKey } from '../remote'
import { useSubtitles } from '../subtitles'
import AppIcon from './AppIcon.vue'

const props = defineProps({ movie: { type: Object, required: true } })
const emit = defineEmits(['close', 'progress'])

const HIDE_AFTER = 4000
const SAVE_EVERY = 10000

const root = ref(null)
const video = ref(null)
const buttons = ref(null)
const panel = ref(null)
const settingsButton = ref(null)
const controls = ref(true)
const panelOpen = ref(false)
const infoError = ref(false)

const player = usePlayback(props.movie, video)
const { time, duration, loading, paused, error, mode, quality, audio, info } = player
const subtitles = useSubtitles(props.movie, time)
const { track: subtitleTrack, text: subtitleText, failed: subtitlesFailed } = subtitles

const message = computed(() => (infoError.value ? 'Cannot read this movie.' : error.value))
const percent = computed(() => (duration.value ? (time.value / duration.value) * 100 : 0))
const qualities = computed(() => {
  if (!info.value) return []
  const { height, width } = info.value.video
  // Widescreen films are cropped: 1920x800 is still "1080p".
  const name = Math.max(height, Math.round((width * 9) / 16))
  const lower = [1080, 720, 480].filter((h) => h < name)
  return [{ value: 'original', label: `Original (${name}p)` }].concat(
    lower.map((h) => ({ value: Math.round((h * height) / name / 2) * 2, label: `${h}p` })),
  )
})
const modeLabel = computed(
  () => ({
    remux: 'Original video quality',
    transcode: 'Video converted for this screen',
  })[mode.value] || '',
)

let hideTimer
let lastSave = 0
let destroyed = false

function format(seconds) {
  const s = Math.floor(seconds)
  const two = (n) => (n < 10 ? `0${n}` : n)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`
}

function showControls() {
  controls.value = true
  clearTimeout(hideTimer)
  hideTimer = setTimeout(() => {
    if (paused.value || message.value || panelOpen.value) return
    controls.value = false
    // Otherwise OK on the remote would press an invisible button.
    if (root.value.contains(document.activeElement)) document.activeElement.blur()
  }, HIDE_AFTER)
}

async function start() {
  infoError.value = false
  let details
  try {
    details = await fetchInfo(props.movie.id)
  } catch (e) {
    infoError.value = true
    return
  }
  if (destroyed) return

  // An exact match first, then a regional one: "en" also accepts "en-US".
  const byLanguage = (tracks, language) =>
    language &&
    (tracks.filter((t) => t.language === language)[0] ||
      tracks.filter((t) => t.language && t.language.split('-')[0] === language.split('-')[0])[0])
  const track =
    byLanguage(details.audio, preferences.audio) ||
    details.audio.filter((a) => a.isDefault)[0] ||
    details.audio[0]
  // Forced subtitles only cover foreign dialogue, so full ones are better.
  const subtitle =
    byLanguage(details.subtitles.filter((s) => !s.forced), preferences.subtitles) ||
    byLanguage(details.subtitles, preferences.subtitles)
  if (subtitle) subtitles.select(subtitle.id)

  const { progress } = props.movie
  player.start(details, track ? track.stream : null, isInProgress(progress) ? progress.position : 0)
}

function retry() {
  if (infoError.value) start()
  else player.retry()
}

function togglePlay() {
  if (message.value) return
  if (paused.value) player.play()
  else player.pause()
  showControls()
}

function seekTo(seconds) {
  player.seek(seconds)
  showControls()
}
const seekBy = (delta) => seekTo(time.value + delta)

function seekToPointer(event) {
  const box = event.currentTarget.getBoundingClientRect()
  seekTo(((event.clientX - box.left) / box.width) * duration.value)
}

function chooseAudio(track) {
  if (track.language) setPreference('audio', track.language)
  player.setAudio(track.stream)
}

function chooseSubtitles(track) {
  if (!track || track.language) setPreference('subtitles', track ? track.language : null)
  subtitles.select(track ? track.id : null)
}

async function togglePanel() {
  panelOpen.value = !panelOpen.value
  showControls()
  await nextTick()
  if (panelOpen.value) {
    const target = panel.value.querySelector('[aria-checked="true"]') || panel.value.querySelector('button')
    if (target) target.focus()
  } else if (settingsButton.value) {
    settingsButton.value.focus()
  }
}

function onVideoClick() {
  if (panelOpen.value) togglePanel()
  else togglePlay()
}

function toggleFullscreen() {
  const active = document.fullscreenElement || document.webkitFullscreenElement
  const target = active ? document : root.value
  const action = active
    ? document.exitFullscreen || document.webkitExitFullscreen
    : target.requestFullscreen || target.webkitRequestFullscreen
  const result = action && action.call(target)
  if (result) result.catch(() => {})
}

function save() {
  // A player that never started must not overwrite the position saved by another device.
  if (destroyed || !duration.value || !player.hasPlayed()) return
  lastSave = Date.now()
  saveProgress(props.movie.id, time.value, duration.value)
  // Names the movie, because on exit the parent has already cleared the current one.
  emit('progress', props.movie, time.value, duration.value)
}

function onTimeUpdate() {
  player.events.timeupdate()
  if (!paused.value && !loading.value && Date.now() - lastSave > SAVE_EVERY) save()
}

function onPause() {
  player.events.pause()
  if (!paused.value) return
  save()
  showControls()
}

function onPlay() {
  player.events.play()
  showControls()
}

function onKeydown(event) {
  const key = remoteKey(event)
  if (!key) return
  const focused = document.activeElement
  const onButton = root.value.contains(focused) && focused.tagName === 'BUTTON'

  // Let the focused button handle OK / Space itself.
  if (onButton && (key === 'enter' || event.keyCode === 32)) return showControls()
  event.preventDefault()

  if (key === 'back' && panelOpen.value) return togglePanel()
  if (key === 'back' || key === 'stop') return emit('close')
  if (message.value) {
    if (!onButton) root.value.querySelector('.player-message button').focus()
    return
  }
  if (key === 'enter' || key === 'playpause') return togglePlay()
  if (key === 'play') return player.play()
  if (key === 'pause') return player.pause()
  if (key === 'rewind') return seekBy(-60)
  if (key === 'forward') return seekBy(60)

  showControls()
  const all = (element) => [].slice.call(element.querySelectorAll('button'))
  if (panelOpen.value) return moveFocus(all(panel.value), key)
  if (key === 'down') {
    if (!onButton) buttons.value.querySelector('button').focus()
  } else if (key === 'up') {
    if (onButton) focused.blur()
  } else if (onButton) {
    moveFocus(all(buttons.value), key)
  } else {
    seekBy(key === 'left' ? -10 : 10)
  }
}

function onPageHide() {
  save()
  player.destroy()
}

// The browser may bring back a page that was only suspended.
function onPageShow(event) {
  if (event.persisted && info.value) player.retry()
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('pagehide', onPageHide)
  window.addEventListener('pageshow', onPageShow)
  showControls()
  start()
})

onBeforeUnmount(() => {
  save()
  destroyed = true
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('pagehide', onPageHide)
  window.removeEventListener('pageshow', onPageShow)
  clearTimeout(hideTimer)
  subtitles.stop()
  player.destroy()
})
</script>

<template>
  <div ref="root" class="player" :class="{ idle: !controls }" @mousemove="showControls">
    <video
      ref="video"
      preload="auto"
      playsinline
      @click="onVideoClick"
      @loadedmetadata="player.events.loadedmetadata"
      @canplay="player.events.canplay"
      @playing="player.events.playing"
      @waiting="player.events.waiting"
      @timeupdate="onTimeUpdate"
      @play="onPlay"
      @pause="onPause"
      @error="player.events.error"
    ></video>

    <div v-if="subtitleText" class="subtitles" :class="{ raised: controls }">
      <span>{{ subtitleText }}</span>
    </div>

    <div v-if="message" class="player-message" role="alert">
      <p>{{ message }}</p>
      <button class="button primary" @click="retry">Try again</button>
    </div>
    <div v-else-if="loading" class="spinner" role="status" aria-label="Loading"></div>

    <div class="player-top">
      <button class="icon-button" aria-label="Back to movies" @click="emit('close')">
        <AppIcon name="back" />
      </button>
      <span class="player-title">{{ movie.title }}</span>
    </div>

    <div v-if="panelOpen && info" ref="panel" class="panel" role="dialog" aria-label="Audio, subtitles and quality">
      <div v-if="info.audio.length" class="panel-column" role="radiogroup" aria-label="Audio">
        <h3>Audio</h3>
        <button
          v-for="track in info.audio"
          :key="track.stream"
          class="option"
          role="radio"
          :aria-checked="String(track.stream === audio)"
          @click="chooseAudio(track)"
        >
          <AppIcon name="check" /><span>{{ track.label }}</span>
        </button>
      </div>
      <div class="panel-column" role="radiogroup" aria-label="Subtitles">
        <h3>Subtitles</h3>
        <button class="option" role="radio" :aria-checked="String(!subtitleTrack)" @click="chooseSubtitles(null)">
          <AppIcon name="check" /><span>Off</span>
        </button>
        <button
          v-for="track in info.subtitles"
          :key="track.id"
          class="option"
          role="radio"
          :aria-checked="String(track.id === subtitleTrack)"
          @click="chooseSubtitles(track)"
        >
          <AppIcon name="check" /><span>{{ track.label }}</span>
        </button>
        <p v-if="subtitlesFailed" class="muted">Cannot load these subtitles.</p>
      </div>
      <div class="panel-column" role="radiogroup" aria-label="Quality">
        <h3>Quality</h3>
        <button
          v-for="option in qualities"
          :key="option.value"
          class="option"
          role="radio"
          :aria-checked="String(option.value === quality)"
          @click="player.setQuality(option.value)"
        >
          <AppIcon name="check" /><span>{{ option.label }}</span>
        </button>
        <p class="muted">{{ modeLabel }}</p>
      </div>
    </div>

    <div v-show="!message" class="player-bottom">
      <div class="timeline" @click="seekToPointer">
        <div class="timeline-track">
          <div class="timeline-fill" :style="{ width: percent + '%' }"></div>
        </div>
        <div class="timeline-thumb" :style="{ left: percent + '%' }"></div>
      </div>
      <div class="player-row">
        <div ref="buttons" class="player-buttons">
          <button class="icon-button main" :aria-label="paused ? 'Play' : 'Pause'" @click="togglePlay">
            <AppIcon :name="paused ? 'play' : 'pause'" />
          </button>
          <button class="icon-button" aria-label="Back 10 seconds" @click="seekBy(-10)">
            <AppIcon name="rewind" />
          </button>
          <button class="icon-button" aria-label="Forward 30 seconds" @click="seekBy(30)">
            <AppIcon name="forward" />
          </button>
          <button class="icon-button" aria-label="Start over" @click="seekTo(0)">
            <AppIcon name="restart" />
          </button>
          <button ref="settingsButton" class="icon-button wide" :aria-expanded="String(panelOpen)" @click="togglePanel">
            <AppIcon name="settings" /><span>Audio &amp; subtitles</span>
          </button>
          <button class="icon-button" aria-label="Fullscreen" @click="toggleFullscreen">
            <AppIcon name="fullscreen" />
          </button>
        </div>
        <span class="player-time">{{ format(time) }} / {{ format(duration) }}</span>
      </div>
    </div>
  </div>
</template>
