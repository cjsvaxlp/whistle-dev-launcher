const { rm } = require('node:fs/promises');
const { join } = require('node:path');

async function removeDependencies(directory) {
  await rm(join(directory, 'node_modules'), { recursive: true, force: true });
}

module.exports = { removeDependencies };
