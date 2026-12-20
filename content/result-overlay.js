(() => {
  const HOST_ID = 'qr-scanner-ext-overlay-host';

  function getSafeHttpUrl(text) {
    if (typeof text !== 'string') return null;
    const trimmed = text.trim();
    if (!trimmed || /\s/.test(trimmed)) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.href;
      }
      return null;
    } catch {
      return null;
    }
  }

  function removeExisting() {
    const existing = document.getElementById(HOST_ID);
    if (existing) existing.remove();
    if (window.__qrScannerEscHandler) {
      document.removeEventListener('keydown', window.__qrScannerEscHandler, true);
      window.__qrScannerEscHandler = null;
    }
  }

  window.__qrScannerShowOverlay = (payload) => {
    removeExisting();

    const host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'all: initial; position: fixed; top: 16px; right: 16px; z-index: 2147483647;';

    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      * {
        box-sizing: border-box;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      }
      .card {
        width: 340px;
        max-width: calc(100vw - 32px);
        background: #ffffff;
        color: #0f172a;
        border: 1px solid #e2e8f0;
        border-radius: 14px;
        box-shadow: 0 20px 45px rgba(15, 23, 42, 0.2), 0 4px 12px rgba(15, 23, 42, 0.08);
        overflow: hidden;
        animation: qrSlideIn 160ms ease-out;
      }
      @keyframes qrSlideIn {
        from { opacity: 0; transform: translateY(-8px) scale(0.98); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }
      .header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 12px 14px;
        background: #f8fafc;
        border-bottom: 1px solid #e2e8f0;
      }
      .brand {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 13px;
        font-weight: 700;
        color: #0f172a;
      }
      .dot {
        width: 8px;
        height: 8px;
        border-radius: 999px;
        background: #0ea5e9;
      }
      .dot.error {
        background: #ef4444;
      }
      .dot.warn {
        background: #f59e0b;
      }
      .close {
        appearance: none;
        border: none;
        background: transparent;
        color: #64748b;
        width: 28px;
        height: 28px;
        border-radius: 8px;
        cursor: pointer;
        font-size: 18px;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .close:hover {
        background: #e2e8f0;
        color: #0f172a;
      }
      .body {
        padding: 14px;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .label {
        font-size: 11px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: #64748b;
      }
      .content {
        margin: 0;
        padding: 10px 12px;
        border-radius: 10px;
        background: #f1f5f9;
        border: 1px solid #e2e8f0;
        color: #0f172a;
        font-size: 13px;
        line-height: 1.45;
        max-height: 160px;
        overflow-y: auto;
        white-space: pre-wrap;
        word-break: break-word;
        user-select: text;
      }
      .content.error {
        background: #fef2f2;
        border-color: #fecaca;
        color: #991b1b;
      }
      .content.warn {
        background: #fffbeb;
        border-color: #fde68a;
        color: #92400e;
      }
      .actions {
        display: flex;
        gap: 8px;
      }
      .btn {
        flex: 1;
        appearance: none;
        border: 1px solid #cbd5e1;
        background: #ffffff;
        color: #0f172a;
        font-size: 13px;
        font-weight: 600;
        padding: 8px 12px;
        border-radius: 9px;
        cursor: pointer;
        text-align: center;
        text-decoration: none;
        transition: background 120ms ease, border-color 120ms ease;
      }
      .btn:hover {
        background: #f8fafc;
        border-color: #94a3b8;
      }
      .btn.primary {
        background: #1e295c;
        border-color: #1e295c;
        color: #ffffff;
      }
      .btn.primary:hover {
        background: #283677;
      }
      .btn.copied {
        background: #059669;
        border-color: #059669;
        color: #ffffff;
      }
    `;

    const card = document.createElement('div');
    card.className = 'card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'QR Scanner result');

    const header = document.createElement('div');
    header.className = 'header';

    const brand = document.createElement('div');
    brand.className = 'brand';

    const dot = document.createElement('span');
    dot.className = 'dot';
    if (payload?.status === 'error') dot.classList.add('error');
    if (payload?.status === 'not_found') dot.classList.add('warn');

    const title = document.createElement('span');
    title.textContent = 'QR Scanner';

    brand.append(dot, title);

    const closeBtn = document.createElement('button');
    closeBtn.className = 'close';
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', removeExisting);

    header.append(brand, closeBtn);

    const body = document.createElement('div');
    body.className = 'body';

    const label = document.createElement('div');
    label.className = 'label';

    const content = document.createElement('pre');
    content.className = 'content';

    if (payload?.status === 'done' && typeof payload.text === 'string') {
      label.textContent = 'Decoded from page image';
      content.textContent = payload.text;
    } else if (payload?.status === 'not_found') {
      label.textContent = 'No QR code detected';
      content.classList.add('warn');
      content.textContent = payload.error || 'No QR code was found in this image.';
    } else {
      label.textContent = 'Scan error';
      content.classList.add('error');
      content.textContent = payload?.error || 'Could not scan this image.';
    }

    body.append(label, content);

    if (payload?.status === 'done' && typeof payload.text === 'string') {
      const actions = document.createElement('div');
      actions.className = 'actions';

      const copyBtn = document.createElement('button');
      copyBtn.className = 'btn';
      copyBtn.type = 'button';
      copyBtn.textContent = 'Copy';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(payload.text);
        } catch {
          const textarea = document.createElement('textarea');
          textarea.value = payload.text;
          textarea.style.cssText = 'position:fixed;opacity:0;';
          document.body.appendChild(textarea);
          textarea.select();
          document.execCommand('copy');
          textarea.remove();
        }
        copyBtn.textContent = 'Copied!';
        copyBtn.classList.add('copied');
        setTimeout(() => {
          copyBtn.textContent = 'Copy';
          copyBtn.classList.remove('copied');
        }, 1600);
      });
      actions.appendChild(copyBtn);

      const safeUrl = getSafeHttpUrl(payload.text);
      if (safeUrl) {
        const openLink = document.createElement('a');
        openLink.className = 'btn primary';
        openLink.href = safeUrl;
        openLink.target = '_blank';
        openLink.rel = 'noopener noreferrer';
        openLink.textContent = 'Open Link';
        actions.appendChild(openLink);
      }

      body.appendChild(actions);
    }

    card.append(header, body);
    shadow.append(style, card);
    document.documentElement.appendChild(host);

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        removeExisting();
      }
    };
    window.__qrScannerEscHandler = onKeyDown;
    document.addEventListener('keydown', onKeyDown, true);
  };
})();
