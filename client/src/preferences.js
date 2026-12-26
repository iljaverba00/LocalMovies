// Remembers the chosen languages and subtitle size for the next movie.
const KEY = 'local-movies'
const DEFAULTS = { audio: 'en', subtitles: 'en', subtitleSize: 'mid' }

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {}
  } catch (error) {
    return {}
  }
}

// `subtitles: null` means they were switched off, and that is kept.
export const preferences = Object.assign({}, DEFAULTS, read())

export function setPreference(name, value) {
  preferences[name] = value
  try {
    localStorage.setItem(KEY, JSON.stringify(preferences))
  } catch (error) {
    // Storage may be disabled on the TV
  }
}
