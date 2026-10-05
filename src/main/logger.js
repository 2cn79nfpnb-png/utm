// 日志系统
// 支持文件日志 + 控制台输出 + IPC 转发到渲染进程
// 日志文件位于 userData/logs/ 目录下,按日期轮转

const fs = require('fs');
const path = require('path');

// 日志级别
const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };
const LEVEL_NAMES = ['DEBUG', 'INFO ', 'WARN ', 'ERROR'];

// 当前日志级别(默认 info)
let currentLevel = LEVELS.info;
let logDir = '';
let currentLogFile = '';
let mainWindowRef = null;
let enableConsole = true;

// ============================================================
// EPIPE 错误防护
// 打包后直接双击运行时,stdout/stderr 管道可能已关闭
// console.log 写入已关闭的管道会抛出 EPIPE 异常导致应用崩溃
// ============================================================
function safeConsoleWrite(fn, args) {
  try {
    fn.apply(console, args);
  } catch (err) {
    if (err.code !== 'EPIPE') {
      // 非 EPIPE 错误,忽略(避免递归)
    }
  }
}

// 全局 EPIPE 错误捕获
process.stdout?.on?.('error', (err) => {
  if (err.code === 'EPIPE') return; // 静默忽略
  throw err;
});
process.stderr?.on?.('error', (err) => {
  if (err.code === 'EPIPE') return;
  throw err;
});

// ============================================================
// 初始化日志系统
// ============================================================
function init(userDataDir, window) {
  logDir = path.join(userDataDir, 'logs');
  if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
  mainWindowRef = window;

  // 打包模式下禁用控制台输出(没有终端,写 stdout 会触发 EPIPE)
  if (process.versions.electron && !process.argv.includes('--dev')) {
    enableConsole = false;
  }

  // 检查日志级别环境变量
  const envLevel = process.env.UTM_LOG_LEVEL;
  if (envLevel && LEVELS[envLevel.toLowerCase()] !== undefined) {
    currentLevel = LEVELS[envLevel.toLowerCase()];
  }

  // 开发模式启用 debug
  if (process.argv.includes('--dev')) {
    currentLevel = LEVELS.debug;
    enableConsole = true;
  }

  rotateLogs();
  updateCurrentLogFile();
  info('Logger', '日志系统已初始化');
}

// ============================================================
// 日志轮转:保留最近 7 天的日志
// ============================================================
function rotateLogs() {
  try {
    const files = fs.readdirSync(logDir);
    const now = Date.now();
    const maxAge = 7 * 24 * 60 * 60 * 1000; // 7 天
    for (const file of files) {
      if (!file.endsWith('.log')) continue;
      const filePath = path.join(logDir, file);
      const stat = fs.statSync(filePath);
      if (now - stat.mtimeMs > maxAge) {
        fs.unlinkSync(filePath);
      }
    }
  } catch (e) { /* 忽略 */ }
}

// ============================================================
// 更新当前日志文件名(按日期)
// ============================================================
function updateCurrentLogFile() {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10);
  currentLogFile = path.join(logDir, `utm-${dateStr}.log`);
}

// ============================================================
// 写入日志
// ============================================================
function writeLog(level, category, message, data) {
  if (level < currentLevel) return;

  const now = new Date();
  const timestamp = now.toISOString();
  const levelName = LEVEL_NAMES[level];
  const line = `[${timestamp}] ${levelName} [${category}] ${message}`;

  // 控制台输出(使用安全写入,防止 EPIPE 崩溃)
  if (enableConsole) {
    if (level >= LEVELS.error) safeConsoleWrite(console.error, [line]);
    else if (level >= LEVELS.warn) safeConsoleWrite(console.warn, [line]);
    else safeConsoleWrite(console.log, [line]);
  }

  // 文件写入
  try {
    let fullLine = line;
    if (data !== undefined) {
      try {
        fullLine += '\n' + JSON.stringify(data, null, 2);
      } catch (e) {
        fullLine += '\n' + String(data);
      }
    }
    fullLine += '\n';
    fs.appendFileSync(currentLogFile, fullLine, 'utf8');
  } catch (e) { /* 忽略文件写入错误 */ }

  // 转发到渲染进程(仅 warn 和 error)
  if (mainWindowRef && !mainWindowRef.isDestroyed() && level >= LEVELS.warn) {
    try {
      mainWindowRef.webContents.send('log:message', {
        level: LEVEL_NAMES[level].trim(),
        category,
        message,
        timestamp: now.toISOString()
      });
    } catch (e) { /* 忽略 */ }
  }
}

// ============================================================
// 公开 API
// ============================================================
function debug(category, message, data) {
  writeLog(LEVELS.debug, category, message, data);
}
function info(category, message, data) {
  writeLog(LEVELS.info, category, message, data);
}
function warn(category, message, data) {
  writeLog(LEVELS.warn, category, message, data);
}
function error(category, message, data) {
  writeLog(LEVELS.error, category, message, data);
}

// 设置日志级别
function setLevel(level) {
  if (typeof level === 'string' && LEVELS[level.toLowerCase()] !== undefined) {
    currentLevel = LEVELS[level.toLowerCase()];
  } else if (typeof level === 'number') {
    currentLevel = level;
  }
}

// 获取日志文件路径
function getLogDir() {
  return logDir;
}

// 读取最近日志
function readRecentLogs(maxLines = 200) {
  try {
    const content = fs.readFileSync(currentLogFile, 'utf8');
    const lines = content.split('\n').filter(Boolean);
    return lines.slice(-maxLines).join('\n');
  } catch (e) {
    return '';
  }
}

module.exports = {
  init, debug, info, warn, error,
  setLevel, getLogDir, readRecentLogs,
  LEVELS
};
