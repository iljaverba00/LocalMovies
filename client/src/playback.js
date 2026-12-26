import Hls from 'hls.js/light'
import { computed, ref } from 'vue'
import { closeSession, createSession } from './api'
import { preferences, setPreference } from './preferences'

const COPYABLE_AUDIO = ['aac', 'ac3', 'eac3']
const DEFAULT_HEIGHT = 1080
const CONVERTED_BITRATE = 8e6 // the most the server uses for 1080p
const BUFFER_BYTES = 30e6 // TVs have little memory, and freeze when it is full
const STALL_MS = 12000
const START_STALL_MS = 45000 // the server may need a while for the first segment
const STRUGGLE_WINDOW_MS = 120000 // two interruptions within this time: lower the quality
const SETTLE_MS = 3000 // short waits right after a jump are normal

/** Converted qualities for a movie, best first: `name` is 1080 for "1080p", `height` in pixels. */
export function convertedQualities({ width, height }) {
  // Widescreen films are cropped: 1920x800 is still "1080p".
  const full = Math.max(height, Math.round((width * 9) / 16))
  return [1080, 720, 480]
    .filter((name) => name <= full)
    .map((name) => ({ name, height: Math.round((name * height) / full / 2) * 2 }))
}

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
  let watchdog = null
  let struggles = [] // when playback was interrupted
  let settledAt = 0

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
    clearInterval(watchdog)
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
    settledAt = Infinity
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
    watchdog = watchForStalls()
    if (!Hls.isSupported()) {
      video.value.src = created.url // Safari on iPhone plays HLS itself
      video.value.load()
      return
    }
    hls = new Hls({
      startPosition: Math.max(0, position - offset),
      maxBufferLength: bufferSeconds(),
      maxBufferSize: BUFFER_BYTES,
      backBufferLength: 5,
      manifestLoadingTimeOut: 35000,
      levelLoadingTimeOut: 35000,
    })
    hls.on(Hls.Events.ERROR, (event, data) => {
      if (data.fatal) onFailure()
    })
    hls.loadSource(created.url)
    hls.attachMedia(video.value)
  }

  /** How far to load ahead: less for heavy movies, whose segments can be 20 MB each. */
  function bufferSeconds() {
    const bitrate = (mode.value === 'remux' && info.value.bitrate) || CONVERTED_BITRATE
    return Math.max(10, Math.min(40, (BUFFER_BYTES * 8) / bitrate))
  }

  /** A TV that runs out of memory stops without any error, so watch whether the picture moves. */
  function watchForStalls() {
    let lastPosition = -1
    let movedAt = Date.now()
    return setInterval(() => {
      const { currentTime, paused: stopped, ended } = video.value
      const idle = !wantsPlay || ended || seekTimer || error.value || (stopped && !loading.value)
      if (idle || currentTime !== lastPosition) {
        lastPosition = currentTime
        movedAt = Date.now()
      } else if (Date.now() - movedAt > (loadedAt ? STALL_MS : START_STALL_MS)) {
        onStall()
      }
    }, 1000)
  }

  function onStall() {
    if (!struggled()) load(time.value)
  }

  /** Once may be the network. Twice means the movie is too heavy: returns true if it was lowered. */
  function struggled() {
    const now = Date.now()
    struggles = struggles.filter((at) => now - at < STRUGGLE_WINDOW_MS).concat(now)
    if (struggles.length < 2) return false
    const converted = mode.value === 'transcode'
    const current = quality.value === 'original' ? DEFAULT_HEIGHT : quality.value
    const next = convertedQualities(info.value.video).filter((q) => !converted || q.height < current)[0]
    if (!next) return false
    // Remembered, so that the next heavy movie starts smoothly.
    const { tooHeavy } = preferences
    const bitrate = converted && tooHeavy ? tooHeavy.bitrate : info.value.bitrate
    if (bitrate) setPreference('tooHeavy', { bitrate, height: next.name })
    struggles = []
    quality.value = next.height
    load(time.value)
    return true
  }

  /** The original, unless this device could not keep up with a movie like this before. */
  function startQuality() {
    const { tooHeavy } = preferences
    if (!tooHeavy || !info.value.bitrate || info.value.bitrate < tooHeavy.bitrate * 0.9) return 'original'
    const known = convertedQualities(info.value.video).filter((q) => q.name <= tooHeavy.height)[0]
    return known ? known.height : 'original'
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
      if (!loading.value && isAvailable(target)) {
        settledAt = Date.now() + SETTLE_MS
        video.value.currentTime = target - offset
      } else load(target)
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
    struggles = []
    if (value === 'original') setPreference('tooHeavy', null) // asked for it: try again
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
      if (!loadedAt) {
        loadedAt = Date.now()
        settledAt = loadedAt + SETTLE_MS
      }
    },
    playing() {
      loading.value = false
    },
    waiting() {
      const interrupted = !loading.value && Date.now() > settledAt && !video.value.seeking && !seekTimer
      loading.value = true
      if (interrupted) struggled()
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
      quality.value = startQuality()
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
