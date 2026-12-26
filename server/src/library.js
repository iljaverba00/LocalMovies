import { createHash } from 'node:crypto'
import { readdir, realpath, stat } from 'node:fs/promises'
import path from 'node:path'

const VIDEO_EXT = new Set(['.mkv'])
const SUBTITLE_EXT = new Set(['.srt', '.vtt'])
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp'])
const FOLDER_POSTERS = new Set(['poster', 'cover', 'folder'])

const makeId = (relativePath) =>
  createHash('sha1').update(relativePath).digest('hex').slice(0, 16)

/** "The.Matrix.1999.1080p.BluRay" -> { title: "The Matrix", year: 1999 } */
export function parseName(baseName) {
  let name = baseName.replace(/[._]+/g, ' ').trim()
  let year = null

  // The last year wins, and never one at the very start ("2001 A Space Odyssey 1968").
  const years = [...name.matchAll(/[\s([]((?:19|20)\d{2})(?=$|[\s)\]])/g)]
  if (years.length) {
    const match = years[years.length - 1]
    year = Number(match[1])
    name = name.slice(0, match.index)
  } else {
    name = name.replace(/\s[([]?(?:2160p|1080p|720p|480p|4k|bluray|bdrip|brrip|web-?dl|webrip|hdtv|dvdrip|x26[45])(?![a-z0-9]).*$/i, '')
  }

  return { title: name.replace(/[\s([-]+$/, '').trim() || baseName, year }
}

async function readFolder(root, relativeDir, movies, visited) {
  const dir = path.join(root, relativeDir)
  const real = await realpath(dir)
  if (visited.has(real)) return // symlink loop
  visited.add(real)

  const files = []
  const folders = []
  for (const name of await readdir(dir)) {
    if (name.startsWith('.')) continue
    try {
      const info = await stat(path.join(dir, name)) // follows symlinks
      if (info.isDirectory()) folders.push(name)
      else if (info.isFile()) files.push({ ...path.parse(name), size: info.size })
    } catch {
      // Broken symlink or unreadable entry
    }
  }

  const withExt = (extensions) => files.filter((f) => extensions.has(f.ext.toLowerCase()))
  const videos = withExt(VIDEO_EXT)
  const subtitles = withExt(SUBTITLE_EXT)
  const images = withExt(IMAGE_EXT)
  const folderPoster = images.find((i) => FOLDER_POSTERS.has(i.name.toLowerCase()))

  for (const video of videos) {
    const videoStem = video.name
    const relativePath = path.join(relativeDir, video.base)
    const poster = images.find((i) => i.name === videoStem) ?? folderPoster

    movies.push({
      id: makeId(relativePath),
      ...parseName(videoStem),
      folder: relativeDir.split(path.sep).join(' / '),
      size: video.size,
      file: path.join(dir, video.base),
      poster: poster ? path.join(dir, poster.base) : null,
      // Movie.srt, Movie.en.srt
      subtitles: subtitles
        .filter((s) => s.name === videoStem || s.name.startsWith(`${videoStem}.`))
        .map((s) => ({
          label: s.name.slice(videoStem.length + 1) || 'Subtitles',
          file: path.join(dir, s.base),
        })),
    })
  }

  for (const folder of folders) {
    try {
      await readFolder(root, path.join(relativeDir, folder), movies, visited)
    } catch (error) {
      console.warn(`Skipping ${path.join(dir, folder)}: ${error.message}`)
    }
  }
}

export function createLibrary(root) {
  let byId = new Map()

  async function scan() {
    const movies = []
    await readFolder(root, '', movies, new Set())
    const compare = new Intl.Collator(undefined, { numeric: true }).compare
    movies.sort((a, b) => compare(a.folder, b.folder) || compare(a.title, b.title))
    byId = new Map(movies.map((m) => [m.id, m]))
    return movies
  }

  return {
    scan,
    async get(id) {
      if (!byId.has(id)) await scan()
      return byId.get(id)
    },
  }
}
