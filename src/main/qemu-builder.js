// QEMU 命令行构造器
// 把 UTM 风格的 VM 配置转换为 qemu-system-x86_64.exe 启动参数

const path = require('path');
const fs = require('fs');
const net = require('net');
const QemuArch = require('./qemu-arch');
const {
  validateDiskPath, validateSnapshotName, sanitizeQemuExtraArgs,
  looksLikePhysicalDevice,
} = require('./security');

// ============================================================
// UEFI 固件候选路径(Windows 常见安装位置)
// ============================================================
const UEFI_FIRMWARE_CANDIDATES = [
  // MSYS2 / Stefan Weil 构建常见路径
  path.join('C:', 'msys64', 'mingw64', 'share', 'qemu', 'edk2-x86_64-code.fd'),
  path.join('C:', 'msys64', 'usr', 'share', 'qemu', 'edk2-x86_64-code.fd'),
  path.join('C:', 'Program Files', 'qemu', 'share', 'qemu', 'edk2-x86_64-code.fd'),
  path.join('C:', 'Program Files', 'qemu', 'edk2-x86_64-code.fd'),
  // 旧版 OVMF 命名
  path.join('C:', 'Program Files', 'qemu', 'share', 'qemu', 'ovmf-x64', 'OVMF_CODE.fd'),
  path.join('C:', 'msys64', 'mingw64', 'share', 'qemu', 'ovmf-x64', 'OVMF_CODE.fd'),
  // 相对路径(开发目录)
  path.join(__dirname, '..', 'qemu', 'share', 'qemu', 'edk2-x86_64-code.fd'),
  path.join(__dirname, '..', 'qemu', 'edk2-x86_64-code.fd'),
  path.join(__dirname, '..', 'qemu', 'share', 'qemu', 'ovmf-x64', 'OVMF_CODE.fd'),
  // resourcesPath (打包后)
  path.join(process.resourcesPath || '', 'qemu', 'share', 'qemu', 'edk2-x86_64-code.fd')
];

// ============================================================
// 自动检测 UEFI 固件路径
// ============================================================
function detectUefiFirmware() {
  for (const candidate of UEFI_FIRMWARE_CANDIDATES) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch (e) { /* 忽略 */ }
  }
  return null;
}

// ============================================================
// 解析显示分辨率
// ============================================================
function parseResolution(resStr) {
  if (!resStr) return { w: 1024, h: 768 };
  const m = String(resStr).match(/^(\d+)x(\d+)$/);
  if (m) return { w: parseInt(m[1]), h: parseInt(m[2]) };
  return { w: 1024, h: 768 };
}

