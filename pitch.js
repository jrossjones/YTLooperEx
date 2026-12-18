/* ========================================
   YTLooper - Pitch Detection
   Pure functions shared by tuner.js and tuner-test.html.
   No DOM access — every detector takes (buffer, sampleRate, opts) and
   returns { freq, clarity } where freq is -1 when no pitch is accepted.
   clarity is the detector's own confidence measure (0..1, higher = cleaner);
   values are comparable within a detector, not across detectors.
   ======================================== */

(function (root) {
  'use strict';

  var NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  var DEFAULTS = {
    minFreq: 60,     // Hz — below low E2 (82 Hz) with headroom for drop tunings
    maxFreq: 1000    // Hz — above high E4 (330 Hz) with headroom for higher notes
  };

  var NO_PITCH = { freq: -1, clarity: 0 };

  function opt(opts, key) {
    return (opts && opts[key] !== undefined) ? opts[key] : DEFAULTS[key];
  }

  function rms(buffer) {
    var sum = 0;
    for (var i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
    return Math.sqrt(sum / buffer.length);
  }

  // Parabolic interpolation around index i; returns fractional offset (-0.5..0.5)
  function parabolicShift(arr, i) {
    if (i <= 0 || i >= arr.length - 1) return 0;
    var a = arr[i - 1], b = arr[i], c = arr[i + 1];
    var denom = a - 2 * b + c;
    if (denom === 0) return 0;
    var shift = 0.5 * (a - c) / denom;
    return Math.max(-0.5, Math.min(0.5, shift));
  }

  // ---- Legacy AMDF (original tuner.js algorithm, kept for comparison) ----
  // Note: not amplitude-normalised — only works within a narrow input level range.
  function legacy(buffer, sampleRate) {
    var size = buffer.length;
    var maxSamples = Math.floor(size / 2);
    var correlations = new Array(maxSamples);
    for (var offset = 0; offset < maxSamples; offset++) {
      var correlation = 0;
      for (var j = 0; j < maxSamples; j++) {
        correlation += Math.abs(buffer[j] - buffer[j + offset]);
      }
      correlations[offset] = 1 - correlation / maxSamples;
    }
    offset = 1;
    while (offset < maxSamples && correlations[offset] > 0.8) offset++;
    var bestOffset = -1, bestCorrelation = 0, found = false;
    for (; offset < maxSamples; offset++) {
      if (correlations[offset] > 0.9 && correlations[offset] > bestCorrelation) {
        bestCorrelation = correlations[offset];
        bestOffset = offset;
        found = true;
      } else if (found) {
        break;
      }
    }
    if (bestCorrelation < 0.8 || bestOffset <= 0) return { freq: -1, clarity: bestCorrelation };
    var shift = 0;
    if (bestOffset < maxSamples - 1) {
      var prev = correlations[bestOffset - 1], curr = correlations[bestOffset], next = correlations[bestOffset + 1];
      var d = 2 * (2 * curr - next - prev);
      if (d !== 0) shift = (next - prev) / d;
    }
    return { freq: sampleRate / (bestOffset + shift), clarity: bestCorrelation };
  }

  // ---- YIN (de Cheveigné & Kawahara, 2002) ----
  var YIN_THRESHOLD = 0.15;

  function yin(buffer, sampleRate, opts) {
    var minTau = Math.max(2, Math.floor(sampleRate / opt(opts, 'maxFreq')));
    var maxTau = Math.min(Math.floor(buffer.length / 2), Math.ceil(sampleRate / opt(opts, 'minFreq')));
    var W = buffer.length - maxTau;
    if (maxTau <= minTau || W <= 0) return NO_PITCH;

    // Difference function d(tau)
    var d = new Float32Array(maxTau + 1);
    for (var tau = 1; tau <= maxTau; tau++) {
      var sum = 0;
      for (var j = 0; j < W; j++) {
        var diff = buffer[j] - buffer[j + tau];
        sum += diff * diff;
      }
      d[tau] = sum;
    }

    // Cumulative mean normalised difference d'(tau)
    var cmnd = new Float32Array(maxTau + 1);
    cmnd[0] = 1;
    var running = 0;
    for (tau = 1; tau <= maxTau; tau++) {
      running += d[tau];
      cmnd[tau] = running > 0 ? d[tau] * tau / running : 1;
    }

    // First dip below threshold, then walk down to its local minimum
    var best = -1;
    for (tau = minTau; tau <= maxTau; tau++) {
      if (cmnd[tau] < YIN_THRESHOLD) {
        while (tau + 1 <= maxTau && cmnd[tau + 1] < cmnd[tau]) tau++;
        best = tau;
        break;
      }
    }
    if (best === -1) {
      // Report the global minimum's clarity for diagnostics, but reject
      var minVal = 1;
      for (tau = minTau; tau <= maxTau; tau++) if (cmnd[tau] < minVal) minVal = cmnd[tau];
      return { freq: -1, clarity: Math.max(0, 1 - minVal) };
    }
    var refined = best + parabolicShift(cmnd, best);
    return { freq: sampleRate / refined, clarity: Math.max(0, 1 - cmnd[best]) };
  }

  // ---- MPM / McLeod Pitch Method (McLeod & Wyvill, 2005) ----
  var MPM_K = 0.9;          // choose first key maximum within 90% of the highest
  var MPM_MIN_CLARITY = 0.8; // reject below this NSDF peak value

  function mpm(buffer, sampleRate, opts) {
    var minTau = Math.max(2, Math.floor(sampleRate / opt(opts, 'maxFreq')));
    var maxTau = Math.min(Math.floor(buffer.length / 2), Math.ceil(sampleRate / opt(opts, 'minFreq')));
    var W = buffer.length - maxTau;
    if (maxTau <= minTau || W <= 0) return NO_PITCH;

    // Normalised square difference function n(tau) = 2 r(tau) / m(tau), range -1..1
    var nsdf = new Float32Array(maxTau + 1);
    for (var tau = 0; tau <= maxTau; tau++) {
      var acf = 0, energy = 0;
      for (var j = 0; j < W; j++) {
        var a = buffer[j], b = buffer[j + tau];
        acf += a * b;
        energy += a * a + b * b;
      }
      nsdf[tau] = energy > 0 ? 2 * acf / energy : 0;
    }

    // Key maxima: highest point between each positive-going and negative-going zero crossing
    var keyMaxima = [];
    tau = 1;
    while (tau <= maxTau && nsdf[tau] > 0) tau++; // skip the lag-0 lobe
    while (tau <= maxTau) {
      while (tau <= maxTau && nsdf[tau] <= 0) tau++;
      var peak = -1;
      while (tau <= maxTau && nsdf[tau] > 0) {
        if (peak === -1 || nsdf[tau] > nsdf[peak]) peak = tau;
        tau++;
      }
      if (peak !== -1 && peak >= minTau && peak < maxTau) keyMaxima.push(peak);
    }
    if (!keyMaxima.length) return NO_PITCH;

    var highest = 0;
    keyMaxima.forEach(function (k) { if (nsdf[k] > highest) highest = nsdf[k]; });
    var chosen = -1;
    for (var i = 0; i < keyMaxima.length; i++) {
      if (nsdf[keyMaxima[i]] >= MPM_K * highest) { chosen = keyMaxima[i]; break; }
    }
    var clarity = nsdf[chosen];
    if (clarity < MPM_MIN_CLARITY) return { freq: -1, clarity: Math.max(0, clarity) };
    var refined = chosen + parabolicShift(nsdf, chosen);
    return { freq: sampleRate / refined, clarity: clarity };
  }

  // ---- Note helpers ----

  function frequencyToNote(freq, a4) {
    a4 = a4 || 440;
    var noteNum = 12 * Math.log2(freq / a4);
    var rounded = Math.round(noteNum);
    var midi = rounded + 69;
    return {
      note: NOTE_NAMES[((midi % 12) + 12) % 12],
      octave: Math.floor(midi / 12) - 1,
      cents: Math.round((noteNum - rounded) * 100),
      midi: midi
    };
  }

  function centsBetween(freq, ref) {
    return 1200 * Math.log2(freq / ref);
  }

  root.YTLPitch = {
    detectors: { mpm: mpm, yin: yin, legacy: legacy },
    detectorLabels: { mpm: 'MPM (McLeod)', yin: 'YIN', legacy: 'Legacy AMDF' },
    rms: rms,
    frequencyToNote: frequencyToNote,
    centsBetween: centsBetween,
    defaults: DEFAULTS
  };

})(typeof window !== 'undefined' ? window : this);
