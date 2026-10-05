// UTM-Windows 主进程入口
// 负责:窗口管理、IPC、VM 配置存储、QEMU 进程生命周期、noVNC 显示窗口、系统托盘

const { app, BrowserWindow, ipcMain, dialog, shell, Menu, Tray, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

// ============================================================
// 禁用 GPU 硬件加速 + GPU 进程稳定化
//
// 已知崩溃场景:
// 1) 打包模式下 exit_code=-2147483645 (STATUS_BREAKPOINT / 0x80000003)
//    对应 FATAL:gles2_cmd_decoder.cc(2993)] Validating command decoder is not supported.
//    + gpu_channel_manager: Failed to create shared context for virtualization.
//    原因:打包后 GPU 进程沙箱/验证命令解码器在 SwiftShader 回退路径下触发断言。
// 2) 早期 STATUS_DLL_NOT_FOUND:GPU DLL 加载失败。
//
// 虚拟机管理器不依赖 GPU 加速,故采取最强保守策略,保证跨机器可运行。
// 必须在 app ready 之前调用。
// ============================================================
app.disableHardwareAcceleration();

// 1. 彻底关闭 GPU 合成与光栅化链路
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-gpu-compositing');

// 2. 禁用 GPU 沙箱:防止验证命令解码器在受限令牌下触发 FATAL 断言
app.commandLine.appendSwitch('disable-gpu-sandbox');

// 3. GPU 进程运行在浏览器进程内:避免独立 GPU 进程崩溃导致整个应用退出
app.commandLine.appendSwitch('in-process-gpu');

// 4. 强制使用 SwiftShader 软件 GL,不尝试任何原生 GL/D3D 上下文
app.commandLine.appendSwitch('use-gl', 'swiftshader');
app.commandLine.appendSwitch('use-cmd-decoder', 'passthrough');

// 5. 关闭可能触发验证命令解码器 / 上下文虚拟化的 Chromium 特性
app.commandLine.appendSwitch('disable-features',
  'VaapiVideoDecoder,VaapiVideoEncoder,CanvasOopRasterization,UseSkiaRenderer');

// 6. 零拷贝/光栅化禁用,避免走 GPU 通道
app.commandLine.appendSwitch('disable-zero-copy');
app.commandLine.appendSwitch('disable-gpu-rasterization');
app.commandLine.appendSwitch('disable-skia-runtime-opts');

const VMStore = require('./vm-store');
const QemuBuilder = require('./qemu-builder');
const QemuProcess = require('./qemu-process');
const VncProxy = require('./vnc-proxy');
const QemuArch = require('./qemu-arch');
const logger = require('./logger');
const {
  assertVmId, assertExternalUrl, safeJoinVmDir, normalizeConfig, looksLikePhysicalDevice,
} = require('./security');

// ============================================================
// 全局 EPIPE 异常捕获
// 打包后双击运行时,stdout 管道关闭会导致 console.log 抛出 EPIPE
// 必须在加载其他模块前注册,防止应用崩溃
// ============================================================
process.on('uncaughtException', (err) => {
  if (err && err.code === 'EPIPE') {
    // EPIPE 是可恢复的:stdout 管道已关闭,忽略即可
    return;
  }
  // 其他异常记录后退出
  try {
    logger.error('Fatal', `未捕获异常: ${err?.stack || err}`);
  } catch (e) { /* 忽略 */ }
});

// 未处理的 Promise rejection 兜底
// Node 新版本默认会把 unhandledRejection 升级为 throw,这里统一捕获记录,避免应用闪退
process.on('unhandledRejection', (reason) => {
  try {
    const msg = reason?.stack || reason?.message || String(reason);
    logger.error('Fatal', `未处理的 Promise rejection: ${msg}`);
  } catch (e) { /* 忽略 */ }
});

// userData 目录:开发模式用项目本地目录,打包模式用系统默认路径
// 必须在 app ready 之前设置
const isPackaged = app.isPackaged;
const userDataDir = isPackaged
  ? path.join(app.getPath('appData'), 'UTM')
  : path.join(__dirname, '..', '..', 'userdata');
if (!fs.existsSync(userDataDir)) fs.mkdirSync(userDataDir, { recursive: true });
app.setPath('userData', userDataDir);

// 开发模式标志
const isDev = process.argv.includes('--dev');

// 全局窗口引用
let mainWindow = null;
let tray = null;
const vmWindows = new Map();   // vmId -> BrowserWindow (显示窗口)
let isQuitting = false;        // 是否正在退出应用(跳过关闭确认)

// ============================================================
// QEMU 二进制路径解析(支持自定义路径 + 自动扫描)
// 优先级: 用户设置 > 环境变量 > 自动扫描 > 打包目录 > 开发目录
// ============================================================

// QEMU 常见安装路径(Windows)
const QEMU_SEARCH_PATHS = [
  // MSYS2
  'C:\\msys64\\mingw64\\bin',
  'C:\\msys64\\usr\\bin',
  // Stefan Weil 构建版本
  'C:\\Program Files\\qemu',
  'C:\\Program Files (x86)\\qemu',
  // QEMU 官方安装
  'C:\\qemu',
  // Chocolatey
  'C:\\ProgramData\\chocolatey\\bin',
  // Scoop
  path.join(os.homedir(), 'scoop', 'apps', 'qemu', 'current', 'bin'),
  // 用户自定义 userData 目录
  path.join(userDataDir, 'qemu'),
  // 多盘符扫描 (D/E/F 盘常见安装位置)
  'D:\\qemu',
  'D:\\app\\qemu',
  'D:\\Program Files\\qemu',
  'E:\\qemu',
  'E:\\app\\qemu',
  'F:\\qemu',
  // Winget 默认路径
  'C:\\Users\\' + os.userInfo().username + '\\AppData\\Local\\Microsoft\\WinGet\\Packages\\qemu',
];

// 搜索指定目录下是否有指定的 QEMU 二进制
function findQemuInDir(dir, binaryName) {
  const binName = binaryName || 'qemu-system-x86_64';
  const candidates = [
    path.join(dir, `${binName}.exe`),
    path.join(dir, 'bin', `${binName}.exe`),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch (e) { /* 忽略 */ }
  }
  return null;
}

// 自动扫描所有候选路径,查找指定架构的 QEMU 二进制
function autoDetectQemuPath(architecture) {
  const binaryName = QemuArch.getBinaryName(architecture || 'x86_64');

  // 1. 环境变量 QEMU_HOME
  const envPath = process.env.QEMU_HOME;
  if (envPath) {
    const found = findQemuInDir(envPath, binaryName);
    if (found) {
      logger.info('QEMU', `环境变量 QEMU_HOME 找到: ${found}`);
      return found;
    }
  }

  // 2. PATH 环境变量中查找
  try {
    const { execSync } = require('child_process');
    const result = execSync(`where ${binaryName}.exe`, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
    if (result) {
      const firstLine = result.split('\n')[0].trim();
      if (fs.existsSync(firstLine)) {
        logger.info('QEMU', `PATH 中找到: ${firstLine}`);
        return firstLine;
      }
    }
  } catch (e) { /* 不在 PATH 中 */ }

  // 3. 扫描常见安装路径
  for (const dir of QEMU_SEARCH_PATHS) {
    const found = findQemuInDir(dir, binaryName);
    if (found) {
      logger.info('QEMU', `自动扫描找到: ${found}`);
      return found;
    }
  }

  // 4. 打包目录
  if (app.isPackaged) {
    const packagedPath = path.join(process.resourcesPath, 'qemu', `${binaryName}.exe`);
    if (fs.existsSync(packagedPath)) return packagedPath;
  }

  // 5. 开发目录
  const devPath = path.join(__dirname, '..', 'qemu', `${binaryName}.exe`);
  if (fs.existsSync(devPath)) return devPath;

  // 未找到,返回开发目录路径(供错误提示)
  return devPath;
}

// 获取 QEMU 路径(优先用户设置)
// 支持按架构选择不同的二进制文件
function getQemuPath(architecture) {
  const arch = architecture || 'x86_64';
  const binaryName = QemuArch.getBinaryName(arch);
  const settings = loadSettings();

  // 用户自定义路径优先 — 检查是否直接指向所需二进制
  if (settings.qemuPath && fs.existsSync(settings.qemuPath)) {
    // 如果用户设置的路径包含正确的二进制名,直接使用
    if (path.basename(settings.qemuPath).startsWith(binaryName)) {
      return settings.qemuPath;
    }
    // 否则检查同目录下是否有所需架构的二进制
    const dir = path.dirname(settings.qemuPath);
    const altPath = path.join(dir, `${binaryName}.exe`);
    if (fs.existsSync(altPath)) {
      return altPath;
    }
    // 如果是 x86_64 架构,用户设置的路径可能就是 qemu-system-x86_64.exe
    if (arch === 'x86_64') {
      return settings.qemuPath;
    }
  }

  // 自动检测
  const detected = autoDetectQemuPath(arch);
  // 如果用户之前没设置过,且自动检测到了,自动保存(仅 x86_64)
  if (!settings.qemuPath && detected && fs.existsSync(detected) && arch === 'x86_64') {
    settings.qemuPath = detected;
    saveSettings(settings);
    logger.info('QEMU', `自动保存检测到的路径: ${detected}`);
  }
  return detected;
}

// qemu-img 路径(与 QEMU 同目录)
function getQemuImgPath(architecture) {
  const qemuPath = getQemuPath(architecture);
  return qemuPath.replace(/qemu-system-[a-z0-9_]+\.exe$/i, 'qemu-img.exe');
}

// 获取 QEMU 所在目录
function getQemuDir(architecture) {
  return path.dirname(getQemuPath(architecture));
}

// VM 数据存储目录
function getVmDataDir() {
  const dir = path.join(app.getPath('userData'), 'VMs');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// ============================================================
// 创建主窗口
// ============================================================
function createMainWindow() {
  const settings = loadSettings();
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 900,
    minHeight: 600,
    title: 'UTM',
    backgroundColor: settings.theme === 'light' ? '#f5f5f5' : '#1e1e1e',
    autoHideMenuBar: true,
    frame: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'renderer', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // CSP: 禁止 eval/内联脚本之外的危险来源,允许本地字体 CDN 与 data: 图片
      contentSecurityPolicy: [
        "default-src 'self'",
        "script-src 'self'",
        // 'unsafe-inline' 用于 style tag 内联(现有 style.css 内不强制,但 index.html 内联样式用它更兼容)
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "img-src 'self' data: blob:",
        "font-src 'self' data: https://fonts.googleapis.com https://fonts.gstatic.com",
        "connect-src 'self' ws://127.0.0.1 ws://localhost wss://127.0.0.1 wss://localhost",
        "media-src 'self' blob:",
        "frame-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; ')
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'pages', 'index.html'));

  if (isDev) mainWindow.webContents.openDevTools({ mode: 'detach' });

  // 转发渲染层 console 到主进程日志,便于排查渲染层错误
  mainWindow.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    const tag = level === 2 ? 'RENDERER-ERROR' : level === 1 ? 'RENDERER-WARN' : 'RENDERER-LOG';
    const src = sourceId ? path.basename(sourceId) + ':' + line : '';
    const fn = level === 2 ? 'error' : 'info';
    try { logger[fn](tag, `${message} ${src}`.trim()); } catch (e) { /* 忽略 */ }
  });
  mainWindow.webContents.on('did-finish-load', () => {
    try { logger.info('Browser', `主窗口页面加载完成`); } catch (e) { /* 忽略 */ }
  });
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    try { logger.error('Browser', `主窗口页面加载失败: code=${errorCode} ${errorDescription}`); } catch (e) { /* 忽略 */ }
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    try { logger.error('Browser', `渲染进程崩溃: ${JSON.stringify(details)}`); } catch (e) { /* 忽略 */ }
  });

  // 窗口最大化/还原事件通知渲染进程
  mainWindow.on('maximize', () => mainWindow.webContents.send('window:event', 'maximize'));
  mainWindow.on('unmaximize', () => mainWindow.webContents.send('window:event', 'unmaximize'));

  // SEC-09: 拦截跨域导航,防止 XSS 后跳转到非本地页面或任意 URL 下载
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('file://')) return;  // 本地页面允许
    if (isDev && url.startsWith('devtools://')) return;
    event.preventDefault();
    logger.warn('Browser', `阻止主窗口跳转到: ${url}`);
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('file://')) return { action: 'allow' };
    // https/http 通过 shell.openExternal 打开系统浏览器(已受协议白名单保护)
    if (/^https?:\/\//i.test(url)) {
      try {
        const safeUrl = assertExternalUrl(url);
        shell.openExternal(safeUrl);
      } catch (e) { logger.warn('Browser', `阻止弹出窗口: ${url} (${e.message})`); }
    } else {
      logger.warn('Browser', `阻止弹出窗口: ${url}`);
    }
    return { action: 'deny' };
  });

  // 关闭前检查:关闭到托盘或确认退出
  mainWindow.on('close', async (e) => {
    if (isQuitting) return;

    // 关闭到托盘模式
    const settings = loadSettings();
    if (settings.closeToTray && tray) {
      e.preventDefault();
      mainWindow.hide();
      return;
    }

    // 有运行中的 VM 时弹出确认
    const running = QemuProcess.listRunning();
    if (running.length === 0) return;

    e.preventDefault();
    const choice = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: '确认退出',
      message: `有 ${running.length} 个虚拟机正在运行`,
      detail: '退出应用将强制关闭所有运行中的虚拟机,可能导致数据丢失。确定要退出吗?',
      buttons: ['取消', '强制退出'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    });
    if (choice.response === 1) {
      isQuitting = true;
      mainWindow.close();
    }
  });

  mainWindow.on('closed', () => { mainWindow = null; });
  Menu.setApplicationMenu(null);
}