// ============================================================
// 主构造函数
// @returns { args: string[], vncPort: number, qmpPort: number, warnings: string[] }
// @throws {Error} 当硬件配置存在不可恢复的兼容性冲突时抛出
// ============================================================
async function buildArgs(config, dataDir) {
  // ---- 硬件兼容性校验 ----
  const validation = QemuArch.validateCompatibility(config);
  if (!validation.valid) {
    const errMsg = validation.errors.join('; ');
    throw new Error(`硬件兼容性冲突: ${errMsg}`);
  }

  // 应用自动修正
  let effectiveConfig = config;
  if (Object.keys(validation.corrections).length > 0) {
    effectiveConfig = QemuArch.applyCorrections(config, validation.corrections);
  }
  const warnings = validation.warnings;

  const args = [];

  // ---- 机器与架构 ----
  // 关键:检测是否需要 USB 总线 (USB 输入设备或 USB 控制器)
  const needsUsbBus = (
    (effectiveConfig.usb && effectiveConfig.usb.enabled) ||
    (effectiveConfig.input && (
      (effectiveConfig.input.mouse && effectiveConfig.input.mouse.startsWith("usb-")) ||
      (effectiveConfig.input.keyboard && effectiveConfig.input.keyboard.startsWith("usb-"))
    ))
  );
  args.push("-machine", buildMachineArg(effectiveConfig, needsUsbBus));

  // ---- CPU (架构感知) ----
  const arch = effectiveConfig.architecture || 'x86_64';
  const archInfo = QemuArch.ARCHITECTURES[arch];
  let cpuType = effectiveConfig.cpu?.type || 'qemu64';
  const accelType = (effectiveConfig.acceleration?.type) || (effectiveConfig.useHypervisor ? 'whpx' : 'tcg');

  // TCG 模式下不能使用 'host' (host 仅在 KVM/WHPX 下有效)
  if (cpuType === 'host' && accelType === 'tcg') {
    cpuType = archInfo?.defaultCpu || 'qemu64';
  }
  // WHPX 模式下 host CPU 可能导致 VP exit code 4 崩溃,回退到 qemu64
  if (cpuType === 'host' && (accelType === 'whpx' || accelType === 'auto')) {
    cpuType = 'qemu64';
  }
  // CPU model 有效性校验:若当前 QEMU 版本不支持该 model,回退到默认
  const knownCpuIds = (archInfo && archInfo.cpus || []).map(function(c) { return c.id; });
  const isKnownCpu = knownCpuIds.indexOf(cpuType) >= 0 || cpuType === "host";
  if (!isKnownCpu && archInfo && archInfo.defaultCpu) {
    warnings.push("CPU model '" + cpuType + "' 不在 " + archInfo.label + " 已知列表,回退到默认 '" + archInfo.defaultCpu + "'");
    cpuType = archInfo.defaultCpu;
  }
  args.push("-cpu", cpuType);

  // CPU 核心数 — 二次防御裁剪
  // 即使配置通过 validateCompatibility,直接传入或磁盘配置不同步也可能超限
  const machineForCpu = effectiveConfig.machine || archInfo?.defaultMachine || 'pc';
  const maxCpusForMachine = QemuArch.getMachineMaxCpus
    ? (QemuArch.getMachineMaxCpus(arch, machineForCpu) || 255)
    : 255;
  let rawCpuCount = effectiveConfig.cpu?.count || 2;
  let rawCores = effectiveConfig.cpu?.cores || rawCpuCount;
  let rawThreads = effectiveConfig.cpu?.threads || 1;
  let cpuCount = Math.max(1, Math.min(rawCpuCount, maxCpusForMachine));
  let cores = Math.max(1, Math.min(rawCores, maxCpusForMachine));
  let threads = Math.max(1, Math.min(rawThreads, 8));
  // count = cores * threads,保持 QEMU smp 参数语义一致
  const product = cores * threads;
  if (product > maxCpusForMachine) {
    // 若乘积超上限,优先保持 threads=1,缩减 cores
    threads = 1;
    cores = Math.min(cores, maxCpusForMachine);
    cpuCount = cores;
  } else if (cpuCount !== product) {
    cpuCount = product;
  }
  if (rawCpuCount !== cpuCount || rawCores !== cores || rawThreads !== threads) {
    warnings.push(
      `[SMP] CPU 配置已修正:机器 "${machineForCpu}" 上限 ${maxCpusForMachine} 核,` +
      `生效 count=${cpuCount}, cores=${cores}, threads=${threads} ` +
      `(原: count=${rawCpuCount}, cores=${rawCores}, threads=${rawThreads})`
    );
  }
  args.push('-smp', `${cpuCount},cores=${cores},threads=${threads}`);

  // ---- 内存 ----
  args.push('-m', `${effectiveConfig.memoryMB}`);

  // ---- 加速器(支持 TCG 软件模拟和 WHPX 硬件虚拟化) ----
  args.push(...buildAcceleratorArgs(effectiveConfig));

  // ---- RTC 时钟(Windows 客户机使用本地时间,Linux 使用 UTC) ----
  // 检测 Windows 客户机:icon / presetId / 名称 / 备注 多字段交叉匹配
  // 历史教训:icon=pc 且 presetId=other 但 name=windows8.1 会被误判为 Linux,
  // 导致 Windows 客户机时钟慢 8 小时
  const iconLC = (effectiveConfig.icon || "").toLowerCase();
  const presetLC = (effectiveConfig.presetId || "").toLowerCase();
  const nameLC = (effectiveConfig.name || "").toLowerCase();
  const notesLC = (effectiveConfig.notes || "").toLowerCase();
    // 注意:不能用 \bwindows,因为 "windows8.1" 里 "windows" 后面是数字(word char),
  // \b 不成立 → 会导致 Windows 客户机被误判为 Linux, RTC 慢 8 小时
  const isWindowsGuest = (
    iconLC.includes("windows") ||
    presetLC.startsWith("windows") ||
    nameLC.includes("windows") ||
    nameLC.startsWith("win") ||
    /\bwin(?:dows-?xp|-?vista|-?7|-?8(?:\.1)?|-?10|-?11)\b/i.test(nameLC) ||
    notesLC.includes("windows")
  );
  if (!isWindowsGuest) {
    // 反向兜底:x86_64 + BIOS 固件 + SMP >= 2 → 提示用户标记客户机类型
    const isPcArch = ['x86_64', 'i386'].includes(effectiveConfig.architecture);
    const biosFirmware = (effectiveConfig.boot?.firmware || 'bios') === 'bios';
    const hasManyCpus = (effectiveConfig.cpu?.count || 0) >= 2 || (effectiveConfig.cpu?.cores || 0) >= 2;
    if (isPcArch && biosFirmware && hasManyCpus) {
      warnings.push('无法从配置判断客户机类型,RTC 使用 UTC;若为 Windows 客户机请在设置中标记,否则时钟可能偏差');
    }
  }
  args.push('-rtc', `base=${isWindowsGuest ? 'localtime' : 'utc'}`);

  // ---- 启动顺序 ----
  const bootOrder = effectiveConfig.boot?.order === 'cd' ? 'd' :
                    effectiveConfig.boot?.order === 'disk' ? 'c' :
                    effectiveConfig.boot?.order === 'network' ? 'n' : 'c';
  args.push('-boot', `order=${bootOrder}`);

  // ---- UEFI 固件(可选,自动检测) ----
  if (effectiveConfig.boot?.firmware === 'uefi') {
    let uefiPath = effectiveConfig.boot.uefiPath;
    if (!uefiPath) {
      uefiPath = detectUefiFirmware();
    }
    if (uefiPath) {
      args.push('-bios', uefiPath);
    } else {
      warnings.push('配置请求 UEFI 固件但未找到 OVMF/EDK2,已回退到 BIOS');
    }
  }

  // ---- 磁盘与光驱 ----
  // 推导 VM 目录: 优先 _dir, 否则从第一个 drive.path 取父目录, 最后 fallback dataDir
  let vmDir = effectiveConfig._dir || '';
  if (!vmDir) {
    const firstDrive = (effectiveConfig.drives || []).find(d => d.path && d.path.length > 0);
    if (firstDrive) {
      const parent = path.dirname(firstDrive.path);
      // 父目录是单个 VM 的目录, 取它自己(不是往上)
      vmDir = parent;
    }
  }
  if (!vmDir) vmDir = dataDir || '';
  // 控制器复用结构:一个控制器支持多个设备,避免每盘新建
  // AHCI/SATA:一个 ich9-ahci 控制器有 6 个端口 (0-5)
  const sata = { controllerIdx: 0, created: false, portIdx: 0 };
  // IDE:一个 ide 控制器支持 4 个设备 (ide0.0, ide0.1, ide1.0, ide1.1)
  const ide = { controllerIdx: 0, channelIdx: 0 };
  let nvmeIdx = 0, virtioIdx = 0;
  // SCSI:一个 lsi53c895a 最多 7 个 target
  const scsi = { controllerIdx: 0, created: false, targetIdx: 0 };
  for (const drive of (effectiveConfig.drives || [])) {
    const driveArgs = buildDriveArgs(drive, { sata, ide, nvmeIdx, scsi, virtioIdx }, vmDir, effectiveConfig.machine);
    args.push(...driveArgs.args);
    if (Array.isArray(driveArgs.warnings) && driveArgs.warnings.length) {
      warnings.push(...driveArgs.warnings);
    }
    if (drive.interface === 'nvme') nvmeIdx++;
    else if (drive.interface === 'virtio') virtioIdx++;
  }

  // ---- 网络 ----
  if (effectiveConfig.network && effectiveConfig.network.enabled) {
    const sharedDirs = effectiveConfig.sharedDirectories || [];
    if (sharedDirs.length > 0) {
      const r = buildNetworkArgsWithShares(effectiveConfig.network, sharedDirs);
      args.push(...r.args);
      if (Array.isArray(r.warnings) && r.warnings.length) warnings.push(...r.warnings);
    } else {
      args.push(...buildNetworkArgs(effectiveConfig.network));
    }
  }

  // ---- USB ----
  if (effectiveConfig.usb && effectiveConfig.usb.enabled) {
    args.push(...buildUsbArgs(effectiveConfig.usb));
  }

  // ---- 声音 ----
  if (effectiveConfig.sound && effectiveConfig.sound.enabled) {
    args.push(...buildSoundArgs(effectiveConfig.sound));
  }

  // ---- 显示(VNC 或 SPICE) ----
  const vncPort = await findFreePort(5900);
  const qmpPort = await findFreePort(4444);
  const resolution = parseResolution(effectiveConfig.display?.resolution);
  const gpuType = effectiveConfig.gpu?.type || (archInfo?.supportsGpu ? 'virtio-vga' : 'none');

  if (effectiveConfig.display && effectiveConfig.display.type === 'spice') {
    const spicePort = await findFreePort(5930);
    args.push('-spice', `port=${spicePort},addr=127.0.0.1,disable-ticketing=yes`);
    args.push(...buildGpuArgs(gpuType, resolution, true, effectiveConfig));
    args.push('-display', 'spice-app');
  } else if (gpuType === 'none') {
    // 无 GPU 模式:纯串口/命令行
    // 仍然加 -vnc 以便 noVNC 窗口可以连接(某些无 GPU 架构如 loongarch64/riscv64
    // 通过 UEFI 帧缓冲或 ramfb 仍有显示输出),用 -display none 防止 QEMU 开本地窗口
    args.push('-vnc', `127.0.0.1:${vncPort - 5900}`);
    args.push('-display', 'none');
  } else {
    // 默认 VNC(noVNC 通过 webview 连接)
    // 关键:-display none 防止 QEMU 同时尝试本地 SDL/GTK 显示窗口
    // (Windows 上如果默认 SDL 初始化失败会直接导致启动崩溃)
    args.push('-vnc', `127.0.0.1:${vncPort - 5900}`);
    args.push('-display', 'none');
    args.push(...buildGpuArgs(gpuType, resolution, false, effectiveConfig));
  }

  // ---- 输入设备 ----
  // 很多架构没有 USB 总线,s390x/sparc64/m68k/alpha/hppa/xtensa 等不支持
  // 对支持 USB 的架构,若需要 USB 输入设备且无显式 USB 控制器,自动注入 qemu-xhci
  const NO_USB_ARCHES = ["s390x", "sparc64", "m68k", "alpha", "hppa", "xtensa"];
  const noUsbMachines = ["isapc"];
  // 统一 USB 控制器默认值逻辑:和 buildUsbArgs 保持一致
  // 关键:[] 是 truthy,必须显式检查 length
  const rawControllers = (effectiveConfig.usb && effectiveConfig.usb.controllers);
  const effectiveCtrlList = (rawControllers && rawControllers.length > 0) ? rawControllers : ['usb-xhci'];
  const hasUsbController = effectiveConfig.usb && effectiveConfig.usb.enabled;
  const skipUsbInput = NO_USB_ARCHES.includes(arch) || noUsbMachines.includes(machineForCpu) || machineForCpu.startsWith("raspi");
  const inputMouse = (effectiveConfig.input && effectiveConfig.input.mouse) || "usb-tablet";
  const inputKbd = (effectiveConfig.input && effectiveConfig.input.keyboard) || "usb-kbd";
  const wantsUsbInput = inputMouse.startsWith("usb-") || inputKbd.startsWith("usb-");
  if (skipUsbInput) {
    // 该架构/机器没有 USB,跳过 USB 输入设备,QEMU 使用默认输入
  } else if (!wantsUsbInput) {
    // 用户选了非 USB 输入设备(如 PS/2),直接添加
    args.push("-device", inputMouse);
    args.push("-device", inputKbd);
  } else if (hasUsbController) {
    // 已有 USB 控制器(从 buildUsbArgs 来)
    // 多控制器并存时(如 ehci + xhci),必须显式绑定 bus,否则 QEMU 会随机分配
    // 优先级:xhci(USB 3.0 兼容性更好) > ehci > 不指定
    // 使用和 buildUsbArgs 一致的默认控制器列表,确保 bus 绑定到实际生成的控制器
    let targetBus = '';
    if (effectiveCtrlList.includes('usb-xhci')) {
      targetBus = 'xhci.0';
    } else if (effectiveCtrlList.includes('usb-ehci')) {
      targetBus = 'ehci.0';
    }
    if (targetBus) {
      args.push("-device", inputMouse + ",bus=" + targetBus);
      args.push("-device", inputKbd + ",bus=" + targetBus);
    } else {
      // 兜底:未知控制器,不指定 bus,QEMU 自动分配
      args.push("-device", inputMouse);
      args.push("-device", inputKbd);
    }
  } else {
    // 需要 USB 输入设备但没显式 USB 控制器 -> 自动注入 qemu-xhci
    const xhciId = "xhci-input";
    args.push("-device", "qemu-xhci,id=" + xhciId);
    // 将 USB 输入设备绑定到 XHCI 控制器的第一个 root port
    args.push("-device", inputMouse + ",bus=" + xhciId + ".0");
    args.push("-device", inputKbd + ",bus=" + xhciId + ".0");
  }

  // ---- QMP 控制通道(用于关机/重启/暂停等) ----
  args.push('-qmp', `tcp:127.0.0.1:${qmpPort},server,nowait`);

  // ---- 用户附加参数 ----
  // SECURITY: 再次走白名单净化,防御 vm-store 之外的旁路(例如 qmp-process 直接读取旧磁盘配置)
  if (effectiveConfig.qemuExtraArgs && effectiveConfig.qemuExtraArgs.length) {
    const sanitized = sanitizeQemuExtraArgs(effectiveConfig.qemuExtraArgs, false);
    if (Array.isArray(sanitized.cleaned) && sanitized.cleaned.length) {
      args.push(...sanitized.cleaned);
      if (effectiveConfig.qemuExtraArgs.length !== sanitized.cleaned.length) {
        warnings.push(`已剥离 ${effectiveConfig.qemuExtraArgs.length - sanitized.cleaned.length} 个非白名单 QEMU 参数`);
      }
    }
  }

  // ---- TPM 2.0 安全芯片(可选) ----
  // 两种 backend:
  //   tpm-emulator: 软件模拟 libtpms (Windows 上编译 QEMU 时需 --enable-tpm + libtpms)
  //   tpm-passthrough: 直通宿主机真实 TPM (Windows 上基本不可用,需要 Linux + /dev/tpmrm0)
  if (effectiveConfig.tpm && effectiveConfig.tpm.enabled) {
    const tpmId = 'tpm0';
    const backend = effectiveConfig.tpm.backend || 'emulator';  // emulator | passthrough
    if (backend === 'emulator') {
      // 需要 QEMU 二进制编了 --enable-tpm 才有 -object tpm-emulator
      args.push('-object', `tpm-emulator,id=${tpmId}`);
    } else if (backend === 'passthrough') {
      args.push('-object', `tpm-passthrough,id=${tpmId}`);
    }
    // TPM 设备:
    //   tpm-crb = CRB (Command Response Buffer) 接口,TPM 2.0 现代方式
    //   tpm-tis = TIS (TCG Interface Specification) 接口,老 TPM 1.2
    const tpmDev = (effectiveConfig.tpm.version === '1.2') ? 'tpm-tis' : 'tpm-crb';
    args.push('-device', `${tpmDev},tpmdev=${tpmId}`);
    warnings.push('已启用 TPM 2.0,请确认当前 QEMU 二进制支持 --enable-tpm');
  }

  // ---- 名称 ----
  args.push('-name', effectiveConfig.name || 'UTM VM');

  // 如果发生了自动修正,同时返回修正后的配置,供调用方持久化
  const hasCorrections = Object.keys(validation.corrections).length > 0;
  return { args, vncPort, qmpPort, warnings, correctedConfig: hasCorrections ? effectiveConfig : null };
}

