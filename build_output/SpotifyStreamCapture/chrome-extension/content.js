chrome.runtime.onMessage.addListener(async (message, sender, sendResponse) => {
    if (message.action === 'get_track_info') {
        try {
            const track = getTrackInfo();
            sendResponse({ track: track });
        } catch (e) {
            sendResponse({ track: {} });
        }
    } else if (message.action === 'get_playlist_tracks') {
        try {
            sendResponse({ tracks: getPlaylistTracks() });
        } catch (e) {
            sendResponse({ tracks: [] });
        }
    } else if (message.action === 'start_playback_watch') {
        try {
            startPlaybackWatch();
            sendResponse({ status: 'watching' });
        } catch (e) {
            sendResponse({ status: 'error', error: e.message });
        }
    } else if (message.action === 'start_playback') {
        try {
            const isPlaying = checkIfPlaying();
            if (isPlaying) {
                sendResponse({ status: 'playing' });
            } else {
                const playBtn = document.querySelector('[data-testid="control-button-playpause"]') ||
                                document.querySelector('[aria-label*="Play"]') ||
                                document.querySelector('[aria-label*="play"]') ||
                                document.querySelector('[data-testid="play-pause-button"]');
                if (playBtn) {
                    playBtn.click();
                    setTimeout(() => {
                        const nowPlaying = checkIfPlaying();
                        if (!nowPlaying) {
                            playBtn.click();
                            setTimeout(() => {
                                const retryPlaying = checkIfPlaying();
                                if (!retryPlaying) {
                                    console.warn('[content] Playback did not start after play button clicks');
                                }
                            }, 500);
                        }
                    }, 300);
                    sendResponse({ status: 'playing' });
                } else {
                    sendResponse({ status: 'no_play_button' });
                }
            }
        } catch (e) {
            sendResponse({ status: 'error', error: e.message });
        }
    } else if (message.action === 'pause_playback') {
        try {
            const isPlaying = checkIfPlaying();
            if (!isPlaying) {
                sendResponse({ status: 'paused' });
            } else {
                const pauseBtn = document.querySelector('[data-testid="control-button-playpause"]') ||
                                 document.querySelector('[aria-label*="Pause"]') ||
                                 document.querySelector('[aria-label*="pause"]') ||
                                 document.querySelector('[data-testid="play-pause-button"]');
                if (pauseBtn) {
                    pauseBtn.click();
                    sendResponse({ status: 'paused' });
                } else {
                    sendResponse({ status: 'no_pause_button' });
                }
            }
        } catch (e) {
            sendResponse({ status: 'error', error: e.message });
        }
    } else if (message.action === 'get_playback_state') {
        try {
            const isPlaying = checkIfPlaying();
            const track = getTrackInfo();
            sendResponse({ isPlaying: isPlaying, track: track });
        } catch (e) {
            sendResponse({ isPlaying: false, track: {} });
        }
    } else if (message.action === 'get_playback_position') {
        try {
            const track = getTrackInfo();
            const positionInfo = getPlaybackPosition();
            sendResponse({
                isPlaying: track.is_playing,
                position_ms: positionInfo.position_ms,
                duration_ms: track.duration_ms || positionInfo.duration_ms,
                track: track
            });
        } catch (e) {
            sendResponse({ isPlaying: false, position_ms: 0, duration_ms: 0, track: {} });
        }
    } else if (message.action === 'next_track') {
        try {
            const nextBtn = document.querySelector('[data-testid="control-button-skipforward"]') ||
                            document.querySelector('[aria-label*="Next"]') ||
                            document.querySelector('[aria-label*="Skip"]') ||
                            document.querySelector('[data-testid="control-button-next"]') ||
                            document.querySelector('button[title*="Next"]');
            if (nextBtn) {
                nextBtn.click();
                sendResponse({ status: 'success' });
            } else {
                sendResponse({ status: 'no_next_button' });
            }
        } catch (e) {
            sendResponse({ status: 'error', error: e.message });
        }
    } else if (message.action === 'seek_to_start') {
        try {
            const slider = document.querySelector('[data-testid="playback-progressbar"]') ||
                           document.querySelector('[data-testid="progress-bar"]') ||
                           document.querySelector('[role="slider"][aria-valuenow]');
            if (slider) {
                try {
                    const rect = slider.getBoundingClientRect();
                    const clickX = rect.left + 1;
                    const clickY = rect.top + rect.height / 2;
                    const clickEvent = new MouseEvent('mousedown', {
                        bubbles: true,
                        cancelable: true,
                        clientX: clickX,
                        clientY: clickY
                    });
                    slider.dispatchEvent(clickEvent);
                    
                    setTimeout(() => {
                        const upEvent = new MouseEvent('mouseup', {
                            bubbles: true,
                            cancelable: true,
                            clientX: clickX,
                            clientY: clickY
                        });
                        slider.dispatchEvent(upEvent);
                    }, 50);
                } catch (e) {
                    slider.setAttribute('aria-valuenow', '0');
                    slider.value = '0';
                    slider.dispatchEvent(new Event('input', { bubbles: true }));
                    slider.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }
            sendResponse({ status: 'success' });
        } catch (e) {
            sendResponse({ status: 'error', error: e.message });
        }
    }
    return true;
});

function sendPlaybackStarted(track) {
    if (!track.name) return;
    try {
        chrome.runtime.sendMessage({
            action: 'playback_started',
            track: track
        });
    } catch (e) {
        console.error('[content] Send error:', e.message);
    }
}

(function init() {
    setTimeout(() => {
        try {
            startPlaybackWatch();
            const track = getTrackInfo();
            if (track.name) {
                sendPlaybackStarted(track);
            }
        } catch (e) {
            console.error('[content] Init error:', e);
        }
    }, 1500);
})();

document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        try {
            const track = getTrackInfo();
            if (track.name) {
                sendPlaybackStarted(track);
            }
        } catch (err) {
            console.error('[content] Keydown error:', err);
        }
    }
});

