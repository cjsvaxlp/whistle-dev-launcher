export function bindNodeVersionsPage() {
  const entry = document.querySelector('#open-node-versions');
  const page = document.querySelector('#node-version-page');
  const projects = document.querySelector('#project-page');
  const back = document.querySelector('#node-page-back');
  let project = '', workspace = '';
  let wasOpened = false;
  const route = '#node-environment';

  function render() {
    const opened = location.hash === route && Boolean(project);
    const returned = wasOpened && !opened;
    wasOpened = opened;
    page.hidden = !opened;
    projects.hidden = opened;
    if (returned) document.dispatchEvent(new CustomEvent('cafe-node-page-return', {}));
    if (opened) {
      document.querySelector('#node-page-project').textContent = 'cybercafe-' + project;
      document.querySelector('#node-versions').open = true;
      document.dispatchEvent(new CustomEvent('cafe-node-page-open', {}));
      back.focus();
    }
  }
  function returnToProject() {
    const url = new URL(location.href);
    url.hash = '';
    history.replaceState(null, '', url);
    render();
    entry.focus();
  }
  entry.addEventListener('click', event => {
    event.preventDefault?.();
    if (!project) return;
    const url = new URL(location.href);
    url.searchParams.set('project', project);
    history.replaceState(history.state, '', url);
    url.hash = route;
    history.pushState({ ...history.state, cafeNodePage: true }, '', url);
    render();
  });
  back.addEventListener('click', event => {
    event.preventDefault?.();
    if (history.state?.cafeNodePage) history.back();
    else returnToProject();
  });
  window.addEventListener('popstate', render);
  window.addEventListener('hashchange', render);
  document.addEventListener('cafe-projects-updated', event => queueMicrotask(() => {
    const name = document.querySelector('#title').textContent.replace(/^cybercafe-/, '');
    const valid = event.detail.projects?.some(item => item.name === name) ? name : '';
    const changed = project !== valid || workspace !== event.detail.workspace;
    project = valid; workspace = event.detail.workspace;
    entry.hidden = !project;
    if (changed && !page.hidden) returnToProject();
    else if (changed) render();
  }));
}