// ============================================================
// 加速器参数构建(TCG 软件模拟 / WHPX 硬件虚拟化)
// ============================================================
function buildAcceleratorArgs(config) {
  const args = [];
  const accel = config.acceleration || {};
  const accelType = accel.type || (config.useHypervisor ? 'whpx' : 'tcg');

  // ---- TCG 软件模拟参数构建 ----
  // QEMU TCG 加速器参数: thread=single|multi, tb-size=N
  // thread 不接受数字,只接受 single 或 multi
  const buildTcgOpts = function () {
    const tcgOpts = [];
    if (accel.tcg) {
      const threadCount = accel.tcg.threadCount || 0;
      // threadCount > 0 表示用户希望多线程模式
      if (threadCount > 0) {
        tcgOpts.push('thread=multi');
      }
      const tbSize = accel.tcg.tbSize || 0;
      if (tbSize > 0) {
        tcgOpts.push(`tb-size=${tbSize}`);
      }
    }
    // 默认 TCG 多线程模式
    if (tcgOpts.length > 0) {
      return 'tcg,' + tcgOpts.join(',');
    }
    return 'tcg,thread=multi';
  };

  if (accelType === 'auto') {
    // 自动模式:优先 WHPX,初始化失败时 QEMU 自动回退 TCG
    args.push('-accel', 'whpx');
    args.push('-accel', buildTcgOpts());
  } else if (accelType === 'whpx') {
    // 用户显式选择 WHPX:仍附加 TCG 回退,防止 WHPX 未启用导致 QEMU 直接崩溃退出
    // 注意:WHPX 运行时崩溃(VP exit code 4)不会被 TCG 回退,需要 main.js 的降级逻辑处理
    args.push('-accel', 'whpx');
    args.push('-accel', buildTcgOpts());
  } else {
    // 用户显式选择 TCG(或默认):只用 TCG,不注入 WHPX
    args.push('-accel', buildTcgOpts());
  }

  return args;
}

