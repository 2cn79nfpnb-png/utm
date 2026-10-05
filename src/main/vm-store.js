// VM 配置数据模型与存储管理
// UTM 兼容 schema 子集:每个 VM 一个目录,内含 config.json + 磁盘镜像

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const {
  assertVmId, safeJoinVmDir, validateDiskPath,
  normalizeConfig, sanitizeQemuExtraArgs, clampInt,
  assertImportDiskFile, IMPORT_DISK_EXTS,
} = require('./security');

const CONFIG_FILE = 'config.json';

// ============================================================
// 默认 VM 配置模板(UTM schema 兼容子集)
// ============================================================
function defaultConfig() {
  return {
    // 元数据
    name: '',
    icon: 'pc',          // pc / linux / windows / apple / freebsd / 系统
    color: '#34c759',
    notes: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),

    // 系统/架构
    architecture: 'x86_64',          // x86_64 / aarch64 / arm / i386
    machine: 'pc',                   // QEMU 机器类型(pc / q35 / virt 等)
    cpu: {
      count: 2,                      // CPU 核心数
      cores: 2,
      threads: 1,
      type: 'host'                   // host / qemu64 / max / Haswell 等
    },

    // 内存
    memoryMB: 2048,

    // 启动设置
    boot: {
      order: 'cd',                   // cd / disk / network
      firmware: 'bios',              // bios / uefi
      uefiPath: ''                   // UEFI 固件路径(OVMF)
    },

    // 显示(默认 VNC,可改 SPICE)
    display: {
      type: 'vnc',                   // vnc / spice / none
      resolution: '1024x768',
      vncEnabled: true,
      spiceEnabled: false
    },

    // GPU/显示设备
    gpu: {
      type: 'virtio-vga',            // virtio-vga / virtio-gpu / std / cirrus / bochs / ati-vga / qxl / ramfb / none
      gl: false,                     // 是否启用 OpenGL 加速(virtio-gpu-gl)
      memoryMB: 64,                  // GPU 显存(MB)
    },

    // 输入
    input: {
      mouse: 'usb-tablet',           // usb-tablet / ps2
      keyboard: 'usb-kbd'
    },

    // 存储:磁盘与光驱
    drives: [
      // { id, type: 'disk/cdrom', interface: 'ide/sata/nvme/virtio/scsi',
      //   path: '', sizeGB: 40, removable: false }
    ],

    // 网络
    network: {
      enabled: true,
      mode: 'nat',                   // nat / bridged / hostonly / none
      adapter: 'virtio-net-pci',     // virtio / e1000 / rtl8139
      mac: ''                        // 空=自动生成
    },

    // USB
    usb: {
      enabled: true,
      controllers: ['usb-ehci', 'usb-xhci'],
      redirectedDevices: []          // 供应商ID:产品ID 列表
    },

    // 声音
    sound: {
      enabled: true,
      adapter: 'hda'                 // hda / sb16 / ac97
    },

    // 共享目录(Windows 上使用 SMB 或 9p)
    sharedDirectories: [
      // { name, path, mode: 'smb' }
    ],

    // 高级
    qemuExtraArgs: [],
    // CPU 模拟/加速器
    acceleration: {
      type: 'tcg',              // tcg / whpx / auto (auto=优先WHPX,回退TCG)
      tcg: {
        threadCount: 0,         // 0=自动(等于CPU核心数), 或手动设置
        tbSize: 0               // 0=默认, 翻译块缓存大小(MB)
      },
      whpx: {
        enabled: false          // 是否启用 WHPX (Windows Hypervisor Platform)
      }
    },
    useHypervisor: false,             // 兼容旧配置,新配置用 acceleration
  };
}

