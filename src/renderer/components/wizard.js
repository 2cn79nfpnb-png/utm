// 创建/编辑 VM 向导组件
// 多步骤:1.系统选择 2.CPU/内存 3.磁盘 4.ISO/启动 5.网络/USB/声音/GPU 6.高级 7.确认

// 架构数据缓存(从主进程加载)
let ARCH_DATA = null;

// 根据 (架构, 机器类型) 查询 CPU 上限(与主进程 qemu-arch.getMachineMaxCpus 保持一致)
function getMachineMaxCpus(architecture, machineId) {
  const arch = ARCH_DATA[architecture];
  if (!arch) return 64;
  const mid = machineId || arch.defaultMachine;
  const mach = (arch.machines || []).find(m => m.id === mid);
  if (mach && Number.isInteger(mach.maxCpus) && mach.maxCpus > 0) {
    return mach.maxCpus;
  }
  // 回退策略:与主进程 getMachineMaxCpus 保守默认一致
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

// 将 CPU 核心数输入的 max 属性与提示按机器类型更新,并自动裁剪超限值
function syncCpuCountMax(architecture, machineId) {
  const cpuInput = document.getElementById('cpuCount');
  if (!cpuInput) return;
  const max = getMachineMaxCpus(architecture, machineId);
  cpuInput.max = String(Math.min(max, 64));  // UI 里仍给 64 上限体验,内部会按 max 裁剪
  let curVal = parseInt(cpuInput.value, 10);
  if (!Number.isFinite(curVal) || curVal < 1) curVal = 2;
  if (curVal > max) {
    cpuInput.value = String(max);
    toast(`当前机器类型 "${machineId}" 最多支持 ${max} 核 CPU,已自动调整为 ${max} 核`, 'info');
  }
  // 更新 form-hint 提示(如果找到合适位置)
  const hint = cpuInput.parentElement.querySelector('.form-hint.cpu-max-hint');
  const label = cpuInput.parentElement.querySelector('.form-label');
  if (label) {
    let hintEl = cpuInput.parentElement.querySelector('.form-hint.cpu-max-hint');
    if (!hintEl) {
      hintEl = document.createElement('div');
      hintEl.className = 'form-hint cpu-max-hint';
      cpuInput.parentElement.appendChild(hintEl);
    }
    hintEl.textContent = `机器 "${machineId}" 支持 1~${max} 核;超过将自动裁剪。`;
  }
}

// 操作系统预设(与 vm-store.js 保持同步)
const OS_PRESETS = [
  // x86_64
  { id: 'windows10', name: 'Windows 10/11', icon: 'windows', color: '#0078d4', architecture: 'x86_64', machine: 'pc', cpuType: 'host', memoryMB: 4096, cpuCount: 2, diskSizeGB: 64, diskInterface: 'sata', networkAdapter: 'virtio-net-pci', sound: 'hda', gpuType: 'virtio-vga', notes: 'Windows 10/11 (64 位)' },
  { id: 'windows7',  name: 'Windows 7',    icon: 'windows', color: '#0078d4', architecture: 'x86_64', machine: 'pc', cpuType: 'host', memoryMB: 2048, cpuCount: 2, diskSizeGB: 40, diskInterface: 'ide',   networkAdapter: 'e1000',         sound: 'ac97', gpuType: 'cirrus', notes: 'Windows 7' },
  { id: 'linux',     name: 'Linux',        icon: 'linux',   color: '#f5a623', architecture: 'x86_64', machine: 'pc', cpuType: 'host', memoryMB: 2048, cpuCount: 2, diskSizeGB: 32, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci', sound: 'hda', gpuType: 'virtio-vga', notes: 'Linux 发行版' },
  { id: 'ubuntu',    name: 'Ubuntu',       icon: 'linux',   color: '#dd4814', architecture: 'x86_64', machine: 'pc', cpuType: 'host', memoryMB: 4096, cpuCount: 2, diskSizeGB: 32, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci', sound: 'hda', gpuType: 'virtio-vga', notes: 'Ubuntu / Debian' },
  { id: 'arch',      name: 'Arch Linux',   icon: 'linux',   color: '#1793d1', architecture: 'x86_64', machine: 'pc', cpuType: 'host', memoryMB: 2048, cpuCount: 2, diskSizeGB: 24, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci', sound: 'hda', gpuType: 'virtio-vga', notes: 'Arch Linux' },
  { id: 'freebsd',   name: 'FreeBSD',      icon: 'freebsd', color: '#ab2b28', architecture: 'x86_64', machine: 'pc', cpuType: 'host', memoryMB: 2048, cpuCount: 2, diskSizeGB: 24, diskInterface: 'sata',   networkAdapter: 'virtio-net-pci', sound: 'hda', gpuType: 'std', notes: 'FreeBSD' },
  { id: 'dos',       name: 'DOS/Win9x',    icon: 'pc',      color: '#8e8e93', architecture: 'i386',   machine: 'pc', cpuType: 'qemu64', memoryMB: 256, cpuCount: 1, diskSizeGB: 4,  diskInterface: 'ide',   networkAdapter: 'rtl8139',       sound: 'sb16', gpuType: 'cirrus', notes: 'MS-DOS / Windows 9x' },
  // aarch64
  { id: 'ubuntu-arm64', name: 'Ubuntu ARM64', icon: 'linux', color: '#dd4814', architecture: 'aarch64', machine: 'virt', cpuType: 'cortex-a57', memoryMB: 4096, cpuCount: 2, diskSizeGB: 32, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci', sound: 'hda', gpuType: 'virtio-gpu', notes: 'Ubuntu ARM64' },
  { id: 'debian-arm64', name: 'Debian ARM64', icon: 'linux', color: '#d70a53', architecture: 'aarch64', machine: 'virt', cpuType: 'cortex-a72', memoryMB: 2048, cpuCount: 2, diskSizeGB: 24, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci', sound: 'hda', gpuType: 'virtio-gpu', notes: 'Debian ARM64' },
  { id: 'android-arm64', name: 'Android',  icon: 'arm',     color: '#3ddc84', architecture: 'aarch64', machine: 'virt', cpuType: 'cortex-a76', memoryMB: 4096, cpuCount: 4, diskSizeGB: 16, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci', sound: 'hda', gpuType: 'virtio-gpu', notes: 'Android (aarch64)' },
  { id: 'raspberry-pi', name: 'Raspberry Pi OS', icon: 'arm', color: '#c51a4a', architecture: 'aarch64', machine: 'raspi4b', cpuType: 'cortex-a72', memoryMB: 2048, cpuCount: 4, diskSizeGB: 16, diskInterface: 'sd', networkAdapter: 'virtio-net-pci', sound: 'hda', gpuType: 'none', notes: 'Raspberry Pi OS' },
  // riscv64
  { id: 'ubuntu-riscv64', name: 'Ubuntu RISC-V', icon: 'riscv', color: '#283568', architecture: 'riscv64', machine: 'virt', cpuType: 'rv64', memoryMB: 2048, cpuCount: 2, diskSizeGB: 16, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci', sound: 'none', gpuType: 'none', notes: 'Ubuntu RISC-V 64' },
  { id: 'fedora-riscv64', name: 'Fedora RISC-V', icon: 'riscv', color: '#3c6eb4', architecture: 'riscv64', machine: 'virt', cpuType: 'rv64', memoryMB: 2048, cpuCount: 2, diskSizeGB: 16, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci', sound: 'none', gpuType: 'none', notes: 'Fedora RISC-V 64' },
  // ppc64
  { id: 'ubuntu-ppc64', name: 'Ubuntu PPC64', icon: 'ppc', color: '#dd4814', architecture: 'ppc64', machine: 'pseries', cpuType: 'power9', memoryMB: 4096, cpuCount: 2, diskSizeGB: 32, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci', sound: 'none', gpuType: 'std', notes: 'Ubuntu PowerPC 64' },
  // loongarch64
  { id: 'loongnix', name: 'Loongnix', icon: 'loongarch', color: '#e60012', architecture: 'loongarch64', machine: 'virt', cpuType: 'la464', memoryMB: 2048, cpuCount: 2, diskSizeGB: 24, diskInterface: 'virtio', networkAdapter: 'virtio-net-pci', sound: 'none', gpuType: 'none', notes: 'Loongnix (龙芯)' },
  // s390x
  { id: 'ubuntu-s390x', name: 'Ubuntu s390x', icon: 'mainframe', color: '#dd4814', architecture: 's390x', machine: 's390-ccw-virtio', cpuType: 'max', memoryMB: 2048, cpuCount: 2, diskSizeGB: 16, diskInterface: 'virtio', networkAdapter: 'virtio-net-ccw', sound: 'none', gpuType: 'none', notes: 'Ubuntu IBM s390x' },
  // 自定义
  { id: 'other',     name: '其他',         icon: 'pc',      color: '#34c759', architecture: 'x86_64', machine: 'pc', cpuType: 'host', memoryMB: 2048, cpuCount: 1, diskSizeGB: 16, diskInterface: 'sata',   networkAdapter: 'e1000',         sound: 'hda', gpuType: 'std', notes: '自定义' }
];

// 架构分组的显示顺序
const ARCH_GROUP_ORDER = [
  { label: 'x86 架构', archs: ['x86_64', 'i386'] },
  { label: 'ARM 架构', archs: ['aarch64', 'arm'] },
  { label: 'RISC-V 架构', archs: ['riscv64', 'riscv32'] },
  { label: 'PowerPC 架构', archs: ['ppc64', 'ppc'] },
  { label: 'MIPS 架构', archs: ['mips64', 'mips', 'mipsel'] },
  { label: '其他架构', archs: ['s390x', 'sparc64', 'loongarch64', 'm68k', 'alpha', 'hppa', 'xtensa'] },
];

async function openWizard(existingVm, onSave, onCancel) {
  const overlay = document.getElementById('modalOverlay');
  const container = document.getElementById('modalContainer');
  const isEdit = !!existingVm;

  // 加载架构数据(仅在首次打开时)
  if (!ARCH_DATA) {
    try {
      ARCH_DATA = await window.api.arch.all();
    } catch (e) {
      console.warn('无法加载架构数据,使用内置数据', e);
      ARCH_DATA = {};
    }
  }
  // 暴露到全局供 checkHardwareCompatibility 使用
  window.ARCH_DATA = ARCH_DATA;
  if (!window.GPU_DATA) {
    try {
      window.GPU_DATA = await window.api.arch.allGpus();
    } catch (e) {
      window.GPU_DATA = [];
    }
  }

  // 当前配置(编辑模式时预填)
  let config = existingVm ? JSON.parse(JSON.stringify(existingVm)) : null;
  let currentStep = 0;
  const steps = ['系统', '硬件', '磁盘', '启动', '设备', '高级', '确认'];

  function render() {
    container.innerHTML = `
      <div class="modal-header">
        <div class="modal-title">${isEdit ? '编辑虚拟机' : '新建虚拟机'}</div>
        <button class="modal-close" id="wizardClose">✕</button>
      </div>
      <div class="modal-body">
        <div class="wizard-steps">
          ${steps.map((s, i) => `
            <div class="wizard-step ${i === currentStep ? 'active' : (i < currentStep ? 'done' : '')} ${i <= currentStep || isEdit ? 'clickable' : ''}" data-step="${i}">
              <span class="wizard-step-num">${i < currentStep ? '✓' : (i + 1)}</span>
              <span class="wizard-step-label">${s}</span>
            </div>
          `).join('')}
        </div>
        <div id="stepContent">${renderStep()}</div>
      </div>
      <div class="modal-footer">
        ${currentStep > 0 ? '<button class="btn" id="btnPrev">← 上一步</button>' : ''}
        <button class="btn" id="btnCancel">取消</button>
        ${currentStep < steps.length - 1
          ? '<button class="btn btn-primary" id="btnNext">下一步 →</button>'
          : '<button class="btn btn-primary" id="btnSave">✓ 保存</button>'}
      </div>
    `;
    bindEvents();
  }

  function renderStep() {
    switch (currentStep) {
      case 0: return renderStepSystem();
      case 1: return renderStepHardware();
      case 2: return renderStepDisk();
      case 3: return renderStepBoot();
      case 4: return renderStepDevices();
      case 5: return renderStepAdvanced();
      case 6: return renderStepConfirm();
    }
    return '';
  }

  // 步骤 1:系统选择
  function renderStepSystem() {
    const selectedPreset = config?.presetId || '';
    return `
      <div class="form-group">
        <label class="form-label">选择操作系统类型</label>
        <div class="preset-grid">
          ${OS_PRESETS.map(p => `
            <div class="preset-card ${selectedPreset === p.id ? 'selected' : ''}" data-preset="${p.id}">
              <div class="preset-icon" style="background:${hexToRgba(p.color, 0.12)};color:${p.color}">${getPresetIcon(p.icon)}</div>
              <div class="preset-name">${p.name}</div>
              <div class="preset-arch">${getArchShortLabel(p.architecture)}</div>
            </div>
          `).join('')}
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">虚拟机名称</label>
        <input type="text" class="form-control" id="vmName" value="${config?.name || ''}" placeholder="例如:Windows 11">
      </div>
      <div class="form-group">
        <label class="form-label">备注(可选)</label>
        <textarea class="form-control" id="vmNotes" placeholder="描述这台虚拟机的用途...">${config?.notes || ''}</textarea>
      </div>
    `;
  }

  // 步骤 2:CPU/内存(架构感知)
  function renderStepHardware() {
    const c = config || {};
    const accel = c.acceleration || {};
    const accelType = accel.type || (c.useHypervisor ? 'whpx' : 'tcg');
    const currentArch = c.architecture || 'x86_64';
    const archInfo = ARCH_DATA[currentArch] || {};
    const cpuList = archInfo.cpus || [{ id: 'qemu64', label: 'qemu64' }];
    const machineList = archInfo.machines || [{ id: 'pc', label: 'PC', maxCpus: 255 }];
    const accelList = getAvailableAccels(currentArch);
    const currentCpu = c.cpu?.type || archInfo.defaultCpu || 'qemu64';
    const currentMachine = c.machine || archInfo.defaultMachine || 'pc';
    const defaultMax = getMachineMaxCpus(currentArch, currentMachine);
    const cpuMax = Math.min(defaultMax, 64);
    const initialCpu = Math.min(c.cpu?.count || 2, defaultMax);

    return `
      <div class="form-group">
        <label class="form-label">CPU 架构</label>
        <select class="form-control" id="arch">
          ${ARCH_GROUP_ORDER.map(group => `
            <optgroup label="${group.label}">
              ${group.archs.filter(a => ARCH_DATA[a]).map(a => `
                <option value="${a}" ${currentArch === a ? 'selected' : ''}>${ARCH_DATA[a].label}</option>
              `).join('')}
            </optgroup>
          `).join('')}
        </select>
        <div class="form-hint">选择目标架构后,CPU 型号和机器类型将自动更新</div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">CPU 核心数</label>
          <input type="number" class="form-control" id="cpuCount" min="1" max="${cpuMax}" value="${initialCpu}">
          <div class="form-hint cpu-max-hint">机器 "${currentMachine}" 支持 1~${defaultMax} 核;超过将自动裁剪。</div>
        </div>
        <div class="form-group">
          <label class="form-label">内存大小 (MB)</label>
          <input type="number" class="form-control" id="memoryMB" min="128" max="65536" step="128" value="${c.memoryMB || 2048}">
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">CPU 型号</label>
          <select class="form-control" id="cpuType">
            ${cpuList.map(cpu => `
              <option value="${cpu.id}" ${currentCpu === cpu.id ? 'selected' : ''}>${cpu.label}</option>
            `).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">机器类型</label>
          <select class="form-control" id="machineType">
            ${machineList.map(m => {
              const maxTxt = Number.isInteger(m.maxCpus) ? ` (最多 ${m.maxCpus} 核)` : '';
              return `<option value="${m.id}" ${currentMachine === m.id ? 'selected' : ''}>${m.label}${maxTxt}</option>`;
            }).join('')}
          </select>
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">CPU 加速/模拟模式</label>
        <select class="form-control" id="accelType">
          ${accelList.map(a => `
            <option value="${a.id}" ${accelType === a.id ? 'selected' : ''}>${a.label}</option>
          `).join('')}
        </select>
        <div class="form-hint">${getAccelHint(accelType, currentArch)}</div>
      </div>
      <div class="form-group" id="tcgOptionsGroup" style="display:${accelType === 'tcg' || accelType === 'auto' ? 'block' : 'none'}">
        <label class="form-label">TCG 线程数 (0 = 自动,等于 CPU 核心数)</label>
        <input type="number" class="form-control" id="tcgThreadCount" min="0" max="64" value="${accel.tcg?.threadCount || 0}">
        <div class="form-hint">增加线程数可提升 TCG 模拟性能,但会增加 CPU 占用</div>
      </div>
    `;
  }

  // 步骤 3:磁盘
  function renderStepDisk() {
    const c = config || {};
    const drives = c.drives || [];
    const disk = drives.find(d => d.type === 'disk') || { sizeGB: 40, interface: 'sata' };
    const currentArch = c.architecture || 'x86_64';
    const diskInterfaces = getDiskInterfacesForArch(currentArch);
    // 判断当前磁盘模式:导入的磁盘(imported=true)→ import;有磁盘 → create;无 → none
    const hasImported = disk.imported === true || !!disk._importSource;
    const initialMode = hasImported ? 'import' : (drives.some(d => d.type === 'disk') || !isEdit ? 'create' : 'none');
    const importSource = disk._importSource || (disk.imported === true ? disk.path : '');
    return `
      <div class="form-group">
        <label class="form-label">磁盘模式</label>
        <div class="disk-mode-tabs" id="diskModeTabs">
          <button type="button" class="disk-mode-tab ${initialMode === 'create' ? 'active' : ''}" data-mode="create">
            <span class="disk-mode-icon">＋</span>
            <span class="disk-mode-text">新建磁盘</span>
          </button>
          <button type="button" class="disk-mode-tab ${initialMode === 'import' ? 'active' : ''}" data-mode="import">
            <span class="disk-mode-icon">↧</span>
            <span class="disk-mode-text">导入磁盘</span>
          </button>
          <button type="button" class="disk-mode-tab ${initialMode === 'none' ? 'active' : ''}" data-mode="none">
            <span class="disk-mode-icon">∅</span>
            <span class="disk-mode-text">暂不添加</span>
          </button>
        </div>
      </div>

      <div id="diskCreatePanel" class="disk-panel" style="display:${initialMode === 'create' ? 'block' : 'none'}">
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">磁盘大小 (GB)</label>
            <input type="number" class="form-control" id="diskSize" min="1" max="2048" value="${disk.sizeGB || 40}">
          </div>
          <div class="form-group">
            <label class="form-label">磁盘接口</label>
            <select class="form-control" id="diskInterface">
              ${diskInterfaces.map(([v, l]) =>
                `<option value="${v}" ${disk.interface === v ? 'selected' : ''}>${l}</option>`
              ).join('')}
            </select>
          </div>
        </div>
        <div class="form-hint">磁盘使用 qcow2 格式,按需分配,不会立即占用全部空间</div>
      </div>

      <div id="diskImportPanel" class="disk-panel" style="display:${initialMode === 'import' ? 'block' : 'none'}">
        <div class="form-group">
          <label class="form-label">选择现有磁盘镜像</label>
          <div style="display:flex;gap:8px">
            <input type="text" class="form-control" id="importDiskPath" value="${importSource}" placeholder="选择 .qcow2 / .img / .vmdk / .vdi / .raw..." readonly>
            <button class="btn" id="btnBrowseImportDisk">浏览...</button>
          </div>
          <div class="form-hint">支持 qcow2 / img / raw / vmdk / vdi / qed / vhd / vhdx。导入时会自动复制到 VM 目录(qcow2 格式转换)。</div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">磁盘接口</label>
            <select class="form-control" id="importDiskInterface">
              ${diskInterfaces.map(([v, l]) =>
                `<option value="${v}" ${disk.interface === v ? 'selected' : ''}>${l}</option>`
              ).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">导入方式</label>
            <select class="form-control" id="importDiskMode">
              <option value="convert" selected>转换为 qcow2(推荐,可压缩)</option>
              <option value="copy">直接复制(保留原格式)</option>
            </select>
          </div>
        </div>
        <div id="importDiskInfo" class="import-disk-info" style="display:none"></div>
      </div>

      <div id="diskNonePanel" class="disk-panel" style="display:${initialMode === 'none' ? 'block' : 'none'}">
        <div class="form-hint">未添加磁盘。可在创建后通过编辑虚拟机添加。</div>
      </div>
    `;
  }

  // 步骤 4:启动 (ISO)
  function renderStepBoot() {
    const c = config || {};
    const cdrom = (c.drives || []).find(d => d.type === 'cdrom');
    const currentArch = c.architecture || 'x86_64';
    const archInfo = ARCH_DATA[currentArch] || {};
    const supportsUefi = archInfo.supportsUefi !== false;
    return `
      <div class="form-group">
        <label class="form-label">启动顺序</label>
        <select class="form-control" id="bootOrder">
          <option value="cd" ${c.boot?.order === 'cd' ? 'selected' : ''}>光驱优先 (CD/DVD)</option>
          <option value="disk" ${c.boot?.order === 'disk' ? 'selected' : ''}>硬盘优先</option>
          <option value="network" ${c.boot?.order === 'network' ? 'selected' : ''}>网络启动</option>
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">固件类型</label>
        <select class="form-control" id="firmware">
          <option value="bios" ${c.boot?.firmware === 'bios' ? 'selected' : ''}>BIOS (默认,兼容性好)</option>
          <option value="uefi" ${c.boot?.firmware === 'uefi' ? 'selected' : ''} ${!supportsUefi ? 'disabled' : ''}>UEFI (现代系统)${!supportsUefi ? ' (当前架构不支持)' : ''}</option>
        </select>
      </div>
      <div class="form-group">
        <label class="form-label">安装镜像 ISO (可选)</label>
        <div style="display:flex;gap:8px">
          <input type="text" class="form-control" id="isoPath" value="${cdrom?.path || ''}" placeholder="选择 ISO 文件..." readonly>
          <button class="btn" id="btnBrowseIso">浏览...</button>
        </div>
        <div class="form-hint">安装系统时需要选择 ISO,安装完成后可移除</div>
      </div>
    `;
  }

  // 步骤 5:网络/USB/声音/GPU
  function renderStepDevices() {
    const c = config || {};
    const currentArch = c.architecture || 'x86_64';
    const gpuDevices = getAvailableGpus(currentArch);
    const currentGpu = c.gpu?.type || (ARCH_DATA[currentArch]?.supportsGpu ? 'virtio-vga' : 'none');
    const networkAdapters = getNetworkAdaptersForArch(currentArch);
    return `
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">网络模式</label>
          <select class="form-control" id="networkMode">
            <option value="nat" ${c.network?.mode === 'nat' ? 'selected' : ''}>NAT (默认,共享主机网络)</option>
            <option value="bridged" ${c.network?.mode === 'bridged' ? 'selected' : ''}>桥接 (独立 IP)</option>
            <option value="hostonly" ${c.network?.mode === 'hostonly' ? 'selected' : ''}>仅主机</option>
            <option value="none" ${c.network?.mode === 'none' ? 'selected' : ''}>无网络</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">网卡类型</label>
          <select class="form-control" id="networkAdapter">
            ${networkAdapters.map(([v, l]) =>
              `<option value="${v}" ${c.network?.adapter === v ? 'selected' : ''}>${l}</option>`
            ).join('')}
          </select>
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">GPU / 显示设备</label>
        <select class="form-control" id="gpuType">
          ${gpuDevices.map(g => `
            <option value="${g.id}" ${currentGpu === g.id ? 'selected' : ''}>${g.label}</option>
          `).join('')}
        </select>
        <div class="form-hint">${getGpuHint(currentGpu, currentArch)}</div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label" style="display:flex;align-items:center;gap:8px">
            <input type="checkbox" id="usbEnabled" ${c.usb?.enabled !== false ? 'checked' : ''}>
            启用 USB 控制器
          </label>
        </div>
        <div class="form-group">
          <label class="form-label" style="display:flex;align-items:center;gap:8px">
            <input type="checkbox" id="soundEnabled" ${c.sound?.enabled !== false ? 'checked' : ''}>
            启用声音
          </label>
        </div>
      </div>
      <div class="form-group" id="soundGroup" style="display:${c.sound?.enabled !== false ? 'block' : 'none'}">
        <label class="form-label">声卡类型</label>
        <select class="form-control" id="soundAdapter">
          ${[['hda', 'Intel HDA (推荐)'], ['ac97', 'AC97'], ['sb16', 'SoundBlaster 16 (旧系统)']].map(([v, l]) =>
            `<option value="${v}" ${c.sound?.adapter === v ? 'selected' : ''}>${l}</option>`
          ).join('')}
        </select>
      </div>
    `;
  }

  // 步骤 6:高级(共享目录 + QEMU 额外参数)
  function renderStepAdvanced() {
    const c = config || {};
    const sharedDirs = c.sharedDirectories || [];
    const extraArgs = (c.qemuExtraArgs || []).join(' ');
    return `
      <div class="form-group">
        <label class="form-label">共享目录 (通过 SMB 共享给虚拟机)</label>
        <div class="form-hint" style="margin-bottom:8px">NAT 网络模式下,QEMU 内置 SMB 服务器将目录共享给 Guest</div>
        <div id="sharedDirsList" style="margin-bottom:8px">
          ${sharedDirs.map((d, i) => `
            <div class="shared-dir-item" data-idx="${i}">
              <input type="text" class="form-control shared-dir-name" value="${escapeHtml(d.name || '')}" placeholder="共享名称" style="flex:0 0 120px">
              <input type="text" class="form-control shared-dir-path" value="${escapeHtml(d.path || '')}" placeholder="主机目录路径" readonly>
              <button class="btn btn-danger shared-dir-remove">✕</button>
            </div>
          `).join('')}
        </div>
        <button class="btn" id="btnAddSharedDir"><span class="icon">+</span> 添加共享目录</button>
      </div>
      <div class="form-group">
        <label class="form-label">显示分辨率</label>
        <select class="form-control" id="displayResolution">
          ${[['1024x768','1024 × 768'],['1280x720','1280 × 720 (720p)'],['1280x1024','1280 × 1024'],
             ['1366x768','1366 × 768'],['1600x900','1600 × 900'],['1920x1080','1920 × 1080 (1080p)'],
             ['2560x1440','2560 × 1440 (2K)']].map(([v,l]) =>
            `<option value="${v}" ${c.display?.resolution === v ? 'selected' : ''}>${l}</option>`
          ).join('')}
        </select>
        <div class="form-hint">仅在虚拟机支持时生效(VGA 内存需足够)</div>
      </div>
      <div class="form-group">
        <label class="form-label">QEMU 额外参数 (可选,高级用户)</label>
        <textarea class="form-control" id="qemuExtraArgs" placeholder="例如: -rtc base=localtime -no-reboot" style="min-height:60px">${escapeHtml(extraArgs)}</textarea>
        <div class="form-hint">直接传递给 qemu-system 的额外命令行参数,用空格分隔。请谨慎使用。</div>
      </div>
    `;
  }

  // 步骤 7:确认
  function renderStepConfirm() {
    const c = config || {};
    const disk = (c.drives || []).find(d => d.type === 'disk');
    const sharedDirs = c.sharedDirectories || [];
    const extraArgs = (c.qemuExtraArgs || []).join(' ');
    const archLabel = ARCH_DATA[c.architecture]?.label || c.architecture || 'x86_64';
    const gpuLabel = getGpuLabel(c.gpu?.type || 'std');
    const machineLabel = getMachineLabel(c.architecture, c.machine);
    return `
      <div class="confirm-section">
        <div class="confirm-section-title">基本信息</div>
        <div class="confirm-grid">
          <div class="confirm-item"><span class="confirm-label">名称</span><span class="confirm-value">${escapeHtml(c.name || '(未命名)')}</span></div>
          <div class="confirm-item"><span class="confirm-label">系统</span><span class="confirm-value">${getPresetName(c.presetId)}</span></div>
          <div class="confirm-item"><span class="confirm-label">架构</span><span class="confirm-value">${archLabel}</span></div>
          <div class="confirm-item"><span class="confirm-label">机器类型</span><span class="confirm-value">${machineLabel}</span></div>
        </div>
      </div>
      <div class="confirm-section">
        <div class="confirm-section-title">硬件配置</div>
        <div class="confirm-grid">
          <div class="confirm-item"><span class="confirm-label">CPU</span><span class="confirm-value">${c.cpu?.count || 2} 核 (${c.cpu?.type || 'host'})</span></div>
          <div class="confirm-item"><span class="confirm-label">内存</span><span class="confirm-value">${c.memoryMB || 2048} MB</span></div>
          <div class="confirm-item"><span class="confirm-label">加速器</span><span class="confirm-value">${getAccelLabel(c.acceleration?.type || (c.useHypervisor ? 'whpx' : 'tcg'))}</span></div>
          <div class="confirm-item"><span class="confirm-label">GPU</span><span class="confirm-value">${gpuLabel}</span></div>
        </div>
      </div>
      <div class="confirm-section">
        <div class="confirm-section-title">存储与启动</div>
        <div class="confirm-grid">
          <div class="confirm-item"><span class="confirm-label">磁盘</span><span class="confirm-value">${disk?.sizeGB || 40} GB (${disk?.interface || 'sata'})</span></div>
          <div class="confirm-item"><span class="confirm-label">启动</span><span class="confirm-value">${c.boot?.order || 'cd'} (${c.boot?.firmware || 'bios'})</span></div>
          <div class="confirm-item"><span class="confirm-label">网络</span><span class="confirm-value">${c.network?.mode || 'nat'} (${c.network?.adapter || 'virtio'})</span></div>
          <div class="confirm-item"><span class="confirm-label">声音</span><span class="confirm-value">${c.sound?.enabled ? c.sound.adapter : '禁用'}</span></div>
        </div>
      </div>
      ${sharedDirs.length > 0 || extraArgs ? `
      <div class="confirm-section">
        <div class="confirm-section-title">高级</div>
        <div class="confirm-grid">
          ${sharedDirs.length > 0 ? `<div class="confirm-item"><span class="confirm-label">共享目录</span><span class="confirm-value">${sharedDirs.length} 个</span></div>` : ''}
          ${extraArgs ? `<div class="confirm-item"><span class="confirm-label">额外参数</span><span class="confirm-value" style="word-break:break-all">${escapeHtml(extraArgs)}</span></div>` : ''}
        </div>
      </div>` : ''}
    `;
  }

  function bindEvents() {
    document.getElementById('wizardClose').onclick = close;
    document.getElementById('btnCancel').onclick = close;

    // 可点击步骤导航
    document.querySelectorAll('.wizard-step.clickable').forEach(step => {
      step.onclick = () => {
        const targetStep = parseInt(step.dataset.step);
        if (targetStep === currentStep) return;
        if (saveCurrentStep()) {
          currentStep = targetStep;
          render();
        }
      };
    });

    if (currentStep > 0) {
      document.getElementById('btnPrev').onclick = () => { saveCurrentStep(); currentStep--; render(); };
    }
    if (currentStep < steps.length - 1) {
      document.getElementById('btnNext').onclick = () => { if (saveCurrentStep()) { currentStep++; render(); } };
    } else {
      document.getElementById('btnSave').onclick = () => {
        if (saveCurrentStep()) {
          onSave(config);
          close();
        }
      };
    }

    // 系统预设点击
    document.querySelectorAll('.preset-card').forEach(card => {
      card.onclick = () => {
        document.querySelectorAll('.preset-card').forEach(c => c.classList.remove('selected'));
        card.classList.add('selected');
        applyPreset(card.dataset.preset);
      };
    });

    // ISO 浏览按钮
    const browseBtn = document.getElementById('btnBrowseIso');
    if (browseBtn) {
      browseBtn.onclick = async () => {
        const result = await window.api.dialog.openFile({
          title: '选择 ISO 镜像',
          filters: [{ name: '光盘镜像', extensions: ['iso', 'cue', 'bin'] }, { name: '所有文件', extensions: ['*'] }],
          properties: ['openFile']
        });
        if (!result.canceled && result.filePaths.length) {
          document.getElementById('isoPath').value = result.filePaths[0];
        }
      };
    }

    // 磁盘模式切换 + 导入磁盘浏览
    const diskModeTabs = document.getElementById('diskModeTabs');
    if (diskModeTabs) {
      diskModeTabs.querySelectorAll('.disk-mode-tab').forEach(tab => {
        tab.onclick = () => {
          diskModeTabs.querySelectorAll('.disk-mode-tab').forEach(t => t.classList.remove('active'));
          tab.classList.add('active');
          const mode = tab.dataset.mode;
          document.getElementById('diskCreatePanel').style.display = mode === 'create' ? 'block' : 'none';
          document.getElementById('diskImportPanel').style.display = mode === 'import' ? 'block' : 'none';
          document.getElementById('diskNonePanel').style.display = mode === 'none' ? 'block' : 'none';
        };
      });
    }
    const browseImportBtn = document.getElementById('btnBrowseImportDisk');
    if (browseImportBtn) {
      browseImportBtn.onclick = async () => {
        const result = await window.api.dialog.openFile({
          title: '选择现有虚拟磁盘',
          filters: [
            { name: '虚拟磁盘镜像', extensions: ['qcow2', 'img', 'raw', 'vmdk', 'vdi', 'qed', 'vhd', 'vhdx'] },
            { name: '所有文件', extensions: ['*'] }
          ],
          properties: ['openFile']
        });
        if (!result.canceled && result.filePaths.length) {
          const p = result.filePaths[0];
          document.getElementById('importDiskPath').value = p;
          // 显示文件信息提示
          const infoEl = document.getElementById('importDiskInfo');
          const name = p.split(/[\\/]/).pop();
          const ext = name.split('.').pop().toLowerCase();
          infoEl.style.display = 'block';
          infoEl.innerHTML = `<span class="import-disk-file">📄 ${name}</span><span class="import-disk-ext">${ext.toUpperCase()}</span>`;
        }
      };
    }

    // 架构切换:动态更新 CPU/机器类型/加速器/GPU 选项
    const archSelect = document.getElementById('arch');
    if (archSelect) {
      archSelect.onchange = (e) => {
        const newArch = e.target.value;
        const archInfo = ARCH_DATA[newArch] || {};
        // 更新 CPU 下拉
        const cpuSelect = document.getElementById('cpuType');
        if (cpuSelect) {
          const cpuList = archInfo.cpus || [{ id: 'qemu64', label: 'qemu64' }];
          cpuSelect.innerHTML = cpuList.map(cpu => `<option value="${cpu.id}">${cpu.label}</option>`).join('');
          cpuSelect.value = archInfo.defaultCpu || cpuList[0]?.id;
        }
        // 更新机器类型下拉(带 maxCpus 提示)
        const machineSelect = document.getElementById('machineType');
        let newMachine = archInfo.defaultMachine;
        if (machineSelect) {
          const machineList = archInfo.machines || [{ id: 'pc', label: 'PC', maxCpus: 255 }];
          machineSelect.innerHTML = machineList.map(m => {
            const maxTxt = Number.isInteger(m.maxCpus) ? ` (最多 ${m.maxCpus} 核)` : '';
            return `<option value="${m.id}">${m.label}${maxTxt}</option>`;
          }).join('');
          machineSelect.value = archInfo.defaultMachine || machineList[0]?.id;
          newMachine = machineSelect.value;
        }
        // 架构 + 机器变更 → 同步 CPU 上限
        syncCpuCountMax(newArch, newMachine);
        // 更新加速器下拉
        const accelSelect = document.getElementById('accelType');
        if (accelSelect) {
          const accels = getAvailableAccels(newArch);
          accelSelect.innerHTML = accels.map(a => `<option value="${a.id}">${a.label}</option>`).join('');
          accelSelect.value = archInfo.accel?.includes('whpx') ? 'auto' : 'tcg';
          // 更新 TCG 选项组显示
          const tcgGroup = document.getElementById('tcgOptionsGroup');
          if (tcgGroup) {
            tcgGroup.style.display = (accelSelect.value === 'tcg' || accelSelect.value === 'auto') ? 'block' : 'none';
          }
        }
        // 更新加速器提示
        const hintEl = accelSelect?.parentElement?.querySelector('.form-hint');
        if (hintEl) hintEl.textContent = getAccelHint(accelSelect.value, newArch);
        checkHardwareCompatibility();
      };
    }

    // 机器类型切换:同步 CPU 上限
    const machineSelectEl = document.getElementById('machineType');
    if (machineSelectEl) {
      machineSelectEl.onchange = (e) => {
        const curArch = document.getElementById('arch')?.value || (config?.architecture || 'x86_64');
        syncCpuCountMax(curArch, e.target.value);
        checkHardwareCompatibility();
      };
    }

    // CPU 核心数输入:失焦/回车后自动裁剪到上限
    const cpuCountInput = document.getElementById('cpuCount');
    if (cpuCountInput) {
      const clampNow = () => {
        const curArch = document.getElementById('arch')?.value || (config?.architecture || 'x86_64');
        const curMachine = document.getElementById('machineType')?.value || (config?.machine || 'pc');
        syncCpuCountMax(curArch, curMachine);
      };
      cpuCountInput.addEventListener('change', clampNow);
      cpuCountInput.addEventListener('blur', clampNow);
    }

    // CPU 模拟/加速器类型切换
    const accelTypeSelect = document.getElementById('accelType');
    if (accelTypeSelect) {
      accelTypeSelect.onchange = (e) => {
        const tcgGroup = document.getElementById('tcgOptionsGroup');
        if (tcgGroup) {
          tcgGroup.style.display = (e.target.value === 'tcg' || e.target.value === 'auto') ? 'block' : 'none';
        }
        const hintEl = e.target.parentElement.querySelector('.form-hint');
        if (hintEl) hintEl.textContent = getAccelHint(e.target.value, document.getElementById('arch')?.value || 'x86_64');
        checkHardwareCompatibility();
      };
    }

    // CPU 类型切换
    const cpuTypeSelect = document.getElementById('cpuType');
    if (cpuTypeSelect) {
      cpuTypeSelect.onchange = () => checkHardwareCompatibility();
    }

    // GPU 类型切换
    const gpuTypeSelect = document.getElementById('gpuType');
    if (gpuTypeSelect) {
      gpuTypeSelect.onchange = () => checkHardwareCompatibility();
    }

    // 声音开关切换
    const soundCheckbox = document.getElementById('soundEnabled');
    if (soundCheckbox) {
      soundCheckbox.onchange = (e) => {
        const soundGroup = document.getElementById('soundGroup');
        if (soundGroup) soundGroup.style.display = e.target.checked ? 'block' : 'none';
      };
    }

    // 共享目录管理
    const addSharedBtn = document.getElementById('btnAddSharedDir');
    if (addSharedBtn) {
      addSharedBtn.onclick = async () => {
        const result = await window.api.dialog.openFolder({
          title: '选择要共享的目录'
        });
        if (result.canceled || !result.filePaths.length) return;
        const dirPath = result.filePaths[0];
        const dirName = dirPath.split(/[\\/]/).pop() || 'share';
        const list = document.getElementById('sharedDirsList');
        const idx = list.children.length;
        const item = document.createElement('div');
        item.className = 'shared-dir-item';
        item.dataset.idx = idx;
        item.innerHTML = `
          <input type="text" class="form-control shared-dir-name" value="${escapeHtml(dirName)}" placeholder="共享名称" style="flex:0 0 120px">
          <input type="text" class="form-control shared-dir-path" value="${escapeHtml(dirPath)}" placeholder="主机目录路径" readonly>
          <button class="btn btn-danger shared-dir-remove">✕</button>
        `;
        bindSharedDirItem(item);
        list.appendChild(item);
      };

      document.querySelectorAll('.shared-dir-item').forEach(item => bindSharedDirItem(item));
    }

    function bindSharedDirItem(item) {
      const removeBtn = item.querySelector('.shared-dir-remove');
      if (removeBtn) {
        removeBtn.onclick = () => item.remove();
      }
      const pathInput = item.querySelector('.shared-dir-path');
      if (pathInput) {
        pathInput.style.cursor = 'pointer';
        pathInput.onclick = async () => {
          const result = await window.api.dialog.openFolder({ title: '选择要共享的目录' });
          if (!result.canceled && result.filePaths.length) {
            pathInput.value = result.filePaths[0];
            const nameInput = item.querySelector('.shared-dir-name');
            if (nameInput && !nameInput.value) {
              nameInput.value = result.filePaths[0].split(/[\\/]/).pop() || 'share';
            }
          }
        };
      }
    }
  }

  function applyPreset(presetId) {
    const preset = OS_PRESETS.find(p => p.id === presetId);
    if (!preset) return;
    if (!config) config = {};
    config.presetId = presetId;
    config.name = config.name || preset.name;
    config.icon = preset.icon;
    config.color = preset.color;
    config.architecture = preset.architecture;
    config.machine = preset.machine;
    config.cpu = { count: preset.cpuCount, cores: preset.cpuCount, threads: 1, type: preset.cpuType };
    config.memoryMB = preset.memoryMB;
    config.drives = [{
      id: 'disk0', type: 'disk',
      interface: preset.diskInterface,
      sizeGB: preset.diskSizeGB,
      path: ''
    }];
    config.network = { enabled: true, mode: 'nat', adapter: preset.networkAdapter, mac: '' };
    config.sound = { enabled: preset.sound !== 'none', adapter: preset.sound === 'none' ? 'hda' : preset.sound };
    // GPU 默认值:aarch64/arm 用 cirrus(兼容性最强,x86_64 用 virtio-vga+gl=true
    const _gpuArch = preset.architecture || 'x86_64';
    const _gpuType = ['aarch64', 'arm'].includes(_gpuArch) ? 'cirrus' : (preset.gpuType || 'virtio-vga');
    const _gpuGl = ['aarch64', 'arm'].includes(_gpuArch) ? false : true;
    config.gpu = { type: _gpuType, gl: _gpuGl, memoryMB: 64 };
    config.notes = preset.notes;
    render();
  }

  function saveCurrentStep() {
    clearInlineErrors();

    if (!config) {
      if (currentStep === 0) {
        config = { presetId: 'other' };
        applyPreset('other');
      }
    }
    switch (currentStep) {
      case 0:
        const vmName = val('vmName').trim();
        if (!vmName) {
          showFieldError('vmName', '请输入虚拟机名称');
          toast('请输入虚拟机名称', 'warning');
          return false;
        }
        config.name = vmName;
        config.notes = val('vmNotes');
        break;
      case 1:
        let cpuCount = intVal('cpuCount', 2);
        const curArchStep1 = val('arch');
        const curMachineStep1 = val('machineType');
        const cpuMaxForSave = getMachineMaxCpus(curArchStep1, curMachineStep1);
        if (cpuCount < 1) cpuCount = 1;
        if (cpuCount > cpuMaxForSave) {
          // 超出机器上限 → 自动裁剪,不直接报错(主进程 buildArgs 也会二次裁剪)
          toast(`CPU 核心数 ${cpuCount} 超过机器 "${curMachineStep1}" 上限 ${cpuMaxForSave},已自动裁剪为 ${cpuMaxForSave}`, 'info');
          cpuCount = cpuMaxForSave;
        }
        if (cpuCount > 64) cpuCount = 64;  // UI 软上限 64
        const memMB = intVal('memoryMB', 2048);
        if (memMB < 128 || memMB > 65536) {
          showFieldError('memoryMB', '内存大小应在 128-65536 MB 之间');
          toast('内存大小应在 128-65536 MB 之间', 'warning');
          return false;
        }
        config.cpu = { count: cpuCount, cores: cpuCount, threads: 1, type: val('cpuType') };
        config.memoryMB = memMB;
        config.architecture = curArchStep1;
        config.machine = curMachineStep1;
        const accelTypeVal = val('accelType');
        const tcgThreads = intVal('tcgThreadCount', 0);
        config.acceleration = {
          type: accelTypeVal,
          tcg: { threadCount: tcgThreads, tbSize: 0 },
          whpx: { enabled: accelTypeVal === 'whpx' || accelTypeVal === 'auto' }
        };
        config.useHypervisor = accelTypeVal === 'whpx' || accelTypeVal === 'auto';
        break;
      case 2:
        // 磁盘模式:create / import / none
        const activeDiskTab = document.querySelector('.disk-mode-tab.active');
        const diskMode = activeDiskTab ? activeDiskTab.dataset.mode : 'create';
        if (diskMode === 'create') {
          const diskSize = intVal('diskSize', 40);
          if (diskSize < 1 || diskSize > 2048) {
            showFieldError('diskSize', '磁盘大小应在 1-2048 GB 之间');
            toast('磁盘大小应在 1-2048 GB 之间', 'warning');
            return false;
          }
          const existing = config.drives?.find(d => d.type === 'disk');
          const disk = {
            id: existing?.id || 'disk0',
            type: 'disk',
            interface: val('diskInterface'),
            sizeGB: diskSize,
            path: (existing && !existing._importSource && !existing.imported) ? existing.path : ''
          };
          config.drives = [disk, ...(config.drives?.filter(d => d.type === 'cdrom') || [])];
          // 清除导入标记
          config._importDiskSource = '';
          config._importDiskMode = '';
          config._importDiskInterface = '';
        } else if (diskMode === 'import') {
          const importPath = val('importDiskPath');
          if (!importPath) {
            toast('请选择要导入的磁盘镜像文件', 'warning');
            return false;
          }
          const existing = config.drives?.find(d => d.type === 'disk');
          // 保存导入源到 transient 字段,实际复制在 vm:create/update 之后由 app.js 调用 vm:importDisk 完成
          config._importDiskSource = importPath;
          config._importDiskMode = val('importDiskMode') || 'convert';
          config._importDiskInterface = val('importDiskInterface') || 'virtio';
          // 占位 disk(无 path,导入后由主进程填充)
          const disk = {
            id: existing?.id || 'disk0',
            type: 'disk',
            interface: config._importDiskInterface,
            sizeGB: 0,
            path: '',
            imported: true
          };
          config.drives = [disk, ...(config.drives?.filter(d => d.type === 'cdrom') || [])];
        } else {
          // none
          config.drives = config.drives?.filter(d => d.type !== 'disk') || [];
          config._importDiskSource = '';
          config._importDiskMode = '';
          config._importDiskInterface = '';
        }
        break;
      case 3:
        config.boot = { order: val('bootOrder'), firmware: val('firmware'), uefiPath: '' };
        const isoPath = val('isoPath');
        let cdrom = config.drives?.find(d => d.type === 'cdrom');
        if (isoPath) {
          if (cdrom) cdrom.path = isoPath;
          else config.drives.push({ id: 'cd0', type: 'cdrom', interface: 'sata', path: isoPath });
        } else {
          config.drives = config.drives?.filter(d => d.type !== 'cdrom') || [];
        }
        break;
      case 4:
        config.network = {
          enabled: val('networkMode') !== 'none',
          mode: val('networkMode'),
          adapter: val('networkAdapter'),
          mac: ''
        };
        config.usb = { enabled: checked('usbEnabled'), controllers: ['usb-ehci', 'usb-xhci'], redirectedDevices: [] };
        config.sound = { enabled: checked('soundEnabled'), adapter: val('soundAdapter') };
        // 保存 GPU 配置
        const _gpuVal = val('gpuType');
        const _gpuType2 = _gpuVal || (['aarch64', 'arm'].includes(config.architecture) ? 'cirrus' : 'virtio-vga');
        const _gpuGl2 = _gpuVal === 'virtio-vga' || _gpuVal === 'virtio-gpu-gl' ? true : (config.gpu?.gl || false);
        config.gpu = { type: _gpuType2, gl: _gpuGl2, memoryMB: 64 };
        break;
      case 5:
        const sharedDirItems = document.querySelectorAll('.shared-dir-item');
        config.sharedDirectories = [];
        sharedDirItems.forEach(item => {
          const name = item.querySelector('.shared-dir-name')?.value.trim();
          const dirPath = item.querySelector('.shared-dir-path')?.value.trim();
          if (dirPath) config.sharedDirectories.push({ name: name || 'share', path: dirPath, mode: 'smb' });
        });
        if (!config.display) config.display = { type: 'vnc' };
        config.display.resolution = val('displayResolution');
        const extraArgsStr = val('qemuExtraArgs').trim();
        config.qemuExtraArgs = extraArgsStr ? extraArgsStr.split(/\s+/) : [];
        break;
    }
    return true;
  }

  function close() {
    overlay.style.display = 'none';
    onCancel && onCancel();
  }

  function showFieldError(fieldId, message) {
    const field = document.getElementById(fieldId);
    if (!field) return;
    field.style.borderColor = 'var(--danger)';
    let errEl = field.parentElement.querySelector('.field-error');
    if (!errEl) {
      errEl = document.createElement('div');
      errEl.className = 'field-error';
      field.parentElement.appendChild(errEl);
    }
    errEl.textContent = message;
    errEl.style.cssText = 'color:var(--danger);font-size:11px;margin-top:4px;animation:fadeIn 0.2s';
    field.focus();
  }

  function clearInlineErrors() {
    document.querySelectorAll('.field-error').forEach(el => el.remove());
    document.querySelectorAll('.form-control').forEach(el => {
      el.style.borderColor = '';
    });
  }

  // 工具函数
  function val(id) { const el = document.getElementById(id); return el ? el.value : ''; }
  function intVal(id, def) { const v = parseInt(val(id)); return isNaN(v) ? def : v; }
  function checked(id) { const el = document.getElementById(id); return el ? el.checked : false; }
  function getPresetName(id) { return OS_PRESETS.find(p => p.id === id)?.name || '自定义'; }

  overlay.style.display = 'flex';
  render();
}

// ============================================================
// 架构辅助函数
// ============================================================

function getAvailableAccels(arch) {
  const archInfo = ARCH_DATA?.[arch];
  if (!archInfo) return [{ id: 'tcg', label: 'TCG (软件模拟)' }];
  const result = [];
  if (archInfo.accel?.includes('whpx')) {
    result.push({ id: 'auto', label: '自动 (优先 WHPX,回退 TCG)' });
    result.push({ id: 'whpx', label: 'WHPX (Windows Hypervisor Platform 硬件虚拟化)' });
  }
  result.push({ id: 'tcg', label: 'TCG (纯软件 CPU 模拟)' });
  return result;
}

function getAvailableGpus(arch) {
  if (!window.api?.arch) {
    // 降级:返回通用 GPU 列表
    return [
      { id: 'virtio-vga', label: 'virtio-vga (半虚拟化,性能最佳)' },
      { id: 'std', label: '标准 VGA (广泛兼容)' },
      { id: 'cirrus', label: 'Cirrus Logic GD5446' },
      { id: 'none', label: '无 GPU (纯命令行)' },
    ];
  }
  // 使用缓存的数据(从 arch.all() 获取的信息中推导)
  const archInfo = ARCH_DATA?.[arch];
  if (!archInfo) return [{ id: 'none', label: '无 GPU' }];

  // 内置 GPU 列表(与 qemu-arch.js 同步)
  const ALL_GPUS = [
    { id: 'virtio-vga', label: 'virtio-vga (半虚拟化,性能最佳)', archs: ['x86_64', 'i386', 'aarch64', 'arm', 'ppc64'] },
    { id: 'virtio-gpu', label: 'virtio-gpu (半虚拟化GPU)', archs: ['x86_64', 'i386', 'aarch64', 'arm', 'ppc64', 'riscv64'] },
    { id: 'virtio-gpu-gl', label: 'virtio-gpu-gl (带OpenGL加速)', archs: ['x86_64', 'i386', 'aarch64', 'arm', 'ppc64'] },
    { id: 'bochs', label: 'Bochs VBE (兼容性好)', archs: ['x86_64', 'i386'] },
    { id: 'cirrus', label: 'Cirrus Logic GD5446 (老旧系统兼容)', archs: ['x86_64', 'i386', 'ppc64', 'ppc', 'mips64', 'mips', 'mipsel', 'alpha', 'sparc64'] },
    { id: 'std', label: '标准 VGA (广泛兼容)', archs: ['x86_64', 'i386', 'ppc64', 'ppc', 'mips64', 'mips', 'mipsel', 'alpha', 'hppa'] },
    { id: 'vmware-svga', label: 'VMware SVGA-II', archs: ['x86_64', 'i386'] },
    { id: 'ati-vga', label: 'ATI Radeon (模拟GPU)', archs: ['x86_64', 'i386', 'ppc64'] },
    { id: 'qxl', label: 'QXL (SPICE优化)', archs: ['x86_64', 'i386', 'aarch64', 'arm', 'ppc64'] },
    { id: 'ramfb', label: 'ramfb (简单帧缓冲,适合嵌入式)', archs: ['x86_64', 'i386', 'aarch64', 'arm', 'riscv64', 'riscv32', 'loongarch64', 'm68k', 's390x', 'xtensa'] },
    { id: 'tcx', label: 'Sun TCX (SPARC专用)', archs: ['sparc64'] },
    { id: 'cg3', label: 'Sun CG3 (SPARC专用)', archs: ['sparc64'] },
    { id: 'none', label: '无 GPU (纯命令行/串口)', archs: [] },
  ];
  return ALL_GPUS.filter(g => g.archs.length === 0 || g.archs.includes(arch));
}

function getDiskInterfacesForArch(arch) {
  const base = [['virtio', 'VirtIO (推荐)'], ['sata', 'SATA'], ['ide', 'IDE (旧系统)'], ['scsi', 'SCSI']];
  if (['x86_64', 'i386'].includes(arch)) base.splice(1, 0, ['nvme', 'NVMe (高速)']);
  if (arch === 's390x') return [['virtio', 'VirtIO'], ['scsi', 'SCSI']];
  if (arch === 'aarch64' || arch === 'arm') return [['virtio', 'VirtIO (推荐)'], ['sd', 'SD 卡'], ['sata', 'SATA']];
  return base;
}

function getNetworkAdaptersForArch(arch) {
  if (arch === 's390x') return [['virtio-net-ccw', 'VirtIO-CCW (推荐)']];
  return [['virtio-net-pci', 'VirtIO (推荐)'], ['e1000', 'Intel E1000'], ['rtl8139', 'Realtek 8139']];
}

function getAccelHint(type, arch) {
  if (type === 'whpx') return 'WHPX: 利用 Windows Hypervisor Platform 硬件加速,接近原生性能。需在系统设置中启用 WHPX';
  if (type === 'auto') return '自动模式: 优先尝试 WHPX 硬件虚拟化,失败时自动回退到 TCG 软件模拟';
  return 'TCG: 纯软件 CPU 模拟,兼容所有架构,但性能较低。增加 TCG 线程数可提升速度';
}

// ============================================================
// 硬件兼容性实时检查
// 在向导中即时显示不兼容硬件组合的警告/错误
// ============================================================
function checkHardwareCompatibility() {
  // 移除旧的警告
  const oldWarn = document.getElementById('compatWarning');
  if (oldWarn) oldWarn.remove();

  const archEl = document.getElementById('arch');
  const cpuEl = document.getElementById('cpuType');
  const accelEl = document.getElementById('accelType');
  const gpuEl = document.getElementById('gpuType');
  const soundEl = document.getElementById('soundEnabled');

  if (!archEl) return; // 不在硬件配置步骤

  const arch = archEl.value || 'x86_64';
  const cpu = cpuEl?.value || 'qemu64';
  const accel = accelEl?.value || 'tcg';
  const gpu = gpuEl?.value || 'std';
  const soundEnabled = soundEl?.checked || false;

  const archInfo = (window.ARCH_DATA || {})[arch] || {};
  const errors = [];
  const warnings = [];

  // 1. WHPX + 非x86 架构
  if ((accel === 'whpx' || accel === 'auto') && !archInfo.accel?.includes('whpx')) {
    errors.push(`WHPX 不支持 ${archInfo.label || arch} 架构,请选择 TCG 模式`);
  }

  // 2. host CPU + TCG
  if (cpu === 'host' && accel === 'tcg') {
    warnings.push(`CPU "host" 在 TCG 模式下不可用,启动时将自动切换为 "${archInfo.defaultCpu || 'qemu64'}"`);
  }

  // 3. host CPU + WHPX (已知崩溃问题)
  if (cpu === 'host' && (accel === 'whpx' || accel === 'auto')) {
    warnings.push('CPU "host" 在 WHPX 模式下可能崩溃,启动时将自动切换为 "qemu64"');
  }

  // 4. GPU 与架构兼容性
  if (gpu !== 'none' && window.GPU_DATA) {
    const gpuDef = window.GPU_DATA.find(g => g.id === gpu);
    if (gpuDef && gpuDef.archs.length > 0 && !gpuDef.archs.includes(arch)) {
      errors.push(`GPU "${gpuDef.label}" 不支持 ${archInfo.label || arch} 架构`);
    }
  }

  // 5. 架构不支持 GPU
  if (gpu !== 'none' && archInfo.supportsGpu === false) {
    warnings.push(`${archInfo.label || arch} 架构不支持 GPU,启动时将禁用 GPU`);
  }

  // 6. virtio-gpu-gl + TCG
  if (gpu === 'virtio-gpu-gl' && accel === 'tcg') {
    warnings.push('virtio-gpu-gl 在 TCG 模式下性能极差,启动时将切换为 virtio-gpu');
  }

  // 7. SPARC 专用 GPU 检查
  if ((gpu === 'tcx' || gpu === 'cg3') && arch !== 'sparc64') {
    errors.push(`GPU "${gpu}" 是 SPARC 专用设备`);
  }

  // 8. x86 专用 GPU 检查
  if ((gpu === 'bochs' || gpu === 'vmware-svga') && !['x86_64', 'i386'].includes(arch)) {
    errors.push(`GPU "${gpu}" 是 x86 专用设备`);
  }

  // 9. 声卡与架构兼容性
  if (soundEnabled && ['s390x', 'loongarch64', 'riscv64', 'riscv32', 'xtensa'].includes(arch)) {
    warnings.push(`${archInfo.label || arch} 架构通常不支持声卡,启动时将禁用声音`);
  }

  if (errors.length === 0 && warnings.length === 0) return;

  // 创建警告元素
  const stepContent = document.querySelector('.wizard-step.active') || document.querySelector('.wizard-body');
  if (!stepContent) return;

  const warnDiv = document.createElement('div');
  warnDiv.id = 'compatWarning';
  warnDiv.style.cssText = `
    margin-top: 12px; padding: 10px 14px; border-radius: 10px;
    font-size: 13px; line-height: 1.6;
    ${errors.length > 0
      ? 'background: rgba(255,69,58,0.12); border: 0.5px solid rgba(255,69,58,0.3); color: var(--danger);'
      : 'background: rgba(255,159,10,0.12); border: 0.5px solid rgba(255,159,10,0.3); color: var(--warning);'
    }
  `;

  let html = '';
  if (errors.length > 0) {
    html += `<strong>不兼容 (无法启动):</strong><br>`;
    errors.forEach(e => html += `  ${e}<br>`);
  }
  if (warnings.length > 0) {
    html += `<strong>兼容性修正 (启动时自动调整):</strong><br>`;
    warnings.forEach(w => html += `  ${w}<br>`);
  }
  warnDiv.innerHTML = html;
  stepContent.appendChild(warnDiv);
}

function getGpuHint(gpuType, arch) {
  if (gpuType === 'none') return '无 GPU 模式,适合纯命令行或串口控制的系统';
  if (gpuType?.startsWith('virtio')) return 'virtio GPU 提供最佳性能,需在 Guest 中安装 virtio 驱动';
  if (gpuType === 'cirrus') return 'Cirrus Logic 兼容老旧系统,性能较低';
  if (gpuType === 'std') return '标准 VGA 广泛兼容所有系统';
  return '选择合适的 GPU 设备以获得最佳显示效果';
}

function getGpuLabel(type) {
  const labels = {
    'virtio-vga': 'virtio-vga (半虚拟化)',
    'virtio-gpu': 'virtio-gpu',
    'virtio-gpu-gl': 'virtio-gpu-gl (OpenGL)',
    'bochs': 'Bochs VBE',
    'cirrus': 'Cirrus Logic GD5446',
    'std': '标准 VGA',
    'vmware-svga': 'VMware SVGA-II',
    'ati-vga': 'ATI Radeon',
    'qxl': 'QXL (SPICE)',
    'ramfb': 'ramfb (帧缓冲)',
    'tcx': 'Sun TCX',
    'cg3': 'Sun CG3',
    'none': '无 GPU',
  };
  return labels[type] || type || '标准 VGA';
}

function getMachineLabel(arch, machine) {
  const archInfo = ARCH_DATA?.[arch];
  if (!archInfo) return machine || 'pc';
  const m = archInfo.machines?.find(m => m.id === machine);
  return m ? m.label : machine;
}

function getArchShortLabel(arch) {
  const labels = {
    x86_64: 'x86_64', i386: 'i386', aarch64: 'ARM64', arm: 'ARM32',
    riscv64: 'RISC-V 64', riscv32: 'RISC-V 32', ppc64: 'PPC64', ppc: 'PPC',
    mips64: 'MIPS64', mips: 'MIPS32', mipsel: 'MIPSel', s390x: 's390x',
    sparc64: 'SPARC64', loongarch64: '龙芯', m68k: 'm68k', alpha: 'Alpha',
    hppa: 'PA-RISC', xtensa: 'Xtensa',
  };
  return labels[arch] || arch;
}

function getPresetIcon(icon) {
  const map = {
    windows: '⊞', linux: '🐧', apple: '', freebsd: '😈', pc: '🖥',
    arm: '📱', riscv: '⚙', ppc: '🔌', loongarch: '🐉', mainframe: '🖥',
    mips: '🎮', sparc: '☀', m68k: '💻', alpha: 'Α', hppa: 'HP',
    xtensa: '⚡',
  };
  return map[icon] || '🖥';
}

function getAccelLabel(type) {
  const labels = {
    tcg: 'TCG (软件模拟)',
    whpx: 'WHPX (硬件虚拟化)',
    auto: '自动 (WHPX → TCG)'
  };
  return labels[type] || 'TCG (软件模拟)';
}

function hexToRgba(hex, alpha) {
  const m = hex.match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return hex;
  return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${alpha})`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
}

window.openWizard = openWizard;

