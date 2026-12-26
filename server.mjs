import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEFAULT_POSTS, DEFAULT_SETTINGS } from './seed-queue.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3820;
const HOST = '127.0.0.1';

const DATA_DIR = path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const PUBLIC_DIR = path.join(__dirname, 'public');
const STATE_PATH = path.join(DATA_DIR, 'state.json');
const STAGING_DIR = '/Users/ovo/Desktop/待发朋友圈素材';

const ALLOWED_MEDIA_ROOTS = [
  '/Users/ovo/Desktop/ANT/aura-moments-kit',
  DATA_DIR,
];

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(PUBLIC_DIR, { recursive: true });
fs.mkdirSync(STAGING_DIR, { recursive: true });

function clearStagingDir() {
  if (!fs.existsSync(STAGING_DIR)) return 0;
  let cleared = 0;
  for (const name of fs.readdirSync(STAGING_DIR)) {
    if (name.startsWith('.')) continue;
    const p = path.join(STAGING_DIR, name);
    try {
      const st = fs.lstatSync(p);
      if (st.isFile() || st.isSymbolicLink()) {
        fs.unlinkSync(p);
        cleared += 1;
      }
    } catch {
      // ignore per-file unlink error
    }
  }
  return cleared;
}

function getStagingFiles() {
  if (!fs.existsSync(STAGING_DIR)) return [];
  return fs.readdirSync(STAGING_DIR).filter((name) => !name.startsWith('.'));
}

function parseTimeStr(timeStr = '20:30') {
  const m = String(timeStr).match(/^(\d{1,2}):(\d{1,2})$/);
  const h = m ? Math.min(23, Math.max(0, Number(m[1]))) : 20;
  const min = m ? Math.min(59, Math.max(0, Number(m[2]))) : 30;
  return { h, min };
}

function computeNextSlot(fromDate, intervalDays, preferredTime, addJitter = true) {
  const { h, min } = parseTimeStr(preferredTime);
  const base = new Date(fromDate.getTime());
  base.setDate(base.getDate() + Math.max(1, Number(intervalDays) || 2));
  base.setHours(h, min, 0, 0);
  if (addJitter) {
    const jitterMin = Math.floor(Math.random() * 21) - 10; // ±10 分钟拟人抖动
    base.setMinutes(base.getMinutes() + jitterMin);
  }
  return base.toISOString();
}

function computeInitialSlot(settings) {
  const { h, min } = parseTimeStr(settings.preferredTime);
  const now = new Date();
  const target = new Date(now.getTime());
  target.setHours(h, min, 0, 0);
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  return target.toISOString();
}

function loadState() {
  if (!fs.existsSync(STATE_PATH)) {
    const initial = {
      settings: { ...DEFAULT_SETTINGS },
      posts: structuredClone(DEFAULT_POSTS),
      history: [],
      lastPublishedAt: null,
      lastPreparedAt: null,
      lastPreparedId: null,
      lastRemindedSlot: null,
      nextScheduledAt: computeInitialSlot(DEFAULT_SETTINGS),
    };
    fs.writeFileSync(STATE_PATH, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
    raw.settings = { ...DEFAULT_SETTINGS, ...(raw.settings || {}) };
    raw.posts = Array.isArray(raw.posts) ? raw.posts : structuredClone(DEFAULT_POSTS);
    raw.history = Array.isArray(raw.history) ? raw.history : [];
    if (!raw.nextScheduledAt) {
      raw.nextScheduledAt = computeInitialSlot(raw.settings);
    }
    return raw;
  } catch {
    const fallback = {
      settings: { ...DEFAULT_SETTINGS },
      posts: structuredClone(DEFAULT_POSTS),
      history: [],
      lastPublishedAt: null,
      lastPreparedAt: null,
      lastPreparedId: null,
      lastRemindedSlot: null,
      nextScheduledAt: computeInitialSlot(DEFAULT_SETTINGS),
    };
    fs.writeFileSync(STATE_PATH, JSON.stringify(fallback, null, 2), 'utf8');
    return fallback;
  }
}

let state = loadState();

function saveState() {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), 'utf8');
}

