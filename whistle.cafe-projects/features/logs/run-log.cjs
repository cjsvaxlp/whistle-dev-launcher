const { closeSync, fstatSync, ftruncateSync, openSync, readSync, writeSync } = require('node:fs');

const MAX_SIZE = 4 * 1024 * 1024;

function openLog(file) {
  // Keep the descriptor so archiving the current log cannot redirect a running writer.
  const fd = openSync(file, 'a+');
  let size = fstatSync(fd).size;
  return {
    append(data) {
      const chunk = Buffer.from(data);
      if (size + chunk.length > MAX_SIZE) {
        const tail = Buffer.alloc(Math.min(size, MAX_SIZE / 2));
        readSync(fd, tail, 0, tail.length, size - tail.length);
        const nextLine = tail.indexOf(10);
        const retained = nextLine < 0 ? Buffer.alloc(0) : tail.subarray(nextLine + 1);
        ftruncateSync(fd, 0);
        size = writeSync(fd, retained);
      }
      size += writeSync(fd, chunk.subarray(Math.max(0, chunk.length - (MAX_SIZE - size))));
    },
    truncate() {
      ftruncateSync(fd, 0);
      size = 0;
    },
    close() {
      closeSync(fd);
    },
  };
}

module.exports = { MAX_SIZE, openLog };
