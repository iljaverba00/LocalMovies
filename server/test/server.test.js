import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { createApp } from '../src/app.js'
import { createLibrary, parseName } from '../src/library.js'
import { createProgressStore } from '../src/progress.js'
import { FFMPEG, run } from '../src/ffmpeg.js'
import { parseLanguage, probe } from '../src/media.js'
import { createSessions } from '../src/sessions.js'
import { createStills } from '../src/stills.js'
import { createSubtitleExtractor, decodeSubtitle, parseCues } from '../src/subtitles.js'

let dir, server, url, movie, sessions, extractor

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'local-movies-'))
  await mkdir(path.join(dir, 'lib/Show'), { recursive: true })
  await writeFile(path.join(dir, 'lib/The.Matrix.1999.1080p.mkv'), '0123456789')
  await writeFile(path.join(dir, 'lib/The.Matrix.1999.1080p.en.srt'), '1\n00:00:01,500 --> 00:00:02,000\nHi, Neo\n')
  await writeFile(path.join(dir, 'lib/Show/Show.S01E01.mkv'), 'x')
  await writeFile(path.join(dir, 'lib/secret.txt'), 'secret')
  await writeFile(path.join(dir, 'lib/Other.mp4'), 'x')

  // 20 s, a keyframe every 2 s, two audio languages, one embedded subtitle track
  const srt = path.join(dir, 'embedded.srt')
  await writeFile(srt, '1\n00:00:03,000 --> 00:00:04,000\n<i>Привет</i>\n')
  await run(FFMPEG, [
    '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=20',
    '-f', 'lavfi', '-i', 'sine=440:d=20', '-f', 'lavfi', '-i', 'sine=880:d=20', '-i', srt,
    '-map', '0', '-map', '1', '-map', '2', '-map', '3',
    '-c:v', 'libx264', '-g', '50', '-pix_fmt', 'yuv420p', '-c:a:0', 'ac3', '-c:a:1', 'aac', '-c:s', 'srt',
    '-metadata:s:a:0', 'language=rus', '-metadata:s:a:1', 'language=eng', '-metadata:s:s:0', 'language=rus',
    path.join(dir, 'lib/Tracks.mkv'),
  ])
  sessions = createSessions({ workDir: path.join(dir, 'work'), encoder: 'libx264' })
  extractor = createSubtitleExtractor(path.join(dir, 'work'))

  const app = createApp({
    sessions,
    extractor,
    stills: createStills(path.join(dir, 'data/stills')),
    library: createLibrary(path.join(dir, 'lib')),
    progress: await createProgressStore(path.join(dir, 'data/progress.json')),
  })
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve) })
  url = `http://127.0.0.1:${server.address().port}/api/movies`
  movie = (await (await fetch(url)).json()).find((m) => m.title === 'The Matrix')
})

after(async () => {
  extractor.closeAll()
  await sessions.closeAll()
  server.closeAllConnections()
  server.close()
  await rm(dir, { recursive: true })
})

test('parses titles and years', () => {
  assert.deepEqual(parseName('2001.A.Space.Odyssey.1968.BluRay'), { title: '2001 A Space Odyssey', year: 1968 })
  assert.deepEqual(parseName('Dune (2021)'), { title: 'Dune', year: 2021 })
  assert.deepEqual(parseName('1917'), { title: '1917', year: null })
  assert.deepEqual(parseName('Show.S01E02.720p.x264'), { title: 'Show S01E02', year: null })
})

test('lists MKV files only, without disk paths', async () => {
  const response = await fetch(url)
  const text = await response.text()
  assert.equal(JSON.parse(text).length, 3)
  assert.ok(!text.includes(dir))
  assert.equal(movie.year, 1999)
})

test('rejects unknown ids and path traversal', async () => {
  assert.equal((await fetch(`${url}/nope/info`)).status, 404)
  assert.equal((await fetch(`${url}/..%2Fsecret.txt/info`)).status, 404)
})

