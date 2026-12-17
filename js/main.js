// 앱 시작점: 데이터 불러오기 → 화면 그리기 → 5탭·편집·저장·영구 동기화 연결
import { state, boot, onChange, save, saveUI, applyIncoming } from './store.js';
import { render, renderUserSwitch, resetTab, normalizeView, toast, isAppUnlocked } from './views.js';
import * as gd from './gdrive.js';

const saveState = document.getElementById('saveState');
const statusDot = document.getElementById('statusDot');
const editBtn = document.getElementById('editBtn');

function setDot(kind) {
  if (!statusDot) return;
  statusDot.className = kind ? `status-dot ${kind}` : 'status-dot';
}

function paintSaveState() {
  if (gd.drive.busy) {
    saveState.textContent = gd.drive.status;
    saveState.className = 'save-state';
    setDot('dirty');
    return;
  }
  if (!isAppUnlocked()) {
    saveState.textContent = '잠금 상태';
    saveState.className = 'save-state';
    setDot('locked');
    return;
  }
  if (state.dirty) {
    saveState.textContent = '변경됨 · 자동 저장 대기';
    saveState.className = 'save-state dirty';
    setDot('dirty');
  } else if (gd.isPermanentMode()) {
    const err = gd.drive.authError;
    saveState.textContent = err ? '암호 재확인 필요' : '영구 자동 동기화됨';
    saveState.className = err ? 'save-state dirty' : 'save-state saved';
    setDot(err ? 'dirty' : '');
  } else if (gd.drive.fileId) {
    const need = gd.needsLogin();
    saveState.textContent = need ? '재동기화 필요' : '구글 드라이브 동기화됨';
    saveState.className = need ? 'save-state dirty' : 'save-state saved';
    setDot(need ? 'dirty' : '');
  } else {
    saveState.textContent = state.fileHandle ? '공유 폴더 파일 연결됨' : '이 기기에 저장됨';
    saveState.className = 'save-state saved';
    setDot('');
  }
}

/* ---------- 구글 드라이브 자동 동기화 ---------- */
const mergeIncoming = (incoming) => applyIncoming(incoming, { mode: 'merge' });
let pushTimer = null;

function scheduleDrivePush() {
  if (!gd.drive.fileId || state.ui.autoSync === false || gd.drive.busy) return;
  if (gd.needsLogin()) { paintSyncBtn(); return; }
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    gd.push({ merge: mergeIncoming, interactive: false })
      .then(() => { renderUserSwitch(); render(); })
      .catch((e) => { if (e.name === 'NeedLogin') paintSyncBtn(); else toast(`드라이브 저장 실패: ${e.message}`); });
  }, 3000);
}

const syncBtn = document.getElementById('syncBtn');
function paintSyncBtn() {
  if (!syncBtn) return;
  const need = isAppUnlocked() && gd.needsLogin();
  syncBtn.hidden = !need;
  syncBtn.textContent = gd.isPermanentMode() ? '🔐 암호 확인' : (state.dirty ? '↻ 동기화 (저장 대기)' : '↻ 동기화');
}

async function syncNow() {
  if (gd.isPermanentMode()) {
    state.ui.view = 'manage';
    state.ui.manageSub = 'settings';
    render();
    toast('동기화 설정에서 접속 암호를 다시 확인해 주세요.');
    return;
  }
  const r = await gd.pull({ merge: mergeIncoming, interactive: true });
  if (state.dirty) await gd.push({ merge: mergeIncoming, interactive: true });
  state.dirty = false;
  paintSyncBtn();
  renderUserSwitch();
  render();
  toast(r?.added ? `동기화 완료 · 새 거래 ${r.added}건` : '동기화했습니다.');
}

async function driveStart() {
  if (!gd.drive.fileId) return;
  if (gd.needsLogin()) {
    paintSyncBtn();
    return;
  }
  try {
    const r = await gd.pull({ merge: mergeIncoming, interactive: false });
    if (r?.added) toast(`드라이브에서 새 거래 ${r.added}건을 받았습니다.`);
    state.dirty = false;
    renderUserSwitch();
    render();
  } catch {
    paintSyncBtn();
  }
}

function paintEditBtn() {
  const on = !!state.ui.edit;
  editBtn.textContent = on ? '편집 완료' : '편집';
  editBtn.classList.toggle('is-on', on);
  editBtn.setAttribute('aria-pressed', String(on));
}

function bindNavContainer(containerId, selector) {
  const nav = document.getElementById(containerId);
  if (!nav) return;
  nav.addEventListener('click', (e) => {
    const b = e.target.closest(selector);
    if (!b || !b.dataset.view) return;
    state.ui.view = b.dataset.view;
    state.ui.fromDash = false;
    resetTab(b.dataset.view);
    saveUI();
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
}

async function start() {
  gd.preload();
  gd.restoreFile();

  if (typeof Chart === 'undefined') {
    await new Promise((res) => {
      const t = setInterval(() => { if (typeof Chart !== 'undefined') { clearInterval(t); res(); } }, 50);
      setTimeout(() => { clearInterval(t); res(); }, 4000);
    });
  }
  await boot();
  state.ui.edit = false;
  normalizeView();
  resetTab('spend');
  onChange(paintSaveState);
  onChange(() => { if (state.dirty && !gd.drive.busy) scheduleDrivePush(); });
  gd.onDriveChange(paintSaveState);
  gd.onDriveChange(paintSyncBtn);
  onChange(paintSyncBtn);
  if (syncBtn) syncBtn.onclick = () => syncNow().catch((e) => toast(e.message));
  renderUserSwitch();
  render();
  paintSaveState();
  paintEditBtn();

  bindNavContainer('tabs', '.tab');
  bindNavContainer('bottomTabs', '.bnav-item');

  editBtn.onclick = () => {
    state.ui.edit = !state.ui.edit;
    paintEditBtn();
    render();
    if (state.ui.edit) toast('편집 모드입니다. 값과 내역을 수정할 수 있습니다.');
  };

  document.getElementById('saveBtn').onclick = async () => {
    try {
      if (gd.drive.fileId) {
        clearTimeout(pushTimer);
        await gd.push({ merge: mergeIncoming, interactive: true });
        paintSyncBtn();
        toast('구글 드라이브에 저장했습니다.');
        render();
        return;
      }
      toast(await save());
    } catch (e) { toast(e.message); }
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && gd.drive.fileId && !state.dirty
        && !gd.drive.busy && state.ui.autoSync !== false) {
      if (gd.needsLogin()) { paintSyncBtn(); return; }
      gd.pull({ merge: mergeIncoming, interactive: false })
        .then(() => {
          renderUserSwitch();
          if (!document.activeElement?.matches('input, select, textarea')) render();
        })
        .catch(() => paintSyncBtn());
    }
  });

  window.addEventListener('beforeunload', (e) => {
    if (state.dirty) { e.preventDefault(); e.returnValue = ''; }
  });

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => render());

  driveStart();

  if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !window.__SEED__) {
    navigator.serviceWorker.register('sw.js')
      .catch((err) => console.warn('오프라인 캐시 등록 실패 (앱 동작 지장 없음):', err.message));
  }
}

start().catch((e) => {
  document.getElementById('app').innerHTML =
    `<div class="card"><h2>시작하지 못했습니다</h2><p class="neg">${e.message}</p>
     <p class="muted">업데이트 → 설정에서 데이터 파일을 직접 열어보세요.</p></div>`;
  console.error(e);
});