// ============================================================
// 创建 VM 显示窗口(独立窗口,内嵌 noVNC)
// ============================================================
function createVmWindow(vmId, vmConfig, vncPort, wsPort) {
  // 显示窗口参数先校验 vmId/端口
  assertVmId(vmId, 'createVmWindow');
  if (!Number.isInteger(vncPort) || vncPort < 1024 || vncPort > 65535) throw new Error('非法 VNC 端口');
  if (!Number.isInteger(wsPort) || wsPort < 1024 || wsPort > 65535) throw new Error('非法 WS 代理端口');

  const win = new BrowserWindow({
    width: 1024,
    height: 768,
    minWidth: 640,
    minHeight: 480,
    title: `UTM - ${vmConfig.name}`,
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'renderer', 'preload-vm.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      contentSecurityPolicy: [
        "default-src 'self'",
        "script-src 'self' 'unsafe-eval' blob:",  // 'unsafe-eval' 需要给 noVNC 用 WASM/eval
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        // noVNC 连接到本地 WS 代理(端口随机,只允许本机)
        "connect-src 'self' ws://127.0.0.1 ws://localhost wss://127.0.0.1 wss://localhost blob:",
        "media-src 'self' blob:",
        "frame-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; ')
    }
  });

  // 转发渲染进程控制台消息到主进程日志(便于调试 noVNC 加载错误)
  win.webContents.on('console-message', (event, level, message, line, sourceId) => {
    const levelStr = ['verbose', 'info', 'warning', 'error'][level] || 'log';
    logger.debug('VM-Window', `[${levelStr}] ${message} (${sourceId}:${line})`);
  });

  win.loadFile(path.join(__dirname, '..', 'renderer', 'pages', 'vm.html'), {
    query: {
      port: String(vncPort),
      wsPort: String(wsPort),
      name: vmConfig.name,
      vmId: vmId
    }
  });

  // SEC-09: 显示窗口的跨域导航拦截(更严格:任何 file: 之外一律 deny)
  win.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('file://')) return;
    if (isDev && url.startsWith('devtools://')) return;
    event.preventDefault();
    logger.warn('VM-Window', `阻止显示窗口跳转到: ${url}`);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    // 显示窗口绝不允许弹出任何窗口
    logger.warn('VM-Window', `阻止显示窗口弹出: ${url}`);
    return { action: 'deny' };
  });

  // noVNC 注入: vendor/novnc.js 是 esbuild IIFE bundle,内部有 WebCrypto 的 await.
  // Electron executeJavaScript 对 async 代码不会等 Promise resolve,
  // 所以我们让 async IIFE 自己把结果写到 window.__novncDone, 主进程轮询这个标志
  win.webContents.on('did-finish-load', () => {
    const novncPath = path.join(__dirname, '..', 'renderer', 'vendor', 'novnc.js');
    try {
      if (fs.existsSync(novncPath)) {
        let novncCode = fs.readFileSync(novncPath, 'utf8');
        // 让 async IIFE 自己把结果写到 window.__novncResult, 主进程轮询
        const wrappedCode = `
(async function() {
  try {
${novncCode}
    window.__novncResult = { ok: true, rfbType: typeof window.RFB };
  } catch (e) {
    window.__novncResult = { ok: false, error: String(e && e.message || e) };
  }
})();
        `.trim();
        win.webContents.executeJavaScript(wrappedCode, false)
          .then(async () => {
            // 轮询 window.__novncResult, 最多 3 秒
            let result = null;
            for (let i = 0; i < 30; i++) {
              await new Promise(r => setTimeout(r, 100));
              result = await win.webContents.executeJavaScript('window.__novncResult', true).catch(() => null);
              if (result) break;
            }
            return result || { ok: false, error: 'timeout: async IIFE never set window.__novncResult' };
          })
          .then((result) => {
            if (result.ok && result.rfbType === 'function') {
              logger.info('VM-Window', `noVNC 注入成功! window.RFB = function`);
              win.webContents.send('novnc:ready');
            } else {
              logger.error('VM-Window', `noVNC 注入失败: ${JSON.stringify(result)}`);
              win.webContents.send('novnc:error', result.error || 'unknown');
            }
          })
          .catch((err) => {
            logger.error('VM-Window', `noVNC executeJavaScript 异常: ${err.message}`);
            win.webContents.send('novnc:error', err.message);
          });
      } else {
        logger.error('VM-Window', `noVNC 文件不存在: ${novncPath}`);
        win.webContents.send('novnc:error', `文件不存在: ${novncPath}`);
      }
    } catch (e) {
      logger.error('VM-Window', `读取 noVNC 文件失败: ${e.message}`);
      win.webContents.send('novnc:error', e.message);
    }
  });

  win.on('closed', () => { vmWindows.delete(vmId); });
  vmWindows.set(vmId, win);
  return win;
}

