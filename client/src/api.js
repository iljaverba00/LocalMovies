const base = '/api/movies'

async function request(url, options) {
  const response = await fetch(url, options)
  if (!response.ok) throw new Error(`Server responded with ${response.status}`)
  return response.json()
}

export const fetchMovies = () => request(base)
export const fetchInfo = (id) => request(`${base}/${id}/info`)
export const fetchCues = (id, track) => request(`${base}/${id}/subtitles/${track}`)
export const createSession = (id, options) =>
  request(`${base}/${id}/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
  })

export const posterUrl = (id) => `${base}/${id}/poster`
export const stillUrl = (id, size = 'small') => `${base}/${id}/still?size=${size}`

function sendInBackground(url, data) {
  const body = JSON.stringify(data)
  // A beacon still gets delivered when the TV browser is being closed.
  if (navigator.sendBeacon) {
    try {
      if (navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }))) return
    } catch (error) {
      // Some old browsers reject JSON beacons
    }
  }
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).catch(() => {})
}

export const saveProgress = (id, position, duration) =>
  sendInBackground(`${base}/${id}/progress`, { position, duration })
export const closeSession = (id) => sendInBackground(`/api/sessions/${id}/close`, {})
