document.addEventListener('DOMContentLoaded', async () => {
    const statusEl = document.getElementById('status');
    const btnOpen = document.getElementById('btnOpen');

    async function openCapturePage() {
        try {
            statusEl.textContent = 'Opening capture page...';
            btnOpen.disabled = true;

            await chrome.tabs.create({
                url: chrome.runtime.getURL('capture.html'),
                active: true
            });

            statusEl.textContent = 'Opened! Close this popup.';
            statusEl.className = 'status success';
            setTimeout(() => window.close(), 1500);
        } catch (error) {
            statusEl.textContent = 'Error: ' + error.message;
            statusEl.className = 'status error';
            btnOpen.disabled = false;
        }
    }

    btnOpen.addEventListener('click', openCapturePage);

    try {
        const currentTab = await chrome.tabs.query({ active: true, currentWindow: true });
        const isSpotify = currentTab.length > 0 && currentTab[0].url && currentTab[0].url.includes('open.spotify.com');
        
        if (isSpotify) {
            statusEl.textContent = 'Spotify tab detected. Permission granted.';
            statusEl.className = 'status success';
            btnOpen.disabled = false;
        } else {
            statusEl.textContent = 'Not on a Spotify tab. Navigate to Spotify first, then click this extension icon.';
            statusEl.className = 'status error';
            btnOpen.disabled = true;
        }
    } catch (e) {
        statusEl.textContent = 'Error checking tab.';
        statusEl.className = 'status error';
        btnOpen.disabled = true;
    }
});
