const { readWorkspace, stateDir } = require('../../features/workspace/store.cjs');
const { join } = require('node:path');
const { entryUrl, loginTargets, testHost } = require('../../../business/config.cjs');
const { projectPageUrl, loginTarget } = require('../../../business/entries.cjs');
const pluginDir = join(__dirname, '../..');

const isWindows = process.platform === 'win32';
const POWERSHELL = join(process.env.SystemRoot || 'C:\\Windows',
  'System32/WindowsPowerShell/v1.0/powershell.exe');
const tools = process.env.CAFE_TOOLS_DIR || join(pluginDir, '..');
const stateFile = join(stateDir, 'state.json');
const logsDir = join(stateDir, 'logs');
const prefsFile = join(stateDir, 'preferences.json');
const origin = process.env.CAFE_WHISTLE_ORIGIN || 'http://127.0.0.1:8899';
const ruleName = 'Cafe 自动代理';

const pacFile = join(stateDir, 'cafe.pac');

module.exports = { pluginDir, isWindows, POWERSHELL, readWorkspace, tools, stateDir, stateFile, logsDir, prefsFile, origin, entryUrl, projectPageUrl, loginTargets, loginTarget, ruleName, testHost, pacFile };
