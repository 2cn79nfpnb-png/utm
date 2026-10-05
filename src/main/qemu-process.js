// QEMU 进程管理
// 启动 / 停止 / QMP 控制接口(关机/重启/暂停/快照)

const { spawn, execFile } = require('child_process');
const net = require('net');
const path = require('path');
const fs = require('fs');
const logger = require('./logger');
const {
  assertVmId, assertSnapshotName, assertDiskPath, looksLikePhysicalDevice,
} = require('./security');

// 运行中的 VM 进程表
// vmId -> { process, qmpPort, state, stateCallbacks: [], exitCallbacks: [] }
const processes = new Map();

// ============================================================
// 启动 QEMU
// ============================================================
function start(vmId, qemuPath, args, dataDir) {
  if (processes.has(vmId)) {
    throw new Error('VM 已在运行');
  }

  const proc = spawn(qemuPath, args, {
    cwd: dataDir,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const entry = {
    process: proc,
    qmpPort: extractQmpPort(args),
    vncPort: extractVncPort(args),
    state: 'running',
    stateCallbacks: [],
    exitCallbacks: [],
    stdout: '',
    stderr: ''
  };
  processes.set(vmId, entry);

  proc.stdout.on('data', (d) => { entry.stdout += d.toString(); });
  proc.stderr.on('data', (d) => { entry.stderr += d.toString(); });

  proc.on('exit', (code, signal) => {
    entry.state = 'stopped';
    for (const cb of entry.exitCallbacks) cb(code, signal);
    for (const cb of entry.stateCallbacks) cb('stopped');
    // 不立即 delete,保留 stderr 用于诊断
    setTimeout(() => processes.delete(vmId), 5000);
  });

  proc.on('error', (err) => {
    entry.stderr += err.message;
    entry.state = 'error';
    for (const cb of entry.stateCallbacks) cb('error');
  });

  return entry;
}

// ============================================================
// 分析崩溃原因,用于自动降级(如 WHPX → TCG)
// ============================================================
function _classifyCrash(stderr, exitCode) {
  const text = (stderr || '').toLowerCase();
  if (/whpx.*unexpected vp exit code/i.test(text)) return 'whpx-vp-exit';
  if (/whpx/i.test(text) && (/failed|error|invalid/i.test(text))) return 'whpx-generic';
  if (/property.*not found/i.test(text)) return 'cpu-property-missing';
  if (/invalid accelerator/i.test(text)) return 'accel-invalid';
  if (/unsupported machine type/i.test(text)) return 'machine-unsupported';
  if (/qmp.*in use|address already in use/i.test(text)) return 'port-in-use';
  if (/could not open|no such file/i.test(text)) return 'file-not-found';
  if (exitCode === 0 || exitCode === null) return 'unknown';
  return 'unknown';
}

// ============================================================
// 等待启动确认(检测 QEMU 是否在短时间内崩溃)
// @returns { success: boolean, stderr: string, crashReason?: string }
// ============================================================
async function waitForStart(vmId, timeoutMs = 3000) {
  const entry = processes.get(vmId);
  if (!entry) return { success: false, stderr: 'VM 未找到' };

  return new Promise((resolve) => {
    let resolved = false;
    const done = (result) => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timer);
      cleanup();
      resolve(result);
    };

    // 如果进程在超时前退出,说明启动失败
    const onExit = (code, signal) => {
      const reason = _classifyCrash(entry.stderr, code);
      done({
        success: false,
        stderr: entry.stderr || `QEMU 进程退出 (code=${code}, signal=${signal})`,
        exitCode: code,
        crashReason: reason,
      });
    };
    const onError = (err) => {
      done({
        success: false,
        stderr: entry.stderr + '\n' + err.message,
        error: err.message,
        crashReason: 'process-error',
      });
    };

    // 超时后认为启动成功(进程仍在运行)
    const timer = setTimeout(() => {
      done({ success: true, stderr: '' });
    }, timeoutMs);

    entry.process.once('exit', onExit);
    entry.process.once('error', onError);

    function cleanup() {
      entry.process.removeListener('exit', onExit);
      entry.process.removeListener('error', onError);
    }
  });
}

