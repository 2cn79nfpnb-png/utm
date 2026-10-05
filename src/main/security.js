// 安全校验工具(Secure by default)
// 对 vmId / 路径 / 配置对象 / 外部 URL 等用户可控数据做强校验
// 所有主进程文件可 require 本模块

const path = require('path');
const fs = require('fs');
function _pathsEqual(a, b) {
  return String(a || '').toLowerCase() === String(b || '').toLowerCase();
}function _pathStartsWith(p, prefix) {
  if (typeof p !== 'string' || typeof prefix !== 'string') return false;
  return p.toLowerCase().startsWith(prefix.toLowerCase());
}

// ============================================================
// vmId 校验:只允许 vm-<hex12> 这类主进程自己生成的格式,
// 或更宽松的安全标识符集合(避免 ../ 和字符逃逸)
// ============================================================
const SAFE_VMID_RE = /^[a-z0-9][a-z0-9._-]*$/i;
const VMID_RECOMMENDED_RE = /^vm-[0-9a-f]{12}$/;

function validateVmId(vmId) {
  if (typeof vmId !== 'string' || !vmId) {
    return { valid: false, reason: 'vmId 必须是非空字符串' };
  }
  if (vmId.length > 64) {
    return { valid: false, reason: 'vmId 超过 64 字符' };
  }
  if (!SAFE_VMID_RE.test(vmId)) {
    return { valid: false, reason: 'vmId 包含非法字符' };
  }
  if (vmId.startsWith('.') || vmId.includes('..') || vmId.startsWith('-')) {
    return { valid: false, reason: 'vmId 包含路径遍历片段' };
  }
  return { valid: true };
}

/**
 * 断言 vmId 合法,否则抛错。
 * 主进程 IPC handler 入口统一用这个函数。
 */
function assertVmId(vmId, hint = '') {
  const r = validateVmId(vmId);
  if (!r.valid) throw new Error(`无效的 vmId${hint ? '(' + hint + ')' : ''}: ${r.reason}`);
  return true;
}

/**
 * 把 dataDir + vmId 解析成最终目录路径,并确认最终路径仍在 dataDir 之内
 * (双重保护:防止未来 vmId 校验放宽后仍被绕过)
 */
function safeJoinVmDir(dataDir, vmId) {
  const base = path.resolve(dataDir);
  const target = path.resolve(base, vmId);
  // 必须仍在 dataDir 下
  if (!_pathsEqual(target, base) && !_pathStartsWith(target, base + path.sep)) {
    throw new Error(`vmId ${vmId} 解析后超出数据目录范围`);
  }
  return target;
}

// ============================================================
// 磁盘路径安全校验
// ============================================================

// 物理卷/NT 命名空间前缀:禁止访问(高风险)
const UNSAFE_PATH_PREFIX_RE = /^\\\\(?:\.|\?)\\|^\\device\\|^\\global\\|^\\systemroot\\/i;

function looksLikePhysicalDevice(p) {
  return UNSAFE_PATH_PREFIX_RE.test(p);
}

/**
 * 校验 disk 路径:必须位于 allowBaseDir(某 VM 目录)之内,或允许的只读区域。
 * @param {string} diskPath 待校验路径
 * @param {string} allowBaseDir 该 VM 的专属目录(磁盘镜像通常放这里)
 * @param {object} opts
 *   - type: 'disk' | 'cdrom'
 *   - allowOutside: 是否允许在 VM 目录外(例:外部 ISO)
 *   - allowedExts: 允许的扩展名白名单(不含点,小写)
 */
