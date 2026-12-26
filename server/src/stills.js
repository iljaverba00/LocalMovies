import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { FFMPEG, run } from './ffmpeg.js'
import { probe } from './media.js'
import { TONEMAP } from './sessions.js'

const POSITION = 0.2 // past the opening titles, before any spoilers
const MAX_PARALLEL = 2
const RETRY_AFTER_MS = 10 * 60_000

/** Takes a picture from each movie once, in two sizes, and keeps it on disk. */
export function createStills(dir) {
  const pending = new Map()
  const failures = new Map()
  const waiting = []
  let running = 0

  async function limited(task) {
    if (running >= MAX_PARALLEL) await new Promise((resolve) => waiting.push(resolve))
    else running++
    try {
      return await task()
    } finally {
      // Hands the slot over directly, so nobody else can take it in between.
      if (waiting.length) waiting.shift()()
      else running--
    }
  }

  async function make(id, file, key) {
    const info = await probe(file)
    await mkdir(dir, { recursive: true })
    const filters = [
      'thumbnail=5', // the most typical of a few keyframes: avoids black ones
      ...(info.video.hdr ? TONEMAP : []),
      'format=yuvj420p',
    ].join(',')
    const temporary = ['small', 'large'].map((size) => path.join(dir, `${key}.${size}.tmp`))
    const output = (label, target) =>
      ['-map', label, '-frames:v', '1', '-q:v', '4', '-f', 'image2', '-c:v', 'mjpeg', '-update', '1', '-y', target]
    try {
      await run(FFMPEG, [
        '-v', 'error', '-nostdin', '-skip_frame', 'nokey', '-ss', String(info.duration * POSITION), '-i', file,
        '-filter_complex',
        `[0:${info.video.stream}]${filters},split[a][b];[a]scale=640:-2[small];[b]scale='min(1600,iw)':-2[large]`,
        ...output('[small]', temporary[0]),
        ...output('[large]', temporary[1]),
      ], { timeout: 60_000 })
      // Pictures of an earlier version of the file
      for (const name of await readdir(dir)) {
        if (name.startsWith(`${id}-`) && !name.startsWith(key)) await rm(path.join(dir, name), { force: true })
      }
      await rename(temporary[1], path.join(dir, `${key}.large.jpg`))
      await rename(temporary[0], path.join(dir, `${key}.small.jpg`))
    } finally {
      await Promise.all(temporary.map((name) => rm(name, { force: true })))
    }
  }

  return {
    /** Path of the picture, or null if the movie cannot be read. */
    async get(id, file, size) {
      const info = await stat(file)
      const key = `${id}-${info.size}-${Math.round(info.mtimeMs)}`
      const target = path.join(dir, `${key}.${size}.jpg`)
      const exists = await stat(target).then(() => true, () => false)
      if (exists) return target
      if (Date.now() - (failures.get(key) ?? -Infinity) < RETRY_AFTER_MS) return null

      if (!pending.has(key)) {
        pending.set(key, limited(() => make(id, file, key)).finally(() => pending.delete(key)))
      }
      try {
        await pending.get(key)
        return target
      } catch (error) {
        failures.set(key, Date.now())
        console.warn(`No picture for ${file}: ${error.message}`)
        return null
      }
    },
  }
}
