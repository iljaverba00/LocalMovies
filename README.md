# Local Movies

Streams movies from this computer to any browser on the local network, such as a TV.

```sh
npm install
cp .env.example .env   # optional: set MOVIES_DIR, default is ~/Downloads
npm start              # builds the client and prints the address to open on the TV
```

`npm run dev` starts Vite with hot reload on port 80 (no port in the address) and the server
on port 3000. `npm test` runs the server tests.

## Movies folder

Subfolders become sections. Files next to a video are picked up by name:

- `Movie.srt`, `Movie.en.srt` (or `.vtt`): subtitles
- `Movie.jpg`, or `poster.jpg` for the whole folder: poster

## Playback

Only `.mkv` files are listed. The server (with a bundled ffmpeg) repackages them for the browser:

- If the TV can decode the video (H.264, HEVC, AV1...), it is sent untouched, in original quality.
- Otherwise it is converted to H.264, up to 1080p, on the graphics chip when possible.
- **Audio & subtitles** in the player switches between the tracks inside the movie, `.srt`/`.vtt`
  files next to it, and quality. English is the default for both; your choice is remembered
  for the next movie.

Image-based subtitles (PGS, VobSub) are not supported, only text ones (SRT, ASS).

## Remote control

- Library: arrows to move, OK to play
- Player: OK play/pause, left/right seek 10 s, down for the buttons, Back to exit

There is no login: anyone on your network can open the site. Do not forward the port to the internet.
