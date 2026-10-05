// VNC WebSocket 代理
// QEMU 内置 VNC 服务器使用原始 VNC 协议(TCP),
// noVNC 客户端需要 WebSocket 连接,此模块在两者之间桥接。

const WebSocket = require('ws');
const net = require('net');
const logger = require('./logger');

// vmId -> { wsServer, wsPort, vncPort, connections: [] }
const proxies = new Map();

// ============================================================
// 启动 WebSocket 代理
// @returns { wsPort } WebSocket 端口号
// ============================================================
async function startProxy(vmId, vncPort) {
  // 如果已有代理,先停止
  stopProxy(vmId);

  const wsPort = await findFreePort(6080);

  const wsServer = new WebSocket.Server({
    port: wsPort,
    host: '127.0.0.1',
    clientTracking: true,
    maxPayload: 256 * 1024 * 1024  // 256MB,允许大帧
  });

  const entry = { wsServer, wsPort, vncPort, connections: [] };
  proxies.set(vmId, entry);

  // 等待服务器真正开始监听后再返回,避免客户端连接过早导致失败
  await new Promise((resolve, reject) => {
    const onListening = () => { cleanup(); resolve(); };
    const onError = (err) => { cleanup(); reject(err); };
    const cleanup = () => {
      wsServer.removeListener('listening', onListening);
      wsServer.removeListener('error', onError);
    };
    wsServer.on('listening', onListening);
    wsServer.on('error', onError);
  });

  wsServer.on('connection', (ws, req) => {
    // 安全检查:仅允许本地连接
    const ip = req.socket.remoteAddress;
    if (ip !== '127.0.0.1' && ip !== '::1' && ip !== '::ffff:127.0.0.1') {
      ws.close(1008, 'Forbidden');
      return;
    }

    // 创建到 QEMU VNC 的 TCP 连接
    const tcp = net.createConnection(vncPort, '127.0.0.1');
    let connected = false;

    // TCP -> WebSocket
    tcp.on('data', (data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(data, { binary: true });
      }
    });

    // WebSocket -> TCP
    ws.on('message', (data) => {
      if (!tcp.destroyed) {
        tcp.write(Buffer.from(data));
      }
    });

    // 连接关闭处理
    ws.on('close', () => {
      if (!tcp.destroyed) tcp.destroy();
      entry.connections = entry.connections.filter(c => c !== ws);
    });

    ws.on('error', () => {
      if (!tcp.destroyed) tcp.destroy();
    });

    tcp.on('connect', () => {
      connected = true;
    });

    tcp.on('close', () => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1001, 'VNC server disconnected');
      }
    });

    tcp.on('error', (err) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.close(1011, 'VNC connection error');
      }
    });

    entry.connections.push(ws);
  });

  wsServer.on('error', (err) => {
    logger.error('VNC-Proxy', `vmId=${vmId} WebSocket 服务器错误: ${err.message}`);
  });

  return { wsPort };
}

// ============================================================
// 停止代理
// ============================================================
function stopProxy(vmId) {
  const entry = proxies.get(vmId);
  if (!entry) return;

  // 关闭所有 WebSocket 连接
  for (const ws of entry.connections) {
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      ws.close(1001, 'Proxy shutting down');
    }
  }

  // 关闭 WebSocket 服务器
  entry.wsServer.close(() => {
    // 服务器完全关闭
  });

  proxies.delete(vmId);
}

// ============================================================
// 获取代理信息
// ============================================================
function getProxy(vmId) {
  const entry = proxies.get(vmId);
  if (!entry) return null;
  return { wsPort: entry.wsPort, vncPort: entry.vncPort };
}

// ============================================================
// 停止所有代理
// ============================================================
function stopAll() {
  for (const vmId of [...proxies.keys()]) {
    stopProxy(vmId);
  }
}

// ============================================================
// 工具:查找可用端口(异步,正确处理 listen 的异步行为)
// ============================================================
async function findFreePort(start) {
  for (let port = start; port < start + 200; port++) {
    if (await isPortFree(port)) return port;
  }
  return start;  // 回退
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    let settled = false;
    const done = (free) => {
      if (settled) return;
      settled = true;
      server.removeAllListeners();
      resolve(free);
    };
    server.once('listening', () => {
      server.close(() => done(true));
    });
    server.once('error', () => done(false));
    server.listen(port, '127.0.0.1');
  });
}

module.exports = {
  startProxy,
  stopProxy,
  getProxy,
  stopAll,
  findFreePort
};