const findTracks = async () => (await (await fetch(url)).json()).find((m) => m.title === 'Tracks')
const postJson = (target, body) => fetch(target, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

test('parses subtitles', async () => {
  const response = await fetch(`${url}/${movie.id}/subtitles/file-0`)
  assert.deepEqual(await response.json(), { complete: true, cues: [[1.5, 2, 'Hi, Neo']] })
  assert.deepEqual(parseCues('WEBVTT\n\n01:02.500 --> 01:03.000 align:start\na &amp; b'), [[62.5, 63, 'a & b']])
  assert.equal(decodeSubtitle(Buffer.from([0xcf, 0xf0, 0xe8]), 'windows-1251'), 'При')
})

test('names languages', () => {
  assert.deepEqual(parseLanguage('rus'), { code: 'ru', name: 'Russian' })
  assert.deepEqual(parseLanguage('ger'), { code: 'de', name: 'German' })
  assert.equal(parseLanguage('und'), null)
  assert.equal(parseLanguage('not a language'), null)
})

test('reads audio and subtitle tracks from the movie', async () => {
  const { id } = await findTracks()
  const info = await (await fetch(`${url}/${id}/info`)).json()
  assert.deepEqual(info.audio.map((a) => [a.label, a.codec]), [['Russian', 'ac3'], ['English', 'aac']])
  assert.match(info.video.codecString, /^avc1\.6400/)
  assert.equal(info.subtitles[0].label, 'Russian')

  let result
  do {
    result = await (await fetch(`${url}/${id}/subtitles/${info.subtitles[0].id}`)).json()
  } while (!result.complete)
  const [[start, end, text]] = result.cues
  assert.ok(Math.abs(start - 3) < 0.05 && Math.abs(end - 4) < 0.05)
  assert.equal(text, 'Привет')
})

for (const copyVideo of [true, false]) {
  test(`prepares a stream from the middle (${copyVideo ? 'original' : 'converted'} video)`, async () => {
    const { id } = await findTracks()
    const response = await postJson(`${url}/${id}/sessions`, { start: 9, audio: 2, copyVideo })
    assert.equal(response.status, 201)
    const session = await response.json()
    assert.equal(session.offset, copyVideo ? 8 : 9)

    const playlistUrl = new URL(session.url, url)
    let playlist
    do {
      playlist = await (await fetch(playlistUrl)).text()
    } while (!playlist.includes('#EXT-X-ENDLIST'))
    const total = [...playlist.matchAll(/#EXTINF:([\d.]+)/g)].reduce((sum, m) => sum + Number(m[1]), 0)
    assert.ok(Math.abs(total - (20 - session.offset)) < 0.3, `duration ${total}`)
    assert.equal((await fetch(new URL('init.mp4', playlistUrl))).status, 200)
    assert.equal((await fetch(new URL('seg0.m4s', playlistUrl))).status, 200)
    assert.equal((await fetch(new URL('..%2Fx', playlistUrl))).status, 404)

    assert.equal((await postJson(new URL('close', playlistUrl), {})).status, 204)
    assert.equal((await fetch(playlistUrl)).status, 404)
  })
}

test('evens out quiet and loud scenes', async () => {
  // 20 s quiet, then 20 s that are 30 dB louder
  const file = path.join(dir, 'loud.mkv')
  await run(FFMPEG, [
    '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=40',
    '-f', 'lavfi', '-i', "sine=440:d=40,volume='if(lt(t,20),0.1,3.16)':eval=frame",
    '-c:v', 'libx264', '-g', '50', '-pix_fmt', 'yuv420p', '-c:a', 'ac3', file,
  ])
  const info = await probe(file)
  const difference = async (evenVolume) => {
    const { id } = await sessions.create(file, info, {
      start: 0, audio: 1, copyVideo: true, copyAudio: true, evenVolume, height: 1080,
    })
    let playlist
    do {
      playlist = await sessions.playlist(id)
    } while (!playlist.includes('#EXT-X-ENDLIST'))
    const input = sessions.filePath(id, 'init.mp4').replace('init.mp4', 'index.m3u8')
    const level = async (start) => {
      const { stderr } = await run(FFMPEG, [
        '-i', input, '-vn', '-af', `atrim=${start}:${start + 8},volumedetect`, '-f', 'null', '-',
      ])
      return Number(stderr.match(/mean_volume: (\S+) dB/)[1])
    }
    const result = (await level(28)) - (await level(6))
    await sessions.close(id)
    return result
  }
  const [original, even] = await Promise.all([difference(false), difference(true)])
  assert.ok(original > 25, `original ${original} dB`)
  assert.ok(Math.abs(even) < 6, `even ${even} dB`)
})

test('takes a still from the movie', async () => {
  const { id } = await findTracks()
  const responses = await Promise.all(['small', 'large'].map((size) => fetch(`${url}/${id}/still?size=${size}`)))
  for (const response of responses) {
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'image/jpeg')
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())].slice(0, 2), [0xff, 0xd8])
  }
  // Not a real video
  assert.equal((await fetch(`${url}/${movie.id}/still`)).status, 404)
})

test('validates stream options', async () => {
  const { id } = await findTracks()
  assert.equal((await postJson(`${url}/${id}/sessions`, { start: -1 })).status, 400)
  assert.equal((await postJson(`${url}/${id}/sessions`, { audio: 99 })).status, 400)
  assert.equal((await postJson(`${url}/${id}/sessions`, { height: '1; rm' })).status, 400)
})

test('saves and validates progress', async () => {
  const post = (body) => postJson(`${url}/${movie.id}/progress`, body)
  assert.equal((await post({ position: 'x', duration: 100 })).status, 400)
  assert.equal((await post({ position: 50, duration: 100 })).status, 204)
  const saved = (await (await fetch(url)).json()).find((m) => m.id === movie.id)
  assert.equal(saved.progress.position, 50)
  const reloaded = await createProgressStore(path.join(dir, 'data/progress.json'))
  assert.equal(reloaded.get(movie.id).position, 50)
})
