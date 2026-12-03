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
    // Darwin can reject a group signal during process teardown. Inspect the
    // owned group, skip zombies and signal its remaining same-user members.
    let stdout;
    try {
      ({ stdout } = await run('/bin/ps', ['-axo', 'pgid=,stat=,pid=,uid='], { encoding: 'utf8', timeout: 2000, windowsHide: true }));
    } catch { throw error; }
    const lines = stdout.trim().split('\n').filter(line => line.trim());
    if (!lines.length) throw error;
    const members = [];
    for (const line of lines) {
      const row = line.trim().match(/^(\d+)\s+(\S+)\s+(\d+)\s+(\d+)$/);
      if (!row) throw error;
      if (Number(row[1]) !== pid || row[2].startsWith('Z')) continue;
      if (Number(row[4]) !== process.getuid() || Number(row[3]) < 2 || Number(row[3]) === process.pid) throw error;
      members.push(Number(row[3]));
    }
    let running = false;
    for (const member of members) {
      try {
        process.kill(member, signal);
        running = true;
      } catch (memberError) {
        if (memberError.code !== 'ESRCH') throw memberError;
      }
    }
    return running;
  }
}

module.exports = { signalGroup };
