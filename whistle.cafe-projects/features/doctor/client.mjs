import { showError, showInfo } from '../../shared/toast/toast.mjs';
import { confirmAction, post } from '../../shared/http/client.mjs';

const doctorModal = document.querySelector('#doctor-modal');
const doctorTitle = document.querySelector('#doctor-title');
const doctorState = document.querySelector('#doctor-state');
const doctorList = document.querySelector('#doctor-list');

let doctorRequest;
export function readDoctor() {
  if (!doctorRequest) doctorRequest = fetch('./api/doctor', { cache: 'no-store', signal: AbortSignal.timeout(30000) })
    .then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || '检查失败。');
      return data;
    }).catch(error => {
      if (/Load failed|Failed to fetch|fetch failed|NetworkError/i.test(error.message || '')) throw new Error('体检连接中断，请确认本机 Whistle 正在运行后重新体检。');
      if (error.name === 'TimeoutError') throw new Error('体检超时，请稍后重新体检。');
      throw error;
    }).finally(() => { doctorRequest = null; });
  return doctorRequest;
}

export function bindDoctor({ load }) {
  const help = document.querySelector('#browser-proxy-help');
  const helpButton = document.querySelector('#browser-help-button');
  function positionHelp() {
    if (!help.matches(':popover-open')) return;
    const anchor = helpButton.getBoundingClientRect();
    const box = doctorModal.querySelector('.modal-box').getBoundingClientRect();
    const inset = 12;
    const gap = 8;
    const left = Math.max(inset, box.left + inset);
    const right = Math.min(window.innerWidth - inset, box.right - inset);
    const top = Math.max(inset, box.top + inset);
    const bottom = Math.min(window.innerHeight - inset, box.bottom - inset);
    help.style.width = `${Math.max(0, Math.min(560, right - left))}px`;
    help.style.maxHeight = `${Math.max(0, bottom - top)}px`;
    const width = help.offsetWidth;
    const height = help.offsetHeight;
    const preferredTop = anchor.top - gap - height;
    help.style.left = `${Math.max(left, Math.min(anchor.left, right - width))}px`;
    help.style.top = `${Math.max(top, Math.min(preferredTop, bottom - height))}px`;
  }
  helpButton.addEventListener('click', () => help.togglePopover());
  helpButton.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    help.togglePopover();
  });
  help.addEventListener('toggle', event => {
    helpButton.setAttribute('aria-expanded', String(event.newState === 'open'));
    positionHelp();
  });
  window.addEventListener('resize', positionHelp);
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(positionHelp).observe(doctorModal.querySelector('.modal-box'));
  }
  doctorModal.addEventListener('scroll', positionHelp, true);
  document.querySelector('.doctor-advanced').addEventListener('toggle', event => {
    if (!event.target.open) help.hidePopover?.();
  });


  const FIX_LABELS = {
    'system-proxy': '恢复 Whistle 代理',
    'install-ca': '安装 CA',
    'open-ca': '打开证书设置',
    'write-pac': '生成 PAC',
    'link-plugin': '链接插件',
    'clean-legacy': '清理旧规则',
    sync: '重试同步',
  };

  let repairing = false;
  let automaticAuthorizationAttempted = false;

  async function requestFix(action) {
    const response = await post(`./api/fix/${action}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || '操作失败。');
    return data;
  }

  async function applyFix(action) {
    if (repairing) return;
    if (action === 'clean-legacy' && !await confirmAction('删除体检列出的旧规则？')) return;
    if (action === 'install-ca' && !await confirmAction('在当前用户的系统证书库中信任本机 Whistle 的根证书？')) return;
    repairing = true;
    doctorList.querySelectorAll('button').forEach(button => { button.disabled = true; });
    doctorState.textContent = '正在处理…';
    try {
      const data = await requestFix(action);
      if (!doctorModal.hidden && action !== 'open-ca') await showDoctor();
      doctorState.textContent = data.message || (action === 'system-proxy' ? '已请求恢复 Whistle 代理，请完成系统授权后重新检查。' : '操作已提交。');
      await load();
    } catch (error) {
      doctorState.textContent = error.message;
      showError(error.message);
    } finally {
      repairing = false;
      doctorList.querySelectorAll('button').forEach(button => { button.disabled = false; });
    }
  }

  function renderChecks(data) {
    doctorTitle.textContent = '环境体检 · ' + (data.proxyMode === 'system' ? 'Whistle 代理' : '浏览器代理');
    doctorList.replaceChildren();
    for (const check of data.checks) {
      const item = document.createElement('li');
      const badge = document.createElement('span');
      badge.className = 'badge ' + check.status;
      badge.textContent = check.badge || (check.id === 'pac' && check.status === 'unknown' ? '可选' : { ok: '正常', warn: '注意', fail: '异常', unknown: '待确认' }[check.status] || check.status);
      const text = document.createElement('div');
      text.className = 'check-text';
      const name = document.createElement('b');
      name.textContent = check.label;
      const detail = document.createElement('span');
      detail.textContent = check.detail || '';
      text.append(name, detail);
      if (check.action) {
        const action = document.createElement('span');
        action.className = 'check-action';
        action.textContent = check.action;
        text.append(action);
      }
      item.append(badge, text);
      if (FIX_LABELS[check.fix]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'secondary';
        button.textContent = FIX_LABELS[check.fix];
        button.addEventListener('click', () => applyFix(check.fix));
        item.append(button);
      }
      doctorList.append(item);
    }
    doctorState.textContent = data.ok
      ? data.checks.some(check => check.id === 'proxy' && check.status === 'unknown') ? (data.proxyMode === 'system' ? '代理配置待确认' : '浏览器访问待确认') : '全部正常'
      : '有需要处理的项';
  }

  let checking;
  let autoCloseAllowed = false;
  function showDoctor(options = {}) {
    doctorModal.hidden = false;
    if (checking) {
      if (!options.auto) autoCloseAllowed = false;
      return checking;
    }
    autoCloseAllowed = Boolean(options.auto);
    checking = checkDoctor(options).finally(() => { checking = null; });
    return checking;
  }

  async function checkDoctor({ auto = false, notify = false } = {}) {
    doctorModal.hidden = false;
    doctorState.textContent = '检查中…';
    // Keep the previous findings until the next result is ready. Prevent
    // actions against those findings while the inspection is in progress.
    doctorList.inert = true;
    doctorList.setAttribute('aria-busy', 'true');
    try {
      let data = await readDoctor();
      renderChecks(data);
      const deadline = Date.now() + 30000;
      while (auto && window.cafeDesktop && data.proxyPending && !doctorModal.hidden && Date.now() < deadline) {
        doctorState.textContent = '正在等待系统代理配置完成…';
        await new Promise(resolve => setTimeout(resolve, 1000));
        if (doctorModal.hidden) return;
        data = await readDoctor();
        renderChecks(data);
      }
      if (auto && (doctorModal.hidden || data.proxyPending)) return;
      if (auto && window.cafeDesktop && !automaticAuthorizationAttempted
        && !data.checks.some(check => check.id === 'proxy-mode' && check.status !== 'ok')
        && data.checks.some(check => check.id === 'ca' && check.fix === 'install-ca')) {
        automaticAuthorizationAttempted = true;
        repairing = true;
        doctorState.textContent = '等待证书信任授权…';
        doctorList.querySelectorAll('button').forEach(button => { button.disabled = true; });
        try {
          await requestFix('install-ca');
          data = await readDoctor();
          renderChecks(data);
        } finally {
          repairing = false;
          doctorList.querySelectorAll('button').forEach(button => { button.disabled = false; });
        }
      }
      if (notify) {
        const counts = ['fail', 'warn', 'unknown'].map(status => data.checks.filter(check => check.status === status).length);
        const details = [counts[0] ? `${counts[0]} 项异常` : '', counts[1] ? `${counts[1]} 项需注意` : '', counts[2] ? `${counts[2]} 项待确认` : ''].filter(Boolean);
        showInfo(`检查完成，${details.length ? details.join('，') : '全部正常'}。`);
      }
      if (auto && autoCloseAllowed && data.ok && !data.checks.some(check => check.id === 'proxy' && check.status === 'unknown')) {
        doctorModal.hidden = true;
        localStorage.setItem('cafe-doctor-seen', '1');
      }
    } catch (error) {
      doctorState.textContent = error.message;
      showError(error.message);
    } finally {
      doctorList.inert = false;
      doctorList.removeAttribute('aria-busy');
    }
  }

  document.querySelector('#doctor').addEventListener('click', () => showDoctor());
  document.querySelector('#rerun-doctor').addEventListener('click', () => showDoctor({ notify: true }));
  document.querySelector('#close-doctor').addEventListener('click', () => {
    doctorModal.hidden = true;
    help.hidePopover?.();
    localStorage.setItem('cafe-doctor-seen', '1');
  });
  doctorModal.addEventListener('click', event => {
    if (event.target === doctorModal) {
      doctorModal.hidden = true;
      help.hidePopover?.();
      localStorage.setItem('cafe-doctor-seen', '1');
    }
  });

  return { showDoctor };
}
