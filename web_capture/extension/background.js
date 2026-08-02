let capturePort = null;

chrome.runtime.onConnect.addListener((port) => {
    if (port.name === 'capture-page') {
        capturePort = port;
        port.onDisconnect.addListener(() => {
            capturePort = null;
        });
    }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'playback_started' && sender.url && sender.url.includes('open.spotify.com')) {
        if (capturePort && capturePort.connected) {
            capturePort.postMessage(message);
        }
        sendResponse({ status: 'forwarded' });
        return true;
    }

    if (message.action === 'playback_ended' && sender.url && sender.url.includes('open.spotify.com')) {
        if (capturePort && capturePort.connected) {
            capturePort.postMessage(message);
        }
        sendResponse({ status: 'forwarded' });
        return true;
    }

    if (message.action === 'keyboard_start') {
        if (capturePort && capturePort.connected) {
            capturePort.postMessage(message);
        }
        sendResponse({ status: 'forwarded' });
        return true;
    }

    return false;
});

chrome.commands.onCommand.addListener((command) => {
    if (command === 'start-recording') {
        if (capturePort && capturePort.connected) {
            capturePort.postMessage({ action: 'keyboard_start' });
        }
    }
});
