import jsQR from '../vendor/jsQR.js';

let barcodeDetectorPromise = null;

/**
 * Lazily creates and caches a native BarcodeDetector instance for QR codes
 * when supported by the current browser/platform.
 *
 * @returns {Promise<BarcodeDetector | null>}
 */
function getBarcodeDetector() {
  if (barcodeDetectorPromise) return barcodeDetectorPromise;

  barcodeDetectorPromise = (async () => {
    if (typeof globalThis.BarcodeDetector !== 'function') {
      return null;
    }
    try {
      if (typeof globalThis.BarcodeDetector.getSupportedFormats === 'function') {
        const formats = await globalThis.BarcodeDetector.getSupportedFormats();
        if (!formats.includes('qr_code')) {
          return null;
        }
      }
      return new globalThis.BarcodeDetector({ formats: ['qr_code'] });
    } catch {
      return null;
    }
  })();

  return barcodeDetectorPromise;
}

/**
 * Creates a canvas compatible with both Window (popup) and Service Worker contexts.
 *
 * @param {number} width
 * @param {number} height
 * @returns {OffscreenCanvas | HTMLCanvasElement}
 */
function createCanvas(width, height) {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/**
 * Computes aspect-ratio-preserving dimensions capped at maxDimension.
 *
 * @param {number} width
 * @param {number} height
 * @param {number} maxDimension
 * @returns {{ width: number, height: number }}
 */
function fitDimensions(width, height, maxDimension) {
  const longest = Math.max(width, height);
  if (longest <= maxDimension) {
    return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Decodes a QR code directly from an ImageData-compatible object using jsQR.
 *
 * @param {{ data: Uint8ClampedArray, width: number, height: number }} imageData
 * @returns {string | null}
 */
export function decodeImageData(imageData) {
  if (!imageData || !imageData.data || imageData.width <= 0 || imageData.height <= 0) {
    return null;
  }
  const result = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: 'attemptBoth',
  });
  return result?.data ? result.data : null;
}

/**
 * Renders an ImageBitmap onto a white background (to avoid transparent PNGs turning
 * black-on-black) and decodes it with jsQR.
 *
 * @param {ImageBitmap} bitmap
 * @param {number} targetWidth
 * @param {number} targetHeight
 * @returns {string | null}
 */
function renderAndDecodeBitmap(bitmap, targetWidth, targetHeight) {
  const canvas = createCanvas(targetWidth, targetHeight);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);

  const imageData = ctx.getImageData(0, 0, targetWidth, targetHeight);
  return decodeImageData(imageData);
}

/**
 * Decodes a QR code from an ImageBitmap using native BarcodeDetector first
 * (when available) and falling back to jsQR with smart multi-resolution passes.
 *
 * @param {ImageBitmap} bitmap
 * @returns {Promise<string | null>}
 */
export async function decodeBitmap(bitmap) {
  if (!bitmap || bitmap.width <= 0 || bitmap.height <= 0) {
    return null;
  }

  const detector = await getBarcodeDetector();
  if (detector) {
    try {
      const codes = await detector.detect(bitmap);
      const hit = codes.find((code) => typeof code?.rawValue === 'string' && code.rawValue.length > 0);
      if (hit) return hit.rawValue;
    } catch {
      // Fall through to jsQR.
    }
  }

  const origW = bitmap.width;
  const origH = bitmap.height;
  const maxOrig = Math.max(origW, origH);

  // Pass 1: standard balanced resolution (max 1600px)
  const first = fitDimensions(origW, origH, 1600);
  let text = renderAndDecodeBitmap(bitmap, first.width, first.height);
  if (text) return text;

  // Pass 2: higher resolution for dense QR codes on large images (capped at 2400px)
  if (maxOrig > 1600) {
    const second = fitDimensions(origW, origH, 2400);
    if (second.width !== first.width || second.height !== first.height) {
      text = renderAndDecodeBitmap(bitmap, second.width, second.height);
      if (text) return text;
    }
  }

  // Pass 3: smaller pass helps suppress camera noise/blur on large photos
  if (maxOrig > 800) {
    const third = fitDimensions(origW, origH, 800);
    if (third.width !== first.width || third.height !== first.height) {
      text = renderAndDecodeBitmap(bitmap, third.width, third.height);
      if (text) return text;
    }
  }

  return null;
}

/**
 * Decodes a QR code from an image Blob (uploaded file, clipboard image, fetched image).
 *
 * @param {Blob} blob
 * @returns {Promise<string | null>}
 */
export async function decodeBlob(blob) {
  if (!blob) return null;
  const bitmap = await createImageBitmap(blob);
  try {
    return await decodeBitmap(bitmap);
  } finally {
    bitmap.close();
  }
}

/**
 * Decodes a QR code from the current frame of a live <video> element.
 *
 * @param {HTMLVideoElement} video
 * @param {HTMLCanvasElement} canvas
 * @returns {Promise<string | null>}
 */
export async function decodeVideoFrame(video, canvas) {
  if (!video || !canvas || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    return null;
  }

  const { width, height } = fitDimensions(video.videoWidth, video.videoHeight, 1280);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(video, 0, 0, width, height);

  const detector = await getBarcodeDetector();
  if (detector) {
    try {
      const codes = await detector.detect(canvas);
      const hit = codes.find((code) => typeof code?.rawValue === 'string' && code.rawValue.length > 0);
      if (hit) return hit.rawValue;
    } catch {
      // Fall through to jsQR.
    }
  }

  const imageData = ctx.getImageData(0, 0, width, height);
  return decodeImageData(imageData);
}
