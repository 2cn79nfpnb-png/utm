// QEMU 架构注册表
// 集中管理 QEMU 支持的所有架构、CPU 模型、机器类型、GPU 设备
// 数据来源:QEMU 官方文档 https://www.qemu.org/docs/master/system/

// ============================================================
// 架构定义表
// 每个架构包含:QEMU 二进制名、CPU 模型列表、机器类型、是否支持硬件虚拟化
// ============================================================
const ARCHITECTURES = {
  // ---- x86 架构族 ----
  x86_64: {
    label: 'x86_64 (64位 PC)',
    binary: 'qemu-system-x86_64',
    icon: 'pc',
    machines: [
      { id: 'pc', label: 'PC (i440FX, 默认)', maxCpus: 255 },
      { id: 'q35', label: 'Q35 (现代芯片组)', maxCpus: 255 },
      { id: 'isapc', label: 'ISA PC (旧式)', maxCpus: 1 },
    ],
    cpus: [
      { id: 'host', label: 'host (透传主机CPU,需WHPX)' },
      { id: 'max', label: 'max (最大特性)' },
      { id: 'qemu64', label: 'qemu64 (通用64位)' },
      { id: 'qemu32', label: 'qemu32 (通用32位)' },
      { id: 'Haswell', label: 'Intel Haswell' },
      { id: 'Broadwell', label: 'Intel Broadwell' },
      { id: 'Skylake-Client', label: 'Intel Skylake' },
      { id: 'Skylake-Server', label: 'Intel Skylake-Server' },
      { id: 'Cascadelake-Server', label: 'Intel Cascade Lake' },
      { id: 'Icelake-Client', label: 'Intel Ice Lake' },
      { id: 'Cooperlake', label: 'Intel Cooper Lake' },
      { id: 'EPYC', label: 'AMD EPYC' },
      { id: 'EPYC-v3', label: 'AMD EPYC v3' },
      { id: 'phenom', label: 'AMD Phenom' },
      { id: 'Opteron_G5', label: 'AMD Opteron G5' },
      { id: 'Westmere', label: 'Intel Westmere' },
      { id: 'Nehalem', label: 'Intel Nehalem' },
      { id: 'Penryn', label: 'Intel Penryn' },
      { id: 'core2duo', label: 'Intel Core2 Duo' },
      { id: 'coreduo', label: 'Intel Core Duo' },
      { id: '486', label: 'Intel 486' },
      { id: 'pentium', label: 'Intel Pentium' },
      { id: 'pentium2', label: 'Intel Pentium 2' },
      { id: 'pentium3', label: 'Intel Pentium 3' },
    ],
    accel: ['tcg', 'whpx'],
    defaultCpu: 'qemu64',
    defaultMachine: 'pc',
    supportsGpu: true,
    supportsUefi: true,
  },

  i386: {
    label: 'i386 (32位 PC)',
    binary: 'qemu-system-i386',
    icon: 'pc',
    machines: [
      { id: 'pc', label: 'PC (i440FX)', maxCpus: 255 },
      { id: 'q35', label: 'Q35', maxCpus: 255 },
      { id: 'isapc', label: 'ISA PC', maxCpus: 1 },
    ],
    cpus: [
      { id: 'max', label: 'max' },
      { id: 'qemu32', label: 'qemu32' },
      { id: 'qemu64', label: 'qemu64' },
      { id: '486', label: 'Intel 486' },
      { id: 'pentium', label: 'Pentium' },
      { id: 'pentium2', label: 'Pentium 2' },
      { id: 'pentium3', label: 'Pentium 3' },
      { id: 'coreduo', label: 'Core Duo' },
      { id: 'core2duo', label: 'Core2 Duo' },
      { id: 'Broadwell', label: 'Broadwell' },
      { id: 'Haswell', label: 'Haswell' },
      { id: 'Nehalem', label: 'Nehalem' },
    ],
    accel: ['tcg', 'whpx'],
    defaultCpu: 'qemu32',
    defaultMachine: 'pc',
    supportsGpu: true,
    supportsUefi: true,
  },

  // ---- ARM 架构族 ----
  aarch64: {
    label: 'aarch64 (ARM64)',
    binary: 'qemu-system-aarch64',
    icon: 'arm',
    machines: [
      // virt:理论上限 512+ vCPU,Windows 上 TCG/WHPX 保守上限 255
      { id: 'virt', label: 'virt (通用虚拟平台,推荐)', maxCpus: 255 },
      // Raspberry Pi 3B:BCM2837 = 4 核 Cortex-A53
      { id: 'raspi3b', label: 'Raspberry Pi 3B', maxCpus: 4 },
      // Raspberry Pi 4B:BCM2711 = 4 核 Cortex-A72 (QEMU raspi4b 硬编码最多 4)
      { id: 'raspi4b', label: 'Raspberry Pi 4B', maxCpus: 4 },
      { id: 'x-plain', label: 'Xilinx Zynq', maxCpus: 2 },
    ],
    cpus: [
      { id: 'max', label: 'max (最大特性)' },
      { id: 'cortex-a53', label: 'Cortex-A53' },
      { id: 'cortex-a57', label: 'Cortex-A57' },
      { id: 'cortex-a72', label: 'Cortex-A72' },
      { id: 'cortex-a76', label: 'Cortex-A76' },
      { id: 'neoverse-n1', label: 'Neoverse N1' },
      { id: 'neoverse-v1', label: 'Neoverse V1' },
      { id: 'neoverse-n2', label: 'Neoverse N2' },
    ],
    accel: ['tcg'],
    defaultCpu: 'cortex-a57',
    defaultMachine: 'virt',
    supportsGpu: true,
    supportsUefi: true,
  },

  arm: {
    label: 'arm (ARM32)',
    binary: 'qemu-system-arm',
    icon: 'arm',
    machines: [
      { id: 'virt', label: 'virt (通用)', maxCpus: 255 },
      { id: 'vexpress-a9', label: 'Versatile Express A9', maxCpus: 4 },
      { id: 'vexpress-a15', label: 'Versatile Express A15', maxCpus: 4 },
      // Raspberry Pi 2B:BCM2836 = 4 核 Cortex-A7
      { id: 'raspi2b', label: 'Raspberry Pi 2B', maxCpus: 4 },
      { id: 'xilinx-zynq-a9', label: 'Xilinx Zynq A9', maxCpus: 2 },
      { id: 'collie', label: 'Sharp Collie (PDA)', maxCpus: 1 },
    ],
    cpus: [
      { id: 'cortex-a7', label: 'Cortex-A7' },
      { id: 'cortex-a8', label: 'Cortex-A8' },
      { id: 'cortex-a9', label: 'Cortex-A9' },
      { id: 'cortex-a15', label: 'Cortex-A15' },
      { id: 'arm1176', label: 'ARM1176' },
      { id: 'arm926', label: 'ARM926' },
      { id: 'pxa270', label: 'PXA270' },
    ],
    accel: ['tcg'],
    defaultCpu: 'cortex-a15',
    defaultMachine: 'virt',
    supportsGpu: true,
    supportsUefi: true,
  },

  // ---- RISC-V 架构族 ----
  riscv64: {
    label: 'riscv64 (RISC-V 64位)',
    binary: 'qemu-system-riscv64',
    icon: 'riscv',
    machines: [
      { id: 'virt', label: 'virt (通用,推荐)', maxCpus: 512 },
      // SiFive U:U54-MC = 4 核 + E51 管理核,QEMU 模拟通常 4 核
      { id: 'sifive_u', label: 'SiFive Unleashed', maxCpus: 4 },
      { id: 'sifive_e', label: 'SiFive E', maxCpus: 1 },
    ],
    cpus: [
      { id: 'max', label: 'max (最大特性)' },
      { id: 'rv64', label: 'rv64 (通用)' },
      { id: 'sifive-u54', label: 'SiFive U54' },
      { id: 'sifive-u74', label: 'SiFive U74' },
      { id: 'thead-c906', label: 'T-Head C906' },
      { id: 'veyron-v1', label: 'Veyron V1' },
    ],
    accel: ['tcg'],
    defaultCpu: 'rv64',
    defaultMachine: 'virt',
    supportsGpu: false,
    supportsUefi: true,
  },

  riscv32: {
    label: 'riscv32 (RISC-V 32位)',
    binary: 'qemu-system-riscv32',
    icon: 'riscv',
    machines: [
      { id: 'virt', label: 'virt (通用)', maxCpus: 512 },
      { id: 'sifive_e', label: 'SiFive E', maxCpus: 1 },
    ],
    cpus: [
      { id: 'rv32', label: 'rv32 (通用)' },
      { id: 'sifive-u34', label: 'SiFive U34' },
      { id: 'sifive-e31', label: 'SiFive E31' },
    ],
    accel: ['tcg'],
    defaultCpu: 'rv32',
    defaultMachine: 'virt',
    supportsGpu: false,
    supportsUefi: false,
  },

  // ---- PowerPC 架构族 ----
  ppc64: {
    label: 'ppc64 (PowerPC 64位)',
    binary: 'qemu-system-ppc64',
    icon: 'ppc',
    machines: [
      // pSeries:PowerVM 支持超多 CPU,QEMU 模拟上限 2048+,保守 255
      { id: 'pseries', label: 'pSeries (POWER,推荐)', maxCpus: 255 },
      { id: 'powernv', label: 'PowerNV (裸机)', maxCpus: 255 },
      // mac99:PowerMac G4 最多 4 核
      { id: 'mac99', label: 'Mac99 (G4)', maxCpus: 4 },
    ],
    cpus: [
      { id: 'power9', label: 'POWER9' },
      { id: 'power8', label: 'POWER8' },
      { id: 'power8e', label: 'POWER8E' },
      { id: 'power7', label: 'POWER7' },
      { id: 'power7+', label: 'POWER7+' },
      { id: 'max', label: 'max' },
    ],
    accel: ['tcg'],
    defaultCpu: 'power9',
    defaultMachine: 'pseries',
    supportsGpu: true,
    supportsUefi: false,
  },

  ppc: {
    label: 'ppc (PowerPC 32位)',
    binary: 'qemu-system-ppc',
    icon: 'ppc',
    machines: [
      { id: 'g3beige', label: 'G3 Beige', maxCpus: 1 },
      { id: 'mac99', label: 'Mac99', maxCpus: 4 },
      { id: 'ppce500', label: 'e500', maxCpus: 8 },
      { id: 'ref405ep', label: 'PPC405', maxCpus: 1 },
    ],
    cpus: [
      { id: 'g3', label: 'G3' },
      { id: '740', label: 'PowerPC 740' },
      { id: '750', label: 'PowerPC 750 (G3)' },
      { id: '745', label: 'PowerPC 745' },
      { id: '604', label: 'PowerPC 604' },
      { id: 'e500', label: 'e500' },
    ],
    accel: ['tcg'],
    defaultCpu: '750',
    defaultMachine: 'g3beige',
    supportsGpu: true,
    supportsUefi: false,
  },

  // ---- MIPS 架构族 ----
  mips64: {
    label: 'mips64 (MIPS 64位)',
    binary: 'qemu-system-mips64',
    icon: 'mips',
    machines: [
      // Malta:最多 16 核 CPU
      { id: 'malta', label: 'MIPS Malta (推荐)', maxCpus: 16 },
      { id: 'mipssim', label: 'MIPSsim', maxCpus: 1 },
      { id: 'magnum', label: 'MIPS Magnum', maxCpus: 1 },
    ],
    cpus: [
      { id: 'MIPS64R2-generic', label: 'MIPS64R2 Generic' },
      { id: '5KEc', label: 'MIPS 5KEc' },
      { id: 'Loongson-3A', label: 'Loongson 3A' },
      { id: 'mips64dspr2', label: 'MIPS64 DSP R2' },
    ],
    accel: ['tcg'],
    defaultCpu: 'MIPS64R2-generic',
    defaultMachine: 'malta',
    supportsGpu: true,
    supportsUefi: false,
  },

  mips: {
    label: 'mips (MIPS 32位)',
    binary: 'qemu-system-mips',
    icon: 'mips',
    machines: [
      { id: 'malta', label: 'MIPS Malta', maxCpus: 16 },
      { id: 'mipssim', label: 'MIPSsim', maxCpus: 1 },
      { id: 'magnum', label: 'MIPS Magnum', maxCpus: 1 },
    ],
    cpus: [
      { id: '4KEcR1', label: 'MIPS 4KEcR1' },
      { id: '24Kf', label: 'MIPS 24Kf' },
      { id: '74Kf', label: 'MIPS 74Kf' },
      { id: 'mips32r2', label: 'MIPS32R2' },
    ],
    accel: ['tcg'],
    defaultCpu: '24Kf',
    defaultMachine: 'malta',
    supportsGpu: true,
    supportsUefi: false,
  },

  mipsel: {
    label: 'mipsel (MIPS 小端序)',
    binary: 'qemu-system-mipsel',
    icon: 'mips',
    machines: [
      { id: 'malta', label: 'MIPS Malta', maxCpus: 16 },
      { id: 'mipssim', label: 'MIPSsim', maxCpus: 1 },
    ],
    cpus: [
      { id: '24Kf', label: 'MIPS 24Kf' },
      { id: '74Kf', label: 'MIPS 74Kf' },
      { id: '4KEcR1', label: 'MIPS 4KEcR1' },
    ],
    accel: ['tcg'],
    defaultCpu: '24Kf',
    defaultMachine: 'malta',
    supportsGpu: true,
    supportsUefi: false,
  },

  // ---- IBM s390x ----
  s390x: {
    label: 's390x (IBM 大型机)',
    binary: 'qemu-system-s390x',
    icon: 'mainframe',
    machines: [
      // s390 CCW virtio:理论上限 248+ CPU,保守 255
      { id: 's390-ccw-virtio', label: 's390 CCW virtio (推荐)', maxCpus: 255 },
    ],
    cpus: [
      { id: 'max', label: 'max' },
      { id: 'z14', label: 'IBM z14' },
      { id: 'z13', label: 'IBM z13' },
      { id: 'zEC12', label: 'IBM zEC12' },
      { id: 'z196', label: 'IBM z196' },
      { id: 'qemu', label: 'qemu (通用)' },
    ],
    accel: ['tcg'],
    defaultCpu: 'max',
    defaultMachine: 's390-ccw-virtio',
    supportsGpu: false,
    supportsUefi: false,
  },

  // ---- SPARC 架构族 ----
  sparc64: {
    label: 'sparc64 (SPARC 64位)',
    binary: 'qemu-system-sparc64',
    icon: 'sparc',
    machines: [
      // sun4u/sun4v:最多 16 核模拟
      { id: 'sun4u', label: 'Sun4u (UltraSPARC)', maxCpus: 16 },
      { id: 'sun4v', label: 'Sun4v (Niagara)', maxCpus: 32 },
    ],
    cpus: [
      { id: 'TI-UltraSparc-I', label: 'TI UltraSPARC I' },
      { id: 'TI-UltraSparc-II', label: 'TI UltraSPARC II' },
      { id: 'TI-UltraSparc-IIi', label: 'TI UltraSPARC IIi' },
      { id: 'Sun-UltraSparc-III', label: 'Sun UltraSPARC III' },
      { id: 'Sun-UltraSparc-IV', label: 'Sun UltraSPARC IV' },
      { id: 'Fujitsu-Sparc64', label: 'Fujitsu Sparc64' },
    ],
    accel: ['tcg'],
    defaultCpu: 'TI-UltraSparc-IIi',
    defaultMachine: 'sun4u',
    supportsGpu: true,
    supportsUefi: false,
  },

  // ---- LoongArch ----
  loongarch64: {
    label: 'loongarch64 (龙芯)',
    binary: 'qemu-system-loongarch64',
    icon: 'loongarch',
    machines: [
      { id: 'virt', label: 'virt (通用,推荐)', maxCpus: 255 },
    ],
    cpus: [
      { id: 'la464', label: 'LA464' },
      { id: 'max', label: 'max' },
    ],
    accel: ['tcg'],
    defaultCpu: 'la464',
    defaultMachine: 'virt',
    supportsGpu: false,
    supportsUefi: true,
  },

  // ---- Motorola 68k ----
  m68k: {
    label: 'm68k (Motorola 68k)',
    binary: 'qemu-system-m68k',
    icon: 'm68k',
    machines: [
      { id: 'q800', label: 'Macintosh Quadra 800', maxCpus: 1 },
      { id: 'mcf5208evb', label: 'MCF5208 EVB', maxCpus: 1 },
      { id: 'next-cube', label: 'NeXT Cube', maxCpus: 1 },
      { id: 'virt', label: 'virt (通用)', maxCpus: 255 },
    ],
    cpus: [
      { id: 'm68040', label: 'Motorola 68040' },
      { id: 'm68060', label: 'Motorola 68060' },
      { id: 'm5208', label: 'ColdFire M5208' },
    ],
    accel: ['tcg'],
    defaultCpu: 'm68040',
    defaultMachine: 'q800',
    supportsGpu: false,
    supportsUefi: false,
  },

  // ---- Alpha ----
  alpha: {
    label: 'alpha (DEC Alpha)',
    binary: 'qemu-system-alpha',
    icon: 'alpha',
    machines: [
      { id: 'clipper', label: 'Clipper (默认)', maxCpus: 1 },
      { id: 'dp264', label: 'DP264', maxCpus: 4 },
    ],
    cpus: [
      { id: 'ev4', label: 'EV4' },
      { id: 'ev5', label: 'EV5' },
      { id: 'ev56', label: 'EV56' },
      { id: 'ev6', label: 'EV6' },
      { id: 'ev67', label: 'EV67' },
      { id: 'ev68', label: 'EV68' },
    ],
    accel: ['tcg'],
    defaultCpu: 'ev67',
    defaultMachine: 'clipper',
    supportsGpu: true,
    supportsUefi: false,
  },

  // ---- HPPA ----
  hppa: {
    label: 'hppa (PA-RISC)',
    binary: 'qemu-system-hppa',
    icon: 'hppa',
    machines: [
      // HP PA-RISC 工作站:最多 4 路 CPU
      { id: 'C3700', label: 'HP C3700', maxCpus: 4 },
      { id: 'B160L', label: 'HP B160L', maxCpus: 1 },
    ],
    cpus: [
      { id: 'max', label: 'max' },
    ],
    accel: ['tcg'],
    defaultCpu: 'max',
    defaultMachine: 'C3700',
    supportsGpu: true,
    supportsUefi: false,
  },

  // ---- Xtensa ----
  xtensa: {
    label: 'xtensa (Tensilica Xtensa)',
    binary: 'qemu-system-xtensa',
    icon: 'xtensa',
    machines: [
      { id: 'virt', label: 'virt (通用)', maxCpus: 8 },
      { id: 'sim', label: 'sim (模拟器)', maxCpus: 1 },
      { id: 'kc705', label: 'KC705 开发板', maxCpus: 2 },
    ],
    cpus: [
      { id: 'dc233c', label: 'Diamond DC233c' },
      { id: 'de212', label: 'Diamond DE212' },
    ],
    accel: ['tcg'],
    defaultCpu: 'dc233c',
    defaultMachine: 'virt',
    supportsGpu: false,
    supportsUefi: false,
  },
};

