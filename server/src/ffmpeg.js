import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import ffprobeInstaller from '@ffprobe-installer/ffprobe'
import ffmpegStatic from 'ffmpeg-static'

export const run = promisify(execFile)

// Bundled binaries by default, so nothing has to be installed on the system.
export const FFMPEG = process.env.FFMPEG_PATH || ffmpegStatic
export const FFPROBE = process.env.FFPROBE_PATH || ffprobeInstaller.path

/** Picks a hardware H.264 encoder if it really works on this machine. */
export async function detectEncoder() {
  for (const encoder of ['h264_videotoolbox', 'h264_nvenc', 'h264_qsv']) {
    try {
      await run(FFMPEG, [
        '-v', 'error', '-f', 'lavfi', '-i', 'color=s=640x360:d=0.2',
        '-c:v', encoder, '-pix_fmt', 'yuv420p', '-f', 'null', '-',
      ])
      return encoder
    } catch {
      // Not available here
    }
  }
  return 'libx264'
}
