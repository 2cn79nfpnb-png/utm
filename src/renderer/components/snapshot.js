// 快照管理面板

async function openSnapshotPanel(vm) {
  const overlay = document.getElementById('modalOverlay');
  const container = document.getElementById('modalContainer');

  container.innerHTML = `
    <div class="modal-header">
      <div class="modal-title">快照管理 - ${escapeHtml(vm.name)}</div>
      <button class="modal-close" id="snapClose">✕</button>
    </div>
    <div class="modal-body">
      <div class="form-group">
        <label class="form-label">创建新快照</label>
        <div style="display:flex;gap:8px">
          <input type="text" class="form-control" id="snapName" placeholder="快照名称,例如:安装完成">
          <button class="btn btn-primary" id="btnSnapCreate">创建</button>
        </div>
        <div class="form-hint">注意:创建快照前请先关闭虚拟机</div>
      </div>
      <div class="form-group">
        <label class="form-label">现有快照</label>
        <div id="snapList" style="background:var(--bg-card);border-radius:4px;padding:8px;min-height:80px">
          <div style="text-align:center;color:var(--text-tertiary);padding:24px">加载中...</div>
        </div>
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn" id="btnSnapClose2">关闭</button>
    </div>
  `;

  overlay.style.display = 'flex';

  document.getElementById('snapClose').onclick = close;
  document.getElementById('btnSnapClose2').onclick = close;
  document.getElementById('btnSnapCreate').onclick = createSnap;

  async function loadList() {
    try {
      const list = await window.api.snapshot.list(vm._id);
      const listEl = document.getElementById('snapList');
      if (!list || list.length === 0) {
        listEl.innerHTML = '<div style="text-align:center;color:var(--text-tertiary);padding:24px">暂无快照</div>';
        return;
      }
      listEl.innerHTML = list.map(s => `
        <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 12px;border-bottom:1px solid var(--border)">
          <div>
            <div style="font-weight:500">${escapeHtml(s.tag)}</div>
            <div style="font-size:11px;color:var(--text-tertiary)">${s.date} · ${Math.round(s.size / 1024)} KB</div>
          </div>
          <div style="display:flex;gap:4px">
            <button class="btn" data-snap-apply="${escapeHtml(s.tag)}">恢复</button>
            <button class="btn btn-danger" data-snap-del="${escapeHtml(s.tag)}">删除</button>
          </div>
        </div>
      `).join('');
      listEl.querySelectorAll('[data-snap-apply]').forEach(b => {
        b.onclick = async () => {
          const name = b.dataset.snapApply;
          if (!await confirmDialog('恢复快照', `恢复快照 "${name}" 将丢失当前所有未保存数据,继续?`, { icon: '📸', confirmText: '恢复', danger: true })) return;
          try {
            await window.api.snapshot.apply(vm._id, name);
            toast('快照已恢复');
          } catch (e) { toast('恢复失败: ' + e.message, 'error'); }
        };
      });
      listEl.querySelectorAll('[data-snap-del]').forEach(b => {
        b.onclick = async () => {
          const name = b.dataset.snapDel;
          if (!await confirmDialog('删除快照', `删除快照 "${name}"?`, { icon: '🗑', confirmText: '删除', danger: true })) return;
          try {
            await window.api.snapshot.delete(vm._id, name);
            toast('快照已删除');
            loadList();
          } catch (e) { toast('删除失败: ' + e.message, 'error'); }
        };
      });
    } catch (e) {
      document.getElementById('snapList').innerHTML = `<div style="color:var(--danger);padding:12px">加载失败: ${escapeHtml(e.message)}</div>`;
    }
  }

  async function createSnap() {
    const name = document.getElementById('snapName').value.trim();
    if (!name) { toast('请输入快照名称', 'warning'); return; }
    try {
      await window.api.snapshot.create(vm._id, name);
      document.getElementById('snapName').value = '';
      toast('快照已创建');
      loadList();
    } catch (e) { toast('创建失败: ' + e.message, 'error'); }
  }

  function close() { overlay.style.display = 'none'; }

  loadList();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
}

window.openSnapshotPanel = openSnapshotPanel;