// ============================================================
// GPU/显示设备定义表
// ============================================================
const GPU_DEVICES = [
  { id: 'virtio-vga', label: 'virtio-vga (半虚拟化,性能最佳)', archs: ['x86_64', 'i386', 'aarch64', 'arm', 'ppc64'], requiresGl: false },
  { id: 'virtio-gpu', label: 'virtio-gpu (半虚拟化GPU,无VGA兼容)', archs: ['x86_64', 'i386', 'aarch64', 'arm', 'ppc64', 'riscv64'], requiresGl: false },
  { id: 'virtio-gpu-gl', label: 'virtio-gpu-gl (带OpenGL加速)', archs: ['x86_64', 'i386', 'aarch64', 'arm', 'ppc64'], requiresGl: true },
  { id: 'bochs', label: 'Bochs VBE (兼容性好)', archs: ['x86_64', 'i386'], requiresGl: false },
  { id: 'cirrus', label: 'Cirrus Logic GD5446 (老旧系统兼容)', archs: ['x86_64', 'i386', 'ppc64', 'ppc', 'mips64', 'mips', 'mipsel', 'alpha', 'sparc64'], requiresGl: false },
  { id: 'std', label: '标准 VGA (广泛兼容)', archs: ['x86_64', 'i386', 'ppc64', 'ppc', 'mips64', 'mips', 'mipsel', 'alpha', 'hppa'], requiresGl: false },
  { id: 'vmware-svga', label: 'VMware SVGA-II', archs: ['x86_64', 'i386'], requiresGl: false },
  { id: 'ati-vga', label: 'ATI Radeon (模拟GPU)', archs: ['x86_64', 'i386', 'ppc64'], requiresGl: false },
  { id: 'qxl', label: 'QXL (SPICE优化)', archs: ['x86_64', 'i386', 'aarch64', 'arm', 'ppc64'], requiresGl: false },
  { id: 'ramfb', label: 'ramfb (简单帧缓冲,适合嵌入式)', archs: ['x86_64', 'i386', 'aarch64', 'arm', 'riscv64', 'riscv32', 'loongarch64', 'm68k', 's390x', 'xtensa'], requiresGl: false },
  { id: 'tcx', label: 'Sun TCX (SPARC专用)', archs: ['sparc64'], requiresGl: false },
  { id: 'cg3', label: 'Sun CG3 (SPARC专用)', archs: ['sparc64'], requiresGl: false },
  { id: 'none', label: '无GPU (纯命令行/串口)', archs: [], requiresGl: false },
];

