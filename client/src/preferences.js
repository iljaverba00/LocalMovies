// Remembers the chosen languages for the next movie.
const KEY = 'local-movies'

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {}
  } catch (error) {
    return {}
  }
}

export const preferences = read()

export function setPreference(name, value) {
  preferences[name] = value
  try {
    localStorage.setItem(KEY, JSON.stringify(preferences))
  } catch (error) {
    // Storage may be disabled on the TV
  }
}
