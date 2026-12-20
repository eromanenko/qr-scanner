import { decodeBlob, decodeVideoFrame } from '../shared/qr-decoder.js';
import { getSafeHttpUrl } from '../shared/url-utils.js';

const STORAGE_KEY = 'pendingContextScan';
const CONTEXT_SCAN_MAX_AGE_MS = 30_000;
const LIVE_SCAN_INTERVAL_MS = 150;

const SOURCE_LABELS = {
  upload: 'Upload',
  clipboard: 'Clipboard',
  camera: 'Camera',
  page: 'Page Image',
};

// Elements
const tabImage = document.getElementById('tabImage');
const tabCamera = document.getElementById('tabCamera');
const alertBanner = document.getElementById('alertBanner');
const panelLoading = document.getElementById('panelLoading');
const loadingText = document.getElementById('loadingText');
const panelImage = document.getElementById('panelImage');
const panelCamera = document.getElementById('panelCamera');
const panelResult = document.getElementById('panelResult');

const fileInput = document.getElementById('fileInput');
const dropZone = document.getElementById('dropZone');
const pasteBtn = document.getElementById('pasteBtn');
const pasteShortcut = document.getElementById('pasteShortcut');

const cameraVideo = document.getElementById('cameraVideo');
const cameraOverlay = document.getElementById('cameraOverlay');
const cameraPlaceholder = document.getElementById('cameraPlaceholder');
const cameraPlaceholderText = document.getElementById('cameraPlaceholderText');
const captureBtn = document.getElementById('captureBtn');
const switchCameraBtn = document.getElementById('switchCameraBtn');
const stopCameraBtn = document.getElementById('stopCameraBtn');
const openPermissionBtn = document.getElementById('openPermissionBtn');
const cameraCanvas = document.getElementById('cameraCanvas');

const sourceBadge = document.getElementById('sourceBadge');
const resultThumb = document.getElementById('resultThumb');
const resultText = document.getElementById('resultText');
const copyBtn = document.getElementById('copyBtn');
const copyBtnLabel = document.getElementById('copyBtnLabel');
const openLinkBtn = document.getElementById('openLinkBtn');
const scanAnotherBtn = document.getElementById('scanAnotherBtn');

// State
let activeMode = 'image'; // 'image' | 'camera'
let currentResultText = '';
let currentResultUrl = null;
let currentThumbObjectUrl = null;
let copyResetTimer = null;

let cameraStream = null;
let scanTimer = null;
let isFrameDecoding = false;
let cameraDevices = [];
let currentDeviceId = null;

if (/Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)) {
  pasteShortcut.textContent = '⌘V';
}

resultThumb.addEventListener('error', () => {
  resultThumb.removeAttribute('src');
  resultThumb.classList.add('hidden');
});

function showAlert(type, message) {
  alertBanner.className = `alert ${type}`;
  alertBanner.textContent = message;
}

function clearAlert() {
  alertBanner.className = 'alert hidden';
  alertBanner.textContent = '';
}

function revokeThumbObjectUrl() {
  if (currentThumbObjectUrl) {
    URL.revokeObjectURL(currentThumbObjectUrl);
    currentThumbObjectUrl = null;
  }
}

function setActiveTabUI(mode) {
  activeMode = mode;
  const isImage = mode === 'image';
  tabImage.classList.toggle('active', isImage);
  tabImage.setAttribute('aria-selected', String(isImage));
  tabCamera.classList.toggle('active', !isImage);
  tabCamera.setAttribute('aria-selected', String(!isImage));
}

function showPanel(name) {
  panelLoading.classList.toggle('hidden', name !== 'loading');
  panelImage.classList.toggle('hidden', name !== 'image');
  panelCamera.classList.toggle('hidden', name !== 'camera');
  panelResult.classList.toggle('hidden', name !== 'result');
}

function showLoading(message = 'Scanning image for QR code…') {
  clearAlert();
  loadingText.textContent = message;
  showPanel('loading');
}

function showResult(text, source, thumbUrl = null) {
  stopCamera();
  clearAlert();

  currentResultText = text;
  currentResultUrl = getSafeHttpUrl(text);

  sourceBadge.textContent = SOURCE_LABELS[source] || 'Image';
  resultText.textContent = text;

  if (thumbUrl) {
    resultThumb.src = thumbUrl;
    resultThumb.classList.remove('hidden');
  } else {
    resultThumb.removeAttribute('src');
    resultThumb.classList.add('hidden');
  }

  openLinkBtn.classList.toggle('hidden', !currentResultUrl);
  resetCopyButton();
  showPanel('result');
}