// ============================================================
// 加速器定义
// ============================================================
const ACCELERATORS = [
  {
    id: 'auto', label: '自动 (优先硬件虚拟化,回退软件模拟)',
    availableArchs: ['x86_64', 'i386', 'aarch64'],
    desc: '自动选择最佳加速器',
  },
  {
    id: 'whpx', label: 'WHPX (Windows Hypervisor Platform 硬件虚拟化)',
    availableArchs: ['x86_64', 'i386'],
    desc: '利用 Windows 虚拟化平台,接近原生性能。需在系统设置中启用 WHPX',
  },
  {
    id: 'tcg', label: 'TCG (纯软件 CPU 模拟)',
    availableArchs: [], // 所有架构都支持
    desc: '完全软件模拟,兼容所有架构,但性能较低',
  },
];

// ============================================================
// 辅助函数:根据架构获取 QEMU 二进制文件名
// ============================================================
function getBinaryName(architecture) {
  const arch = ARCHITECTURES[architecture];
  if (!arch) return 'qemu-system-x86_64';
  return arch.binary;
}

// ============================================================
// 辅助函数:根据架构获取可用 CPU 模型列表
// ============================================================
function getCpuModels(architecture) {
  const arch = ARCHITECTURES[architecture];
  if (!arch) return [];
  return arch.cpus;
}

