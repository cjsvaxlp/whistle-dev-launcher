import { isExpectedConnectionError } from '../http/connection-state.mjs';
let toast;
let toastMessage;
let toastTimer;
let toastRevision = 0;
let copying = false;
const reportedErrors = new Map();

function positionToast() {
  const toolbar = document.querySelector('body > header');
  const top = toolbar ? Math.max(24, toolbar.getBoundingClientRect().bottom + 12) : 24;
  toast.style.setProperty('--toast-top', `${Math.ceil(top)}px`);
}

function scheduleHide() {
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidePopover?.();
    toast.hidden = true;
  }, 2000);
}

async function copyToast() {
  if (copying) return;
  const message = toastMessage.textContent;
  const revision = toastRevision;
  copying = true;
  clearTimeout(toastTimer);
  try {
    try { await navigator.clipboard.writeText(message); }
    catch {
      // Older WebKit and local Tauri pages may not expose the Clipboard API.
      const previous = document.activeElement;
      const input = document.createElement('textarea');
      input.value = message;
      input.readOnly = true;
      input.style.cssText = 'position:fixed;opacity:0;width:1px;height:1px;padding:0';
      toast.append(input);
      try {
        input.focus({ preventScroll: true });
        input.select();
        if (!document.execCommand('copy')) throw new Error('复制失败');
      } finally {
        input.remove();
        previous?.focus({ preventScroll: true });
      }
    }
  } catch {
    // Clipboard access is optional; leave the original notification unchanged.
  } finally {
    copying = false;
    if (revision === toastRevision && !toastMessage.matches(':hover, :focus')) scheduleHide();
  }
}

function showToast(message, kind) {
  message = String(message || '').replace(/[。.]+$/, '');
  if (!toast) {
    toast = document.createElement('div');
    toast.className = 'error-toast';
    toast.setAttribute('role', 'alert');
    toast.setAttribute('popover', 'manual');
    toast.hidden = true;
    toastMessage = document.createElement('button');
    toastMessage.type = 'button';
    toastMessage.className = 'toast-message';
    toastMessage.addEventListener('click', copyToast);
    for (const event of ['pointerenter', 'focus']) toastMessage.addEventListener(event, () => clearTimeout(toastTimer));
    for (const event of ['pointerleave', 'blur']) toastMessage.addEventListener(event, scheduleHide);
    toast.append(toastMessage);
    document.body.append(toast);
    const toolbar = document.querySelector('body > header');
    if (toolbar) new ResizeObserver(positionToast).observe(toolbar);
    window.addEventListener('resize', positionToast);
  }
  toastRevision += 1;
  clearTimeout(toastTimer);
  toast.dataset.kind = kind;
  toast.setAttribute('role', kind === 'info' ? 'status' : 'alert');
  toastMessage.textContent = message;
  positionToast();
  toast.hidden = false;
  toast.showPopover?.();
  scheduleHide();
}

export function showError(message) { if (!isExpectedConnectionError(message)) showToast(message, 'error'); }
export function showInfo(message) { showToast(message, 'info'); }

// Polling callers pass an empty message after recovery to allow future alerts.
export function reportError(source, message) {
  if (message && isExpectedConnectionError(message)) return;
  if (!message) {
    reportedErrors.delete(source);
    return;
  }
  if (reportedErrors.get(source) === message) return;
  reportedErrors.set(source, message);
  showError(message);
}