// ============================================================
// 辅助:判断当前 (架构, 机器类型) 是否支持 -vga 快捷开关
// -vga std|cirrus|qxl|vmware|tcx|cg3 只在 x86 (pc/q35/isapc) 和 SPARC 机器上有效
// 其他架构的 virt/pSeries/malta 等机器必须用显式 -device xxx-vga 形式
// ============================================================
function _vgaSwitchSupported(arch, machine) {
  // x86 架构的 pc/q35/isapc 机器默认有内置 VGA 控制器
  if (['x86_64', 'i386'].includes(arch)) return true;
  // SPARC (sun4u/sun4v) 内置 VGA (TCX/CG3)
  if (arch === 'sparc64') return true;
  // MIPS malta 内置 VGA
  if (['mips64', 'mips', 'mipsel'].includes(arch) && machine === 'malta') return true;
  return false;
}

// ============================================================
// GPU/显示设备参数构建
// 支持:virtio-vga / virtio-gpu / virtio-gpu-gl / bochs / cirrus / std /
//       vmware-svga / ati-vga / qxl / ramfb / tcx / cg3 / none
// ============================================================
function buildGpuArgs(gpuType, resolution, isSpice, config = {}) {
  const arch = config.architecture || 'x86_64';
  const machine = config.machine || '';
  const glEnabled = config.gpu?.gl ?? false;
  // aarch64 virt 机器 virtio-vga 经常无信号,自动降级为 cirrus
  let effectiveGpu = gpuType;
  if (gpuType === 'virtio-vga' && arch === 'aarch64' && machine !== 'pc') {
    effectiveGpu = 'cirrus';
  }

  const args = [];
  const w = resolution.w || 1024;
  const h = resolution.h || 768;

  switch (effectiveGpu) {
    case 'virtio-vga':
      // virtio-vga:半虚拟化 VGA,性能最佳,支持 EDID 分辨率设置
      args.push('-device', `virtio-vga,max_outputs=1,edid=on,xres=${w},yres=${h}`);
      break;

    case 'virtio-gpu':
      // virtio-gpu:无 VGA 兼容模式的半虚拟化 GPU
      args.push('-device', `virtio-gpu,max_outputs=1,edid=on,xres=${w},yres=${h}`);
      break;

    case 'virtio-gpu-gl':
      // virtio-gpu-gl:带 OpenGL 加速的半虚拟化 GPU
      args.push('-device', `virtio-gpu-gl,max_outputs=1,edid=on,xres=${w},yres=${h}`);
      break;

    case 'bochs':
      // Bochs VBE:x86 兼容性好
      args.push('-device', `bochs-display`);  // QEMU 11.0 不再支持 max_outputs
      break;

    case 'cirrus':
      // Cirrus Logic GD5446:老旧系统兼容
      // -vga cirrus 是 x86/SPARC 机器的快捷开关,非 x86 架构必须显式用 -device cirrus-vga
      if (_vgaSwitchSupported(arch, machine)) {
        args.push('-vga', 'cirrus');
      } else {
        args.push('-device', 'cirrus-vga');
      }
      break;

    case 'std':
      // 标准 VGA:广泛兼容
      // 非 x86 架构没有"标准 VGA"快捷开关,降级为 cirrus-vga
      if (_vgaSwitchSupported(arch, machine)) {
        args.push('-vga', 'std');
      } else {
        args.push('-device', 'cirrus-vga');
      }
      break;

    case 'vmware-svga':
      // VMware SVGA-II — 仅 x86 支持 -vga vmware
      if (_vgaSwitchSupported(arch, machine)) {
        args.push('-vga', 'vmware');
      } else {
        args.push('-device', 'cirrus-vga');
      }
      break;

    case 'ati-vga':
      // ATI Radeon 模拟
      args.push('-device', `ati-vga`);  // QEMU 11.0 简化属性,用 model= 选择具体型号
      break;

    case 'qxl':
      // QXL:SPICE 优化 — 仅 x86 支持 -vga qxl
      if (_vgaSwitchSupported(arch, machine)) {
        args.push('-vga', 'qxl');
      } else {
        args.push('-device', 'cirrus-vga');
      }
      break;

    case 'ramfb':
      // 简单帧缓冲:适合嵌入式/非 x86 架构
      args.push('-device', 'ramfb');
      break;

    case 'tcx':
      // Sun TCX:SPARC 专用
      if (arch === 'sparc64') {
        args.push('-vga', 'tcx');
      } else {
        args.push('-device', 'ramfb');
      }
      break;

    case 'cg3':
      // Sun CG3:SPARC 专用
      if (arch === 'sparc64') {
        args.push('-vga', 'cg3');
      } else {
        args.push('-device', 'ramfb');
      }
      break;

    case 'none':
      // 无 GPU — 不添加显示设备参数
      break;

    default:
      // 默认使用 virtio-vga(如果架构支持)
      args.push('-device', `virtio-vga,max_outputs=1,edid=on,xres=${w},yres=${h}`);
  }

  return args;
}

