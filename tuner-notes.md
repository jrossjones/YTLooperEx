# Guitar Tuner — Implementation Notes

## Overview

A built-in chromatic guitar tuner that uses the device microphone to detect pitch in real time. It lives across these files:

- **`pitch.js`** — Pure pitch detectors (MPM, YIN, legacy AMDF) + note helpers; no DOM. Shared by the tuner and the test page
- **`tuner.js`** — Audio pipeline, analysis loop, display smoothing, Diagnostics panel and guided device test
- **`tuner-test.html`** — Synthetic-signal test page for the detectors (deployed, not linked from the app; `?autorun` runs on load)
- **`index.html`** — Tuner modal markup (note display, cents gauge, string indicators, diagnostics panel)
- **`style.css`** — Tuner modal, gauge, and diagnostics styling

## Step 1 rework (v1.2.0) — reliability

**Root cause of "doesn't react":** the original AMDF score was not amplitude-normalised. On synthetic tests it detected **0%** of notes at peak levels ≤ 0.05 (typical phone-mic levels) and only worked on loud input (63% at 0.8). Android's default auto-gain likely made it work *sometimes*. Android's default noise suppression also treats sustained tones as noise.

**Changes:**
- Detectors replaced by amplitude-independent **MPM** (default) and **YIN**; legacy AMDF kept selectable for comparison
- Mic requested with `echoCancellation`, `noiseSuppression`, `autoGainControl` all **off** (toggle in Diagnostics)
- `ScriptProcessor` removed: `AnalyserNode` (fftSize = 4096, so reads return the *newest* samples) polled every 40 ms (~25/s, drift-compensated). AudioWorklet was considered but rejected — detection would still need to run on the main thread (heavy work on the audio render thread risks glitches), so it added complexity without benefit
- Display = median of accepted readings in the last 250 ms; reading dims ("stale") after 500 ms without detection
- Level gate 0.002 RMS (~-54 dBFS) before running detectors

**Synthetic results** (`tuner-test.html`, 540 cases/detector: 6 strings × ±25c × 3 harmonic profiles × 5 levels × 3 noise levels × 2 sample rates; pass = within ±3 cents of a single 4096-sample frame):

| Detector | Pass | Wrong note | Clean signals | SNR 10 dB | Notes |
|---|---|---|---|---|---|
| MPM | 84.8% | 0 | 100% | 59% | Failures are small (median 4.9c, max 20c) and only in noise |
| YIN | 78.4% | 62 | 100% | 43% | Octave/harmonic jumps in noise (up to 112c) |
| Legacy AMDF | 16.3% | 22 | 27% | 0% | 0% at levels ≤ 0.05 |

**Diagnostics panel** (tuner → "Diagnostics"): detector select, browser-processing toggle, live input level with gate marker, actual mic settings reported by the browser, analyses/s, and per-detector detect rate / Hz / clarity / analysis time over the last 3 s. When open (or during a test) all detectors run on every frame for comparison.

**Device test:** guided 6-string test (2.5 s get-ready + 5 s record per string). Per string and detector: detect rate, wrong-note rate (>100c from target — tune roughly first), median cents, stability (IQR in cents), time to first detection, clarity, analysis ms. Export via Copy / Download .json (numbers only, no audio).

**Verified headless** with Chrome's fake mic fed a WAV (A2 -12c, -33 dBFS): tuner read A2 -12 cents; MPM/YIN 100% detect, legacy 0%; ~25 analyses/s; device test completes and scores A2 at ±0.7c stability. Not yet verified on a real phone/guitar.

**Data for the waterfall (step 2):** `tuner.js` keeps a per-frame log (`frames`: time, level, per-detector freq/clarity/ms over the last 3 s) intended as the waterfall's data source. Step 2 should add a draw-time metric to Diagnostics.

The tuner runs in a self-contained IIFE and exposes only `window.YTLooperTuner.toggle()` for the keyboard shortcut in `app.js`.

## Resources

