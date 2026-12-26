import { spawn } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { FFMPEG } from './ffmpeg.js'

/** Decodes a subtitle file, falling back to a legacy encoding if it is not UTF-8. */
export function decodeSubtitle(buffer, fallbackEncoding) {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return new TextDecoder(fallbackEncoding).decode(buffer)
  }
}

const TIMING = /^((?:\d+:)?\d{1,2}:\d{2}[.,]\d{3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{3})/

const toSeconds = (time) =>
  time.replace(',', '.').split(':').reduce((total, part) => total * 60 + Number(part), 0)

/** Parses SRT or WebVTT into [start, end, text] cues. */
export function parseCues(text) {
  const cues = []
  for (const block of text.replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const lines = block.split('\n')
    const index = lines.findIndex((line) => TIMING.test(line))
    if (index === -1) continue
    const [, start, end] = lines[index].match(TIMING)
    const content = lines
      .slice(index + 1)
      .join('\n')
      .replace(/<[^>]*>|\{\\[^}]*\}/g, '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
      .trim()
    if (content) cues.push([toSeconds(start), toSeconds(end), content])
  }
  return cues
}

/**
 * Extracts embedded subtitles. That requires reading the whole file, so the
 * cues found so far are available while ffmpeg is still working.
 */
export function createSubtitleExtractor(workDir) {
  const jobs = new Map()

  function start(id, file, tracks) {
    const dir = path.join(workDir, `subtitles-${id}`)
    const job = { dir, complete: false }
    job.ready = mkdir(dir, { recursive: true }).then(() => {
      const outputs = tracks.flatMap(({ stream }) => [
        '-map', `0:${stream}`, '-f', 'webvtt', '-flush_packets', '1', path.join(dir, `${stream}.vtt`),
      ])
      const child = spawn(FFMPEG, ['-v', 'error', '-nostdin', '-y', '-i', file, ...outputs], {
        stdio: ['ignore', 'ignore', 'inherit'],
      })
      job.process = child
      child.on('error', () => { job.complete = true })
      child.on('exit', (code) => {
        job.complete = true
        if (code !== 0) jobs.delete(id) // retry next time
      })
    })
    jobs.set(id, job)
    return job
  }

  return {
    async read(id, file, tracks, stream) {
      const job = jobs.get(id) ?? start(id, file, tracks)
      await job.ready
      const { complete } = job // before reading, so the last cues are never missed
      const text = await readFile(path.join(job.dir, `${stream}.vtt`), 'utf8').catch(() => '')
      return { complete, cues: parseCues(text) }
    },
    closeAll() {
      for (const job of jobs.values()) job.process?.kill('SIGKILL')
    },
  }
}