function resetCopyButton() {
  if (copyResetTimer) {
    clearTimeout(copyResetTimer);
    copyResetTimer = null;
  }
  copyBtn.classList.remove('copied');
  copyBtnLabel.textContent = 'Copy';
}

function returnToActiveMode() {
  revokeThumbObjectUrl();
  clearAlert();
  if (activeMode === 'camera') {
    showPanel('camera');
    startCamera();
  } else {
    showPanel('image');
  }
}

async function scanImageBlob(blob, source) {
  if (!blob || !blob.size) {
    showAlert('error', 'The selected file is empty.');
    return;
  }

  stopCamera();
  revokeThumbObjectUrl();
  showLoading('Scanning image for QR code…');

  try {
    const text = await decodeBlob(blob);
    if (text) {
      currentThumbObjectUrl = URL.createObjectURL(blob);
      showResult(text, source, currentThumbObjectUrl);
    } else {
      showPanel('image');
      setActiveTabUI('image');
      showAlert('warn', 'No QR code was found in that image. Try a clearer or closer image.');
    }
  } catch {
    showPanel('image');
    setActiveTabUI('image');
    showAlert('error', 'Could not read that image format. Try PNG, JPG, or WebP.');
  }
}

// ---------- Mode Switching ----------

tabImage.addEventListener('click', () => {
  stopCamera();
  clearAlert();
  setActiveTabUI('image');
  showPanel('image');
});

tabCamera.addEventListener('click', () => {
  clearAlert();
  setActiveTabUI('camera');
  showPanel('camera');
  startCamera();
});

// ---------- Upload & Drag-and-Drop ----------

dropZone.addEventListener('click', () => fileInput.click());
dropZone.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    fileInput.click();
  }
});

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (file) {
    scanImageBlob(file, 'upload');
  }
});

['dragenter', 'dragover'].forEach((type) => {
  dropZone.addEventListener(type, (event) => {
    event.preventDefault();
    dropZone.classList.add('dragover');
  });
});

['dragleave', 'drop'].forEach((type) => {
  dropZone.addEventListener(type, (event) => {
    event.preventDefault();
    dropZone.classList.remove('dragover');
  });
});

dropZone.addEventListener('drop', (event) => {
  const file = Array.from(event.dataTransfer?.files || []).find((f) =>
    f.type.startsWith('image/')
  );
  if (file) {
    scanImageBlob(file, 'upload');
  } else {
    showAlert('warn', 'Please drop an image file (PNG, JPG, WebP, or GIF).');
  }
});

// Prevent the browser from navigating away when dropping outside the dropzone
window.addEventListener('dragover', (event) => event.preventDefault());
window.addEventListener('drop', (event) => event.preventDefault());

// ---------- Clipboard Paste ----------

document.addEventListener('paste', (event) => {
  const items = Array.from(event.clipboardData?.items || []);
  const imageItem = items.find((item) => item.type.startsWith('image/'));
  if (!imageItem) {
    return;
  }
  event.preventDefault();
  const blob = imageItem.getAsFile();
  if (blob) {
    scanImageBlob(blob, 'clipboard');
  }
});

pasteBtn.addEventListener('click', async () => {
  clearAlert();
  if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
    showAlert('warn', 'Clipboard read is unavailable. Press Ctrl+V (or Cmd+V) to paste an image.');
    return;
  }

  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imageType = item.types.find((type) => type.startsWith('image/'));
      if (imageType) {
        const blob = await item.getType(imageType);
        await scanImageBlob(blob, 'clipboard');
        return;
      }
    }
    showAlert('warn', 'No image found in your clipboard. Copy an image or take a screenshot first.');
  } catch (err) {
    if (err?.name === 'NotAllowedError') {
      showAlert('warn', 'Clipboard access was blocked. Click inside the popup and press Ctrl+V (or Cmd+V).');
    } else {
      showAlert('error', 'Could not read the clipboard. Try pressing Ctrl+V (or Cmd+V).');
    }
  }
});

// ---------- Live Camera & Snapshot ----------

function openPermissionTab() {
  const url = chrome.runtime.getURL('camera-permission/permission.html');
  chrome.tabs.create({ url });
}

openPermissionBtn.addEventListener('click', openPermissionTab);