// ============================================================
// 获取 VM 的 stderr 日志(用于诊断)
// ============================================================
function getStderr(vmId) {
  const entry = processes.get(vmId);
  if (!entry) return '';
  return entry.stderr || '';
}

// ============================================================
// QMP 命令发送(改进版:正确处理 TCP 数据分片)
// ============================================================
function sendQmpCommand(vmId, command, args = {}) {
  return new Promise((resolve, reject) => {
    const entry = processes.get(vmId);
    if (!entry) return reject(new Error('VM 未运行'));
    if (!entry.qmpPort) return reject(new Error('未启用 QMP'));

    let settled = false;
    let step = 0;
    let buffer = '';
    let timer = null;

    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try { socket.destroy(); } catch (e) { /* 忽略 */ }
      fn(val);
    };

    const socket = net.createConnection(entry.qmpPort, '127.0.0.1', () => {
      // connect 成功:此处仅注册 data 处理
      socket.on('data', (data) => {
        buffer += data.toString();
        // 按换行符分割,处理完整的 JSON 行
        const lines = buffer.split('\n');
        buffer = lines.pop(); // 保留最后不完整的一行

        for (const line of lines) {
          if (!line.trim()) continue;
          let msg;
          try { msg = JSON.parse(line); } catch (e) { continue; }

          // 忽略异步事件(如 RESET, SHUTDOWN)
          if (msg.event) continue;

          if (step === 0) {
            // greeting
            step = 1;
            socket.write(JSON.stringify({ execute: 'qmp_capabilities' }) + '\n');
          } else if (step === 1) {
            // capabilities 响应
            if (msg.return !== undefined) {
              step = 2;
              socket.write(JSON.stringify({ execute: command, arguments: args }) + '\n');
            } else if (msg.error) {
              finish(reject, new Error(msg.error.desc));
              return;
            }
          } else if (step === 2) {
            // 命令响应
            if (msg.error) finish(reject, new Error(msg.error.desc));
            else finish(resolve, msg.return);
            return;
          }
        }
      });
    });

    // 关键修复:'error' 必须在 createConnection 之外同步注册
    // 否则连接失败(ECONNREFUSED)时 connect 回调不执行 → error listener 未注册
    // → socket error 冒泡成 uncaughtException 导致应用闪退
    socket.on('error', (err) => {
      finish(reject, err);
    });

    // 超时
    timer = setTimeout(() => {
      finish(reject, new Error('QMP 命令超时'));
    }, 5000);
    socket.on('close', () => {
      // 连接关闭后兜底:若仍未 settle,以超时错误结束(避免 Promise 悬挂)
      finish(reject, new Error('QMP 连接已关闭'));
    });
  });
}

// ============================================================
// 优雅关机(system_powerdown,按 ACPI 电源按钮)
// 仅发送关机指令,不等待进程退出
// ============================================================
async function shutdown(vmId) {
  try {
    await sendQmpCommand(vmId, 'system_powerdown');
    return true;
  } catch (e) {
    return false;
  }
}

// ============================================================
// 等待 VM 进程退出
// @param timeoutMs 超时时间(毫秒)
// @returns { exited: boolean, code: number|null }
// ============================================================
function waitForExit(vmId, timeoutMs = 30000) {
  return new Promise((resolve) => {
    const entry = processes.get(vmId);
    if (!entry) { resolve({ exited: true, code: null }); return; }

    // 如果进程已经退出
    if (entry.state === 'stopped' || entry.state === 'error') {
      resolve({ exited: true, code: null });
      return;
    }

    let resolved = false;
    const done = (result) => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timer);
      entry.process.removeListener('exit', onExit);
      resolve(result);
    };

    const onExit = (code) => done({ exited: true, code });
    const timer = setTimeout(() => done({ exited: false, code: null }), timeoutMs);

    entry.process.once('exit', onExit);
  });
}

