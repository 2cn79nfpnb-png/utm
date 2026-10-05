// VM 卡片组件
// 渲染单个 VM 卡片,处理点击/右键事件
// macOS 26 风格:状态指示灯 + CPU/内存微型进度条 + 快捷开关键

function createVmCard(vm, onClick, onContext) {
  const card = document.createElement('div');
  card.className = 'vm-card';
  card.dataset.vmId = vm._id;
  card.dataset.icon = vm.icon || 'pc';

  // 根据图标类型选择 emoji
  const iconEmoji = getIconEmoji(vm.icon);
  const iconColor = vm.color || '#34c759';

  // 设置卡片顶部装饰线颜色
  card.style.setProperty('--card-accent', iconColor);

  // 运行状态
  const running = vm._running === true;
  const starting = vm._starting === true;
  if (running) card.classList.add('running');
  if (starting) card.classList.add('starting');

  // 磁盘信息
  const disk = (vm.drives || []).find(d => d.type === 'disk');
  const diskInfo = disk ? `${disk.sizeGB || '?'} GB` : '无磁盘';

  // 系统类型
  const osName = getPresetLabel(vm.presetId, vm.icon);

  // 架构信息
  const arch = vm.architecture || 'x86_64';
  const archLabel = getArchShortLabel(arch);
  const isNonX86 = !['x86_64', 'i386'].includes(arch);

  // GPU 信息
  const gpuType = vm.gpu?.type;
  const gpuLabel = gpuType ? getGpuShortLabel(gpuType) : '';

  // 加速器信息
  const accelType = vm.acceleration?.type || (vm.useHypervisor ? 'whpx' : 'tcg');
  const accelBadge = accelType === 'whpx' ? 'WHPX' : (accelType === 'auto' ? 'Auto' : 'TCG');

  // CPU/内存数据(运行中才有实时数据)
  const cpuCount = vm.cpu?.count || 1;
  const memoryMB = vm.memoryMB || 2048;
  const cpuUsage = vm._cpuUsage || 0;
  const memUsage = vm._memUsage || 0;

  // 创建时间格式化
  let dateStr = '';
  if (vm.createdAt) {
    try {
      dateStr = new Date(vm.createdAt).toLocaleDateString('zh-CN');
    } catch (e) { /* 忽略 */ }
  }

  // 状态指示灯
  const statusLight = starting
    ? '<span class="status-light starting" title="启动中"></span>'
    : running
      ? '<span class="status-light running" title="运行中"></span>'
      : '<span class="status-light stopped" title="已关机"></span>';

  // 状态文字
  const statusText = starting
    ? '<span class="vm-status-badge" style="background:rgba(255,159,10,0.15);color:var(--warning)">启动中</span>'
    : running
      ? '<span class="vm-status-badge running">运行中</span>'
      : '<span class="vm-status-badge stopped">已停止</span>';

  // 备注预览(取第一行,截断)
  const notesPreview = vm.notes ? vm.notes.split('\n')[0].trim() : '';

  // 快捷开关键
  const powerButton = starting
    ? '<button class="vm-power-btn starting" disabled title="启动中..."><span class="power-spinner"></span></button>'
    : running
      ? '<button class="vm-power-btn on" data-action="stop" title="关机"><span class="power-icon">⏻</span></button>'
      : '<button class="vm-power-btn off" data-action="start" title="开机"><span class="power-icon">▶</span></button>';

  // CPU/内存微型进度条(仅运行中显示)
  const statsHtml = running ? `
    <div class="vm-card-stats">
      <div class="stat-line">
        <span class="stat-label">CPU</span>
        <div class="mini-progress"><div class="mini-progress-fill ${cpuUsage > 80 ? 'danger' : cpuUsage > 60 ? 'warning' : ''}" style="width:${cpuUsage}%"></div></div>
        <span class="stat-value">${cpuUsage}%</span>
      </div>
      <div class="stat-line">
        <span class="stat-label">内存</span>
        <div class="mini-progress"><div class="mini-progress-fill ${memUsage > 80 ? 'danger' : memUsage > 60 ? 'warning' : 'success'}" style="width:${memUsage}%"></div></div>
        <span class="stat-value">${memUsage}%</span>
      </div>
    </div>
  ` : '';

  card.innerHTML = `
    <div class="scan-line"></div>
    <div class="vm-card-checkbox ${vm._selected ? 'checked' : ''}" title="选择">${vm._selected ? '✓' : ''}</div>
    <div class="vm-card-top">
      <div class="vm-card-icon" style="background:${hexToRgba(iconColor, 0.12)};color:${iconColor}">
        ${iconEmoji}
      </div>
      <div class="vm-card-power">
        ${powerButton}
      </div>
    </div>
    <div class="vm-card-header">
      <div class="vm-card-name" title="${escapeHtml(vm.name)}">${escapeHtml(vm.name)}</div>
      ${statusLight}
    </div>
    <div class="vm-card-meta">
      <div class="meta-row">
        <span class="meta-tag">${escapeHtml(osName)}</span>
        ${statusText}
      </div>
      <div class="meta-row">
        <span class="vm-card-arch-badge ${isNonX86 ? 'non-x86' : ''}">${archLabel}</span>
        <span class="vm-card-arch-badge">${accelBadge}</span>
      </div>
      <div class="meta-row">
        <span>${cpuCount} 核</span>
        <span>·</span>
        <span>${memoryMB} MB</span>
        <span>·</span>
        <span>${diskInfo}</span>
      </div>
      ${gpuLabel ? `<div class="meta-row"><span style="font-size:11px;color:var(--text-tertiary)">GPU: ${gpuLabel}</span></div>` : ''}
      ${dateStr ? `<div class="meta-row meta-date"><span>${dateStr}</span></div>` : ''}
    </div>
    ${statsHtml}
    ${notesPreview ? `<div class="vm-card-notes" title="${escapeHtml(vm.notes)}">${escapeHtml(notesPreview)}</div>` : ''}
  `;

  // 卡片点击 - 启动或选择
  card.addEventListener('click', (e) => {
    if (e.target.closest('.vm-power-btn')) return;
    if (e.target.closest('.vm-card-checkbox')) {
      card.dispatchEvent(new CustomEvent('vm-toggle-select', { detail: vm, bubbles: true }));
      return;
    }
    onClick && onClick(vm);
  });

  // 双击 - 编辑
  card.addEventListener('dblclick', (e) => {
    if (e.target.closest('.vm-power-btn')) return;
    if (e.target.closest('.vm-card-checkbox')) return;
    onContext && onContext(vm, { ...e, clientX: e.clientX, clientY: e.clientY, dblclick: true });
    card.dispatchEvent(new CustomEvent('vm-edit', { detail: vm, bubbles: true }));
  });

  // 右键菜单
  card.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    onContext && onContext(vm, e);
  });

  // 快捷开关键事件
  const powerBtn = card.querySelector('.vm-power-btn');
  if (powerBtn && !powerBtn.disabled) {
    powerBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const action = powerBtn.dataset.action;
      if (action === 'start') {
        onClick && onClick(vm);
      } else if (action === 'stop') {
        card.dispatchEvent(new CustomEvent('vm-action', { detail: { vm, action: 'stop' }, bubbles: true }));
      }
    });
  }

  // 操作按钮事件(保留编辑/更多按钮)
  card.querySelectorAll('.vm-action-btn').forEach(btn => {
    if (btn.disabled) return;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const action = btn.dataset.action;
      if (action === 'edit') {
        card.dispatchEvent(new CustomEvent('vm-action', { detail: { vm, action: 'edit' }, bubbles: true }));
      } else if (action === 'more') {
        const rect = btn.getBoundingClientRect();
        onContext && onContext(vm, {
          clientX: rect.left,
          clientY: rect.bottom + 4,
          preventDefault: () => {}
        });
      }
    });
  });

  return card;
}

