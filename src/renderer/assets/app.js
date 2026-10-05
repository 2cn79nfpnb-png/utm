// 主界面应用逻辑

// 当前过滤条件
let currentFilter = 'all';
let currentSearch = '';
// 排序状态
let currentSort = 'updated';
let sortDescending = true;
// VM 列表缓存
let vmList = [];
// 运行中的 VM 集合
let runningSet = new Set();
// 启动中的 VM 集合
let startingSet = new Set();
// 批量选择模式
let batchMode = false;
let selectedSet = new Set();
// 监视器控制台状态
let monitorVmId = null;
// 当前选中的 VM(属性面板)
let selectedVmId = null;
// 当前属性面板标签页
let currentPropsTab = 'hardware';

// ============================================================
// 初始化
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  bindTitlebar();
  bindToolbar();
  bindSidebar();
  bindSidebarActions();
  bindContextMenu();
  bindModal();
  bindStateChange();
  bindKeyboard();
  bindDragDrop();
  bindWindowEvents();
  bindSort();
  bindVmCardEvents();
  bindBatchOps();
  bindPropertiesPanel();
  checkQemu();
  loadVmList();
  updateDiskUsage();
});

// ============================================================
// 自定义确认对话框(替代浏览器 confirm)
// ============================================================
function confirmDialog(title, message, options = {}) {
  return new Promise((resolve) => {
    const overlay = document.getElementById('modalOverlay');
    const container = document.getElementById('modalContainer');
    const confirmText = options.confirmText || '确定';
    const cancelText = options.cancelText || '取消';
    const btnClass = options.danger ? 'btn-danger' : 'btn-primary';
    const icon = options.icon || '⚠️';
    container.innerHTML = `
      <div class="modal-header">
        <div class="modal-title">${escapeHtml(title)}</div>
        <button class="modal-close" id="cdClose">✕</button>
      </div>
      <div class="modal-body">
        <div class="confirm-dialog-icon">${icon}</div>
        <div class="confirm-dialog-message">${escapeHtml(message)}</div>
        ${options.detail ? `<div class="confirm-dialog-detail">${escapeHtml(options.detail)}</div>` : ''}
      </div>
      <div class="modal-footer">
        <button class="btn" id="cdCancel">${cancelText}</button>
        <button class="btn ${btnClass}" id="cdConfirm">${confirmText}</button>
      </div>
    `;
    overlay.style.display = 'flex';
    const close = (result) => { overlay.style.display = 'none'; resolve(result); };
    document.getElementById('cdClose').onclick = () => close(false);
    document.getElementById('cdCancel').onclick = () => close(false);
    document.getElementById('cdConfirm').onclick = () => close(true);
    // 回车确认
    document.getElementById('cdConfirm').focus();
    document.addEventListener('keydown', function handler(e) {
      if (e.key === 'Enter') { close(true); document.removeEventListener('keydown', handler); }
      if (e.key === 'Escape') { close(false); document.removeEventListener('keydown', handler); }
    });
  });
}

// ============================================================
// 自定义输入对话框(替代浏览器 prompt)
// ============================================================
function promptDialog(title, message, defaultValue = '') {
  return new Promise((resolve) => {
    const overlay = document.getElementById('modalOverlay');
    const container = document.getElementById('modalContainer');
    container.innerHTML = `
      <div class="modal-header">
        <div class="modal-title">${escapeHtml(title)}</div>
        <button class="modal-close" id="pdClose">✕</button>
      </div>
      <div class="modal-body">
        <div class="confirm-dialog-message">${escapeHtml(message)}</div>
        <input type="text" class="form-control" id="pdInput" value="${escapeHtml(defaultValue)}" style="margin-top:12px" autofocus>
      </div>
      <div class="modal-footer">
        <button class="btn" id="pdCancel">取消</button>
        <button class="btn btn-primary" id="pdConfirm">确定</button>
      </div>
    `;
    overlay.style.display = 'flex';
    const input = document.getElementById('pdInput');
    input.focus();
    input.select();
    const close = (result) => { overlay.style.display = 'none'; resolve(result); };
    document.getElementById('pdClose').onclick = () => close(null);
    document.getElementById('pdCancel').onclick = () => close(null);
    document.getElementById('pdConfirm').onclick = () => close(input.value);
    input.onkeydown = (e) => {
      if (e.key === 'Enter') close(input.value);
      if (e.key === 'Escape') close(null);
    };
  });
}

// ============================================================
// 标题栏按钮
// ============================================================
function bindTitlebar() {
  const btnMin = document.getElementById('btnMin');
  const btnMax = document.getElementById('btnMax');
  const btnClose = document.getElementById('btnClose');

  if (btnMin) btnMin.onclick = () => window.api.window.minimize();
  if (btnClose) btnClose.onclick = () => window.api.window.close();
  if (btnMax) {
    btnMax.onclick = async () => {
      await window.api.window.maximize();
      const isMax = await window.api.window.isMaximized();
      btnMax.textContent = isMax ? '❐' : '▢';
    };
  }
}

function bindWindowEvents() {
  window.api.window.onEvent((event) => {
    const btnMax = document.getElementById('btnMax');
    if (btnMax) {
      if (event === 'maximize') btnMax.textContent = '❐';
      else if (event === 'unmaximize') btnMax.textContent = '▢';
    }
  });

  // VM 焦点事件(从托盘点击)
  window.api.onFocusVm((vmId) => {
    // 如果 VM 窗口已打开则聚焦,否则启动
    const vm = vmList.find(v => v._id === vmId);
    if (vm && !runningSet.has(vmId)) {
      onVmClick(vm);
    }
  });
}

// ============================================================
// 工具栏
// ============================================================
function bindToolbar() {
  document.getElementById('btnNew').onclick = () => {
    openWizard(null, async (config) => {
      try {
        const created = await window.api.vm.create(config);
        // 如果向导选择了导入磁盘,在 VM 创建后执行导入
        if (config._importDiskSource) {
          toast('正在导入磁盘,请稍候...', 'info');
          const r = await window.api.vm.importDisk(created._id, config._importDiskSource, {
            mode: config._importDiskMode || 'convert',
            interface: config._importDiskInterface || 'virtio',
            driveId: config.drives?.find(d => d.type === 'disk')?.id || 'disk0'
          });
          if (r.success) toast('虚拟机已创建,磁盘导入完成');
          else toast('虚拟机已创建,但磁盘导入失败: ' + r.error, 'warning');
        } else {
          toast('虚拟机已创建');
        }
        loadVmList();
        updateDiskUsage();
      } catch (e) { toast('创建失败: ' + e.message, 'error'); }
    });
  };

  document.getElementById('btnImport').onclick = async () => {
    const result = await window.api.dialog.openFile({
      title: '导入虚拟机配置',
      filters: [{ name: 'UTM 配置文件', extensions: ['json'] }, { name: '所有文件', extensions: ['*'] }],
      properties: ['openFile']
    });
    if (result.canceled || !result.filePaths.length) return;
    const r = await window.api.vm.import(result.filePaths[0]);
    if (r.success) {
      toast('虚拟机已导入');
      loadVmList();
      updateDiskUsage();
    } else {
      toast('导入失败: ' + r.error, 'error');
    }
  };

  document.getElementById('btnRefresh').onclick = () => {
    loadVmList();
    updateDiskUsage();
  };

  document.getElementById('btnBatch').onclick = () => toggleBatchMode();

  document.getElementById('searchInput').oninput = (e) => {
    currentSearch = e.target.value.toLowerCase();
    renderVmGrid();
  };
}

// ============================================================
// 排序
// ============================================================
function bindSort() {
  document.getElementById('sortSelect').onchange = (e) => {
    currentSort = e.target.value;
    renderVmGrid();
  };
  document.getElementById('btnSortOrder').onclick = (e) => {
    sortDescending = !sortDescending;
    e.target.textContent = sortDescending ? '↓' : '↑';
    renderVmGrid();
  };
}

function getSortedVmList(list) {
  const sorted = [...list];
  const dir = sortDescending ? -1 : 1;
  switch (currentSort) {
    case 'name':
      sorted.sort((a, b) => (a.name || '').localeCompare(b.name || '') * dir);
      break;
    case 'created':
      sorted.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '') * dir);
      break;
    case 'memory':
      sorted.sort((a, b) => ((a.memoryMB || 0) - (b.memoryMB || 0)) * dir);
      break;
    case 'updated':
    default:
      sorted.sort((a, b) => (a.updatedAt || '').localeCompare(b.updatedAt || '') * dir);
      break;
  }
  return sorted;
}

// ============================================================
// 侧边栏过滤
// ============================================================
function bindSidebar() {
  document.querySelectorAll('.sidebar-item[data-filter]').forEach(item => {
    item.onclick = () => {
      document.querySelectorAll('.sidebar-item').forEach(i => i.classList.remove('active'));
      item.classList.add('active');
      currentFilter = item.dataset.filter;
      renderVmGrid();
    };
  });
}