// ============================================================
// 优雅关机并等待退出
// 流程: ACPI 关机 → 等待 timeoutMs → 超时则强制 kill
// @returns { success: boolean, forced: boolean, timeout: boolean }
// ============================================================
async function shutdownAndWait(vmId, timeoutMs = 30000) {
  const entry = processes.get(vmId);
  if (!entry) return { success: false, forced: false, timeout: false, exited: false, error: 'VM 未运行' };

  // 1. 发送 ACPI 关机指令
  const sent = await shutdown(vmId);
  if (!sent) {
    // QMP 不可用,直接强制停止
    const stopResult = await stopAsync(vmId, 10000);
    return { success: stopResult.success, forced: true, timeout: false, exited: stopResult.exited };
  }

  // 2. 等待进程退出(优雅关机)
  const result = await waitForExit(vmId, timeoutMs);

  if (result.exited) {
    return { success: true, forced: false, timeout: false, exited: true };
  }

  // 3. 超时,强制 kill 并等待实际退出
  logger?.warn?.('VM', `优雅关机超时(${timeoutMs}ms),强制终止`);
  const stopResult = await stopAsync(vmId, 10000);
  return { success: stopResult.success, forced: true, timeout: true, exited: stopResult.exited };
}

// ============================================================
// 硬重启(system_reset)
// ============================================================
async function reset(vmId) {
  try {
    await sendQmpCommand(vmId, 'system_reset');
    return true;
  } catch (e) {
    return false;
  }
}

// ============================================================
// 暂停/恢复(stop / cont)
// ============================================================
async function pause(vmId) {
  try {
    await sendQmpCommand(vmId, 'stop');
    const entry = processes.get(vmId);
    if (entry) { entry.state = 'paused'; for (const cb of entry.stateCallbacks) cb('paused'); }
    return true;
  } catch (e) { return false; }
}

async function resume(vmId) {
  try {
    await sendQmpCommand(vmId, 'cont');
    const entry = processes.get(vmId);
    if (entry) { entry.state = 'running'; for (const cb of entry.stateCallbacks) cb('running'); }
    return true;
  } catch (e) { return false; }
}

// ============================================================
// 强制停止(直接 kill 进程)
// ============================================================
function stop(vmId) {
  const entry = processes.get(vmId);
  if (!entry) return false;
  try {
    if (process.platform === 'win32') {
      // SEC-06: 避免 exec(shell) 形式,改用 spawn 数组传参
      const { spawn } = require('child_process');
      const p = entry.process;
      const pid = Number(p && p.pid);
      if (pid && Number.isInteger(pid) && pid > 0) {
        const c = spawn('taskkill', ['/pid', String(pid), '/f', '/t'], { windowsHide: true, stdio: 'ignore' });
        c.on('error', () => {});
      }
    } else {
      entry.process.kill('SIGKILL');
    }
  } catch (e) { /* 可能已退出 */ }
  return true;
}

// ============================================================
// 同步强制停止(阻塞,仅在需要确保进程终止时使用)
// ============================================================
function stopSync(vmId) {
  const entry = processes.get(vmId);
  if (!entry) return false;
  try {
    if (process.platform === 'win32') {
      const { execFileSync } = require('child_process');
      execFileSync('taskkill', ['/pid', entry.process.pid, '/f', '/t'], { stdio: 'ignore', windowsHide: true });
    } else {
      entry.process.kill('SIGKILL');
    }
  } catch (e) { /* 可能已退出 */ }
  return true;
}

// ============================================================
// 检查进程是否仍在运行(通过 PID)
// ============================================================
function isProcessAlive(pid) {
  try {
    if (process.platform === 'win32') {
      const { execFileSync } = require('child_process');
      const output = execFileSync('tasklist', ['/fi', `PID eq ${pid}`, '/nh', '/fo', 'csv'], {
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
        encoding: 'utf-8'
      });
      return output.includes(String(pid));
    } else {
      process.kill(pid, 0);
      return true;
    }
  } catch (e) {
    return false;
  }
}

