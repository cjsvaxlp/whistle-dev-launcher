const { join } = require('node:path');
const { host: HOST, prefixOf } = require('./config.cjs');
const RETURN_HTML = join(__dirname, 'navigation/return.html');
const RETURN_JS = join(__dirname, 'navigation/return.js');
const CMS_SESSION_JS = join(__dirname, 'navigation/cms-session.js');
const CMS_LOGIN_REPLACEMENTS = join(__dirname, 'navigation/cms-login-replacements.json');
const PORTAL_HTML = join(__dirname, 'navigation/portal.html');
const PORTAL_JS = join(__dirname, 'navigation/portal.js');

function navigationRules(projects, ruleUrl) {
  const lines = [
    `${HOST}/__cafe/login-targets.js cafe-projects://business-config`,
    `${HOST}/__cafe/return.js ${ruleUrl('file', RETURN_JS)}`,
    `${HOST}/__cafe/cms-session.js ${ruleUrl('file', CMS_SESSION_JS)}`,
    `${HOST}/__cafe/portal.js ${ruleUrl('file', PORTAL_JS)}`,
    `/^https?:\\/\\/${HOST.replaceAll('.', '\\.')}\\/cybercafe-(?:cms|newcms)\\/[^?]*\\.js(?:\\?.*)?$/ ${ruleUrl('resReplace', CMS_LOGIN_REPLACEMENTS)}`,
  ];
  for (const project of new Set([...projects, 'power', 'cms', 'newcms'])) {
    lines.push(`${HOST}${prefixOf(project)} ${ruleUrl('htmlPrepend', project === 'power' ? PORTAL_HTML : RETURN_HTML)}`);
  }
  // Store the current project before the business app redirects to the shared
  // power login. The cookie survives that redirect; power/cms/newcms are
  // handled separately so this does not overwrite their login target.
  for (const project of projects) {
    if (project === 'power' || project === 'cms' || project === 'newcms') continue;
    lines.push(`${HOST}${prefixOf(project)} resCookies://cafe_project=cybercafe-${project};path=/;max-age=900;secure;samesite=lax`);
  }
  return lines;
}

module.exports = { navigationRules };
