const MIN_SECONDS = 30
const FINISHED = 0.95

export const isInProgress = (p) =>
  Boolean(p) && p.position > MIN_SECONDS && p.position < p.duration * FINISHED

export const watchedPercent = (p) => {
  if (!p) return 0
  if (p.position >= p.duration * FINISHED) return 100
  return isInProgress(p) ? (p.position / p.duration) * 100 : 0
}