// ============================================================
// 异步停止:强制 kill 并等待进程实际退出
// @returns { success: boolean, forced: boolean, exited: boolean }
// ============================================================
async function stopAsync(vmId, timeoutMs = 10000) {
  const entry = processes.get(vmId);
  if (!entry) return { success: false, forced: false, exited: false };

  // 如果已经停止
  if (entry.state === 'stopped' || entry.state === 'error') {
    return { success: true, forced: false, exited: true };
  }

  const pid = entry.process.pid;

  // Windows:直接 taskkill /f /t,然后轮询等待进程实际退出
  if (process.platform === 'win32') {
    stopSync(vmId);  // 同步 taskkill 确保命令已发送

    // 轮询等待进程退出(taskkill /f 后进程可能需要几秒才真正退出)
    const pollInterval = 500;
    const maxPolls = Math.ceil(timeoutMs / pollInterval);
    for (let i = 0; i < maxPolls; i++) {
      // 先检查 entry.state(可能已被 exit 事件更新)
      if (entry.state === 'stopped' || entry.state === 'error') {
        return { success: true, forced: true, exited: true };
      }
      // 再检查进程是否存活
      if (!isProcessAlive(pid)) {
        // 进程已退出,但 exit 事件可能还未触发,等待一下
        await new Promise(r => setTimeout(r, 200));
        return { success: true, forced: true, exited: true };
      }
      await new Promise(r => setTimeout(r, pollInterval));
    }

    // 超时仍未退出,再尝试一次
    logger?.warn?.('VM', `进程 ${pid} 在 ${timeoutMs}ms 后仍未退出,重试 taskkill`);
    stopSync(vmId);
    await new Promise(r => setTimeout(r, 2000));
    
    if (entry.state === 'stopped' || !isProcessAlive(pid)) {
      return { success: true, forced: true, exited: true };
    }
    
    // 仍然未退出
    logger?.error?.('VM', `进程 ${pid} 无法终止`);
    return { success: false, forced: true, exited: false };
  }

  // Unix:先 SIGTERM
  try { entry.process.kill('SIGTERM'); } catch (e) { /* */ }

  const result = await waitForExit(vmId, timeoutMs);
  if (result.exited) {
    return { success: true, forced: false, exited: true };
  }

  // 超时,SIGKILL
  entry.process.kill('SIGKILL');
  await waitForExit(vmId, 3000);
  return { success: true, forced: true, exited: true };
}

// 停止所有(应用退出时调用)
function stopAll() {
  for (const vmId of processes.keys()) stop(vmId);
}

// ============================================================
// 状态查询
// ============================================================
function isRunning(vmId) {
  const e = processes.get(vmId);
  return e && (e.state === 'running' || e.state === 'paused');
}

function getStatus(vmId) {
  const e = processes.get(vmId);
  if (!e) return { state: 'stopped' };
  return { state: e.state, pid: e.process.pid, qmpPort: e.qmpPort, vncPort: e.vncPort,
    stderr: e.stderr.slice(-500) };
}

function listRunning() {
  const result = [];
  for (const [vmId, e] of processes) {
    if (e.state === 'running' || e.state === 'paused') {
      result.push({ vmId, state: e.state, pid: e.process.pid });
    }
  }
  return result;
}

// ============================================================
// 状态/退出回调
// ============================================================
function onStateChange(vmId, cb) {
  const e = processes.get(vmId);
  if (e) e.stateCallbacks.push(cb);
}
function onExit(vmId, cb) {
  const e = processes.get(vmId);
  if (e) e.exitCallbacks.push(cb);
}

// ============================================================
// 快照管理(通过 qemu-img 离线操作,需 VM 关机)
// ============================================================
async function snapshotList(vmId, qemuPath, config, dataDir) {
  assertVmId(vmId, 'snapshotList');
  const disk = (config.drives || []).find(d => d.type === 'disk' && d.path);
  if (!disk) return [];
  const qemuImgPath = qemuPath.replace('qemu-system-x86_64.exe', 'qemu-img.exe');
  return new Promise((resolve) => {
    execFile(qemuImgPath, ['snapshot', '-l', disk.path], (err, stdout) => {
      if (err) return resolve([]);
      const lines = stdout.split('\n').slice(2).filter(Boolean);
      const snaps = [];
      for (const line of lines) {
        const m = line.match(/^(\S+)\s+(\S+)\s+(\d+)\s+(.+)$/);
        if (m) snaps.push({ id: m[1], tag: m[2], size: parseInt(m[3]), date: m[4] });
      }
      resolve(snaps);
    });
  });
}

