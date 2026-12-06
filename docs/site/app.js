import { translate } from './i18n.js';

// Release data is resolved at build time, including for private repositories.
// No GitHub credentials or authenticated API calls are sent to the browser.
const repository = document.documentElement.dataset.repository;
let latestRelease;
function renderRelease(release) {
  for (const platform of ['macos', 'windows']) {
    const asset = release[platform];
    if (!asset) continue;
    const url = new URL(asset.url);
    if (url.origin !== 'https://github.com' || !url.pathname.startsWith(`/${repository}/releases/download/`)) continue;
    const button = document.querySelector(`[data-download="${platform}"]`);
    button.href = url.href;
    button.textContent = translate('download.install', { platform: platform === 'macos' ? 'macOS' : 'Windows' });
    button.setAttribute('aria-label', translate('download.assetLabel', { name: asset.name }));
  }
  if (release.version) document.querySelector('#release-status').textContent = translate('download.latest', { version: release.version });
}
document.addEventListener('site-language-change', () => { if (latestRelease) renderRelease(latestRelease); });
fetch('./downloads.json', { cache: 'no-cache' })
  .then(response => {
    if (!response.ok) throw new Error('release data unavailable');
    return response.json();
  })
  .then(release => { latestRelease = release; renderRelease(release); })
  .catch(() => { /* Keep working Release links when metadata is unavailable. */ });