// ============================================================
// 操作系统预设(创建向导使用)
// 包含多架构预设:x86_64 / aarch64 / riscv64 / ppc64 / loongarch64 等
// ============================================================
const OS_PRESETS = [
  // ---- x86_64 预设 ----
  {
    id: 'windows10', name: 'Windows 10/11', icon: 'windows', color: '#0078d4',
    architecture: 'x86_64', machine: 'pc', cpuType: 'host', memoryMB: 4096, cpuCount: 2,
    diskSizeGB: 64, diskInterface: 'sata', networkAdapter: 'virtio-net-pci',
    sound: 'hda', gpuType: 'virtio-vga', notes: 'Windows 10/11 (64 位)'
  },
  {
    id: 'windows7', name: 'Windows 7', icon: 'windows', color: '#0078d4',
    architecture: 'x86_64', machine: 'pc', cpuType: 'host', memoryMB: 2048, cpuCount: 2,
    diskSizeGB: 40, diskInterface: 'ide', networkAdapter: 'e1000',
    sound: 'ac97', gpuType: 'cirrus', notes: 'Windows 7'
  },
  {
    id: 'linux', name: 'Linux', icon: 'linux', color: '#f5a623',
    architecture: 'x86_64', machine: 'pc', cpuType: 'host', memoryMB: 2048, cpuCount: 2,
    diskSizeGB: 32, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci',
    sound: 'hda', gpuType: 'virtio-vga', notes: 'Linux 发行版'
  },
  {
    id: 'ubuntu', name: 'Ubuntu', icon: 'linux', color: '#dd4814',
    architecture: 'x86_64', machine: 'pc', cpuType: 'host', memoryMB: 4096, cpuCount: 2,
    diskSizeGB: 32, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci',
    sound: 'hda', gpuType: 'virtio-vga', notes: 'Ubuntu / Debian'
  },
  {
    id: 'arch', name: 'Arch Linux', icon: 'linux', color: '#1793d1',
    architecture: 'x86_64', machine: 'pc', cpuType: 'host', memoryMB: 2048, cpuCount: 2,
    diskSizeGB: 24, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci',
    sound: 'hda', gpuType: 'virtio-vga', notes: 'Arch Linux'
  },
  {
    id: 'freebsd', name: 'FreeBSD', icon: 'freebsd', color: '#ab2b28',
    architecture: 'x86_64', machine: 'pc', cpuType: 'host', memoryMB: 2048, cpuCount: 2,
    diskSizeGB: 24, diskInterface: 'sata', networkAdapter: 'virtio-net-pci',
    sound: 'hda', gpuType: 'std', notes: 'FreeBSD'
  },
  {
    id: 'dos', name: 'DOS/Win9x', icon: 'pc', color: '#8e8e93',
    architecture: 'i386', machine: 'pc', cpuType: 'qemu64', memoryMB: 256, cpuCount: 1,
    diskSizeGB: 4, diskInterface: 'ide', networkAdapter: 'rtl8139',
    sound: 'sb16', gpuType: 'cirrus', notes: 'MS-DOS / Windows 9x'
  },

  // ---- aarch64 (ARM64) 预设 ----
  {
    id: 'ubuntu-arm64', name: 'Ubuntu ARM64', icon: 'linux', color: '#dd4814',
    architecture: 'aarch64', machine: 'virt', cpuType: 'cortex-a57', memoryMB: 4096, cpuCount: 2,
    diskSizeGB: 32, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci',
    sound: 'hda', gpuType: 'virtio-gpu', notes: 'Ubuntu ARM64 (aarch64)'
  },
  {
    id: 'debian-arm64', name: 'Debian ARM64', icon: 'linux', color: '#d70a53',
    architecture: 'aarch64', machine: 'virt', cpuType: 'cortex-a72', memoryMB: 2048, cpuCount: 2,
    diskSizeGB: 24, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci',
    sound: 'hda', gpuType: 'virtio-gpu', notes: 'Debian ARM64'
  },
  {
    id: 'android-arm64', name: 'Android', icon: 'arm', color: '#3ddc84',
    architecture: 'aarch64', machine: 'virt', cpuType: 'cortex-a76', memoryMB: 4096, cpuCount: 4,
    diskSizeGB: 16, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci',
    sound: 'hda', gpuType: 'virtio-gpu', notes: 'Android (aarch64)'
  },
  {
    id: 'raspberry-pi', name: 'Raspberry Pi OS', icon: 'arm', color: '#c51a4a',
    architecture: 'aarch64', machine: 'raspi4b', cpuType: 'cortex-a72', memoryMB: 2048, cpuCount: 4,
    diskSizeGB: 16, diskInterface: 'sd', networkAdapter: 'virtio-net-pci',
    sound: 'hda', gpuType: 'none', notes: 'Raspberry Pi OS (ARM64)'
  },

  // ---- riscv64 预设 ----
  {
    id: 'ubuntu-riscv64', name: 'Ubuntu RISC-V', icon: 'riscv', color: '#283568',
    architecture: 'riscv64', machine: 'virt', cpuType: 'rv64', memoryMB: 2048, cpuCount: 2,
    diskSizeGB: 16, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci',
    sound: 'none', gpuType: 'none', notes: 'Ubuntu RISC-V 64'
  },
  {
    id: 'fedora-riscv64', name: 'Fedora RISC-V', icon: 'riscv', color: '#3c6eb4',
    architecture: 'riscv64', machine: 'virt', cpuType: 'rv64', memoryMB: 2048, cpuCount: 2,
    diskSizeGB: 16, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci',
    sound: 'none', gpuType: 'none', notes: 'Fedora RISC-V 64'
  },

  // ---- ppc64 预设 ----
  {
    id: 'ubuntu-ppc64', name: 'Ubuntu PPC64', icon: 'ppc', color: '#dd4814',
    architecture: 'ppc64', machine: 'pseries', cpuType: 'power9', memoryMB: 4096, cpuCount: 2,
    diskSizeGB: 32, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci',
    sound: 'none', gpuType: 'std', notes: 'Ubuntu PowerPC 64'
  },

  // ---- loongarch64 预设 ----
  {
    id: 'loongnix', name: 'Loongnix', icon: 'loongarch', color: '#e60012',
    architecture: 'loongarch64', machine: 'virt', cpuType: 'la464', memoryMB: 2048, cpuCount: 2,
    diskSizeGB: 24, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci',
    sound: 'none', gpuType: 'none', notes: 'Loongnix (龙芯)'
  },

  // ---- s390x 预设 ----
  {
    id: 'ubuntu-s390x', name: 'Ubuntu s390x', icon: 'mainframe', color: '#dd4814',
    architecture: 's390x', machine: 's390-ccw-virtio', cpuType: 'max', memoryMB: 2048, cpuCount: 2,
    diskSizeGB: 16, diskInterface: 'virtio', networkAdapter: 'virtio-net-ccw',
    sound: 'none', gpuType: 'none', notes: 'Ubuntu IBM s390x'
  },

  // ---- 通用/自定义 ----
  {
    id: 'other', name: '其他', icon: 'pc', color: '#34c759',
    architecture: 'x86_64', machine: 'pc', cpuType: 'host', memoryMB: 2048, cpuCount: 1,
    diskSizeGB: 16, diskInterface: 'sata', networkAdapter: 'e1000',
    sound: 'hda', gpuType: 'std', notes: '自定义'
  }
];

