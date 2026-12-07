// Safari before 16 has AbortController but no AbortSignal.timeout.
if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout !== 'function') {
  AbortSignal.timeout = milliseconds => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('请求超时', 'TimeoutError')), milliseconds);
    return controller.signal;
  };
}

// Share the bounded maintenance window with same-origin embedded terminals.
export function setExpectedDisconnect(active) {
  window.__cafeExpectedDisconnectUntil = active ? Date.now() + 180000 : 0;
}
export function isExpectedDisconnect() {
  let until = window.__cafeExpectedDisconnectUntil || 0;
  try { until = Math.max(until, window.top?.__cafeExpectedDisconnectUntil || 0); } catch {}
  return Date.now() < until;
}
export function isExpectedConnectionError(error) {
  return isExpectedDisconnect() && (/^(Load failed|Failed to fetch|NetworkError(?: when attempting to fetch resource\.)?)$/i.test(error?.message || String(error || ''))
    || ['AbortError', 'TimeoutError'].includes(error?.name));
}