// ============================================================
// 侧边栏快捷操作
// ============================================================
function bindSidebarActions() {
  const dlBtn = document.getElementById('sbDownloadQemu');
  if (dlBtn) {
    dlBtn.onclick = () => {
      window.api.shell.openExternal('https://www.qemu.org/download/#windows');
    };
  }

  const dataBtn = document.getElementById('sbOpenDataDir');
  if (dataBtn) {
    dataBtn.onclick = () => window.api.shell.openDataDir();
  }

  const aboutBtn = document.getElementById('sbAbout');
  if (aboutBtn) {
    aboutBtn.onclick = showAbout;
  }

  const settingsBtn = document.getElementById('sbSettings');
  if (settingsBtn) {
    settingsBtn.onclick = showSettings;
  }

  const shortcutsBtn = document.getElementById('sbShortcuts');
  if (shortcutsBtn) {
    shortcutsBtn.onclick = showShortcuts;
  }

  const logsBtn = document.getElementById('sbLogs');
  if (logsBtn) {
    logsBtn.onclick = showLogs;
  }
}

async function showAbout() {
  const info = await window.api.about();
  const overlay = document.getElementById('modalOverlay');
  const container = document.getElementById('modalContainer');
  container.innerHTML = `
    <div class="modal-header">
      <div class="modal-title">关于 UTM</div>
      <button class="modal-close" id="aboutClose">✕</button>
    </div>
    <div class="modal-body">
      <div style="text-align:center;padding:20px 0">
        <div style="font-size:48px;margin-bottom:12px">🖥️</div>
        <div style="font-size:18px;font-weight:600;margin-bottom:4px">${info.name}</div>
        <div style="color:var(--text-secondary);font-size:13px;margin-bottom:20px">版本 ${info.version}</div>
      </div>
      <div style="background:var(--bg-card);padding:16px;border-radius:4px;font-size:12px;line-height:2;color:var(--text-secondary)">
        <div><strong style="color:var(--text)">Electron:</strong> ${info.electron}</div>
        <div><strong style="color:var(--text)">Node.js:</strong> ${info.node}</div>
        <div><strong style="color:var(--text)">Chromium:</strong> ${info.chrome}</div>
        <div><strong style="color:var(--text)">QEMU 路径:</strong> ${info.qemuPath}</div>
        <div><strong style="color:var(--text)">数据目录:</strong> ${info.dataDir}</div>
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn" id="aboutClose2">关闭</button>
    </div>
  `;
  overlay.style.display = 'flex';
  document.getElementById('aboutClose').onclick = () => overlay.style.display = 'none';
  document.getElementById('aboutClose2').onclick = () => overlay.style.display = 'none';
}

// ============================================================
// 键盘快捷键
// ============================================================
function bindKeyboard() {
  document.addEventListener('keydown', (e) => {
    // Ctrl+N: 新建虚拟机
    if (e.ctrlKey && e.key === 'n') {
      e.preventDefault();
      document.getElementById('btnNew').click();
    }
    // Ctrl+I: 导入虚拟机
    if (e.ctrlKey && e.key === 'i') {
      e.preventDefault();
      document.getElementById('btnImport').click();
    }
    // Ctrl+B: 批量选择模式
    if (e.ctrlKey && e.key === 'b') {
      e.preventDefault();
      toggleBatchMode();
    }
    // Ctrl+,: 打开设置
    if (e.ctrlKey && e.key === ',') {
      e.preventDefault();
      showSettings();
    }
    // Ctrl+F: 搜索
    if (e.ctrlKey && e.key === 'f') {
      e.preventDefault();
      document.getElementById('searchInput').focus();
    }
    // F5 或 Ctrl+R: 刷新列表
    if (e.key === 'F5' || (e.ctrlKey && e.key === 'r')) {
      e.preventDefault();
      document.getElementById('btnRefresh').click();
    }
    // Escape: 关闭模态框
    if (e.key === 'Escape') {
      const overlay = document.getElementById('modalOverlay');
      if (overlay.style.display !== 'none') {
        overlay.style.display = 'none';
      }
      const menu = document.getElementById('contextMenu');
      if (menu.style.display !== 'none') {
        menu.style.display = 'none';
      }
    }
  });
}

// ============================================================
// 拖放 ISO 支持
// ============================================================
function bindDragDrop() {
  const content = document.querySelector('.content');
  if (!content) return;

  content.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.stopPropagation();
    content.classList.add('drag-over');
  });

  content.addEventListener('dragleave', (e) => {
    e.preventDefault();
    e.stopPropagation();
    content.classList.remove('drag-over');
  });

  content.addEventListener('drop', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    content.classList.remove('drag-over');

    const files = [...e.dataTransfer.files];
    const isoFiles = files.filter(f => /\.(iso|cue|bin|img)$/i.test(f.name));

    if (isoFiles.length === 0) return;

    // 如果拖到某个 VM 卡片上,挂载 ISO
    const card = e.target.closest('.vm-card');
    if (card) {
      const vmId = card.dataset.vmId;
      const vm = vmList.find(v => v._id === vmId);
      if (vm) {
        if (runningSet.has(vmId)) {
          toast('请先关闭虚拟机再挂载 ISO', 'warning');
          return;
        }
        if (!await confirmDialog('挂载 ISO', `将 ISO "${isoFiles[0].name}" 挂载到 "${vm.name}"?`, { icon: '💿', confirmText: '挂载' })) return;
        // 挂载 ISO:更新配置中的光驱
        const config = await window.api.vm.get(vmId);
        const drives = config.drives || [];
        const cdrom = drives.find(d => d.type === 'cdrom');
        if (cdrom) {
          cdrom.path = isoFiles[0].path;
        } else {
          drives.push({ id: 'cd0', type: 'cdrom', interface: 'sata', path: isoFiles[0].path });
        }
        config.drives = drives;
        await window.api.vm.update(vmId, config);
        toast(`已挂载 ISO: ${isoFiles[0].name}`);
      }
    }
  });
}

// ============================================================
// 加载 VM 列表
// ============================================================
async function loadVmList() {
  try {
    vmList = await window.api.vm.list();
    const running = await window.api.control.running();
    runningSet = new Set(running.map(r => r.vmId));
    renderVmGrid();
    updateSidebarStats();
    updateStatusBar(`已加载 ${vmList.length} 个虚拟机`);
  } catch (e) {
    toast('加载失败: ' + e.message, 'error');
  }
}

// ============================================================
// 架构分组映射
// ============================================================
const ARCH_GROUPS = {
  'arch-x86': ['x86_64', 'i386'],
  'arch-arm': ['aarch64', 'arm'],
  'arch-riscv': ['riscv64', 'riscv32'],
  'arch-ppc': ['ppc64', 'ppc'],
  'arch-mips': ['mips64', 'mips', 'mipsel'],
  'arch-other': ['s390x', 'sparc64', 'loongarch64', 'm68k', 'alpha', 'hppa', 'xtensa'],
};

