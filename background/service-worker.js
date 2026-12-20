import { decodeBlob } from '../shared/qr-decoder.js';

const MENU_ID = 'scan-qr-image';
const STORAGE_KEY = 'pendingContextScan';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: 'Scan QR code',
      contexts: ['image'],
    });
  });
});

/**
 * Attempts to open the extension popup synchronously within the user gesture.
 *
 * @param {number | undefined} windowId
 * @returns {Promise<boolean>}
 */
function tryOpenPopup(windowId) {
  if (typeof chrome.action?.openPopup !== 'function') {
    return Promise.resolve(false);
  }
  try {
    const options = typeof windowId === 'number' ? { windowId } : undefined;
    const promise = options ? chrome.action.openPopup(options) : chrome.action.openPopup();
    return Promise.resolve(promise)
      .then(() => true)
      .catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}

/**
 * Converts a data URL to a Blob inside the service worker.
 *
 * @param {string} dataUrl
 * @returns {Promise<Blob>}
 */
async function dataUrlToBlob(dataUrl) {
  const response = await fetch(dataUrl);
  return response.blob();
}

/**
 * Extracts an <img> element's pixels from the active tab when direct fetch fails
 * (e.g., blob: URLs or cookie-gated images).
 *
 * @param {number} tabId
 * @param {string} srcUrl
 * @returns {Promise<Blob | null>}
 */
async function extractImageBlobFromTab(tabId, srcUrl) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    args: [srcUrl],
    func: (targetSrc) => {
      const imgs = Array.from(document.querySelectorAll('img'));
      const img = imgs.find(
        (el) => el.currentSrc === targetSrc || el.src === targetSrc
      );
      if (!img || !img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) {
        return { error: 'Could not read image element from the page.' };
      }

      const maxDim = 2000;
      const longest = Math.max(img.naturalWidth, img.naturalHeight);
      const scale = longest > maxDim ? maxDim / longest : 1;
      const width = Math.max(1, Math.round(img.naturalWidth * scale));
      const height = Math.max(1, Math.round(img.naturalHeight * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return { error: 'Canvas is unavailable on this page.' };

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      try {
        ctx.drawImage(img, 0, 0, width, height);
        return { dataUrl: canvas.toDataURL('image/png') };
      } catch {
        return { error: 'Image is protected by cross-origin restrictions.' };
      }
    },
  });

  const payload = results?.[0]?.result;
  if (!payload?.dataUrl) {
    return null;
  }
  return dataUrlToBlob(payload.dataUrl);
}

/**
 * Obtains the image Blob from either direct fetch or in-tab DOM extraction.
 *
 * @param {string} srcUrl
 * @param {number | undefined} tabId
 * @returns {Promise<Blob>}
 */
async function loadImageBlob(srcUrl, tabId) {
  if (!srcUrl) {
    throw new Error('No image URL was provided.');
  }

  const isBlobUrl = srcUrl.startsWith('blob:');
  if (!isBlobUrl) {
    try {
      const response = await fetch(srcUrl, { credentials: 'include' });
      if (response.ok) {
        const blob = await response.blob();
        if (blob && blob.size > 0) {
          return blob;
        }
      }
    } catch {
      // Fall through to in-tab extraction.
    }
  }

  if (typeof tabId === 'number') {
    const fallbackBlob = await extractImageBlobFromTab(tabId, srcUrl);
    if (fallbackBlob) {
      return fallbackBlob;
    }
  }

  throw new Error('Could not fetch or read the selected image.');
}

/**
 * Injects the self-contained Shadow-DOM fallback result card into the active tab.
 *
 * @param {number} tabId
 * @param {object} payload
 */
async function showFallbackOverlay(tabId, payload) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content/result-overlay.js'],
    });
    await chrome.scripting.executeScript({
      target: { tabId },
      args: [payload],
      func: (data) => {
        if (typeof window.__qrScannerShowOverlay === 'function') {
          window.__qrScannerShowOverlay(data);
        }
      },
    });
  } catch {
    // Pages like chrome:// or the Chrome Web Store disallow script injection.
  }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID) return;

  // CRITICAL: Must be called synchronously inside the click handler before any await
  // so Chrome preserves the user gesture required by chrome.action.openPopup().
  const openPopupPromise = tryOpenPopup(tab?.windowId);

  const scanId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const srcUrl = info.srcUrl || '';

  (async () => {
    await chrome.storage.session.set({
      [STORAGE_KEY]: {
        scanId,
        status: 'scanning',
        srcUrl,
        source: 'page',
        timestamp: Date.now(),
      },
    });

    let finalPayload;
    try {
      const blob = await loadImageBlob(srcUrl, tab?.id);
      const text = await decodeBlob(blob);

      if (text) {
        finalPayload = {
          scanId,
          status: 'done',
          text,
          srcUrl,
          source: 'page',
          timestamp: Date.now(),
        };
      } else {
        finalPayload = {
          scanId,
          status: 'not_found',
          error: 'No QR code was found in this image.',
          srcUrl,
          source: 'page',
          timestamp: Date.now(),
        };
      }
    } catch (err) {
      finalPayload = {
        scanId,
        status: 'error',
        error: err instanceof Error ? err.message : 'Failed to scan this image.',
        srcUrl,
        source: 'page',
        timestamp: Date.now(),
      };
    }

    await chrome.storage.session.set({ [STORAGE_KEY]: finalPayload });

    const popupOpened = await openPopupPromise;
    if (!popupOpened && typeof tab?.id === 'number') {
      await showFallbackOverlay(tab.id, finalPayload);
      await chrome.storage.session.remove(STORAGE_KEY).catch(() => {});
    }
  })();
});
