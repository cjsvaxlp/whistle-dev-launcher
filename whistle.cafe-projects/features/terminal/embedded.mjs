const container = document.querySelector('#inline-terminal');
const frame = document.querySelector('#terminal-frame');
const projectPage = document.querySelector('#project-page');
let current = '';
let pendingProject = '';
let workspace = '';
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let flow;
let flowFrame;
let flowState;
let slowingFor = 0;
let lastFlowTime;

function slowFlow(time) {
  flowFrame = undefined;
  if (!flow || flow.playState === 'paused') return;
  if (lastFlowTime !== undefined) slowingFor += time - lastFlowTime;
  lastFlowTime = time;
  // Change only playback speed: the same animation keeps its current angle.
  flow.updatePlaybackRate(1 - (2 / 3) * Math.min(slowingFor / 12000, 1));
  if (slowingFor < 12000) flowFrame = requestAnimationFrame(slowFlow);
}

function updateFlow() {
  const state = container.dataset.state;
  cancelAnimationFrame(flowFrame);
  flowFrame = undefined;
  lastFlowTime = undefined;
  if (container.hidden || !['starting', 'running'].includes(state) || reducedMotion.matches) {
    flow?.cancel();
    flow = undefined;
    flowState = undefined;
    return;
  }
  if (!flow) {
    flow = container.animate([
      { '--terminal-border-angle': '0deg' },
      { '--terminal-border-angle': '360deg' },
    ], { duration: 4000, iterations: Infinity, easing: 'linear' });
  }
  if (flowState !== state) {
    slowingFor = 0;
    flow.updatePlaybackRate(1);
    flowState = state;
  }
  if (document.hidden) flow.pause();
  else {
    if (flow.playState === 'paused') flow.play();
    if (state === 'running' && slowingFor < 12000) flowFrame = requestAnimationFrame(slowFlow);
  }
}
document.addEventListener('cafe-projects-updated', event => {
  if (workspace !== event.detail.workspace) {
    workspace = event.detail.workspace || '';
    current = '';
    pendingProject = '';
    frame.removeAttribute('src');
  }
});

function loadFrame(project) {
  if (current === project) return;
  const canReuse = Boolean(current);
  current = project;
  pendingProject = '';
  const change = new CustomEvent('cafe-terminal-project', { cancelable: true, detail: project });
  if (canReuse && frame.contentDocument?.dispatchEvent(change) === false) return;
  frame.src = './terminal.html?' + new URLSearchParams({ project, embedded: '1', workspace });
}

if (projectPage && typeof MutationObserver === 'function') {
  new MutationObserver(() => {
    if (!projectPage.hidden && !container.hidden && pendingProject) {
      loadFrame(pendingProject);
    }
  }).observe(projectPage, { attributes: true, attributeFilter: ['hidden'] });
}

export function showTerminal(project, visible, state) {
  if (state) container.dataset.state = state;
  if (!project || !visible) {
    container.hidden = true;
    if (current) frame.removeAttribute('src');
    current = '';
    pendingProject = '';
    updateFlow();
    return;
  }
  container.hidden = false;
  updateFlow();
  if (projectPage?.hidden) {
    pendingProject = project;
    return;
  }
  loadFrame(project);
}

export function focusTerminal(project) {
  showTerminal(project, true);
  container.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  frame.focus();
}

function updateMotion() {
  updateFlow();
}
document.addEventListener('visibilitychange', updateMotion);
reducedMotion.addEventListener('change', updateMotion);
updateMotion();