// ============================================================
// 渲染 VM 卡片网格
// ============================================================
function renderVmGrid() {
  const grid = document.getElementById('vmGrid');
  const filtered = vmList.filter(vm => {
    if (currentFilter === 'running' && !runningSet.has(vm._id)) return false;
    if (currentFilter === 'windows' && vm.icon !== 'windows') return false;
    if (currentFilter === 'linux' && vm.icon !== 'linux') return false;
    if (currentFilter === 'other' && ['windows', 'linux'].includes(vm.icon)) return false;
    // 架构过滤
    if (currentFilter.startsWith('arch-')) {
      const archs = ARCH_GROUPS[currentFilter] || [];
      const vmArch = vm.architecture || 'x86_64';
      if (!archs.includes(vmArch)) return false;
    }
    if (currentSearch) {
      const haystack = [
        vm.name, vm.notes, vm.presetId, vm.architecture,
        (vm.drives || []).filter(d => d.type === 'disk').length + ' 磁盘'
      ].filter(Boolean).join(' ').toLowerCase();
      if (!haystack.includes(currentSearch)) return false;
    }
    return true;
  });
  const sorted = getSortedVmList(filtered);

  if (sorted.length === 0) {
    grid.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🖥️</div>
        <div class="empty-title">${vmList.length === 0 ? '部署你的<span class="accent">第一台</span>虚拟机' : '没有匹配的虚拟机'}</div>
        <div class="empty-desc">${vmList.length === 0 ? '点击上方"新建虚拟机"或拖入 ISO 文件开始<br>支持 x86 / ARM / RISC-V / PowerPC / MIPS 等 16+ 架构' : '尝试修改搜索或过滤条件'}</div>
      </div>
    `;
    return;
  }

  grid.innerHTML = '';
  for (const vm of sorted) {
    vm._running = runningSet.has(vm._id);
    vm._starting = startingSet.has(vm._id);
    vm._selected = selectedSet.has(vm._id);
    const card = createVmCard(vm, onVmClick, onVmContext);
    grid.appendChild(card);
  }
}

// ============================================================
// VM 卡片点击 - 选中并显示属性面板
// ============================================================
async function onVmClick(vm) {
  // 批量模式下,点击切换选择
  if (batchMode) {
    if (selectedSet.has(vm._id)) selectedSet.delete(vm._id);
    else selectedSet.add(vm._id);
    updateBatchBar();
    renderVmGrid();
    return;
  }

  // 选中 VM 并显示属性面板
  selectedVmId = vm._id;
  showPropertiesPanel(vm);

  // 如果正在启动中,不做其他操作
  if (startingSet.has(vm._id)) return;

  // 如果已在运行,不重复启动
  if (runningSet.has(vm._id)) return;

  // 自动启动虚拟机
  startingSet.add(vm._id);
  renderVmGrid();
  updateStatusBar(`正在启动 ${vm.name}...`);
  toast(`正在启动 ${vm.name}...`);
  const result = await window.api.control.start(vm._id);
  startingSet.delete(vm._id);
  if (!result.success) {
    // 如果有 stderr,显示详细错误诊断
    if (result.stderr) {
      showErrorDialog(result.error, result.stderr, result.args);
    } else {
      toast('启动失败: ' + result.error, 'error');
    }
    updateStatusBar('启动失败');
  } else {
    runningSet.add(vm._id);
    renderVmGrid();
    updateSidebarStats();
    updateStatusBar(`${vm.name} 已启动`);
    // 显示兼容性修正警告
    if (result.warnings && result.warnings.length > 0) {
      for (const w of result.warnings) {
        toast(w, 'warning');
      }
    }
    // 更新属性面板
    const updatedVm = vmList.find(v => v._id === vm._id);
    if (updatedVm && selectedVmId === vm._id) showPropertiesPanel(updatedVm);
  }
}

// ============================================================
// 错误诊断对话框
// ============================================================
function showErrorDialog(error, stderr, args) {
  const overlay = document.getElementById('modalOverlay');
  const container = document.getElementById('modalContainer');
  const argsStr = args ? args.join(' ') : '';
  container.innerHTML = `
    <div class="modal-header">
      <div class="modal-title">启动失败</div>
      <button class="modal-close" id="errClose">✕</button>
    </div>
    <div class="modal-body">
      <div style="display:flex;align-items:center;gap:12px;margin-bottom:16px">
        <div style="font-size:32px">⚠️</div>
        <div>
          <div style="font-size:15px;font-weight:600;color:var(--danger)">${escapeHtml(error)}</div>
          <div style="font-size:12px;color:var(--text-secondary);margin-top:4px">QEMU 进程异常退出,请查看下方诊断信息</div>
        </div>
      </div>
      <div class="error-detail">
        <div style="font-size:11px;color:var(--text-tertiary);margin-bottom:6px">QEMU 错误输出 (stderr):</div>
        <pre>${escapeHtml(stderr)}</pre>
        ${argsStr ? `<div class="error-args"><div style="margin-bottom:4px">启动参数:</div><pre style="color:var(--text-tertiary)">${escapeHtml(argsStr)}</pre></div>` : ''}
      </div>
      <div style="margin-top:12px;font-size:12px;color:var(--text-secondary);line-height:1.6">
        <strong style="color:var(--text)">常见原因:</strong><br>
        • WHPX 未启用或不支持 — 尝试在向导中关闭"硬件虚拟化"<br>
        • 磁盘镜像路径错误 — 检查磁盘文件是否存在<br>
        • UEFI 固件未找到 — 回退到 BIOS 或安装 OVMF 固件<br>
        • 端口被占用 — 确保没有其他 VNC/QMP 服务占用端口<br>
        • CPU 类型不支持 — 尝试使用 qemu64 替代 host
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn" id="errCopyBtn">复制错误信息</button>
      <button class="btn btn-primary" id="errClose2">关闭</button>
    </div>
  `;
  overlay.style.display = 'flex';
  const closeFn = () => overlay.style.display = 'none';
  document.getElementById('errClose').onclick = closeFn;
  document.getElementById('errClose2').onclick = closeFn;
  document.getElementById('errCopyBtn').onclick = () => {
    const clipText = `Error: ${error}\n\nStderr:\n${stderr}\n\nArgs:\n${argsStr}`;
    navigator.clipboard.writeText(clipText).then(() => toast('已复制到剪贴板'));
  };
}

// ============================================================
// 设置面板
// ============================================================
async function showSettings() {
  const settings = await window.api.settings.get();
  const qemuPathInfo = await window.api.qemu.getPath();
  const overlay = document.getElementById('modalOverlay');
  const container = document.getElementById('modalContainer');
  container.innerHTML = `
    <div class="modal-header">
      <div class="modal-title">设置</div>
      <button class="modal-close" id="setClose">✕</button>
    </div>
    <div class="modal-body">
      <div class="settings-section">
        <div class="settings-section-title">QEMU 配置</div>
        <div class="settings-row">
          <div style="flex:1">
            <div class="settings-label">QEMU 可执行文件路径</div>
            <div class="settings-hint" id="qemuPathDisplay">${escapeHtml(qemuPathInfo.currentPath || '未找到')}</div>
            <div class="settings-hint" id="qemuPathStatus" style="margin-top:4px">
              ${qemuPathInfo.exists ? '<span style="color:var(--accent)">✓ 已找到</span>' : '<span style="color:var(--danger)">✗ 未找到</span>'}
              ${qemuPathInfo.customPath ? '<br><span style="color:var(--text-tertiary)">(自定义路径)</span>' : '<br><span style="color:var(--text-tertiary)">(自动检测)</span>'}
            </div>
          </div>
          <div class="settings-control" style="display:flex;flex-direction:column;gap:4px">
            <button class="btn" id="btnQemuBrowse" style="height:28px;font-size:12px">浏览...</button>
            <button class="btn" id="btnQemuAutoDetect" style="height:28px;font-size:12px">自动检测</button>
            ${qemuPathInfo.customPath ? '<button class="btn btn-danger" id="btnQemuClear" style="height:28px;font-size:12px">清除自定义</button>' : ''}
          </div>
        </div>
      </div>
      <div class="settings-section">
        <div class="settings-section-title">通用</div>
        <div class="settings-row">
          <div>
            <div class="settings-label">关闭到托盘</div>
            <div class="settings-hint">关闭窗口时最小化到系统托盘而非退出</div>
          </div>
          <div class="settings-control">
            <div class="toggle ${settings.closeToTray ? 'on' : ''}" id="setCloseToTray"></div>
          </div>
        </div>
        <div class="settings-row">
          <div>
            <div class="settings-label">退出时确认</div>
            <div class="settings-hint">有运行中的虚拟机时弹出确认对话框</div>
          </div>
          <div class="settings-control">
            <div class="toggle ${settings.confirmOnExit ? 'on' : ''}" id="setConfirmExit"></div>
          </div>
        </div>
        <div class="settings-row">
          <div>
            <div class="settings-label">启动后自动打开显示窗口</div>
            <div class="settings-hint">虚拟机启动时自动打开 VNC 显示窗口</div>
          </div>
          <div class="settings-control">
            <div class="toggle ${settings.autoOpenVmWindow ? 'on' : ''}" id="setAutoOpen"></div>
          </div>
        </div>
        <div class="settings-row">
          <div>
            <div class="settings-label">主题</div>
            <div class="settings-hint">切换暗色/亮色主题</div>
          </div>
          <div class="settings-control">
            <select class="form-control" id="setTheme" style="width:120px">
              <option value="dark" ${settings.theme === 'dark' ? 'selected' : ''}>暗色</option>
              <option value="light" ${settings.theme === 'light' ? 'selected' : ''}>亮色</option>
            </select>
          </div>
        </div>
      </div>
      <div class="settings-section">
        <div class="settings-section-title">默认新建虚拟机参数</div>
        <div class="settings-row">
          <div class="settings-label">默认内存 (MB)</div>
          <div class="settings-control">
            <input type="number" class="form-control" id="setDefaultMem" value="${settings.defaultMemoryMB || 2048}" min="128" max="65536" step="128" style="width:100px">
          </div>
        </div>
        <div class="settings-row">
          <div class="settings-label">默认 CPU 核心数</div>
          <div class="settings-control">
            <input type="number" class="form-control" id="setDefaultCpu" value="${settings.defaultCpuCount || 2}" min="1" max="64" style="width:100px">
          </div>
        </div>
        <div class="settings-row">
          <div class="settings-label">默认磁盘大小 (GB)</div>
          <div class="settings-control">
            <input type="number" class="form-control" id="setDefaultDisk" value="${settings.defaultDiskSizeGB || 40}" min="1" max="2048" style="width:100px">
          </div>
        </div>
      </div>
      <div class="settings-section">
        <div class="settings-section-title">日志</div>
        <div class="settings-row">
          <div>
            <div class="settings-label">日志级别</div>
            <div class="settings-hint">控制日志输出详细程度</div>
          </div>
          <div class="settings-control">
            <select class="form-control" id="setLogLevel" style="width:120px">
              <option value="debug" ${settings.logLevel === 'debug' ? 'selected' : ''}>Debug</option>
              <option value="info" ${settings.logLevel === 'info' ? 'selected' : ''}>Info</option>
              <option value="warn" ${settings.logLevel === 'warn' ? 'selected' : ''}>Warn</option>
              <option value="error" ${settings.logLevel === 'error' ? 'selected' : ''}>Error</option>
            </select>
          </div>
        </div>
        <div class="settings-row">
          <div class="settings-label">日志文件</div>
          <div class="settings-control">
            <button class="btn" id="btnOpenLogDir" style="height:28px;font-size:12px">打开日志目录</button>
          </div>
        </div>
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn" id="setCancel">取消</button>
      <button class="btn btn-primary" id="setSave">保存</button>
    </div>
  `;
  overlay.style.display = 'flex';

  // 开关切换
  ['setCloseToTray', 'setConfirmExit', 'setAutoOpen'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.onclick = () => el.classList.toggle('on');
  });

  // QEMU 路径浏览
  const browseQemuBtn = document.getElementById('btnQemuBrowse');
  if (browseQemuBtn) {
    browseQemuBtn.onclick = async () => {
      const result = await window.api.qemu.selectPath();
      if (result.success) {
        document.getElementById('qemuPathDisplay').textContent = result.path;
        document.getElementById('qemuPathStatus').innerHTML = `<span style="color:var(--accent)">✓ 已找到</span><br><span style="color:var(--text-tertiary)">(自定义路径)${result.version ? ' v' + result.version : ''}</span>`;
        toast(`QEMU 路径已设置${result.version ? ' (v' + result.version + ')' : ''}`);
      } else if (!result.canceled && result.error) {
        toast(result.error, 'error');
      }
    };
  }

  // QEMU 自动检测
  const autoDetectBtn = document.getElementById('btnQemuAutoDetect');
  if (autoDetectBtn) {
    autoDetectBtn.onclick = async () => {
      autoDetectBtn.textContent = '检测中...';
      autoDetectBtn.disabled = true;
      const result = await window.api.qemu.autoDetect();
      autoDetectBtn.textContent = '自动检测';
      autoDetectBtn.disabled = false;
      if (result.exists) {
        document.getElementById('qemuPathDisplay').textContent = result.path;
        document.getElementById('qemuPathStatus').innerHTML = `<span style="color:var(--accent)">✓ 已找到</span><br><span style="color:var(--text-tertiary)">(自动检测)${result.version ? ' v' + result.version : ''}</span>`;
        toast(`已检测到 QEMU${result.version ? ' (v' + result.version + ')' : ''}`);
      } else {
        toast('未找到 QEMU,请手动选择路径', 'warning');
      }
    };
  }

  // QEMU 清除自定义路径
  const clearQemuBtn = document.getElementById('btnQemuClear');
  if (clearQemuBtn) {
    clearQemuBtn.onclick = async () => {
      const result = await window.api.qemu.clearPath();
      document.getElementById('qemuPathDisplay').textContent = result.path;
      document.getElementById('qemuPathStatus').innerHTML = result.exists
        ? '<span style="color:var(--accent)">✓ 已找到</span><br><span style="color:var(--text-tertiary)">(自动检测)</span>'
        : '<span style="color:var(--danger)">✗ 未找到</span><br><span style="color:var(--text-tertiary)">(自动检测)</span>';
      clearQemuBtn.remove();
      toast('已恢复自动检测');
    };
  }

  // 打开日志目录
  const openLogBtn = document.getElementById('btnOpenLogDir');
  if (openLogBtn) {
    openLogBtn.onclick = () => window.api.shell.openLogDir();
  }

  const closeFn = () => overlay.style.display = 'none';
  document.getElementById('setClose').onclick = closeFn;
  document.getElementById('setCancel').onclick = closeFn;
  document.getElementById('setSave').onclick = async () => {
    const newSettings = {
      closeToTray: document.getElementById('setCloseToTray').classList.contains('on'),
      confirmOnExit: document.getElementById('setConfirmExit').classList.contains('on'),
      autoOpenVmWindow: document.getElementById('setAutoOpen').classList.contains('on'),
      theme: document.getElementById('setTheme').value,
      logLevel: document.getElementById('setLogLevel').value,
      defaultMemoryMB: parseInt(document.getElementById('setDefaultMem').value) || 2048,
      defaultCpuCount: parseInt(document.getElementById('setDefaultCpu').value) || 2,
      defaultDiskSizeGB: parseInt(document.getElementById('setDefaultDisk').value) || 40
    };
    await window.api.settings.set(newSettings);
    // 应用主题
    applyTheme(newSettings.theme);
    toast('设置已保存');
    closeFn();
  };
}

// ============================================================
// 主题切换
// ============================================================
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme || 'dark');
  document.body.setAttribute('data-theme', theme || 'dark');
}

// 初始化时加载主题
async function initTheme() {
  try {
    const settings = await window.api.settings.get();
    applyTheme(settings.theme || 'dark');
  } catch (e) { /* 忽略 */ }
}

// ============================================================
// 日志查看面板
// ============================================================
async function showLogs() {
  const overlay = document.getElementById('modalOverlay');
  const container = document.getElementById('modalContainer');
  container.innerHTML = `
    <div class="modal-header">
      <div class="modal-title">系统日志</div>
      <button class="modal-close" id="logClose">✕</button>
    </div>
    <div class="modal-body">
      <div style="display:flex;gap:8px;margin-bottom:12px">
        <button class="btn btn-primary" id="btnLogRefresh" style="height:28px;font-size:12px">刷新</button>
        <button class="btn" id="btnLogOpenDir" style="height:28px;font-size:12px">打开日志目录</button>
        <button class="btn" id="btnLogCopy" style="height:28px;font-size:12px">复制日志</button>
      </div>
      <div class="log-viewer" id="logViewer">加载中...</div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-primary" id="logClose2">关闭</button>
    </div>
  `;
  overlay.style.display = 'flex';
  const closeFn = () => overlay.style.display = 'none';
  document.getElementById('logClose').onclick = closeFn;
  document.getElementById('logClose2').onclick = closeFn;
  document.getElementById('btnLogRefresh').onclick = loadLogs;
  document.getElementById('btnLogOpenDir').onclick = () => window.api.shell.openLogDir();
  document.getElementById('btnLogCopy').onclick = () => {
    const text = document.getElementById('logViewer').textContent;
    navigator.clipboard.writeText(text).then(() => toast('已复制到剪贴板'));
  };
  await loadLogs();
}

async function loadLogs() {
  const viewer = document.getElementById('logViewer');
  if (!viewer) return;
  viewer.textContent = '加载中...';
  try {
    const logs = await window.api.log.recent();
    viewer.textContent = logs || '(暂无日志)';
    viewer.scrollTop = viewer.scrollHeight;
  } catch (e) {
    viewer.textContent = '加载失败: ' + e.message;
  }
}

// ============================================================
// 快捷键帮助面板
// ============================================================
function showShortcuts() {
  const overlay = document.getElementById('modalOverlay');
  const container = document.getElementById('modalContainer');
  const shortcuts = [
    { keys: 'Ctrl+N', desc: '新建虚拟机' },
    { keys: 'Ctrl+I', desc: '导入虚拟机配置' },
    { keys: 'Ctrl+B', desc: '批量选择模式' },
    { keys: 'Ctrl+F', desc: '搜索虚拟机' },
    { keys: 'F5', desc: '刷新列表' },
    { keys: 'Ctrl+R', desc: '刷新列表' },
    { keys: 'Esc', desc: '关闭弹窗/菜单' },
    { keys: '双击卡片', desc: '编辑虚拟机设置' },
    { keys: '右键卡片', desc: '打开操作菜单' },
    { keys: '拖放 ISO', desc: '挂载到虚拟机' },
    { keys: 'Ctrl+,', desc: '打开设置' }
  ];
  container.innerHTML = `
    <div class="modal-header">
      <div class="modal-title">快捷键</div>
      <button class="modal-close" id="scClose">✕</button>
    </div>
    <div class="modal-body">
      <div class="shortcuts-list">
        ${shortcuts.map(s => `
          <div class="shortcut-item">
            <span class="shortcut-desc">${s.desc}</span>
            <kbd>${s.keys}</kbd>
          </div>
        `).join('')}
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn btn-primary" id="scClose2">关闭</button>
    </div>
  `;
  overlay.style.display = 'flex';
  const closeFn = () => overlay.style.display = 'none';
  document.getElementById('scClose').onclick = closeFn;
  document.getElementById('scClose2').onclick = closeFn;
}

// ============================================================
// QEMU 设置引导
// ============================================================
function showQemuGuide(qemuPath) {
  const overlay = document.getElementById('modalOverlay');
  const container = document.getElementById('modalContainer');
  container.innerHTML = `
    <div class="modal-header">
      <div class="modal-title">QEMU 未找到</div>
      <button class="modal-close" id="qgClose">✕</button>
    </div>
    <div class="modal-body">
      <div class="qemu-guide">
        <div class="guide-icon">🖥️</div>
        <div class="guide-title">需要安装 QEMU 才能使用虚拟机功能</div>
        <div class="guide-desc">
          UTM 需要 QEMU 来运行虚拟机。请下载并安装 QEMU for Windows,
          然后将二进制文件放入指定目录。
        </div>
        <div class="guide-steps">
          <div class="guide-step">
            <div class="guide-step-num">1</div>
            <div>下载 QEMU for Windows(推荐 Stefan Weil 构建或 MSYS2 版本)</div>
          </div>
          <div class="guide-step">
            <div class="guide-step-num">2</div>
            <div>安装或解压到任意目录</div>
          </div>
          <div class="guide-step">
            <div class="guide-step-num">3</div>
            <div>将以下文件复制到 UTM 的 qemu 目录:<br>
              <code style="color:var(--accent);font-size:11px">${escapeHtml(qemuPath)}</code>
            </div>
          </div>
          <div class="guide-step">
            <div class="guide-step-num">4</div>
            <div>需要: <code>qemu-system-x86_64.exe</code> 和 <code>qemu-img.exe</code></div>
          </div>
        </div>
        <div style="display:flex;gap:8px;justify-content:center">
          <button class="btn btn-primary" id="qgDownload">打开下载页面</button>
          <button class="btn" id="qgOpenSettings">打开设置配置</button>
          <button class="btn" id="qgRetry">重新检测</button>
        </div>
      </div>
    </div>
  `;
  overlay.style.display = 'flex';
  document.getElementById('qgClose').onclick = () => overlay.style.display = 'none';
  document.getElementById('qgDownload').onclick = () => {
    window.api.shell.openExternal('https://www.qemu.org/download/#windows');
  };
  document.getElementById('qgOpenSettings').onclick = async () => {
    overlay.style.display = 'none';
    delete overlay.dataset.qemuGuide;
    await showSettings();
  };
  document.getElementById('qgRetry').onclick = async () => {
    overlay.style.display = 'none';
    delete overlay.dataset.qemuGuide;
    await checkQemu();
  };
}

// ============================================================
// VM 诊断信息面板
// ============================================================
async function showVmDiagnostics(vm) {
  const overlay = document.getElementById('modalOverlay');
  const container = document.getElementById('modalContainer');
  container.innerHTML = `
    <div class="modal-header">
      <div class="modal-title">诊断信息 - ${escapeHtml(vm.name)}</div>
      <button class="modal-close" id="diagClose">✕</button>
    </div>
    <div class="modal-body">
      <div style="text-align:center;color:var(--text-tertiary);padding:20px">加载诊断信息中...</div>
    </div>
  `;
  overlay.style.display = 'flex';
  document.getElementById('diagClose').onclick = () => overlay.style.display = 'none';

  try {
    const diag = await window.api.vm.diagnostics(vm._id);
    const status = diag.status || {};
    const stderr = diag.stderr || '(无 stderr 输出)';
    const args = diag.args ? diag.args.join(' ') : '(无法生成参数)';
    const configInfo = diag.config || {};
    const diskUsage = diag.diskUsage || { formatted: '-' };
    const disk = (vm.drives || []).find(d => d.type === 'disk');
    const diskPct = disk && disk.sizeGB ? Math.min(100, Math.round((diskUsage.totalMB || 0) / (disk.sizeGB * 1024) * 100)) : 0;

    container.innerHTML = `
      <div class="modal-header">
        <div class="modal-title">诊断信息 - ${escapeHtml(vm.name)}</div>
        <button class="modal-close" id="diagClose2">✕</button>
      </div>
      <div class="modal-body">
        <div class="settings-section">
          <div class="settings-section-title">运行状态</div>
          <div style="font-size:13px;line-height:1.8;color:var(--text-secondary)">
            <div><strong style="color:var(--text)">状态:</strong> ${escapeHtml(status.state || '未知')}</div>
            ${status.pid ? `<div><strong style="color:var(--text)">PID:</strong> ${status.pid}</div>` : ''}
            ${status.qmpPort ? `<div><strong style="color:var(--text)">QMP 端口:</strong> ${status.qmpPort}</div>` : ''}
            ${status.vncPort ? `<div><strong style="color:var(--text)">VNC 端口:</strong> ${status.vncPort}</div>` : ''}
          </div>
        </div>
        <div class="settings-section">
          <div class="settings-section-title">磁盘占用</div>
          <div class="diag-disk-usage">
            <div class="disk-icon">💾</div>
            <div class="disk-info">
              <div class="disk-label">实际占用 ${disk ? `/ 配额 ${disk.sizeGB} GB` : ''}</div>
              <div class="disk-value">${diskUsage.formatted}</div>
              <div class="diag-disk-bar"><div class="diag-disk-bar-fill" style="width:${diskPct}%"></div></div>
            </div>
          </div>
        </div>
        <div class="settings-section">
          <div class="settings-section-title">QEMU 启动参数</div>
          <div class="error-detail" style="border-color:var(--border)">
            <pre style="color:var(--text-secondary)">${escapeHtml(args)}</pre>
          </div>
        </div>
        <div class="settings-section">
          <div class="settings-section-title">stderr 日志</div>
          <div class="error-detail">
            <pre>${escapeHtml(stderr)}</pre>
          </div>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn" id="diagCopy">复制全部</button>
        <button class="btn btn-primary" id="diagClose3">关闭</button>
      </div>
    `;
    document.getElementById('diagClose2').onclick = () => overlay.style.display = 'none';
    document.getElementById('diagClose3').onclick = () => overlay.style.display = 'none';
    document.getElementById('diagCopy').onclick = () => {
      const text = `VM: ${vm.name}\nState: ${status.state || 'unknown'}\nPID: ${status.pid || '-'}\n\nArgs:\n${args}\n\nStderr:\n${stderr}`;
      navigator.clipboard.writeText(text).then(() => toast('已复制到剪贴板'));
    };
  } catch (e) {
    container.innerHTML = `
      <div class="modal-header">
        <div class="modal-title">诊断信息 - ${escapeHtml(vm.name)}</div>
        <button class="modal-close" id="diagClose4">✕</button>
      </div>
      <div class="modal-body">
        <div style="color:var(--danger);padding:20px">加载失败: ${escapeHtml(e.message)}</div>
      </div>
    `;
    document.getElementById('diagClose4').onclick = () => overlay.style.display = 'none';
  }
}

// ============================================================
// VM 卡片自定义事件(操作按钮)
// ============================================================
function bindVmCardEvents() {
  document.getElementById('vmGrid').addEventListener('vm-action', (e) => {
    const { vm, action } = e.detail;
    if (action === 'stop') {
      handleAction('stop', vm);
    } else if (action === 'edit') {
      handleAction('edit', vm);
    }
  });
  document.getElementById('vmGrid').addEventListener('vm-edit', (e) => {
    handleAction('edit', e.detail);
  });
  // 批量选择切换
  document.getElementById('vmGrid').addEventListener('vm-toggle-select', (e) => {
    const vm = e.detail;
    if (selectedSet.has(vm._id)) selectedSet.delete(vm._id);
    else selectedSet.add(vm._id);
    updateBatchBar();
    renderVmGrid();
  });
}

// ============================================================
// 右侧属性配置面板
// ============================================================
function bindPropertiesPanel() {
  // 关闭按钮
  const btnClose = document.getElementById('btnPropsClose');
  if (btnClose) btnClose.onclick = hidePropertiesPanel;

  // 标签页切换
  document.querySelectorAll('.properties-tab').forEach(tab => {
    tab.onclick = () => {
      document.querySelectorAll('.properties-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      currentPropsTab = tab.dataset.tab;
      if (selectedVmId) {
        const vm = vmList.find(v => v._id === selectedVmId);
        if (vm) renderPropertiesContent(vm);
      }
    };
  });
}

function showPropertiesPanel(vm) {
  const panel = document.getElementById('propertiesPanel');
  const nameEl = document.getElementById('propsVmName');
  if (panel) panel.style.display = 'flex';
  if (nameEl) nameEl.textContent = vm.name;
  renderPropertiesContent(vm);
}

function hidePropertiesPanel() {
  const panel = document.getElementById('propertiesPanel');
  if (panel) panel.style.display = 'none';
  selectedVmId = null;
}

async function renderPropertiesContent(vm) {
  const content = document.getElementById('propertiesContent');
  if (!content) return;

  if (currentPropsTab === 'hardware') {
    content.innerHTML = renderPropertiesHardware(vm);
    bindHardwareEvents(vm);
  } else if (currentPropsTab === 'boot') {
    await renderPropertiesBoot(vm);
  } else if (currentPropsTab === 'snapshots') {
    await renderPropertiesSnapshots(vm);
  }
}

// ============================================================
// 硬件配置标签页
// ============================================================
function renderPropertiesHardware(vm) {
  const cpuCount = vm.cpu?.count || 2;
  const memoryMB = vm.memoryMB || 2048;
  const arch = vm.architecture || 'x86_64';
  const accelType = vm.acceleration?.type || (vm.useHypervisor ? 'whpx' : 'tcg');
  const gpuType = vm.gpu?.type || 'std';
  const audioEnabled = vm.audio?.enabled !== false;
  const networkEnabled = vm.network?.enabled !== false;
  const usbEnabled = vm.usb?.enabled !== false;

  // 磁盘信息
  const disk = (vm.drives || []).find(d => d.type === 'disk');
  const diskPath = disk?.path || '未配置';
  const diskSize = disk?.sizeGB || '?';
  const cdrom = (vm.drives || []).find(d => d.type === 'cdrom');
  const cdromPath = cdrom?.path || '';

  // 端口转发
  const portForwards = vm.portForwards || [];
  const forwardHtml = portForwards.length > 0
    ? portForwards.map(f => `<div class="port-forward-item">${f.host || '?'}:${f.hostPort || '?'} → ${f.guestPort || '?'}</div>`).join('')
    : '<div style="color:var(--text-tertiary);font-size:12px;padding:4px 0">无端口转发规则</div>';

  // 快捷操作按钮
  const isRunning = runningSet.has(vm._id);
  const isStarting = startingSet.has(vm._id);

  return `
    <div class="properties-section">
      <div class="section-title">快捷操作</div>
      <div class="quick-actions">
        ${isStarting
          ? '<button class="btn" disabled style="opacity:0.5">启动中...</button>'
          : isRunning
            ? '<button class="btn btn-danger" id="propsShutdown">⏻ 优雅关机</button><button class="btn btn-danger" id="propsStop">⛔ 强制停止</button><button class="btn" id="propsReset">🔄 重启</button>'
            : '<button class="btn btn-primary" id="propsStart">▶ 启动</button>'}
        <button class="btn" id="propsEdit">✎ 编辑</button>
        <button class="btn" id="propsMonitor">🖥 监视器</button>
      </div>
    </div>

    <div class="properties-section">
      <div class="section-title">CPU 配置</div>
      <div class="section-row">
        <span class="row-label">架构</span>
        <span class="row-value">${escapeHtml(arch)}</span>
      </div>
      <div class="section-row">
        <span class="row-label">CPU 核心</span>
        <input type="number" class="row-input" id="propsCpuCount" value="${cpuCount}" min="1" max="64">
      </div>
      <div class="section-row">
        <span class="row-label">CPU 型号</span>
        <span class="row-value">${escapeHtml(vm.cpu?.model || 'qemu64')}</span>
      </div>
      <div class="section-row">
        <span class="row-label">加速引擎</span>
        <select class="row-input" id="propsAccel" style="width:110px;text-align:left">
          <option value="whpx" ${accelType === 'whpx' ? 'selected' : ''}>WHPX</option>
          <option value="tcg" ${accelType === 'tcg' ? 'selected' : ''}>TCG</option>
          <option value="auto" ${accelType === 'auto' ? 'selected' : ''}>Auto</option>
        </select>
      </div>
    </div>

    <div class="properties-section">
      <div class="section-title">内存</div>
      <div class="section-row">
        <span class="row-label">运行内存 (MB)</span>
        <input type="number" class="row-input" id="propsMemory" value="${memoryMB}" min="128" max="65536" step="128">
      </div>
    </div>

    <div class="properties-section">
      <div class="section-title">磁盘</div>
      <div class="section-row">
        <span class="row-label">主磁盘路径</span>
      </div>
      <div style="padding:4px 12px;font-size:11px;color:var(--text-tertiary);font-family:'SF Mono','Consolas',monospace;word-break:break-all">${escapeHtml(diskPath)}</div>
      <div class="section-row">
        <span class="row-label">磁盘大小</span>
        <span class="row-value">${diskSize} GB</span>
      </div>
      ${cdromPath ? `
      <div class="section-row">
        <span class="row-label">光驱镜像</span>
      </div>
      <div style="padding:4px 12px;font-size:11px;color:var(--text-tertiary);font-family:'SF Mono','Consolas',monospace;word-break:break-all">${escapeHtml(cdromPath)}</div>
      ` : ''}
    </div>

    <div class="properties-section">
      <div class="section-title">设备</div>
      <div class="section-row">
        <span class="row-label">GPU 显卡</span>
        <select class="row-input" id="propsGpu" style="width:130px;text-align:left">
          <option value="std" ${gpuType === 'std' ? 'selected' : ''}>标准 VGA</option>
          <option value="virtio-vga" ${gpuType === 'virtio-vga' ? 'selected' : ''}>virtio-vga</option>
          <option value="virtio-gpu" ${gpuType === 'virtio-gpu' ? 'selected' : ''}>virtio-gpu</option>
          <option value="cirrus" ${gpuType === 'cirrus' ? 'selected' : ''}>Cirrus</option>
          <option value="vmware-svga" ${gpuType === 'vmware-svga' ? 'selected' : ''}>VMware SVGA</option>
          <option value="qxl" ${gpuType === 'qxl' ? 'selected' : ''}>QXL</option>
          <option value="none" ${gpuType === 'none' ? 'selected' : ''}>无</option>
        </select>
      </div>
      <div class="section-row">
        <span class="row-label">声卡</span>
        <div class="toggle ${audioEnabled ? 'on' : ''}" id="propsAudio"></div>
      </div>
      <div class="section-row">
        <span class="row-label">网络</span>
        <div class="toggle ${networkEnabled ? 'on' : ''}" id="propsNetwork"></div>
      </div>
      <div class="section-row">
        <span class="row-label">USB</span>
        <div class="toggle ${usbEnabled ? 'on' : ''}" id="propsUsb"></div>
      </div>
    </div>

    <div class="properties-section">
      <div class="section-title">端口转发</div>
      ${forwardHtml}
    </div>

    <div class="properties-section">
      <button class="btn btn-primary" id="propsSave" style="width:100%">保存配置</button>
    </div>
  `;
}

function bindHardwareEvents(vm) {
  // 开关切换
  ['propsAudio', 'propsNetwork', 'propsUsb'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.onclick = () => el.classList.toggle('on');
  });

  // 快捷操作
  const btnStart = document.getElementById('propsStart');
  if (btnStart) btnStart.onclick = () => onVmClick(vm);

  const btnShutdown = document.getElementById('propsShutdown');
  if (btnShutdown) btnShutdown.onclick = () => handleAction('shutdown', vm);

  const btnStop = document.getElementById('propsStop');
  if (btnStop) btnStop.onclick = () => handleAction('stop', vm);

  const btnReset = document.getElementById('propsReset');
  if (btnReset) btnReset.onclick = () => handleAction('reset', vm);

  const btnEdit = document.getElementById('propsEdit');
  if (btnEdit) btnEdit.onclick = () => handleAction('edit', vm);

  const btnMonitor = document.getElementById('propsMonitor');
  if (btnMonitor) btnMonitor.onclick = () => handleAction('monitor', vm);

  // 保存配置
  const btnSave = document.getElementById('propsSave');
  if (btnSave) btnSave.onclick = async () => {
    try {
      const config = await window.api.vm.get(vm._id);
      config.cpu = config.cpu || {};
      config.cpu.count = parseInt(document.getElementById('propsCpuCount').value) || 2;
      config.memoryMB = parseInt(document.getElementById('propsMemory').value) || 2048;
      config.acceleration = config.acceleration || {};
      config.acceleration.type = document.getElementById('propsAccel').value;
      config.gpu = config.gpu || {};
      config.gpu.type = document.getElementById('propsGpu').value;
      config.audio = config.audio || {};
      config.audio.enabled = document.getElementById('propsAudio').classList.contains('on');
      config.network = config.network || {};
      config.network.enabled = document.getElementById('propsNetwork').classList.contains('on');
      config.usb = config.usb || {};
      config.usb.enabled = document.getElementById('propsUsb').classList.contains('on');
      await window.api.vm.update(vm._id, config);
      toast('配置已保存');
      loadVmList();
    } catch (e) {
      toast('保存失败: ' + e.message, 'error');
    }
  };
}

// ============================================================
// 启动命令标签页
// ============================================================
async function renderPropertiesBoot(vm) {
  const content = document.getElementById('propertiesContent');
  if (!content) return;

  let argsText = '加载中...';
  try {
    const diag = await window.api.vm.diagnostics(vm._id);
    if (diag.args) {
      argsText = diag.args.join(' \\\n  ');
    }
  } catch (e) {
    argsText = '(无法生成启动参数)';
  }

  content.innerHTML = `
    <div class="properties-section">
      <div class="section-title">QEMU 启动命令</div>
      <textarea class="command-editor" id="bootCmdEditor" readonly>${escapeHtml(argsText)}</textarea>
    </div>
    <div class="properties-section">
      <div class="quick-actions">
        <button class="btn" id="btnCopyCmd">📋 复制命令</button>
        <button class="btn" id="btnRefreshCmd">🔄 刷新</button>
      </div>
    </div>
    <div class="properties-section">
      <div class="section-title">运行状态</div>
      <div class="section-row">
        <span class="row-label">状态</span>
        <span class="row-value">${runningSet.has(vm._id) ? '运行中' : startingSet.has(vm._id) ? '启动中' : '已停止'}</span>
      </div>
    </div>
  `;

  const btnCopy = document.getElementById('btnCopyCmd');
  if (btnCopy) btnCopy.onclick = () => {
    const text = document.getElementById('bootCmdEditor').value;
    navigator.clipboard.writeText(text).then(() => toast('已复制到剪贴板'));
  };

  const btnRefresh = document.getElementById('btnRefreshCmd');
  if (btnRefresh) btnRefresh.onclick = () => renderPropertiesBoot(vm);
}

// ============================================================
// 快照管理标签页
// ============================================================
async function renderPropertiesSnapshots(vm) {
  const content = document.getElementById('propertiesContent');
  if (!content) return;

  content.innerHTML = `
    <div class="properties-section">
      <div class="quick-actions">
        <button class="btn btn-primary" id="btnCreateSnapshot">📸 创建快照</button>
        <button class="btn" id="btnRefreshSnapshots">🔄 刷新</button>
      </div>
    </div>
    <div class="properties-section">
      <div class="section-title">快照列表</div>
      <div id="snapshotList">
        <div style="color:var(--text-tertiary);font-size:12px;padding:12px;text-align:center">加载中...</div>
      </div>
    </div>
  `;

  const btnCreate = document.getElementById('btnCreateSnapshot');
  if (btnCreate) btnCreate.onclick = async () => {
    const name = await promptDialog('创建快照', '输入快照名称:', `snapshot_${new Date().toISOString().slice(0, 10)}`);
    if (!name) return;
    try {
      toast('正在创建快照...');
      const result = await window.api.vm.monitorSend(vm._id, `savevm ${name}`);
      toast('快照已创建', 'success');
      renderPropertiesSnapshots(vm);
    } catch (e) {
      toast('创建快照失败: ' + e.message, 'error');
    }
  };

  const btnRefresh = document.getElementById('btnRefreshSnapshots');
  if (btnRefresh) btnRefresh.onclick = () => renderPropertiesSnapshots(vm);

  // 加载快照列表
  try {
    const result = await window.api.vm.monitorSend(vm._id, 'info snapshots');
    const listEl = document.getElementById('snapshotList');
    if (result.success) {
      const output = result.output || '(无快照)';
      const lines = output.split('\n').filter(l => l.trim());
      if (lines.length === 0 || output.includes('无快照') || output.includes('no snapshots')) {
        listEl.innerHTML = '<div style="color:var(--text-tertiary);font-size:12px;padding:12px;text-align:center">暂无快照</div>';
      } else {
        listEl.innerHTML = lines.map(line => {
          const isHeader = line.includes('Snapshot list') || line.includes('ID') || line.includes('TAG');
          if (isHeader) return '';
          const parts = line.split(/\s+/).filter(p => p);
          if (parts.length < 2) return '';
          const tag = parts[0];
          const size = parts[parts.length - 2] || '';
          const date = parts.slice(1, -2).join(' ') || '';
          return `
            <div class="snapshot-item">
              <span class="snapshot-name">${escapeHtml(tag)}</span>
              <span class="snapshot-date">${escapeHtml(date)}</span>
              <div class="snapshot-actions">
                <button title="恢复" data-snapshot="${escapeHtml(tag)}">↻</button>
                <button title="删除" data-snapshot="${escapeHtml(tag)}" class="danger">✕</button>
              </div>
            </div>
          `;
        }).join('');
        // 绑定快照操作
        listEl.querySelectorAll('button[data-snapshot]').forEach(btn => {
          btn.onclick = async () => {
            const snap = btn.dataset.snapshot;
            if (btn.title === '恢复') {
              if (await confirmDialog('恢复快照', `恢复到快照 "${snap}"?当前状态将丢失`, { icon: '↻', confirmText: '恢复' })) {
                toast('正在恢复快照...');
                await window.api.vm.monitorSend(vm._id, `loadvm ${snap}`);
                toast('快照已恢复', 'success');
              }
            } else if (btn.title === '删除') {
              if (await confirmDialog('删除快照', `删除快照 "${snap}"?`, { icon: '🗑', confirmText: '删除', danger: true })) {
                await window.api.vm.monitorSend(vm._id, `delvm ${snap}`);
                toast('快照已删除');
                renderPropertiesSnapshots(vm);
              }
            }
          };
        });
      }
    } else {
      listEl.innerHTML = `<div style="color:var(--text-tertiary);font-size:12px;padding:12px;text-align:center">虚拟机未运行,无法查看快照</div>`;
    }
  } catch (e) {
    const listEl = document.getElementById('snapshotList');
    if (listEl) listEl.innerHTML = `<div style="color:var(--text-tertiary);font-size:12px;padding:12px;text-align:center">无法加载快照列表</div>`;
  }
}

// ============================================================
// VM 右键菜单
// ============================================================
function onVmContext(vm, event) {
  const menu = document.getElementById('contextMenu');
  menu.style.display = 'block';
  menu.style.left = Math.min(event.clientX, window.innerWidth - 200) + 'px';
  menu.style.top = Math.min(event.clientY, window.innerHeight - 300) + 'px';
  menu.dataset.vmId = vm._id;
  menu.dataset.vmName = vm.name;
}

function bindContextMenu() {
  const menu = document.getElementById('contextMenu');
  document.addEventListener('click', () => { menu.style.display = 'none'; });
  document.addEventListener('contextmenu', (e) => {
    if (!e.target.closest('.vm-card')) menu.style.display = 'none';
  });

  menu.querySelectorAll('button').forEach(btn => {
    btn.onclick = async () => {
      const action = btn.dataset.action;
      const vmId = menu.dataset.vmId;
      const vm = vmList.find(v => v._id === vmId);
      menu.style.display = 'none';
      if (!vm) return;
      await handleAction(action, vm);
    };
  });
}

async function handleAction(action, vm) {
  switch (action) {
    case 'start':
      onVmClick(vm);
      break;
    case 'shutdown':
      if (await confirmDialog('优雅关机', `确定优雅关闭 ${vm.name}?`, { icon: '⏻', confirmText: '关机' })) {
        toast('正在关机,请稍候...', 'info');
        const r = await window.api.control.shutdown(vm._id);
        runningSet.delete(vm._id);
        renderVmGrid();
        updateSidebarStats();
        if (!r.success) {
          toast('关机失败: ' + (r.error || '未知错误'), 'error');
        } else if (r.exited === false) {
          toast('进程未能完全终止,请稍后重试', 'warning');
        } else if (r.forced) {
          toast(r.timeout ? '关机超时,已强制停止' : '已强制关机', 'warning');
        } else {
          toast('已安全关机', 'success');
        }
      }
      break;
    case 'reset':
      if (await confirmDialog('重启虚拟机', `确定重启 ${vm.name}?`, { icon: '🔄', confirmText: '重启' })) {
        toast('正在重启...', 'info');
        const r = await window.api.control.reset(vm._id);
        toast(r.success ? '已发送重启指令' : '重启失败', r.success ? 'success' : 'error');
      }
      break;
    case 'stop':
      if (await confirmDialog('强制停止', `强制停止 ${vm.name}?\n可能导致未保存的数据丢失`, { icon: '⛔', confirmText: '强制停止', danger: true })) {
        toast('正在停止...', 'info');
        const r = await window.api.control.stop(vm._id);
        if (r.success) { runningSet.delete(vm._id); renderVmGrid(); updateSidebarStats(); }
        if (r.exited === false) {
          toast('进程未能完全终止,请稍后重试', 'warning');
        } else {
          toast(r.success ? '已强制停止' : '停止失败', r.success ? 'success' : 'error');
        }
      }
      break;
    case 'edit':
      openWizard(vm, async (config) => {
        try {
          await window.api.vm.update(vm._id, config);
          // 编辑后若选择了导入新磁盘,执行导入
          if (config._importDiskSource) {
            toast('正在导入磁盘,请稍候...', 'info');
            const r = await window.api.vm.importDisk(vm._id, config._importDiskSource, {
              mode: config._importDiskMode || 'convert',
              interface: config._importDiskInterface || 'virtio',
              driveId: config.drives?.find(d => d.type === 'disk')?.id || 'disk0'
            });
            if (r.success) toast('已保存,磁盘导入完成');
            else toast('已保存,但磁盘导入失败: ' + r.error, 'warning');
          } else {
            toast('已保存');
          }
          loadVmList();
          updateDiskUsage();
        } catch (e) { toast('保存失败: ' + e.message, 'error'); }
      });
      break;
    case 'clone':
      const newName = await promptDialog('克隆虚拟机', '克隆为新虚拟机,名称:', vm.name + ' 副本');
      if (newName) {
        try {
          await window.api.vm.clone(vm._id, newName);
          toast('已克隆');
          loadVmList();
          updateDiskUsage();
        } catch (e) { toast('克隆失败: ' + e.message, 'error'); }
      }
      break;
    case 'export':
      const exportResult = await window.api.vm.export(vm._id);
      if (exportResult.success) {
        toast('已导出到: ' + exportResult.path);
      } else if (!exportResult.canceled) {
        toast('导出失败: ' + exportResult.error, 'error');
      }
      break;
    case 'snapshots':
      openSnapshotPanel(vm);
      break;
    case 'monitor':
      openMonitorConsole(vm);
      break;
    case 'folder':
      await window.api.shell.openVmFolder(vm._id);
      break;
    case 'diagnostics':
      showVmDiagnostics(vm);
      break;
    case 'delete':
      if (!await confirmDialog('删除虚拟机', `删除虚拟机 "${vm.name}"?`, {
        detail: '点击"确定"将同时删除所有磁盘文件(不可恢复)',
        icon: '🗑', confirmText: '删除', danger: true
      })) return;
      try {
        await window.api.vm.delete(vm._id, true);
        toast('已删除');
        loadVmList();
        updateDiskUsage();
      } catch (e) { toast('删除失败: ' + e.message, 'error'); }
      break;
  }
}

// ============================================================
// 模态框点击遮罩关闭
// ============================================================
function bindModal() {
  document.getElementById('modalOverlay').addEventListener('click', (e) => {
    if (e.target.id === 'modalOverlay') {
      e.target.style.display = 'none';
    }
  });
}

// ============================================================
// 状态变更监听
// ============================================================
function bindStateChange() {
  window.api.onStateChange(({ vmId, state }) => {
    if (state === 'running') {
      runningSet.add(vmId);
      startingSet.delete(vmId);
    } else if (state === 'stopped') {
      runningSet.delete(vmId);
      startingSet.delete(vmId);
    }
    renderVmGrid();
    updateSidebarStats();
    // 刷新属性面板
    if (selectedVmId === vmId) {
      const vm = vmList.find(v => v._id === vmId);
      if (vm) showPropertiesPanel(vm);
    }
  });
}

// ============================================================
// 批量操作
// ============================================================
function toggleBatchMode() {
  batchMode = !batchMode;
  const content = document.querySelector('.content');
  const batchBar = document.getElementById('batchBar');
  const btnBatch = document.getElementById('btnBatch');
  if (batchMode) {
    content.classList.add('batch-mode');
    batchBar.classList.add('visible');
    btnBatch.classList.add('active');
    selectedSet.clear();
    updateBatchBar();
    renderVmGrid();
  } else {
    content.classList.remove('batch-mode');
    batchBar.classList.remove('visible');
    btnBatch.classList.remove('active');
    selectedSet.clear();
    renderVmGrid();
  }
}

function updateBatchBar() {
  const countEl = document.getElementById('batchCount');
  if (countEl) countEl.textContent = selectedSet.size;
}

function bindBatchOps() {
  document.getElementById('btnBatchCancel').onclick = () => toggleBatchMode();

  document.getElementById('btnBatchStart').onclick = async () => {
    const ids = [...selectedSet];
    if (ids.length === 0) { toast('请先选择虚拟机', 'warning'); return; }
    if (!await confirmDialog('批量启动', `确定启动 ${ids.length} 个虚拟机?`, { icon: '▶', confirmText: '全部启动' })) return;
    let success = 0, fail = 0;
    for (const id of ids) {
      if (runningSet.has(id) || startingSet.has(id)) continue;
      startingSet.add(id);
      renderVmGrid();
      const result = await window.api.control.start(id);
      startingSet.delete(id);
      if (result.success) { runningSet.add(id); success++; }
      else { fail++; }
      renderVmGrid();
      updateSidebarStats();
    }
    toast(`启动完成: ${success} 成功, ${fail} 失败`, fail > 0 ? 'warning' : 'success');
  };

  document.getElementById('btnBatchStop').onclick = async () => {
    const ids = [...selectedSet].filter(id => runningSet.has(id));
    if (ids.length === 0) { toast('选中的虚拟机中没有运行中的', 'warning'); return; }
    if (!await confirmDialog('批量停止', `强制停止 ${ids.length} 个运行中的虚拟机?\n可能导致数据丢失`, { icon: '⛔', confirmText: '全部停止', danger: true })) return;
    for (const id of ids) {
      await window.api.control.stop(id);
      runningSet.delete(id);
    }
    renderVmGrid();
    updateSidebarStats();
    toast(`已停止 ${ids.length} 个虚拟机`);
  };

  document.getElementById('btnBatchDelete').onclick = async () => {
    const ids = [...selectedSet];
    if (ids.length === 0) { toast('请先选择虚拟机', 'warning'); return; }
    if (!await confirmDialog('批量删除', `删除 ${ids.length} 个虚拟机?`, {
      detail: '将同时删除所有磁盘文件(不可恢复)',
      icon: '🗑', confirmText: '全部删除', danger: true
    })) return;
    for (const id of ids) {
      try {
        if (runningSet.has(id)) await window.api.control.stop(id);
        await window.api.vm.delete(id, true);
      } catch (e) { /* 忽略 */ }
    }
    selectedSet.clear();
    toggleBatchMode();
    loadVmList();
    updateDiskUsage();
    toast(`已删除 ${ids.length} 个虚拟机`);
  };
}

// ============================================================
// QEMU 监视器控制台
// ============================================================
function openMonitorConsole(vm) {
  if (!runningSet.has(vm._id)) {
    toast('虚拟机未运行,无法打开监视器', 'warning');
    return;
  }
  monitorVmId = vm._id;
  const console_ = document.getElementById('monitorConsole');
  const nameEl = document.getElementById('monitorVmName');
  const output = document.getElementById('monitorOutput');
  nameEl.textContent = vm.name;
  output.innerHTML = '<span class="monitor-line-info">QEMU 监视器已连接。输入命令或点击下方快捷命令。\n支持: info, sendkey, change, device_add, device_del 等\n</span>';
  console_.classList.add('visible');

  const input = document.getElementById('monitorInput');
  input.focus();
}

function closeMonitorConsole() {
  document.getElementById('monitorConsole').classList.remove('visible');
  monitorVmId = null;
}

async function sendMonitorCommand(command) {
  if (!monitorVmId) return;
  const output = document.getElementById('monitorOutput');
  // 显示命令
  const cmdLine = document.createElement('div');
  cmdLine.className = 'monitor-line-cmd';
  cmdLine.textContent = `(qemu) ${command}`;
  output.appendChild(cmdLine);
  output.scrollTop = output.scrollHeight;

  const result = await window.api.vm.monitorSend(monitorVmId, command);
  if (result.success) {
    const outLine = document.createElement('div');
    outLine.textContent = result.output || '(无输出)';
    output.appendChild(outLine);
  } else {
    const errLine = document.createElement('div');
    errLine.className = 'monitor-line-err';
    errLine.textContent = `错误: ${result.error}`;
    output.appendChild(errLine);
  }
  output.scrollTop = output.scrollHeight;
}

// 监视器控制台事件绑定(在 DOMContentLoaded 后自动执行)
(function bindMonitorConsole() {
  document.addEventListener('DOMContentLoaded', () => {
    const sendBtn = document.getElementById('monitorSend');
    const input = document.getElementById('monitorInput');
    const closeBtn = document.getElementById('monitorClose');
    if (sendBtn) sendBtn.onclick = () => {
      const cmd = input.value.trim();
      if (!cmd) return;
      sendMonitorCommand(cmd);
      input.value = '';
    };
    if (input) input.onkeydown = (e) => {
      if (e.key === 'Enter') {
        const cmd = input.value.trim();
        if (!cmd) return;
        sendMonitorCommand(cmd);
        input.value = '';
      }
    };
    if (closeBtn) closeBtn.onclick = closeMonitorConsole;
    // 快捷命令
    document.querySelectorAll('.monitor-quick-cmds button').forEach(btn => {
      btn.onclick = () => sendMonitorCommand(btn.dataset.cmd);
    });
  });
})();

// ============================================================
// 侧边栏统计更新
// ============================================================
function updateSidebarStats() {
  const total = document.getElementById('statTotal');
  const running = document.getElementById('statRunning');
  if (total) total.textContent = vmList.length;
  if (running) running.textContent = runningSet.size;

  // 更新分类徽章
  const badgeAll = document.getElementById('badgeAll');
  const badgeRunning = document.getElementById('badgeRunning');
  if (badgeAll) {
    badgeAll.textContent = vmList.length;
    badgeAll.style.display = vmList.length === 0 ? 'none' : '';
  }
  if (badgeRunning) {
    badgeRunning.textContent = runningSet.size;
    badgeRunning.style.display = runningSet.size === 0 ? 'none' : '';
  }

  // 更新架构徽章计数
  const archCounts = {};
  for (const filterKey of Object.keys(ARCH_GROUPS)) {
    archCounts[filterKey] = 0;
  }
  for (const vm of vmList) {
    const vmArch = vm.architecture || 'x86_64';
    for (const [filterKey, archs] of Object.entries(ARCH_GROUPS)) {
      if (archs.includes(vmArch)) {
        archCounts[filterKey]++;
        break;
      }
    }
  }
  const badgeMap = {
    'arch-x86': 'badgeX86',
    'arch-arm': 'badgeArm',
    'arch-riscv': 'badgeRiscv',
    'arch-ppc': 'badgePpc',
    'arch-mips': 'badgeMips',
    'arch-other': 'badgeArchOther',
  };
  for (const [filterKey, badgeId] of Object.entries(badgeMap)) {
    const el = document.getElementById(badgeId);
    if (el) {
      el.textContent = archCounts[filterKey] || 0;
      // 隐藏计数为 0 的徽章
      el.style.display = (archCounts[filterKey] || 0) === 0 ? 'none' : '';
    }
  }
}

// ============================================================
// 磁盘占用更新
// ============================================================
async function updateDiskUsage() {
  try {
    const usage = await window.api.vm.diskUsage();
    const el = document.getElementById('statDisk');
    if (el && usage) el.textContent = usage.formatted;
  } catch (e) { /* 忽略 */ }
}

// ============================================================
// 状态栏更新
// ============================================================
function updateStatusBar(text) {
  const el = document.getElementById('statusText');
  if (el) el.textContent = text;
}

// ============================================================
// 检查 QEMU
// ============================================================
async function checkQemu() {
  const status = document.getElementById('qemuStatus');
  const result = await window.api.qemu.check();
  if (result.exists) {
    status.classList.add('ok');
    status.classList.remove('err');
    status.querySelector('.text').textContent = `QEMU ${result.version || '已安装'}`;
    updateStatusBar(`QEMU ${result.version || '已就绪'}`);
    // 如果之前显示了引导,关闭它
    const overlay = document.getElementById('modalOverlay');
    if (overlay && overlay.dataset.qemuGuide === '1') {
      overlay.style.display = 'none';
      delete overlay.dataset.qemuGuide;
    }
  } else {
    status.classList.add('err');
    status.classList.remove('ok');
    status.querySelector('.text').textContent = '未找到 QEMU';
    status.title = `期望路径: ${result.path}\n请在设置中配置 QEMU 路径`;
    updateStatusBar('警告: 未找到 QEMU');
    // 点击状态可打开引导
    status.style.cursor = 'pointer';
    status.onclick = () => showQemuGuide(result.path);
    // 首次启动时自动显示引导
    const overlay = document.getElementById('modalOverlay');
    if (overlay && overlay.style.display !== 'flex') {
      overlay.dataset.qemuGuide = '1';
      showQemuGuide(result.path);
    }
  }
}

// ============================================================
// Toast 提示
// ============================================================
let toastTimer = null;
function toast(msg, type = 'success') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast' + (type === 'error' ? ' error' : type === 'warning' ? ' warning' : '');
  el.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.style.display = 'none'; }, 3000);
}