function isWeChatRunning() {
  try {
    execFileSync('/usr/bin/pgrep', ['-x', 'WeChat'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function getCooldownStatus() {
  if (!state.lastPublishedAt) {
    return { cooldownActive: false, cooldownRemainingHours: 0, hoursSinceLast: null };
  }
  const diffMs = Date.now() - new Date(state.lastPublishedAt).getTime();
  const hoursSince = Math.max(0, diffMs / 3600000);
  const minHours = Number(state.settings.minCooldownHours) || 24;
  const remaining = Math.max(0, minHours - hoursSince);
  return {
    cooldownActive: remaining > 0,
    cooldownRemainingHours: Number(remaining.toFixed(1)),
    hoursSinceLast: Number(hoursSince.toFixed(1)),
  };
}

function buildPublicState() {
  const { h, min } = parseTimeStr(state.settings.preferredTime);
  const interval = Math.max(1, Number(state.settings.intervalDays) || 2);
  let pendingIdx = 0;
  const baseTime = new Date(state.nextScheduledAt || computeInitialSlot(state.settings));

  const enrichedPosts = state.posts.map((p) => {
    let estimatedAt = null;
    if (p.status === 'pending') {
      if (pendingIdx === 0) {
        estimatedAt = baseTime.toISOString();
      } else {
        const dt = new Date(baseTime.getTime());
        dt.setDate(dt.getDate() + pendingIdx * interval);
        dt.setHours(h, min, 0, 0);
        estimatedAt = dt.toISOString();
      }
      pendingIdx += 1;
    }
    let posterPath = null;
    if (p.mediaType === 'video' && p.mediaPath) {
      const stem = path.basename(p.mediaPath, path.extname(p.mediaPath));
      const candidate = path.join(DATA_DIR, 'posters', `${stem}.jpg`);
      if (fs.existsSync(candidate)) posterPath = candidate;
    }
    return {
      ...p,
      posterPath,
      mediaExists: p.mediaPath ? fs.existsSync(p.mediaPath) : false,
      estimatedAt,
    };
  });

  return {
    settings: state.settings,
    posts: enrichedPosts,
    history: state.history.slice(0, 40),
    lastPublishedAt: state.lastPublishedAt,
    lastPreparedAt: state.lastPreparedAt,
    lastPreparedId: state.lastPreparedId,
    nextScheduledAt: state.nextScheduledAt,
    stagingDir: STAGING_DIR,
    stagingFiles: getStagingFiles(),
    wechatRunning: isWeChatRunning(),
    ...getCooldownStatus(),
  };
}

function notifyMac(title, message) {
  const safeTitle = String(title).replace(/"/g, '\\"');
  const safeMsg = String(message).replace(/"/g, '\\"');
  try {
    execFileSync('/usr/bin/osascript', [
      '-e',
      `display notification "${safeMsg}" with title "${safeTitle}" sound name "Glass"`,
    ], { stdio: 'ignore', timeout: 4000 });
  } catch {
    // Ignore notification failure in headless environments
  }
}

function preparePostForWeChat(post) {
  if (!post) throw new Error('未找到对应的发圈内容');
  if (post.mediaPath && !fs.existsSync(post.mediaPath)) {
    throw new Error(`找不到媒体文件：${post.mediaPath}`);
  }

  // 1. Copy concise copywriting to macOS clipboard with UTF-8 locale
  const copyRes = spawnSync('/usr/bin/pbcopy', [], {
    input: post.text,
    encoding: 'utf8',
    env: { ...process.env, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' },
  });
  if (copyRes.status !== 0) {
    throw new Error('写入系统剪贴板失败');
  }

  // 2. Clear previous staged files & copy this post's image/video into Desktop staging folder
  fs.mkdirSync(STAGING_DIR, { recursive: true });
  clearStagingDir();
  let stagedFileName = null;
  if (post.mediaPath) {
    const ext = path.extname(post.mediaPath);
    const safeTitle = String(post.title || post.id).replace(/[\\/:*?"<>|\s]+/g, '_');
    stagedFileName = `${safeTitle}${ext}`;
    fs.copyFileSync(post.mediaPath, path.join(STAGING_DIR, stagedFileName));
  }

  // 3. Bring WeChat to front & try switching to Moments via menu bar
  spawnSync('/usr/bin/open', ['-a', '/Applications/WeChat.app'], { stdio: 'ignore' });
  spawnSync('/usr/bin/osascript', [
    '-e', 'tell application "WeChat" to activate',
    '-e', 'delay 0.25',
    '-e', 'try',
    '-e', 'tell application "System Events" to tell process "WeChat" to click menu item "朋友圈" of menu "窗口" of menu bar 1',
    '-e', 'end try',
  ], { stdio: 'ignore', timeout: 4000 });

  // 4. Send clear notification
  notifyMac(
    'AURA 发圈助手 · 已备好',
    '文案已复制，素材已放入桌面「待发朋友圈素材」文件夹！点微信相机直接选它，Cmd+V 粘贴发表即可。'
  );

  state.lastPreparedAt = new Date().toISOString();
  state.lastPreparedId = post.id;
  saveState();

  return {
    ok: true,
    post,
    stagedFileName,
    stagingDir: STAGING_DIR,
    preparedAt: state.lastPreparedAt,
    wechatRunning: isWeChatRunning(),
  };
}

function markPostPublished(postId) {
  const idx = state.posts.findIndex((p) => p.id === postId);
  if (idx === -1) throw new Error('未找到对应的发圈内容');
  const post = state.posts[idx];
  const now = new Date();
  const nowIso = now.toISOString();

  // Clear Desktop staging folder so old photos/videos are deleted automatically
  const clearedCount = clearStagingDir();

  state.history.unshift({
    id: `hist-${Date.now()}`,
    postId: post.id,
    brand: post.brand,
    title: post.title,
    text: post.text,
    mediaType: post.mediaType,
    mediaPath: post.mediaPath,
    publishedAt: nowIso,
  });
  if (state.history.length > 100) state.history = state.history.slice(0, 100);

  state.lastPublishedAt = nowIso;
  if (state.lastPreparedId === post.id) {
    state.lastPreparedId = null;
  }

  if (state.settings.loopQueue) {
    // Move published item to the tail of pending queue so next brand alternates cleanly
    state.posts.splice(idx, 1);
    post.status = 'pending';
    post.lastPublishedAt = nowIso;
    state.posts.push(post);
  } else {
    post.status = 'published';
    post.lastPublishedAt = nowIso;
  }

  state.nextScheduledAt = computeNextSlot(
    now,
    state.settings.intervalDays,
    state.settings.preferredTime,
    true
  );
  saveState();
  return { state: buildPublicState(), clearedCount };
}

// Background gentle reminder loop (every 30s)
setInterval(() => {
  try {
    if (!state.settings.autopilotEnabled) return;
    const now = new Date();
    const hour = now.getHours();
    const qStart = Number(state.settings.quietStartHour) ?? 23;
    const qEnd = Number(state.settings.quietEndHour) ?? 8;
    if (hour >= qStart || hour < qEnd) return;

    const { cooldownActive } = getCooldownStatus();
    if (cooldownActive) return;

    const scheduledMs = new Date(state.nextScheduledAt).getTime();
    if (Number.isNaN(scheduledMs) || now.getTime() < scheduledMs) return;

    // Only remind once per scheduled slot
    if (state.lastRemindedSlot === state.nextScheduledAt) return;

    const nextPost = state.posts.find((p) => p.status === 'pending');
    if (!nextPost) return;

    state.lastRemindedSlot = state.nextScheduledAt;
    saveState();

    if (state.settings.autoPopupDialog) {
      const snippet = nextPost.text.replace(/\n/g, ' ').slice(0, 46).replace(/"/g, '\\"');
      const res = spawnSync('/usr/bin/osascript', [
        '-e',
        `display dialog "该发一条克制不刷屏的朋友圈了：\\n\\n【${nextPost.brand}】${snippet}..." buttons {"明天再说", "一键备料去发"} default button "一键备料去发" with title "AURA 懒人发圈台"`,
      ], { encoding: 'utf8', timeout: 60000 });
      if (res.stdout && res.stdout.includes('一键备料去发')) {
        preparePostForWeChat(nextPost);
      } else {
        const nextDay = new Date(now.getTime());
        state.nextScheduledAt = computeNextSlot(nextDay, 1, state.settings.preferredTime, true);
        saveState();
      }
    } else {
      notifyMac(
        `AURA 发圈提醒 · ${nextPost.brand}`,
        `排期已到：「${nextPost.title}」待发。打开桌面「AURA 懒人发圈台」点一下即可备好文案与图片。`
      );
    }
  } catch {
    // Keep daemon resilient
  }
}, 30000);

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readJsonBody(req, maxBytes = 35 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('上传文件过大（请控制在 25MB 以内）'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('JSON 格式无效'));
      }
    });
    req.on('error', reject);
  });
}

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
};

function serveMedia(req, res, targetPath) {
  const resolved = path.resolve(targetPath || '');
  const allowed = ALLOWED_MEDIA_ROOTS.some((root) => resolved.startsWith(root + path.sep));
  if (!allowed || !fs.existsSync(resolved)) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const stat = fs.statSync(resolved);
  const ext = path.extname(resolved).toLowerCase();
  const mime = MIME_MAP[ext] || 'application/octet-stream';
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
    const chunksize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunksize,
      'Content-Type': mime,
    });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(resolved, { start, end }).pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': stat.size,
      'Content-Type': mime,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(resolved).pipe(res);
  }
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${HOST}:${PORT}`);
  const pathname = urlObj.pathname;

  try {
    if (req.method === 'GET' && pathname === '/api/state') {
      return sendJson(res, 200, buildPublicState());
    }

    if (req.method === 'PUT' && pathname === '/api/settings') {
      const body = await readJsonBody(req);
      const prevInterval = state.settings.intervalDays;
      const prevTime = state.settings.preferredTime;
      state.settings = {
        ...state.settings,
        autopilotEnabled: body.autopilotEnabled ?? state.settings.autopilotEnabled,
        intervalDays: Math.max(1, Math.min(30, Number(body.intervalDays ?? state.settings.intervalDays))),
        preferredTime: /^\d{1,2}:\d{1,2}$/.test(body.preferredTime || '') ? body.preferredTime : state.settings.preferredTime,
        minCooldownHours: Math.max(1, Math.min(168, Number(body.minCooldownHours ?? state.settings.minCooldownHours))),
        loopQueue: body.loopQueue ?? state.settings.loopQueue,
        autoPopupDialog: body.autoPopupDialog ?? state.settings.autoPopupDialog,
      };
      if (prevInterval !== state.settings.intervalDays || prevTime !== state.settings.preferredTime) {
        if (state.lastPublishedAt) {
          state.nextScheduledAt = computeNextSlot(
            new Date(state.lastPublishedAt),
            state.settings.intervalDays,
            state.settings.preferredTime,
            false
          );
        } else {
          state.nextScheduledAt = computeInitialSlot(state.settings);
        }
      }
      saveState();
      return sendJson(res, 200, buildPublicState());
    }

    if (req.method === 'POST' && pathname === '/api/posts') {
      const body = await readJsonBody(req);
      const text = String(body.text || '').trim();
      if (!text) return sendJson(res, 400, { error: '请填写朋友圈文案' });

      let mediaPath = body.mediaPath || '';
      let mediaType = body.mediaType || 'image';

      if (body.mediaBase64 && body.fileName) {
        const safeName = `${Date.now()}_${path.basename(body.fileName).replace(/[^a-zA-Z0-9._-\u4e00-\u9fa5]/g, '_')}`;
        const dest = path.join(UPLOAD_DIR, safeName);
        const b64 = String(body.mediaBase64).replace(/^data:[^;]+;base64,/, '');
        fs.writeFileSync(dest, Buffer.from(b64, 'base64'));
        mediaPath = dest;
        const ext = path.extname(safeName).toLowerCase();
        mediaType = ['.mp4', '.mov', '.m4v'].includes(ext) ? 'video' : 'image';
      }

      const newPost = {
        id: `post-${Date.now()}`,
        brand: body.brand || 'AURA 香水',
        title: String(body.title || '').trim() || text.split('\n')[0].slice(0, 16),
        text,
        mediaType,
        mediaPath,
        status: 'pending',
        createdAt: new Date().toISOString(),
      };
      state.posts.unshift(newPost); // 新建默认插到队首优先发
      saveState();
      return sendJson(res, 200, { ok: true, post: newPost, state: buildPublicState() });
    }

    if (req.method === 'PUT' && pathname.startsWith('/api/posts/')) {
      const id = decodeURIComponent(pathname.slice('/api/posts/'.length));
      const post = state.posts.find((p) => p.id === id);
      if (!post) return sendJson(res, 404, { error: '条目不存在' });
      const body = await readJsonBody(req);
      if (body.brand) post.brand = body.brand;
      if (body.title !== undefined) post.title = String(body.title).trim() || post.title;
      if (body.text !== undefined) post.text = String(body.text).trim();
      if (body.status && ['pending', 'paused', 'published'].includes(body.status)) {
        post.status = body.status;
      }
      if (body.mediaBase64 && body.fileName) {
        const safeName = `${Date.now()}_${path.basename(body.fileName).replace(/[^a-zA-Z0-9._-\u4e00-\u9fa5]/g, '_')}`;
        const dest = path.join(UPLOAD_DIR, safeName);
        const b64 = String(body.mediaBase64).replace(/^data:[^;]+;base64,/, '');
        fs.writeFileSync(dest, Buffer.from(b64, 'base64'));
        post.mediaPath = dest;
        const ext = path.extname(safeName).toLowerCase();
        post.mediaType = ['.mp4', '.mov', '.m4v'].includes(ext) ? 'video' : 'image';
      }
      saveState();
      return sendJson(res, 200, { ok: true, state: buildPublicState() });
    }

    if (req.method === 'DELETE' && pathname.startsWith('/api/posts/')) {
      const id = decodeURIComponent(pathname.slice('/api/posts/'.length));
      state.posts = state.posts.filter((p) => p.id !== id);
      saveState();
      return sendJson(res, 200, buildPublicState());
    }

    if (req.method === 'POST' && pathname === '/api/posts/reorder') {
      const body = await readJsonBody(req);
      const idx = state.posts.findIndex((p) => p.id === body.id);
      if (idx === -1) return sendJson(res, 404, { error: '条目不存在' });
      const swapIdx = body.direction === 'up' ? idx - 1 : idx + 1;
      if (swapIdx >= 0 && swapIdx < state.posts.length) {
        [state.posts[idx], state.posts[swapIdx]] = [state.posts[swapIdx], state.posts[idx]];
        saveState();
      }
      return sendJson(res, 200, buildPublicState());
    }

    const prepMatch = pathname.match(/^\/api\/posts\/([^/]+)\/prepare$/);
    if (req.method === 'POST' && prepMatch) {
      const id = decodeURIComponent(prepMatch[1]);
      const post = state.posts.find((p) => p.id === id);
      const result = preparePostForWeChat(post);
      return sendJson(res, 200, { ...result, state: buildPublicState() });
    }

    const pubMatch = pathname.match(/^\/api\/posts\/([^/]+)\/mark-published$/);
    if (req.method === 'POST' && pubMatch) {
      const id = decodeURIComponent(pubMatch[1]);
      const { state: nextState, clearedCount } = markPostPublished(id);
      return sendJson(res, 200, { ok: true, clearedCount, state: nextState });
    }

    if (req.method === 'POST' && pathname === '/api/snooze') {
      const base = new Date();
      state.nextScheduledAt = computeNextSlot(base, 1, state.settings.preferredTime, true);
      saveState();
      return sendJson(res, 200, buildPublicState());
    }

    if (req.method === 'POST' && pathname === '/api/test-notify') {
      notifyMac('AURA 懒人发圈台', '通知通道正常：到点时会以温和横幅提醒你，不会打断手头工作。');
      return sendJson(res, 200, { ok: true });
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/media') {
      return serveMedia(req, res, urlObj.searchParams.get('path'));
    }

    // Static files from public/
    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filePath = path.resolve(PUBLIC_DIR, rel);
    if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    sendJson(res, 500, { error: err?.message || '服务器处理异常' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`AURA 懒人发圈台已启动: http://${HOST}:${PORT}`);
});
