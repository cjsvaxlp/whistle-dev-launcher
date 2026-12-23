import './live.mjs';
import { showError } from '../shared/toast/toast.mjs';

async function startPanel() {
  const loaded = await Promise.all([
    import('../features/system-proxy/client.mjs'),
    import('../features/cleanup/client.mjs'),
    import('../features/doctor/client.mjs'),
    import('../features/rules/client.mjs'),
    import('../features/projects/client.mjs'),
    import('../features/whistle/client.mjs'),
    import('../features/workspace/selector.mjs'),
    import('../features/workspace/actions.mjs'),
    import('../features/node-versions/client.mjs'),
    import('../features/window-controls/client.mjs'),
    import('../shared/theme/theme.js'),
    import('../features/holidays/client.mjs'),
  ]);
  const [
    { bindProxyMode },
    { bindCleanup },
    { bindDoctor },
    { bindRules },
    { load, setStatus, shouldOpenDirectly },
    { bindWhistleControls },
    { bindWorkspaceSelector },
    { bindWorkspaceActions },
    { bindNodeVersions },
    { bindWindowControls },
    ,
    { bindHolidays },
  ] = loaded;

  bindHolidays();
  bindWindowControls();
  const { showDoctor } = bindDoctor({ load });
  bindRules();
  bindNodeVersions();
  const proxyModeReady = bindProxyMode();
  bindCleanup({ load });
  bindWhistleControls({ load, setStatus, shouldOpenDirectly });

  const { updateWorkspace } = bindWorkspaceActions({ load, showDoctor });
  bindWorkspaceSelector({ updateWorkspace });
  const params = new URLSearchParams(location.search);
  if (!localStorage.getItem('cafe-doctor-seen') && params.get('doctor') !== '0') showDoctor({ auto: true });
  await load();
  await proxyModeReady;
}

function showBootFailure(error) {
  console.error('面板初始化失败', error);
  showError(`面板初始化失败：${error?.message || String(error || '未知错误')}`);
}
startPanel().catch(showBootFailure);