// ============================================================
// 辅助函数:根据架构获取可用机器类型
// ============================================================
function getMachines(architecture) {
  const arch = ARCHITECTURES[architecture];
  if (!arch) return [];
  return arch.machines;
}

// ============================================================
// 辅助函数:查询 (架构, 机器类型) 的最大 CPU 数
// 未注册的机器类型返回保守上限 1 (防止误配)
// ============================================================
function getMachineMaxCpus(architecture, machineId) {
  const arch = ARCHITECTURES[architecture];
  if (!arch) return 1;
  const mid = machineId || arch.defaultMachine;
  const mach = (arch.machines || []).find(m => m.id === mid);
  if (mach && Number.isInteger(mach.maxCpus) && mach.maxCpus > 0) {
    return mach.maxCpus;
  }
  // 未显式声明上限的机器类型,按架构分类给保守默认值
  // x86/arm/aarch64 virt 通常 > 4,但嵌入式开发板默认 4 核以下
  if (['x86_64', 'i386'].includes(architecture)) return 255;
  if (architecture === 'aarch64' && mid === 'virt') return 255;
  if (architecture === 'arm' && mid === 'virt') return 255;
  if (architecture === 'riscv64' && mid === 'virt') return 512;
  if (architecture === 'riscv32' && mid === 'virt') return 512;
  if (architecture === 'ppc64') return 255;
  if (architecture === 'loongarch64') return 255;
  if (architecture === 's390x') return 255;
  if (architecture === 'sparc64') return 32;
  return 4;
}

