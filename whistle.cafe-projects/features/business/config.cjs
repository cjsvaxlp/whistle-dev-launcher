const config = require('./config.json');
const origin = new URL(config.origin);
const entryUrl = new URL(config.entryPath, origin).href;
const loginTargets = Object.fromEntries(Object.entries(config.projects).map(([name, project]) => [name, project.target]));
const prefixOf = project => '/' + config.projectPrefix + project + '/';

// One JSON source supplies both Node and the injected browser scripts.
function browserScript() {
  const data = JSON.stringify(config).replace(/</g, '\\u003c');
  return 'window.__cafeBusiness = ' + data + ';\nwindow.__cafeLoginTargets = Object.fromEntries(Object.entries(window.__cafeBusiness.projects).map(([name, project]) => [name, project.target]));';
}

module.exports = { config, entryUrl, loginTargets, prefixOf, testHost: origin.hostname, host: origin.host, browserScript };
