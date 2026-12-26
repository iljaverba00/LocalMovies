const MIN_SECONDS = 30
const FINISHED = 0.95

export const isInProgress = (p) =>
  Boolean(p) && p.position > MIN_SECONDS && p.position < p.duration * FINISHED

export const watchedPercent = (p) => {
  if (!p) return 0
  if (p.position >= p.duration * FINISHED) return 100
  return isInProgress(p) ? (p.position / p.duration) * 100 : 0
}

/** "43 min left", or an empty string unless the movie is in progress. */
export const timeLeft = (p) => {
  if (!isInProgress(p)) return ''
  const minutes = Math.max(1, Math.round((p.duration - p.position) / 60))
  const hours = Math.floor(minutes / 60)
  return `${hours ? `${hours} h ` : ''}${minutes % 60 || !hours ? `${minutes % 60} min ` : ''}left`
}
