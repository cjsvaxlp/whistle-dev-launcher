const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);

// Only call for a process group created and owned by this tool.
async function signalGroup(pid, signal) {
  if (!Number.isSafeInteger(pid) || pid < 2) throw new Error('托管进程组无效。');
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    if (error.code !== 'EPERM') throw error;
    // Darwin skips zombies in killpg1 and may report EPERM when none of the
    // remaining members can receive signals. Never equate EPERM with success
    // unless ps confirms the group is absent or contains only zombies.
    let stdout;
    try {
      ({ stdout } = await run('/bin/ps', ['-axo', 'pgid=,stat='], { encoding: 'utf8', timeout: 2000, windowsHide: true }));
    } catch { throw error; }
    const lines = stdout.trim().split('\n').filter(line => line.trim());
    if (!lines.length) throw error;
    for (const line of lines) {
      const row = line.trim().match(/^(\d+)\s+(\S+)$/);
      if (!row) throw error;
      if (Number(row[1]) === pid && !row[2].startsWith('Z')) throw error;
    }
    return false;
  }
}

module.exports = { signalGroup };
