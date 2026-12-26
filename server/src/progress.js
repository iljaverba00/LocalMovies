import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'

/** Watch positions, kept on the server so every device can resume. */
export async function createProgressStore(file) {
  let data = {}
  try {
    data = JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn(`Ignoring unreadable ${file}: ${error.message}`)
  }

  let queue = Promise.resolve()
  async function write() {
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(`${file}.tmp`, JSON.stringify(data, null, 2))
    await rename(`${file}.tmp`, file)
  }

  return {
    get: (id) => data[id] ?? null,
    set(id, position, duration) {
      data[id] = { position, duration, updatedAt: Date.now() }
      const result = queue.then(write)
      queue = result.catch(() => {})
      return result
    },
  }
}
