/* ========================================
   YTLooper - Application Logic
   ======================================== */

(function () {
  'use strict';

  // ---- Constants ----
  const POLL_INTERVAL_MS = 100;
  const STORAGE_PREFIX = 'ytlooper_sections_';
  const DEFAULT_SPEEDS = [0.8, 0.9, 1];
  const SHARE_URL_WARN_LENGTH = 2000;
  const TOAST_DURATION_MS = 3000;
  const IDEAS_STORAGE_KEY = 'ytlooper_ideas';
  // Per-video metadata: { [videoId]: { title, titleSource, status, lastOpened, tags } }
  // titleSource: 'youtube' (default; refreshed on open), 'custom' (user-renamed; never
  // overwritten) or 'shared' (short title from a share link; replaced on first open)
  const LIBRARY_STORAGE_KEY = 'ytlooper_library';
  const STATUS_LABELS = { learn: 'To learn', wip: 'WIP', done: 'Done' };
  const UNDO_TOAST_DURATION_MS = 6000;
  const MAX_TAG_LENGTH = 30;
  const SHARED_TITLE_LENGTH = 20;
  const SONGS_HASH = 'songs';
  const BACKUP_FORMAT = 'ytlooperex-backup';
  const DEFAULT_DOC_TITLE = document.title;

  // ---- State ----
  let player = null;
  let apiReady = false;
  let pendingVideoId = null;
  let currentVideoId = null;
  let duration = 0;
  let pollInterval = null;
  let isPlaying = false;

  // AB Loop state
  let pointA = 0;
  let pointB = 0;
  let loopEnabled = true;

  // Section playlist state
  let sections = [];
  let activeSectionId = null;

  // Timeline drag state
  let draggingHandle = null; // 'a', 'b', or null

  // Available speed rates (populated from player or defaults)
  let availableRates = DEFAULT_SPEEDS;
  let currentRate = 1;

  // Poll tick counter (for throttled dirty re-render)
  let pollTick = 0;

  // Speed ramp state
  let speedRampEnabled = false;
  let speedRampStart = 0.80;
  let speedRampEnd = 1.00;
  let speedRampStep = 0.05;

  // Timeline zoom state
  let zoomStart = 0;
  let zoomEnd = 0;
  let isZoomed = false;

  // Fullscreen & overlay state
  let isFullscreen = false;
  let overlayMode = 'off'; // 'off' | 'auto' | 'on'
  let overlayTimeout = null;
  const OVERLAY_HIDE_DELAY_MS = 3000;

  // Share state
  let pendingSharedSections = null;

  // Video title state (video ID whose title is currently displayed)
  let titleShownForId = null;

  // Ideas notepad state
  let ideas = [];

  // Song library state
  let libraryFilter = 'all';
  let libraryTagFilter = []; // lowercase tag keys; songs matching ANY are shown
  let libraryVisibleIds = []; // song IDs currently shown in the library (for sharing)

  // Song import queue (shared song links / backup restore)
  let songImportQueue = [];
  let songImportApplyAll = null; // 'merge' | 'replace' | 'skip' once "apply to all" is chosen
  let songImportStats = null;

  // ---- DOM References ----
  const urlInput = document.getElementById('url-input');
  const loadBtn = document.getElementById('load-btn');
  const urlError = document.getElementById('url-error');
  const videoWrapper = document.getElementById('video-wrapper');
  const playerPlaceholder = document.getElementById('player-placeholder');
  const playPauseBtn = document.getElementById('play-pause-btn');
  const playIcon = document.getElementById('play-icon');
  const pauseIcon = document.getElementById('pause-icon');
  const timeDisplay = document.getElementById('time-display');
  const speedButtonsContainer = document.getElementById('speed-buttons');
  const loopToggleBtn = document.getElementById('loop-toggle-btn');
  const setABtn = document.getElementById('set-a-btn');
  const setBBtn = document.getElementById('set-b-btn');
  const resetABBtn = document.getElementById('reset-ab-btn');
  const aTimeDisplay = document.getElementById('a-time-display');
  const bTimeDisplay = document.getElementById('b-time-display');
  const timelineTrack = document.getElementById('timeline-track');
  const loopRegion = document.getElementById('loop-region');
  const playhead = document.getElementById('playhead');
  const handleA = document.getElementById('handle-a');
  const handleB = document.getElementById('handle-b');
  const controlsBar = document.getElementById('controls-bar');
  const timelineSection = document.getElementById('timeline-section');
  const sectionsPanel = document.getElementById('sections-panel');
  const addSectionBtn = document.getElementById('add-section-btn');
  const addSectionForm = document.getElementById('add-section-form');
  const sectionNameInput = document.getElementById('section-name-input');
  const saveSectionBtn = document.getElementById('save-section-btn');
  const cancelSectionBtn = document.getElementById('cancel-section-btn');
  const sectionList = document.getElementById('section-list');
  const noSectionsMsg = document.getElementById('no-sections-msg');
  const importBtn = document.getElementById('import-btn');
  const exportBtn = document.getElementById('export-btn');
  const importFileInput = document.getElementById('import-file-input');
  const speedDecrementBtn = document.getElementById('speed-decrement-btn');
  const speedIncrementBtn = document.getElementById('speed-increment-btn');
  const speedValueDisplay = document.getElementById('speed-value-display');
  const restartLoopBtn = document.getElementById('restart-loop-btn');
  const zoomBtn = document.getElementById('zoom-btn');
  const speedRampBar = document.getElementById('speed-ramp-bar');
  const rampToggleBtn = document.getElementById('ramp-toggle-btn');
  const rampStartInput = document.getElementById('ramp-start-input');
  const rampEndInput = document.getElementById('ramp-end-input');
  const rampStepInput = document.getElementById('ramp-step-input');
  const shortcutsBtn = document.getElementById('shortcuts-btn');
  const shortcutsModal = document.getElementById('shortcuts-modal');
  const closeModalBtn = document.getElementById('close-modal-btn');
  const videoOverlay = document.getElementById('video-overlay');
  const overlayControls = document.getElementById('overlay-controls');
  const overlayRestartBtn = document.getElementById('overlay-restart-btn');
  const overlaySpeedDownBtn = document.getElementById('overlay-speed-down-btn');
  const overlaySpeedUpBtn = document.getElementById('overlay-speed-up-btn');
  const overlaySpeedDisplay = document.getElementById('overlay-speed-display');
  const overlayPlayPauseBtn = document.getElementById('overlay-play-pause-btn');
  const overlayPlayIcon = document.getElementById('overlay-play-icon');
  const overlayPauseIcon = document.getElementById('overlay-pause-icon');
  const overlayFullscreenBtn = document.getElementById('overlay-fullscreen-btn');
  const overlayFsEnterIcon = document.getElementById('overlay-fs-enter-icon');
  const overlayFsExitIcon = document.getElementById('overlay-fs-exit-icon');
  const overlayToggleBtn = document.getElementById('overlay-toggle-btn');
  const overlayModeLabel = document.getElementById('overlay-mode-label');
  const fullscreenBtn = document.getElementById('fullscreen-btn');
  const shareBtn = document.getElementById('share-btn');
  const shareModal = document.getElementById('share-modal');
  const closeShareModalBtn = document.getElementById('close-share-modal-btn');
  const shareModalMessage = document.getElementById('share-modal-message');
  const shareMergeBtn = document.getElementById('share-merge-btn');
  const shareReplaceBtn = document.getElementById('share-replace-btn');
  const shareCancelBtn = document.getElementById('share-cancel-btn');
  const videoTitleEl = document.getElementById('video-title');
  const videoTitleRow = document.getElementById('video-title-row');
  const videoStatusSelect = document.getElementById('video-status-select');
  const libraryBtn = document.getElementById('library-btn');
  const libraryModal = document.getElementById('library-modal');
  const closeLibraryBtn = document.getElementById('close-library-btn');
  const libraryFilters = document.getElementById('library-filters');
  const libraryList = document.getElementById('library-list');
  const noLibraryMsg = document.getElementById('no-library-msg');
  const libraryTagFilters = document.getElementById('library-tag-filters');
  const shareSongsBtn = document.getElementById('share-songs-btn');
  const backupLibraryBtn = document.getElementById('backup-library-btn');
  const restoreLibraryBtn = document.getElementById('restore-library-btn');
  const restoreFileInput = document.getElementById('restore-file-input');
  const renameTitleBtn = document.getElementById('rename-title-btn');
  const videoTagsRow = document.getElementById('video-tags-row');
  const tagSuggestions = document.getElementById('tag-suggestions');
  const sectionsProgress = document.getElementById('sections-progress');
  const songImportModal = document.getElementById('song-import-modal');
  const songImportHeading = document.getElementById('song-import-heading');
  const songImportMessage = document.getElementById('song-import-message');
  const songImportApplyAllLabel = document.getElementById('song-import-apply-all-label');
  const songImportApplyAllCheckbox = document.getElementById('song-import-apply-all');
  const songImportApplyAllText = document.getElementById('song-import-apply-all-text');
  const songImportMergeBtn = document.getElementById('song-import-merge-btn');
  const songImportReplaceBtn = document.getElementById('song-import-replace-btn');
  const songImportSkipBtn = document.getElementById('song-import-skip-btn');
  const overviewTrack = document.getElementById('overview-track');
  const overviewLoopRegion = document.getElementById('overview-loop-region');
  const overviewPlayhead = document.getElementById('overview-playhead');
  const overviewWindow = document.getElementById('overview-window');
  const ideasBtn = document.getElementById('ideas-btn');
  const ideasModal = document.getElementById('ideas-modal');
  const closeIdeasBtn = document.getElementById('close-ideas-btn');
  const ideaInput = document.getElementById('idea-input');
  const addIdeaBtn = document.getElementById('add-idea-btn');
  const ideasList = document.getElementById('ideas-list');
  const noIdeasMsg = document.getElementById('no-ideas-msg');
  const copyIdeasBtn = document.getElementById('copy-ideas-btn');
  const downloadIdeasBtn = document.getElementById('download-ideas-btn');

  // ---- YouTube IFrame API ----

  function loadYouTubeAPI() {
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    const firstScript = document.getElementsByTagName('script')[0];
    firstScript.parentNode.insertBefore(tag, firstScript);
  }

  window.onYouTubeIframeAPIReady = function () {
    apiReady = true;
    if (pendingVideoId) {
      createPlayer(pendingVideoId);
      pendingVideoId = null;
    }
  };

  // ---- URL Parsing ----

  function extractVideoId(input) {
    input = input.trim();
    const patterns = [
      /(?:youtube\.com\/watch\?.*v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/,
      /^([a-zA-Z0-9_-]{11})$/
    ];
    for (const pattern of patterns) {
      const match = input.match(pattern);
      if (match) return match[1];
    }
    return null;
  }

  // ---- Player Management ----

  function loadVideo(videoId) {
    currentVideoId = videoId;
    urlError.textContent = '';
    duration = 0;
    activeSectionId = null;
    isZoomed = false;
    zoomStart = 0;
    zoomEnd = 0;
    clearVideoTitle();
    var entry = updateLibraryEntry(videoId, { lastOpened: Date.now() });
    // Until the real title arrives, show the saved title (or the ID)
    videoTitleEl.textContent = entry.title || videoId;
    videoTitleEl.title = entry.title || '';
    videoStatusSelect.value = entry.status;
    videoTitleRow.hidden = false;
    renderVideoTags();

    // Update URL hash
    history.replaceState(null, '', '#' + videoId);

    if (!apiReady) {
      pendingVideoId = videoId;
      return;
    }

    if (player && typeof player.loadVideoById === 'function') {
      player.loadVideoById(videoId);
      // onPlayerReady won't fire for loadVideoById, so load sections now
      // Duration will be picked up by the polling loop or state change handler
      loadSections();
      processSharedSections();
      showControls();
    } else {
      createPlayer(videoId);
    }
  }

  function createPlayer(videoId) {
    playerPlaceholder.style.display = 'none';

    // YouTube API needs pixel dimensions; compute from the wrapper
    var rect = videoWrapper.getBoundingClientRect();
    var w = Math.round(rect.width);
    var h = Math.round(rect.height);

    player = new YT.Player('yt-player', {
      width: w,
      height: h,
      videoId: videoId,
      playerVars: {
        autoplay: 1,
        controls: 1,
        modestbranding: 1,
        rel: 0,
        fs: 1,
        playsinline: 1,
        origin: window.location.origin
      },
      events: {
        onReady: onPlayerReady,
        onStateChange: onPlayerStateChange,
        onPlaybackRateChange: onPlaybackRateChange,
        onError: onPlayerError
      }
    });
  }

  function onPlayerReady() {
    duration = player.getDuration();

    renderSpeedButtons();
    resetAB();
    loadSections();
    processSharedSections();
    showControls();
    startPolling();
    updateVideoTitle();
  }

  function onPlayerStateChange(event) {
    switch (event.data) {
      case YT.PlayerState.PLAYING:
        isPlaying = true;
        updatePlayPauseIcon();
        startPolling();
        // Update duration in case it wasn't available before
        if (!duration || duration <= 0) {
          duration = player.getDuration();
          resetAB();
        }
        break;
      case YT.PlayerState.PAUSED:
        isPlaying = false;
        updatePlayPauseIcon();
        break;
      case YT.PlayerState.ENDED:
        isPlaying = false;
        updatePlayPauseIcon();
        if (loopEnabled) {
          player.seekTo(pointA, true);
          player.playVideo();
        }
        break;
    }
  }

  function onPlayerError(event) {
    const errors = {
      2: 'Invalid video ID.',
      5: 'This video cannot be played in an embedded player.',
      100: 'Video not found or removed.',
      101: 'The video owner does not allow embedded playback.',
      150: 'The video owner does not allow embedded playback.'
    };
    urlError.textContent = errors[event.data] || 'An error occurred loading the video.';
  }

  function onPlaybackRateChange(event) {
    currentRate = event.data;
    highlightActiveSpeed();
    updateSpeedSlider();
    if (activeSectionId) renderSectionList();
  }

  // ---- Video Title ----

  function updateVideoTitle() {
    if (!player || typeof player.getVideoData !== 'function') return;
    var data = player.getVideoData();
    // Title can lag behind loadVideoById; only accept it for the current video
    if (!data || !data.title || data.video_id !== currentVideoId) return;
    titleShownForId = currentVideoId;
    var entry = loadLibrary()[currentVideoId];
    // A user-chosen title is never overwritten by the YouTube title
    if (entry && entry.titleSource === 'custom' && entry.title) {
      showVideoTitle(entry.title);
      return;
    }
    // YouTube or shared short title: take the real YouTube title
    updateLibraryEntry(currentVideoId, { title: data.title, titleSource: 'youtube' });
    showVideoTitle(data.title);
  }

  function showVideoTitle(title) {
    videoTitleEl.textContent = title;
    videoTitleEl.title = title;
    videoTitleRow.hidden = false;
    document.title = 'YTLEx - ' + title;
  }

  function clearVideoTitle() {
    titleShownForId = null;
    videoTitleEl.textContent = '';
    videoTitleEl.title = '';
    videoTitleRow.hidden = true;
    videoTagsRow.hidden = true;
    document.title = DEFAULT_DOC_TITLE;
  }

  // Rename the current song; an empty name reverts to the YouTube title
  function renameCurrentSong() {
    if (!currentVideoId) return;
    var entry = loadLibrary()[currentVideoId] || {};
    var name = prompt('Song name (leave empty to use the YouTube title):', entry.title || '');
    if (name === null) return;
    name = name.trim();
    if (name) {
      updateLibraryEntry(currentVideoId, { title: name, titleSource: 'custom' });
      showVideoTitle(name);
    } else {
      updateLibraryEntry(currentVideoId, { titleSource: 'youtube' });
      // Re-read the title from the player (if it has loaded this video)
      titleShownForId = null;
      updateVideoTitle();
    }
  }

  function showControls() {
    controlsBar.style.display = '';
    speedRampBar.style.display = '';
    timelineSection.style.display = '';
    sectionsPanel.style.display = '';
    addSectionBtn.disabled = false;
    exportBtn.disabled = false;
    shareBtn.disabled = false;
  }

  // ---- Polling Loop ----

  function startPolling() {
    if (pollInterval) return;
    pollInterval = setInterval(pollCallback, POLL_INTERVAL_MS);
  }

  function stopPolling() {
    if (pollInterval) {
      clearInterval(pollInterval);
      pollInterval = null;
    }
  }

  function pollCallback() {
    if (!player || typeof player.getCurrentTime !== 'function') return;

    const currentTime = player.getCurrentTime();
    if (!duration || duration <= 0) {
      duration = player.getDuration();
    }

    // Update UI
    updatePlayhead(currentTime);
    updateTimeDisplay(currentTime);
    if (titleShownForId !== currentVideoId) updateVideoTitle();

    // Throttled dirty re-render (~500ms) to catch Android touch/speed changes
    pollTick++;
    if (activeSectionId && pollTick % 5 === 0) {
      renderSectionList();
    }

    // AB loop enforcement
    if (loopEnabled && pointB > pointA && currentTime >= pointB) {
      if (speedRampEnabled) {
        var rampingUp = speedRampStart <= speedRampEnd;
        var newRate = Math.round((currentRate + (rampingUp ? speedRampStep : -speedRampStep)) * 100) / 100;
        if (rampingUp) {
          newRate = Math.min(newRate, speedRampEnd);
        } else {
          newRate = Math.max(newRate, speedRampEnd);
        }
        setSpeed(newRate);
      }
      player.seekTo(pointA, true);
    }
  }

  // ---- Playback Controls ----

  function togglePlayPause() {
    if (!player || typeof player.getPlayerState !== 'function') return;
    const state = player.getPlayerState();
    if (state === YT.PlayerState.PLAYING) {
      player.pauseVideo();
    } else {
      player.playVideo();
    }
  }

  function restartLoop() {
    if (player && typeof player.seekTo === 'function') {
      if (speedRampEnabled) {
        setSpeed(speedRampStart);
      }
      player.seekTo(pointA, true);
      player.playVideo();
    }
  }

  function updatePlayPauseIcon() {
    if (isPlaying) {
      playIcon.style.display = 'none';
      pauseIcon.style.display = '';
      overlayPlayIcon.style.display = 'none';
      overlayPauseIcon.style.display = '';
    } else {
      playIcon.style.display = '';
      pauseIcon.style.display = 'none';
      overlayPlayIcon.style.display = '';
      overlayPauseIcon.style.display = 'none';
    }
  }

  // ---- Speed Control ----

  function renderSpeedButtons() {
    speedButtonsContainer.innerHTML = '';
    availableRates.forEach(function (rate) {
      const btn = document.createElement('button');
      btn.className = 'speed-btn' + (Math.abs(rate - currentRate) < 0.025 ? ' active' : '');
      btn.textContent = rate + 'x';
      btn.title = 'Speed ' + rate + 'x';
      btn.addEventListener('click', function () {
        setSpeed(rate);
      });
      speedButtonsContainer.appendChild(btn);
    });
    updateSpeedSlider();
  }

  function setSpeed(rate) {
    if (player && typeof player.setPlaybackRate === 'function') {
      player.setPlaybackRate(rate);
      // Read back actual rate in case YouTube snapped to a different value
      var actualRate = player.getPlaybackRate();
      if (actualRate) {
        currentRate = actualRate;
      } else {
        currentRate = rate;
      }
    } else {
      currentRate = rate;
    }
    highlightActiveSpeed();
    updateSpeedSlider();
    if (activeSectionId) renderSectionList();
  }

  function highlightActiveSpeed() {
    var buttons = speedButtonsContainer.querySelectorAll('.speed-btn');
    buttons.forEach(function (btn) {
      var rate = parseFloat(btn.textContent);
      btn.classList.toggle('active', Math.abs(rate - currentRate) < 0.025);
    });
  }

  function updateSpeedSlider() {
    speedValueDisplay.textContent = currentRate.toFixed(2) + 'x';
    overlaySpeedDisplay.textContent = currentRate.toFixed(2) + 'x';
  }

  function changeSpeedFine(delta) {
    var newRate = Math.round((currentRate + delta) * 100) / 100;
    newRate = Math.max(0.25, Math.min(3.0, newRate));
    setSpeed(newRate);
  }

  function changeSpeedStep(delta) {
    var idx = availableRates.indexOf(currentRate);
    if (idx === -1) idx = availableRates.indexOf(1);
    var newIdx = Math.max(0, Math.min(availableRates.length - 1, idx + delta));
    setSpeed(availableRates[newIdx]);
  }

  // ---- Time Display ----

  function updateTimeDisplay(currentTime) {
    timeDisplay.textContent = formatTime(currentTime) + ' / ' + formatTime(duration);
  }

  // ---- Timeline ----

  function updatePlayhead(currentTime) {
    var viewStart = isZoomed ? zoomStart : 0;
    var viewEnd = isZoomed ? zoomEnd : duration;
    var viewDuration = viewEnd - viewStart;
    if (!viewDuration || viewDuration <= 0) return;
    var pct = ((currentTime - viewStart) / viewDuration) * 100;
    // Hide the playhead when it is outside the (panned) zoom view
    playhead.style.visibility = (pct < 0 || pct > 100) ? 'hidden' : '';
    pct = Math.max(0, Math.min(100, pct));
    playhead.style.left = pct + '%';
    if (duration > 0) {
      overviewPlayhead.style.left = Math.max(0, Math.min(100, (currentTime / duration) * 100)) + '%';
    }
  }

  function updateLoopRegion() {
    if ((!duration || duration <= 0) && player && typeof player.getDuration === 'function') {
      duration = player.getDuration();
    }
    if (!duration || duration <= 0) return;
    var viewStart = isZoomed ? zoomStart : 0;
    var viewEnd = isZoomed ? zoomEnd : duration;
    var viewDuration = viewEnd - viewStart;
    if (!viewDuration || viewDuration <= 0) return;
    // Only draw the part of the loop that falls inside the current view
    var visA = Math.max(pointA, viewStart);
    var visB = Math.min(pointB, viewEnd);
    if (visB > visA) {
      loopRegion.style.display = '';
      loopRegion.style.left = ((visA - viewStart) / viewDuration) * 100 + '%';
      loopRegion.style.width = ((visB - visA) / viewDuration) * 100 + '%';
    } else {
      loopRegion.style.display = 'none';
    }
    // Handles outside the view are pinned to the nearest edge and dimmed
    var aPct = ((pointA - viewStart) / viewDuration) * 100;
    var bPct = ((pointB - viewStart) / viewDuration) * 100;
    handleA.style.left = Math.max(0, Math.min(100, aPct)) + '%';
    handleB.style.left = Math.max(0, Math.min(100, bPct)) + '%';
    handleA.classList.toggle('offscreen', aPct < 0 || aPct > 100);
    handleB.classList.toggle('offscreen', bPct < 0 || bPct > 100);

    updateOverview();

    // Toggle dirty class on handles and loop region
    var activeSection = activeSectionId ? sections.find(function (s) { return s.id === activeSectionId; }) : null;
    var aDirty = activeSection && Math.abs(pointA - activeSection.startTime) > 0.05;
    var bDirty = activeSection && Math.abs(pointB - activeSection.endTime) > 0.05;
    handleA.classList.toggle('dirty', !!aDirty);
    handleB.classList.toggle('dirty', !!bDirty);
    loopRegion.classList.toggle('dirty', !!(aDirty || bDirty));
  }

  function updateABLabels() {
    aTimeDisplay.innerHTML = '<span class="ab-prefix">A: </span>' + formatTime(pointA, true);
    bTimeDisplay.innerHTML = '<span class="ab-prefix">B: </span>' + formatTime(pointB, true);
  }

  function getPercentFromEvent(e, track) {
    var rect = track.getBoundingClientRect();
    var clientX = e.touches ? e.touches[0].clientX : e.clientX;
    var x = clientX - rect.left;
    return Math.max(0, Math.min(100, (x / rect.width) * 100));
  }

  function percentToTime(pct) {
    var viewStart = isZoomed ? zoomStart : 0;
    var viewEnd = isZoomed ? zoomEnd : duration;
    return viewStart + (pct / 100) * (viewEnd - viewStart);
  }

  // Handle dragging
  function initHandleDrag(handleEl, which) {
    function onStart(e) {
      e.preventDefault();
      draggingHandle = which;
      handleEl.classList.add('dragging');

      function onMove(e) {
        e.preventDefault();
        var pct = getPercentFromEvent(e, timelineTrack);
        var time = percentToTime(pct);

        if (which === 'a') {
          time = Math.min(time, pointB - 0.1);
          time = Math.max(0, time);
          pointA = time;
        } else {
          time = Math.max(time, pointA + 0.1);
          time = Math.min(duration, time);
          pointB = time;
        }

        updateLoopRegion();
        updateABLabels();
      }

      function onEnd() {
        draggingHandle = null;
        handleEl.classList.remove('dragging');
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onEnd);
        document.removeEventListener('touchmove', onMove);
        document.removeEventListener('touchend', onEnd);
        if (activeSectionId) renderSectionList();
      }

      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onEnd);
      document.addEventListener('touchmove', onMove, { passive: false });
      document.addEventListener('touchend', onEnd);
    }

    handleEl.addEventListener('mousedown', onStart);
    handleEl.addEventListener('touchstart', onStart, { passive: false });
  }

  // Click on track to seek
  function initTrackClick() {
    timelineTrack.addEventListener('click', function (e) {
      if (e.target.classList.contains('timeline-handle')) return;
      if (draggingHandle) return;
      var pct = getPercentFromEvent(e, timelineTrack);
      var time = percentToTime(pct);
      if (player && typeof player.seekTo === 'function') {
        player.seekTo(time, true);
      }
    });
  }

  // ---- Timeline Zoom ----

  function zoomToLoop() {
    if (!duration || duration <= 0) return;
    var loopLength = pointB - pointA;
    var padding = loopLength * 0.15;
    padding = Math.max(padding, 1);
    zoomStart = Math.max(0, pointA - padding);
    zoomEnd = Math.min(duration, pointB + padding);
    isZoomed = true;
    updateZoomButton();
    updateLoopRegion();
    updatePlayhead(player ? player.getCurrentTime() : 0);
  }

  function resetZoom() {
    zoomStart = 0;
    zoomEnd = duration || 0;
    isZoomed = false;
    updateZoomButton();
    updateLoopRegion();
    updatePlayhead(player ? player.getCurrentTime() : 0);
  }

  function updateZoomButton() {
    zoomBtn.classList.toggle('active', isZoomed);
  }

  // ---- Overview Bar (pan the zoomed view) ----

  function updateOverview() {
    if (!duration || duration <= 0) return;
    overviewLoopRegion.style.left = (pointA / duration) * 100 + '%';
    overviewLoopRegion.style.width = ((pointB - pointA) / duration) * 100 + '%';
    if (isZoomed) {
      overviewWindow.style.left = (zoomStart / duration) * 100 + '%';
      overviewWindow.style.width = ((zoomEnd - zoomStart) / duration) * 100 + '%';
    } else {
      overviewWindow.style.left = '0%';
      overviewWindow.style.width = '100%';
    }
    overviewTrack.classList.toggle('zoomed', isZoomed);
  }

  // Move the zoom window, keeping its width, clamped to the video bounds
  function setZoomWindowStart(start) {
    var width = zoomEnd - zoomStart;
    start = Math.max(0, Math.min(duration - width, start));
    zoomStart = start;
    zoomEnd = start + width;
    updateLoopRegion();
    updatePlayhead(player && typeof player.getCurrentTime === 'function' ? player.getCurrentTime() : 0);
  }

  function initOverviewPan() {
    var dragOffset = null; // seconds between pointer and window start

    function timeFromEvent(e) {
      var rect = overviewTrack.getBoundingClientRect();
      var pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      return pct * duration;
    }

    overviewTrack.addEventListener('pointerdown', function (e) {
      if (!isZoomed || !duration || duration <= 0) return;
      e.preventDefault();
      var t = timeFromEvent(e);
      var width = zoomEnd - zoomStart;
      if (t >= zoomStart && t <= zoomEnd) {
        // Grabbed the window: drag it from where it was grabbed
        dragOffset = t - zoomStart;
      } else {
        // Tapped outside the window: center the view there, then keep dragging
        dragOffset = width / 2;
        setZoomWindowStart(t - dragOffset);
      }
      try { overviewTrack.setPointerCapture(e.pointerId); } catch (err) { /* pointer already released */ }
      overviewWindow.classList.add('dragging');
    });

    overviewTrack.addEventListener('pointermove', function (e) {
      if (dragOffset === null) return;
      e.preventDefault();
      setZoomWindowStart(timeFromEvent(e) - dragOffset);
    });

    function endDrag() {
      dragOffset = null;
      overviewWindow.classList.remove('dragging');
    }
    overviewTrack.addEventListener('pointerup', endDrag);
    overviewTrack.addEventListener('pointercancel', endDrag);
  }

  // ---- AB Loop Logic ----

  function setPointA(time) {
    if (time === undefined && player) {
      time = player.getCurrentTime();
    }
    pointA = Math.max(0, Math.min(time, pointB - 0.1));
    updateLoopRegion();
    updateABLabels();
    if (activeSectionId) renderSectionList();
  }

  function setPointB(time) {
    if (time === undefined && player) {
      time = player.getCurrentTime();
    }
    pointB = Math.max(pointA + 0.1, Math.min(time, duration));
    updateLoopRegion();
    updateABLabels();
    if (activeSectionId) renderSectionList();
  }

  function resetAB() {
    pointA = 0;
    pointB = duration || 0;
    isZoomed = false;
    zoomStart = 0;
    zoomEnd = duration || 0;
    updateZoomButton();
    updateLoopRegion();
    updateABLabels();
  }

  function toggleLoop() {
    loopEnabled = !loopEnabled;
    loopToggleBtn.classList.toggle('active', loopEnabled);
  }

  function nudgePoint(target, delta) {
    // Ensure duration is available
    if ((!duration || duration <= 0) && player && typeof player.getDuration === 'function') {
      duration = player.getDuration();
      if (duration > 0 && pointB <= 0) {
        pointB = duration; // Also fix pointB if it wasn't set
      }
    }
    if (!duration || duration <= 0) return;

    if (target === 'a') {
      var newA = pointA + delta;
      newA = Math.max(0, Math.min(newA, pointB - 0.1));
      pointA = Math.round(newA * 100) / 100;
    } else if (target === 'b') {
      var newB = pointB + delta;
      newB = Math.max(pointA + 0.1, Math.min(newB, duration));
      pointB = Math.round(newB * 100) / 100;
    }
    updateLoopRegion();
    updateABLabels();
    if (activeSectionId) renderSectionList();
  }

  // ---- Section Dirty Detection ----

  function isSectionDirty(section) {
    var aTol = Math.abs(pointA - section.startTime) > 0.05;
    var bTol = Math.abs(pointB - section.endTime) > 0.05;
    var sTol = Math.abs(currentRate - (section.speed || 1)) > 0.01;
    return aTol || bTol || sTol;
  }

  function updateSection(id) {
    var section = sections.find(function (s) { return s.id === id; });
    if (!section) return;
    var snapshot = snapshotSections();
    section.startTime = pointA;
    section.endTime = pointB;
    section.speed = currentRate;
    saveSections();
    renderSectionList();
    showUndoToast('Updated "' + section.name + '"', snapshot);
  }

  // ---- Undo ----

  // Capture the current video's sections so a destructive change can be undone
  function snapshotSections() {
    return { videoId: currentVideoId, json: JSON.stringify(sections) };
  }

  function restoreSnapshot(snapshot) {
    if (!snapshot || !snapshot.videoId) return;
    if (snapshot.videoId === currentVideoId) {
      sections = JSON.parse(snapshot.json);
      if (activeSectionId && !sections.some(function (s) { return s.id === activeSectionId; })) {
        activeSectionId = null;
      }
      saveSections();
      renderSectionList();
    } else {
      // User switched videos since; restore straight into storage
      writeStoredSections(snapshot.videoId, JSON.parse(snapshot.json));
    }
  }

  function showUndoToast(message, snapshot) {
    showToast(message, null, {
      label: 'Undo',
      duration: UNDO_TOAST_DURATION_MS,
      onClick: function () {
        restoreSnapshot(snapshot);
        showToast('Undone');
      }
    });
  }

  function readStoredSections(videoId) {
    try {
      var data = JSON.parse(localStorage.getItem(STORAGE_PREFIX + videoId));
      return Array.isArray(data) ? data : [];
    } catch (e) {
      return [];
    }
  }

  function writeStoredSections(videoId, list) {
    try {
      localStorage.setItem(STORAGE_PREFIX + videoId, JSON.stringify(list));
    } catch (e) {
      showToast('Could not save sections (storage full or unavailable)', 'warning');
    }
  }

  function newSectionId() {
    return 'sec_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5);
  }

  function isSameSection(a, b) {
    return a.name === b.name &&
      Math.abs(a.startTime - b.startTime) < 0.5 &&
      Math.abs(a.endTime - b.endTime) < 0.5;
  }

  // Add incoming sections that don't already exist (by name + times); mutates and returns target.
  // A matching section is ticked if either copy is ticked.
  function mergeSectionLists(target, incoming) {
    incoming.forEach(function (imported) {
      var match = target.find(function (existing) { return isSameSection(existing, imported); });
      if (!match) {
        target.push(imported);
      } else if (imported.done && !match.done) {
        match.done = true;
      }
    });
    return target;
  }

  // ---- Section Playlist ----

  function saveSections() {
    if (!currentVideoId) return;
    try {
      localStorage.setItem(STORAGE_PREFIX + currentVideoId, JSON.stringify(sections));
    } catch (e) {
      // localStorage may be full or unavailable
    }
  }

  function loadSections() {
    if (!currentVideoId) {
      sections = [];
      renderSectionList();
      return;
    }
    try {
      var data = localStorage.getItem(STORAGE_PREFIX + currentVideoId);
      sections = data ? JSON.parse(data) : [];
      // Backward compat: ensure all sections have a speed field
      sections.forEach(function (s) {
        if (typeof s.speed !== 'number') {
          s.speed = 1;
        }
      });
    } catch (e) {
      sections = [];
    }
    activeSectionId = null;
    renderSectionList();
  }

  function addSection(name) {
    var section = {
      id: newSectionId(),
      name: name || 'Section ' + (sections.length + 1),
      startTime: pointA,
      endTime: pointB,
      speed: currentRate
    };
    sections.push(section);
    saveSections();
    renderSectionList();
  }

  function deleteSection(id) {
    var section = sections.find(function (s) { return s.id === id; });
    if (!section) return;
    var snapshot = snapshotSections();
    sections = sections.filter(function (s) { return s.id !== id; });
    if (activeSectionId === id) activeSectionId = null;
    saveSections();
    renderSectionList();
    showUndoToast('Deleted "' + section.name + '"', snapshot);
  }

  function setSectionDone(id, done) {
    var section = sections.find(function (s) { return s.id === id; });
    if (!section) return;
    section.done = done;
    saveSections();
    renderSectionList();
    if (!done || !currentVideoId) return;
    var allDone = sections.every(function (s) { return s.done; });
    var entry = loadLibrary()[currentVideoId];
    if (allDone && (!entry || entry.status !== 'done') &&
        confirm('All ' + sections.length + ' sections are ticked. Mark this song as Done?')) {
      updateLibraryEntry(currentVideoId, { status: 'done' });
      videoStatusSelect.value = 'done';
    }
  }

  function renameSection(id, newName) {
    var section = sections.find(function (s) { return s.id === id; });
    if (section) {
      section.name = newName || section.name;
      saveSections();
      renderSectionList();
    }
  }

  function playSection(id) {
    var section = sections.find(function (s) { return s.id === id; });
    if (!section) return;
    activeSectionId = id;
    pointA = section.startTime;
    pointB = section.endTime;
    loopEnabled = true;
    loopToggleBtn.classList.add('active');
    updateLoopRegion();
    updateABLabels();

    // Restore saved speed (default to 1 for old sections without speed)
    setSpeed(section.speed || 1);

    if (player && typeof player.seekTo === 'function') {
      player.seekTo(pointA, true);
      player.playVideo();
    }
    renderSectionList();
  }

  function renderSectionList() {
    // Remove all children except the no-sections message
    while (sectionList.firstChild) {
      sectionList.removeChild(sectionList.firstChild);
    }

    if (sections.length === 0) {
      var msg = document.createElement('p');
      msg.className = 'muted-text';
      msg.id = 'no-sections-msg';
      msg.textContent = 'No sections saved yet. Set an A-B loop and click "+ Add Section".';
      sectionList.appendChild(msg);
      sectionsProgress.textContent = '';
      return;
    }

    var doneCount = sections.filter(function (s) { return s.done; }).length;
    sectionsProgress.textContent = doneCount + '/' + sections.length + ' done';

    sections.forEach(function (section, index) {
      var row = document.createElement('div');
      row.className = 'section-row' + (section.done ? ' done' : '');
      row.draggable = true;
      row.dataset.index = index;
      row.dataset.id = section.id;

      // Drag handle
      var dragHandle = document.createElement('span');
      dragHandle.className = 'section-drag-handle';
      dragHandle.textContent = '\u2630'; // hamburger icon
      dragHandle.title = 'Drag to reorder';

      // Practised checkbox
      var doneBox = document.createElement('input');
      doneBox.type = 'checkbox';
      doneBox.className = 'section-done-checkbox';
      doneBox.checked = !!section.done;
      doneBox.title = 'Mark as practised';
      doneBox.addEventListener('change', function () {
        doneBox.blur(); // keep Space for play/pause
        setSectionDone(section.id, doneBox.checked);
      });

      // Name
      var nameSpan = document.createElement('span');
      nameSpan.className = 'section-name';
      nameSpan.textContent = section.name;
      nameSpan.title = 'Double-click to rename';

      // Double-click to rename
      nameSpan.addEventListener('dblclick', function () {
        var input = document.createElement('input');
        input.type = 'text';
        input.className = 'section-name-input';
        input.value = section.name;
        nameSpan.replaceWith(input);
        input.focus();
        input.select();

        function finishRename() {
          var newName = input.value.trim();
          if (newName && newName !== section.name) {
            renameSection(section.id, newName);
          } else {
            renderSectionList();
          }
        }

        input.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') {
            e.preventDefault();
            finishRename();
          } else if (e.key === 'Escape') {
            renderSectionList();
          }
        });
        input.addEventListener('blur', finishRename);
      });

      // Dirty detection for active section
      var isActive = activeSectionId === section.id;
      var dirty = isActive && isSectionDirty(section);
      var timesDirty = isActive && (Math.abs(pointA - section.startTime) > 0.05 || Math.abs(pointB - section.endTime) > 0.05);
      var speedDirty = isActive && Math.abs(currentRate - (section.speed || 1)) > 0.01;

      // Times
      var timesSpan = document.createElement('span');
      timesSpan.className = 'section-times' + (timesDirty ? ' section-times-dirty' : '');
      if (timesDirty) {
        timesSpan.textContent = formatTime(pointA) + ' - ' + formatTime(pointB);
      } else {
        timesSpan.textContent = formatTime(section.startTime) + ' - ' + formatTime(section.endTime);
      }

      // Speed badge
      var speedBadge = document.createElement('span');
      speedBadge.className = 'section-speed' + (speedDirty ? ' section-speed-dirty' : '');
      if (speedDirty) {
        speedBadge.textContent = currentRate + 'x';
      } else {
        speedBadge.textContent = (section.speed || 1) + 'x';
      }

      // Play button
      var playBtn = document.createElement('button');
      playBtn.className = 'section-play-btn' + (isActive ? ' active' : '');
      playBtn.innerHTML = '&#9654;';
      playBtn.title = 'Play this section';
      playBtn.addEventListener('click', function () {
        playSection(section.id);
      });

      // Delete button
      var deleteBtn = document.createElement('button');
      deleteBtn.className = 'section-delete-btn';
      deleteBtn.innerHTML = '&times;';
      deleteBtn.title = 'Delete section';
      deleteBtn.addEventListener('click', function () {
        deleteSection(section.id);
      });

      row.appendChild(dragHandle);
      row.appendChild(doneBox);
      row.appendChild(nameSpan);
      row.appendChild(timesSpan);
      row.appendChild(speedBadge);
      row.appendChild(playBtn);

      // Update button (only for active section with unsaved changes)
      if (dirty) {
        var updateBtn = document.createElement('button');
        updateBtn.className = 'section-update-btn';
        updateBtn.innerHTML = '&#x21BB;';
        updateBtn.title = 'Update section with current A/B & speed';
        updateBtn.addEventListener('click', function () {
          updateSection(section.id);
        });
        row.appendChild(updateBtn);
      }

      row.appendChild(deleteBtn);

      // Drag events
      row.addEventListener('dragstart', function (e) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', index.toString());
        row.classList.add('dragging');
      });

      row.addEventListener('dragend', function () {
        row.classList.remove('dragging');
        // Remove drag-over class from all rows
        sectionList.querySelectorAll('.section-row').forEach(function (r) {
          r.classList.remove('drag-over');
        });
      });

      row.addEventListener('dragover', function (e) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        // Remove drag-over from siblings, add to this
        sectionList.querySelectorAll('.section-row').forEach(function (r) {
          r.classList.remove('drag-over');
        });
        row.classList.add('drag-over');
      });

      row.addEventListener('dragleave', function () {
        row.classList.remove('drag-over');
      });

      row.addEventListener('drop', function (e) {
        e.preventDefault();
        row.classList.remove('drag-over');
        var fromIndex = parseInt(e.dataTransfer.getData('text/plain'), 10);
        var toIndex = parseInt(row.dataset.index, 10);
        if (fromIndex !== toIndex && !isNaN(fromIndex) && !isNaN(toIndex)) {
          var moved = sections.splice(fromIndex, 1)[0];
          sections.splice(toIndex, 0, moved);
          saveSections();
          renderSectionList();
        }
      });

      sectionList.appendChild(row);
    });
  }

  // ---- Export / Import ----

  function exportSections() {
    if (!currentVideoId || sections.length === 0) return;
    var data = {
      videoId: currentVideoId,
      sections: sections
    };
    var json = JSON.stringify(data, null, 2);
    var blob = new Blob([json], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'ytlooper-sections-' + currentVideoId + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function importSections(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function (e) {
      try {
        var data = JSON.parse(e.target.result);
        if (!data || !Array.isArray(data.sections)) {
          urlError.textContent = 'Invalid sections file format.';
          return;
        }
        // Validate each section has required fields
        var valid = data.sections.every(function (s) {
          return typeof s.name === 'string' &&
            typeof s.startTime === 'number' &&
            typeof s.endTime === 'number' &&
            s.endTime > s.startTime;
        });
        if (!valid) {
          urlError.textContent = 'Sections file contains invalid data.';
          return;
        }
        // Ensure each imported section has a unique id and speed
        data.sections.forEach(function (s) {
          if (!s.id) {
            s.id = newSectionId();
          }
          if (typeof s.speed !== 'number') {
            s.speed = 1;
          }
        });
        // Always merge into whatever is already saved for the target video
        // (never silently overwrite existing sections)
        var targetId = data.videoId || currentVideoId;
        if (!targetId) {
          urlError.textContent = 'Sections file has no video ID. Load the video first, then import.';
          return;
        }
        if (targetId === currentVideoId) {
          mergeSectionLists(sections, data.sections);
          saveSections();
          renderSectionList();
        } else {
          writeStoredSections(targetId, mergeSectionLists(readStoredSections(targetId), data.sections));
          urlInput.value = 'https://www.youtube.com/watch?v=' + targetId;
          loadVideo(targetId);
        }
        urlError.textContent = '';
      } catch (err) {
        urlError.textContent = 'Could not parse the sections file.';
      }
    };
    reader.readAsText(file);
  }

  // ---- Keyboard Shortcuts ----

  function handleKeyboard(e) {
    // Ignore when typing in inputs
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;

    var key = e.key;

    switch (key) {
      case ' ':
        e.preventDefault();
        togglePlayPause();
        break;
      case 'l':
      case 'L':
        toggleLoop();
        break;
      case 'a':
        setPointA();
        break;
      case 'b':
        setPointB();
        break;
      case '[':
        if (player) player.seekTo(pointA, true);
        break;
      case ']':
        if (player) player.seekTo(pointB, true);
        break;
      case 'ArrowLeft':
        e.preventDefault();
        if (player) {
          var seekBack = e.shiftKey ? 1 : 5;
          player.seekTo(Math.max(0, player.getCurrentTime() - seekBack), true);
        }
        break;
      case 'ArrowRight':
        e.preventDefault();
        if (player) {
          var seekFwd = e.shiftKey ? 1 : 5;
          player.seekTo(Math.min(duration, player.getCurrentTime() + seekFwd), true);
        }
        break;
      case '-':
      case '_':
        changeSpeedStep(-1);
        break;
      case '+':
      case '=':
        changeSpeedStep(1);
        break;
      case 'r':
      case 'R':
        resetAB();
        break;
      case 'o':
      case 'O':
        cycleOverlayMode();
        break;
      case 'f':
      case 'F':
        toggleFullscreen();
        break;
      case 't':
      case 'T':
        if (window.YTLooperTuner) window.YTLooperTuner.toggle();
        break;
      case '?':
        toggleShortcutsModal();
        break;
      case 'p':
      case 'P':
        openLibraryModal();
        break;
      case 'i':
      case 'I':
        e.preventDefault(); // keep the 'i' out of the idea textarea
        openIdeasModal();
        break;
    }
  }

  // ---- Overlay Show/Hide ----

  function showOverlay() {
    if (overlayMode === 'off') return;
    videoOverlay.classList.add('visible');
    resetOverlayTimer();
  }

  function hideOverlay() {
    if (overlayMode === 'on') return;
    videoOverlay.classList.remove('visible');
  }

  function resetOverlayTimer() {
    if (overlayTimeout) clearTimeout(overlayTimeout);
    if (overlayMode !== 'auto') return;
    overlayTimeout = setTimeout(hideOverlay, OVERLAY_HIDE_DELAY_MS);
  }

  // ---- Overlay Mode Toggle ----

  function cycleOverlayMode() {
    if (overlayMode === 'off') {
      overlayMode = 'auto';
    } else if (overlayMode === 'auto') {
      overlayMode = 'on';
    } else {
      overlayMode = 'off';
    }
    updateOverlayToggleUI();
  }

  function updateOverlayToggleUI() {
    overlayToggleBtn.classList.remove('auto', 'on');
    if (overlayMode === 'auto') {
      overlayToggleBtn.classList.add('auto');
      overlayModeLabel.textContent = 'Auto';
      overlayControls.classList.remove('disabled');
      // Hide overlay (will appear on next hover)
      videoOverlay.classList.remove('visible');
      if (overlayTimeout) clearTimeout(overlayTimeout);
    } else if (overlayMode === 'on') {
      overlayToggleBtn.classList.add('on');
      overlayModeLabel.textContent = 'On';
      overlayControls.classList.remove('disabled');
      // Show overlay permanently
      videoOverlay.classList.add('visible');
      if (overlayTimeout) clearTimeout(overlayTimeout);
    } else {
      overlayModeLabel.textContent = 'Off';
      overlayControls.classList.add('disabled');
      // Hide overlay
      videoOverlay.classList.remove('visible');
      if (overlayTimeout) clearTimeout(overlayTimeout);
    }
  }

  // ---- Fullscreen ----

  function toggleFullscreen() {
    if (isFullscreen) {
      exitFullscreen();
    } else {
      enterFullscreen();
    }
  }

  function enterFullscreen() {
    if (videoWrapper.requestFullscreen) {
      videoWrapper.requestFullscreen();
    } else if (videoWrapper.webkitRequestFullscreen) {
      videoWrapper.webkitRequestFullscreen();
    }
  }

  function exitFullscreen() {
    if (document.exitFullscreen) {
      document.exitFullscreen();
    } else if (document.webkitExitFullscreen) {
      document.webkitExitFullscreen();
    }
  }

  function onFullscreenChange() {
    isFullscreen = !!(document.fullscreenElement || document.webkitFullscreenElement);
    overlayFsEnterIcon.style.display = isFullscreen ? 'none' : '';
    overlayFsExitIcon.style.display = isFullscreen ? '' : 'none';
    if (isFullscreen) {
      showOverlay();
    } else {
      hideOverlay();
      if (overlayTimeout) clearTimeout(overlayTimeout);
    }
  }

  // ---- Modal ----

  function toggleShortcutsModal() {
    shortcutsModal.hidden = !shortcutsModal.hidden;
  }

  // ---- URL Hash ----

  function loadFromHash() {
    var hash = window.location.hash.replace('#', '').trim();
    if (!hash) return;

    // Split on '?' to separate videoId from share params
    var parts = hash.split('?');
    var videoId = parts[0];
    var params = parts[1] || '';

    if (videoId === SONGS_HASH) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
      importSongsFromLink(new URLSearchParams(params));
      return;
    }

    if (!videoId || !extractVideoId(videoId)) return;

    // Parse share data if present
    if (params) {
      var searchParams = new URLSearchParams(params);
      var compressedData = searchParams.get('s');
      if (compressedData) {
        // Clean the URL immediately so refresh doesn't re-trigger
        history.replaceState(null, '', '#' + videoId);

        try {
          if (typeof LZString === 'undefined') {
            urlError.textContent = 'Share link could not be loaded (compression library missing).';
            urlInput.value = videoId;
            loadVideo(videoId);
            return;
          }

          var json = LZString.decompressFromEncodedURIComponent(compressedData);
          if (!json) {
            urlError.textContent = 'Share link data could not be decompressed.';
            urlInput.value = videoId;
            loadVideo(videoId);
            return;
          }

          var compactSections = JSON.parse(json);
          if (!Array.isArray(compactSections) || compactSections.length === 0) {
            urlError.textContent = 'Share link contains no valid sections.';
            urlInput.value = videoId;
            loadVideo(videoId);
            return;
          }

          // Validate and expand compact sections
          var expanded = fromCompactSections(compactSections);

          if (expanded.length === 0) {
            urlError.textContent = 'Share link contains no valid sections.';
            urlInput.value = videoId;
            loadVideo(videoId);
            return;
          }

          pendingSharedSections = expanded;
        } catch (err) {
          urlError.textContent = 'Could not parse shared sections from URL.';
        }
      }
    }

    urlInput.value = videoId;
    loadVideo(videoId);
  }

  // ---- Share Link Generation ----

  function buildCompactSections() {
    return toCompactSections(sections);
  }

  // Share-link section format: { n: name, s: start, e: end, p: speed (omitted when 1) }.
  // Practised ticks are deliberately left out so shared sections arrive unticked.
  function toCompactSections(list) {
    return list.map(function (s) {
      var compact = {
        n: s.name,
        s: Math.round(s.startTime * 1000) / 1000,
        e: Math.round(s.endTime * 1000) / 1000
      };
      if (typeof s.speed === 'number' && s.speed !== 1) {
        compact.p = Math.round(s.speed * 1000) / 1000;
      }
      return compact;
    });
  }

  // Validate and expand share-link sections (invalid entries are dropped)
  function fromCompactSections(list) {
    if (!Array.isArray(list)) return [];
    var expanded = [];
    list.forEach(function (c) {
      if (!c || typeof c.n !== 'string' || typeof c.s !== 'number' || typeof c.e !== 'number') return;
      if (c.e < c.s) return;
      expanded.push({
        id: newSectionId(),
        name: c.n,
        startTime: c.s,
        endTime: c.e,
        speed: typeof c.p === 'number' ? c.p : 1
      });
    });
    return expanded;
  }

  function generateShareURL() {
    if (!currentVideoId || sections.length === 0) return null;
    var compact = buildCompactSections();
    var json = JSON.stringify(compact);
    var compressed = LZString.compressToEncodedURIComponent(json);
    var url = window.location.origin + window.location.pathname + '#' + currentVideoId + '?s=' + compressed;
    return url;
  }

  function shareLink() {
    if (!currentVideoId || sections.length === 0) {
      showToast('No sections to share');
      return;
    }
    if (typeof LZString === 'undefined') {
      showToast('Share unavailable (compression library missing)', 'warning');
      return;
    }
    var url = generateShareURL();
    if (!url) return;

    if (url.length > SHARE_URL_WARN_LENGTH) {
      showToast('Link copied! Warning: URL is very long (' + url.length + ' chars) and may not work in all browsers.', 'warning');
    } else {
      showToast('Share link copied to clipboard!');
    }
    copyToClipboard(url);
  }

  function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(function () {
        fallbackCopyToClipboard(text);
      });
    } else {
      fallbackCopyToClipboard(text);
    }
  }

  function fallbackCopyToClipboard(text) {
    var textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      document.execCommand('copy');
    } catch (e) {
      // silent fail
    }
    document.body.removeChild(textarea);
  }

  // action (optional): { label, onClick, duration } adds a button to the toast (e.g. Undo)
  function showToast(message, type, action) {
    // Remove any existing toast
    var existing = document.querySelector('.toast');
    if (existing) existing.remove();

    var toast = document.createElement('div');
    toast.className = 'toast' + (type ? ' ' + type : '');
    var text = document.createElement('span');
    text.className = 'toast-text';
    text.textContent = message;
    toast.appendChild(text);

    function dismiss() {
      toast.classList.remove('visible');
      setTimeout(function () {
        if (toast.parentNode) toast.remove();
      }, 300);
    }

    if (action) {
      var btn = document.createElement('button');
      btn.className = 'toast-action';
      btn.textContent = action.label;
      btn.addEventListener('click', function () {
        if (btn.disabled) return;
        btn.disabled = true;
        dismiss();
        action.onClick();
      });
      toast.appendChild(btn);
    }
    document.body.appendChild(toast);

    // Trigger reflow for transition
    toast.offsetHeight;
    toast.classList.add('visible');

    setTimeout(dismiss, (action && action.duration) || TOAST_DURATION_MS);
  }

  // ---- Share Conflict Resolution ----

  function processSharedSections() {
    if (!pendingSharedSections) return;
    var incoming = pendingSharedSections;
    pendingSharedSections = null;

    if (sections.length === 0) {
      // No existing sections — load directly
      sections = incoming;
      saveSections();
      renderSectionList();
      return;
    }

    // Conflict — show modal
    shareModalMessage.textContent = 'This video already has ' + sections.length +
      ' saved section' + (sections.length !== 1 ? 's' : '') +
      '. The shared link contains ' + incoming.length +
      ' section' + (incoming.length !== 1 ? 's' : '') +
      '. How would you like to proceed?';
    // Store incoming on modal for handler access
    shareModal._pendingSections = incoming;
    shareModal.hidden = false;
  }

  function mergeSharedSections(incoming) {
    mergeSectionLists(sections, incoming);
    saveSections();
    renderSectionList();
    shareModal.hidden = true;
  }

  function replaceWithSharedSections(incoming) {
    var snapshot = snapshotSections();
    sections = incoming;
    activeSectionId = null;
    saveSections();
    renderSectionList();
    shareModal.hidden = true;
    showUndoToast('Sections replaced', snapshot);
  }

  function cancelSharedSections() {
    shareModal.hidden = true;
  }

  // ---- Song Library ----

  function loadLibrary() {
    try {
      var data = JSON.parse(localStorage.getItem(LIBRARY_STORAGE_KEY));
      return (data && typeof data === 'object' && !Array.isArray(data)) ? data : {};
    } catch (e) {
      return {};
    }
  }

  function saveLibrary(lib) {
    try {
      localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(lib));
    } catch (e) {
      showToast('Could not save song library (storage full or unavailable)', 'warning');
    }
  }

  // Merge fields into a video's library entry (creating it if needed); returns the entry
  function updateLibraryEntry(videoId, patch) {
    var lib = loadLibrary();
    var entry = lib[videoId] || { title: '', status: 'learn', lastOpened: 0 };
    Object.keys(patch).forEach(function (k) { entry[k] = patch[k]; });
    if (!STATUS_LABELS[entry.status]) entry.status = 'learn';
    entry.tags = normalizeTagList(entry.tags);
    lib[videoId] = entry;
    saveLibrary(lib);
    return entry;
  }

  // All videos known on this device: library entries plus any older
  // section data saved before the library existed (no title/status yet)
  function getLibraryItems() {
    var lib = loadLibrary();
    var ids = Object.keys(lib);
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i);
      if (key && key.indexOf(STORAGE_PREFIX) === 0) {
        var id = key.slice(STORAGE_PREFIX.length);
        if (ids.indexOf(id) === -1) ids.push(id);
      }
    }
    return ids.map(function (id) {
      var e = lib[id] || {};
      var list = readStoredSections(id);
      return {
        id: id,
        title: e.title || '',
        status: STATUS_LABELS[e.status] ? e.status : 'learn',
        lastOpened: e.lastOpened || 0,
        tags: normalizeTagList(e.tags),
        sectionCount: list.length,
        doneCount: list.filter(function (s) { return s.done; }).length
      };
    });
  }

  // ---- Tags ----

  function cleanTag(tag) {
    return String(tag || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TAG_LENGTH);
  }

  // Trim, drop empties and case-insensitive duplicates (first spelling wins)
  function normalizeTagList(tags) {
    if (!Array.isArray(tags)) return [];
    var seen = {};
    var out = [];
    tags.forEach(function (t) {
      t = cleanTag(t);
      var k = t.toLowerCase();
      if (t && !seen[k]) {
        seen[k] = true;
        out.push(t);
      }
    });
    return out;
  }

  // Every tag in use, one spelling each, sorted alphabetically
  function getAllTags() {
    var lib = loadLibrary();
    var map = {};
    Object.keys(lib).forEach(function (id) {
      normalizeTagList(lib[id].tags).forEach(function (t) {
        var k = t.toLowerCase();
        if (!map[k]) map[k] = t;
      });
    });
    return Object.keys(map).sort().map(function (k) { return map[k]; });
  }

  // Reuse an existing tag's spelling ("christmas" -> "Christmas") to avoid near-duplicates
  function canonicalTag(tag) {
    tag = cleanTag(tag);
    var k = tag.toLowerCase();
    var existing = getAllTags().find(function (t) { return t.toLowerCase() === k; });
    return existing || tag;
  }

  function addTagToSong(videoId, tag) {
    tag = canonicalTag(tag);
    if (!tag) return;
    var entry = loadLibrary()[videoId] || {};
    updateLibraryEntry(videoId, { tags: (entry.tags || []).concat([tag]) });
  }

  function removeTagFromSong(videoId, tag) {
    var entry = loadLibrary()[videoId] || {};
    var k = tag.toLowerCase();
    updateLibraryEntry(videoId, {
      tags: (entry.tags || []).filter(function (t) { return t.toLowerCase() !== k; })
    });
  }

  function refreshTagSuggestions() {
    tagSuggestions.innerHTML = '';
    getAllTags().forEach(function (t) {
      var opt = document.createElement('option');
      opt.value = t;
      tagSuggestions.appendChild(opt);
    });
  }

  // Tag chips (click x to remove) plus a "+ tag" button that becomes an input with
  // suggestions. Enter adds and keeps the input open; commas add several at once.
  function buildTagEditor(container, videoId, reopenInput) {
    container.innerHTML = '';
    var entry = loadLibrary()[videoId] || {};

    function changed(reopen) {
      buildTagEditor(container, videoId, reopen);
      renderLibraryTagFilters();
      if (container !== videoTagsRow && videoId === currentVideoId) renderVideoTags();
    }

    normalizeTagList(entry.tags).forEach(function (tag) {
      var chip = document.createElement('span');
      chip.className = 'tag-chip';
      var label = document.createElement('span');
      label.textContent = tag;
      var removeBtn = document.createElement('button');
      removeBtn.className = 'tag-remove-btn';
      removeBtn.innerHTML = '&times;';
      removeBtn.title = 'Remove tag "' + tag + '"';
      removeBtn.addEventListener('click', function () {
        removeTagFromSong(videoId, tag);
        changed(false);
      });
      chip.appendChild(label);
      chip.appendChild(removeBtn);
      container.appendChild(chip);
    });

    var addBtn = document.createElement('button');
    addBtn.className = 'tag-add-btn';
    addBtn.textContent = '+ tag';
    addBtn.title = 'Add a tag (e.g. Fingerstyle, Christmas)';
    addBtn.addEventListener('click', function () {
      refreshTagSuggestions();
      var input = document.createElement('input');
      input.type = 'text';
      input.className = 'tag-input';
      input.maxLength = MAX_TAG_LENGTH * 3; // room for comma-separated entry
      input.placeholder = 'Tag name';
      input.setAttribute('list', 'tag-suggestions');
      addBtn.replaceWith(input);
      input.focus();

      var finished = false;
      function commit(reopen) {
        if (finished) return;
        finished = true;
        var added = false;
        input.value.split(',').forEach(function (v) {
          if (cleanTag(v)) {
            addTagToSong(videoId, v);
            added = true;
          }
        });
        changed(reopen && added);
      }
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation(); // don't close the surrounding modal
          finished = true;
          changed(false);
        }
      });
      input.addEventListener('blur', function () { commit(false); });
    });
    container.appendChild(addBtn);
    if (reopenInput) addBtn.click();
  }

  function renderVideoTags() {
    if (!currentVideoId) {
      videoTagsRow.hidden = true;
      return;
    }
    videoTagsRow.hidden = false;
    buildTagEditor(videoTagsRow, currentVideoId);
  }

  function renderLibraryTagFilters() {
    var tags = getAllTags();
    var keys = tags.map(function (t) { return t.toLowerCase(); });
    // Drop filters for tags that no longer exist
    libraryTagFilter = libraryTagFilter.filter(function (k) { return keys.indexOf(k) !== -1; });
    libraryTagFilters.innerHTML = '';
    libraryTagFilters.hidden = tags.length === 0;
    tags.forEach(function (t) {
      var k = t.toLowerCase();
      var chip = document.createElement('button');
      chip.className = 'filter-chip tag-filter-chip' + (libraryTagFilter.indexOf(k) !== -1 ? ' active' : '');
      chip.textContent = t;
      chip.title = 'Show songs tagged "' + t + '" (select several to combine)';
      chip.addEventListener('click', function () {
        var idx = libraryTagFilter.indexOf(k);
        if (idx === -1) libraryTagFilter.push(k);
        else libraryTagFilter.splice(idx, 1);
        renderLibrary();
      });
      libraryTagFilters.appendChild(chip);
    });
  }

  // ---- Library List ----

  function renderLibrary() {
    renderLibraryTagFilters();
    var items = getLibraryItems()
      .filter(function (it) { return libraryFilter === 'all' || it.status === libraryFilter; })
      .filter(function (it) {
        // Tag filter: songs with ANY selected tag
        if (!libraryTagFilter.length) return true;
        return it.tags.some(function (t) { return libraryTagFilter.indexOf(t.toLowerCase()) !== -1; });
      })
      .sort(function (a, b) {
        if (b.lastOpened !== a.lastOpened) return b.lastOpened - a.lastOpened;
        return (a.title || a.id).localeCompare(b.title || b.id);
      });

    libraryVisibleIds = items.map(function (it) { return it.id; });
    shareSongsBtn.disabled = items.length === 0;
    shareSongsBtn.textContent = 'Share shown songs' + (items.length ? ' (' + items.length + ')' : '');

    libraryList.innerHTML = '';
    noLibraryMsg.style.display = items.length ? 'none' : '';
    if (libraryFilter === 'all' && !libraryTagFilter.length) {
      noLibraryMsg.textContent = 'No songs on this device yet.';
    } else {
      noLibraryMsg.textContent = 'No songs match the selected filters.';
    }

    items.forEach(function (it) {
      var li = document.createElement('li');
      li.className = 'library-item' + (it.id === currentVideoId ? ' current' : '');
      var progress = it.sectionCount
        ? it.doneCount + '/' + it.sectionCount + ' sections done'
        : 'No sections';
      var meta = progress + (it.lastOpened ? ' \u00b7 opened ' + formatIdeaDate(it.lastOpened) : ' \u00b7 not opened yet');
      li.innerHTML =
        '<div class="library-item-body">' +
          '<button class="library-open-btn" title="Open this video">' +
            '<span class="library-title">' + escapeHtml(it.title || it.id) + '</span>' +
            '<span class="library-meta">' + escapeHtml(meta) + '</span>' +
          '</button>' +
          '<div class="tag-editor library-tags"></div>' +
        '</div>' +
        '<select class="status-select" title="Song status">' +
          Object.keys(STATUS_LABELS).map(function (k) {
            return '<option value="' + k + '"' + (k === it.status ? ' selected' : '') + '>' + STATUS_LABELS[k] + '</option>';
          }).join('') +
        '</select>' +
        '<button class="idea-delete-btn" title="Delete saved data for this video">&times;</button>';

      buildTagEditor(li.querySelector('.library-tags'), it.id);

      li.querySelector('.library-open-btn').addEventListener('click', function () {
        closeLibraryModal();
        urlInput.value = 'https://www.youtube.com/watch?v=' + it.id;
        loadVideo(it.id);
      });

      li.querySelector('.status-select').addEventListener('change', function (e) {
        updateLibraryEntry(it.id, { status: e.target.value });
        if (it.id === currentVideoId) videoStatusSelect.value = e.target.value;
        if (libraryFilter !== 'all') renderLibrary();
      });

      li.querySelector('.idea-delete-btn').addEventListener('click', function () {
        var name = it.title || it.id;
        if (!confirm('Delete all saved sections, tags and the status for "' + name + '" from this device?')) return;
        var lib = loadLibrary();
        delete lib[it.id];
        saveLibrary(lib);
        try { localStorage.removeItem(STORAGE_PREFIX + it.id); } catch (err) { /* ignore */ }
        if (it.id === currentVideoId) {
          sections = [];
          activeSectionId = null;
          renderSectionList();
          renderVideoTags();
        }
        renderLibrary();
      });

      libraryList.appendChild(li);
    });
  }

  function openLibraryModal() {
    renderLibrary();
    libraryModal.hidden = false;
  }

  function closeLibraryModal() {
    libraryModal.hidden = true;
  }

  // ---- Share Shown Songs ----
  // Link format: #songs?d=<LZString JSON {v:1, l:[{i, t, g, s}]}>[&p=<part>-<total>]
  //   i = video ID, t = title (first 20 chars), g = tags, s = compact sections (no ticks)

  function buildSongPayload(id) {
    var e = loadLibrary()[id] || {};
    var song = { i: id };
    var title = (e.title || '').trim();
    if (title) song.t = title.slice(0, SHARED_TITLE_LENGTH);
    var tags = normalizeTagList(e.tags);
    if (tags.length) song.g = tags;
    var secs = toCompactSections(readStoredSections(id));
    if (secs.length) song.s = secs;
    return song;
  }

  function songsLinkURL(songs, part, total) {
    var compressed = LZString.compressToEncodedURIComponent(JSON.stringify({ v: 1, l: songs }));
    var url = window.location.origin + window.location.pathname + '#' + SONGS_HASH + '?d=' + compressed;
    if (total > 1) url += '&p=' + part + '-' + total;
    return url;
  }

  // Pack songs (in order) into as few links as possible, each under the length limit.
  // A single song that is too long on its own still gets its own (long) link.
  function packSongLinks(songs) {
    var limit = SHARE_URL_WARN_LENGTH - 12; // leave room for the "&p=1-3" suffix
    var chunks = [];
    var current = [];
    songs.forEach(function (song) {
      var trial = current.concat([song]);
      if (current.length && songsLinkURL(trial).length > limit) {
        chunks.push(current);
        current = [song];
      } else {
        current = trial;
      }
    });
    if (current.length) chunks.push(current);
    return chunks.map(function (c, i) {
      return { url: songsLinkURL(c, i + 1, chunks.length), count: c.length };
    });
  }

  function shareShownSongs() {
    if (!libraryVisibleIds.length) return;
    if (typeof LZString === 'undefined') {
      showToast('Share unavailable (compression library missing)', 'warning');
      return;
    }
    var n = libraryVisibleIds.length;
    var links = packSongLinks(libraryVisibleIds.map(buildSongPayload));
    var tooLong = links.some(function (l) { return l.url.length > SHARE_URL_WARN_LENGTH; });
    var songsLabel = n + (n === 1 ? ' song' : ' songs');
    if (links.length === 1) {
      copyToClipboard(links[0].url);
      if (tooLong) {
        showToast('Link copied! Warning: URL is very long (' + links[0].url.length + ' chars) and may not work everywhere.', 'warning');
      } else {
        showToast('Link to ' + songsLabel + ' copied to clipboard!');
      }
      return;
    }
    var text = links.map(function (l, i) {
      return 'YTLooperEx songs \u2013 part ' + (i + 1) + ' of ' + links.length +
        ' (' + l.count + (l.count === 1 ? ' song' : ' songs') + ')\n' + l.url;
    }).join('\n\n');
    copyToClipboard(text);
    showToast('Copied ' + links.length + ' links for ' + songsLabel + ' (too many for one link)', tooLong ? 'warning' : null);
  }

  function importSongsFromLink(params) {
    var d = params.get('d');
    var part = params.get('p');
    if (!d) return;
    if (typeof LZString === 'undefined') {
      urlError.textContent = 'Song link could not be loaded (compression library missing).';
      return;
    }
    try {
      var json = LZString.decompressFromEncodedURIComponent(d);
      var data = json ? JSON.parse(json) : null;
      var list = data && Array.isArray(data.l) ? data.l : [];
      var songs = list.map(function (s) {
        if (!s || typeof s.i !== 'string' || !/^[a-zA-Z0-9_-]{11}$/.test(s.i)) return null;
        return {
          id: s.i,
          title: typeof s.t === 'string' ? s.t.trim().slice(0, SHARED_TITLE_LENGTH) : '',
          titleSource: 'shared',
          tags: normalizeTagList(s.g),
          sections: fromCompactSections(s.s)
        };
      }).filter(Boolean);
      if (!songs.length) {
        urlError.textContent = 'Song link contains no valid songs.';
        return;
      }
      var label = 'Shared songs';
      if (part && /^\d+-\d+$/.test(part)) label += ' (part ' + part.replace('-', ' of ') + ')';
      startSongImport(songs, label);
    } catch (err) {
      urlError.textContent = 'Could not read the shared songs link.';
    }
  }

  // ---- Library Backup / Restore ----

  function backupLibrary() {
    var lib = loadLibrary();
    var songs = getLibraryItems().map(function (it) {
      var e = lib[it.id] || {};
      return {
        id: it.id,
        title: e.title || '',
        titleSource: e.titleSource || 'youtube',
        status: it.status,
        lastOpened: it.lastOpened,
        tags: it.tags,
        sections: readStoredSections(it.id)
      };
    });
    var data = {
      format: BACKUP_FORMAT,
      version: 1,
      exportedAt: new Date().toISOString(),
      songs: songs,
      ideas: ideas
    };
    var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'ytlooperex-backup-' + formatIdeaDate(Date.now()) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Backup downloaded (' + songs.length + (songs.length === 1 ? ' song' : ' songs') + ')');
  }

  function validBackupSections(list) {
    if (!Array.isArray(list)) return [];
    return list.filter(function (s) {
      return s && typeof s.name === 'string' &&
        typeof s.startTime === 'number' && typeof s.endTime === 'number' &&
        s.endTime > s.startTime;
    }).map(function (s) {
      return {
        id: newSectionId(),
        name: s.name,
        startTime: s.startTime,
        endTime: s.endTime,
        speed: typeof s.speed === 'number' ? s.speed : 1,
        done: !!s.done
      };
    });
  }

  function restoreLibrary(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function (e) {
      var data;
      try {
        data = JSON.parse(e.target.result);
      } catch (err) {
        showToast('Could not read the backup file', 'warning');
        return;
      }
      if (!data || data.format !== BACKUP_FORMAT || !Array.isArray(data.songs)) {
        showToast('Not a YTLooperEx backup file', 'warning');
        return;
      }
      var songs = data.songs.map(function (s) {
        if (!s || typeof s.id !== 'string' || !/^[a-zA-Z0-9_-]{11}$/.test(s.id)) return null;
        return {
          id: s.id,
          title: typeof s.title === 'string' ? s.title : '',
          titleSource: ['youtube', 'custom', 'shared'].indexOf(s.titleSource) !== -1 ? s.titleSource : 'youtube',
          status: STATUS_LABELS[s.status] ? s.status : 'learn',
          lastOpened: typeof s.lastOpened === 'number' ? s.lastOpened : 0,
          tags: normalizeTagList(s.tags),
          sections: validBackupSections(s.sections),
          full: true // carries status, progress and full title
        };
      }).filter(Boolean);

      // Ideas: add any not already on this device
      var addedIdeas = 0;
      (Array.isArray(data.ideas) ? data.ideas : []).forEach(function (idea) {
        if (!idea || typeof idea.text !== 'string') return;
        if (ideas.some(function (i) { return i.id === idea.id || (i.text === idea.text && i.createdAt === idea.createdAt); })) return;
        ideas.push({
          id: typeof idea.id === 'string' ? idea.id : Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          text: idea.text,
          createdAt: typeof idea.createdAt === 'number' ? idea.createdAt : Date.now()
        });
        addedIdeas++;
      });
      if (addedIdeas) saveIdeas();

      startSongImport(songs, 'Restore backup', addedIdeas);
    };
    reader.readAsText(file);
  }

  // ---- Song Import (shared links and backups) ----
  // Each song: { id, title, titleSource, tags, sections, [full, status, lastOpened] }
  // Songs not on this device are added; for songs already here the user picks
  // Merge / Replace / Skip, optionally for all remaining songs.

  function startSongImport(songs, heading, addedIdeas) {
    songImportQueue = songs.slice();
    songImportApplyAll = null;
    songImportStats = { added: 0, merged: 0, replaced: 0, skipped: 0, ideas: addedIdeas || 0 };
    songImportHeading.textContent = heading;
    processSongImportQueue();
  }

  function songExists(id) {
    return !!loadLibrary()[id] || readStoredSections(id).length > 0;
  }

  function processSongImportQueue() {
    while (songImportQueue.length) {
      var song = songImportQueue[0];
      if (!songExists(song.id)) {
        applySongImport(songImportQueue.shift(), 'add');
      } else if (songImportApplyAll) {
        applySongImport(songImportQueue.shift(), songImportApplyAll);
      } else {
        showSongImportPrompt(song);
        return;
      }
    }
    finishSongImport();
  }

  function pluralize(n, word) {
    return n + ' ' + word + (n === 1 ? '' : 's');
  }

  function showSongImportPrompt(song) {
    var e = loadLibrary()[song.id] || {};
    var mySections = readStoredSections(song.id).length;
    var myTags = normalizeTagList(e.tags);
    var name = e.title || song.title || song.id;
    var mine = pluralize(mySections, 'section') + (myTags.length ? ', tags: ' + myTags.join(', ') : '');
    var theirs = pluralize(song.sections.length, 'section') + (song.tags.length ? ', tags: ' + song.tags.join(', ') : '');
    songImportMessage.textContent =
      'You already have "' + name + '" (' + mine + '). The incoming copy has ' + theirs + '. ' +
      'Merge keeps yours and adds anything new. Replace swaps your sections and tags for the incoming ones' +
      (song.full ? ' (and restores the backed-up title, status and progress).' : '.');
    var otherConflicts = songImportQueue.slice(1).filter(function (s) { return songExists(s.id); }).length;
    songImportApplyAllCheckbox.checked = false;
    songImportApplyAllLabel.hidden = otherConflicts === 0;
    songImportApplyAllText.textContent = 'Do the same for the other ' + pluralize(otherConflicts, 'song') + ' I already have';
    songImportModal.hidden = false;
  }

  function resolveSongImport(choice) {
    if (!songImportQueue.length) return;
    if (songImportApplyAllCheckbox.checked) songImportApplyAll = choice;
    songImportModal.hidden = true;
    applySongImport(songImportQueue.shift(), choice);
    processSongImportQueue();
  }

  function applySongImport(song, mode) {
    if (mode === 'skip') {
      songImportStats.skipped++;
      return;
    }
    var existing = loadLibrary()[song.id] || {};
    var incoming = song.sections.map(function (s) {
      return Object.assign({}, s, { id: newSectionId() });
    });
    var list;
    var patch;
    if (mode === 'merge') {
      list = mergeSectionLists(readStoredSections(song.id), incoming);
      patch = { tags: (existing.tags || []).concat(song.tags) };
      if (!existing.title && song.title) {
        patch.title = song.title;
        patch.titleSource = song.titleSource;
      }
      if (song.full && song.lastOpened > (existing.lastOpened || 0)) patch.lastOpened = song.lastOpened;
      songImportStats.merged++;
    } else {
      // 'add' or 'replace'
      list = incoming;
      patch = { tags: song.tags };
      // A shared link's short title never replaces a title you already have
      if (song.title && (song.full || !existing.title)) {
        patch.title = song.title;
        patch.titleSource = song.titleSource;
      }
      if (song.full) {
        patch.status = song.status;
        patch.lastOpened = song.lastOpened;
      }
      songImportStats[mode === 'add' ? 'added' : 'replaced']++;
    }
    if (list.length || mode !== 'add') writeStoredSections(song.id, list);
    updateLibraryEntry(song.id, patch);
    if (song.id === currentVideoId) {
      loadSections();
      renderVideoTags();
      videoStatusSelect.value = loadLibrary()[song.id].status;
    }
  }

  function finishSongImport() {
    var s = songImportStats;
    var parts = [];
    if (s.added) parts.push(s.added + ' added');
    if (s.merged) parts.push(s.merged + ' merged');
    if (s.replaced) parts.push(s.replaced + ' replaced');
    if (s.skipped) parts.push(s.skipped + ' skipped');
    if (s.ideas) parts.push(pluralize(s.ideas, 'idea') + ' added');
    showToast(parts.length ? 'Import done: ' + parts.join(', ') : 'Nothing to import');
    openLibraryModal();
  }

  function initLibrary() {
    libraryBtn.addEventListener('click', openLibraryModal);
    closeLibraryBtn.addEventListener('click', closeLibraryModal);
    libraryModal.querySelector('.modal-backdrop').addEventListener('click', closeLibraryModal);
    libraryFilters.addEventListener('click', function (e) {
      var chip = e.target.closest('.filter-chip');
      if (!chip) return;
      libraryFilter = chip.dataset.filter;
      libraryFilters.querySelectorAll('.filter-chip').forEach(function (c) {
        c.classList.toggle('active', c === chip);
      });
      renderLibrary();
    });
    videoStatusSelect.addEventListener('change', function () {
      if (currentVideoId) updateLibraryEntry(currentVideoId, { status: videoStatusSelect.value });
    });
    renameTitleBtn.addEventListener('click', renameCurrentSong);
    videoTitleEl.addEventListener('dblclick', renameCurrentSong);
    shareSongsBtn.addEventListener('click', shareShownSongs);
    backupLibraryBtn.addEventListener('click', backupLibrary);
    restoreLibraryBtn.addEventListener('click', function () { restoreFileInput.click(); });
    restoreFileInput.addEventListener('change', function () {
      if (restoreFileInput.files.length > 0) {
        restoreLibrary(restoreFileInput.files[0]);
        restoreFileInput.value = '';
      }
    });
    songImportMergeBtn.addEventListener('click', function () { resolveSongImport('merge'); });
    songImportReplaceBtn.addEventListener('click', function () { resolveSongImport('replace'); });
    songImportSkipBtn.addEventListener('click', function () { resolveSongImport('skip'); });
  }

  // ---- Ideas Notepad ----

  function loadIdeas() {
    try {
      var data = JSON.parse(localStorage.getItem(IDEAS_STORAGE_KEY));
      ideas = Array.isArray(data) ? data : [];
    } catch (e) {
      ideas = [];
    }
  }

  function saveIdeas() {
    try {
      localStorage.setItem(IDEAS_STORAGE_KEY, JSON.stringify(ideas));
    } catch (e) {
      showToast('Could not save ideas (storage full or unavailable)', 'warning');
    }
  }

  function formatIdeaDate(ts) {
    var d = new Date(ts);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function renderIdeas() {
    ideasList.innerHTML = '';
    noIdeasMsg.style.display = ideas.length ? 'none' : '';
    copyIdeasBtn.disabled = !ideas.length;
    downloadIdeasBtn.disabled = !ideas.length;
    // Newest first
    ideas.slice().reverse().forEach(function (idea) {
      var li = document.createElement('li');
      li.className = 'idea-item';
      li.innerHTML =
        '<div class="idea-text">' + escapeHtml(idea.text) + '</div>' +
        '<span class="idea-date">' + formatIdeaDate(idea.createdAt) + '</span>' +
        '<button class="idea-delete-btn" title="Delete idea">&times;</button>';
      li.querySelector('.idea-delete-btn').addEventListener('click', function () {
        if (!confirm('Delete this idea?')) return;
        ideas = ideas.filter(function (i) { return i.id !== idea.id; });
        saveIdeas();
        renderIdeas();
      });
      ideasList.appendChild(li);
    });
  }

  function addIdea() {
    var text = ideaInput.value.trim();
    if (!text) return;
    ideas.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text: text, createdAt: Date.now() });
    saveIdeas();
    renderIdeas();
    ideaInput.value = '';
    ideaInput.focus();
  }

  function ideasToMarkdown() {
    return '# YTLooperEx Ideas\n\n' + ideas.map(function (idea) {
      // Indent continuation lines so multi-line ideas stay inside their list item
      return '- [ ] ' + idea.text.replace(/\n/g, '\n      ') + ' _(' + formatIdeaDate(idea.createdAt) + ')_';
    }).join('\n') + '\n';
  }

  function openIdeasModal() {
    renderIdeas();
    ideasModal.hidden = false;
    ideaInput.focus();
  }

  function closeIdeasModal() {
    ideasModal.hidden = true;
  }

  function initIdeas() {
    loadIdeas();
    ideasBtn.addEventListener('click', openIdeasModal);
    closeIdeasBtn.addEventListener('click', closeIdeasModal);
    ideasModal.querySelector('.modal-backdrop').addEventListener('click', closeIdeasModal);
    addIdeaBtn.addEventListener('click', addIdea);
    ideaInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        addIdea();
      }
    });
    copyIdeasBtn.addEventListener('click', function () {
      copyToClipboard(ideasToMarkdown());
      showToast('Ideas copied to clipboard!');
    });
    downloadIdeasBtn.addEventListener('click', function () {
      var blob = new Blob([ideasToMarkdown()], { type: 'text/markdown' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'ytlooperex-ideas-' + formatIdeaDate(Date.now()) + '.md';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });
  }

  // ---- Utility ----

  function formatTime(seconds, showDecimal) {
    if (!seconds || isNaN(seconds) || seconds < 0) seconds = 0;
    var hrs = Math.floor(seconds / 3600);
    var mins = Math.floor((seconds % 3600) / 60);
    var secs = Math.floor(seconds % 60);
    var frac = showDecimal ? '.' + Math.floor((seconds % 1) * 10) : '';
    if (hrs > 0) {
      return hrs + ':' + mins.toString().padStart(2, '0') + ':' + secs.toString().padStart(2, '0') + frac;
    }
    return mins + ':' + secs.toString().padStart(2, '0') + frac;
  }

  function escapeHtml(str) {
    var div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  // ---- Event Listeners ----

  function init() {
    // Initially hide player controls until a video is loaded
    controlsBar.style.display = 'none';
    speedRampBar.style.display = 'none';
    timelineSection.style.display = 'none';
    // Sections panel stays visible so Import is always accessible
    addSectionBtn.disabled = true;
    exportBtn.disabled = true;
    shareBtn.disabled = true;

    // Enable loop toggle visual state (loopEnabled defaults to true)
    loopToggleBtn.classList.add('active');

    // Load YouTube API
    loadYouTubeAPI();

    // URL input
    loadBtn.addEventListener('click', function () {
      var id = extractVideoId(urlInput.value);
      if (id) {
        loadVideo(id);
      } else {
        urlError.textContent = 'Please enter a valid YouTube URL.';
      }
    });

    urlInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        loadBtn.click();
      }
    });

    // Clear error on input change
    urlInput.addEventListener('input', function () {
      urlError.textContent = '';
    });

    // Play/Pause and Restart
    playPauseBtn.addEventListener('click', togglePlayPause);
    restartLoopBtn.addEventListener('click', restartLoop);

    // Loop toggle
    loopToggleBtn.addEventListener('click', toggleLoop);

    // Set A / Set B / Reset
    setABtn.addEventListener('click', function () { setPointA(); });
    setBBtn.addEventListener('click', function () { setPointB(); });
    resetABBtn.addEventListener('click', resetAB);

    // Timeline handles
    initHandleDrag(handleA, 'a');
    initHandleDrag(handleB, 'b');
    initTrackClick();
    initOverviewPan();

    // Timeline zoom
    zoomBtn.addEventListener('click', function () {
      if (isZoomed) {
        resetZoom();
      } else {
        zoomToLoop();
      }
    });

    // Section playlist
    addSectionBtn.addEventListener('click', function () {
      addSectionForm.style.display = 'flex';
      sectionNameInput.value = '';
      sectionNameInput.focus();
    });

    saveSectionBtn.addEventListener('click', function () {
      var name = sectionNameInput.value.trim();
      addSection(name);
      addSectionForm.style.display = 'none';
      sectionNameInput.value = '';
    });

    cancelSectionBtn.addEventListener('click', function () {
      addSectionForm.style.display = 'none';
      sectionNameInput.value = '';
    });

    sectionNameInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveSectionBtn.click();
      } else if (e.key === 'Escape') {
        cancelSectionBtn.click();
      }
    });

    // Speed fine-tune buttons
    speedDecrementBtn.addEventListener('click', function () {
      changeSpeedFine(-0.05);
    });

    speedIncrementBtn.addEventListener('click', function () {
      changeSpeedFine(0.05);
    });

    // Nudge buttons — event delegation on timeline controls
    var timelineControls = document.querySelector('.timeline-controls');
    if (timelineControls) {
      timelineControls.addEventListener('click', function (e) {
        var btn = e.target.closest('.nudge-btn');
        if (!btn) return;
        var target = btn.dataset.target;
        var delta = parseFloat(btn.dataset.delta);
        if (target && !isNaN(delta)) {
          nudgePoint(target, delta);
        }
      });
    }

    // Speed ramp toggle
    rampToggleBtn.addEventListener('click', function () {
      speedRampEnabled = !speedRampEnabled;
      rampToggleBtn.classList.toggle('active', speedRampEnabled);
      speedRampBar.classList.toggle('ramp-on', speedRampEnabled);
      if (speedRampEnabled) {
        speedRampStart = parseFloat(rampStartInput.value) || 0.80;
        speedRampEnd = parseFloat(rampEndInput.value) || 1.00;
        speedRampStep = parseFloat(rampStepInput.value) || 0.05;
        setSpeed(speedRampStart);
      }
    });

    // Speed ramp inputs
    rampStartInput.addEventListener('change', function () {
      var val = parseFloat(rampStartInput.value);
      val = Math.max(0.25, Math.min(3.0, val || 0.80));
      rampStartInput.value = val.toFixed(2);
      speedRampStart = val;
    });

    rampEndInput.addEventListener('change', function () {
      var val = parseFloat(rampEndInput.value);
      val = Math.max(0.25, Math.min(3.0, val || 1.00));
      rampEndInput.value = val.toFixed(2);
      speedRampEnd = val;
    });

    rampStepInput.addEventListener('change', function () {
      var val = parseFloat(rampStepInput.value);
      val = Math.max(0.01, Math.min(1.0, val || 0.05));
      rampStepInput.value = val.toFixed(2);
      speedRampStep = val;
    });

    // Export / Import
    exportBtn.addEventListener('click', exportSections);
    importBtn.addEventListener('click', function () {
      importFileInput.click();
    });
    importFileInput.addEventListener('change', function () {
      if (importFileInput.files.length > 0) {
        importSections(importFileInput.files[0]);
        importFileInput.value = '';
      }
    });

    // Share button
    shareBtn.addEventListener('click', shareLink);

    // Share modal buttons
    shareMergeBtn.addEventListener('click', function () {
      if (shareModal._pendingSections) {
        mergeSharedSections(shareModal._pendingSections);
        shareModal._pendingSections = null;
      }
    });
    shareReplaceBtn.addEventListener('click', function () {
      if (shareModal._pendingSections) {
        replaceWithSharedSections(shareModal._pendingSections);
        shareModal._pendingSections = null;
      }
    });
    shareCancelBtn.addEventListener('click', function () {
      shareModal._pendingSections = null;
      cancelSharedSections();
    });
    closeShareModalBtn.addEventListener('click', function () {
      shareModal._pendingSections = null;
      cancelSharedSections();
    });
    shareModal.querySelector('.modal-backdrop').addEventListener('click', function () {
      shareModal._pendingSections = null;
      cancelSharedSections();
    });

    // Shortcuts modal
    shortcutsBtn.addEventListener('click', toggleShortcutsModal);
    closeModalBtn.addEventListener('click', function () {
      shortcutsModal.hidden = true;
    });
    // Close modal on backdrop click
    shortcutsModal.querySelector('.modal-backdrop').addEventListener('click', function () {
      shortcutsModal.hidden = true;
    });
    // Close modals on Escape
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        // The song import prompt needs an explicit choice
        if (!songImportModal.hidden) return;
        if (!ideasModal.hidden) {
          closeIdeasModal();
        }
        if (!libraryModal.hidden) {
          closeLibraryModal();
        }
        if (!shortcutsModal.hidden) {
          shortcutsModal.hidden = true;
        }
        if (!shareModal.hidden) {
          shareModal._pendingSections = null;
          cancelSharedSections();
        }
      }
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', handleKeyboard);

    // When clicking outside the video, blur the iframe so keyboard shortcuts work
    document.addEventListener('click', function (e) {
      if (e.target.tagName !== 'IFRAME' && !e.target.closest('.video-wrapper')) {
        if (document.activeElement && document.activeElement.tagName === 'IFRAME') {
          document.activeElement.blur();
        }
      }
    });

    // Overlay button handlers
    overlayPlayPauseBtn.addEventListener('click', togglePlayPause);
    overlayRestartBtn.addEventListener('click', restartLoop);
    overlaySpeedDownBtn.addEventListener('click', function () { changeSpeedFine(-0.05); });
    overlaySpeedUpBtn.addEventListener('click', function () { changeSpeedFine(0.05); });
    overlayToggleBtn.addEventListener('click', cycleOverlayMode);
    overlayFullscreenBtn.addEventListener('click', toggleFullscreen);
    fullscreenBtn.addEventListener('click', toggleFullscreen);

    // Overlay show/hide on mouse movement (desktop)
    videoWrapper.addEventListener('mousemove', function () {
      showOverlay();
    });
    videoWrapper.addEventListener('mouseenter', function () {
      showOverlay();
    });
    videoWrapper.addEventListener('mouseleave', function () {
      if (overlayTimeout) clearTimeout(overlayTimeout);
      hideOverlay();
    });

    // Keep overlay visible while interacting with overlay controls
    overlayControls.addEventListener('mouseenter', function () {
      if (overlayTimeout) clearTimeout(overlayTimeout);
    });
    overlayControls.addEventListener('mouseleave', function () {
      resetOverlayTimer();
    });

    // Touch support: tap to toggle overlay
    videoWrapper.addEventListener('touchstart', function () {
      if (videoOverlay.classList.contains('visible')) {
        // Already visible — reset the timer
        resetOverlayTimer();
      } else {
        showOverlay();
      }
    }, { passive: true });

    // Keep overlay visible during touch interaction with controls
    overlayControls.addEventListener('touchstart', function () {
      if (overlayTimeout) clearTimeout(overlayTimeout);
    }, { passive: true });
    overlayControls.addEventListener('touchend', function () {
      resetOverlayTimer();
    }, { passive: true });

    // Fullscreen change events
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);

    // Ideas notepad and song library
    initIdeas();
    initLibrary();

    // Load from URL hash if present
    loadFromHash();

    // A share link pasted into an already-open tab only changes the hash (no reload)
    window.addEventListener('hashchange', function () {
      var hash = window.location.hash.replace('#', '');
      if (hash.indexOf(SONGS_HASH + '?') === 0 || hash.indexOf('?s=') !== -1) loadFromHash();
    });

    // Render initial speed buttons
    renderSpeedButtons();
  }

  // Start the app
  init();

})();
