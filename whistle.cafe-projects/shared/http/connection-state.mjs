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
