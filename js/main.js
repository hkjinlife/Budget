// 앱 시작점: 데이터 불러오기 → 화면 그리기 → 탭·편집·저장·영구 동기화 연결
import { state, boot, onChange, save, saveUI, applyIncoming } from './store.js';
import { render, renderUserSwitch, resetTab, toast, isAppUnlocked } from './views.js';
import * as gd from './gdrive.js';

const saveState = document.getElementById('saveState');
const editBtn = document.getElementById('editBtn');

function paintSaveState() {
  if (gd.drive.busy) {
    saveState.textContent = gd.drive.status;
    saveState.className = 'save-state';
    return;
  }
  if (!isAppUnlocked()) {
    saveState.textContent = '잠금 상태';
    saveState.className = 'save-state';
    return;
  }
  if (state.dirty) {
    saveState.textContent = '저장 안 됨';
    saveState.className = 'save-state dirty';
  } else if (gd.isPermanentMode()) {
    saveState.textContent = gd.drive.authError ? '암호 재확인 필요' : '영구 자동 동기화됨';
    saveState.className = gd.drive.authError ? 'save-state dirty' : 'save-state saved';
  } else if (gd.drive.fileId) {
    saveState.textContent = gd.needsLogin() ? '재동기화 필요' : '구글 드라이브에 저장됨';
    saveState.className = gd.needsLogin() ? 'save-state dirty' : 'save-state saved';
  } else {
    saveState.textContent = state.fileHandle ? '공유 폴더 파일에 저장됨' : '브라우저에 임시 저장됨';
    saveState.className = 'save-state saved';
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

/** 인증 확인이 필요할 때만 위쪽에 동기화 버튼을 보여준다 */
const syncBtn = document.getElementById('syncBtn');
function paintSyncBtn() {
  if (!syncBtn) return;
  const need = isAppUnlocked() && gd.needsLogin();
  syncBtn.hidden = !need;
  if (gd.isPermanentMode()) {
    syncBtn.textContent = '🔐 암호 재확인';
  } else {
    syncBtn.textContent = state.dirty ? '↻ 동기화 (저장할 것 있음)' : '↻ 동기화';
  }
}

async function syncNow() {
  if (gd.isPermanentMode()) {
    state.ui.view = 'settings';
    render();
    toast('설정 탭에서 접속 암호를 다시 확인해 주세요.');
    return;
  }
  const r = await gd.pull({ merge: mergeIncoming, interactive: true });
  if (state.dirty) await gd.push({ merge: mergeIncoming, interactive: true });
  state.dirty = false;
  paintSyncBtn();
  renderUserSwitch();
  render();
  toast(r?.added ? `동기화했습니다. 새 거래 ${r.added}건` : '동기화했습니다.');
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
  editBtn.textContent = on ? '편집 끝내기' : '편집';
  editBtn.classList.toggle('btn-primary', on);
  editBtn.classList.toggle('btn-quiet', !on);
  editBtn.setAttribute('aria-pressed', String(on));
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
  state.ui.edit = false;          // 열 때는 항상 보기 모드
  // 열 때는 각 탭을 처음 화면(이번 달)으로. 가계부 입력 중이었으면 그대로 둔다 (다른 앱에 다녀와 새로 열려도 적던 내용이 남게)
  ['entry', 'dashboard', 'report', 'transactions'].filter((v) => !(v === 'entry' && state.ui.view === 'entry')).forEach(resetTab);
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

  document.getElementById('tabs').addEventListener('click', (e) => {
    const b = e.target.closest('.tab');
    if (!b) return;
    state.ui.view = b.dataset.view;
    state.ui.fromDash = false;
    resetTab(b.dataset.view);       // 탭을 누르면 늘 처음 화면 (가계부는 달력, 나머지는 이번 달)
    saveUI();
    render();
  });

  editBtn.onclick = () => {
    state.ui.edit = !state.ui.edit;
    paintEditBtn();
    render();
    if (state.ui.edit) toast('편집 모드입니다. 내역을 고칠 수 있습니다.');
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

  // 앱으로 돌아올 때 드라이브의 최신 내용을 받아온다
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

  // 오프라인에서도 열리도록 앱 파일을 캐시에 넣어둔다 (http/https일 때만 동작)
  if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !window.__SEED__) {
    navigator.serviceWorker.register('sw.js')
      .catch((err) => console.warn('오프라인 캐시 등록 실패 — 앱 동작에는 지장 없음:', err.message));
  }
}

start().catch((e) => {
  document.getElementById('app').innerHTML =
    `<div class="card"><h2>시작하지 못했습니다</h2><p class="neg">${e.message}</p>
     <p class="muted">설정 → 파일 가져오기로 데이터 파일을 직접 열어보세요.</p></div>`;
  console.error(e);
});
