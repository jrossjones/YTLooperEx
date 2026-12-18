/* ========================================
   YTLooper - Guitar Tuner
   Mic → AnalyserNode, polled on a timer for the newest samples.
   Pitch detection lives in pitch.js (MPM default; YIN and legacy AMDF
   selectable from the Diagnostics panel for comparison).
   ======================================== */

(function () {
  'use strict';

  var P = window.YTLPitch;

  // ---- Constants ----
  var BUFFER_SIZE = 4096;          // ~85 ms at 48 kHz — ~7 periods of low E2
  var ANALYSIS_INTERVAL_MS = 40;   // ~25 analyses per second
  var LEVEL_GATE = 0.002;          // RMS below this (~-54 dBFS) is treated as silence
  var SMOOTHING_WINDOW_MS = 250;   // display = median of accepted readings in this window
  var STALE_AFTER_MS = 500;        // dim the display when nothing detected for this long
  var RATE_WINDOW_MS = 3000;       // live detection-rate window
  var WRONG_NOTE_CENTS = 100;      // device test: further than this from the target = wrong note
  var TEST_READY_MS = 2500;
  var TEST_RECORD_MS = 5000;
  var DETECTOR_KEY = 'ytlooper_tuner_detector';
  var PROCESSING_KEY = 'ytlooper_tuner_processing';

  // Standard guitar tuning
  var GUITAR_STRINGS = [
    { name: 'E2', freq: 82.41 },
    { name: 'A2', freq: 110.00 },
    { name: 'D3', freq: 146.83 },
    { name: 'G3', freq: 196.00 },
    { name: 'B3', freq: 246.94 },
    { name: 'E4', freq: 329.63 }
  ];

  var DETECTOR_IDS = Object.keys(P.detectors);

  // ---- State ----
  var audioContext = null;
  var analyserNode = null;
  var sourceNode = null;
  var mediaStream = null;
  var isListening = false;
  var analysisTimer = null;
  var sampleBuffer = new Float32Array(BUFFER_SIZE);

  var detectorId = loadSetting(DETECTOR_KEY, 'mpm');
  if (!P.detectors[detectorId]) detectorId = 'mpm';
  var browserProcessing = loadSetting(PROCESSING_KEY, 'off') === 'on';

  var recentAccepted = [];   // [{t, freq}] for display smoothing
  var lastAcceptedAt = 0;
  // Per-frame log (last few seconds) — shared by live diagnostics; the
  // future waterfall display can draw from the same records.
  var frames = [];           // [{t, level, results: {id: {freq, clarity, ms}}}]
  var deviceTest = null;     // active guided test state, or null
  var lastTestReport = null;

  // ---- DOM References (cached on init) ----
  var tunerModal, tunerBtn, closeTunerBtn, startBtn, errorEl, noteEl, frequencyEl, centsEl,
    gaugeIndicator, stringEls, tunerBody,
    diagToggle, diagPanel, diagDetectorSelect, diagProcessingCheckbox, diagLevelBar, diagLevelText,
    diagInfo, diagRatesBody, diagTestBtn, diagTestStatus, diagTestResults, diagCopyBtn, diagDownloadBtn;

  function loadSetting(key, fallback) {
    try { return localStorage.getItem(key) || fallback; } catch (e) { return fallback; }
  }

  function saveSetting(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* ignore */ }
  }

  function diagnosticsOpen() {
    return diagPanel && !diagPanel.hidden;
  }

  // ---- Audio Setup ----

  function startListening() {
    if (isListening) {
      stopListening();
      return;
    }
    errorEl.textContent = '';

    // Browser voice processing (noise suppression in particular) treats a
    // sustained note as noise and removes it — off by default.
    var constraints = { audio: browserProcessing ? true : {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false
    } };

    navigator.mediaDevices.getUserMedia(constraints)
      .then(function (stream) {
        mediaStream = stream;
        audioContext = new (window.AudioContext || window.webkitAudioContext)();
        audioContext.resume();

        sourceNode = audioContext.createMediaStreamSource(stream);
        analyserNode = audioContext.createAnalyser();
        // fftSize == buffer length so getFloatTimeDomainData returns the newest samples
        analyserNode.fftSize = BUFFER_SIZE;
        analyserNode.smoothingTimeConstant = 0;
        sourceNode.connect(analyserNode);

        isListening = true;
        startBtn.textContent = 'Stop Tuner';
        startBtn.classList.add('listening');
        diagTestBtn.disabled = false;
        updateStaticInfo();
        scheduleAnalysis();
      })
      .catch(function (err) {
        if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
          errorEl.textContent = 'Microphone permission denied. Please allow access and try again.';
        } else {
          errorEl.textContent = 'Could not access microphone: ' + err.message;
        }
      });
  }

  function stopListening() {
    isListening = false;
    if (analysisTimer) {
      clearTimeout(analysisTimer);
      analysisTimer = null;
    }
    if (startBtn) {
      startBtn.textContent = 'Start Tuner';
      startBtn.classList.remove('listening');
    }
    if (deviceTest) cancelDeviceTest('Test stopped (tuner was stopped).');
    if (diagTestBtn) diagTestBtn.disabled = true;

    if (analyserNode) { analyserNode.disconnect(); analyserNode = null; }
    if (sourceNode) { sourceNode.disconnect(); sourceNode = null; }
    if (mediaStream) {
      mediaStream.getTracks().forEach(function (track) { track.stop(); });
      mediaStream = null;
    }
    if (audioContext) { audioContext.close(); audioContext = null; }

    frames = [];
    recentAccepted = [];
    if (noteEl) resetDisplay();
  }

  function restartListening() {
    if (!isListening) return;
    stopListening();
    startListening();
  }

  // ---- Analysis Loop ----

  // Fixed-rate schedule: subtract the time the analysis itself took
  function scheduleAnalysis(delay) {
    analysisTimer = setTimeout(function () {
      if (!isListening) return;
      var t0 = performance.now();
      analyse();
      scheduleAnalysis(Math.max(0, ANALYSIS_INTERVAL_MS - (performance.now() - t0)));
    }, delay === undefined ? ANALYSIS_INTERVAL_MS : delay);
  }

  function analyse() {
    var now = performance.now();
    analyserNode.getFloatTimeDomainData(sampleBuffer);
    var level = P.rms(sampleBuffer);
    var frame = { t: now, level: level, results: {} };

    if (level >= LEVEL_GATE) {
      // Run every detector when comparing (diagnostics open or device test running)
      var ids = (diagnosticsOpen() || deviceTest) ? DETECTOR_IDS : [detectorId];
      ids.forEach(function (id) {
        var t0 = performance.now();
        var r = P.detectors[id](sampleBuffer, audioContext.sampleRate);
        frame.results[id] = { freq: r.freq, clarity: r.clarity, ms: performance.now() - t0 };
      });
    }

    frames.push(frame);
    while (frames.length && frames[0].t < now - RATE_WINDOW_MS) frames.shift();

    var mine = frame.results[detectorId];
    if (mine && mine.freq > 0 && isFinite(mine.freq)) {
      lastAcceptedAt = now;
      recentAccepted.push({ t: now, freq: mine.freq });
    }
    while (recentAccepted.length && recentAccepted[0].t < now - SMOOTHING_WINDOW_MS) recentAccepted.shift();

    if (recentAccepted.length) {
      updateDisplay(median(recentAccepted.map(function (r) { return r.freq; })));
    }
    tunerBody.classList.toggle('stale', now - lastAcceptedAt > STALE_AFTER_MS);

    if (deviceTest) recordTestFrame(frame, now);
    if (diagnosticsOpen()) updateLiveDiagnostics(frame);
  }

  function median(values) {
    var s = values.slice().sort(function (a, b) { return a - b; });
    var m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function toDb(level) {
    return level > 0 ? 20 * Math.log10(level) : -Infinity;
  }

  // ---- Display Updates ----

  function findClosestString(freq) {
    var closestIdx = 0, closestDist = Infinity;
    for (var i = 0; i < GUITAR_STRINGS.length; i++) {
      var dist = Math.abs(P.centsBetween(freq, GUITAR_STRINGS[i].freq));
      if (dist < closestDist) { closestDist = dist; closestIdx = i; }
    }
    return closestIdx;
  }

  function updateDisplay(freq) {
    var noteInfo = P.frequencyToNote(freq);
    var closestStringIdx = findClosestString(freq);

    noteEl.textContent = noteInfo.note + noteInfo.octave;
    frequencyEl.textContent = freq.toFixed(1) + ' Hz';

    var absCents = Math.abs(noteInfo.cents);
    centsEl.textContent = noteInfo.cents === 0 ? 'in tune' : (noteInfo.cents > 0 ? '+' : '') + noteInfo.cents + ' cents';

    var gaugePct = Math.max(0, Math.min(100, 50 + noteInfo.cents));
    gaugeIndicator.style.left = gaugePct + '%';
    gaugeIndicator.classList.remove('in-tune', 'close');
    if (absCents <= 5) gaugeIndicator.classList.add('in-tune');
    else if (absCents <= 15) gaugeIndicator.classList.add('close');

    for (var i = 0; i < stringEls.length; i++) {
      stringEls[i].classList.toggle('active', i === closestStringIdx);
    }
  }

  function resetDisplay() {
    noteEl.textContent = '--';
    frequencyEl.textContent = '-- Hz';
    centsEl.textContent = '';
    gaugeIndicator.style.left = '50%';
    gaugeIndicator.classList.remove('in-tune', 'close');
    tunerBody.classList.remove('stale');
    for (var i = 0; i < stringEls.length; i++) stringEls[i].classList.remove('active');
  }

  // ---- Live Diagnostics ----

  function trackSettings() {
    var track = mediaStream && mediaStream.getAudioTracks()[0];
    return track && track.getSettings ? track.getSettings() : {};
  }

  function deviceInfo() {
    var s = trackSettings();
    return {
      userAgent: navigator.userAgent,
      sampleRate: audioContext ? audioContext.sampleRate : null,
      baseLatencyMs: audioContext && audioContext.baseLatency ? +(audioContext.baseLatency * 1000).toFixed(1) : null,
      requestedBrowserProcessing: browserProcessing,
      echoCancellation: s.echoCancellation,
      noiseSuppression: s.noiseSuppression,
      autoGainControl: s.autoGainControl,
      channelCount: s.channelCount
    };
  }

  function fmtSetting(v) {
    return v === undefined ? 'n/a' : (v ? 'on' : 'off');
  }

  function updateStaticInfo() {
    if (!diagInfo) return;
    if (!isListening) {
      diagInfo.innerHTML = '<span class="diag-muted diag-span">Start the tuner to see live readings.</span>';
      return;
    }
    var info = deviceInfo();
    diagInfo.innerHTML =
      '<div><span>Sample rate</span><b>' + info.sampleRate + ' Hz</b></div>' +
      '<div><span>Base latency</span><b>' + (info.baseLatencyMs !== null ? info.baseLatencyMs + ' ms' : 'n/a') + '</b></div>' +
      '<div><span>Noise suppression</span><b>' + fmtSetting(info.noiseSuppression) + '</b></div>' +
      '<div><span>Auto gain</span><b>' + fmtSetting(info.autoGainControl) + '</b></div>' +
      '<div><span>Echo cancellation</span><b>' + fmtSetting(info.echoCancellation) + '</b></div>' +
      '<div><span>Analyses / s</span><b id="diag-aps">–</b></div>';
  }

  function updateLiveDiagnostics(frame) {
    var db = toDb(frame.level);
    // Bar spans -80..0 dBFS; gate marker drawn in CSS at the gate's position
    var pct = Math.max(0, Math.min(100, (db + 80) / 80 * 100));
    diagLevelBar.style.width = pct + '%';
    diagLevelBar.classList.toggle('below-gate', frame.level < LEVEL_GATE);
    diagLevelText.textContent = isFinite(db) ? db.toFixed(0) + ' dBFS' : '-∞ dBFS';

    var aps = document.getElementById('diag-aps');
    if (aps && frames.length > 1) {
      var span = (frames[frames.length - 1].t - frames[0].t) / 1000;
      aps.textContent = span > 0 ? ((frames.length - 1) / span).toFixed(1) : '–';
    }

    var rows = '';
    DETECTOR_IDS.forEach(function (id) {
      var above = 0, accepted = 0, msSum = 0, msMax = 0, clarSum = 0;
      frames.forEach(function (f) {
        var r = f.results[id];
        if (!r) return;
        above++;
        if (r.freq > 0) accepted++;
        msSum += r.ms; msMax = Math.max(msMax, r.ms);
        clarSum += r.clarity;
      });
      var last = frame.results[id];
      rows += '<tr' + (id === detectorId ? ' class="selected"' : '') + '><td>' + P.detectorLabels[id] + '</td>' +
        '<td>' + (above ? Math.round(100 * accepted / above) + '%' : '–') + '</td>' +
        '<td>' + (last && last.freq > 0 ? last.freq.toFixed(1) : '–') + '</td>' +
        '<td>' + (above ? (clarSum / above).toFixed(2) : '–') + '</td>' +
        '<td>' + (above ? (msSum / above).toFixed(1) + ' / ' + msMax.toFixed(1) : '–') + '</td></tr>';
    });
    diagRatesBody.innerHTML = rows;
  }

  // ---- Guided Device Test ----

  function newStringStats() {
    var per = {};
    DETECTOR_IDS.forEach(function (id) {
      per[id] = { aboveGate: 0, accepted: 0, wrongNote: 0, cents: [], claritySum: 0, msSum: 0, msMax: 0, firstDetectMs: null };
    });
    return { levels: [], frames: 0, firstAboveGateAt: null, perDetector: per };
  }

  function startDeviceTest() {
    if (!isListening) return;
    deviceTest = { stringIdx: 0, phase: 'ready', phaseStart: performance.now(), results: {} };
    GUITAR_STRINGS.forEach(function (s) { deviceTest.results[s.name] = newStringStats(); });
    diagTestBtn.textContent = 'Cancel test';
    diagTestResults.innerHTML = '';
    diagCopyBtn.disabled = true;
    diagDownloadBtn.disabled = true;
    updateTestStatus(performance.now());
  }

  function cancelDeviceTest(msg) {
    deviceTest = null;
    diagTestBtn.textContent = 'Run device test';
    diagTestStatus.textContent = msg || 'Test cancelled.';
  }

  function updateTestStatus(now) {
    var s = GUITAR_STRINGS[deviceTest.stringIdx];
    var elapsed = now - deviceTest.phaseStart;
    if (deviceTest.phase === 'ready') {
      diagTestStatus.innerHTML = 'Get ready: pluck <b>' + s.name + '</b> and let it ring… ' +
        Math.ceil((TEST_READY_MS - elapsed) / 1000) + ' s';
    } else {
      diagTestStatus.innerHTML = '<span class="diag-rec">●</span> Recording <b>' + s.name + '</b> (' +
        (deviceTest.stringIdx + 1) + '/' + GUITAR_STRINGS.length + ')… ' + Math.ceil((TEST_RECORD_MS - elapsed) / 1000) + ' s';
    }
  }

  function recordTestFrame(frame, now) {
    var elapsed = now - deviceTest.phaseStart;
    if (deviceTest.phase === 'ready') {
      if (elapsed >= TEST_READY_MS) { deviceTest.phase = 'record'; deviceTest.phaseStart = now; }
      updateTestStatus(now);
      return;
    }

    var target = GUITAR_STRINGS[deviceTest.stringIdx];
    var st = deviceTest.results[target.name];
    st.frames++;
    st.levels.push(frame.level);
    if (frame.level >= LEVEL_GATE && st.firstAboveGateAt === null) st.firstAboveGateAt = now;

    DETECTOR_IDS.forEach(function (id) {
      var r = frame.results[id];
      if (!r) return;
      var d = st.perDetector[id];
      d.aboveGate++;
      d.claritySum += r.clarity;
      d.msSum += r.ms;
      d.msMax = Math.max(d.msMax, r.ms);
      if (r.freq > 0 && isFinite(r.freq)) {
        d.accepted++;
        if (d.firstDetectMs === null && st.firstAboveGateAt !== null) d.firstDetectMs = now - st.firstAboveGateAt;
        var c = P.centsBetween(r.freq, target.freq);
        if (Math.abs(c) > WRONG_NOTE_CENTS) d.wrongNote++;
        else d.cents.push(c);
      }
    });

    if (elapsed >= TEST_RECORD_MS) {
      deviceTest.stringIdx++;
      if (deviceTest.stringIdx >= GUITAR_STRINGS.length) {
        finishDeviceTest();
        return;
      }
      deviceTest.phase = 'ready';
      deviceTest.phaseStart = now;
    }
    updateTestStatus(now);
  }

  function round(v, dp) {
    if (v === null || v === undefined || !isFinite(v)) return null;
    var f = Math.pow(10, dp || 0);
    return Math.round(v * f) / f;
  }

  function iqr(values) {
    if (values.length < 4) return null;
    var s = values.slice().sort(function (a, b) { return a - b; });
    return s[Math.floor(s.length * 0.75)] - s[Math.floor(s.length * 0.25)];
  }

  function finishDeviceTest() {
    var results = deviceTest.results;
    deviceTest = null;
    diagTestBtn.textContent = 'Run device test';
    diagTestStatus.textContent = 'Test complete.';

    var report = {
      app: 'YTLooperEx tuner diagnostics',
      appVersion: (document.querySelector('.app-version') || {}).textContent || null,
      date: new Date().toISOString(),
      selectedDetector: detectorId,
      settings: { bufferSize: BUFFER_SIZE, analysisIntervalMs: ANALYSIS_INTERVAL_MS, levelGate: LEVEL_GATE,
        levelGateDb: round(toDb(LEVEL_GATE), 1), wrongNoteCents: WRONG_NOTE_CENTS, recordMs: TEST_RECORD_MS },
      device: deviceInfo(),
      strings: {}
    };

    GUITAR_STRINGS.forEach(function (s) {
      var st = results[s.name];
      var entry = {
        targetHz: s.freq,
        frames: st.frames,
        medianLevelDb: st.levels.length ? round(toDb(median(st.levels)), 1) : null,
        peakLevelDb: st.levels.length ? round(toDb(Math.max.apply(null, st.levels)), 1) : null,
        detectors: {}
      };
      DETECTOR_IDS.forEach(function (id) {
        var d = st.perDetector[id];
        entry.detectors[id] = {
          aboveGateFrames: d.aboveGate,
          detectRatePct: d.aboveGate ? round(100 * d.accepted / d.aboveGate, 0) : null,
          wrongNotePct: d.accepted ? round(100 * d.wrongNote / d.accepted, 0) : null,
          medianCents: d.cents.length ? round(median(d.cents), 1) : null,
          stabilityIqrCents: round(iqr(d.cents), 1),
          firstDetectMs: round(d.firstDetectMs, 0),
          avgClarity: d.aboveGate ? round(d.claritySum / d.aboveGate, 2) : null,
          avgMs: d.aboveGate ? round(d.msSum / d.aboveGate, 2) : null,
          maxMs: d.aboveGate ? round(d.msMax, 2) : null
        };
      });
      report.strings[s.name] = entry;
    });

    lastTestReport = report;
    renderTestReport(report);
    diagCopyBtn.disabled = false;
    diagDownloadBtn.disabled = false;
  }

  function cell(v, suffix) {
    return v === null || v === undefined ? '–' : v + (suffix || '');
  }

  function renderTestReport(report) {
    var short = { mpm: 'MPM', yin: 'YIN', legacy: 'Legacy' };
    var html = '<table class="diag-table"><thead><tr><th>String</th><th>dBFS</th>';
    DETECTOR_IDS.forEach(function (id) { html += '<th>' + (short[id] || id) + '</th>'; });
    html += '</tr></thead><tbody>';
    GUITAR_STRINGS.forEach(function (s) {
      var e = report.strings[s.name];
      html += '<tr><td>' + s.name + '</td><td>' + cell(e.medianLevelDb) + '</td>';
      DETECTOR_IDS.forEach(function (id) {
        var d = e.detectors[id];
        html += '<td title="detect rate · wrong notes · stability (IQR cents)">' + cell(d.detectRatePct, '%') +
          '<span class="diag-sub">' + cell(d.wrongNotePct, '% wrong') + '</span>' +
          '<span class="diag-sub">±' + cell(d.stabilityIqrCents, 'c') + '</span></td>';
      });
      html += '</tr>';
    });
    html += '</tbody></table><p class="diag-muted">Per detector: detection rate, wrong-note rate, and stability (spread of readings in cents; lower is steadier). Level is the median input level.</p>';
    diagTestResults.innerHTML = html;
  }

  function reportFilename() {
    var d = new Date();
    return 'ytlex-tuner-diagnostics-' + d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0') + '.json';
  }

  function copyReport() {
    if (!lastTestReport) return;
    var text = JSON.stringify(lastTestReport, null, 2);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        diagTestStatus.textContent = 'Report copied to clipboard.';
      }, function () {
        diagTestStatus.textContent = 'Copy failed — use Download instead.';
      });
    } else {
      diagTestStatus.textContent = 'Clipboard unavailable — use Download instead.';
    }
  }

  function downloadReport() {
    if (!lastTestReport) return;
    var blob = new Blob([JSON.stringify(lastTestReport, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = reportFilename();
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // ---- Modal Management ----

  function openModal() {
    tunerModal.hidden = false;
  }

  function closeModal() {
    tunerModal.hidden = true;
    stopListening();
  }

  function toggleModal() {
    if (tunerModal.hidden) openModal();
    else closeModal();
  }

  function toggleDiagnostics() {
    diagPanel.hidden = !diagPanel.hidden;
    diagToggle.textContent = diagPanel.hidden ? 'Diagnostics ▸' : 'Diagnostics ▾';
    updateStaticInfo();
  }

  // ---- Initialization ----

  function init() {
    tunerModal = document.getElementById('tuner-modal');
    tunerBtn = document.getElementById('tuner-btn');
    closeTunerBtn = document.getElementById('close-tuner-btn');
    startBtn = document.getElementById('tuner-start-btn');
    errorEl = document.getElementById('tuner-error');
    noteEl = document.getElementById('tuner-note');
    frequencyEl = document.getElementById('tuner-frequency');
    centsEl = document.getElementById('tuner-cents');
    gaugeIndicator = document.getElementById('tuner-gauge-indicator');
    stringEls = document.getElementById('tuner-strings').querySelectorAll('.tuner-string');
    tunerBody = tunerModal.querySelector('.tuner-body');

    diagToggle = document.getElementById('tuner-diag-toggle');
    diagPanel = document.getElementById('tuner-diag');
    diagDetectorSelect = document.getElementById('diag-detector-select');
    diagProcessingCheckbox = document.getElementById('diag-processing-checkbox');
    diagLevelBar = document.getElementById('diag-level-bar');
    diagLevelText = document.getElementById('diag-level-text');
    diagInfo = document.getElementById('diag-info');
    diagRatesBody = document.getElementById('diag-rates-body');
    diagTestBtn = document.getElementById('diag-test-btn');
    diagTestStatus = document.getElementById('diag-test-status');
    diagTestResults = document.getElementById('diag-test-results');
    diagCopyBtn = document.getElementById('diag-copy-btn');
    diagDownloadBtn = document.getElementById('diag-download-btn');

    // Level gate marker position on the -80..0 dBFS bar
    document.getElementById('diag-gate-marker').style.left = ((toDb(LEVEL_GATE) + 80) / 80 * 100) + '%';

    diagDetectorSelect.innerHTML = DETECTOR_IDS.map(function (id) {
      return '<option value="' + id + '"' + (id === detectorId ? ' selected' : '') + '>' + P.detectorLabels[id] + '</option>';
    }).join('');
    diagProcessingCheckbox.checked = browserProcessing;
    diagTestBtn.disabled = true;
    diagCopyBtn.disabled = true;
    diagDownloadBtn.disabled = true;

    tunerBtn.addEventListener('click', toggleModal);
    closeTunerBtn.addEventListener('click', closeModal);
    tunerModal.querySelector('.modal-backdrop').addEventListener('click', closeModal);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !tunerModal.hidden) closeModal();
    });

    startBtn.addEventListener('click', startListening);
    diagToggle.addEventListener('click', toggleDiagnostics);

    diagDetectorSelect.addEventListener('change', function () {
      detectorId = diagDetectorSelect.value;
      saveSetting(DETECTOR_KEY, detectorId);
      recentAccepted = [];
    });

    diagProcessingCheckbox.addEventListener('change', function () {
      browserProcessing = diagProcessingCheckbox.checked;
      saveSetting(PROCESSING_KEY, browserProcessing ? 'on' : 'off');
      restartListening(); // constraints only apply to a new mic stream
    });

    diagTestBtn.addEventListener('click', function () {
      if (deviceTest) cancelDeviceTest();
      else startDeviceTest();
    });
    diagCopyBtn.addEventListener('click', copyReport);
    diagDownloadBtn.addEventListener('click', downloadReport);

    window.addEventListener('beforeunload', stopListening);
    updateStaticInfo();
  }

  // Expose toggle for keyboard shortcut in app.js
  window.YTLooperTuner = { toggle: function () { toggleModal(); } };

  init();

})();