function stopCamera() {
  if (scanTimer) {
    clearInterval(scanTimer);
    scanTimer = null;
  }
  isFrameDecoding = false;

  if (cameraStream) {
    for (const track of cameraStream.getTracks()) {
      track.stop();
    }
    cameraStream = null;
  }

  cameraVideo.srcObject = null;
  cameraOverlay.classList.add('hidden');
  cameraPlaceholder.classList.remove('hidden');
  cameraPlaceholderText.textContent = 'Camera stopped.';
  captureBtn.disabled = true;
}

function captureThumbnailFromVideo() {
  if (!cameraVideo.videoWidth || !cameraVideo.videoHeight) return null;
  const maxDim = 240;
  const longest = Math.max(cameraVideo.videoWidth, cameraVideo.videoHeight);
  const scale = longest > maxDim ? maxDim / longest : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(cameraVideo.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(cameraVideo.videoHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(cameraVideo, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.8);
}

async function refreshCameraDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    cameraDevices = devices.filter((device) => device.kind === 'videoinput');
    switchCameraBtn.classList.toggle('hidden', cameraDevices.length <= 1);
  } catch {
    cameraDevices = [];
    switchCameraBtn.classList.add('hidden');
  }
}

async function probeCameraFrame(isManualSnapshot = false) {
  if (isFrameDecoding && !isManualSnapshot) return;
  if (!cameraStream || cameraVideo.readyState < 2) return;

  isFrameDecoding = true;
  try {
    const text = await decodeVideoFrame(cameraVideo, cameraCanvas);
    if (text) {
      const thumb = captureThumbnailFromVideo();
      showResult(text, 'camera', thumb);
    } else if (isManualSnapshot) {
      showAlert('warn', 'No QR code detected in the photo. Hold it steady inside the frame and try again.');
    }
  } catch {
    if (isManualSnapshot) {
      showAlert('error', 'Failed to capture a frame from the camera.');
    }
  } finally {
    isFrameDecoding = false;
  }
}

async function startCamera(preferredDeviceId = null) {
  stopCamera();
  clearAlert();
  openPermissionBtn.classList.add('hidden');
  cameraPlaceholder.classList.remove('hidden');
  cameraPlaceholderText.textContent = 'Starting camera…';

  if (!navigator.mediaDevices?.getUserMedia) {
    cameraPlaceholderText.textContent = 'Camera API is unavailable.';
    showAlert('error', 'This browser context does not support camera access.');
    return;
  }

  // Check permission status first so we don't trigger a prompt that closes the popup.
  if (navigator.permissions?.query) {
    try {
      const permission = await navigator.permissions.query({ name: 'camera' });
      if (permission.state === 'prompt') {
        cameraPlaceholderText.textContent = 'Camera permission is needed once.';
        showAlert(
          'info',
          'Opening a helper tab so you can allow camera access once. Reopen the popup afterward.'
        );
        openPermissionBtn.classList.remove('hidden');
        openPermissionTab();
        return;
      }
      if (permission.state === 'denied') {
        cameraPlaceholderText.textContent = 'Camera access is blocked.';
        showAlert(
          'error',
          'Camera access is blocked for this extension. Open Chrome Settings → Privacy and security → Site settings → Camera to allow it.'
        );
        openPermissionBtn.classList.remove('hidden');
        return;
      }
    } catch {
      // Proceed to getUserMedia if Permissions API doesn't support 'camera'.
    }
  }

  const videoConstraints = preferredDeviceId
    ? { deviceId: { exact: preferredDeviceId } }
    : { facingMode: { ideal: 'environment' } };

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
  } catch (err) {
    if (preferredDeviceId) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      } catch (fallbackErr) {
        handleCameraError(fallbackErr);
        return;
      }
    } else {
      handleCameraError(err);
      return;
    }
  }

  // If the user switched tabs while getUserMedia was pending, immediately release.
  if (activeMode !== 'camera' || panelCamera.classList.contains('hidden')) {
    for (const track of stream.getTracks()) {
      track.stop();
    }
    return;
  }

  cameraStream = stream;
  const activeTrack = stream.getVideoTracks()[0];
  currentDeviceId = activeTrack?.getSettings?.().deviceId || preferredDeviceId;

  cameraVideo.srcObject = stream;
  try {
    await cameraVideo.play();
  } catch {
    // autoplay usually handles this automatically
  }

  cameraPlaceholder.classList.add('hidden');
  cameraOverlay.classList.remove('hidden');
  captureBtn.disabled = false;

  await refreshCameraDevices();

  scanTimer = setInterval(() => {
    probeCameraFrame(false);
  }, LIVE_SCAN_INTERVAL_MS);
}

