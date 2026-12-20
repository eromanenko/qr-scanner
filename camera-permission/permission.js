const statusEl = document.getElementById('status');
const allowBtn = document.getElementById('allowBtn');
const closeBtn = document.getElementById('closeBtn');

let requesting = false;

function showStatus(type, message) {
  statusEl.className = `status show ${type}`;
  statusEl.textContent = message;
}

async function requestCamera() {
  if (requesting) return;
  requesting = true;
  allowBtn.disabled = true;
  showStatus('info', 'Requesting camera permission from Chrome…');

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    for (const track of stream.getTracks()) {
      track.stop();
    }
    showStatus(
      'success',
      'Camera access granted! Close this tab and open the QR Scanner extension popup to scan with your camera.'
    );
    allowBtn.classList.add('hidden');
    closeBtn.classList.remove('hidden');
  } catch (err) {
    allowBtn.disabled = false;
    const name = err?.name || '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      showStatus(
        'error',
        'Camera permission was denied. Click the lock/settings icon next to the address bar, allow Camera for this extension, then reload this tab.'
      );
    } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      showStatus(
        'error',
        'No camera device was detected on this computer. Connect a camera and try again.'
      );
    } else if (name === 'NotReadableError' || name === 'TrackStartError') {
      showStatus(
        'error',
        'Your camera appears to be in use by another application. Close that app and try again.'
      );
    } else {
      showStatus(
        'error',
        err?.message || 'Unable to access the camera. Please check your browser permissions.'
      );
    }
  } finally {
    requesting = false;
  }
}

allowBtn.addEventListener('click', requestCamera);
closeBtn.addEventListener('click', () => window.close());

// Trigger the permission prompt automatically when opened.
requestCamera();
