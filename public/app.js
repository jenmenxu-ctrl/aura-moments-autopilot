let state = null;
let activeTab = 'pending';
let selectedId = null;
let pendingUpload = null;
let lastRenderedId = null;

const $ = (id) => document.getElementById(id);

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), 2600);
}

function mediaUrl(p) {
  return `/media?path=${encodeURIComponent(p)}`;
}

function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  const now = new Date();
  const tmr = new Date(now);
  tmr.setDate(tmr.getDate() + 1);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (d.toDateString() === now.toDateString()) return `今天 ${hh}:${mm}`;
  if (d.toDateString() === tmr.toDateString()) return `明天 ${hh}:${mm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`;
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '操作失败');
  return data;
}

function getListItems() {
  if (activeTab === 'history') return state.history || [];
  return (state.posts || []).filter((p) => p.status !== 'published');
}

function renderControls() {
  const s = state.settings;
  $('autopilotToggle').checked = !!s.autopilotEnabled;
  $('intervalSelect').value = String(s.intervalDays || 2);
  $('preferredTimeInput').value = s.preferredTime || '20:30';

  const freqLabel = s.intervalDays === 1 ? '每天' : (s.intervalDays === 7 ? '每周' : `每 ${s.intervalDays} 天`);
  $('scheduleLabel').textContent = s.autopilotEnabled ? `${freqLabel} · ${s.preferredTime}` : '提醒已暂停';
  $('pulseDot').classList.toggle('paused', !s.autopilotEnabled);
  $('nextSlotHint').textContent = s.autopilotEnabled ? `下次：${fmtTime(state.nextScheduledAt)}` : '已暂停';

  const files = state.stagingFiles || [];
  const hasFiles = files.length > 0;
  if (hasFiles) {
    $('dynamicPill').classList.remove('hidden');
    $('pillText').textContent = `桌面「待发朋友圈素材」已放入 ${files[0]}`;
    $('markBtn').textContent = '已发完，清空桌面';
    $('markBtn').classList.add('ready-clear');
  } else {
    $('dynamicPill').classList.add('hidden');
    $('markBtn').textContent = '标为已发并清空';
    $('markBtn').classList.remove('ready-clear');
  }
}

function moveSidebarIndicator() {
  const activeRow = $('postList').querySelector('.row-item.active');
  const ind = $('sidebarIndicator');
  if (!activeRow) {
    ind.style.opacity = '0';
    return;
  }
  ind.style.opacity = '1';
  ind.style.height = `${activeRow.offsetHeight}px`;
  ind.style.transform = `translateY(${activeRow.offsetTop}px)`;
}

function renderList() {
  const listEl = $('postList');
  listEl.innerHTML = '';
  const items = getListItems();

  if (!items.length) {
    listEl.innerHTML = `<div class="empty-side">${activeTab === 'history' ? '还没有已发记录' : '暂无待发条目'}</div>`;
    moveSidebarIndicator();
    return;
  }

  if (!items.some((x) => x.id === selectedId)) {
    selectedId = items[0].id;
  }

  items.forEach((item) => {
    const row = document.createElement('div');
    row.className = `row-item ${item.id === selectedId ? 'active' : ''}`;

    const thumbPath = item.mediaType === 'video' && item.posterPath ? item.posterPath : item.mediaPath;
    const thumbHtml = thumbPath
      ? `<img src="${mediaUrl(thumbPath)}" alt="" />${item.mediaType === 'video' ? '<span class="play-mini">▶</span>' : ''}`
      : '';
    const timeText = activeTab === 'history' ? fmtTime(item.publishedAt) : fmtTime(item.estimatedAt);

    row.innerHTML = `
      <div class="row-thumb">${thumbHtml}</div>
      <div class="row-meta">
        <div class="row-title">${escapeHtml(item.title)}</div>
        <div class="row-sub">${escapeHtml(item.brand)} · ${timeText}</div>
      </div>
    `;

    row.addEventListener('click', () => {
      if (selectedId === item.id) return;
      selectedId = item.id;
      listEl.querySelectorAll('.row-item').forEach((r) => r.classList.remove('active'));
      row.classList.add('active');
      moveSidebarIndicator();
      renderStage(true);
    });

    listEl.appendChild(row);
  });

  requestAnimationFrame(moveSidebarIndicator);
}