let lastTrackName = '';
let lastArtistName = '';
let playbackObserver = null;
let lastCheckTime = 0;
let lastPlaybackState = false;

function startPlaybackWatch() {
    if (playbackObserver) {
        try {
            playbackObserver.disconnect();
        } catch (e) {}
        playbackObserver = null;
    }

    const target = document.querySelector('[data-testid="now-playing-widget"]') ||
                   document.querySelector('.e-2ua-now-playing-widget') ||
                   document.querySelector('[data-testid="main-view-container"]') ||
                   document.querySelector('[data-testid="root"]') ||
                   document.body;

    if (!target) return;

    playbackObserver = new MutationObserver(() => {
        try {
            const now = Date.now();
            if (now - lastCheckTime < 500) return;
            lastCheckTime = now;

            const track = getTrackInfo();
            const currentName = track.name || '';
            const currentArtist = track.artists || '';

            if ((currentName && currentName !== lastTrackName) || (currentArtist && currentArtist !== lastArtistName)) {
                lastTrackName = currentName;
                lastArtistName = currentArtist;
                console.log('[content] Track changed:', currentName, '-', currentArtist);
                sendPlaybackStarted(track);
            }
        } catch (e) {
            console.error('[content] Observer error:', e);
        }
    });

    playbackObserver.observe(target, {
        childList: true,
        subtree: true,
        characterData: true
    });

    setInterval(() => {
        try {
            const isPlaying = checkIfPlaying();
            if (lastPlaybackState && !isPlaying) {
                console.log('[content] Playback ended');
                try {
                    chrome.runtime.sendMessage({
                        action: 'playback_ended'
                    });
                } catch (e) {
                    console.error('[content] Send playback_ended error:', e.message);
                }
            }
            lastPlaybackState = isPlaying;
        } catch (e) {}
    }, 1000);
}

