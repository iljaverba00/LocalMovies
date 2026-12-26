import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { FFMPEG } from './ffmpeg.js'
import { keyframeBefore } from './media.js'

const SEGMENT_SECONDS = 3
const MAX_AHEAD = 40 // segments prepared ahead of the viewer before ffmpeg is paused
const KEEP_BEHIND = 10
const IDLE_MS = 90_000
const START_TIMEOUT_MS = 30_000
const canPause = process.platform !== 'win32'

const BITRATES = [[480, 3], [720, 6], [1080, 12], [2160, 30]] // Mbit/s

export const TONEMAP = [
  'zscale=t=linear:npl=100', 'format=gbrpf32le', 'zscale=p=bt709',
  'tonemap=tonemap=hable:desat=0', 'zscale=t=bt709:m=bt709:r=tv',
]

// Lifts quiet scenes and lowers loud ones, then softens the peaks that remain.
const EVEN_VOLUME = [
  'aformat=channel_layouts=stereo',
  'dynaudnorm=f=200:g=7:m=20:r=0.12:p=0.9',
  'acompressor=threshold=0.1:ratio=4:attack=10:release=250:makeup=1.6',
  'alimiter=limit=0.9:level=0',
].join(',')

function videoArgs({ info, copyVideo, height, encoder }) {
  if (copyVideo) return ['-c:v', 'copy', ...(info.video.codec === 'hevc' ? ['-tag:v', 'hvc1'] : [])]

  const target = Math.min(height, info.video.height)
  const filters = ['yadif=deint=interlaced', `scale=-2:${target - (target % 2)}`]
  if (info.video.hdr) filters.push(...TONEMAP)
  filters.push('format=yuv420p')

  const mbit = BITRATES.find(([limit]) => target <= limit)?.[1] ?? 30
  const quality = encoder === 'libx264'
    ? ['-preset', 'veryfast', '-crf', '20', '-maxrate', `${mbit}M`, '-bufsize', `${mbit * 2}M`]
    : ['-b:v', `${mbit}M`, '-maxrate', `${mbit * 1.5}M`, '-bufsize', `${mbit * 2}M`]
  return [
    '-vf', filters.join(','), '-c:v', encoder, ...quality, '-profile:v', 'high',
    '-force_key_frames', `expr:gte(t,n_forced*${SEGMENT_SECONDS})`,
  ]
}

/**
 * Each session is one ffmpeg process that turns a movie into HLS from a given
 * position. Seeking outside the prepared part simply starts a new session.
 */
export function createSessions({ workDir, encoder }) {
  const sessions = new Map()

  async function close(id) {
    const session = sessions.get(id)
    if (!session) return
    sessions.delete(id)
    session.process.kill('SIGKILL')
    await session.exited
    await rm(session.dir, { recursive: true, force: true })
  }

  async function create(file, info, { start, audio, copyVideo, copyAudio, evenVolume, height }) {
    const offset = copyVideo ? await keyframeBefore(file, info.video.stream, start) : start
    const id = randomBytes(12).toString('hex')
    const dir = path.join(workDir, id)
    await mkdir(dir, { recursive: true })

    const args = ['-v', 'error', '-nostdin']
    if (!copyVideo) args.push('-hwaccel', 'auto')
    if (offset > 0) {
      // Slightly past the keyframe, so rounding never selects the previous one.
      if (copyVideo) args.push('-noaccurate_seek', '-ss', String(offset + 0.2))
      else args.push('-ss', String(offset))
    }
    args.push('-i', file, '-map', `0:${info.video.stream}`)
    if (audio !== null) {
      args.push('-map', `0:${audio}`)
      if (evenVolume) args.push('-af', EVEN_VOLUME)
      // Filtered sound has to be encoded again.
      args.push(...(copyAudio && !evenVolume ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-ac', '2', '-b:a', '256k']))
    }
    args.push(
      ...videoArgs({ info, copyVideo, height, encoder }),
      '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1', '-max_muxing_queue_size', '2048',
      '-f', 'hls', '-hls_time', String(SEGMENT_SECONDS), '-hls_playlist_type', 'event',
      '-hls_segment_type', 'fmp4', '-hls_flags', 'temp_file',
      '-hls_fmp4_init_filename', 'init.mp4',
      '-hls_segment_filename', path.join(dir, 'seg%d.m4s'), path.join(dir, 'index.m3u8'),
    )

    const child = spawn(FFMPEG, args, { stdio: ['ignore', 'ignore', 'pipe'] })
    const session = {
      dir, process: child, lastUsed: Date.now(), requested: 0, paused: false, done: false, log: '',
    }
    child.stderr.on('data', (chunk) => { session.log = (session.log + chunk).slice(-2000) })
    session.exited = new Promise((resolve) => {
      const finish = (code) => {
        session.done = true
        if (code && sessions.has(id)) console.error(`ffmpeg failed for ${file}:\n${session.log}`)
        resolve()
      }
      child.on('error', (error) => { session.log = error.message; finish(1) })
      child.on('exit', finish)
    })
    sessions.set(id, session)
    return { id, offset }
  }

  /** Waits for the first segment, then returns the playlist. */
  async function playlist(id) {
    const session = sessions.get(id)
    if (!session) return null
    session.lastUsed = Date.now()
    const deadline = Date.now() + START_TIMEOUT_MS
    while (Date.now() < deadline && sessions.has(id)) {
      const { done } = session
      try {
        const text = await readFile(path.join(session.dir, 'index.m3u8'), 'utf8')
        // Players may otherwise jump to the end of a playlist that is still growing.
        return text.replace('#EXTM3U\n', '#EXTM3U\n#EXT-X-START:TIME-OFFSET=0\n')
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
      if (done) break
      await sleep(50)
    }
    return null
  }

  function filePath(id, name) {
    const session = sessions.get(id)
    if (!session) return null
    session.lastUsed = Date.now()
    const segment = name.match(/^seg(\d+)\.m4s$/)
    if (segment) session.requested = Number(segment[1])
    else if (name !== 'init.mp4') return null
    return path.join(session.dir, name)
  }

  // Keeps disk usage flat: ffmpeg pauses when far ahead, watched segments are deleted.
  async function maintain(id, session) {
    if (Date.now() - session.lastUsed > IDLE_MS) return close(id)
    const segments = (await readdir(session.dir).catch(() => []))
      .map((name) => name.match(/^seg(\d+)\.m4s$/))
      .filter(Boolean)
      .map((match) => Number(match[1]))
    const ahead = Math.max(0, ...segments) - session.requested
    if (canPause && !session.done) {
      if (!session.paused && ahead > MAX_AHEAD) {
        session.process.kill('SIGSTOP')
        session.paused = true
      } else if (session.paused && ahead < MAX_AHEAD / 2) {
        session.process.kill('SIGCONT')
        session.paused = false
      }
    }
    await Promise.all(
      segments
        .filter((n) => n < session.requested - KEEP_BEHIND)
        .map((n) => rm(path.join(session.dir, `seg${n}.m4s`), { force: true })),
    )
  }

  const timer = setInterval(() => {
    for (const [id, session] of sessions) maintain(id, session).catch(console.error)
  }, 500)
  timer.unref()

  return {
    create,
    playlist,
    filePath,
    close,
    async closeAll() {
      clearInterval(timer)
      await Promise.all([...sessions.keys()].map(close))
    },
  }
}