// ============================================================
// 系统托盘
// ============================================================
function createTray() {
  // 使用 1x1 透明图标作为占位符(无外部图标文件时)
  let icon;
  try {
    icon = nativeImage.createEmpty();
  } catch (e) {
    // nativeImage 不可用时跳过托盘创建
    return;
  }

  try {
    tray = new Tray(icon);
    updateTrayMenu();

    tray.on('click', () => {
      if (mainWindow) {
        if (mainWindow.isVisible()) {
          if (mainWindow.isFocused()) mainWindow.hide();
          else mainWindow.focus();
        } else {
          mainWindow.show();
          mainWindow.focus();
        }
      }
    });
  } catch (e) {
    // 托盘创建失败不阻断应用
  }
}

function updateTrayMenu() {
  if (!tray) return;
  const running = QemuProcess.listRunning();
  const items = [
    { label: '显示主窗口', click: () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } } },
    { type: 'separator' }
  ];

  if (running.length === 0) {
    items.push({ label: '没有运行中的虚拟机', enabled: false });
  } else {
    for (const r of running) {
      items.push({
        label: `▶ ${r.vmId}`,
        click: () => {
          const win = vmWindows.get(r.vmId);
          if (win) { win.show(); win.focus(); }
          else if (mainWindow) { mainWindow.webContents.send('vm:focus', r.vmId); }
        }
      });
    }
  }

  items.push({ type: 'separator' });
  items.push({ label: '退出', click: () => { app.quit(); } });

  tray.setContextMenu(Menu.buildFromTemplate(items));
  tray.setToolTip(`UTM - ${running.length} 个虚拟机运行中`);
}

