import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, networkInterfaces, tmpdir } from 'node:os'
import path from 'node:path'
import { createApp } from './app.js'
import { detectEncoder } from './ffmpeg.js'
import { createLibrary } from './library.js'
import { createProgressStore } from './progress.js'
import { createSessions } from './sessions.js'
import { createStills } from './stills.js'
import { createSubtitleExtractor } from './subtitles.js'

const root = path.resolve(import.meta.dirname, '../..')
const port = Number(process.env.PORT) || 80
const defaultDir = path.join(homedir(), 'Downloads')
const moviesDir = path.resolve(root, process.env.MOVIES_DIR || defaultDir)

const library = createLibrary(moviesDir)
try {
  const movies = await library.scan()
  console.log(`Found ${movies.length} videos in ${moviesDir}`)
} catch (error) {
  console.error(`Cannot read MOVIES_DIR (${moviesDir}): ${error.message}`)
  process.exit(1)
}

const encoder = await detectEncoder()
console.log(`Video encoder for unsupported formats: ${encoder}`)

const workDir = await mkdtemp(path.join(tmpdir(), 'local-movies-'))
const sessions = createSessions({ workDir, encoder })
const extractor = createSubtitleExtractor(workDir)

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(signal, async () => {
    extractor.closeAll()
    await sessions.closeAll()
    await rm(workDir, { recursive: true, force: true })
    process.exit(0)
  })
}

const app = createApp({
  library,
  sessions,
  extractor,
  stills: createStills(path.join(root, 'data/stills')),
  progress: await createProgressStore(path.join(root, 'data/progress.json')),
  clientDir: path.join(root, 'client/dist'),
  subtitleEncoding: process.env.SUBTITLE_ENCODING || undefined,
})

app.listen(port, '0.0.0.0', (error) => {
  if (error) {
    console.error(`Cannot listen on port ${port}: ${error.message}`)
    process.exit(1)
  }
  console.log('Open on your TV, phone or tablet:')
  for (const address of Object.values(networkInterfaces()).flat()) {
    if (address.family === 'IPv4' && !address.internal) {
      console.log(`  http://${address.address}${port === 80 ? '' : `:${port}`}`)
    }
  }
})
