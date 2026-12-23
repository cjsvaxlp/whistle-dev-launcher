function createLiveConnection() {
  const listeners = new Map();
  const pending = new Map();
  const paths = () => [...new Set([...listeners.keys(), ...pending.keys()])];
  let socket;
  let timer;
  let suspended = false;
  let token = document.querySelector('meta[name="cafe-token"]').content;

  function disconnect() {
    clearTimeout(timer);
    timer = undefined;
    const previous = socket;
    socket = undefined;
    previous?.close();
  }

  function send() {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ paths: paths(), refresh: [...pending.keys()] }));
  }

  function connect() {
    if (socket || timer !== undefined || suspended || document.hidden || !paths().length) return;
    const url = new URL('./api/live', location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const current = socket = new WebSocket(url, ['cafe-panel', token]);
    const reconnect = () => {
      if (socket !== current) return;
      disconnect();
      const retry = timer = setTimeout(async () => {
        // Whistle generates a new token when its plugin process restarts.
        try {
          const response = await fetch('./api/token', { cache: 'no-store', signal: AbortSignal.timeout(3000) });
          if (response.ok && timer === retry) token = (await response.json()).token || token;
        } catch {}
        if (timer !== retry) return;
        timer = undefined;
        connect();
      }, 2000);
    };
    function armTimeout() {
      clearTimeout(timer);
      timer = setTimeout(reconnect, 15000);
    }
    current.addEventListener('open', () => { if (socket === current) send(); });
    current.addEventListener('close', reconnect);
    current.addEventListener('error', reconnect);
    current.addEventListener('message', event => {
      if (socket !== current) return;
      armTimeout();
      const { path, status, data } = JSON.parse(event.data);
      const response = { ok: status === 200, status, json: async () => data };
      const requests = pending.get(path);
      if (requests?.size) {
        for (const resolve of requests) resolve(response);
        send();
      } else listeners.get(path)?.(response);
    });
    armTimeout();
  }

  window.addEventListener('pagehide', () => { suspended = true; disconnect(); });
  window.addEventListener('pageshow', () => { suspended = false; connect(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) disconnect();
    else connect();
  });

  return {
    read(path, { signal = AbortSignal.timeout(5000) } = {}) {
      return new Promise((resolve, reject) => {
        if (signal.aborted) return reject(signal.reason);
        const requests = pending.get(path) || new Set();
        pending.set(path, requests);
        const remove = () => {
          requests.delete(finish);
          signal.removeEventListener('abort', abort);
          if (!requests.size) pending.delete(path);
        };
        const finish = response => { remove(); resolve(response); };
        const abort = () => { remove(); send(); reject(signal.reason); };
        requests.add(finish);
        signal.addEventListener('abort', abort, { once: true });
        send();
        connect();
      });
    },
    subscribe(path, listener) {
      listeners.set(path, listener);
      send();
      connect();
      return () => {
        if (listeners.get(path) !== listener) return;
        listeners.delete(path);
        if (paths().length) send();
        else disconnect();
      };
    },
  };
}

if (!window.cafeLive) {
  let parentLive;
  if (window.parent !== window) {
    try { parentLive = window.parent.cafeLive; } catch {}
  }
  window.cafeLive = parentLive || createLiveConnection();
}