function checkIfPlaying() {
    try {
        const playPauseBtn = document.querySelector('[data-testid="control-button-playpause"]') ||
                            document.querySelector('[aria-label*="Pause"]') ||
                            document.querySelector('[aria-label*="pause"]') ||
                            document.querySelector('[data-testid="play-pause-button"]');
        if (playPauseBtn) {
            const label = (playPauseBtn.getAttribute('aria-label') || '').toLowerCase();
            if (label.includes('pause')) {
                return true;
            }
        }

        const progressBar = document.querySelector('[data-testid="playback-progressbar"]') ||
                            document.querySelector('[data-testid="progress-bar"]');
        if (progressBar) {
            const value = progressBar.getAttribute('aria-valuenow');
            if (value && parseFloat(value) > 0) {
                return true;
            }
        }

        const elapsed = document.querySelector('[data-testid="playback-position"]') ||
                        document.querySelector('[data-testid="playback-time-elapsed"]');
        if (elapsed && elapsed.textContent && elapsed.textContent.trim() !== '0:00') {
            return true;
        }

        return false;
    } catch (e) {
        return false;
    }
}

function getTrackInfo() {
    const track = {
        name: '',
        artists: '',
        album: '',
        duration_ms: 0,
        cover_url: '',
        is_playing: checkIfPlaying()
    };

    const titleSelectors = [
        '[data-testid="track-name"]',
        '[data-testid="context-item-info-title"]',
        '[data-testid="now-playing-widget"] [data-testid="context-item-info-title"]',
        '[data-testid="entity-now-playing-marquee"] span',
        '[data-testid="title"] span',
        'h1[data-testid="entity-title"]',
        '.track-name',
        'span[data-testid="track-name"]',
        '[role="heading"][aria-level="2"]',
        '[role="heading"][aria-level="3"]',
        '[data-testid="track-name-main"]',
        '[data-testid="track-title"]',
        '.track-title',
        'h1 .track-name',
        'h2 .track-name',
        '[data-testid="trackTitle"]',
        '.track__title',
        '[data-encore-id="trackName"]',
        '[data-testid="trackName"]'
    ];

    for (const selector of titleSelectors) {
        try {
            const el = document.querySelector(selector);
            if (el && el.textContent.trim()) {
                track.name = el.textContent.trim();
                console.log('[content] Found title via:', selector, track.name);
                break;
            }
        } catch (e) {
            continue;
        }
    }

    const artistSelectors = [
        '[data-testid="artist-name"]',
        '[data-testid="context-item-info-artist"]',
        '[data-testid="now-playing-widget"] [data-testid="context-item-info-artist"]',
        '[data-testid="entity-now-playing-marquee"] a',
        '[data-testid="subtitle"] span',
        'a[href*="/artist/"] span',
        '.track-info__artists a',
        'span[data-testid="artist-name"]',
        '[data-testid="context-item-info-subtitle"]',
        '[data-testid="track-artist"]',
        '.track-artist',
        '[data-testid="artist-name-main"]',
        '[data-encore-id="artistName"]',
        '[data-testid="artistName"]'
    ];

    for (const selector of artistSelectors) {
        try {
            const el = document.querySelector(selector);
            if (el && el.textContent.trim()) {
                track.artists = el.textContent.trim();
                console.log('[content] Found artist via:', selector, track.artists);
                break;
            }
        } catch (e) {
            continue;
        }
    }

    if (!track.name || !track.artists) {
        try {
            const marquee = document.querySelector('[data-testid="entity-now-playing-marquee"]');
            if (marquee) {
                const text = marquee.innerText || marquee.textContent || '';
                const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
                if (lines.length >= 2 && !track.name) track.name = lines[0];
                if (lines.length >= 2 && !track.artists) track.artists = lines.slice(1).join(', ');
                if (track.name) console.log('[content] Marquee fallback:', track.name, '-', track.artists);
            }
        } catch (e) {}
    }

    if (!track.name || !track.artists) {
        try {
            const widget = document.querySelector('[data-testid="now-playing-widget"]') ||
                           document.querySelector('.e-2ua-now-playing-widget');
            if (widget) {
                const text = widget.innerText || widget.textContent || '';
                const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
                if (lines.length >= 2) {
                    if (!track.name) track.name = lines[0];
                    if (!track.artists) track.artists = lines.slice(1).join(', ');
                    console.log('[content] Widget fallback:', track.name, '-', track.artists);
                }
            }
        } catch (e) {}
    }

    if (!track.name) {
        try {
            const allHeadings = document.querySelectorAll('h1, h2, h3');
            for (const heading of allHeadings) {
                const text = heading.textContent.trim();
                if (text && text.length > 0 && text.length < 200) {
                    track.name = text;
                    console.log('[content] Found title via heading:', track.name);
                    break;
                }
            }
        } catch (e) {}
    }

    if (!track.name || !track.artists) {
        try {
            const internalState = window.__INITIAL_STATE__ || window.__REDUX_STATE__ || window.__SPOTIFY_STATE__;
            if (internalState) {
                const state = typeof internalState === 'string' ? JSON.parse(internalState) : internalState;
                const trackData = state?.track?.track || state?.track || state?.nowPlaying?.track || state?.player?.track;
                if (trackData) {
                    track.name = trackData.name || trackData.title || trackData.trackName || '';
                    track.artists = (trackData.artists || trackData.artist || trackData.artistsList || [])
                        .map(a => a.name || a.artist || a)
                        .join(', ');
                    track.album = trackData.album?.name || trackData.albumName || '';
                    track.duration_ms = trackData.duration_ms || trackData.duration || 0;
                    track.cover_url = trackData.album?.images?.[0]?.url || trackData.coverUrl || trackData.cover || '';
                    console.log('[content] Found track via internal state:', track.name, '-', track.artists);
                }
            }
        } catch (e) {
            console.log('[content] Internal state access failed:', e.message);
        }
    }

    if (!track.name || !track.artists) {
        try {
            const metaTags = document.querySelectorAll('meta[property="og:title"], meta[name="spotify:track"], meta[name="title"]');
            for (const meta of metaTags) {
                const content = meta.getAttribute('content') || meta.getAttribute('value');
                if (content && content.trim()) {
                    if (!track.name && meta.getAttribute('property') === 'og:title') {
                        track.name = content.trim();
                    }
                }
            }
        } catch (e) {}
    }

    if (!track.name) {
        try {
            const pathParts = window.location.pathname.split('/');
            const trackIndex = pathParts.indexOf('track');
            if (trackIndex >= 0 && pathParts[trackIndex + 1]) {
                track.name = decodeURIComponent(pathParts[trackIndex + 1]).replace(/-/g, ' ');
                console.log('[content] Found track via URL:', track.name);
            }
        } catch (e) {}
    }

    if (!track.name) {
        try {
            const scriptTags = document.querySelectorAll('script[type="application/json"]');
            for (const script of scriptTags) {
                try {
                    const data = JSON.parse(script.textContent);
                    if (data?.track || data?.entity) {
                        const t = data.track || data.entity;
                        track.name = t.name || t.title || t.trackName || '';
                        track.artists = (t.artists || t.artist || [])
                            .map(a => a.name || a.artist || a)
                            .join(', ');
                        if (track.name) {
                            console.log('[content] Found track via JSON-LD:', track.name);
                            break;
                        }
                    }
                } catch (e) { continue; }
            }
        } catch (e) {}
    }

    const progressEl = document.querySelector('[data-testid="playback-duration"]') ||
                       document.querySelector('[data-testid="playback-time-total"]') ||
                       document.querySelector('[aria-label*="duration"]');
    if (progressEl) {
        try {
            const text = progressEl.textContent.trim() || progressEl.getAttribute('aria-label') || '';
            const match = text.match(/(\d+):(\d+)/);
            if (match) {
                track.duration_ms = (parseInt(match[1]) * 60 + parseInt(match[2])) * 1000;
            }
        } catch (e) {}
    }

    if (!track.duration_ms) {
        const progressBar = document.querySelector('[data-testid="playback-progressbar"]') ||
                            document.querySelector('[data-testid="progress-bar"]');
        if (progressBar) {
            try {
                const max = progressBar.getAttribute('aria-valuemax');
                if (max) {
                    track.duration_ms = parseInt(max);
                }
            } catch (e) {}
        }
    }

    const coverImg = document.querySelector('[data-testid="cover-art-image"] img') ||
                     document.querySelector('[data-testid="now-playing-widget"] img') ||
                     document.querySelector('.e-2ua-cover-art img') ||
                     document.querySelector('[data-testid="cover-art"] img') ||
                     document.querySelector('img[alt*="cover"]');
    if (coverImg) {
        track.cover_url = coverImg.src || '';
    }

    console.log('[content] Final track info:', track);
    return track;
}

