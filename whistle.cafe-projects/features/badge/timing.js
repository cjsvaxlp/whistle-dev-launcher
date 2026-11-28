// Shared by the injected browser script and server confirmation checks.
(function (root) {
  const refreshInterval = 5000;
  const timing = Object.freeze({ refreshInterval, confirmationMaxAge: refreshInterval * 4 });
  if (typeof module !== 'undefined' && module.exports) module.exports = timing;
  else root.__cafeBadgeTiming = timing;
})(typeof window !== 'undefined' ? window : globalThis);
