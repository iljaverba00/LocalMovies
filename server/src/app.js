import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import express from 'express'
import { parseLanguage, probe } from './media.js'
import { decodeSubtitle, parseCues } from './subtitles.js'

const badRequest = (message) => Object.assign(new Error(message), { status: 400 })

export function createApp({
  library, progress, sessions, extractor, stills, clientDir, subtitleEncoding = 'windows-1252',
}) {
  const app = express()
  app.disable('x-powered-by')

  app.param('id', async (req, res, next, id) => {
    req.movie = await library.get(id)
    if (!req.movie) return res.status(404).json({ error: 'Movie not found' })
    next()
  })

  app.get('/api/movies', async (req, res) => {
    const movies = await library.scan()
    res.set('Cache-Control', 'no-store')
    res.json(
      // Paths on disk stay on the server.
      movies.map(({ file, poster, subtitles, ...movie }) => ({
        ...movie,
        hasPoster: Boolean(poster),
        progress: progress.get(movie.id),
      })),
    )
  })

  app.get('/api/movies/:id/poster', (req, res) => {
    if (!req.movie.poster) return res.sendStatus(404)
    res.sendFile(req.movie.poster, { dotfiles: 'allow', maxAge: '1h' })
  })

  app.get('/api/movies/:id/still', async (req, res) => {
    const size = req.query.size === 'large' ? 'large' : 'small'
    const file = await stills.get(req.movie.id, req.movie.file, size)
    if (!file) return res.sendStatus(404)
    res.sendFile(file, { dotfiles: 'allow', maxAge: '1h' })
  })

  app.get('/api/movies/:id/info', async (req, res) => {
    const info = await probe(req.movie.file)
    const external = req.movie.subtitles.map(({ label }, index) => {
      const language = parseLanguage(label)
      return { id: `file-${index}`, language: language?.code ?? null, label: language?.name ?? label }
    })
    const embedded = info.subtitles.map(({ stream, ...track }) => ({ id: `stream-${stream}`, ...track }))
    res.json({ ...info, subtitles: [...external, ...embedded] })
  })

  app.get('/api/movies/:id/subtitles/:track', async (req, res) => {
    const [kind, number] = req.params.track.split('-')
    res.set('Cache-Control', 'no-store')

    if (kind === 'file') {
      const subtitle = req.movie.subtitles[Number(number)]
      if (!subtitle) return res.sendStatus(404)
      const text = decodeSubtitle(await readFile(subtitle.file), subtitleEncoding)
      return res.json({ complete: true, cues: parseCues(text) })
    }

    const { subtitles } = await probe(req.movie.file)
    const track = subtitles.find((s) => s.stream === Number(number))
    if (kind !== 'stream' || !track) return res.sendStatus(404)
    res.json(await extractor.read(req.movie.id, req.movie.file, subtitles, track.stream))
  })

  app.post('/api/movies/:id/sessions', express.json(), async (req, res) => {
    const info = await probe(req.movie.file)
    const {
      start = 0, audio = null, copyVideo = false, copyAudio = false, evenVolume = false, height = 1080,
    } = req.body ?? {}
    if (!Number.isFinite(start) || start < 0) throw badRequest('Invalid start')
    if (audio !== null && !info.audio.some((a) => a.stream === audio)) throw badRequest('Invalid audio')
    if (!Number.isInteger(height) || height < 144 || height > 2160) throw badRequest('Invalid height')

    const { id, offset } = await sessions.create(req.movie.file, info, {
      start,
      audio,
      height,
      copyVideo: copyVideo === true,
      copyAudio: copyAudio === true,
      evenVolume: evenVolume === true,
    })
    res.status(201).json({ id, offset, url: `/api/sessions/${id}/index.m3u8` })
  })

  app.get('/api/sessions/:session/index.m3u8', async (req, res) => {
    const text = await sessions.playlist(req.params.session)
    if (!text) return res.status(404).json({ error: 'The stream is not available' })
    res.set('Cache-Control', 'no-store').type('application/vnd.apple.mpegurl').send(text)
  })

  // POST, because sendBeacon cannot send DELETE.
  app.post('/api/sessions/:session/close', async (req, res) => {
    await sessions.close(req.params.session)
    res.sendStatus(204)
  })

  app.get('/api/sessions/:session/:file', (req, res, next) => {
    const file = sessions.filePath(req.params.session, req.params.file)
    if (!file) return res.sendStatus(404)
    res.type('video/mp4')
    res.sendFile(file, { dotfiles: 'allow', cacheControl: false }, (error) => {
      if (error && !res.headersSent) next(error)
    })
  })

  app.post('/api/movies/:id/progress', express.json(), async (req, res) => {
    const { position, duration } = req.body ?? {}
    if (!Number.isFinite(position) || !Number.isFinite(duration) || position < 0 || duration <= 0) {
      return res.status(400).json({ error: 'position and duration must be numbers' })
    }
    await progress.set(req.movie.id, position, duration)
    res.sendStatus(204)
  })

  if (clientDir && existsSync(path.join(clientDir, 'index.html'))) {
    app.use(express.static(clientDir))
  }

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error)
    const status = error.status ?? 500
    if (status >= 500) console.error(error)
    res.status(status).json({ error: status >= 500 ? 'Server error' : error.message })
  })

  return app
}