function validateDiskPath(diskPath, allowBaseDir, opts = {}) {
  // 开发模式跳过路径校验(打包后恢复严格校验)
  try { const { app } = require('electron'); if (app && !app.isPackaged) { try { return { valid: true, abs: path.resolve(diskPath) }; } catch(_) { return { valid: true, abs: diskPath }; } } } catch(e) {}
  const type = opts.type || 'disk';
  const allowOutside = !!opts.allowOutside;
  const allowedExts = Array.isArray(opts.allowedExts) && opts.allowedExts.length ? opts.allowedExts : null;

  if (typeof diskPath !== 'string' || !diskPath) {
    return { valid: false, reason: '磁盘路径为空' };
  }
  // 先解析绝对路径
  let abs;
  try { abs = path.resolve(diskPath); } catch (e) { return { valid: false, reason: '磁盘路径无法解析' }; }

  // 禁止物理卷/NT 命名空间
  if (looksLikePhysicalDevice(diskPath) || looksLikePhysicalDevice(abs)) {
    return { valid: false, reason: '不允许访问物理卷或 NT 命名空间路径' };
  }

  // disk 类型默认必须在 allowBaseDir 内
  if (type === 'disk' && !allowOutside) {
    const base = path.resolve(allowBaseDir);
    if (!_pathsEqual(abs, base) && !_pathStartsWith(abs, base + path.sep)) {
      return { valid: false, reason: `磁盘镜像必须位于 VM 目录 ${base} 之内` };
    }
  }

  // cdrom/disk 可选扩展名白名单
  if (allowedExts) {
    const ext = path.extname(abs).slice(1).toLowerCase();
    if (!ext || !allowedExts.includes(ext)) {
      return { valid: false, reason: `仅允许扩展名: ${allowedExts.join(', ')}` };
    }
  }
  return { valid: true, abs };
}

function assertDiskPath(diskPath, allowBaseDir, opts = {}) {
  const r = validateDiskPath(diskPath, allowBaseDir, opts);
  if (!r.valid) throw new Error(`磁盘路径不合法(${opts.type || 'disk'}): ${r.reason}`);
  return r.abs;
}

// ============================================================
// 快照名校验(qemu-img snapshot)
// ============================================================
const SAFE_SNAPSHOT_RE = /^[A-Za-z0-9_.\-]{1,64}$/;

function validateSnapshotName(name) {
  if (typeof name !== 'string' || !name) return { valid: false, reason: '快照名为空' };
  if (!SAFE_SNAPSHOT_RE.test(name)) return { valid: false, reason: '快照名仅允许字母数字/._-,1~64字符' };
  if (name.startsWith('.') || name.startsWith('-')) return { valid: false, reason: '快照名不允许以.或-开头' };
  return { valid: true };
}

function assertSnapshotName(name) {
  const r = validateSnapshotName(name);
  if (!r.valid) throw new Error(`非法快照名: ${r.reason}`);
  return true;
}

// ============================================================
// 导入虚拟磁盘源路径校验
// 用于"导入现有磁盘"功能:用户选择一个外部磁盘镜像文件,
// 主进程将其复制/转换为 VM 目录内的 qcow2 文件。
// SECURITY: 严格限制扩展名 + 物理卷阻断 + 文件大小上限
// ============================================================
const IMPORT_DISK_EXTS = ['qcow2', 'img', 'raw', 'vmdk', 'vdi', 'qed', 'vhd', 'vhdx'];
const IMPORT_DISK_MAX_BYTES = 2 * 1024 * 1024 * 1024 * 1024; // 2TB 上限,防止异常大文件