// ============================================================
// 机器类型参数
// ============================================================
function buildMachineArg(config, needsUsbBus) {
  const arch = config.architecture || 'x86_64';
  const archInfo = QemuArch.ARCHITECTURES[arch];
  let m = config.machine || archInfo?.defaultMachine || 'pc';
  // 启用 USB 控制器、ACPI 等(x86/ARM 系列支持)
  const opts = [];
  // 以下任一条件成立就开启 USB 总线:
  //   a) 显式启用 USB 控制器
  //   b) 需要 USB 输入设备(usb-tablet/usb-kbd)
  //   c) 大多数 QEMU 机器都支持 USB,保守默认开启
  if ((config.usb && config.usb.enabled) || needsUsbBus) {
    opts.push('usb=on');
  }
  // ARM virt 机器类型支持 highmem 选项
  if (arch === 'aarch64' && m === 'virt') {
    opts.push('highmem=on');
  }
  if (opts.length) m += ',' + opts.join(',');
  return m;
}

// ============================================================
// 磁盘/光驱参数
// ============================================================
function buildDriveArgs(drive, idx, vmDir, machine) {
  const args = [];
  const warnings = [];
  const isCdrom = drive.type === 'cdrom';
  const media = isCdrom ? 'cdrom' : 'disk';
  const iftype = drive.interface || 'sata';

  let finalPath = '';
  // -drive 定义后端镜像
  if (drive.path) {
    // SEC-03: 构建参数时再次校验范围 + 物理设备阻断
    const opts = {
      type: drive.type,
      allowOutside: isCdrom,
      allowedExts: isCdrom ? ['iso', 'cue', 'bin', 'img', 'dmg', 'nrg', 'mds', 'ccd'] : null,
    };
     const r = validateDiskPath(drive.path, vmDir || __dirname, opts); 
    
    if (!r.valid) {
      warnings.push(`驱动器 ${drive.id} 路径校验失败(${r.reason}),已跳过该磁盘`);
    } else if (looksLikePhysicalDevice(r.abs)) {
      warnings.push(`驱动器 ${drive.id} 引用物理卷,出于安全考虑已阻止`);
    } else {
      finalPath = r.abs;
    }
  }

  if (finalPath) {
    // 防止 file= 逗号/特殊字符(QEMU 支持用 ,, 转义逗号;这里直接禁止含逗号)
    if (/[",]/.test(finalPath)) {
      warnings.push(`驱动器 ${drive.id} 的路径包含逗号/引号,QEMU 解析不安全,已跳过`);
      finalPath = '';
    }
  }

  if (finalPath) {
    const driveOpts = [`file=${finalPath}`, `media=${media}`, `if=none`, `id=drive-${drive.id}`];
    if (isCdrom) driveOpts.push('readonly=on');
    args.push('-drive', driveOpts.join(','));
  } else if (isCdrom) {
    // 空光驱
    args.push('-drive', `media=${media},if=none,id=drive-${drive.id}`);
  } else if (!drive.path) {
    // 没指定路径的磁盘:允许但不挂载(用户可能还没创建)
    args.push('-drive', `media=${media},if=none,id=drive-${drive.id}`);
  } else {
    // 有 path 但校验失败 → 直接生成空占位 drive 防止前端列表对应项错乱
    args.push('-drive', `media=${media},if=none,id=drive-${drive.id}`);
  }

  // -device 前端控制器
  switch (iftype) {
    case 'sata': {
      // SATA:使用 ICH9 AHCI 控制器,支持 6 个 ports(0-5),多盘共享
      const sataIdx = idx.sata;
      if (!sataIdx.created) {
        args.push('-device', `ich9-ahci,id=ahci${sataIdx.controllerIdx}`);
        sataIdx.created = true;
      }
      if (sataIdx.portIdx > 5) {
        // 端口耗尽:创建第二个 AHCI 控制器(继续 6 端口)
        sataIdx.controllerIdx++;
        args.push('-device', `ich9-ahci,id=ahci${sataIdx.controllerIdx}`);
        sataIdx.portIdx = 0;
      }
      
      // QEMU ich9-ahci 创建 6 条 SATA 子总线,命名规则: ahci<N>.<port> (如 ahci0.0~ahci0.5)
      // QEMU 11 没有独立 sata-hd/sata-cd 设备类型,SATA 总线向下兼容 ATA 协议,
      // 所以 ide-hd/ide-cd 挂在 AHCI SATA 总线上是合法的 (ide-cd/ide-hd 没有 port 参数)
      args.push('-device', `${isCdrom ? 'ide-cd' : 'ide-hd'},bus=ahci${sataIdx.controllerIdx}.${sataIdx.portIdx},drive=drive-${drive.id}`);
      sataIdx.portIdx++;
      break;
    }
    case 'ide': {
      // IDE:pc/q35 默认自带 ISA IDE 控制器,提供 bus ide.0 / ide.1
      // 每个 bus 支持 unit=0(master) / unit=1(slave)
      const ideIdx = idx.ide;
      const channel = Math.floor(ideIdx.channelIdx / 2);
      const slave = ideIdx.channelIdx % 2;
      if (channel >= 2) {
        args.push('-device', `isa-ide,id=ide${channel - 1}`);
      }
      args.push('-device', `${isCdrom ? 'ide-cd' : 'ide-hd'},bus=ide.${channel},unit=${slave},drive=drive-${drive.id}`);
      ideIdx.channelIdx++;
      break;
    }
    case 'nvme': {
      // QEMU 11+ 要求 NVMe 拆成两步: nvme 控制器 + nvme-ns 命名空间
      // 老写法: -device nvme,drive=xxx,serial=... (已废弃)
      const m = machine || 'pc';
      const NON_PCIE_MACHINES = ['pc', 'isapc', 's390-ccw-virtio', 'g3beige', 'malta', 'clipper', 'q800'];
      const PCIE_MACHINES = ['q35', 'virt'];
      let busAttr = '';
      if (PCIE_MACHINES.includes(m) || m.startsWith('pc-q35')) {
        busAttr = ',bus=pcie.0';
      } else if (NON_PCIE_MACHINES.includes(m) || m.startsWith('pc-i440fx')) {
        busAttr = ',bus=pci.0';
      }
      const ctrlId = `nvme${idx.nvmeIdx}`;
      args.push('-device', `nvme,id=${ctrlId},serial=${ctrlId}${busAttr}`);
      args.push('-device', `nvme-ns,drive=drive-${drive.id},bus=${ctrlId},nsid=1`);
      idx.nvmeIdx++;
      break;
    }
    case 'scsi': {
      // SCSI:一个 lsi53c895a 控制器支持最多 7 个 target
      const scsiIdx = idx.scsi;
      if (!scsiIdx.created) {
        args.push('-device', `lsi53c895a,id=scsi${scsiIdx.controllerIdx}`);
        scsiIdx.created = true;
      }
      if (scsiIdx.targetIdx > 6) {
        // target 耗尽:创建第二个 SCSI 控制器
        scsiIdx.controllerIdx++;
        args.push('-device', `lsi53c895a,id=scsi${scsiIdx.controllerIdx}`);
        scsiIdx.targetIdx = 0;
      }
      args.push('-device', `${isCdrom ? 'scsi-cd' : 'scsi-hd'},bus=scsi${scsiIdx.controllerIdx}.${scsiIdx.targetIdx},drive=drive-${drive.id}`);
      scsiIdx.targetIdx++;
      break;
    }
    case 'virtio':
      args.push('-device', `virtio-blk-pci,drive=drive-${drive.id}`);
      break;
    default:
      args.push('-device', `${isCdrom ? 'ide-cd' : 'ide-hd'},drive=drive-${drive.id}`);
  }
  for (let i = 0; i < args.length; i++) {
    if (args[i].includes('drive') || args[i].includes('ahci') || args[i].includes('ide')) {
    }
  }

  return { args, warnings };
}
// ============================================================
function buildNetworkArgs(net) {
  const args = [];
  const adapter = net.adapter || 'virtio-net-pci';
  const mac = net.mac || '';
  let netdev = `user,id=net0`;

  // NAT 模式 + SMB 共享
  if (net.mode === 'nat') {
    netdev = `user,id=net0`;
  } else if (net.mode === 'bridged') {
    // 桥接模式需要 tap 设备(Windows 上用 -netdev tap + PCap)
    netdev = `tap,id=net0`;
  } else if (net.mode === 'hostonly') {
    netdev = `user,id=net0,net=10.0.2.0/24`;
  }

  args.push('-netdev', netdev);
  // MAC 地址在网卡设备上指定 (QEMU netdev 后端不支持 mac= 参数,
  // mac 属于设备层属性。例: -device virtio-net-pci,netdev=net0,mac=...)
  const devProps = [`netdev=net0`];
  if (mac) devProps.push(`mac=${mac}`);
  args.push('-device', `${adapter},${devProps.join(',')}`);
  return args;
}

// ============================================================
// 网络参数扩展(包含 SMB 共享目录)
// ============================================================
function buildNetworkArgsWithShares(net, sharedDirs) {
  const args = [];
  const warnings = [];
  const adapter = net.adapter || 'virtio-net-pci';
  const mac = net.mac || '';

  let netdev = `user,id=net0`;
  if (net.mode === 'bridged') {
    netdev = `tap,id=net0`;
  } else if (net.mode === 'hostonly') {
    netdev = `user,id=net0,net=10.0.2.0/24`;
  }

  // NAT 模式下,添加 SMB 共享目录
  if (net.mode === 'nat' && sharedDirs && sharedDirs.length) {
    // SEC-07: 共享目录路径强校验
    for (const share of sharedDirs) {
      if (!share || typeof share.path !== 'string' || !share.path) continue;
      // 物理卷 / NT 命名空间阻断
      if (looksLikePhysicalDevice(share.path)) {
        warnings.push('共享目录路径引用物理卷,出于安全考虑已阻止');
        continue;
      }
      let abs;
      try { abs = path.resolve(share.path); } catch (e) { warnings.push('共享目录路径解析失败,已跳过'); continue; }
      // 禁止路径包含逗号/引号/分号,防止 QEMU netdev 选项解析被污染
      if (/[",;]/.test(abs)) { warnings.push('共享目录路径包含逗号/引号/分号,已跳过'); continue; }
      try { if (!fs.statSync(abs).isDirectory()) { warnings.push('共享目录路径不是目录,已跳过'); continue; } }
      catch (e) { warnings.push(`共享目录 ${abs} 不存在或不可访问,已跳过`); continue; }

      // 安全规则:禁止根目录与系统敏感目录(保守策略)
      const rootCheck = path.parse(abs).root;
      if (abs === rootCheck || abs === rootCheck.replace(/\\$/, '')) {
        warnings.push('不允许分享磁盘根目录,已跳过'); continue;
      }
      const forbidPatterns = ['Windows', 'Program Files', 'Program Files (x86)', 'ProgramData', 'System Volume Information'];
      const lower = abs.toLowerCase();
      if (forbidPatterns.some(fp => lower.includes(path.sep + fp.toLowerCase() + path.sep) || lower.startsWith(fp.toLowerCase() + path.sep))) {
        warnings.push('该目录为系统目录,不建议分享,已跳过'); continue;
      }
      netdev += `,smb=${abs}`;
      break;  // QEMU 一个 netdev 只支持一个 smb=,这里只取第一个合法的
    }
  }

  args.push('-netdev', netdev);
  // MAC 地址在网卡设备上指定
  const devProps = [`netdev=net0`];
  if (mac) devProps.push(`mac=${mac}`);
  args.push('-device', `${adapter},${devProps.join(',')}`);
  return { args, warnings };
}

// ============================================================
// USB 参数
// ============================================================
function buildUsbArgs(usb) {
  const args = [];
  // 关键修复:usb.controllers 为空数组时也要回退到默认 xhci
  // [] 在 JS 里是 truthy,|| 不会触发默认值,必须显式检查 length
  const ctrls = (usb.controllers && usb.controllers.length > 0) ? usb.controllers : ['usb-xhci'];
  // 去重 + 优先级:若同时存在 ehci 和 xhci,只生成 xhci (xhci 向下兼容 USB 2.0)
  const hasXhci = ctrls.includes('usb-xhci');
  const hasEhci = ctrls.includes('usb-ehci');
  for (const ctrl of ctrls) {
    if (ctrl === 'usb-ehci') {
      if (hasXhci) continue;  // xhci 存在时跳过 ehci
      args.push('-device', 'usb-ehci,id=ehci');
    } else if (ctrl === 'usb-xhci') {
      args.push('-device', 'qemu-xhci,id=xhci');
    } else if (ctrl === 'usb-uas') {
      args.push('-device', 'usb-uas');
    }
  }
  // 重定向设备:由用户在运行时通过 QMP hotplug
  // 启动时仅添加控制器
  return args;
}

// ============================================================
// 声音参数
// ============================================================
function buildSoundArgs(sound) {
  const args = [];
  const adapter = sound.adapter || 'hda';
  // Windows 上使用 dsound 后端,需在设备之前定义
  args.push('-audiodev', 'dsound,id=snd0');
  switch (adapter) {
    case 'hda':
      args.push('-device', 'intel-hda');
      args.push('-device', 'hda-output,audiodev=snd0');
      break;
    case 'ac97':
      args.push('-device', 'AC97,audiodev=snd0');
      break;
    case 'sb16':
      args.push('-device', 'sb16,audiodev=snd0');
      break;
    case 'es1370':
      args.push('-device', 'ES1370,audiodev=snd0');
      break;
  }
  return args;
}

// ============================================================
// 工具:查找可用端口(异步,正确处理 listen 的异步行为)
// ============================================================
async function findFreePort(start) {
  for (let port = start; port < start + 100; port++) {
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

module.exports = { buildArgs, buildNetworkArgsWithShares, detectUefiFirmware, buildGpuArgs };