- [cwilso/PitchDetect](https://github.com/nicktrav/nicktrav.github.io/blob/master/pitch-detect/js/pitchdetect.js) — Reference implementation for autocorrelation-based pitch detection in the browser
- [MDN Web Audio API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API) — `AudioContext`, `AnalyserNode`, `ScriptProcessorNode`, `MediaStreamSource`
- [AMDF (Average Magnitude Difference Function)](https://en.wikipedia.org/wiki/Average_magnitude_difference_function) — The autocorrelation variant used for pitch estimation

## Implementation Summary

### Original implementation (pre-v1.2.0, kept for reference)

#### Audio pipeline

```
getUserMedia (mic) → MediaStreamSource → AnalyserNode (fftSize=8192) → ScriptProcessor (bufferSize=4096) → destination
```

The `ScriptProcessor`'s `onaudioprocess` callback reads time-domain data from the `AnalyserNode` and runs pitch detection on each buffer. (This read the *older* half of the 8192-sample window, adding ~85 ms latency.)

#### Pitch detection (AMDF autocorrelation) — now `legacy` in pitch.js

1. **RMS gate** — Compute RMS of the buffer; discard if below threshold (0.01) to ignore silence/noise
2. **Correlation computation** — For each lag offset 0..bufferSize/2, compute the average magnitude difference `|buffer[j] - buffer[j+offset]|`, then invert to get a correlation value (1 = perfect match, 0 = no match)
3. **Skip trivial peak** — Walk past the initial self-correlation peak (offsets where correlation > 0.8)
4. **Find best peak** — Scan remaining offsets for the highest correlation above 0.9; stop after passing the peak
5. **Quality check** — Reject if best correlation < 0.8
6. **Parabolic interpolation** — Refine the peak offset using neighboring correlation values for sub-sample accuracy
7. **Frequency** — `sampleRate / (bestOffset + shift)`

#### Frequency-to-note conversion

- Computes semitone distance from A4 (440 Hz) using `12 * log2(freq / 440)`
- Derives MIDI note number, octave, note name, and cents deviation (rounded to nearest integer)
- Closest guitar string found by minimum cents distance across standard tuning (E2 A2 D3 G3 B3 E4)

#### Display

- Note name + octave, frequency in Hz, cents deviation (+/- from nearest note)
- Gauge indicator positioned 0-100% (mapping -50 to +50 cents)
- Color coding: green (<=5 cents), yellow (<=15 cents), default otherwise
- Active guitar string highlighted

## Limitations

- ~~**ScriptProcessor is deprecated**~~ — removed in v1.2.0 (AnalyserNode polling)
- ~~**Not amplitude-normalised**~~ — fixed in v1.2.0 (MPM/YIN)
- **AMDF accuracy at extremes** — Struggles with very low frequencies (< ~80 Hz, e.g. drop tunings) and very high frequencies where the buffer doesn't capture enough periods
- **No noise filtering** — No noise gate beyond the simple RMS threshold; background noise can cause false detections (MPM's clarity threshold now rejects most noise frames)
- **Single note only** — Cannot detect chords or multiple simultaneous pitches
- **Buffer size tradeoff** — 4096 samples balances latency vs. accuracy; smaller buffers improve responsiveness but reduce low-frequency resolution
- **Fixed reference pitch** — A4 is hardcoded to 440 Hz; some players prefer 432 Hz or other calibrations
- **Browser compatibility** — `getUserMedia` and `AudioContext` support varies; `webkitAudioContext` fallback is included but older browsers may still fail

## Alternatives

| Approach | Pros | Cons |
|----------|------|------|
| **FFT-based detection** | Built into `AnalyserNode`; simple to implement | Poor frequency resolution at low frequencies without very large FFT sizes |
| **YIN algorithm** | More accurate than AMDF; better noise handling | More complex; higher CPU cost |
| **WASM-based detection** | Near-native performance; can use proven C/C++ libraries | Build toolchain complexity; larger payload |
| **ML pitch detection (CREPE/SPICE)** | State-of-the-art accuracy; handles noisy environments | Large model files; inference latency; dependency on TensorFlow.js or ONNX |
| **Web Audio API PitchDetector proposal** | Native browser API; zero JS overhead | Not yet implemented in any browser |

## Future Improvements

- ~~**AudioWorklet migration**~~ — superseded by AnalyserNode polling in v1.2.0 (see Step 1 rework)
- **WASM note detection** — Already listed in CLAUDE.md TODOs; could port a C library like Aubio for better accuracy and performance
- **Noise gate / filtering** — Apply a bandpass filter (80-1200 Hz for guitar) before detection to reduce false positives
- **Chord detection** — Use FFT to identify multiple simultaneous peaks
- **Reference pitch calibration** — Let users set A4 to something other than 440 Hz
- **Visual waveform display** — Show the raw audio waveform or a frequency spectrum alongside the tuner gauge
- ~~**Smoothing / averaging**~~ — done in v1.2.0 (250 ms median)