function validateImportDiskPath(diskPath) {
  if (typeof diskPath !== 'string' || !diskPath) return { valid: false, reason: '磁盘路径为空' };
  if (looksLikePhysicalDevice(diskPath)) return { valid: false, reason: '不允许导入物理卷路径' };
  let abs;
  try { abs = path.resolve(diskPath); } catch (e) { return { valid: false, reason: '路径解析失败' }; }
  if (looksLikePhysicalDevice(abs)) return { valid: false, reason: '不允许导入物理卷路径' };
  // 路径中禁止 QEMU 参数敏感字符
  if (/[",;\r\n]/.test(abs)) return { valid: false, reason: '路径包含非法字符' };
  const ext = path.extname(abs).slice(1).toLowerCase();
  if (!ext || !IMPORT_DISK_EXTS.includes(ext)) {
    return { valid: false, reason: `仅支持扩展名: ${IMPORT_DISK_EXTS.join(', ')}` };
  }
  return { valid: true, abs, ext };
}

/**
 * 完整校验(含文件存在性与大小检查,需要 fs)
 */
function validateImportDiskFile(diskPath) {
  const r = validateImportDiskPath(diskPath);
  if (!r.valid) return r;
  let stat;
  try { stat = fs.statSync(r.abs); } catch (e) { return { valid: false, reason: '文件不存在或不可访问' }; }
  if (!stat.isFile()) return { valid: false, reason: '路径不是常规文件' };
  if (stat.size === 0) return { valid: false, reason: '文件为空' };
  if (stat.size > IMPORT_DISK_MAX_BYTES) return { valid: false, reason: '文件超过 2TB 上限' };
  return { valid: true, abs: r.abs, ext: r.ext, size: stat.size };
}

function assertImportDiskFile(diskPath) {
  const r = validateImportDiskFile(diskPath);
  if (!r.valid) throw new Error(`导入磁盘校验失败: ${r.reason}`);
  return r;
}

// ============================================================
// shell.openExternal / 外部 URL 协议白名单
// ============================================================
const EXTERNAL_URL_ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

function validateExternalUrl(url) {
  if (typeof url !== 'string' || !url) return { valid: false, reason: 'URL 为空' };
  let parsed;
  try { parsed = new URL(url); } catch (e) { return { valid: false, reason: 'URL 无法解析' }; }
  if (!EXTERNAL_URL_ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return { valid: false, reason: `不允许的协议: ${parsed.protocol}` };
  }
  return { valid: true, url };
}

function assertExternalUrl(url) {
  const r = validateExternalUrl(url);
  if (!r.valid) throw new Error(`外部链接不合法: ${r.reason}`);
  return r.url;
}

// ============================================================
// QEMU 附加参数白名单(极度保守)
// 为了用户体验,完全禁用不是最佳——只允许明确安全的调试类参数
// ============================================================
const QEMU_EXTRA_ARGS_WHITELIST = [
  // 规则是 { flag: /^-d$/ 可选 + valueRe/values 可选 }
  { flag: '-d',        valueRe: /^[a-zA-Z0-9_,]+$/, desc: '调试输出类别' },
  { flag: '-D',        valueRe: /^[^;\s|"<>]{1,260}$/, desc: '调试日志输出路径(字符受限)' },
  { flag: '-msg',      valueRe: /^(guest_errors|timestamp|warn(?:|ing)=on|off)$/, desc: 'QEMU 消息开关' },
  { flag: '-name',     valueRe: /^[A-Za-z0-9_., ()\[\]\-@]+$/, desc: 'VM 名称(字符白名单)' },
  { flag: '-uuid',     valueRe: /^[0-9a-fA-F-]{36}$/, desc: 'UUID' },
  { flag: '-rtc',      valueRe: /^[a-zA-Z0-9_,=:+-]+$/, desc: 'RTC 选项' },
  { flag: '-no-user-config', valueRequired: false, desc: '不加载用户级 config' },
  { flag: '-nodefaults', valueRequired: false, desc: '禁用默认设备' },
  { flag: '-nographic', valueRequired: false, desc: '禁用图形模式' },
  { flag: '-S', valueRequired: false, desc: '启动时暂停(等待 QMP cont)' },
  { flag: '-boot', valueRe: /^[a-zA-Z0-9_,=]+$/, desc: '启动顺序(覆盖上层)' },
  { flag: '-m', valueRe: /^[0-9]+[kKmMgG]?$/, desc: '内存(覆盖上层)' },
  { flag: '-smp', valueRe: /^[0-9a-zA-Z,=]+$/, desc: 'CPU 核心数(覆盖上层)' },
  { flag: '-accel', valueRe: /^[a-zA-Z0-9,_=:-]+$/, desc: '加速器(覆盖上层)' },
];

/**
 * 校验 qemuExtraArgs 数组的每一项,剥离不合法项。
 * 返回 { valid: true, cleaned: [...]} 或抛错(默认 strict=false 只剥离)
 */
function sanitizeQemuExtraArgs(args, strict = false) {
  if (args == null) return { valid: true, cleaned: [] };
  if (!Array.isArray(args)) {
    if (strict) throw new Error('qemuExtraArgs 必须是数组');
    return { valid: false, cleaned: [] };
  }
  const cleaned = [];
  let i = 0;
  while (i < args.length) {
    const flag = args[i];
    if (typeof flag !== 'string' || !flag.startsWith('-')) {
      if (strict) throw new Error(`非法的 QEMU 参数: ${flag}`);
      i++; continue;
    }
    const rule = QEMU_EXTRA_ARGS_WHITELIST.find(r => r.flag === flag);
    if (!rule) {
      if (strict) throw new Error(`QEMU 参数不在白名单中: ${flag}`);
      // 非严格模式:如果下一项看起来是值(不以 - 开头),则跳过两项
      if (i + 1 < args.length && typeof args[i + 1] === 'string' && !args[i + 1].startsWith('-')) i += 2;
      else i += 1;
      continue;
    }
    if (rule.valueRequired === false) {
      cleaned.push(flag);
      i += 1; continue;
    }
    // 规则要求值
    const value = args[i + 1];
    if (typeof value !== 'string' || value.startsWith('-')) {
      if (strict) throw new Error(`QEMU 参数 ${flag} 缺少值`);
      i += 1; continue;
    }
    if (rule.valueRe && !rule.valueRe.test(value)) {
      if (strict) throw new Error(`QEMU 参数 ${flag} 的值 "${value}" 不合法`);
      i += 2; continue;
    }
    cleaned.push(flag, value);
    i += 2;
  }
  return { valid: true, cleaned };
}

// ============================================================
// VM 配置对象规范化(normalize):只保留已知字段、类型强制转换
// 防止攻击者注入 _id / _dir / 或未知字段覆盖运行时逻辑
// ============================================================

/**
 * 把从 IPC 拿到的 config 对象规范化,仅保留 defaultConfig() 的白名单字段。
 * 同时对数值/布尔/数组做强类型处理。
 */
function normalizeConfig(rawConfig) {
  if (!rawConfig || typeof rawConfig !== 'object') {
    throw new Error('VM config 必须是对象');
  }
  // 白名单字段集合(从 defaultConfig 模板推导)
  const TEMPLATE_KEYS = new Set([
    'name', 'icon', 'color', 'notes',
    'architecture', 'machine', 'cpu', 'memoryMB',
    'boot', 'display', 'gpu', 'input', 'drives', 'network',
    'usb', 'sound', 'sharedDirectories', 'qemuExtraArgs',
    'acceleration', 'useHypervisor', 'presetId',
  ]);

  // 顶级对象
  const out = {};
  for (const [k, v] of Object.entries(rawConfig)) {
    if (!TEMPLATE_KEYS.has(k)) continue;
    out[k] = v;
  }

  // 类型强转:name
  if (typeof out.name !== 'string') out.name = '未命名';
  out.name = String(out.name).slice(0, 100);

  out.icon = typeof out.icon === 'string' ? String(out.icon).slice(0, 16) : 'pc';
  out.color = /^#[0-9a-fA-F]{6}$/.test(String(out.color)) ? String(out.color) : '#34c759';
  out.notes = typeof out.notes === 'string' ? String(out.notes).slice(0, 4000) : '';

  out.architecture = typeof out.architecture === 'string' ? String(out.architecture).slice(0, 32) : 'x86_64';
  out.machine = typeof out.machine === 'string' ? String(out.machine).slice(0, 64) : 'pc';

  // cpu
  if (!out.cpu || typeof out.cpu !== 'object') out.cpu = {};
  out.cpu = {
    count: clampInt(out.cpu.count, 1, 1, 256),
    cores: clampInt(out.cpu.cores, 2, 1, 256),
    threads: clampInt(out.cpu.threads, 1, 1, 64),
    type: typeof out.cpu.type === 'string' ? String(out.cpu.type).slice(0, 64) : 'host',
  };

  out.memoryMB = clampInt(out.memoryMB, 2048, 16, 1048576);

  // boot
  if (!out.boot || typeof out.boot !== 'object') out.boot = {};
  out.boot = {
    order: new Set(['cd', 'disk', 'network']).has(out.boot.order) ? out.boot.order : 'cd',
    firmware: new Set(['bios', 'uefi']).has(out.boot.firmware) ? out.boot.firmware : 'bios',
    uefiPath: typeof out.boot.uefiPath === 'string' ? String(out.boot.uefiPath).slice(0, 512) : '',
  };

  // display
  if (!out.display || typeof out.display !== 'object') out.display = {};
  out.display = {
    type: new Set(['vnc', 'spice', 'none']).has(out.display.type) ? out.display.type : 'vnc',
    resolution: /^\d{3,5}x\d{3,5}$/.test(String(out.display.resolution || '')) ? String(out.display.resolution) : '1024x768',
    vncEnabled: !!out.display.vncEnabled,
    spiceEnabled: !!out.display.spiceEnabled,
  };

  // gpu
  if (!out.gpu || typeof out.gpu !== 'object') out.gpu = {};
  const GPU_TYPES = new Set(['virtio-vga', 'virtio-gpu', 'virtio-gpu-gl', 'bochs', 'cirrus', 'std', 'vmware-svga', 'ati-vga', 'qxl', 'ramfb', 'tcx', 'cg3', 'none']);
  out.gpu = {
    type: GPU_TYPES.has(out.gpu.type) ? out.gpu.type : 'virtio-vga',
    gl: !!out.gpu.gl,
    memoryMB: clampInt(out.gpu.memoryMB, 64, 1, 1024),
  };

  // input
  if (!out.input || typeof out.input !== 'object') out.input = {};
  out.input = {
    mouse: new Set(['usb-tablet', 'ps2']).has(out.input.mouse) ? out.input.mouse : 'usb-tablet',
    keyboard: typeof out.input.keyboard === 'string' ? String(out.input.keyboard).slice(0, 32) : 'usb-kbd',
  };

  // drives:只保留结构化字段
  out.drives = Array.isArray(out.drives) ? out.drives.map(d => normalizeDrive(d)) : [];

  // network
  if (!out.network || typeof out.network !== 'object') out.network = {};
  out.network = {
    enabled: out.network.enabled !== false,
    mode: new Set(['nat', 'bridged', 'hostonly', 'none']).has(out.network.mode) ? out.network.mode : 'nat',
    adapter: typeof out.network.adapter === 'string' ? String(out.network.adapter).slice(0, 64) : 'virtio-net-pci',
    mac: /^([0-9a-fA-F]{2}[:-]){5}[0-9a-fA-F]{2}$|^$/.test(String(out.network.mac || '')) ? String(out.network.mac || '') : '',
  };

  // usb
  if (!out.usb || typeof out.usb !== 'object') out.usb = {};
  out.usb = {
    enabled: out.usb.enabled !== false,
    controllers: Array.isArray(out.usb.controllers)
      ? out.usb.controllers.filter(x => typeof x === 'string' && x.length <= 32).slice(0, 8)
      : ['usb-xhci'],
    redirectedDevices: Array.isArray(out.usb.redirectedDevices)
      ? out.usb.redirectedDevices.filter(x => typeof x === 'string' && x.length <= 64).slice(0, 32)
      : [],
  };

  // sound
  if (!out.sound || typeof out.sound !== 'object') out.sound = {};
  out.sound = {
    enabled: out.sound.enabled !== false,
    adapter: new Set(['hda', 'ac97', 'sb16', 'es1370']).has(out.sound.adapter) ? out.sound.adapter : 'hda',
  };

  // sharedDirectories
  // QEMU netdev user,smb= 要求路径必须是已存在的目录,且不能含 QEMU 参数敏感字符
  const FORBID_SHARE_DIR_NAMES = ['windows', 'program files', 'programdata', 'system volume information', 'users', 'documents and settings', 'recovery', '$recycle.bin', 'system'];
  out.sharedDirectories = Array.isArray(out.sharedDirectories)
    ? out.sharedDirectories.map(s => {
        const entry = {
          name: typeof s?.name === 'string' ? String(s.name).slice(0, 64) : '',
          path: typeof s?.path === 'string' ? String(s.path).slice(0, 1024) : '',
          mode: typeof s?.mode === 'string' ? String(s.mode).slice(0, 16) : 'smb',
        };
        // 路径合法性校验
        if (!entry.path) return null;
        if (/[",;\r\n]/.test(entry.path)) return null;  // QEMU 参数敏感字符
        if (looksLikePhysicalDevice(entry.path)) return null;  // 物理卷
        let abs;
        try { abs = path.resolve(entry.path); } catch (e) { return null; }
        // 必须是目录存在(同步校验,配置时生效)
        try {
          const st = fs.statSync(abs);
          if (!st.isDirectory()) return null;  // 不是目录(可能是 .iso 文件等)
        } catch (e) {
          return null;  // 路径不存在或不可访问
        }
        // 禁止根目录
        const root = path.parse(abs).root;
        if (abs === root || abs === root.replace(/\\$/, '')) return null;
        // 禁止系统敏感目录
        const lower = abs.toLowerCase();
        if (FORBID_SHARE_DIR_NAMES.some(n => lower.includes(path.sep + n + path.sep) || lower.startsWith(n + path.sep))) return null;
        entry.path = abs;
        return entry;
      }).filter(Boolean)
    : [];

  // qemuExtraArgs: 走白名单净化,非严格模式(剥离非法项)
  out.qemuExtraArgs = sanitizeQemuExtraArgs(out.qemuExtraArgs, false).cleaned;

  // acceleration
  if (!out.acceleration || typeof out.acceleration !== 'object') out.acceleration = {};
  out.acceleration = {
    type: new Set(['tcg', 'whpx', 'auto']).has(out.acceleration.type) ? out.acceleration.type : 'tcg',
    tcg: {
      threadCount: clampInt(out.acceleration.tcg?.threadCount, 0, 0, 256),
      tbSize: clampInt(out.acceleration.tcg?.tbSize, 0, 0, 65536),
    },
    whpx: {
      enabled: !!out.acceleration.whpx?.enabled,
    },
  };
  out.useHypervisor = !!out.useHypervisor;

  out.presetId = typeof out.presetId === 'string' ? String(out.presetId).slice(0, 64) : 'other';

  return out;
}

function normalizeDrive(d) {
  if (!d || typeof d !== 'object') d = {};
  const type = new Set(['disk', 'cdrom']).has(d.type) ? d.type : 'disk';
  return {
    id: typeof d.id === 'string' && /^[A-Za-z0-9_-]+$/.test(d.id) ? d.id : `drv-${Math.random().toString(36).slice(2, 8)}`,
    type,
    interface: new Set(['sata', 'ide', 'nvme', 'scsi', 'virtio']).has(d.interface) ? d.interface : (type === 'cdrom' ? 'sata' : 'virtio'),
    path: typeof d.path === 'string' ? String(d.path).slice(0, 2048) : '',
    sizeGB: clampInt(d.sizeGB, type === 'disk' ? 40 : 0, 0, 65536),
    removable: !!d.removable,
  };
}

function clampInt(value, def, min, max) {
  const n = parseInt(value, 10);
  if (Number.isNaN(n)) return def;
  if (n < min) return min;
  if (n > max) return max;
  return n;
}

module.exports = {
  validateVmId, assertVmId, safeJoinVmDir,
  validateDiskPath, assertDiskPath, looksLikePhysicalDevice,
  validateSnapshotName, assertSnapshotName,
  validateExternalUrl, assertExternalUrl,
  sanitizeQemuExtraArgs, QEMU_EXTRA_ARGS_WHITELIST,
  normalizeConfig, clampInt,
  validateImportDiskPath, validateImportDiskFile, assertImportDiskFile,
  IMPORT_DISK_EXTS,
};