function renderStage(animate = false) {
  const items = getListItems();
  const item = items.find((x) => x.id === selectedId) || items[0];
  const grid = $('galleryGrid');

  if (!item) {
    $('pvBrand').textContent = 'AURA';
    $('pvTime').textContent = '—';
    $('pvTitle').textContent = '队列为空';
    $('pvText').textContent = '点击左上角 + 新增一条内容。';
    $('pvMedia').innerHTML = '';
    $('stageActions').classList.add('hidden');
    $('stageTools').classList.add('hidden');
    $('stageFoot').classList.add('hidden');
    $('muteBtn').classList.add('hidden');
    return;
  }

  selectedId = item.id;
  $('pvBrand').textContent = item.brand;
  $('pvTime').textContent = activeTab === 'history' ? `发于 ${fmtTime(item.publishedAt)}` : `预计 ${fmtTime(item.estimatedAt)}`;
  $('pvTitle').textContent = item.title;
  $('pvText').textContent = item.text;

  // Ambient aura shifts subtly between AURA Perfume and AURA 素白医美
  $('ambientAura').classList.toggle('med', item.brand.includes('医美'));

  // Only rebuild media DOM when switching to a different item to keep video playback silky
  if (lastRenderedId !== item.id) {
    lastRenderedId = item.id;
    const box = $('pvMedia');
    box.innerHTML = '';
    $('muteBtn').classList.add('hidden');

    if (item.mediaPath) {
      if (item.mediaType === 'video') {
        const v = document.createElement('video');
        v.src = mediaUrl(item.mediaPath);
        if (item.posterPath) v.poster = mediaUrl(item.posterPath);
        v.autoplay = true;
        v.loop = true;
        v.muted = true;
        v.playsInline = true;
        v.preload = 'auto';
        box.appendChild(v);

        const muteBtn = $('muteBtn');
        muteBtn.textContent = '静音';
        muteBtn.classList.remove('hidden');
        muteBtn.onclick = () => {
          v.muted = !v.muted;
          muteBtn.textContent = v.muted ? '静音' : '有声';
        };
      } else {
        const img = document.createElement('img');
        img.src = mediaUrl(item.mediaPath);
        img.alt = item.title;
        box.appendChild(img);
      }
    }
  }

  if (activeTab === 'history') {
    $('stageActions').classList.add('hidden');
    $('stageTools').classList.add('hidden');
    $('stageFoot').classList.add('hidden');
  } else {
    $('stageActions').classList.remove('hidden');
    $('stageTools').classList.remove('hidden');
    $('stageFoot').classList.remove('hidden');
  }

  if (animate) {
    grid.classList.remove('animate-enter');
    void grid.offsetWidth;
    grid.classList.add('animate-enter');
  }
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderAll(animateStage = false) {
  renderControls();
  renderList();
  renderStage(animateStage);
}

async function refresh() {
  state = await api('/api/state');
  renderAll(false);
}

async function saveSettings(patch) {
  state = await api('/api/settings', { method: 'PUT', body: JSON.stringify(patch) });
  renderAll(false);
}

async function prepareCurrent() {
  const item = getListItems().find((x) => x.id === selectedId);
  if (!item) return;
  if (state.cooldownActive) {
    if (!confirm(`距上次发圈才 ${state.hoursSinceLast} 小时，确定现在还要继续准备这条吗？`)) return;
  }
  const res = await api(`/api/posts/${encodeURIComponent(item.id)}/prepare`, { method: 'POST' });
  state = res.state;
  $('prepareLabel').textContent = '已备好 · 可发';
  setTimeout(() => { $('prepareLabel').textContent = '准备发布'; }, 2200);
  renderAll(false);
  toast('已复制文案，素材已放进桌面「待发朋友圈素材」');
}

async function markPublishedById(id) {
  const res = await api(`/api/posts/${encodeURIComponent(id)}/mark-published`, { method: 'POST' });
  state = res.state;
  lastRenderedId = null;
  selectedId = null;
  renderAll(true);
  toast(`已清空桌面素材，下条顺延至 ${fmtTime(state.nextScheduledAt)}`);
}

function openModal(post = null) {
  pendingUpload = null;
  $('formFile').value = '';
  $('editId').value = post ? post.id : '';
  $('modalTitle').textContent = post ? '编辑朋友圈' : '新增朋友圈';
  $('formBrand').value = post ? post.brand : 'AURA 香水';
  $('formTitle').value = post ? post.title : '';
  $('formText').value = post ? post.text : '';
  $('fileLabel').textContent = post ? '更换图片或视频（不选则保留）' : '选取图片或 MP4 短视频';
  $('modalBg').classList.remove('hidden');
}

// Smooth Apple 3D Parallax Tilt with Specular Sheen
(() => {
  const stage = $('artworkStage');
  const tilt = $('artworkTilt');
  const sheen = $('specularSheen');
  let tx = 0, ty = 0, cx = 0, cy = 0, active = false, raf = 0;

  function loop() {
    cx += (tx - cx) * 0.12;
    cy += (ty - cy) * 0.12;
    if (active || Math.abs(cx) > 0.02 || Math.abs(cy) > 0.02) {
      tilt.style.transform = `rotateX(${cy.toFixed(2)}deg) rotateY(${cx.toFixed(2)}deg) scale(${active ? 1.018 : 1})`;
      raf = requestAnimationFrame(loop);
    } else {
      tilt.style.transform = '';
      tilt.classList.remove('interacting');
      raf = 0;
    }
  }

  stage.addEventListener('mousemove', (e) => {
    const r = stage.getBoundingClientRect();
    const nx = ((e.clientX - r.left) / r.width - 0.5) * 2;
    const ny = ((e.clientY - r.top) / r.height - 0.5) * 2;
    tx = nx * 6.5;
    ty = -ny * 6.5;
    sheen.style.background = `radial-gradient(circle at ${(nx * 35 + 50).toFixed(1)}% ${(ny * 35 + 50).toFixed(1)}%, rgba(255,255,255,0.28), transparent 55%)`;
    if (!active) {
      active = true;
      tilt.classList.add('interacting');
    }
    if (!raf) raf = requestAnimationFrame(loop);
  });

  stage.addEventListener('mouseleave', () => {
    active = false;
    tx = 0;
    ty = 0;
    if (!raf) raf = requestAnimationFrame(loop);
  });
})();

// Segmented Control & Events
$('segTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn) return;
  document.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
  btn.classList.add('active');
  activeTab = btn.dataset.tab;
  $('segThumb').style.transform = activeTab === 'history' ? 'translateX(60px)' : 'translateX(0)';
  lastRenderedId = null;
  selectedId = null;
  renderAll(true);
});