function handleCameraError(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    cameraPlaceholderText.textContent = 'Camera access required.';
    openPermissionBtn.classList.remove('hidden');
    showAlert('error', 'Camera permission was not granted. Use the button below to enable it.');
  } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    cameraPlaceholderText.textContent = 'No camera detected.';
    showAlert('error', 'No camera device was found on this computer.');
  } else if (name === 'NotReadableError' || name === 'TrackStartError') {
    cameraPlaceholderText.textContent = 'Camera is busy.';
    showAlert('error', 'Your camera is already in use by another application.');
  } else {
    cameraPlaceholderText.textContent = 'Could not start camera.';
    showAlert('error', err?.message || 'Unable to start the camera.');
  }
}

captureBtn.addEventListener('click', () => {
  clearAlert();
  probeCameraFrame(true);
});

switchCameraBtn.addEventListener('click', () => {
  if (cameraDevices.length <= 1) return;
  const currentIndex = cameraDevices.findIndex((d) => d.deviceId === currentDeviceId);
  const nextDevice = cameraDevices[(currentIndex + 1) % cameraDevices.length];
  if (nextDevice?.deviceId) {
    startCamera(nextDevice.deviceId);
  }
});

stopCameraBtn.addEventListener('click', () => {
  stopCamera();
  clearAlert();
  setActiveTabUI('image');
  showPanel('image');
});

window.addEventListener('pagehide', () => {
  stopCamera();
  revokeThumbObjectUrl();
});

window.addEventListener('beforeunload', () => {
  stopCamera();
  revokeThumbObjectUrl();
});

// ---------- Result Actions ----------

copyBtn.addEventListener('click', async () => {
  if (!currentResultText) return;
  try {
    await navigator.clipboard.writeText(currentResultText);
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = currentResultText;
    textarea.style.cssText = 'position:fixed;opacity:0;';
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    textarea.remove();
  }

  copyBtn.classList.add('copied');
  copyBtnLabel.textContent = 'Copied!';
  if (copyResetTimer) clearTimeout(copyResetTimer);
  copyResetTimer = setTimeout(resetCopyButton, 1600);
});

openLinkBtn.addEventListener('click', () => {
  if (!currentResultUrl) return;
  chrome.tabs.create({ url: currentResultUrl });
});

scanAnotherBtn.addEventListener('click', returnToActiveMode);

// ---------- Context Menu Session Integration ----------

async function clearPendingContextScan() {
  if (!chrome.storage?.session) return;
  try {
    await chrome.storage.session.remove(STORAGE_KEY);
  } catch {
    // Ignore
  }
}

function handleContextScanPayload(payload) {
  if (!payload || typeof payload !== 'object') return;
  if (typeof payload.timestamp === 'number' && Date.now() - payload.timestamp > CONTEXT_SCAN_MAX_AGE_MS) {
    clearPendingContextScan();
    return;
  }

  if (payload.status === 'scanning') {
    stopCamera();
    showLoading('Scanning page image for QR code…');
    return;
  }

  if (payload.status === 'done' && typeof payload.text === 'string') {
    const thumbUrl = typeof payload.srcUrl === 'string' && /^https?:|^data:/i.test(payload.srcUrl)
      ? payload.srcUrl
      : null;
    showResult(payload.text, 'page', thumbUrl);
    clearPendingContextScan();
    return;
  }

  if (payload.status === 'not_found') {
    stopCamera();
    setActiveTabUI('image');
    showPanel('image');
    showAlert('warn', payload.error || 'No QR code was found in the selected page image.');
    clearPendingContextScan();
    return;
  }

  if (payload.status === 'error') {
    stopCamera();
    setActiveTabUI('image');
    showPanel('image');
    showAlert('error', payload.error || 'Could not scan the selected page image.');
    clearPendingContextScan();
  }
}

async function checkInitialContextScan() {
  if (!chrome.storage?.session) return;
  try {
    const data = await chrome.storage.session.get(STORAGE_KEY);
    if (data?.[STORAGE_KEY]) {
      handleContextScanPayload(data[STORAGE_KEY]);
    }
  } catch {
    // Ignore
  }
}

if (chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'session') return;
    const change = changes[STORAGE_KEY];
    if (change?.newValue) {
      handleContextScanPayload(change.newValue);
    }
  });
}

checkInitialContextScan();