// ============================================================
// 辅助函数:根据架构获取可用 GPU 设备
// ============================================================
function getGpuDevices(architecture) {
  return GPU_DEVICES.filter(gpu => {
    if (gpu.archs.length === 0) return true; // 空数组表示所有架构通用(如 'none')
    return gpu.archs.includes(architecture);
  });
}

// ============================================================
// 辅助函数:根据架构获取可用加速器
// ============================================================
function getAccelerators(architecture) {
  return ACCELERATORS.filter(accel => {
    if (accel.availableArchs.length === 0) return true; // TCG 支持所有架构
    return accel.availableArchs.includes(architecture);
  });
}

// ============================================================
// 辅助函数:获取架构默认值
// ============================================================
function getArchDefaults(architecture) {
  const arch = ARCHITECTURES[architecture];
  if (!arch) return null;
  return {
    cpu: arch.defaultCpu,
    machine: arch.defaultMachine,
    accel: arch.accel.includes('whpx') ? 'auto' : 'tcg',
    supportsGpu: arch.supportsGpu,
    supportsUefi: arch.supportsUefi,
  };
}


// ============================================================
// 辅助函数:为架构挑选兼容的 GPU (优先级: cirrus > std > ramfb > none)
// ============================================================
function _pickGpuForArch(architecture) {
  const candidates = ['cirrus', 'std', 'ramfb'];
  for (const id of candidates) {
    const def = GPU_DEVICES.find(g => g.id === id);
    if (def && (def.archs.length === 0 || def.archs.includes(architecture))) {
      return id;
    }
  }
  return null;
}
// ============================================================
// 辅助函数:获取所有架构列表(用于 UI 下拉框)
// ============================================================
function getArchitectureList() {
  return Object.entries(ARCHITECTURES).map(([id, arch]) => ({
    id,
    label: arch.label,
    icon: arch.icon,
  }));
}