function getPresetLabel(presetId, icon) {
  const labels = {
    windows10: 'Win 10/11', windows7: 'Win 7', linux: 'Linux',
    ubuntu: 'Ubuntu', arch: 'Arch', freebsd: 'FreeBSD',
    dos: 'DOS/Win9x', other: '自定义',
    'ubuntu-arm64': 'Ubuntu ARM', 'debian-arm64': 'Debian ARM',
    'android-arm64': 'Android', 'raspberry-pi': 'Raspberry Pi',
    'ubuntu-riscv64': 'Ubuntu RISC-V', 'fedora-riscv64': 'Fedora RISC-V',
    'ubuntu-ppc64': 'Ubuntu PPC', 'loongnix': 'Loongnix',
    'ubuntu-s390x': 'Ubuntu s390x',
  };
  if (presetId && labels[presetId]) return labels[presetId];
  const iconLabels = { windows: 'Windows', linux: 'Linux', freebsd: 'FreeBSD', apple: 'macOS', pc: 'PC', arm: 'ARM', riscv: 'RISC-V', ppc: 'PPC', loongarch: '龙芯', mainframe: '大型机' };
  return iconLabels[icon] || '自定义';
}

function getIconEmoji(icon) {
  const map = {
    windows: '⊞',
    linux: '🐧',
    apple: '',
    freebsd: '😈',
    pc: '🖥',
    arm: '📱',
    riscv: '⚙',
    ppc: '🔌',
    loongarch: '🐉',
    mainframe: '🖥',
    mips: '🎮',
    sparc: '☀',
    m68k: '💻',
    dos: '💾'
  };
  return map[icon] || '🖥';
}

function getArchShortLabel(arch) {
  const labels = {
    x86_64: 'x86_64', i386: 'i386', aarch64: 'ARM64', arm: 'ARM32',
    riscv64: 'RV64', riscv32: 'RV32', ppc64: 'PPC64', ppc: 'PPC',
    mips64: 'MIPS64', mips: 'MIPS32', mipsel: 'MIPSel', s390x: 's390x',
    sparc64: 'SPARC64', loongarch64: '龙芯', m68k: 'm68k', alpha: 'Alpha',
    hppa: 'PA-RISC', xtensa: 'Xtensa',
  };
  return labels[arch] || arch;
}

function getGpuShortLabel(type) {
  const labels = {
    'virtio-vga': 'virtio-vga',
    'virtio-gpu': 'virtio-gpu',
    'virtio-gpu-gl': 'virtio-gpu-gl',
    'bochs': 'Bochs',
    'cirrus': 'Cirrus',
    'std': '标准VGA',
    'vmware-svga': 'VMware SVGA',
    'ati-vga': 'ATI Radeon',
    'qxl': 'QXL',
    'ramfb': 'ramfb',
    'tcx': 'Sun TCX',
    'cg3': 'Sun CG3',
    'none': '无',
  };
  return labels[type] || type || '';
}

function hexToRgba(hex, alpha) {
  const m = hex.match(/^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return hex;
  return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${alpha})`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
}

window.createVmCard = createVmCard;