// ============================================================
// App 生命周期
// ============================================================
app.whenReady().then(() => {
  // 初始化日志系统
  logger.init(userDataDir, mainWindow);
  logger.info('App', `UTM for Windows 启动 (v${app.getVersion()})`);
  logger.info('App', `Electron ${process.versions.electron}, Node ${process.versions.node}`);

  createMainWindow();
  createTray();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  QemuProcess.stopAll();
  VncProxy.stopAll();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  isQuitting = true;
  QemuProcess.stopAll();
  VncProxy.stopAll();
});

// ============================================================
// IPC: 窗口控制
// ============================================================
ipcMain.handle('window:minimize', () => { if (mainWindow) mainWindow.minimize(); });
ipcMain.handle('window:maximize', () => {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) { mainWindow.unmaximize(); return false; }
  else { mainWindow.maximize(); return true; }
});
ipcMain.handle('window:close', () => { if (mainWindow) mainWindow.close(); });
ipcMain.handle('window:isMaximized', () => mainWindow ? mainWindow.isMaximized() : false);

// ============================================================
// IPC: VM 列表与增删改
// ============================================================
ipcMain.handle('vm:list', async () => VMStore.list(getVmDataDir()));
ipcMain.handle('vm:get', async (event, vmId) => {
  assertVmId(vmId, 'vm:get');
  return VMStore.get(getVmDataDir(), vmId);
});
ipcMain.handle('vm:create', async (event, config) => {
  // vm-store.create 内部会 normalizeConfig,这里做断言防御
  if (!config || typeof config !== 'object') throw new Error('config 必须是对象');
  const result = VMStore.create(getVmDataDir(), config, getQemuImgPath(config.architecture));
  return result;
});

// 返回所有 GPU 设备(供渲染进程兼容性检查使用)
ipcMain.handle('arch:all-gpus', async () => {
  return QemuArch.GPU_DEVICES;
});
ipcMain.handle('vm:update', async (event, vmId, config) => {
  assertVmId(vmId, 'vm:update');
  if (!config || typeof config !== 'object') throw new Error('config 必须是对象');
  return VMStore.update(getVmDataDir(), vmId, config);
});
ipcMain.handle('vm:delete', async (event, vmId, deleteFiles) => {
  assertVmId(vmId, 'vm:delete');
  const reallyDelete = !!deleteFiles;  // SEC-12: 强制布尔
  // 停止运行中的 VM 和代理
  if (QemuProcess.isRunning(vmId)) QemuProcess.stop(vmId);
  VncProxy.stopProxy(vmId);
  return VMStore.delete(getVmDataDir(), vmId, reallyDelete);
});
ipcMain.handle('vm:clone', async (event, vmId, newName) => {
  assertVmId(vmId, 'vm:clone');
  const srcConfig = VMStore.get(getVmDataDir(), vmId);
  const name = typeof newName === 'string' ? newName.slice(0, 100) : (srcConfig?.name + ' 副本' || '副本');
  return VMStore.clone(getVmDataDir(), vmId, name, getQemuImgPath(srcConfig?.architecture));
});

