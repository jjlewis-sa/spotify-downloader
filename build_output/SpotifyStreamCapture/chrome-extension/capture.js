let ws = null;
let mediaRecorder = null;
let stream = null;
let trackInfo = {};
let bytesReceived = 0;
let isRecording = false;
let reconnectAttempts = 0;
let autoRecord = true;
let spotifyTabId = null;
let pendingStartAfterOpen = false;
let isTransitioning = false;
let pendingStopMessage = false;
let wasRecordingBeforeDisconnect = false;

let captureLoopActive = false; autoRecord = true;
let playlistTracks = [];
let currentTrackIndex = -1;
let nowPlaying = {};
let expectedTrackName = '';
let positionMonitorTimer = null;
let pendingAutoAdvance = false;
const STOP_MARGIN_MS = 10;
const POSITION_POLL_MS = 30;
const TRACK_WAIT_TIMEOUT = 20000;

const els = {
    trackArt: document.getElementById('trackArt'),
    trackName: document.getElementById('trackName'),
    trackArtist: document.getElementById('trackArtist'),
    progressFill: document.getElementById('progressFill'),
    progressText: document.getElementById('progressText'),
    recordStatus: document.getElementById('recordStatus'),
    bytesReceived: document.getElementById('bytesReceived'),
    fileName: document.getElementById('fileName'),
    serverStatus: document.getElementById('serverStatus'),
    btnStart: document.getElementById('btnStart'),
    btnStop: document.getElementById('btnStop'),
    btnRefreshTrack: document.getElementById('btnRefreshTrack'),
    btnReloadSpotify: document.getElementById('btnReloadSpotify'),
    autoRecordHint: document.getElementById('autoRecordHint'),
    playlistUrl: document.getElementById('playlistUrl'),
    btnGetTrackList: document.getElementById('btnGetTrackList'),
    log: document.getElementById('log'),
    songList: document.getElementById('songList')
};

function log(msg, type = 'info') {
    const entry = document.createElement('div');
    entry.className = `log-entry ${type}`;
    const time = new Date().toLocaleTimeString();
    entry.textContent = `[${time}] ${msg}`;
    els.log.appendChild(entry);
    els.log.scrollTop = els.log.scrollHeight;
}

function updateStatus(status, text) {
    els.recordStatus.textContent = text;
    els.recordStatus.className = `status-value ${status}`;
}

function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildSpotifyUrl(url) {
    if (!url) return 'https://open.spotify.com';
    const m = url.match(/\/(playlist|album|track|episode|show)\/([A-Za-z0-9]+)/);
    if (m) {
        return `https://open.spotify.com/${m[1]}/${m[2]}`;
    }
    return url;
}

