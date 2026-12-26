<script setup>
defineProps({ name: { type: String, required: true } })

const PATHS = {
  play: 'M8 5v14l11-7z',
  pause: 'M6 5h4v14H6zM14 5h4v14h-4z',
  back: 'M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z',
  rewind: 'M11 18V6l-8.5 6zM20 18V6l-8.5 6z',
  forward: 'M4 18l8.5-6L4 6zM13 6v12l8.5-6z',
  restart: 'M12 5V1L7 6l5 5V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z',
  refresh: 'M17.7 6.3A8 8 0 1 0 19.7 14h-2.1A6 6 0 1 1 16.2 7.8L13 11h7V4z',
  settings:
    'M3 17v2h6v-2zM3 5v2h10V5zM13 21v-2h8v-2h-8v-2h-2v6zM7 9v2H3v2h4v2h2V9zM21 13v-2H11v2zM15 9h2V7h4V5h-4V3h-2z',
  fullscreen: 'M7 14H5v5h5v-2H7zM5 10h2V7h3V5H5zM17 17h-3v2h5v-5h-2zM14 5v2h3v3h2V5z',
  volume: 'M3 9v6h4l5 5V4L7 9zM14 8v8a4.5 4.5 0 0 0 0-8z',
  checked: 'M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zM10 17l-5-5 1.4-1.4L10 14.2l7.6-7.6L19 8z',
  unchecked: 'M19 5v14H5V5zM19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2z',
  check: 'M9 16.2L4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z',
}
</script>

<template>
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path :d="PATHS[name]" /></svg>
</template>
