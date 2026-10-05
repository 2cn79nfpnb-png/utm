// VM 显示窗口预加载脚本(noVNC 容器)
const { contextBridge, ipcRenderer } = require('electron');

// SEC-10: URL query 参数安全解析
const SAFE_VMID_RE = /^[a-z0-9][a-z0-9._-]*$/i;

function _safePort(raw) {
  if (raw == null) return null;
  const n = parseInt(String(raw), 10);
  if (!Number.isFinite(n) || !Number.isInteger(n)) return null;
  if (n < 1024 || n > 65535) return null;
  return n;
}

function _safeVmId(raw) {
  if (typeof raw !== 'string' || raw.length > 64) return '';
  if (!SAFE_VMID_RE.test(raw)) return '';
  if (raw.startsWith('.') || raw.includes('..') || raw.startsWith('-')) return '';
  return raw;
}

function _safeName(raw) {
  if (typeof raw !== 'string') return '';
  // 截到 128 字符,剔除控制字符
  return raw.replace(/[\u0000-\u001F\u007F]/g, '').slice(0, 128);
}

contextBridge.exposeInMainWorld('vmApi', {
  // 从 URL query 中获取参数
  getParams: () => {
    const params = new URLSearchParams(window.location.search);
    return {
      port: _safePort(params.get('port')),
      wsPort: _safePort(params.get('wsPort')),
      name: _safeName(params.get('name')),
      vmId: _safeVmId(params.get('vmId'))
    };
  },
  // 向主进程发送控制命令(用于工具栏按钮)
  control: {
    shutdown: (vmId) => ipcRenderer.invoke('vm:shutdown', vmId),
    reset: (vmId) => ipcRenderer.invoke('vm:reset', vmId),
    stop: (vmId) => ipcRenderer.invoke('vm:stop', vmId),
    pause: (vmId) => ipcRenderer.invoke('vm:pause', vmId),
    resume: (vmId) => ipcRenderer.invoke('vm:resume', vmId),
    status: (vmId) => ipcRenderer.invoke('vm:status', vmId),
    stats: (vmId) => ipcRenderer.invoke('vm:stats', vmId),
    monitorSend: (vmId, command) => ipcRenderer.invoke('vm:monitor-send', vmId, command),
    usbList: (vmId) => ipcRenderer.invoke('vm:usb-list', vmId)
  },
  // noVNC 注入状态监听(主进程通过 executeJavaScript 注入 noVNC 代码)
  onNovncReady: (callback) => {
    ipcRenderer.on('novnc:ready', () => callback());
  },
  onNovncError: (callback) => {
    ipcRenderer.on('novnc:error', (event, errMsg) => callback(errMsg));
  },
  // 电源状态监听(关机/停止/重启通知)
  onPowerOff: (callback) => {
    ipcRenderer.on('vm:power-off', (event, info) => callback(info));
  },
  onReset: (callback) => {
    ipcRenderer.on('vm:reset', () => callback());
  }
});