function formatTime(ms) {
    if (!ms || isNaN(ms)) return '0:00';
    const s = Math.floor(ms / 1000);
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${String(sec).padStart(2, '0')}`;
}

function updateTrackUI(track) {
    els.trackName.textContent = track.name || 'Unknown';
    els.trackArtist.textContent = track.artists || 'Unknown';
    if (track.cover_url) {
        els.trackArt.style.backgroundImage = `url(${track.cover_url})`;
    }
}

function displaySongList(tracks) {
    if (!tracks || tracks.length === 0) {
        els.songList.innerHTML = '';
        return;
    }
    els.songList.innerHTML = '';
    tracks.forEach((track, index) => {
        const item = document.createElement('div');
        item.className = 'song-list-item';
        const num = document.createElement('span');
        num.className = 'track-num';
        num.textContent = index + 1;
        const name = document.createElement('span');
        name.className = 'track-name';
        name.textContent = track.name || 'Unknown';
        const artist = document.createElement('span');
        artist.className = 'track-artist';
        artist.textContent = track.artists || 'Unknown';
        const duration = document.createElement('span');
        duration.className = 'track-duration';
        duration.textContent = track.duration_ms ? formatTime(track.duration_ms) : '';
        item.appendChild(num);
        item.appendChild(name);
        item.appendChild(artist);
        item.appendChild(duration);
        els.songList.appendChild(item);
    });
}

function mergeNowPlaying(resp) {
    const track = resp.track || {};
    nowPlaying = {
        name: track.name || nowPlaying.name || '',
        artists: track.artists || nowPlaying.artists || '',
        album: track.album || nowPlaying.album || '',
        duration_ms: resp.duration_ms || track.duration_ms || nowPlaying.duration_ms || 0,
        cover_url: track.cover_url || nowPlaying.cover_url || '',
        position_ms: resp.position_ms || 0,
        is_playing: resp.isPlaying,
        uri: track.uri || nowPlaying.uri || ''
    };
    return nowPlaying;
}

async function waitForTabReady(tabId, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const tab = await chrome.tabs.get(tabId);
            if (tab.url && tab.url.includes('open.spotify.com') && !tab.loading) {
                log('Spotify tab is ready', 'info');
                return tab;
            }
        } catch (e) {
            return null;
        }
        await new Promise(r => setTimeout(r, 500));
    }
    log('Timed out waiting for Spotify tab to be ready', 'warn');
    return null;
}

function extractSpotifyId(url) {
    const m = url.match(/\/(playlist|album|track|episode|show)\/([A-Za-z0-9]+)/);
    return m ? m[2] : null;
}

async function loadPlaylistInSpotifyTab() {
    const playlistUrl = els.playlistUrl.value.trim() || 'https://open.spotify.com';
    const expectedUrl = buildSpotifyUrl(playlistUrl);

    let tab = await findSpotifyTab();

    if (!tab) {
        log('No Spotify tab found. Opening the playlist in a new tab...', 'info');
        tab = await new Promise((resolve) => {
            chrome.tabs.create({ url: expectedUrl }, (newTab) => resolve(newTab));
        });
        spotifyTabId = tab.id;
        await waitForTabReady(tab.id, 15000);
        return await chrome.tabs.get(tab.id);
    }

    const samePlaylist = expectedUrl === 'https://open.spotify.com' ? true :
                         (tab.url && extractSpotifyId(tab.url) === extractSpotifyId(expectedUrl));

    if (!samePlaylist) {
        log('Loading the playlist into the Spotify tab...', 'info');
        await chrome.tabs.update(tab.id, { url: expectedUrl });
        await waitForTabReady(tab.id, 15000);
        tab = await chrome.tabs.get(tab.id);
    }

    return tab;
}

const KNOWN_PAGE_TITLES = new Set([
    'your library',
    'search',
    'home',
    'browse'
]);

function isValidTrackName(name) {
    if (!name || typeof name !== 'string') return false;
    const trimmed = name.trim().toLowerCase();
    if (KNOWN_PAGE_TITLES.has(trimmed)) return false;
    if (trimmed.length < 2) return false;
    return true;
}

async function waitForTrackPlaying(tabId, timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        try {
            const resp = await sendMessageWithRetry(tabId, { action: 'get_playback_position' }, 5, 1000);
            if (resp && resp.track && isValidTrackName(resp.track.name) && resp.isPlaying) {
                return resp;
            }
        } catch (e) {
        }
        await new Promise(r => setTimeout(r, 200));
    }
    return null;
}

async function waitForNextTrack(tabId, prevName, timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        try {
            const resp = await sendMessageWithRetry(tabId, { action: 'get_playback_position' }, 5, 1000);
            if (resp && resp.track && isValidTrackName(resp.track.name) && resp.track.name !== prevName) {
                return resp;
            }
        } catch (e) {
        }
        await new Promise(r => setTimeout(r, 200));
    }
    return null;
}

async function pauseSpotify() {
    if (spotifyTabId) {
        try {
            await sendMessageWithRetry(spotifyTabId, { action: 'pause_playback' }, 3, 500);
            log('Paused Spotify to hold the current track', 'info');
        } catch (e) {
            log(`Could not pause Spotify: ${e.message}`, 'warn');
        }
    }
}

function startPositionMonitor() {
    stopPositionMonitor();
    log('Position monitor started', 'info');
    positionMonitorTimer = setInterval(async () => {
        if (!isRecording || !spotifyTabId) return;

        let resp;
        try {
            resp = await sendMessageWithRetry(spotifyTabId, { action: 'get_playback_position' }, 2, 600);
        } catch (e) {
            return;
        }
        if (!resp || !resp.track) return;

        mergeNowPlaying(resp);

        const dur = nowPlaying.duration_ms;
        const pos = nowPlaying.position_ms;
        if (dur > 0 && pos > 0) {
            const pct = Math.min(100, (pos / dur) * 100);
            els.progressFill.style.width = pct + '%';
            els.progressText.textContent = formatTime(pos) + ' / ' + formatTime(dur);
        }

        if (expectedTrackName && nowPlaying.name && nowPlaying.name !== expectedTrackName && nowPlaying.position_ms > 0) {
            log(`Track advanced unexpectedly (${expectedTrackName} -> ${nowPlaying.name}), stopping recording`, 'info');
            stopPositionMonitor();
            pendingAutoAdvance = true;
            await stopRecording();
            return;
        }

        if (dur > 0 && pos > 0 && pos >= dur - STOP_MARGIN_MS && nowPlaying.is_playing) {
            log(`Track near end (${formatTime(pos)} / ${formatTime(dur)}), stopping recording`, 'info');
            stopPositionMonitor();
            await pauseSpotify();
            await stopRecording();
        }
    }, POSITION_POLL_MS);
}

function stopPositionMonitor() {
    if (positionMonitorTimer) {
        clearInterval(positionMonitorTimer);
        positionMonitorTimer = null;
    }
}

async function advanceToNextTrack() {
    if (!captureLoopActive) return;
    const tab = await findSpotifyTab();
    if (!tab) {
        log('No Spotify tab found to advance to the next track', 'warn');
        captureLoopActive = false; autoRecord = true;
        return;
    }

    if (pendingAutoAdvance) {
        pendingAutoAdvance = false;
        log(`Spotify already advanced to "${nowPlaying.name}". Recording it directly.`, 'info');
    } else {
        log('Advancing to the next track via Spotify...', 'info');
        try {
            await sendMessageWithRetry(tab.id, { action: 'next_track' }, 3, 1000);
        } catch (e) {
            log(`Could not advance to next track: ${e.message}`, 'warn');
        }
    }

    await startNextTrack(tab);
}

async function startNextTrack(tab) {
    if (!captureLoopActive) return;
    isTransitioning = true;
    const prevName = expectedTrackName || '';
    log('Waiting for the next track to load...', 'info');
    const resp = await waitForNextTrack(tab.id, prevName, TRACK_WAIT_TIMEOUT);
    isTransitioning = false;

    if (!resp || !resp.track || !resp.track.name) {
        log('Next track did not load. Stopping capture loop.', 'warn');
        captureLoopActive = false; autoRecord = true;
        return;
    }

    trackInfo = resp.track;
    expectedTrackName = resp.track.name;
    updateTrackUI(resp.track);
    spotifyTabId = tab.id;

    try {
        await sendMessageWithRetry(tab.id, { action: 'start_playback_watch' });
    } catch (e) {
        log(`Could not start playback watch: ${e.message}`, 'warn');
    }

    log('Preparing audio capture immediately...', 'info');
    let preparedStream = null;
    let preparedMediaRecorder = null;
    try {
        const result = await setupAudioStream(tab);
        preparedStream = result.stream;
        preparedMediaRecorder = result.mediaRecorder;
    } catch (err) {
        log('Failed to set up audio capture for next track: ' + err.message, 'error');
        captureLoopActive = false; autoRecord = true;
        return;
    }

    if (!resp.isPlaying) {
        log('Resuming playback of the next track...', 'info');
        try {
            await sendMessageWithRetry(tab.id, { action: 'start_playback' }, 3, 1000);
        } catch (e) {
            log('Could not resume playback: ' + e.message, 'warn');
        }
        await new Promise(r => setTimeout(r, 1500));
    }

    log('Rewinding track to the start...', 'info');
    try {
        await sendMessageWithRetry(tab.id, { action: 'seek_to_start' }, 3, 500);
    } catch (e) {
        log('Could not rewind track: ' + e.message, 'warn');
    }

    log('Refreshing now playing info...', 'info');
    try {
        const refreshedTrack = await sendMessageWithRetry(tab.id, { action: 'get_track_info' }, 3, 800);
        if (refreshedTrack && refreshedTrack.track && refreshedTrack.track.name) {
            trackInfo = refreshedTrack.track;
            updateTrackUI(trackInfo);
            log('Now playing: ' + trackInfo.name + ' - ' + trackInfo.artists, 'info');
        }
    } catch (e) {
        log('Could not refresh track info: ' + e.message, 'warn');
    }

    try {
        stream = preparedStream;
        mediaRecorder = preparedMediaRecorder;
        preparedStream = null;

        const startPayload = JSON.stringify({
            type: 'start',
            track: trackInfo
        });
        ws.send(startPayload);

        mediaRecorder.start(250);
        startPositionMonitor();
        isRecording = true;
        els.btnStart.disabled = true;
        els.btnStop.disabled = false;
        updateStatus('recording', 'Recording');
        log('Recording started', 'info');
    } finally {
        if (preparedStream) {
            preparedStream.getTracks().forEach(t => t.stop());
            preparedStream = null;
        }
    }
}

function stopEtaLabel() {
    els.recordStatus.textContent = 'Idle';
    els.recordStatus.className = 'status-value idle';
}

function connectWebSocket() {
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        return;
    }

    log('Connecting to server...');
    ws = new WebSocket('ws://localhost:8765/ws');
    ws.binaryType = 'arraybuffer';

    ws.onopen = () => {
        log('Connected to server', 'info');
        els.serverStatus.textContent = 'Connected';
        els.serverStatus.className = 'status-value recording';
        reconnectAttempts = 0;

        if (pendingStopMessage) {
            pendingStopMessage = false;
            if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'stop' }));
            }
        }

        if (wasRecordingBeforeDisconnect) {
            wasRecordingBeforeDisconnect = false;
            log('Resuming recording after reconnect', 'info');
            startRecording();
        }
    };

    ws.onerror = (error) => {
        log(`WebSocket error: ${error.type || 'unknown'}`, 'error');
        els.serverStatus.textContent = 'Error';
        els.serverStatus.className = 'status-value error';
    };

    ws.onclose = (event) => {
        log(`Disconnected from server (code: ${event.code}, reason: ${event.reason || 'none'})`, 'warn');
        els.serverStatus.textContent = 'Disconnected';
        els.serverStatus.className = 'status-value idle';
        
        if (isRecording) {
            log('Connection lost during recording', 'error');
            wasRecordingBeforeDisconnect = true;
            stopRecording();
        }

        reconnectAttempts++;
        const delay = Math.min(1000 * reconnectAttempts, 5000);
        setTimeout(() => {
            log(`Reconnecting in ${delay / 1000}s...`, 'warn');
            connectWebSocket();
        }, delay);
    };

    ws.onmessage = (event) => {
        if (typeof event.data === 'string') {
            try {
                const data = JSON.parse(event.data);
                handleServerMessage(data);
            } catch (e) {
                log(`Server: ${event.data}`, 'info');
            }
        }
    };
}

function handleServerMessage(data) {
    if (data.type === 'started') {
        log(`Recording: ${data.track?.name || 'unknown'}`, 'info');
        els.fileName.textContent = data.filename || '-';
    } else if (data.type === 'stopped') {
        log('Stopped', 'info');
        isRecording = false;
        els.btnStart.disabled = false;
        els.btnStop.disabled = true;
        updateStatus('idle', 'Stopped');
        if (stream) {
            stream.getTracks().forEach(t => t.stop());
            stream = null;
        }
        mediaRecorder = null;
    } else if (data.type === 'saved') {
        log(`Saved: ${data.path} (${data.size})`, 'info');
        updateStatus('success', 'Saved');
        isRecording = false;
        els.btnStart.disabled = false;
        els.btnStop.disabled = true;
        if (stream) {
            stream.getTracks().forEach(t => t.stop());
            stream = null;
        }
        mediaRecorder = null;
        appendSongListItem(trackInfo);
        advanceToNextTrack();
    } else if (data.type === 'error') {
        log(`Error: ${data.message}`, 'error');
        updateStatus('error', 'Error');
        isRecording = false;
        els.btnStart.disabled = false;
        els.btnStop.disabled = true;
        if (stream) {
            stream.getTracks().forEach(t => t.stop());
            stream = null;
        }
        mediaRecorder = null;
    }
}

async function findSpotifyTab() {
    const tabs = await chrome.tabs.query({ url: 'https://open.spotify.com/*' });
    for (const tab of tabs) {
        if (tab.url && tab.url.includes('open.spotify.com') && !tab.url.includes('challenge') && !tab.url.includes('captcha') && !tab.url.includes('verify') && !tab.url.includes('accounts.google')) {
            return tab;
        }
    }
    return null;
}

async function startRecording() {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
        log('Not connected to server', 'error');
        return;
    }
    if (isRecording) {
        log('Already recording', 'warn');
        return;
    }

    try {
        let tab = await findSpotifyTab();
        if (!tab) {
            log('No Spotify tab found. Open Spotify in Chrome and play music first.', 'error');
            return;
        }

        log(`Found Spotify tab: ${tab.url}`, 'info');

        const contentScriptReady = await verifyContentScript(tab.id);
        if (!contentScriptReady) {
            log('Content script not responding on Spotify tab. Try refreshing the Spotify page.', 'error');
            log('Make sure you are on https://open.spotify.com and music is playing.', 'warn');
            return;
        }

        try {
            await sendMessageWithRetry(tab.id, { action: 'start_playback_watch' });
        } catch (e) {
            log(`Could not start playback watch: ${e.message}`, 'warn');
        }

        const stateResp = await sendMessageWithRetry(tab.id, { action: 'get_playback_state' }, 2, 600);
        if (stateResp && !stateResp.isPlaying) {
            log('Resuming playback before recording...', 'info');
            try {
                await sendMessageWithRetry(tab.id, { action: 'start_playback' }, 3, 1000);
                await new Promise(r => setTimeout(r, 500));
            } catch (e) {
                log('Could not resume playback: ' + e.message, 'warn');
            }
        }

        log('Rewinding track to the start...', 'info');
        try {
            await sendMessageWithRetry(tab.id, { action: 'seek_to_start' }, 3, 500);
        } catch (e) {
            log('Could not rewind track: ' + e.message, 'warn');
        }

        log('Refreshing now playing info...', 'info');
        try {
            const refreshedTrack = await sendMessageWithRetry(tab.id, { action: 'get_track_info' }, 3, 800);
            if (refreshedTrack && refreshedTrack.track && refreshedTrack.track.name) {
                trackInfo = refreshedTrack.track;
                updateTrackUI(trackInfo);
                log('Now playing: ' + trackInfo.name + ' - ' + trackInfo.artists, 'info');
            }
        } catch (e) {
            log('Could not refresh track info: ' + e.message, 'warn');
        }

        await captureFromTab(tab);
    } catch (error) {
        log(`Error: ${error.message}`, 'error');
        if (stream) {
            stream.getTracks().forEach(t => t.stop());
            stream = null;
        }
    }
}

async function stopCaptureSession() {
    captureLoopActive = false; autoRecord = true;
    stopPositionMonitor();
    await pauseSpotify();
    await stopRecording(true);
}

async function startCaptureSession() {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
        log('Not connected to server', 'error');
        return;
    }
    if (isRecording) {
        log('Already recording', 'warn');
        return;
    }

    captureLoopActive = true;
    autoRecord = false;
    pendingAutoAdvance = false;
    currentTrackIndex = 0;
    playlistTracks = [];
    expectedTrackName = '';
    stopEtaLabel();

    let startedSuccessfully = false;
    try {
        const tab = await findSpotifyTab();
        if (!tab) {
            log('No Spotify tab found. Open Spotify in Chrome and play music first.', 'error');
            captureLoopActive = false; autoRecord = true;
            return;
        }

        const contentScriptReady = await verifyContentScript(tab.id);
        if (!contentScriptReady) {
            log('Content script not responding on Spotify tab. Try refreshing the Spotify page.', 'error');
            captureLoopActive = false; autoRecord = true;
            return;
        }

        try {
            await sendMessageWithRetry(tab.id, { action: 'start_playback_watch' });
        } catch (e) {
            log(`Could not start playback watch: ${e.message}`, 'warn');
        }

        let initialTrack = {};
        try {
            const trackResp = await sendMessageWithRetry(tab.id, { action: 'get_track_info' }, 3, 1000);
            if (trackResp && trackResp.track && isValidTrackName(trackResp.track.name)) {
                initialTrack = trackResp.track;
                log('Got initial track info: ' + initialTrack.name, 'info');
            }
        } catch (e) {
            log('Could not get initial track info: ' + e.message, 'warn');
        }

        log('Setting up audio capture before playback...', 'info');
        spotifyTabId = tab.id;
        try {
            const result = await setupAudioStream(tab);
            preparedStream = result.stream;
            preparedMediaRecorder = result.mediaRecorder;
        } catch (err) {
            log('Failed to set up audio capture: ' + err.message, 'error');
            captureLoopActive = false; autoRecord = true;
            return;
        }

        log('Starting playback for the playlist...', 'info');
        const playStarted = await startPlaybackWithRetry(tab.id);
        if (!playStarted) {
            log('Could not start playback. Make sure Spotify is playing a track and try again.', 'error');
            captureLoopActive = false; autoRecord = true;
            return;
        }

        log('Rewinding track to the start...', 'info');
        try {
            await sendMessageWithRetry(tab.id, { action: 'seek_to_start' }, 3, 500);
        } catch (e) {
            log('Could not rewind track: ' + e.message, 'warn');
        }

        log('Refreshing now playing info...', 'info');
        try {
            const refreshedTrack = await sendMessageWithRetry(tab.id, { action: 'get_track_info' }, 3, 800);
            if (refreshedTrack && refreshedTrack.track && refreshedTrack.track.name) {
                trackInfo = refreshedTrack.track;
                updateTrackUI(trackInfo);
                log('Now playing: ' + trackInfo.name + ' - ' + trackInfo.artists, 'info');
            }
        } catch (e) {
            log('Could not refresh track info: ' + e.message, 'warn');
        }

        if (initialTrack.name) {
            trackInfo = initialTrack;
            expectedTrackName = initialTrack.name;
            updateTrackUI(initialTrack);
            log('Recording track: ' + initialTrack.name, 'info');

            log('Waiting for playback to actually start...', 'info');
            let playConfirmed = false;
            for (let i = 0; i < 10; i++) {
                await new Promise(r => setTimeout(r, 500));
                try {
                    const state = await sendMessageWithRetry(tab.id, { action: 'get_playback_state' }, 2, 500);
                    if (state && state.isPlaying) {
                        playConfirmed = true;
                        break;
                    }
                } catch (e) {
                }
            }
            if (!playConfirmed) {
                log('Playback did not confirm, starting recording anyway', 'warn');
            }

            stream = preparedStream;
            mediaRecorder = preparedMediaRecorder;
            preparedStream = null;

            const startPayload = JSON.stringify({
                type: 'start',
                track: trackInfo
            });
            ws.send(startPayload);

            mediaRecorder.start(250);
            startPositionMonitor();
            isRecording = true;
            els.btnStart.disabled = true;
            els.btnStop.disabled = false;
            updateStatus('recording', 'Recording');
            log('Recording started', 'info');
            startedSuccessfully = true;
        } else {
            log('Waiting for track to start playing...', 'info');
            const resp = await waitForTrackPlaying(tab.id, TRACK_WAIT_TIMEOUT);
            if (!resp || !resp.track || !resp.track.name) {
                log('No track started playing. Make sure the playlist is playable and try again.', 'error');
                captureLoopActive = false; autoRecord = true;
                return;
            }

            trackInfo = resp.track;
            expectedTrackName = resp.track.name;
            updateTrackUI(resp.track);
            log('Recording track: ' + resp.track.name, 'info');

            stream = preparedStream;
            mediaRecorder = preparedMediaRecorder;
            preparedStream = null;

            const startPayload = JSON.stringify({
                type: 'start',
                track: trackInfo
            });
            ws.send(startPayload);

            mediaRecorder.start(250);
            startPositionMonitor();
            isRecording = true;
            els.btnStart.disabled = true;
            els.btnStop.disabled = false;
            updateStatus('recording', 'Recording');
            log('Recording started', 'info');
            startedSuccessfully = true;
        }
    } catch (error) {
        log('Start error: ' + error.message, 'error');
        captureLoopActive = false; autoRecord = true;
    } finally {
        if (!startedSuccessfully) {
            if (preparedStream) {
                preparedStream.getTracks().forEach(t => t.stop());
                preparedStream = null;
            }
            if (stream) {
                stream.getTracks().forEach(t => t.stop());
                stream = null;
            }
            mediaRecorder = null;
        }
    }
}

async function startPlaybackWithRetry(tabId, maxAttempts = 5, delayMs = 1000) {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
            const response = await sendMessageWithRetry(tabId, { action: 'start_playback' }, 3, 500);
            if (response && response.status === 'playing') {
                log('Playback started successfully', 'info');
                return true;
            }
            if (response && response.status === 'no_play_button') {
                log(`Play button not found (attempt ${attempt}/${maxAttempts}), retrying...`, 'warn');
            } else {
                log(`Playback start returned: ${response?.status || 'no response'} (attempt ${attempt}/${maxAttempts})`, 'warn');
            }
        } catch (e) {
            log(`Playback attempt ${attempt}/${maxAttempts} failed: ${e.message}`, 'warn');
        }
        if (attempt < maxAttempts) {
            await new Promise(r => setTimeout(r, delayMs));
        }
    }
    log('Could not start playback after multiple attempts', 'error');
    return false;
}

async function startPlayback(tabId) {
    try {
        const response = await sendMessageWithRetry(tabId, { action: 'start_playback' }, 5, 1000);
        if (response && response.status === 'playing') {
            log('Playback started successfully', 'info');
            return true;
        } else if (response && response.status === 'no_play_button') {
            log('No play button found on page', 'warn');
            return false;
        } else {
            log('Playback start returned unexpected response', 'warn');
            return false;
        }
    } catch (e) {
        log(`Could not start playback: ${e.message}`, 'error');
        return false;
    }
}

async function verifyContentScript(tabId) {
    for (let i = 0; i < 8; i++) {
        try {
            const response = await sendMessageWithRetry(tabId, { action: 'get_track_info' }, 3, 1000);
            if (response && response.track) {
                return true;
            }
        } catch (e) {
            log(`Content script check ${i + 1}/8: not ready yet`, 'warn');
            await new Promise(resolve => setTimeout(resolve, 3000));
        }
    }
    return false;
}

function sendMessageWithRetry(tabId, message, maxRetries = 12, delayMs = 1500) {
    return new Promise((resolve, reject) => {
        let attempt = 0;

        function trySend() {
            let settled = false;
            chrome.tabs.sendMessage(tabId, message, (response) => {
                if (settled) return;
                settled = true;
                if (chrome.runtime.lastError) {
                    const err = chrome.runtime.lastError.message;
                    if (attempt < maxRetries - 1) {
                        log(`Message failed (attempt ${attempt + 1}/${maxRetries}): ${err}, retrying in ${delayMs / 1000}s...`, 'warn');
                        attempt++;
                        setTimeout(trySend, delayMs);
                    } else {
                        reject(new Error(err));
                    }
                } else {
                    resolve(response);
                }
            });

            setTimeout(() => {
                if (!settled) {
                    settled = true;
                    if (attempt < maxRetries - 1) {
                        log(`Message timed out (attempt ${attempt + 1}/${maxRetries}), retrying in ${delayMs / 1000}s...`, 'warn');
                        attempt++;
                        setTimeout(trySend, delayMs);
                    } else {
                        reject(new Error('No response from content script'));
                    }
                }
            }, delayMs + 500);
        }

        trySend();
    });
}

async function setupAudioStream(tab) {
    const maxRetries = 3;
    let streamId = null;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
        try {
            streamId = await new Promise((resolve, reject) => {
                chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }, (id) => {
                    if (chrome.runtime.lastError) {
                        reject(new Error(chrome.runtime.lastError.message));
                    } else if (!id) {
                        reject(new Error('No stream ID returned'));
                    } else {
                        resolve(id);
                    }
                });
            });
            break;
        } catch (err) {
            if (err.message.includes('Cannot capture a tab with an active stream') && attempt < maxRetries - 1) {
                log(`Capture busy, retrying in ${1000 * (attempt + 1)}s...`, 'warn');
                await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
            } else {
                throw err;
            }
        }
    }

    const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
            mandatory: {
                chromeMediaSource: 'tab',
                chromeMediaSourceId: streamId
            }
        },
        video: false
    });

    const mediaRecorder = new MediaRecorder(stream, {
        mimeType: 'audio/webm;codecs=opus',
        audioBitsPerSecond: 128000
    });

    bytesReceived = 0;
    mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0 && ws && ws.readyState === WebSocket.OPEN) {
            event.data.arrayBuffer().then(buffer => {
                const view = new Uint8Array(buffer);
                ws.send(view);
                bytesReceived += view.byteLength;
                els.bytesReceived.textContent = formatBytes(bytesReceived);
            }).catch(err => log(`Send error: ${err.message}`, 'error'));
        }
    };

    mediaRecorder.onerror = (event) => {
        log(`MediaRecorder error: ${event.error?.message || 'unknown'}`, 'error');
    };

    return { stream, mediaRecorder };
}

async function captureFromTab(tab, knownTrack) {
    spotifyTabId = tab.id;

    const tabUrl = tab.url || '';
    if (!tabUrl.includes('open.spotify.com')) {
        log(`Spotify tab URL doesn't match expected pattern: ${tabUrl}. Waiting for Spotify to load...`, 'warn');
        let waited = 0;
        while (waited < 15000) {
            await new Promise(resolve => setTimeout(resolve, 1000));
            waited += 1000;
            try {
                const updatedTab = await chrome.tabs.get(tab.id);
                if (updatedTab.url && updatedTab.url.includes('open.spotify.com')) {
                    log('Spotify tab loaded successfully', 'info');
                    break;
                }
            } catch (e) {
                // Tab might have been closed, continue waiting
            }
        }
    }

    log('Verifying content script is loaded...', 'info');
    let contentScriptReady = false;
    for (let i = 0; i < 5; i++) {
        try {
            const response = await sendMessageWithRetry(tab.id, { action: 'get_track_info' }, 3, 1000);
            if (response && response.track) {
                contentScriptReady = true;
                break;
            }
        } catch (e) {
            log(`Content script check ${i + 1}/5: not ready yet`, 'warn');
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
    }

    if (!contentScriptReady) {
        log('Content script not responding. Make sure you are on a Spotify web player page.', 'error');
        log('Try refreshing the Spotify page and then clicking Start again.', 'warn');
        return;
    }

    log('Content script is ready. Starting playback watch...', 'info');

    try {
        await sendMessageWithRetry(tab.id, { action: 'start_playback_watch' });
    } catch (e) {
        log(`Could not start playback watch: ${e.message}`, 'warn');
    }

    log('Waiting for track info from Spotify...', 'info');
    
let track = knownTrack || {};
    if (!track.name) {
        for (let i = 0; i < 20; i++) {
            track = trackInfo;
            if (track.name) break;
            await new Promise(resolve => setTimeout(resolve, 500));
        }
    }

    if (!track.name) {
        try {
            const response = await sendMessageWithRetry(tab.id, { action: 'get_track_info' });
            if (response && response.track && response.track.name) {
                track = response.track;
                trackInfo = track;
            }
        } catch (e) {
            log('Track info unavailable', 'warn');
        }
    }

    trackInfo = track;
    expectedTrackName = track.name || '';
    updateTrackUI(track);

    log('Requesting audio capture from Spotify tab...', 'info');

    const { stream: newStream, mediaRecorder: newMediaRecorder } = await setupAudioStream(tab);
    stream = newStream;
    mediaRecorder = newMediaRecorder;

    const startPayload = JSON.stringify({
        type: 'start',
        track: trackInfo
    });
    ws.send(startPayload);

    mediaRecorder.start(250);
    startPositionMonitor();
    isRecording = true;
    els.btnStart.disabled = true;
    els.btnStop.disabled = false;
    updateStatus('recording', 'Recording');
    log('Recording started', 'info');
}