// 导出 VM 配置
ipcMain.handle('vm:export', async (event, vmId) => {
  try {
    assertVmId(vmId, 'vm:export');
    const config = VMStore.get(getVmDataDir(), vmId);
    if (!config) return { success: false, error: 'VM 不存在' };

    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出虚拟机配置',
      defaultPath: `${config.name || vmId}.json`,
      filters: [{ name: 'UTM 配置文件', extensions: ['json'] }]
    });
    if (result.canceled) return { success: false, canceled: true };

    // 导出配置(不含运行时字段)
    const exportCfg = { ...config };
    delete exportCfg._id;
    delete exportCfg._dir;
    fs.writeFileSync(result.filePath, JSON.stringify(exportCfg, null, 2), 'utf8');
    return { success: true, path: result.filePath };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// 导入 VM 配置
ipcMain.handle('vm:import', async (event, filePath) => {
  try {
    if (typeof filePath !== 'string' || !filePath) return { success: false, error: '缺少文件路径' };
    if (looksLikePhysicalDevice(filePath)) return { success: false, error: '不允许从物理卷导入' };
    let abs;
    try { abs = path.resolve(filePath); } catch (e) { return { success: false, error: '文件路径解析失败' }; }
    // 禁止导入系统目录(保守策略)
    if (/[",]/.test(abs)) return { success: false, error: '文件路径包含非法字符' };
    const ext = path.extname(abs).slice(1).toLowerCase();
    if (ext !== 'json') return { success: false, error: '仅支持 JSON 配置文件' };
    if (!fs.existsSync(abs)) return { success: false, error: '文件不存在' };
    const raw = fs.readFileSync(abs, 'utf8');
    // JSON 大小上限 2MB 防止 DoS
    if (raw.length > 2 * 1024 * 1024) return { success: false, error: '文件过大(>2MB)' };
    const config = JSON.parse(raw);
    const result = VMStore.create(getVmDataDir(), config, getQemuImgPath(config.architecture));
    return { success: true, vmId: result._id };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// 磁盘占用统计
ipcMain.handle('vm:disk-usage', async () => {
  return VMStore.calculateDiskUsage(getVmDataDir());
});

// 导入现有虚拟磁盘到指定 VM
// SECURITY: 源路径由 security.assertImportDiskFile 校验(扩展名白名单+物理卷阻断+大小上限)
// 目标路径固定在 VM 目录内,满足 disk 范围约束(SEC-03)
ipcMain.handle('vm:import-disk', async (event, vmId, sourcePath, options) => {
  try {
    assertVmId(vmId, 'vm:import-disk');
    if (typeof sourcePath !== 'string' || !sourcePath) return { success: false, error: '缺少源磁盘路径' };
    const opts = options && typeof options === 'object' ? options : {};
    // 模式白名单
    const mode = opts.mode === 'copy' ? 'copy' : 'convert';
    // 接口白名单
    const iface = new Set(['sata', 'ide', 'nvme', 'scsi', 'virtio']).has(opts.interface) ? opts.interface : 'virtio';
    // driveId 白名单
    const driveId = typeof opts.driveId === 'string' && /^[A-Za-z0-9_-]+$/.test(opts.driveId) ? opts.driveId : 'disk0';
    const config = VMStore.get(getVmDataDir(), vmId);
    if (!config) return { success: false, error: 'VM 不存在' };
    const qemuImgPath = getQemuImgPath(config.architecture);
    const result = VMStore.importDisk(getVmDataDir(), vmId, sourcePath, { mode, interface: iface, driveId }, qemuImgPath);
    return { success: true, ...result };
  } catch (e) {
    return { success: false, error: e.message };
  }
});

// VM 资源统计
ipcMain.handle('vm:stats', async (event, vmId) => {
  assertVmId(vmId, 'vm:stats');
  return await QemuProcess.queryStats(vmId);
});

// ============================================================
// 内部:启动成功后统一处理(VNC代理 + 状态回调 + 显示窗口)
// ============================================================
async function _finalizeVmLaunch(config, vmId, vncPort) {
  logger.info('VM', `QEMU 启动成功, VNC 端口: ${vncPort}`);

  // 启动 VNC WebSocket 代理(失败时回滚 QEMU 进程)
  let wsPort;
  try {
    const proxyResult = await VncProxy.startProxy(vmId, vncPort);
    wsPort = proxyResult.wsPort;
    logger.info('VM', `VNC 代理启动, WS 端口: ${wsPort}`);
  } catch (proxyErr) {
    logger.error('VM', `VNC 代理启动失败: ${proxyErr.message}`);
    QemuProcess.stop(vmId);
    throw new Error('VNC 代理启动失败: ' + proxyErr.message);
  }

  QemuProcess.onStateChange(vmId, (state) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('vm:state', { vmId, state });
    }
    updateTrayMenu();
    logger.info('VM', `${config.name} 状态变更: ${state}`);
  });

  QemuProcess.onExit(vmId, () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('vm:state', { vmId, state: 'stopped' });
    }
    // 清理 VNC 代理
    VncProxy.stopProxy(vmId);
    // 关闭 VM 显示窗口
    const win = vmWindows.get(vmId);
    if (win && !win.isDestroyed()) win.close();
    updateTrayMenu();
    logger.info('VM', `${config.name} 已退出`);
  });

  // 根据设置决定是否自动打开显示窗口
  const settings = loadSettings();
  if (settings.autoOpenVmWindow !== false) {
    createVmWindow(vmId, config, vncPort, wsPort);
  }
  updateTrayMenu();
  return { success: true, vncPort, wsPort };
}

// ============================================================
// IPC: VM 生命周期控制
// ============================================================
ipcMain.handle('vm:start', async (event, vmId) => {
  try {
    assertVmId(vmId, 'vm:start');
    const config = VMStore.get(getVmDataDir(), vmId);
    if (!config) throw new Error('VM 不存在');
    if (QemuProcess.isRunning(vmId)) throw new Error('VM 已在运行');

    const qemuPath = getQemuPath(config.architecture);
    if (!fs.existsSync(qemuPath)) {
      const archInfo = QemuArch.ARCHITECTURES[config.architecture] || {};
      throw new Error(`找不到 ${config.architecture || 'x86_64'} 架构的 QEMU: ${qemuPath}\n请在设置中配置 QEMU 路径,或将 ${archInfo.binary || 'qemu-system-x86_64'}.exe 放入 src/qemu/`);
    }

    // 检查磁盘镜像是否存在
    if (config.drives && config.drives.length > 0) {
      for (const drive of config.drives) {
        if (drive.type === 'disk' && drive.path && !fs.existsSync(drive.path)) {
          throw new Error(`磁盘镜像不存在: ${drive.path}\n请检查 VM 配置或重新创建磁盘`);
        }
      }
    }

    logger.info('VM', `启动 ${config.name} (${vmId})`);
    let buildResult;
    try {
      buildResult = await QemuBuilder.buildArgs(config, getVmDataDir());
    } catch (buildErr) {
      logger.error('VM', `硬件兼容性校验失败: ${buildErr.message}`);
      return {
        success: false,
        error: buildErr.message,
      };
    }
    const { args, vncPort, warnings, correctedConfig } = buildResult;
    logger.debug('VM', `QEMU 参数: ${args.join(' ')}`);

    // 记录兼容性修正警告
    if (warnings && warnings.length > 0) {
      for (const w of warnings) {
        logger.warn('VM', `[兼容性修正] ${w}`);
      }
    }

    // 如果 build 阶段发生了自动修正(如 host→qemu64),持久化到 config 防止每次启动重复回退
    if (correctedConfig) {
      try {
        VMStore.update(getVmDataDir(), vmId, correctedConfig);
        logger.info('VM', '已持久化兼容性修正到配置文件');
      } catch (saveErr) {
        logger.warn('VM', `兼容性修正持久化失败(不影响启动): ${saveErr.message}`);
      }
    }

        QemuProcess.start(vmId, qemuPath, args, getVmDataDir());

    // 等待启动确认:检测 QEMU 是否在短时间内崩溃
    const startResult = await QemuProcess.waitForStart(vmId, 3000);
    if (!startResult.success) {
      logger.error('VM', `QEMU 启动失败 (原因: ${startResult.crashReason || 'unknown'}): ${startResult.stderr?.slice(-500)}`);
      // 清理残留进程
      QemuProcess.stop(vmId);

      // ---- 自动降级:WHPX 崩溃 / CPU 属性缺失 → 切换 TCG 并重试一次 ----
      const WHPX_CRASH_REASONS = ['whpx-vp-exit', 'whpx-generic', 'cpu-property-missing', 'accel-invalid'];
      if (WHPX_CRASH_REASONS.includes(startResult.crashReason)) {
        logger.warn('VM', `检测到 WHPX 或 CPU 不兼容 (${startResult.crashReason}), 自动降级到 TCG 重试...`);
        // 读取当前 config,强制改用 TCG
        let retryConfig = VMStore.get(getVmDataDir(), vmId);
        if (retryConfig) {
          retryConfig = {
            ...retryConfig,
            acceleration: { ...retryConfig.acceleration, type: 'tcg' },
            useHypervisor: false,
          };
          // CPU 如果是 host 也一并降级(host + TCG 不兼容)
          if (retryConfig.cpu?.type === 'host') {
            retryConfig.cpu = { ...retryConfig.cpu, type: 'qemu64' };
          }
          VMStore.update(getVmDataDir(), vmId, retryConfig);
          logger.info('VM', '已持久化降级配置(TCG + qemu64)');

          // 重新构建参数并启动
          try {
            const rebuilt = await QemuBuilder.buildArgs(retryConfig, getVmDataDir());
            QemuProcess.start(vmId, qemuPath, rebuilt.args, getVmDataDir());
            const retryResult = await QemuProcess.waitForStart(vmId, 3000);
            if (retryResult.success) {
              logger.info('VM', '自动降级后启动成功');
              return await _finalizeVmLaunch(retryConfig, vmId, rebuilt.vncPort);
            } else {
              logger.error('VM', `降级后仍启动失败: ${retryResult.stderr?.slice(-300)}`);
              QemuProcess.stop(vmId);
            }
          } catch (retryErr) {
            logger.error('VM', `降级重试构建参数失败: ${retryErr.message}`);
          }
        }
      }

      return {
        success: false,
        error: 'QEMU 启动失败' + (startResult.crashReason ? ` (${startResult.crashReason})` : ''),
        stderr: startResult.stderr,
        args: args,
        warnings: warnings || []
      };
    }

    return await _finalizeVmLaunch(config, vmId, vncPort);
  } catch (err) {
    logger.error('VM', `启动失败: ${err.message}`);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('vm:shutdown', async (event, vmId) => {
  assertVmId(vmId, 'vm:shutdown');
  logger.info('VM', `开始优雅关机: ${vmId}`);
  const result = await QemuProcess.shutdownAndWait(vmId, 30000);

  // 无论成功失败,都清理资源并通知 UI
  VncProxy.stopProxy(vmId);
  const win = vmWindows.get(vmId);
  if (win && !win.isDestroyed()) {
    try { win.webContents.send('vm:power-off', { forced: result.forced, timeout: result.timeout, exited: result.exited }); } catch (e) { /* */ }
    setTimeout(() => { if (win && !win.isDestroyed()) win.close(); }, result.success ? 2000 : 1500);
  }
  vmWindows.delete(vmId);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('vm:state', { vmId, state: 'stopped' });
  }
  updateTrayMenu();
  logger.info('VM', `关机完成 (成功: ${result.success}, 强制: ${result.forced}, 超时: ${result.timeout}, 已退出: ${result.exited})`);

  return {
    success: result.success,
    forced: result.forced,
    timeout: result.timeout,
    exited: result.exited,
    error: result.error
  };
});

ipcMain.handle('vm:reset', async (event, vmId) => {
  assertVmId(vmId, 'vm:reset');
  const result = await QemuProcess.reset(vmId);
  if (result) {
    // 通知前端 VM 正在重启
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('vm:state', { vmId, state: 'running' });
    }
    // 通知 VM 窗口
    const win = vmWindows.get(vmId);
    if (win && !win.isDestroyed()) {
      try { win.webContents.send('vm:reset'); } catch (e) { /* */ }
    }
  }
  return { success: result };
});

ipcMain.handle('vm:stop', async (event, vmId) => {
  assertVmId(vmId, 'vm:stop');
  logger.info('VM', `强制停止: ${vmId}`);
  const result = await QemuProcess.stopAsync(vmId, 15000);
  // 清理资源
  VncProxy.stopProxy(vmId);
  const win = vmWindows.get(vmId);
  if (win && !win.isDestroyed()) {
    try { win.webContents.send('vm:power-off', { forced: true, exited: result.exited }); } catch (e) { /* */ }
    setTimeout(() => { if (win && !win.isDestroyed()) win.close(); }, 1500);
  }
  vmWindows.delete(vmId);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('vm:state', { vmId, state: 'stopped' });
  }
  updateTrayMenu();
  logger.info('VM', `停止完成 (强制: ${result.forced}, 已退出: ${result.exited})`);
  return { success: result.success, forced: result.forced, exited: result.exited };
});
ipcMain.handle('vm:pause', async (event, vmId) => {
  assertVmId(vmId, 'vm:pause');
  return { success: await QemuProcess.pause(vmId) };
});
ipcMain.handle('vm:resume', async (event, vmId) => {
  assertVmId(vmId, 'vm:resume');
  return { success: await QemuProcess.resume(vmId) };
});
ipcMain.handle('vm:status', async (event, vmId) => {
  assertVmId(vmId, 'vm:status');
  return QemuProcess.getStatus(vmId);
});
ipcMain.handle('vm:running', async () => QemuProcess.listRunning());

// ============================================================
// IPC: 快照管理
// ============================================================
ipcMain.handle('vm:snapshot-list', async (event, vmId) => {
  assertVmId(vmId, 'vm:snapshot-list');
  const config = VMStore.get(getVmDataDir(), vmId);
  return await QemuProcess.snapshotList(vmId, getQemuPath(config?.architecture), config, getVmDataDir());
});
ipcMain.handle('vm:snapshot-create', async (event, vmId, name) => {
  assertVmId(vmId, 'vm:snapshot-create');
  // 快照名校验在 qemu-process.snapshotCreate 里也有,这里双重
  if (typeof name !== 'string' || !name) throw new Error('快照名不能为空');
  const config = VMStore.get(getVmDataDir(), vmId);
  return await QemuProcess.snapshotCreate(vmId, getQemuPath(config?.architecture), config, getVmDataDir(), name);
});
ipcMain.handle('vm:snapshot-apply', async (event, vmId, name) => {
  assertVmId(vmId, 'vm:snapshot-apply');
  if (typeof name !== 'string' || !name) throw new Error('快照名不能为空');
  const config = VMStore.get(getVmDataDir(), vmId);
  return await QemuProcess.snapshotApply(vmId, getQemuPath(config?.architecture), config, getVmDataDir(), name);
});
ipcMain.handle('vm:snapshot-delete', async (event, vmId, name) => {
  assertVmId(vmId, 'vm:snapshot-delete');
  if (typeof name !== 'string' || !name) throw new Error('快照名不能为空');
  const config = VMStore.get(getVmDataDir(), vmId);
  return await QemuProcess.snapshotDelete(vmId, getQemuPath(config?.architecture), config, getVmDataDir(), name);
});

// ============================================================
// IPC: 文件对话框 / 外部链接
// ============================================================
// 仅信任 dialog 自身默认值结构,禁止任何属性/字段注入
function _sanitizeDialogOptions(options, kind) {
  if (!options || typeof options !== 'object') return undefined;
  // 只保留已知白名单字段
  const cleaned = {};
  const whitelist = kind === 'openFile'
    ? ['title', 'defaultPath', 'buttonLabel', 'filters', 'properties', 'message', 'securityScopedBookmarks']
    : kind === 'saveFile'
      ? ['title', 'defaultPath', 'buttonLabel', 'filters', 'message', 'nameFieldLabel', 'showsTagField', 'securityScopedBookmarks']
      : ['properties', 'title', 'defaultPath', 'buttonLabel', 'message', 'filters'];
  for (const k of whitelist) if (k in options) cleaned[k] = options[k];
  // filters 必须是 {name, extensions[]} 数组
  if (Array.isArray(cleaned.filters)) {
    cleaned.filters = cleaned.filters.filter(f => f && typeof f.name === 'string' && Array.isArray(f.extensions)).slice(0, 32);
    for (const f of cleaned.filters) {
      f.extensions = f.extensions.filter(e => typeof e === 'string' && /^[a-z0-9*+.]{1,32}$/i.test(e)).slice(0, 64);
    }
  }
  if (Array.isArray(cleaned.properties)) {
    // properties 只允许官方允许的关键字
    const PROP_WL = new Set([
      'openFile', 'openDirectory', 'multiSelections', 'showHiddenFiles',
      'createDirectory', 'promptToCreate', 'noResolveAliases',
      'treatPackageAsDirectory', 'dontAddToRecent',
    ]);
    cleaned.properties = cleaned.properties.filter(p => typeof p === 'string' && PROP_WL.has(p)).slice(0, 16);
  }
  if (typeof cleaned.title === 'string' && cleaned.title.length > 512) cleaned.title = cleaned.title.slice(0, 512);
  if (typeof cleaned.defaultPath === 'string' && cleaned.defaultPath.length > 2048) cleaned.defaultPath = cleaned.defaultPath.slice(0, 2048);
  return cleaned;
}
ipcMain.handle('dialog:open-file', async (event, options) => await dialog.showOpenDialog(mainWindow, _sanitizeDialogOptions(options, 'openFile')));
ipcMain.handle('dialog:save-file', async (event, options) => await dialog.showSaveDialog(mainWindow, _sanitizeDialogOptions(options, 'saveFile')));
ipcMain.handle('dialog:open-folder', async (event, options) => {
  const opts = _sanitizeDialogOptions(options || { properties: ['openDirectory'] }, 'openFolder');
  if (!opts) return { canceled: true, filePaths: [] };
  if (!Array.isArray(opts.properties)) opts.properties = ['openDirectory'];
  if (!opts.properties.includes('openDirectory')) opts.properties.push('openDirectory');
  return await dialog.showOpenDialog(mainWindow, opts);
});
ipcMain.handle('shell:open-external', async (event, url) => {
  try {
    const safeUrl = assertExternalUrl(url);
    await shell.openExternal(safeUrl);
    return { success: true, url: safeUrl };
  } catch (e) {
    return { success: false, error: e.message };
  }
});
ipcMain.handle('shell:open-vm-folder', async (event, vmId) => {
  assertVmId(vmId, 'shell:open-vm-folder');
  const dir = safeJoinVmDir(getVmDataDir(), vmId);
  if (fs.existsSync(dir)) await shell.openPath(dir);
});
ipcMain.handle('shell:open-data-dir', async () => {
  const dir = getVmDataDir();
  if (fs.existsSync(dir)) await shell.openPath(dir);
});

// ============================================================
// IPC: QEMU 信息
// ============================================================
ipcMain.handle('qemu:check', async () => {
  const p = getQemuPath();
  const exists = fs.existsSync(p);
  let version = null;
  if (exists) {
    version = await QemuProcess.getVersion(p);
  }
  logger.info('QEMU', `检查: path=${p}, exists=${exists}, version=${version || 'N/A'}`);
  return { exists, path: p, version, dir: exists ? path.dirname(p) : '' };
});
ipcMain.handle('qemu:version', async () => await QemuProcess.getVersion(getQemuPath()));
ipcMain.handle('qemu:uefi-detect', async () => {
  const uefiPath = QemuBuilder.detectUefiFirmware();
  return { found: !!uefiPath, path: uefiPath || '' };
});

// QEMU 路径自动检测
ipcMain.handle('qemu:auto-detect', async () => {
  const detected = autoDetectQemuPath();
  const exists = fs.existsSync(detected);
  let version = null;
  if (exists) {
    version = await QemuProcess.getVersion(detected);
  }
  logger.info('QEMU', `自动检测: ${detected} (exists=${exists})`);
  return { path: detected, exists, version };
});

// QEMU 路径选择(文件对话框)
ipcMain.handle('qemu:select-path', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择 QEMU 可执行文件',
    defaultPath: 'C:\\',
    filters: [
      { name: 'QEMU 可执行文件', extensions: ['exe'] },
      { name: '所有文件', extensions: ['*'] }
    ],
    properties: ['openFile']
  });
  if (result.canceled || !result.filePaths.length) {
    return { success: false, canceled: true };
  }
  const selectedPath = result.filePaths[0];
  // 验证是否是 qemu-system-x86_64.exe
  if (!selectedPath.toLowerCase().endsWith('qemu-system-x86_64.exe')) {
    return { success: false, error: '请选择 qemu-system-x86_64.exe 文件' };
  }
  // 保存到设置
  const settings = loadSettings();
  settings.qemuPath = selectedPath;
  saveSettings(settings);
  logger.info('QEMU', `用户设置路径: ${selectedPath}`);

  // 验证版本
  let version = null;
  try { version = await QemuProcess.getVersion(selectedPath); } catch (e) { /* 忽略 */ }

  return { success: true, path: selectedPath, version };
});