// ============================================================
// 列出所有 VM
// ============================================================
function list(dataDir) {
  const result = [];
  if (!fs.existsSync(dataDir)) return result;
  for (const entry of fs.readdirSync(dataDir)) {
    const dir = path.join(dataDir, entry);
    if (!fs.statSync(dir).isDirectory()) continue;
    const cfgFile = path.join(dir, CONFIG_FILE);
    if (!fs.existsSync(cfgFile)) continue;
    try {
      const raw = fs.readFileSync(cfgFile, 'utf8').replace(/^\uFEFF/, '');
      const cfg = JSON.parse(raw);
      cfg._id = entry;
      cfg._dir = dir;
      result.push(cfg);
    } catch (e) {
      // 损坏的配置文件,跳过
    }
  }
  return result.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

// ============================================================
// 读取单个 VM
// ============================================================
function get(dataDir, vmId) {
  assertVmId(vmId, 'get');
  const dir = safeJoinVmDir(dataDir, vmId);
  const cfgFile = path.join(dir, CONFIG_FILE);
  if (!fs.existsSync(cfgFile)) return null;
  const raw = fs.readFileSync(cfgFile, 'utf8').replace(/^\uFEFF/, '');
  const cfg = JSON.parse(raw);
  cfg._id = vmId;
  cfg._dir = dir;
  return cfg;
}

// ============================================================
// 创建新 VM
// ============================================================
function create(dataDir, config, qemuImgPath) {
  // SECURITY: 对用户输入的 config 做规范化 + 类型强转 + 字段白名单
  const normalized = normalizeConfig(config || {});
  const vmId = 'vm-' + crypto.randomBytes(6).toString('hex');
  const dir = safeJoinVmDir(dataDir, vmId);
  fs.mkdirSync(dir, { recursive: true });

  const cfg = { ...defaultConfig(), ...normalized };
  cfg.createdAt = new Date().toISOString();
  cfg.updatedAt = cfg.createdAt;
  // 再洗一次 qemuExtraArgs(防御深度)
  cfg.qemuExtraArgs = sanitizeQemuExtraArgs(cfg.qemuExtraArgs).cleaned;

  // 创建空磁盘镜像(若用户在向导中选择了创建新磁盘)
  if (cfg.drives && cfg.drives.length) {
    for (const drive of cfg.drives) {
      if (drive.type === 'disk' && drive.sizeGB > 0 && !drive.path) {
        const diskPath = path.join(dir, `disk-${drive.id}.qcow2`);
        // 新生成的路径天然在 VM 目录内,跳过 allowOutside 校验
        createQcow2(diskPath, drive.sizeGB, qemuImgPath);
        drive.path = diskPath;
      } else if (drive.path) {
        // 校验已存在的路径:disk 必须在 VM 目录内,cdrom 允许外+扩展名校验
        const opts = {
          type: drive.type,
          allowOutside: drive.type === 'cdrom',
          allowedExts: drive.type === 'cdrom' ? ['iso', 'cue', 'bin', 'img', 'dmg', 'nrg', 'mds', 'ccd'] : null,
        };
        const r = validateDiskPath(drive.path, dir, opts);
        if (!r.valid) {
          // 不致命:直接剔除该驱动器,防止误操作
          drive.path = '';
          drive._warn = r.reason;
        } else {
          drive.path = r.abs;
        }
      }
    }
  }

  save(dataDir, vmId, cfg);
  cfg._id = vmId;
  cfg._dir = dir;
  return cfg;
}

// ============================================================
// 更新 VM 配置
// ============================================================
function update(dataDir, vmId, config) {
  assertVmId(vmId, 'update');
  const dir = safeJoinVmDir(dataDir, vmId);
  const old = get(dataDir, vmId);
  if (!old) throw new Error('VM 不存在');
  // 规范化新配置,然后与旧配置合并(保留旧的磁盘路径等运行时字段未改部分)
  const normalized = normalizeConfig(config || {});
  // 对 drives 逐个做路径校验
  if (Array.isArray(normalized.drives)) {
    normalized.drives = normalized.drives.map(drive => {
      if (!drive.path) return drive;
      const opts = {
        type: drive.type,
        allowOutside: drive.type === 'cdrom',
        allowedExts: drive.type === 'cdrom' ? ['iso', 'cue', 'bin', 'img', 'dmg', 'nrg', 'mds', 'ccd'] : null,
      };
      const r = validateDiskPath(drive.path, dir, opts);
      if (!r.valid) {
        // 非法的路径,保留原配置对应 drive 的 path(如果存在)
        const oldDrive = old.drives && old.drives.find(o => o.id === drive.id);
        return { ...drive, path: oldDrive ? oldDrive.path : '', _warn: r.reason };
      }
      return { ...drive, path: r.abs };
    });
  }
  normalized.qemuExtraArgs = sanitizeQemuExtraArgs(normalized.qemuExtraArgs).cleaned;

  const cfg = { ...old, ...normalized, _id: vmId, updatedAt: new Date().toISOString() };
  save(dataDir, vmId, cfg);
  return cfg;
}

// ============================================================
// 删除 VM
// ============================================================
function deleteVm(dataDir, vmId, deleteFiles = true) {
  assertVmId(vmId, 'delete');
  const dir = safeJoinVmDir(dataDir, vmId);
  // deleteFiles 强制转布尔(防止传入对象/字符串等非布尔值的歧义)
  const reallyDelete = !!deleteFiles;
  if (!fs.existsSync(dir)) return false;
  if (reallyDelete) {
    // 最后一道防线:解析真实路径后必须仍在 dataDir 内
    const realDir = fs.realpathSync(dir);
    const realDataDir = fs.realpathSync(dataDir);
    if (realDir !== realDataDir && !realDir.startsWith(realDataDir + path.sep)) {
      throw new Error(`拒绝删除目录 ${realDir}:不在数据目录内`);
    }
    fs.rmSync(dir, { recursive: true, force: true });
  } else {
    // 只删除配置,保留磁盘(用户可能想保留数据)
    const cfgFile = path.join(dir, CONFIG_FILE);
    if (fs.existsSync(cfgFile)) fs.unlinkSync(cfgFile);
  }
  return true;
}

// ============================================================
// 克隆 VM
// ============================================================
function clone(dataDir, vmId, newName, qemuImgPath) {
  assertVmId(vmId, 'clone');
  const src = get(dataDir, vmId);
  if (!src) throw new Error('源 VM 不存在');
  const newId = 'vm-' + crypto.randomBytes(6).toString('hex');
  const newDir = safeJoinVmDir(dataDir, newId);
  fs.mkdirSync(newDir, { recursive: true });

  // 复制磁盘
  const newDrives = (src.drives || []).map(d => {
    if (d.type === 'disk' && d.path) {
      const baseName = path.basename(d.path);
      // 防止 basename 里含路径片段(双重保险:只能用白名字符)
      const safeBase = /^[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,12}$/.test(baseName)
        ? baseName
        : `disk-${d.id || '0'}.qcow2`;
      const newPath = path.join(newDir, safeBase);
      if (fs.existsSync(d.path)) {
        fs.copyFileSync(d.path, newPath);
      }
      return { ...d, path: newPath };
    }
    return d;
  });

  const cfg = { ...src, name: typeof newName === 'string' ? String(newName).slice(0, 100) : (src.name + ' 副本'),
    drives: newDrives, _id: undefined, _dir: undefined,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  save(dataDir, newId, cfg);
  cfg._id = newId;
  cfg._dir = newDir;
  return cfg;
}

// ============================================================
// 内部:保存配置
// ============================================================
function save(dataDir, vmId, config) {
  assertVmId(vmId, 'save');
  const dir = safeJoinVmDir(dataDir, vmId);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const cfg = { ...config };
  delete cfg._id; delete cfg._dir;  // 不持久化运行时字段
  // 保存前再洗一遍 normalize + qemuExtraArgs 净化
  // (防御直接调用 save() 的旁路路径)
  try { cfg.qemuExtraArgs = sanitizeQemuExtraArgs(cfg.qemuExtraArgs).cleaned; } catch (e) {}
  fs.writeFileSync(path.join(dir, CONFIG_FILE), JSON.stringify(cfg, null, 2), 'utf8');
}

// ============================================================
// 内部:创建 qcow2 磁盘镜像
// ============================================================
function createQcow2(filePath, sizeGB, qemuImgPath) {
  // 优先使用传入的 qemu-img 路径
  if (qemuImgPath && fs.existsSync(qemuImgPath)) {
    try {
      execFileSync(qemuImgPath, ['create', '-f', 'qcow2', filePath, `${sizeGB}G`], { stdio: 'pipe' });
      return;
    } catch (e) { /* 回退到稀疏文件 */ }
  }
  // 回退:尝试同目录的 qemu-img.exe
  const localQemuImg = path.join(path.dirname(process.argv[1] || __dirname), '..', 'src', 'qemu', 'qemu-img.exe');
  if (fs.existsSync(localQemuImg)) {
    try {
      execFileSync(localQemuImg, ['create', '-f', 'qcow2', filePath, `${sizeGB}G`], { stdio: 'pipe' });
      return;
    } catch (e) { /* 回退到稀疏文件 */ }
  }
  // 最终回退:创建稀疏文件
  const fd = fs.openSync(filePath, 'w');
  fs.writeSync(fd, Buffer.alloc(1, 0), 0, 1, sizeGB * 1024 * 1024 * 1024 - 1);
  fs.closeSync(fd);
}

// ============================================================
// 导入现有虚拟磁盘
// SECURITY: 源路径走 assertImportDiskFile 强校验(扩展名白名单+物理卷阻断+大小上限)
// 目标路径固定在 VM 目录内(满足 SEC-03 disk 范围约束),basename 受白名单字符约束
// 支持两种模式:
//   - convert (默认,推荐): 用 qemu-img convert 转换为 qcow2(可压缩/转换格式)
//   - copy: 直接复制原文件(保留原格式,大文件较慢但无损)
// onProgress(size, total) 可选回调用于进度反馈
// ============================================================
function importDisk(dataDir, vmId, sourcePath, options = {}, qemuImgPath) {
  assertVmId(vmId, 'importDisk');
  const dir = safeJoinVmDir(dataDir, vmId);
  if (!fs.existsSync(dir)) throw new Error('VM 目录不存在');

  // 源文件强校验
  const info = assertImportDiskFile(sourcePath);
  const srcAbs = info.abs;
  const totalBytes = info.size;

  const mode = options.mode === 'copy' ? 'copy' : 'convert';
  const iface = new Set(['sata', 'ide', 'nvme', 'scsi', 'virtio']).has(options.interface) ? options.interface : 'virtio';
  const driveId = typeof options.driveId === 'string' && /^[A-Za-z0-9_-]+$/.test(options.driveId) ? options.driveId : 'disk0';
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;

  // 目标文件名:固定命名,防止 basename 注入。convert 模式产出 .qcow2,copy 模式保留原扩展名
  const targetExt = mode === 'convert' ? 'qcow2' : info.ext;
  const targetName = `disk-${driveId}-imported.${targetExt}`;
  const targetPath = path.join(dir, targetName);
  // 防御:最终路径必须仍在 VM 目录内
  const baseResolved = path.resolve(dir);
  if (path.resolve(targetPath) !== baseResolved && !path.resolve(targetPath).startsWith(baseResolved + path.sep)) {
    throw new Error('目标磁盘路径越界');
  }

  // 同名已存在则拒绝(避免覆盖)
  if (fs.existsSync(targetPath)) {
    throw new Error(`目标文件已存在: ${targetName},请先删除旧磁盘`);
  }

  if (mode === 'convert') {
    // 优先用 qemu-img convert 转为 qcow2
    const imgPath = qemuImgPath || _findQemuImg();
    if (imgPath && fs.existsSync(imgPath)) {
      try {
        execFileSync(imgPath, ['convert', '-p', '-O', 'qcow2', srcAbs, targetPath], { stdio: 'pipe' });
      } catch (e) {
        // qemu-img 不可用或转换失败,回退到 copy
        if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
        _copyFileWithProgress(srcAbs, targetPath, totalBytes, onProgress);
      }
    } else {
      // 无 qemu-img,直接复制(保留原扩展名以避免格式不一致)
      const fallbackName = `disk-${driveId}-imported.${info.ext}`;
      const fallbackPath = path.join(dir, fallbackName);
      _copyFileWithProgress(srcAbs, fallbackPath, totalBytes, onProgress);
      _applyImportedDrive(dataDir, vmId, driveId, iface, fallbackPath, info.size);
      return { path: fallbackPath, size: info.size, mode: 'copy-fallback' };
    }
  } else {
    _copyFileWithProgress(srcAbs, targetPath, totalBytes, onProgress);
  }

  _applyImportedDrive(dataDir, vmId, driveId, iface, targetPath, info.size);
  return { path: targetPath, size: info.size, mode };
}

// 内部:把导入的磁盘写入 VM config 的 drives 数组
function _applyImportedDrive(dataDir, vmId, driveId, iface, diskPath, sizeBytes) {
  const cfg = get(dataDir, vmId);
  if (!cfg) throw new Error('VM 配置读取失败');
  const sizeGB = Math.max(1, Math.round(sizeBytes / (1024 * 1024 * 1024)));
  // 替换同 id 的 disk,或新增
  const drives = Array.isArray(cfg.drives) ? cfg.drives : [];
  const idx = drives.findIndex(d => d.id === driveId && d.type === 'disk');
  const newDrive = { id: driveId, type: 'disk', interface: iface, path: diskPath, sizeGB, imported: true };
  if (idx >= 0) drives[idx] = newDrive; else drives.push(newDrive);
  cfg.drives = drives;
  save(dataDir, vmId, cfg);
}

// 内部:查找 qemu-img.exe
function _findQemuImg() {
  try {
    const candidates = [
      path.join(__dirname, '..', '..', 'src', 'qemu', 'qemu-img.exe'),
      path.join(__dirname, '..', 'qemu', 'qemu-img.exe'),
    ];
    for (const c of candidates) if (fs.existsSync(c)) return c;
  } catch (e) {}
  return null;
}

// 内部:带进度的文件复制(分块 copy,触发 onProgress)
function _copyFileWithProgress(src, dst, totalBytes, onProgress) {
  const BUF = 4 * 1024 * 1024; // 4MB
  const fdIn = fs.openSync(src, 'r');
  const fdOut = fs.openSync(dst, 'w');
  try {
    let copied = 0;
    const buf = Buffer.alloc(BUF);
    while (copied < totalBytes) {
      const toRead = Math.min(BUF, totalBytes - copied);
      const n = fs.readSync(fdIn, buf, 0, toRead, copied);
      if (n === 0) break;
      fs.writeSync(fdOut, buf, 0, n, copied);
      copied += n;
      if (onProgress) { try { onProgress(copied, totalBytes); } catch (e) {} }
    }
  } finally {
    fs.closeSync(fdIn);
    fs.closeSync(fdOut);
  }
}

// ============================================================
// 计算磁盘使用量
// ============================================================
function calculateDiskUsage(dataDir) {
  let totalBytes = 0;
  if (!fs.existsSync(dataDir)) return { totalBytes, totalMB: 0, formatted: '0 MB' };

  function calcDir(dirPath) {
    try {
      for (const entry of fs.readdirSync(dirPath)) {
        const fullPath = path.join(dirPath, entry);
        const stat = fs.statSync(fullPath);
        if (stat.isDirectory()) {
          calcDir(fullPath);
        } else {
          totalBytes += stat.size;
        }
      }
    } catch (e) { /* 忽略权限错误 */ }
  }

  calcDir(dataDir);

  const totalMB = Math.round(totalBytes / (1024 * 1024));
  let formatted;
  if (totalBytes >= 1024 * 1024 * 1024 * 1024) {
    formatted = (totalBytes / (1024 * 1024 * 1024 * 1024)).toFixed(2) + ' TB';
  } else if (totalBytes >= 1024 * 1024 * 1024) {
    formatted = (totalBytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  } else {
    formatted = totalMB + ' MB';
  }

  return { totalBytes, totalMB, formatted };
}

// ============================================================
// 计算单个 VM 的磁盘使用量
// ============================================================
function calculateVMDiskUsage(dataDir, vmId) {
  assertVmId(vmId, 'calculateVMDiskUsage');
  const dir = safeJoinVmDir(dataDir, vmId);
  if (!fs.existsSync(dir)) return { totalBytes: 0, totalMB: 0, formatted: '0 MB' };

  let totalBytes = 0;
  function calcDir(dirPath) {
    try {
      for (const entry of fs.readdirSync(dirPath)) {
        const fullPath = path.join(dirPath, entry);
        const stat = fs.statSync(fullPath);
        if (stat.isDirectory()) {
          calcDir(fullPath);
        } else {
          totalBytes += stat.size;
        }
      }
    } catch (e) { /* 忽略权限错误 */ }
  }
  calcDir(dir);

  const totalMB = Math.round(totalBytes / (1024 * 1024));
  let formatted;
  if (totalBytes >= 1024 * 1024 * 1024 * 1024) {
    formatted = (totalBytes / (1024 * 1024 * 1024 * 1024)).toFixed(2) + ' TB';
  } else if (totalBytes >= 1024 * 1024 * 1024) {
    formatted = (totalBytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  } else {
    formatted = totalMB + ' MB';
  }

  return { totalBytes, totalMB, formatted };
}

module.exports = {
  defaultConfig,
  OS_PRESETS,
  list, get, create, update, delete: deleteVm, clone, save, createQcow2,
  importDisk,
  calculateDiskUsage, calculateVMDiskUsage
};