let stopResolve = null;

function stopRecording(cancel = false) {
    stopPositionMonitor();
    return new Promise((resolve) => {
        stopResolve = resolve;
        if (mediaRecorder && mediaRecorder.state !== 'inactive') {
            mediaRecorder.onstop = () => {
                if (stream) {
                    stream.getTracks().forEach(t => t.stop());
                    stream = null;
                }
                isRecording = false;
                els.btnStart.disabled = false;
                els.btnStop.disabled = true;
                updateStatus('idle', 'Stopped');
                log('Recording stopped', 'info');
                if (ws && ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({ type: 'stop', cancel: cancel }));
                } else {
                    pendingStopMessage = true;
                }
                if (stopResolve) {
                    stopResolve();
                    stopResolve = null;
                }
            };
            mediaRecorder.stop();
        } else {
            if (stream) {
                stream.getTracks().forEach(t => t.stop());
                stream = null;
            }
            isRecording = false;
            els.btnStart.disabled = false;
            els.btnStop.disabled = true;
            updateStatus('idle', 'Stopped');
            log('Recording stopped', 'info');
            if (stopResolve) {
                stopResolve();
                stopResolve = null;
            }
        }
    });
}

els.btnStart.addEventListener('click', startCaptureSession);
els.btnStop.addEventListener('click', stopCaptureSession);