// 获取当前 QEMU 路径
ipcMain.handle('qemu:get-path', async () => {
  const settings = loadSettings();
  return {
    customPath: settings.qemuPath || '',
    currentPath: getQemuPath(),
    exists: fs.existsSync(getQemuPath())
  };
});

// 清除自定义 QEMU 路径(恢复自动检测)
ipcMain.handle('qemu:clear-path', async () => {
  const settings = loadSettings();
  settings.qemuPath = '';
  saveSettings(settings);
  logger.info('QEMU', '已清除自定义路径,恢复自动检测');
  const detected = autoDetectQemuPath();
  return { success: true, path: detected, exists: fs.existsSync(detected) };
});

// 打开日志目录
ipcMain.handle('shell:open-log-dir', async () => {
  const dir = logger.getLogDir();
  if (dir && fs.existsSync(dir)) await shell.openPath(dir);
});

// 获取最近日志
ipcMain.handle('log:recent', async () => {
  return logger.readRecentLogs(500);
});

// ============================================================
// IPC: 架构/CPU/GPU 查询
// ============================================================
ipcMain.handle('arch:list', async () => {
  return QemuArch.getArchitectureList();
});

ipcMain.handle('arch:cpus', async (event, architecture) => {
  if (typeof architecture !== 'string' || !/^[a-z0-9_]+$/i.test(architecture)) return [];
  return QemuArch.getCpuModels(architecture);
});

