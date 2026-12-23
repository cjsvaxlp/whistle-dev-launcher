const { createHash } = require('node:crypto');
const { watch } = require('node:fs');
const { basename, dirname } = require('node:path');
const { authorized } = require('../shared/http/http.cjs');
const { logPath } = require('../features/logs/store.cjs');

const allowed = /^\/api\/(?:projects|proxy-mode|logs\/[a-z0-9-]+)$/;

exports.bindPanelLive = (server, parser, readPanelLive) => {
  if (!parser) return;
  server.on('upgrade', (request, socket, head) => {
    const key = request.headers['sec-websocket-key'];
    const protocols = request.headers['sec-websocket-protocol']?.split(/,\s*/);
    if (request.url !== '/api/live' || protocols?.length !== 2 || protocols[0] !== 'cafe-panel'
      || !request.headers.origin || !authorized({ headers: { ...request.headers, 'x-cafe-token': protocols[1] } })
      || request.headers['sec-websocket-version'] !== '13' || !/^[A-Za-z0-9+/]{22}==$/.test(key || '')) {
      return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    }
    const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
      + 'Sec-WebSocket-Protocol: cafe-panel\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    socket.wsExts = '';
    const sender = parser.getSender(socket, false);
    const receiver = parser.getReceiver({ headers: {} }, false, 16384);
    let subscriptions = new Map();
    let publishing = false;
    let alive = true;
    let lastPing = Date.now();
    let logWatcher;
    let watchedLog;
    let logTimer;

    function watchLog() {
      const path = [...subscriptions.keys()].find(key => key.startsWith('/api/logs/'));
      let file;
      try { if (path) file = logPath(path.split('?')[0].slice('/api/logs/'.length)); } catch {}
      if (file === watchedLog && logWatcher) return;
      logWatcher?.close();
      logWatcher = undefined;
      watchedLog = file;
      if (!file) return;
      try {
        const watcher = watch(dirname(file), (_, name) => {
          if (name && name !== basename(file)) return;
          clearTimeout(logTimer);
          logTimer = setTimeout(() => publish(path), 100);
        });
        logWatcher = watcher;
        watcher.on('error', () => {
          watcher.close();
          if (logWatcher === watcher) logWatcher = undefined;
        });
      } catch {
        // The periodic snapshot covers missing directories and watcher failures.
      }
    }

    async function publish(onlyPath) {
      if (publishing || socket.destroyed) return;
      publishing = true;
      try {
        for (const [path, previous] of subscriptions) {
          if (onlyPath && path !== onlyPath) continue;
          const current = subscriptions;
          const { status, data } = await readPanelLive(path);
          if (socket.destroyed || subscriptions !== current) continue;
          const message = JSON.stringify({ path, status, data });
          if (message === previous) continue;
          if (socket.writableLength > 1024 * 1024) return socket.destroy();
          sender.send(message, { mask: false });
          subscriptions.set(path, message);
        }
      } catch {
        socket.destroy();
      } finally { publishing = false; }
    }

    const timer = setInterval(() => {
      if (Date.now() - lastPing >= 5000) {
        if (!alive) return socket.destroy();
        alive = false;
        lastPing = Date.now();
        sender.ping('', { mask: false });
        sender.send('{"heartbeat":true}', { mask: false });
      }
      watchLog();
      publish();
    }, 2000);

    receiver.onData = data => {
      try {
        const { paths, refresh } = JSON.parse(data.toString());
        if (!Array.isArray(paths) || paths.length > 4 || !Array.isArray(refresh)) return socket.destroy();
        const next = new Map();
        for (const path of paths) {
          if (typeof path !== 'string' || !allowed.test(path.split('?')[0])) return socket.destroy();
          const query = new URL(path, 'http://localhost').searchParams;
          if ([...query.keys()].some(key => key !== 'workspace')) return socket.destroy();
          next.set(path, refresh.includes(path) ? undefined : subscriptions.get(path));
        }
        subscriptions = next;
        watchLog();
        publish();
      } catch { socket.destroy(); }
    };
    receiver.onpong = () => { alive = true; };
    receiver.onping = data => sender.pong(data, { mask: false });
    receiver.onclose = () => sender.close(1000, '', false, () => socket.end());
    receiver.onerror = () => socket.destroy();
    sender.on('error', () => socket.destroy());
    socket.on('error', () => socket.destroy());
    socket.once('close', () => {
      clearInterval(timer);
      clearTimeout(logTimer);
      logWatcher?.close();
    });
    socket.on('data', data => receiver.add(data));
    if (head?.length) receiver.add(head);
  });
};