function startCountdown(button, seconds, actionName, callback) {
    if (!button) return;
    let remaining = seconds;
    button.disabled = true;
    const originalText = button.textContent;
    button.textContent = `${actionName} in ${remaining}...`;

    const interval = setInterval(() => {
        remaining--;
        if (remaining > 0) {
            button.textContent = `${actionName} in ${remaining}...`;
        } else {
            clearInterval(interval);
            button.disabled = false;
            button.textContent = originalText;
            if (callback) callback();
        }
    }, 1000);
}

let spotifyReadyPromise = null;

function ensureSpotifyReady(tabId) {
    if (!spotifyReadyPromise) {
        spotifyReadyPromise = (async () => {
            log('Waiting for Spotify page to load...', 'info');
            const tab = await waitForTabReady(tabId, 15000);
            if (!tab) {
                log('Spotify tab did not finish loading', 'warn');
                return false;
            }
            log('Waiting for Spotify content script to be ready...', 'info');
            const ready = await verifyContentScript(tabId);
            if (ready) {
                log('Spotify content script is ready', 'info');
            } else {
                log('Content script not responding after reload', 'warn');
            }
            return ready;
        })();
    }
    return spotifyReadyPromise;
}

async function doRefreshTrack(tabId) {
    const ready = await ensureSpotifyReady(tabId);
    if (!ready) {
        log('Spotify is not ready. Try reloading the page.', 'error');
        return;
    }

    for (let attempt = 1; attempt <= 6; attempt++) {
        let response = await sendMessageWithRetry(tabId, { action: 'get_track_info' }, 3, 800);
        log(`get_track_info (attempt ${attempt}/6): ${JSON.stringify(response?.track || {})}`, 'info');

        if (response && response.track && response.track.name) {
            trackInfo = response.track;
            els.trackName.textContent = trackInfo.name || 'Unknown';
            els.trackArtist.textContent = trackInfo.artists || 'Unknown';
            if (trackInfo.cover_url) {
                els.trackArt.style.backgroundImage = `url(${trackInfo.cover_url})`;
            }
            log(`Track: ${trackInfo.name} - ${trackInfo.artists}`, 'info');
            return;
        }

        if (attempt < 6) {
            log('Track info not ready yet, retrying in 2s...', 'warn');
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
    }

    log('No track info available after 6 attempts. Make sure Spotify is playing a track.', 'warn');
}

function initAutoReload() {
    if (!els.btnReloadSpotify) return;
    startCountdown(els.btnReloadSpotify, 2, 'Reloading Spotify', async () => {
        try {
            const tab = await findSpotifyTab();
            if (!tab) {
                log('No Spotify tab found', 'warn');
                return;
            }
            spotifyReadyPromise = null;
            log('Reloading Spotify page to inject content script...', 'info');
            await chrome.tabs.reload(tab.id);
            await new Promise(resolve => setTimeout(resolve, 3000));
            const ready = await ensureSpotifyReady(tab.id);
            if (ready) {
                log('Auto-refreshing track after reload...', 'info');
                await doRefreshTrack(tab.id);
            }
        } catch (e) {
            log('Failed to auto-reload Spotify: ' + e.message, 'error');
        }
    });
}

els.btnRefreshTrack.addEventListener('click', () => {
    startCountdown(els.btnRefreshTrack, 2, 'Refreshing Track', async () => {
        try {
            const tab = await findSpotifyTab();
            if (!tab) {
                log('No Spotify tab found', 'warn');
                return;
            }
            await doRefreshTrack(tab.id);
        } catch (e) {
            log(`Failed to refresh track: ${e.message}`, 'error');
        }
    });
});

els.btnReloadSpotify.addEventListener('click', async () => {
    startCountdown(els.btnReloadSpotify, 2, 'Reloading Spotify', async () => {
        try {
            const tab = await findSpotifyTab();
            if (!tab) {
                log('No Spotify tab found', 'warn');
                return;
            }
            spotifyReadyPromise = null;
            log('Reloading Spotify page to inject content script...', 'info');
            await chrome.tabs.reload(tab.id);
            await new Promise(resolve => setTimeout(resolve, 2000));
            await ensureSpotifyReady(tab.id);
        } catch (e) {
            log(`Failed to reload Spotify page: ${e.message}`, 'error');
        }
    });
});

const port = chrome.runtime.connect({ name: 'capture-page' });
port.onMessage.addListener((message) => {
    console.log('[capture] Received via port:', message.action, message.track || '');
    if (message.action === 'playback_started') {
        const newTrack = message.track || {};
        const newName = newTrack.name || '';
        const newArtist = newTrack.artists || '';
        
        if (!isValidTrackName(newName)) {
            return;
        }
        
        const currentName = trackInfo.name || '';
        const currentArtist = trackInfo.artists || '';
        
        trackInfo = newTrack;
        els.trackName.textContent = newName || 'Unknown';
        els.trackArtist.textContent = newArtist || 'Unknown';
        if (newTrack.cover_url) {
            els.trackArt.style.backgroundImage = `url(${newTrack.cover_url})`;
        }
        
        if (autoRecord && ws && ws.readyState === WebSocket.OPEN && !captureLoopActive) {
            const hasNewTrack = !!(newName || newArtist);
            const trackChanged = isRecording && hasNewTrack && (newName !== currentName || newArtist !== currentArtist);
            
            if (trackChanged) {
                log(`Track changed: ${currentName || 'unknown'} -> ${newName || 'unknown'}`, 'info');
                log('Pausing Spotify to allow server to finalize recording...', 'info');
                sendMessageWithRetry(spotifyTabId, { action: 'pause_playback' }, 3, 1000).then(() => {
                    return new Promise(resolve => setTimeout(resolve, 300));
                }).then(() => {
                    stopRecording().then(() => {
                        return sendMessageWithRetry(spotifyTabId, { action: 'start_playback' }, 3, 1000);
                    }).then(() => {
                        return new Promise(resolve => setTimeout(resolve, 300));
                    }).then(() => {
                        isTransitioning = true;
                        setTimeout(() => {
                            isTransitioning = false;
                            if (autoRecord && !isRecording && hasNewTrack) {
                                startRecording().catch(e => {
                                    log(`Auto-record failed: ${e.message}`, 'error');
                                });
                            }
                        }, 300);
                    }).catch(e => {
                        log('Could not resume playback, starting recording anyway', 'warn');
                        isTransitioning = true;
                        setTimeout(() => {
                            isTransitioning = false;
                            if (autoRecord && !isRecording && hasNewTrack) {
                                startRecording().catch(e => {
                                    log(`Auto-record failed: ${e.message}`, 'error');
                                });
                            }
                        }, 300);
                    });
                }).catch(e => {
                    log('Could not pause Spotify, stopping recording anyway', 'warn');
                    stopRecording().then(() => {
                        return sendMessageWithRetry(spotifyTabId, { action: 'start_playback' }, 3, 1000);
                    }).then(() => {
                        return new Promise(resolve => setTimeout(resolve, 300));
                    }).then(() => {
                        isTransitioning = true;
                        setTimeout(() => {
                            isTransitioning = false;
                            if (autoRecord && !isRecording && hasNewTrack) {
                                startRecording().catch(e => {
                                    log(`Auto-record failed: ${e.message}`, 'error');
                                });
                            }
                        }, 300);
                    }).catch(e => {
                        log('Track change stop failed: ' + e.message, 'error');
                        isTransitioning = false;
                    });
                });
            } else if (!isRecording && !isTransitioning && hasNewTrack) {
                log(`Auto-starting: ${newName}`, 'info');
                startRecording().catch(e => {
                    log(`Auto-record failed: ${e.message}`, 'error');
                });
            } else if (pendingStartAfterOpen && hasNewTrack) {
                log(`Starting capture after opening Spotify: ${newName}`, 'info');
                pendingStartAfterOpen = false;
                startRecording().catch(e => {
                    log(`Auto-record failed: ${e.message}`, 'error');
                });
            }
        }
    } else if (message.action === 'playback_ended') {
        log('Playback ended, stopping recording and pausing track...', 'info');
        if (isRecording) {
            stopRecording().then(() => {
                sendMessageWithRetry(spotifyTabId, { action: 'pause_playback' }, 3, 1000).then(() => {
                    log('Track paused after playback ended', 'info');
                }).catch(e => {
                    log(`Could not pause track after playback ended: ${e.message}`, 'warn');
                });
                if (captureLoopActive) {
                    advanceToNextTrack();
                }
            }).catch(e => {
                log(`Stop recording on playback end failed: ${e.message}`, 'error');
            });
        } else {
            sendMessageWithRetry(spotifyTabId, { action: 'pause_playback' }, 3, 1000).then(() => {
                log('Track paused after playback ended', 'info');
            }).catch(e => {
                log(`Could not pause track after playback ended: ${e.message}`, 'warn');
            });
        }
    }
});

function appendSongListItem(track) {
    if (!track) return;
    const item = document.createElement('div');
    item.className = 'song-list-item';
    const num = document.createElement('span');
    num.className = 'track-num';
    const count = els.songList.children.length + 1;
    num.textContent = count;
    const name = document.createElement('span');
    name.className = 'track-name';
    name.textContent = track.name || 'Unknown';
    const artist = document.createElement('span');
    artist.className = 'track-artist';
    artist.textContent = track.artists || 'Unknown';
    const duration = document.createElement('span');
    duration.className = 'track-duration';
    duration.textContent = track.duration_ms ? formatTime(track.duration_ms) : '';
    item.appendChild(num);
    item.appendChild(name);
    item.appendChild(artist);
    item.appendChild(duration);
    els.songList.appendChild(item);
}

chrome.runtime.onMessage.addListener((message) => {
    console.log('[capture] Received via onMessage:', message.action, message.track || '');
});

connectWebSocket();
initAutoReload();
log('Ready. Load a playlist and play music.', 'info');
log('Auto-record is ON by default.', 'info');

window.addEventListener('message', (event) => {
    if (!event.origin.includes('spotify.com')) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    
    if (data.type === 'ready') {
        log('Spotify embed ready', 'info');
    } else if (data.type === 'playback_update' || data.type === 'track_update') {
        const track = data.track || data.data?.track || {};
        const name = track.name || track.track_name || '';
        const artist = track.artist_name || track.artist || '';
        if (name) {
            trackInfo = {
                name: name,
                artists: artist,
                album: track.album_name || track.album || '',
                cover_url: track.image_url || track.cover_url || '',
                duration_ms: track.duration_ms || 0,
                is_playing: true
            };
            els.trackName.textContent = name;
            els.trackArtist.textContent = artist;
            if (trackInfo.cover_url) {
                els.trackArt.style.backgroundImage = `url(${trackInfo.cover_url})`;
            }
        }
    }
});

els.btnGetTrackList.addEventListener('click', async () => {
    const url = els.playlistUrl.value.trim();
    if (!url) {
        log('Please enter a Spotify URL first', 'warn');
        return;
    }
    try {
        log('Loading playlist in Spotify tab...', 'info');
        const tab = await loadPlaylistInSpotifyTab();
        if (!tab) {
            log('Could not load playlist in Spotify tab', 'error');
            return;
        }

        log('Waiting for playlist tracks to load...', 'info');
        let tracks = [];
        for (let i = 0; i < 30; i++) {
            try {
                const resp = await sendMessageWithRetry(tab.id, { action: 'get_playlist_tracks' }, 3, 1000);
                if (resp && resp.tracks && resp.tracks.length > 0) {
                    tracks = resp.tracks;
                    break;
                }
            } catch (e) {
                // keep waiting
            }
            await new Promise(resolve => setTimeout(resolve, 1000));
        }

        if (tracks.length === 0) {
            log('No tracks found. Make sure the playlist is loaded in Spotify and try again.', 'warn');
            return;
        }

        displaySongList(tracks);
        log(`Found ${tracks.length} tracks`, 'info');
    } catch (e) {
        log(`Error fetching track list: ${e.message}`, 'error');
    }
});

window.addEventListener('error', (event) => {
    log(`Global error: ${event.message} at ${event.filename}:${event.lineno}`, 'error');
});

window.addEventListener('unhandledrejection', (event) => {
    log(`Unhandled rejection: ${event.reason}`, 'error');
});

(function showTipModal() {
    if (sessionStorage.getItem('tipModalShown')) return;
    const modal = document.getElementById('tipModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    sessionStorage.setItem('tipModalShown', 'true');
})();

document.getElementById('btnDismissTip')?.addEventListener('click', () => {
    document.getElementById('tipModal')?.classList.add('hidden');
});

document.getElementById('btnHelp')?.addEventListener('click', () => {
    document.getElementById('helpModal')?.classList.remove('hidden');
});

document.getElementById('btnDismissHelp')?.addEventListener('click', () => {
    document.getElementById('helpModal')?.classList.add('hidden');
});

document.getElementById('helpModal')?.addEventListener('click', (e) => {
    if (e.target === document.getElementById('helpModal')) {
        document.getElementById('helpModal')?.classList.add('hidden');
    }
});
