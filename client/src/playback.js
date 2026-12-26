import Hls from 'hls.js/light'
import { computed, ref } from 'vue'
import { closeSession, createSession } from './api'
import { preferences } from './preferences'

const COPYABLE_AUDIO = ['aac', 'ac3', 'eac3']
const DEFAULT_HEIGHT = 1080

/**
 * Browsers cannot open MKV, so the server repackages it as HLS on the fly:
 *   remux     original video, untouched: fast and no quality loss
 *   transcode video converted to H.264, if this browser cannot decode the original
 */
export function usePlayback(movie, video) {
  const time = ref(0)
  const loading = ref(true)
  const paused = ref(true)
  const error = ref('')
  const mode = ref('')
  const quality = ref('original') // or a height in pixels
  const audio = ref(null) // stream index
  const evenVolume = ref(preferences.evenVolume) // the server levels loud and quiet scenes
  const info = ref(null)
  const duration = computed(() => (info.value ? info.value.duration : 0))

  let hls = null
  let session = null
  let offset = 0 // movie time at which the current stream starts
  let request = 0 // guards against outdated async results
  let wantsPlay = true
  let seekTimer = null
  let loadedAt = 0
  let failed = {}
  let hasPlayed = false

  const audioTrack = () => info.value.audio.filter((a) => a.stream === audio.value)[0]

  const canDecode = (codec, kind) => {
    if (!codec) return false
    const type = `${kind}/mp4; codecs="${codec}"`
    if (Hls.isSupported()) return (window.MediaSource || window.ManagedMediaSource).isTypeSupported(type)
    return Boolean(video.value.canPlayType(type))
  }

  function pickMode() {
    const { codecString } = info.value.video
    if (quality.value === 'original' && !failed.remux && canDecode(codecString, 'video')) return 'remux'
    return failed.transcode ? null : 'transcode'
  }

  function tearDown() {
    clearTimeout(seekTimer)
    seekTimer = null
    if (hls) hls.destroy()
    hls = null
    if (session) closeSession(session)
    session = null
  }

  function play() {
    wantsPlay = true
    const result = video.value.play()
    if (!result) return
    result.catch((e) => {
      // Phones may block autoplay, and then load nothing until the user presses Play.
      if (e.name === 'NotAllowedError') loading.value = false
    })
  }

  function pause() {
    wantsPlay = false
    video.value.pause()
  }

  async function load(position) {
    const current = ++request
    tearDown()
    video.value.pause()
    time.value = position
    loading.value = true
    error.value = ''
    loadedAt = 0
    mode.value = pickMode()
    if (!mode.value) {
      loading.value = false
      error.value = 'This browser cannot play the movie, even after converting it to H.264.'
      return
    }

    const track = audioTrack()
    let created
    try {
      created = await createSession(movie.id, {
        start: position,
        audio: track ? track.stream : null,
        copyVideo: mode.value === 'remux',
        copyAudio: Boolean(
          track && COPYABLE_AUDIO.indexOf(track.codec) !== -1 && canDecode(track.codecString, 'audio'),
        ),
        evenVolume: evenVolume.value,
        height: quality.value === 'original' ? DEFAULT_HEIGHT : quality.value,
      })
    } catch (e) {
      if (current !== request) return
      loading.value = false
      error.value = 'Lost connection to the server.'
      return
    }
    if (current !== request) return closeSession(created.id)

    session = created.id
    offset = created.offset
    if (!Hls.isSupported()) {
      video.value.src = created.url // Safari on iPhone plays HLS itself
      video.value.load()
      return
    }
    hls = new Hls({
      startPosition: Math.max(0, position - offset),
      maxBufferLength: 40,
      backBufferLength: 60, // TVs have little memory
      manifestLoadingTimeOut: 35000,
      levelLoadingTimeOut: 35000,
    })
    hls.on(Hls.Events.ERROR, (event, data) => {
      if (data.fatal) onFailure()
    })
    hls.loadSource(created.url)
    hls.attachMedia(video.value)
  }

  function onFailure() {
    if (error.value) return
    // It played fine before, so the connection dropped or the TV was asleep: reconnect.
    const wasPlaying = loadedAt && Date.now() - loadedAt > 10000
    if (!wasPlaying) failed[mode.value] = true
    load(time.value)
  }

  /** Whether the current stream already covers this position. */
  function isAvailable(position) {
    const target = position - offset
    const { buffered, currentTime } = video.value
    for (let i = 0; i < buffered.length; i++) {
      if (target >= buffered.start(i) && target <= buffered.end(i)) return true
    }
    const level = hls && hls.levels[0]
    return Boolean(level && level.details && target >= currentTime && target < level.details.edge - 1)
  }

  function seek(position) {
    if (!duration.value || error.value) return
    const target = Math.max(0, Math.min(position, duration.value - 1))
    time.value = target
    clearTimeout(seekTimer)
    // Holding an arrow key sends many seeks; only the last one matters.
    seekTimer = setTimeout(() => {
      seekTimer = null
      if (!loading.value && isAvailable(target)) video.value.currentTime = target - offset
      else load(target)
    }, 250)
  }

  function setAudio(stream) {
    if (stream === audio.value) return
    audio.value = stream
    failed = {}
    load(time.value)
  }

  function setEvenVolume(value) {
    if (value === evenVolume.value) return
    evenVolume.value = value
    failed = {}
    load(time.value)
  }

  function setQuality(value) {
    if (value === quality.value) return
    quality.value = value
    failed = {}
    load(time.value)
  }

  const events = {
    loadedmetadata() {
      const target = Math.max(0, time.value - offset)
      if (!hls && target > 0) video.value.currentTime = target
      if (wantsPlay) play()
    },
    canplay() {
      loading.value = false
      hasPlayed = true
      if (!loadedAt) loadedAt = Date.now()
    },
    playing() {
      loading.value = false
    },
    waiting() {
      loading.value = true
    },
    timeupdate() {
      // While loading or seeking, `time` already holds the target.
      if (seekTimer || !loadedAt || video.value.seeking) return
      time.value = offset + video.value.currentTime
    },
    play() {
      paused.value = false
    },
    pause() {
      if (loadedAt) paused.value = true
    },
    error() {
      // hls.js reports its own errors
      if (!hls && video.value.getAttribute('src')) onFailure()
    },
  }

  return {
    time, duration, loading, paused, error, mode, quality, audio, evenVolume, info, events,
    play,
    pause,
    seek,
    setAudio,
    setEvenVolume,
    setQuality,
    hasPlayed: () => hasPlayed,
    start(movieInfo, audioStream, position) {
      info.value = movieInfo
      audio.value = audioStream
      return load(position)
    },
    retry() {
      failed = {}
      return load(time.value)
    },
    destroy() {
      request++
      loadedAt = 0 // resetting the video fires events that must not move `time`
      tearDown()
      // Releases the connection and the TV's hardware decoder.
      video.value.pause()
      video.value.removeAttribute('src')
      video.value.load()
    },
  }
}