async function snapshotCreate(vmId, qemuPath, config, dataDir, name) {
  assertVmId(vmId, 'snapshotCreate');
  assertSnapshotName(name);
  const disk = (config.drives || []).find(d => d.type === 'disk' && d.path);
  if (!disk) throw new Error('无磁盘');
  const qemuImgPath = qemuPath.replace('qemu-system-x86_64.exe', 'qemu-img.exe');
  return new Promise((resolve, reject) => {
    execFile(qemuImgPath, ['snapshot', '-c', name, disk.path], (err) => {
      if (err) reject(err); else resolve(true);
    });
  });
}

async function snapshotApply(vmId, qemuPath, config, dataDir, name) {
  assertVmId(vmId, 'snapshotApply');
  assertSnapshotName(name);
  const disk = (config.drives || []).find(d => d.type === 'disk' && d.path);
  if (!disk) throw new Error('无磁盘');
  const qemuImgPath = qemuPath.replace('qemu-system-x86_64.exe', 'qemu-img.exe');
  return new Promise((resolve, reject) => {
    execFile(qemuImgPath, ['snapshot', '-a', name, disk.path], (err) => {
      if (err) reject(err); else resolve(true);
    });
  });
}

async function snapshotDelete(vmId, qemuPath, config, dataDir, name) {
  assertVmId(vmId, 'snapshotDelete');
  assertSnapshotName(name);
  const disk = (config.drives || []).find(d => d.type === 'disk' && d.path);
  if (!disk) throw new Error('无磁盘');
  const qemuImgPath = qemuPath.replace('qemu-system-x86_64.exe', 'qemu-img.exe');
  return new Promise((resolve, reject) => {
    execFile(qemuImgPath, ['snapshot', '-d', name, disk.path], (err) => {
      if (err) reject(err); else resolve(true);
    });
  });
}

// ============================================================
// VM 资源统计(通过 QMP 查询)
// ============================================================
async function queryStats(vmId) {
  try {
    const entry = processes.get(vmId);
    if (!entry) return null;

    // 查询 VM 状态
    let status = 'unknown';
    try {
      const statusInfo = await sendQmpCommand(vmId, 'query-status');
      if (statusInfo.status === 'running') status = 'running';
      else if (statusInfo.status === 'paused') status = 'paused';
      else status = statusInfo.status;
    } catch (e) { /* 忽略 */ }

    // 查询 CPU 信息
    let cpuCount = 0;
    let cpuHalted = 0;
    try {
      const cpus = await sendQmpCommand(vmId, 'query-cpus-fast');
      if (Array.isArray(cpus)) {
        cpuCount = cpus.length;
        cpuHalted = cpus.filter(c => c.halted).length;
      }
    } catch (e) {
      // 回退到旧版 query-cpus
      try {
        const cpus = await sendQmpCommand(vmId, 'query-cpus');
        if (Array.isArray(cpus)) {
          cpuCount = cpus.length;
          cpuHalted = cpus.filter(c => c.halted).length;
        }
      } catch (e2) { /* 忽略 */ }
    }

    // 查询内存信息
    let memoryStr = '-';
    try {
      const balloon = await sendQmpCommand(vmId, 'query-balloon');
      if (balloon && balloon.actual) {
        const actualMB = Math.round(balloon.actual / (1024 * 1024));
        memoryStr = `${actualMB} MB`;
      }
    } catch (e) { /* 忽略 */ }

    // 查询 VNC 信息(获取分辨率)
    let resolution = '';
    try {
      const vncInfo = await sendQmpCommand(vmId, 'query-vnc');
      if (vncInfo && vncInfo.width) {
        resolution = `${vncInfo.width}x${vncInfo.height}`;
      }
    } catch (e) { /* 忽略 */ }

    // 估算 CPU 使用率:活跃 CPU 比例
    const cpuActive = cpuCount > 0 ? cpuCount - cpuHalted : 0;
    const cpuUsage = cpuCount > 0 ? Math.round((cpuActive / cpuCount) * 100) : 0;

    return {
      state: status,
      cpu: `${cpuUsage}% (${cpuActive}/${cpuCount})`,
      memory: memoryStr,
      resolution: resolution || undefined,
      pid: entry.process.pid
    };
  } catch (e) {
    return null;
  }
}

