# YTLooper

YouTube video looper with AB loop sections, speed control, and section playlists.

## Tech Stack

- Vanilla HTML, CSS, JavaScript — no frameworks, no build tools, no npm
- YouTube IFrame Player API for video embedding and control
- All state is client-side; localStorage for persistence

## Project Structure

```
index.html          — Page structure, YouTube API script loader
style.css           — Dark theme, responsive layout, timeline/playlist styles
app.js              — All application logic (player, looping, playlist, shortcuts)
lz-string.min.js    — Vendored LZString compression library (MIT) for share links
tuner.js            — Guitar tuner (Web Audio API, analysis loop, diagnostics panel, device test)
pitch.js            — Pitch detectors (MPM default, YIN, legacy AMDF) — pure functions, shared with tests
tuner-test.html     — Synthetic-signal detector tests (open in browser; ?autorun)
tuner-notes.md      — Tuner implementation notes, limitations, and alternatives
manifest.webmanifest — PWA manifest (installable/standalone app; .webmanifest because .gitignore excludes *.json)
icons/              — App icons (192/512 PNG, apple-touch-icon)
CLAUDE.md           — This file
```

## Development

Open `index.html` via a local HTTP server (YouTube API requires `http://` or `https://`):

```bash
python -m http.server 8000
```

Then visit `http://localhost:8000`.

## Conventions

- No external dependencies — everything is vanilla JS
- CSS custom properties (variables) defined in `:root` for theming
- All DOM references cached at initialization, not queried repeatedly
- Section data stored in localStorage with key pattern `ytlooper_sections_{VIDEO_ID}`
- HTML escaping required for any user-provided text rendered to DOM
- Keyboard shortcuts are ignored when user is focused on input/textarea/select elements
- **App version**: shown next to the logo (`.app-version` in `index.html`, semver). Bump minor for features, patch for fixes
- Song library (title, status, last opened) stored in localStorage key `ytlooper_library`; ideas in `ytlooper_ideas`
- **Cache busting**: When modifying `app.js`, `style.css`, `tuner.js` or `pitch.js`, always bump the `?v=N` query parameter on their `<script>`/`<link>` tags in `index.html` to avoid stale browser caches

## Key Architecture

- YouTube IFrame API has no `timeupdate` event — a `setInterval` poll (~100ms) handles playhead updates and AB loop enforcement
- Timeline is a custom div-based component (not native range inputs) for cross-browser consistency
- Section playlist supports drag-to-reorder (HTML5 Drag and Drop) and export/import as JSON
- URL hash stores video ID for bookmarkable/shareable links

## TODOs

### Simple UI
- [x] speed up after each loop
    - [ ] hide controls if ramp is disabled
    - [ ] add up/down adjustments for parameter values on mobile browser (or drag left right to adjust?)
- [x] Change red and green colors
- [ ] Change AB to Set Start Set End and add shortcuts
- [ ] Add keyboard shortcuts for everything? 
- [x] Investigate overlaying controls on video or replacing controls html5
    - [ ] add ramp settings to overlay
    - [ ] add section selection to overlay
    - [ ] add ability to move the controls position (drag around?)
- [x] Add send link
- [ ] Add store song and playlists
    - [x] "My Songs" library with To learn / WIP / Done status (v1.1.0)
    - [ ] sub-playlists / tags (e.g. Fingerstyle, Christmas songs)
    - [ ] share an entire playlist via URL. Options:
        - single URL with all songs + sections (LZString) — imports the playlist itself, but long playlists may exceed URL limits (share links already warn at 2000 chars)
        - copy a list of per-song share links ("Title – URL" per line) — reuses existing share/import, no length issue, but recipient opens each link and playlist name/statuses aren't transferred
- [ ] Check out features from tux guitar
- [ ] Add help menu
- [ ] Add an example demo
- [ ] Restart particular section button
- [ ] Shifting playback speed (inconsistent)
- [ ] add light theme
    - [ ] add color scheme customization?
- [ ] additon of play stats?
    - [ ] playlist stats: number of sections completed (at full speed) per song
- [x] add license 


### Advanced 
- [ ] Add wasm note detection?
- [x] Add tuner?
    - [ ] add instrument selection (e.g. guitar, bass, ukulele, alternate tunings)
    - [ ] add adjustment for center tuning
    - [ ] add headstock 
    - [ ] add waterfall display: spectrogram of detected frequency over a short time window, with the frequency axis aligned to the target string notes (E2, A2, D3, G3, B3, E4)
    - [ ] investigate tuning multiple strings at once (polyphonic; current autocorrelation detector is single-note only, would need an FFT-based approach)
    - [ ] reliability: tuner doesn't always react. Add an on-page diagnostics/test mode to collect on-device performance feedback (e.g. input level, detection rate, confidence, sample rate, device/browser), exportable for analysis
        - [x] v1.2.0: MPM/YIN detectors, browser audio processing off, diagnostics panel + device test, tuner-test.html (see tuner-notes.md)
        - [ ] run device test on phone + guitar, review report, pick final default detector, remove legacy AMDF
- [ ] Investigate metronome
- [ ] Second tab with warm-up 
- [ ] count in
- [ ] Synthesized instrument instead for slow speed playback
- [ ] Guitarless track
- [ ] Auto detect video sections
- [ ] deploy as app or 'save to homescreen'
- [ ] investigate ad removal
- [ ] voice commands to play/pause/speed up/slow down?

- [ ] add music theory 
    - [ ] key detection and subsequent chord suggestions 
    - [ ] manual (or synthesizer aided) key selection and chord suggestions (circle 5ths?)
    - [ ] ear trainer to select correct key  

- [ ] add TDD tests

- [ ] Add lyrics (auto find based on song name)

- [ ] add Chords (perhaps overlay on video)
- [ ] based on chords show fretboard with scale fingerings 
    - [ ] either show single position or show whole scale
    - [ ] show pentatonic color wheel (either selection of one color or all colors simultaneously)
    the idea here is that any backing track could be loaded and the overlay would be setup to show which notes can be played as the chord progression proceeds