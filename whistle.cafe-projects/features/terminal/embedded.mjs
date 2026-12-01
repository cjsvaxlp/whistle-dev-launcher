const container = document.querySelector('#inline-terminal');
const frame = document.querySelector('#terminal-frame');
const projectPage = document.querySelector('#project-page');
let current = '';
let pendingProject = '';
let workspace = '';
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
  current = project;
  pendingProject = '';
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
    return;
  }
  container.hidden = false;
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
  container.dataset.motion = document.hidden ? 'paused' : 'running';
}
document.addEventListener('visibilitychange', updateMotion);
updateMotion();