// ============================================================
// QEMU 人类监视器命令(通过 QMP human-monitor-command)
// 允许发送 info、sendkey、change 等传统 monitor 命令
// ============================================================
async function sendMonitorCommand(vmId, command) {
  try {
    const result = await sendQmpCommand(vmId, 'human-monitor-command', {
      'command-line': command
    });
    return { success: true, output: typeof result === 'string' ? result : String(result || '') };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

// ============================================================
// QMP 原始命令发送(供高级用户直接调用)
// ============================================================
async function sendQmpRaw(vmId, command, args = {}) {
  try {
    const result = await sendQmpCommand(vmId, command, args);
    return { success: true, result };
  } catch (e) {
    return { success: false, error: e.message };
  }
}

// ============================================================
// 查询 USB 设备列表(通过 QMP query-usb)
// ============================================================
async function queryUsbDevices(vmId) {
  try {
    return await sendQmpCommand(vmId, 'query-usb');
  } catch (e) {
    return [];
  }
}

// ============================================================
// 查询 PCI 设备列表(通过 QMP query-pci)
// ============================================================
async function queryPciDevices(vmId) {
  try {
    return await sendQmpCommand(vmId, 'query-pci');
  } catch (e) {
    return [];
  }
}

// ============================================================
// QEMU 版本查询
// ============================================================
function getVersion(qemuPath) {
  return new Promise((resolve) => {
    execFile(qemuPath, ['--version'], (err, stdout) => {
      if (err) return resolve(null);
      const m = stdout.match(/QEMU emulator version ([\d.]+)/);
      resolve(m ? m[1] : stdout.trim());
    });
  });
}

// ============================================================
// 内部:从 args 中提取 QMP/VNC 端口
// ============================================================
function extractQmpPort(args) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-qmp' && i + 1 < args.length) {
      const m = args[i + 1].match(/tcp:127\.0\.0\.1:(\d+)/);
      if (m) return parseInt(m[1]);
    }
  }
  return null;
}

function extractVncPort(args) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-vnc' && i + 1 < args.length) {
      const m = args[i + 1].match(/127\.0\.0\.1:(\d+)/);
      if (m) return 5900 + parseInt(m[1]);
    }
  }
  return null;
}

// ============================================================
// 对导出函数包装一层 vmId 断言(避免在每个 handler 里重复写)
// ============================================================
function _wrapVmIdFn(fn, hint) {
  if (typeof fn !== 'function') return fn;
  return function (vmId, ...rest) {
    assertVmId(vmId, hint || fn.name || 'qemu-process');
    return fn.call(this, vmId, ...rest);
  };
}
// 下列函数以 vmId 作为首参
const VMID_FIRST_PARAM = [
  'start', 'stop', 'stopSync', 'stopAsync', 'shutdown', 'shutdownAndWait', 'reset',
  'pause', 'resume', 'isRunning', 'getStatus', 'onStateChange', 'onExit',
  'snapshotList', 'snapshotCreate', 'snapshotApply', 'snapshotDelete',
  'queryStats', 'waitForStart', 'waitForExit', 'getStderr',
  'sendMonitorCommand', 'sendQmpRaw', 'queryUsbDevices', 'queryPciDevices',
];
const rawExports = {
  start, stop, stopSync, stopAsync, stopAll, shutdown, shutdownAndWait, reset, pause, resume,
  isRunning, getStatus, listRunning, isProcessAlive,
  onStateChange, onExit,
  snapshotList, snapshotCreate, snapshotApply, snapshotDelete,
  getVersion, queryStats,
  waitForStart, waitForExit, getStderr,
  sendMonitorCommand, sendQmpRaw, queryUsbDevices, queryPciDevices
};
const wrappedExports = {};
for (const [key, fn] of Object.entries(rawExports)) {
  wrappedExports[key] = VMID_FIRST_PARAM.includes(key) ? _wrapVmIdFn(fn, key) : fn;
}
module.exports = wrappedExports;
