# Local Movies

Streams movies from this computer to any browser on the local network, such as a TV, phone or tablet.

```sh
npm install
cp .env.example .env   # optional: set MOVIES_DIR, default is ~/Downloads
npm start              # builds the client and prints the address to open on the TV or phone
```

`npm run dev` starts Vite with hot reload on port 80 (no port in the address) and the server
on port 3000. `npm test` runs the server tests.

## Movies folder

Subfolders become sections. Files next to a video are picked up by name:

- `Movie.srt`, `Movie.en.srt` (or `.vtt`): subtitles
- `Movie.jpg`, or `poster.jpg` for the whole folder: poster

Movies without a poster show a still from the movie. The first visit takes a moment to make them;
they are kept in `data/stills`.

## Playback

Only `.mkv` files are listed. The server (with a bundled ffmpeg) repackages them for the browser:

- If the TV can decode the video (H.264, HEVC, AV1...), it is sent untouched, in original quality.
- Otherwise it is converted to H.264, up to 1080p, on the graphics chip when possible.
- If playback keeps stopping to load, the player lowers the quality by itself and remembers it on
  that device for movies as heavy as this one. Choose **Original** in the player to try it again.
- **Audio & subtitles** in the player switches between the tracks inside the movie, `.srt`/`.vtt`
  files next to it, quality, and subtitle size (Min, Mid or Max). English and Mid are the
  defaults; your languages and subtitle size are remembered for the next movie.

- **Even volume** in the player bar keeps quiet and loud scenes at almost the same level. It is on
  by default and remembered. The sound is then sent as stereo; switch it off for the original sound.

Image-based subtitles (PGS, VobSub) are not supported, only text ones (SRT, ASS).

## Remote control

- Library: arrows to move, OK to play
- Player: OK play/pause, left/right seek 10 s, down for the buttons, Back to exit

## Phones and tablets

- Drag the timeline, or swipe left/right anywhere on the picture for finer control
- Double-tap the left or right side to skip 10 s; keep tapping to skip further
- Tap to show or hide the controls
- On an iPhone, use Share → Add to Home Screen and open it from there to watch without the
  browser bars. Safari on iPhone has no fullscreen mode for pages.

There is no login: anyone on your network can open the site. Do not forward the port to the internet.
