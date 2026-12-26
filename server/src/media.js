import { stat } from 'node:fs/promises'
import { FFPROBE, run } from './ffmpeg.js'

const TEXT_SUBTITLES = new Set(['subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text'])
const HDR_TRANSFERS = new Set(['smpte2084', 'arib-std-b67'])

// Matroska uses bibliographic ISO 639-2 codes that Intl does not know.
const LANGUAGE_ALIASES = {
  alb: 'sq', arm: 'hy', baq: 'eu', bur: 'my', chi: 'zh', cze: 'cs', dut: 'nl', fre: 'fr',
  geo: 'ka', ger: 'de', gre: 'el', ice: 'is', mac: 'mk', may: 'ms', per: 'fa', rum: 'ro',
  slo: 'sk', tib: 'bo', wel: 'cy',
}
const languageNames = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' })

/** "rus" / "ru" -> { code: "ru", name: "Russian" }, or null if unknown. */
export function parseLanguage(tag) {
  if (!tag || /^(und|mis|zxx|mul)$/i.test(tag)) return null
  try {
    const lower = tag.toLowerCase()
    const [code] = Intl.getCanonicalLocales(LANGUAGE_ALIASES[lower] ?? lower)
    const name = languageNames.of(code)
    return name ? { code, name } : null
  } catch {
    return null
  }
}

const hex = (n) => n.toString(16).padStart(2, '0').toUpperCase()

/** RFC 6381 codec string, so the browser can say whether it can decode the video. */
export function videoCodecString({ codec_name: codec, profile = '', level = 0, pix_fmt: pixFmt = '' }) {
  const tenBit = pixFmt.includes('10')
  if (codec === 'h264') {
    if (/4:[24]:[24]/.test(profile)) return null
    if (/high 10/i.test(profile)) return `avc1.6E00${hex(level)}`
    if (/high/i.test(profile)) return `avc1.6400${hex(level)}`
    if (/main/i.test(profile)) return `avc1.4D40${hex(level)}`
    return `avc1.42E0${hex(level)}`
  }
  if (codec === 'hevc') {
    if (/main 10/i.test(profile)) return `hvc1.2.4.L${level}.B0`
    return profile === 'Main' ? `hvc1.1.6.L${level}.B0` : null
  }
  if (codec === 'av1') return `av01.0.${String(Math.max(level, 0)).padStart(2, '0')}M.${tenBit ? '10' : '08'}`
  if (codec === 'vp9') return tenBit ? 'vp09.02.51.10' : 'vp09.00.51.08'
  if (codec === 'vp8') return 'vp8'
  return null
}

const AUDIO_CODECS = {
  aac: 'mp4a.40.2', mp3: 'mp3', ac3: 'ac-3', eac3: 'ec-3', opus: 'opus', vorbis: 'vorbis', flac: 'flac',
}

function trackLabel(stream, fallback) {
  const language = parseLanguage(stream.tags?.language)
  const title = stream.tags?.title?.trim()
  if (language && title && title.toLowerCase() !== language.name.toLowerCase()) {
    return `${language.name} – ${title}`
  }
  return language?.name || title || fallback
}

const cache = new Map()

/** Everything the player needs to know about a file. */
export async function probe(file) {
  const { size, mtimeMs } = await stat(file)
  const version = `${size}-${mtimeMs}`
  const cached = cache.get(file)
  if (cached?.version === version) return cached.info

  const { stdout } = await run(
    FFPROBE,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
    { maxBuffer: 16 * 1024 * 1024 },
  )
  const { streams, format } = JSON.parse(stdout)
  const ofType = (type) => streams.filter((s) => s.codec_type === type)
  const video = ofType('video').find((s) => !s.disposition?.attached_pic)
  if (!video) throw Object.assign(new Error('The file has no video track'), { status: 422 })

  // A movie may carry a dozen sound tracks, and only one is sent.
  const audioBitrate = ofType('audio').reduce((sum, s) => sum + (Number(s.bit_rate || s.tags?.BPS) || 0), 0)

  const info = {
    duration: Number(format.duration) || Number(video.duration) || 0,
    bitrate: Math.max(0, (Number(format.bit_rate) || 0) - audioBitrate), // of the video, roughly
    video: {
      stream: video.index,
      codec: video.codec_name,
      codecString: videoCodecString(video),
      width: video.width,
      height: video.height,
      hdr: HDR_TRANSFERS.has(video.color_transfer),
    },
    audio: ofType('audio').map((s, i) => ({
      stream: s.index,
      codec: s.codec_name,
      codecString: AUDIO_CODECS[s.codec_name] ?? null,
      channels: s.channels,
      isDefault: Boolean(s.disposition?.default),
      language: parseLanguage(s.tags?.language)?.code ?? null,
      label: trackLabel(s, `Track ${i + 1}`),
    })),
    // Image-based subtitles (PGS, VobSub) cannot be turned into text.
    subtitles: ofType('subtitle')
      .filter((s) => TEXT_SUBTITLES.has(s.codec_name))
      .map((s, i) => ({
        stream: s.index,
        language: parseLanguage(s.tags?.language)?.code ?? null,
        forced: Boolean(s.disposition?.forced),
        label: trackLabel(s, `Subtitles ${i + 1}`) + (s.disposition?.forced ? ' (forced)' : ''),
      })),
  }
  cache.set(file, { version, info })
  return info
}

/** Time of the last keyframe at or before `time`: copied video can only start there. */
export async function keyframeBefore(file, stream, time) {
  if (time <= 0) return 0
  const { stdout } = await run(FFPROBE, [
    '-v', 'error', '-select_streams', String(stream), '-read_intervals', `${time}%+#1`,
    '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file,
  ])
  const keyframe = parseFloat(stdout)
  return Number.isFinite(keyframe) ? Math.max(0, keyframe) : 0
}
