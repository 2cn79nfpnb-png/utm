// 主窗口预加载脚本
// 通过 contextBridge 暴露安全的 IPC 接口给渲染进程

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // 窗口控制
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    onEvent: (callback) => {
      const handler = (event, data) => callback(data);
      ipcRenderer.on('window:event', handler);
      return () => ipcRenderer.removeListener('window:event', handler);
    }
  },

  // VM 增删改查
  vm: {
    list: () => ipcRenderer.invoke('vm:list'),
    get: (vmId) => ipcRenderer.invoke('vm:get', vmId),
    create: (config) => ipcRenderer.invoke('vm:create', config),
    update: (vmId, config) => ipcRenderer.invoke('vm:update', vmId, config),
    delete: (vmId, deleteFiles) => ipcRenderer.invoke('vm:delete', vmId, deleteFiles),
    clone: (vmId, newName) => ipcRenderer.invoke('vm:clone', vmId, newName),
    export: (vmId) => ipcRenderer.invoke('vm:export', vmId),
    import: (filePath) => ipcRenderer.invoke('vm:import', filePath),
    importDisk: (vmId, sourcePath, options) => ipcRenderer.invoke('vm:import-disk', vmId, sourcePath, options),
    diskUsage: () => ipcRenderer.invoke('vm:disk-usage'),
    diskUsagePerVm: (vmId) => ipcRenderer.invoke('vm:disk-usage-per-vm', vmId),
    stats: (vmId) => ipcRenderer.invoke('vm:stats', vmId),
    diagnostics: (vmId) => ipcRenderer.invoke('vm:diagnostics', vmId),
    monitorSend: (vmId, command) => ipcRenderer.invoke('vm:monitor-send', vmId, command),
    qmpRaw: (vmId, command, args) => ipcRenderer.invoke('vm:qmp-raw', vmId, command, args),
    usbList: (vmId) => ipcRenderer.invoke('vm:usb-list', vmId),
    pciList: (vmId) => ipcRenderer.invoke('vm:pci-list', vmId)
  },

  // VM 生命周期控制
  control: {
    start: (vmId) => ipcRenderer.invoke('vm:start', vmId),
    shutdown: (vmId) => ipcRenderer.invoke('vm:shutdown', vmId),
    reset: (vmId) => ipcRenderer.invoke('vm:reset', vmId),
    stop: (vmId) => ipcRenderer.invoke('vm:stop', vmId),
    pause: (vmId) => ipcRenderer.invoke('vm:pause', vmId),
    resume: (vmId) => ipcRenderer.invoke('vm:resume', vmId),
    status: (vmId) => ipcRenderer.invoke('vm:status', vmId),
    running: () => ipcRenderer.invoke('vm:running')
  },

  // 快照
  snapshot: {
    list: (vmId) => ipcRenderer.invoke('vm:snapshot-list', vmId),
    create: (vmId, name) => ipcRenderer.invoke('vm:snapshot-create', vmId, name),
    apply: (vmId, name) => ipcRenderer.invoke('vm:snapshot-apply', vmId, name),
    delete: (vmId, name) => ipcRenderer.invoke('vm:snapshot-delete', vmId, name)
  },

  // 文件对话框
  dialog: {
    openFile: (options) => ipcRenderer.invoke('dialog:open-file', options),
    saveFile: (options) => ipcRenderer.invoke('dialog:save-file', options),
    openFolder: (options) => ipcRenderer.invoke('dialog:open-folder', options)
  },

  // 系统
  shell: {
    openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
    openVmFolder: (vmId) => ipcRenderer.invoke('shell:open-vm-folder', vmId),
    openDataDir: () => ipcRenderer.invoke('shell:open-data-dir'),
    openLogDir: () => ipcRenderer.invoke('shell:open-log-dir')
  },

  // QEMU 信息
  qemu: {
    check: () => ipcRenderer.invoke('qemu:check'),
    version: () => ipcRenderer.invoke('qemu:version'),
    uefiDetect: () => ipcRenderer.invoke('qemu:uefi-detect'),
    autoDetect: () => ipcRenderer.invoke('qemu:auto-detect'),
    selectPath: () => ipcRenderer.invoke('qemu:select-path'),
    getPath: () => ipcRenderer.invoke('qemu:get-path'),
    clearPath: () => ipcRenderer.invoke('qemu:clear-path')
  },

  // 日志
  log: {
    recent: () => ipcRenderer.invoke('log:recent'),
    onMessage: (callback) => {
      const handler = (event, data) => callback(data);
      ipcRenderer.on('log:message', handler);
      return () => ipcRenderer.removeListener('log:message', handler);
    }
  },

  // 架构/CPU/GPU 查询
  arch: {
    list: () => ipcRenderer.invoke('arch:list'),
    cpus: (architecture) => ipcRenderer.invoke('arch:cpus', architecture),
    machines: (architecture) => ipcRenderer.invoke('arch:machines', architecture),
    gpus: (architecture) => ipcRenderer.invoke('arch:gpus', architecture),
    allGpus: () => ipcRenderer.invoke('arch:all-gpus'),
    accelerators: (architecture) => ipcRenderer.invoke('arch:accelerators', architecture),
    defaults: (architecture) => ipcRenderer.invoke('arch:defaults', architecture),
    all: () => ipcRenderer.invoke('arch:all'),
  },

  // 设置/偏好
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (settings) => ipcRenderer.invoke('settings:set', settings)
  },

  // 关于
  about: () => ipcRenderer.invoke('app:about'),

  // 状态变更监听(QEMU 启动/停止事件)
  onStateChange: (callback) => {
    const handler = (event, data) => callback(data);
    ipcRenderer.on('vm:state', handler);
    return () => ipcRenderer.removeListener('vm:state', handler);
  },

  // VM 焦点事件(从托盘点击运行中的 VM)
  onFocusVm: (callback) => {
    const handler = (event, vmId) => callback(vmId);
    ipcRenderer.on('vm:focus', handler);
    return () => ipcRenderer.removeListener('vm:focus', handler);
  }
});