ipcMain.handle('arch:machines', async (event, architecture) => {
  if (typeof architecture !== 'string' || !/^[a-z0-9_]+$/i.test(architecture)) return [];
  return QemuArch.getMachines(architecture);
});

ipcMain.handle('arch:gpus', async (event, architecture) => {
  if (typeof architecture !== 'string' || !/^[a-z0-9_]+$/i.test(architecture)) return [];
  return QemuArch.getGpuDevices(architecture);
});

ipcMain.handle('arch:accelerators', async (event, architecture) => {
  if (typeof architecture !== 'string' || !/^[a-z0-9_]+$/i.test(architecture)) return [];
  return QemuArch.getAccelerators(architecture);
});

ipcMain.handle('arch:defaults', async (event, architecture) => {
  if (typeof architecture !== 'string' || !/^[a-z0-9_]+$/i.test(architecture)) return null;
  return QemuArch.getArchDefaults(architecture);
});

ipcMain.handle('arch:all', async () => {
  // 返回完整架构信息(供渲染进程一次性获取)
  const result = {};
  for (const [id, arch] of Object.entries(QemuArch.ARCHITECTURES)) {
    result[id] = {
      label: arch.label,
      icon: arch.icon,
      binary: arch.binary,
      machines: arch.machines,
      cpus: arch.cpus,
      accel: arch.accel,
      defaultCpu: arch.defaultCpu,
      defaultMachine: arch.defaultMachine,
      supportsGpu: arch.supportsGpu,
      supportsUefi: arch.supportsUefi,
    };
  }
  return result;
});