// ============================================================
// 辅助函数:检查架构是否支持指定加速器
// ============================================================
function supportsAccel(architecture, accelType) {
  const arch = ARCHITECTURES[architecture];
  if (!arch) return false;
  if (accelType === 'tcg') return true; // TCG 支持所有架构
  return arch.accel.includes(accelType);
}

// ============================================================
// 硬件兼容性验证
// 检查 CPU / GPU / 加速器 / 架构之间的兼容性
// @returns { valid: boolean, errors: string[], warnings: string[], corrections: object }
// ============================================================
function validateCompatibility(config) {
  const errors = [];
  const warnings = [];
  const corrections = {};

  const arch = config.architecture || 'x86_64';
  const archInfo = ARCHITECTURES[arch];
  if (!archInfo) {
    errors.push(`不支持的架构: ${arch}`);
    return { valid: false, errors, warnings, corrections };
  }

  const accelType = (config.acceleration?.type) || (config.useHypervisor ? 'whpx' : 'tcg');
  let cpuType = config.cpu?.type || archInfo.defaultCpu || 'qemu64';
  const gpuType = config.gpu?.type || (archInfo.supportsGpu ? 'virtio-vga' : 'none');

  // ---- 1. 架构-机器类型 匹配校验 (关键!) ----
  // QEMU 每个架构只支持特定机器类型,错误组合会导致 "unsupported machine type" 致命错误
  const machineType = config.machine || archInfo.defaultMachine;
  const validMachines = (archInfo.machines || []).map(function(m) { return m.id; });
  if (!validMachines.includes(machineType)) {
    errors.push(
      '机器类型 "' + machineType + '" 不受 ' + archInfo.label + ' 支持 ' +
      '(仅支持: ' + validMachines.join(', ') + ')'
    );
  }

  // ---- 2. 加速器与架构兼容性 ----
  // WHPX 仅支持 x86_64 和 i386
  if ((accelType === 'whpx' || accelType === 'auto') && !archInfo.accel.includes('whpx')) {
    errors.push(`加速器 ${accelType.toUpperCase()} 不支持 ${archInfo.label},WHPX 仅支持 x86 架构`);
  }

  // ---- 3. CPU 与加速器兼容性 ----
  // host CPU 仅在 KVM/WHPX 下有效,TCG 模式必须回退
  if (cpuType === 'host') {
    if (accelType === 'tcg') {
      corrections.cpu = archInfo.defaultCpu || 'qemu64';
      warnings.push(`CPU "host" 在 TCG 软件模拟模式下不可用,已自动切换为 "${corrections.cpu}"`);
    } else if (accelType === 'whpx' || accelType === 'auto') {
      // WHPX 模式下 host 可能导致 VP exit code 4 崩溃 (QEMU 11.0 已知问题)
      corrections.cpu = 'qemu64';
      warnings.push(`CPU "host" 在 WHPX 模式下可能崩溃 (VP exit code 4),已自动切换为 "qemu64"`);
    }
  }

  // 检查 CPU 是否属于该架构的 CPU 列表
  const cpuExists = archInfo.cpus.some(c => c.id === cpuType);
  if (!cpuExists && cpuType !== 'host') {
    warnings.push(`CPU "${cpuType}" 可能不属于 ${archInfo.label} 的标准 CPU 列表`);
  }

  // ---- 4. GPU 与架构兼容性 ----
  if (gpuType !== 'none') {
    const gpuDef = GPU_DEVICES.find(g => g.id === gpuType);
    if (gpuDef) {
      if (gpuDef.archs.length > 0 && !gpuDef.archs.includes(arch)) {
        // 不支持的 GPU → 自动降级为该架构兼容的 GPU (cirrus > std > 其他)
        // 不再作为致命错误,改为 correction
        const fallback = _pickGpuForArch(arch);
        if (fallback) {
          corrections.gpu = fallback;
          warnings.push(
            `GPU \"${gpuDef.label}\" 不支持 ${archInfo.label} (仅支持: ${gpuDef.archs.join(', ')}),` +
            `已自动降级为 \"${fallback}\"`
          );
        } else {
          corrections.gpu = 'none';
          warnings.push(
            `GPU \"${gpuDef.label}\" 不支持 ${archInfo.label},` +
            `且无兼容 GPU 可用,已设为 \"无 GPU\"`
          );
        }
      }
    } else {
      warnings.push(`未知 GPU 类型: \"${gpuType}\"`);
    }

    // 架构标记不支持 GPU 时,强制设为 none
    if (!archInfo.supportsGpu && gpuType !== 'none') {
      corrections.gpu = 'none';
      warnings.push(`${archInfo.label} 架构不支持 GPU 设备,已设为 \"无 GPU\"`);
    }
  }

  // ---- 5. virtio-gpu-gl 与加速器兼容性 ----
  // virtio-gpu-gl 需要 OpenGL 宿主支持,TCG 模式下性能极差且可能崩溃
  if (gpuType === 'virtio-gpu-gl' && accelType === 'tcg') {
    corrections.gpu = 'virtio-gpu';
    warnings.push(`"virtio-gpu-gl" (OpenGL加速) 在 TCG 软件模拟模式下性能极差,已切换为 "virtio-gpu"`);
  }

  // ---- 6. GPU 与机器类型兼容性 ----
  // 某些机器类型不支持特定 GPU (如 raspi 机器类型有内置 GPU)
  // machineType 已在步骤 1 声明,此处复用
  if (machineType && machineType.startsWith('raspi') && gpuType !== 'none') {
    corrections.gpu = 'none';
    warnings.push(`机器类型 "${machineType}" 有内置 GPU,外部 GPU 设备已禁用`);
  }

  // ---- 7. SPARC 专用 GPU 检查 ----
  if ((gpuType === 'tcx' || gpuType === 'cg3') && arch !== 'sparc64') {
    errors.push(`GPU "${gpuType}" 是 SPARC 专用设备,不能用于 ${archInfo.label}`);
  }

  // ---- 8. x86 专用 GPU 检查 ----
  if ((gpuType === 'bochs' || gpuType === 'vmware-svga') && !['x86_64', 'i386'].includes(arch)) {
    errors.push(`GPU "${gpuType}" 是 x86 专用设备,不能用于 ${archInfo.label}`);
  }

  // ---- 9. 声卡与架构兼容性 ----
  const soundAdapter = config.sound?.adapter || 'hda';
  if (config.sound?.enabled) {
    // sb16 仅支持 x86/旧架构
    if (soundAdapter === 'sb16' && !['x86_64', 'i386', 'mips64', 'mips', 'mipsel'].includes(arch)) {
      corrections.sound = 'none';
      warnings.push(`声卡 "sb16" 不支持 ${archInfo.label},已禁用声音`);
    }
    // s390x/loongarch64 等架构通常不支持声卡
    if (['s390x', 'loongarch64', 'riscv64', 'riscv32', 'xtensa'].includes(arch)) {
      corrections.sound = 'none';
      warnings.push(`${archInfo.label} 架构通常不支持声卡,已禁用声音`);
    }
  }

  // ---- 10. 网络适配器与架构兼容性 ----
  const netAdapter = config.network?.adapter || 'virtio-net-pci';
  if (config.network?.enabled) {
    // virtio-net-pci 在某些架构上可能需要不同名称
    if (arch === 's390x' && netAdapter === 'virtio-net-pci') {
      corrections.networkAdapter = 'virtio-net-ccw';
      warnings.push(`s390x 架构使用 CCW 总线,网络适配器已切换为 "virtio-net-ccw"`);
    }
  }

  // ---- 11. 磁盘接口与架构兼容性 ----
  for (const drive of (config.drives || [])) {
    const iface = drive.interface || 'sata';
    // NVMe 仅支持 PCIe 架构 (x86, ARM, PPC64)
    if (iface === 'nvme' && !['x86_64', 'i386', 'aarch64', 'arm', 'ppc64'].includes(arch)) {
      warnings.push(`NVMe 接口在 ${archInfo.label} 上可能不被支持,建议使用 virtio 或 scsi`);
    }
    // virtio-blk 在 s390x 上需要 virtio-blk-ccw
    if (iface === 'virtio' && arch === 's390x') {
      warnings.push(`virtio 磁盘在 s390x 上需要使用 CCW 总线`);
    }
  }

  // ---- 11.1 Windows 老版本 + NVMe 不兼容警告 ----
  // Win7/8/8.1 原生没有内置 NVMe 驱动,强行用会 BSOD
  const guestNameLC = String(config.name || "").toLowerCase();
  const guestIconLC = String(config.icon || "").toLowerCase();
  const guestNotesLC = String(config.notes || "").toLowerCase();
  const guestPresetLC = String(config.presetId || "").toLowerCase();
  const legacyWindowsGuest = (
    /win(?:dows[-_ ]?|[-_ ]?)(?:7|8(?:\.1)?|vista|xp)(?![\d])/i.test(guestNameLC) ||
    guestPresetLC.startsWith("windows") ||
    (guestIconLC.includes("windows") || guestNotesLC.includes("windows"))
  );
  if (legacyWindowsGuest) {
    for (const drive of (config.drives || [])) {
      if (drive.interface === "nvme") {
        warnings.push(
          "客户机 " + JSON.stringify(config.name) + " 为 Windows 8.1/7/Vista/XP,原生无 NVMe 驱动," +
          "使用 NVMe 磁盘可能蓝屏,建议改用 virtio 或 sata 接口"
        );
        break;  // 每 VM 只提示一次
      }
    }
  }

  // ---- 11.2 sharedDirectories 路径类型前置校验 ----
  // smb= 必须指向目录,不能是 .iso / .qcow2 等文件
  // 这里做字符串级检查,实际 statSync 校验保留在 qemu-builder.js 里
  if (Array.isArray(config.sharedDirectories)) {
    const BAD_SHARE_EXT = /\.(iso|img|qcow2|qcow|vmdk|vdi|raw|bin|cue|dmg|nrg|mds|ccd|zip|rar|7z|exe|msi)$/i;
    for (const share of config.sharedDirectories) {
      if (share && typeof share.path === "string" && BAD_SHARE_EXT.test(share.path)) {
        warnings.push(
          "共享目录 " + JSON.stringify(share.path) + " 看起来是磁盘镜像/归档文件,smb 共享必须指向真实目录," +
          "该条目会被启动时跳过"
        );
      }
    }
  }

  // ---- 12. 机器类型最大 CPU 数校验 (自动修正) ----
  // 修复 "Invalid SMP CPUs N. The max CPUs supported by machine 'X' is M" 报错
  // 注意:machineType 已在步骤 5 声明,这里复用
  const maxCpus = getMachineMaxCpus(arch, machineType);
  const reqCpuCount = Number.isInteger(config.cpu?.count) ? config.cpu.count : (config.cpu?.cores || 2);
  if (reqCpuCount > maxCpus) {
    const clamped = maxCpus;
    // 同时修正 count / cores
    corrections.cpuCount = clamped;
    corrections.cpuCores = clamped;
    corrections.cpuThreads = 1;
    warnings.push(
      `机器类型 "${machineType}" 最多支持 ${maxCpus} 个 CPU,` +
      `原配置 ${reqCpuCount} 核已自动裁剪为 ${clamped} 核`
    );
  } else if (reqCpuCount < 1) {
    corrections.cpuCount = 1;
    corrections.cpuCores = 1;
    corrections.cpuThreads = 1;
    warnings.push(`CPU 数量必须 ≥ 1,已自动修正为 1 核`);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    corrections,
  };
}

