const { createHash } = require('node:crypto');
const { config, prefixOf } = require('../../../business/config.cjs');
const { readState } = require('../projects/store.cjs');
const { recordBrowserReport } = require('./browser-status.cjs');
const { refreshInterval } = require('../badge/timing.js');

exports.bindBadgeSocket = (server, parser) => {
  if (!parser) return;
  const clients = new Set();
  let timer;
  function publish(client, state, now) {
    const local = state?.projects?.[client.project];
    const proof = client.query.get('proof');
    if (proof && local && proof === `${client.project}-${local.port}-${local.pid || 0}` && !client.pinned) {
      client.query.set('since', local.since);
      client.query.set('workspace', state.workspaceId);
    }
    const confirmed = Boolean(proof && recordBrowserReport(state, client.query, client.source, now));
    client.pinned ||= confirmed;
    const message = JSON.stringify({ state, confirmed });
    if (message !== client.lastMessage || now - client.lastSent >= refreshInterval) {
      if (client.socket.writableLength > 65536) return client.socket.destroy();
      client.sender.send(message, { mask: false });
      client.lastMessage = message;
      client.lastSent = now;
    }
  }
  function refresh() {
    const state = readState();
    const now = Date.now();
    for (const client of clients) {
      if (now - client.lastPing >= refreshInterval) {
        if (!client.alive) { client.socket.destroy(); continue; }
        client.alive = false;
        client.lastPing = now;
        client.sender.ping('', { mask: false });
      }
      publish(client, state, now);
    }
  }

  server.on('upgrade', (request, socket, head) => {
    let url;
    try {
      url = new URL(request.originalReq?.url || request.url, config.origin);
    } catch { return socket.destroy(); }
    if (url.protocol === 'wss:') url.protocol = 'https:';
    if (url.protocol === 'ws:') url.protocol = 'http:';
    const source = url.searchParams.get('page');
    const project = url.searchParams.get('project');
    const key = request.headers['sec-websocket-key'];
    if (url.origin !== config.origin || url.pathname !== '/__cafe/status'
      || request.headers.origin !== config.origin || !project || !/^[a-z0-9-]+$/.test(project)
      || !source?.startsWith(prefixOf(project)) || source.startsWith('//')
      || request.headers['sec-websocket-version'] !== '13' || !/^[A-Za-z0-9+/]{22}==$/.test(key || '')) {
      return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    }

    const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
      + 'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    // The channel has no negotiated WebSocket extensions.
    socket.wsExts = '';
    const sender = parser.getSender(socket, false);
    const receiver = parser.getReceiver({ headers: {} }, false, 1024);
    const now = Date.now();
    const client = { socket, sender, project, query: url.searchParams, source: config.origin + source,
      pinned: url.searchParams.has('since') || url.searchParams.has('workspace'),
      alive: true, lastPing: now, lastSent: 0 };
    clients.add(client);
    receiver.onpong = () => { client.alive = true; };
    receiver.onping = data => sender.pong(data, { mask: false });
    receiver.onclose = () => sender.close(1000, '', false, () => socket.end());
    receiver.onerror = () => socket.destroy();
    sender.on('error', () => socket.destroy());
    socket.on('error', () => socket.destroy());
    socket.on('data', data => receiver.add(data));
    socket.once('close', () => {
      clients.delete(client);
      if (!clients.size) {
        clearInterval(timer);
        timer = undefined;
      }
    });
    if (head?.length) receiver.add(head);
    publish(client, readState(), now);
    timer ??= setInterval(refresh, 1000);
  });
};