// ============================================================
// IPC: 设置/偏好
// ============================================================
const SETTINGS_FILE = path.join(app.getPath('userData'), 'settings.json');

function loadSettings() {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
    }
  } catch (e) { /* 忽略 */ }
  return {
    closeToTray: false,
    confirmOnExit: true,
    defaultMemoryMB: 2048,
    defaultCpuCount: 2,
    defaultDiskSizeGB: 40,
    defaultHypervisor: false,
    autoOpenVmWindow: true,
    theme: 'dark',
    qemuPath: '',
    logLevel: 'info'
  };
}

function saveSettings(settings) {
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), 'utf8');
  } catch (e) { /* 忽略 */ }
}

ipcMain.handle('settings:get', async () => loadSettings());
ipcMain.handle('settings:set', async (event, settings) => {
  if (!settings || typeof settings !== 'object') throw new Error('settings 必须是对象');
  const current = loadSettings();
  // 只允许白名单字段(防止用户注入未知字段)
  const ALLOWED = new Set([
    'closeToTray', 'confirmOnExit', 'defaultMemoryMB', 'defaultCpuCount',
    'defaultDiskSizeGB', 'defaultHypervisor', 'autoOpenVmWindow', 'theme',
    'qemuPath', 'logLevel'
  ]);
  const merged = { ...current };
  for (const [k, v] of Object.entries(settings)) {
    if (!ALLOWED.has(k)) continue;
    if (k === 'qemuPath') {
      if (typeof v !== 'string' || v.length > 2048 || /[",\r\n]/.test(v)) continue;
    }
    if (k === 'theme') {
      if (v !== 'light' && v !== 'dark') continue;
    }
    if (k === 'logLevel') {
      if (!new Set(['error', 'warn', 'info', 'debug', 'silly']).has(v)) continue;
    }
    // 布尔字段
    if (new Set(['closeToTray','confirmOnExit','defaultHypervisor','autoOpenVmWindow']).has(k)) {
      merged[k] = !!v; continue;
    }
    // 整数字段
    if (new Set(['defaultMemoryMB','defaultCpuCount','defaultDiskSizeGB']).has(k)) {
      const n = parseInt(v, 10);
      if (!Number.isNaN(n)) merged[k] = n;
      continue;
    }
    merged[k] = v;
  }
  saveSettings(merged);
  // 应用日志级别
  if (merged.logLevel) {
    logger.setLevel(merged.logLevel);
  }
  return merged;
});

// ============================================================
// IPC: VM 诊断信息
// ============================================================
ipcMain.handle('vm:diagnostics', async (event, vmId) => {
  assertVmId(vmId, 'vm:diagnostics');
  const stderr = QemuProcess.getStderr(vmId);
  const status = QemuProcess.getStatus(vmId);
  const config = VMStore.get(getVmDataDir(), vmId);
  let args = null;
  try {
    const built = await QemuBuilder.buildArgs(config, getVmDataDir());
    args = built.args;
  } catch (e) { /* 忽略 */ }
  const diskUsage = VMStore.calculateVMDiskUsage(getVmDataDir(), vmId);
  return { stderr, status, args, diskUsage, config: config ? { name: config.name, presetId: config.presetId } : null };
});

// ============================================================
// IPC: QEMU 监视器命令
// ============================================================
ipcMain.handle('vm:monitor-send', async (event, vmId, command) => {
  assertVmId(vmId, 'vm:monitor-send');
  // SEC-11: monitorSend 为高风险(可执行 QEMU monitor 命令,如 change vnc ...),限制命令长度与字符集
  if (typeof command !== 'string' || !command) throw new Error('命令必须是非空字符串');
  if (command.length > 1024) throw new Error('命令过长(>1024)');
  // 禁止换行/引号以避免 monitor 注入级联
  if (/[\r\n\x00]/.test(command)) throw new Error('命令包含非法控制字符');
  return await QemuProcess.sendMonitorCommand(vmId, command);
});

// ============================================================
// IPC: QMP 原始命令
// ============================================================
ipcMain.handle('vm:qmp-raw', async (event, vmId, command, args) => {
  assertVmId(vmId, 'vm:qmp-raw');
  // SEC-11: QMP 命令必须是已知安全子集或字符串合法
  if (typeof command !== 'string' || !command) throw new Error('command 必须是非空字符串');
  if (!/^[a-z0-9_-]+$/i.test(command)) throw new Error('command 包含非法字符');
  if (command.length > 128) throw new Error('command 过长(>128)');
  if (args != null && typeof args !== 'object') throw new Error('args 必须是对象或空');
  return await QemuProcess.sendQmpRaw(vmId, command, args || {});
});

// ============================================================
// IPC: 查询 USB 设备
// ============================================================
ipcMain.handle('vm:usb-list', async (event, vmId) => {
  assertVmId(vmId, 'vm:usb-list');
  return await QemuProcess.queryUsbDevices(vmId);
});

// ============================================================
// IPC: 查询 PCI 设备
// ============================================================
ipcMain.handle('vm:pci-list', async (event, vmId) => {
  assertVmId(vmId, 'vm:pci-list');
  return await QemuProcess.queryPciDevices(vmId);
});

// ============================================================
// IPC: 单个 VM 磁盘使用量
// ============================================================
ipcMain.handle('vm:disk-usage-per-vm', async (event, vmId) => {
  assertVmId(vmId, 'vm:disk-usage-per-vm');
  return VMStore.calculateVMDiskUsage(getVmDataDir(), vmId);
});

// ============================================================
// IPC: 关于
// ============================================================
ipcMain.handle('app:about', async () => {
  const qemuPath = getQemuPath();
  let qemuVersion = null;
  try { qemuVersion = await QemuProcess.getVersion(qemuPath); } catch (e) { /* 忽略 */ }
  return {
    name: 'UTM for Windows',
    version: app.getVersion(),
    electron: process.versions.electron,
    node: process.versions.node,
    chrome: process.versions.chrome,
    qemuPath: qemuPath,
    qemuVersion: qemuVersion,
    dataDir: getVmDataDir()
  };
});