$('scheduleBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  $('schedulePopover').classList.toggle('hidden');
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('.pop-wrap')) $('schedulePopover').classList.add('hidden');
});

$('autopilotToggle').addEventListener('change', (e) => saveSettings({ autopilotEnabled: e.target.checked }));
$('intervalSelect').addEventListener('change', (e) => saveSettings({ intervalDays: Number(e.target.value) }));
$('preferredTimeInput').addEventListener('change', (e) => saveSettings({ preferredTime: e.target.value }));
$('snoozeBtn').addEventListener('click', async () => {
  state = await api('/api/snooze', { method: 'POST' });
  renderAll(false);
  toast('已顺延 1 天');
});

$('prepareBtn').addEventListener('click', () => prepareCurrent().catch((e) => toast(e.message)));
$('markBtn').addEventListener('click', () => {
  if (selectedId) markPublishedById(selectedId).catch((e) => toast(e.message));
});
$('pillClearBtn').addEventListener('click', () => {
  const targetId = state.lastPreparedId || selectedId;
  if (targetId) markPublishedById(targetId).catch((e) => toast(e.message));
});

$('editBtn').addEventListener('click', () => {
  const item = getListItems().find((x) => x.id === selectedId);
  if (item) openModal(item);
});
$('upBtn').addEventListener('click', async () => {
  if (!selectedId) return;
  state = await api('/api/posts/reorder', { method: 'POST', body: JSON.stringify({ id: selectedId, direction: 'up' }) });
  renderAll(false);
});
$('delBtn').addEventListener('click', async () => {
  const item = getListItems().find((x) => x.id === selectedId);
  if (!item || !confirm(`确认删除「${item.title}」？`)) return;
  state = await api(`/api/posts/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
  lastRenderedId = null;
  selectedId = null;
  renderAll(true);
  toast('已删除');
});

$('newPostBtn').addEventListener('click', () => openModal(null));
$('closeModalBtn').addEventListener('click', () => $('modalBg').classList.add('hidden'));
$('cancelBtn').addEventListener('click', () => $('modalBg').classList.add('hidden'));

$('formFile').addEventListener('change', (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  $('fileLabel').textContent = f.name;
  const r = new FileReader();
  r.onload = () => { pendingUpload = { fileName: f.name, mediaBase64: r.result }; };
  r.readAsDataURL(f);
});

$('postForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = $('editId').value;
  const payload = {
    brand: $('formBrand').value,
    title: $('formTitle').value,
    text: $('formText').value,
    ...(pendingUpload || {}),
  };
  try {
    if (id) {
      const res = await api(`/api/posts/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) });
      state = res.state;
      lastRenderedId = null;
      toast('已保存');
    } else {
      const res = await api('/api/posts', { method: 'POST', body: JSON.stringify(payload) });
      state = res.state;
      lastRenderedId = null;
      selectedId = res.post.id;
      toast('已加入队列');
    }
    $('modalBg').classList.add('hidden');
    renderAll(true);
  } catch (err) {
    toast(err.message);
  }
});

refresh().catch((e) => toast(e.message));
setInterval(() => refresh().catch(() => {}), 30000);