// ============================================================
// 辅助函数:应用兼容性修正到配置
// ============================================================
function applyCorrections(config, corrections) {
  if (!corrections) return config;
  const corrected = { ...config, cpu: { ...config.cpu }, gpu: { ...config.gpu }, sound: { ...config.sound }, network: { ...config.network } };

  if (corrections.cpu) {
    corrected.cpu = { ...corrected.cpu, type: corrections.cpu };
  }
  // CPU 核心/线程/总数修正(机器类型最大 CPU 数上限裁剪)
  if (Number.isInteger(corrections.cpuCount)) {
    corrected.cpu.count = corrections.cpuCount;
  }
  if (Number.isInteger(corrections.cpuCores)) {
    corrected.cpu.cores = corrections.cpuCores;
  }
  if (Number.isInteger(corrections.cpuThreads)) {
    corrected.cpu.threads = corrections.cpuThreads;
  }
  if (corrections.gpu) {
    corrected.gpu = { ...corrected.gpu, type: corrections.gpu };
  }
  if (corrections.sound) {
    corrected.sound = { ...corrected.sound, enabled: false };
  }
  if (corrections.networkAdapter) {
    corrected.network = { ...corrected.network, adapter: corrections.networkAdapter };
  }

  return corrected;
}

module.exports = {
  ARCHITECTURES,
  GPU_DEVICES,
  ACCELERATORS,
  getBinaryName,
  getCpuModels,
  getMachines,
  getMachineMaxCpus,
  getGpuDevices,
  getAccelerators,
  getArchDefaults,
  getArchitectureList,
  supportsAccel,
  validateCompatibility,
  applyCorrections,
};