function getPlaybackPosition() {
    const result = { position_ms: 0, duration_ms: 0 };

    const progressBar = document.querySelector('[data-testid="playback-progressbar"]') ||
                        document.querySelector('[data-testid="progress-bar"]') ||
                        document.querySelector('[role="slider"][aria-valuenow]');
    const durationEl = document.querySelector('[data-testid="playback-duration"]') ||
                       document.querySelector('[data-testid="playback-time-total"]') ||
                       document.querySelector('[aria-label*="duration"]');
    const elapsedEl = document.querySelector('[data-testid="playback-position"]') ||
                      document.querySelector('[data-testid="playback-time-elapsed"]') ||
                      document.querySelector('[aria-label*="elapsed"]');

    if (progressBar) {
        const now = parseFloat(progressBar.getAttribute('aria-valuenow'));
        const max = parseFloat(progressBar.getAttribute('aria-valuemax')) || 100;
        if (!isNaN(now) && !isNaN(max) && max > 0) {
            result.position_percent = now / max;
        }
    }

    const parseTime = (text) => {
        if (!text) return null;
        const t = text.trim();
        const match = t.match(/(\d+):(\d+)/);
        if (match) {
            return (parseInt(match[1]) * 60 + parseInt(match[2])) * 1000;
        }
        return null;
    };

    if (elapsedEl) {
        const text = elapsedEl.textContent.trim() || elapsedEl.getAttribute('aria-label') || '';
        const ms = parseTime(text);
        if (ms) result.position_ms = ms;
    }

    if (durationEl) {
        const text = durationEl.textContent.trim() || durationEl.getAttribute('aria-label') || '';
        const ms = parseTime(text);
        if (ms) result.duration_ms = ms;
    }

    return result;
}

function getPlaylistTracks() {
    const tracks = [];
    const rows = document.querySelectorAll('[data-testid="list-item"]');

    rows.forEach(row => {
        let title = '';
        let artist = '';
        let durationMs = 0;

        const titleEl = row.querySelector('[data-testid="context-item-info-title"]');
        if (titleEl) {
            title = titleEl.textContent.trim();
        }

        const artistEl = row.querySelector('[data-testid="context-item-info-artist"]');
        if (artistEl) {
            artist = artistEl.textContent.trim();
        }

        const durationEl = row.querySelector('[data-testid="track-duration"]') ||
                           row.querySelector('[data-testid="context-item-duration"]') ||
                           row.querySelector('.track-duration');
        if (durationEl) {
            const text = durationEl.textContent.trim();
            const match = text.match(/(\d+):(\d+)/);
            if (match) {
                durationMs = (parseInt(match[1]) * 60 + parseInt(match[2])) * 1000;
            }
        }

        if (title) {
            tracks.push({ name: title, artists: artist, duration_ms: durationMs });
        }
    });

    return tracks;
}
