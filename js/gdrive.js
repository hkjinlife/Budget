// 구글 드라이브 자동 동기화.
// - 기본(방식 B): Cloudflare Worker + Google 서비스 계정 + 부부 전용 암호 (토큰 1시간 만료 없음, 영구 로그인 유지)
// - 보조(호환): 기존 Google OAuth 파일 선택기 방식 (권한 범위 drive.file)
import { state } from './store.js';
import { CONFIG } from './config.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const LS_WORKER_AUTH = 'budget.worker.auth.v1';
const LS_TOKEN = 'budget.gdrive.token';
const LS_FILE = 'budget.gdrive.file';
export const DEFAULT_FILENAME = '가계부_데이터.json';

export const drive = {
  mode: '',              // 'worker' (영구 암호 방식) | 'oauth' (기존 구글 로그인) | ''
  workerUrl: '',
  passcode: '',
  authError: false,
  token: null,
  tokenExpiry: 0,
  fileId: null,
  fileName: '',
  lastModified: '',      // 드라이브가 알려준 마지막 수정 시각
  status: '연결 안 됨',
  busy: false,
};

const driveListeners = [];
export function onDriveChange(fn) { driveListeners.push(fn); }
function emitDrive(status) {
  if (status) drive.status = status;
  driveListeners.forEach((f) => f());
}

export function isConfigured() {
  return !!(CONFIG.googleClientId && CONFIG.googleApiKey);
}

export function isPermanentMode() {
  return drive.mode === 'worker' && !!drive.workerUrl && !!drive.passcode;
}

function normalizeWorkerUrl(raw) {
  return String(raw || CONFIG.defaultWorkerUrl || '').trim().replace(/\/+$/, '');
}

function buildWorkerEndpointUrl(baseUrl, pathname, params = {}) {
  const clean = normalizeWorkerUrl(baseUrl);
  if (!clean) throw new Error('중계기(Cloudflare Worker) 주소가 설정되지 않았습니다.');
  const u = new URL(`${clean}${pathname}`);
  u.searchParams.set('app', CONFIG.appId || 'budget');
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== false) u.searchParams.set(k, String(v));
  });
  return u.toString();
}

function buildWorkerDriveUrl(baseUrl, { meta = false } = {}) {
  return buildWorkerEndpointUrl(baseUrl, '/drive', meta ? { meta: '1' } : {});
}

/** 캡처 이미지를 전송 전 리사이즈·JPEG 변환하여 용량을 줄이고 EXIF 위치 메타데이터를 제거한다 */
async function compressImageForOcr(file, maxEdge = 1600) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => {
      const el = new Image();
      el.onload = () => res(el);
      el.onerror = () => rej(new Error(`${file.name}: 이미지를 읽지 못했습니다.`));
      el.src = url;
    });
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
    const comma = dataUrl.indexOf(',');
    return {
      name: file.name,
      mimeType: 'image/jpeg',
      dataBase64: comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 자산 캡처 사진들을 암호 인증된 Worker의 AI Vision으로 보내 금액·계좌번호를 읽어온다 (서버 저장 없음) */
export async function ocrAssets(imageFiles) {
  if (!isPermanentMode()) {
    throw new Error('캡처 사진 자동 인식을 쓰려면 먼저 설정 탭에서 부부 암호 영구 동기화를 켜주세요.');
  }
  const images = [];
  for (const f of imageFiles) {
    images.push(await compressImageForOcr(f));
  }
  const r = await fetch(buildWorkerEndpointUrl(drive.workerUrl, '/ocr-assets'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-App-Passcode': drive.passcode,
    },
    body: JSON.stringify({ images }),
  });
  if (r.status === 401) {
    drive.authError = true;
    throw new NeedLogin('접속 암호가 일치하지 않습니다.');
  }
  const json = await r.json().catch(() => null);
  if (!r.ok || !json?.ok) {
    throw new Error(json?.error || `캡처 이미지 판독에 실패했습니다 (${r.status})`);
  }
  return json.items || [];
}

/** 업로드한 원본 엑셀·캡처 파일들을 구글 드라이브 '자료/YYYY.MM' 폴더에 연·월별로 자동 보관한다 */
export async function archiveFiles(ym, files) {
  if (!isPermanentMode() || !files?.length) {
    return { ok: false, skipped: true, reason: '영구 동기화가 연결되지 않아 원본 파일 드라이브 보관은 건너뛰었습니다.' };
  }
  const cleanYm = String(ym || '').trim().replace('-', '.');
  const form = new FormData();
  form.append('ym', cleanYm);
  Array.from(files).forEach((f) => form.append('files', f, f.name));

  const r = await fetch(buildWorkerEndpointUrl(drive.workerUrl, '/archive'), {
    method: 'POST',
    headers: { 'X-App-Passcode': drive.passcode },
    body: form,
  });
  const json = await r.json().catch(() => null);
  if (r.status === 501 && json?.code === 'ARCHIVE_NOT_CONFIGURED') {
    return { ok: false, skipped: true, reason: json.error };
  }
  if (!r.ok || !json?.ok) {
    throw new Error(json?.error || `원본 파일 보관 실패 (${r.status})`);
  }
  return json;
}

function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('ko-KR');
}

/* ---------- 방식 B: 부부 전용 접속 암호로 영구 연결 ---------- */
export async function connectWithPasscode({ workerUrl, passcode, merge }) {
  const cleanUrl = normalizeWorkerUrl(workerUrl);
  const cleanPass = String(passcode || '').trim();
  if (!cleanUrl) throw new Error('중계기(Cloudflare Worker) 주소를 입력해 주세요.');
  if (!cleanPass) throw new Error('부부 전용 접속 암호를 입력해 주세요.');

  drive.busy = true;
  emitDrive('암호 확인 및 데이터 연결 중…');
  try {
    const r = await fetch(buildWorkerDriveUrl(cleanUrl), {
      method: 'GET',
      headers: { 'X-App-Passcode': cleanPass },
    });
    const json = await r.json().catch(() => null);
    if (!r.ok || !json?.ok) {
      throw new Error(json?.error || `연결에 실패했습니다 (${r.status})`);
    }

    drive.mode = 'worker';
    drive.workerUrl = cleanUrl;
    drive.passcode = cleanPass;
    drive.authError = false;
    drive.fileId = `worker:${CONFIG.appId || 'budget'}`;
    drive.fileName = json.fileName || DEFAULT_FILENAME;
    drive.lastModified = json.modifiedTime || '';

    try {
      localStorage.setItem(LS_WORKER_AUTH, JSON.stringify({
        workerUrl: cleanUrl,
        passcode: cleanPass,
        fileName: drive.fileName,
      }));
      // 기존 1시간 만료형 OAuth 흔적 정리
      localStorage.removeItem(LS_TOKEN);
      localStorage.removeItem(LS_FILE);
    } catch { /* 무시 */ }

    let mergeResult = null;
    if (merge && json.data) {
      const wasDirty = state.dirty;
      mergeResult = merge(json.data);
      if (!wasDirty) state.dirty = false;
    }
    const t = fmtTime(drive.lastModified);
    emitDrive(t ? `영구 동기화됨 (${t})` : '영구 자동 동기화됨');
    return { ...json, mergeResult };
  } finally {
    drive.busy = false;
    emitDrive();
  }
}

/* ---------- 보조: 구글 라이브러리 불러오기 & OAuth 로그인 ---------- */
const loading = new Map();
function loadScript(src) {
  if (!loading.has(src)) {
    loading.set(src, new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = res;
      s.onerror = () => {
        loading.delete(src);
        s.remove();
        rej(new Error('구글 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인하세요.'));
      };
      document.head.appendChild(s);
    }));
  }
  return loading.get(src);
}

let tokenClient = null;

async function ensureTokenClient() {
  if (tokenClient) return tokenClient;
  await loadScript('https://accounts.google.com/gsi/client');
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: CONFIG.googleClientId,
    scope: SCOPE,
    callback: () => {},
  });
  return tokenClient;
}

/** 로그인 도구를 미리 불러둔다. 영구 암호 모드면 외부 구글 로그인 스크립트를 불러올 필요가 없어 더 빠르다 */
export function preload() {
  try {
    if (!localStorage.getItem(LS_WORKER_AUTH) && localStorage.getItem(LS_FILE) && isConfigured()) {
      ensureTokenClient().catch(() => { /* 오프라인이면 나중에 */ });
    }
  } catch { /* 무시 */ }
}

/** 저장된 접근 권한이 아직 살아 있는지 (영구 암호 모드는 암호 오류가 없는 한 만료되지 않음) */
export function hasValidToken() {
  if (isPermanentMode()) return !drive.authError;
  if (drive.token && Date.now() < drive.tokenExpiry) return true;
  try {
    const saved = JSON.parse(localStorage.getItem(LS_TOKEN) || 'null');
    if (saved && Date.now() < saved.e) { drive.token = saved.t; drive.tokenExpiry = saved.e; return true; }
  } catch { /* 무시 */ }
  return false;
}

export function needsLogin() {
  if (isPermanentMode()) return !!drive.authError;
  return !!drive.fileId && !hasValidToken();
}

/** 로그인해서 접근 토큰을 받는다. 반드시 버튼을 누른 직후에 불러야 한다(아니면 브라우저가 창을 막는다) */
export async function connect() {
  if (isPermanentMode()) {
    drive.authError = false;
    return drive.passcode;
  }
  if (!isConfigured()) throw new Error('구글 연동 설정이 없습니다. js/config.js를 채워주세요.');
  const client = await ensureTokenClient();
  return new Promise((res, rej) => {
    client.callback = (resp) => {
      if (resp.error) { rej(new Error(resp.error_description || resp.error)); return; }
      drive.mode = 'oauth';
      drive.token = resp.access_token;
      drive.tokenExpiry = Date.now() + (Number(resp.expires_in || 3600) - 60) * 1000;
      try {
        localStorage.setItem(LS_TOKEN, JSON.stringify({ t: drive.token, e: drive.tokenExpiry }));
      } catch { /* 무시 */ }
      try { localStorage.setItem('budget.gdrive.granted', '1'); } catch { /* 무시 */ }
      emitDrive('구글 연결됨');
      res(drive.token);
    };
    client.error_callback = (err) => rej(new Error(err?.type === 'popup_closed'
      ? '로그인 창이 닫혔습니다.' : '로그인 창을 열지 못했습니다. 다시 눌러주세요.'));
    try {
      client.requestAccessToken({ prompt: '' });
    } catch (e) { rej(e); }
  });
}

export class NeedLogin extends Error {
  constructor(msg = '구글 연결이 필요합니다.') { super(msg); this.name = 'NeedLogin'; }
}

async function token({ interactive = true } = {}) {
  if (hasValidToken()) return drive.token;
  if (!interactive) throw new NeedLogin();
  return connect();
}

export function signOut() {
  drive.mode = '';
  drive.workerUrl = '';
  drive.passcode = '';
  drive.authError = false;
  drive.token = null;
  drive.tokenExpiry = 0;
  drive.fileId = null;
  drive.fileName = '';
  drive.lastModified = '';
  try { localStorage.removeItem(LS_WORKER_AUTH); } catch { /* 무시 */ }
  try { localStorage.removeItem(LS_TOKEN); } catch { /* 무시 */ }
  try { localStorage.removeItem(LS_FILE); } catch { /* 무시 */ }
  emitDrive('연결 안 됨');
}

/* ---------- 파일 고르기 / 만들기 (보조 OAuth 방식) ---------- */
const oauthAppId = () => String(CONFIG.googleClientId || '').split('-')[0];

export async function pickFile() {
  const tk = await token();
  await loadScript('https://apis.google.com/js/api.js');
  await new Promise((res) => gapi.load('picker', res));
  return new Promise((res) => {
    const mine = new google.picker.DocsView(google.picker.ViewId.DOCS)
      .setMimeTypes('application/json')
      .setIncludeFolders(true)
      .setSelectFolderEnabled(false);
    const shared = new google.picker.DocsView(google.picker.ViewId.DOCS)
      .setMimeTypes('application/json')
      .setOwnedByMe(false);
    const picker = new google.picker.PickerBuilder()
      .setOAuthToken(tk)
      .setDeveloperKey(CONFIG.googleApiKey)
      .setAppId(oauthAppId())
      .setLocale('ko')
      .addView(mine)
      .addView(shared)
      .setTitle(`${DEFAULT_FILENAME} 고르기`)
      .setCallback((data) => {
        if (data.action === google.picker.Action.PICKED) {
          const doc = data.docs[0];
          setOAuthFile(doc.id, doc.name);
          res({ id: doc.id, name: doc.name });
        } else if (data.action === google.picker.Action.CANCEL) {
          res(null);
        }
      })
      .build();
    picker.setVisible(true);
  });
}

export async function pickFolder() {
  const tk = await token();
  await loadScript('https://apis.google.com/js/api.js');
  await new Promise((res) => gapi.load('picker', res));
  return new Promise((res) => {
    const folders = new google.picker.DocsView(google.picker.ViewId.FOLDERS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(true)
      .setMimeTypes('application/vnd.google-apps.folder');
    const picker = new google.picker.PickerBuilder()
      .setOAuthToken(tk)
      .setDeveloperKey(CONFIG.googleApiKey)
      .setAppId(oauthAppId())
      .setLocale('ko')
      .addView(folders)
      .setTitle('가계부 파일을 둘 폴더 고르기')
      .setCallback((data) => {
        if (data.action === google.picker.Action.PICKED) {
          const f = data.docs[0];
          res({ id: f.id, name: f.name });
        } else if (data.action === google.picker.Action.CANCEL) {
          res(null);
        }
      })
      .build();
    picker.setVisible(true);
  });
}

function setOAuthFile(id, name) {
  drive.mode = 'oauth';
  drive.fileId = id;
  drive.fileName = name;
  try { localStorage.setItem(LS_FILE, JSON.stringify({ id, name })); } catch { /* 무시 */ }
  emitDrive(`파일 연결됨: ${name}`);
}

export function restoreFile() {
  try {
    const w = JSON.parse(localStorage.getItem(LS_WORKER_AUTH) || 'null');
    if (w && w.workerUrl && w.passcode) {
      drive.mode = 'worker';
      drive.workerUrl = normalizeWorkerUrl(w.workerUrl);
      drive.passcode = w.passcode;
      drive.authError = false;
      drive.fileId = `worker:${CONFIG.appId || 'budget'}`;
      drive.fileName = w.fileName || DEFAULT_FILENAME;
      drive.status = '영구 자동 동기화됨';
      return true;
    }
  } catch { /* 무시 */ }

  try {
    const f = JSON.parse(localStorage.getItem(LS_FILE) || 'null');
    if (f && f.id) {
      drive.mode = 'oauth';
      drive.fileId = f.id;
      drive.fileName = f.name || DEFAULT_FILENAME;
      return true;
    }
  } catch { /* 무시 */ }
  return false;
}

export async function createFile(name = DEFAULT_FILENAME, folderId = null) {
  const tk = await token();
  const upload = async (parents) => {
    const metaObj = { name, mimeType: 'application/json', ...(parents ? { parents } : {}) };
    const body = new FormData();
    body.append('metadata', new Blob([JSON.stringify(metaObj)], { type: 'application/json' }));
    body.append('file', new Blob([JSON.stringify(state.data, null, 1)], { type: 'application/json' }));
    return fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime,parents', {
      method: 'POST', headers: { Authorization: `Bearer ${tk}` }, body,
    });
  };
  let r = await upload(folderId ? [folderId] : null);
  let movedToRoot = false;
  if (!r.ok && folderId) {
    r = await upload(null);
    movedToRoot = true;
  }
  if (!r.ok) throw new Error(`파일을 만들지 못했습니다 (${r.status})`);
  const f = await r.json();
  setOAuthFile(f.id, f.name);
  drive.lastModified = f.modifiedTime;
  return { ...f, movedToRoot };
}

/* ---------- 읽기 / 쓰기 ---------- */
async function fetchDriveMeta() {
  if (isPermanentMode()) {
    const r = await fetch(buildWorkerDriveUrl(drive.workerUrl, { meta: true }), {
      headers: { 'X-App-Passcode': drive.passcode },
    });
    if (r.status === 401) {
      drive.authError = true;
      throw new NeedLogin('접속 암호가 변경되었거나 일치하지 않습니다.');
    }
    const json = await r.json().catch(() => null);
    if (!r.ok || !json?.ok) throw new Error(json?.error || `파일 정보를 읽지 못했습니다 (${r.status})`);
    return json;
  }

  const tk = await token();
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${drive.fileId}?fields=modifiedTime,name`, {
    headers: { Authorization: `Bearer ${tk}` },
  });
  if (!r.ok) throw new Error(`파일 정보를 읽지 못했습니다 (${r.status})`);
  return r.json();
}

/** 드라이브 파일을 읽어 지금 데이터와 합친다 */
export async function pull({ merge, interactive = true }) {
  if (!drive.fileId) throw new Error('먼저 데이터를 연결하세요.');

  if (isPermanentMode()) {
    drive.busy = true;
    emitDrive('불러오는 중…');
    try {
      const r = await fetch(buildWorkerDriveUrl(drive.workerUrl), {
        headers: { 'X-App-Passcode': drive.passcode },
      });
      if (r.status === 401) {
        drive.authError = true;
        throw new NeedLogin('접속 암호가 변경되었거나 일치하지 않습니다.');
      }
      const json = await r.json().catch(() => null);
      if (!r.ok || !json?.ok) throw new Error(json?.error || `파일을 읽지 못했습니다 (${r.status})`);
      drive.authError = false;
      drive.lastModified = json.modifiedTime || '';
      drive.fileName = json.fileName || drive.fileName || DEFAULT_FILENAME;
      const wasDirty = state.dirty;
      const result = merge(json.data);
      if (!wasDirty) state.dirty = false;
      const t = fmtTime(drive.lastModified);
      emitDrive(t ? `영구 동기화됨 (${t})` : '영구 자동 동기화됨');
      return result;
    } finally {
      drive.busy = false;
      emitDrive();
    }
  }

  const tk0 = await token({ interactive });
  drive.busy = true; emitDrive('불러오는 중…');
  try {
    const tk = tk0;
    const r = await fetch(`https://www.googleapis.com/drive/v3/files/${drive.fileId}?alt=media`, {
      headers: { Authorization: `Bearer ${tk}` },
    });
    if (r.status === 404) throw new Error('앱이 이 파일을 열 권한이 없습니다 (404). 설정 → 드라이브 파일 고르기로 파일을 다시 골라주세요.');
    if (!r.ok) throw new Error(`파일을 읽지 못했습니다 (${r.status})`);
    const incoming = await r.json();
    const info = await fetchDriveMeta();
    drive.lastModified = info.modifiedTime;
    const result = merge(incoming);
    emitDrive(`불러옴 (${new Date(info.modifiedTime).toLocaleString('ko-KR')})`);
    return result;
  } finally {
    drive.busy = false; emitDrive();
  }
}

/** 지금 데이터를 드라이브에 쓴다. 그 사이 다른 기기가 고쳤으면 먼저 합친다 */
export async function push({ merge, force = false, interactive = true } = {}) {
  if (!drive.fileId) throw new Error('먼저 데이터를 연결하세요.');

  if (isPermanentMode()) {
    drive.busy = true;
    emitDrive('저장 중…');
    try {
      if (!force) {
        const info = drive.lastModified ? await fetchDriveMeta() : null;
        if (!info || (info.modifiedTime && info.modifiedTime !== drive.lastModified)) {
          emitDrive('다른 기기의 변경을 먼저 합치는 중…');
          await pull({ merge, interactive: false });
        }
      }
      const r = await fetch(buildWorkerDriveUrl(drive.workerUrl), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-App-Passcode': drive.passcode,
        },
        body: JSON.stringify({ data: state.data }),
      });
      if (r.status === 401) {
        drive.authError = true;
        throw new NeedLogin('접속 암호가 변경되었거나 일치하지 않습니다.');
      }
      const info = await r.json().catch(() => null);
      if (!r.ok || !info?.ok) throw new Error(info?.error || `저장하지 못했습니다 (${r.status})`);
      drive.authError = false;
      drive.lastModified = info.modifiedTime || '';
      state.dirty = false;
      const t = fmtTime(drive.lastModified);
      emitDrive(t ? `영구 동기화됨 (${t})` : '영구 자동 동기화됨');
      return info;
    } finally {
      drive.busy = false;
      emitDrive();
    }
  }

  const tk = await token({ interactive });
  drive.busy = true; emitDrive('저장 중…');
  try {
    if (!force) {
      const info = drive.lastModified ? await fetchDriveMeta() : null;
      if (!info || info.modifiedTime !== drive.lastModified) {
        emitDrive('다른 기기의 변경을 먼저 합치는 중…');
        await pull({ merge, interactive: false });
      }
    }
    const r = await fetch(`https://www.googleapis.com/upload/drive/v3/files/${drive.fileId}?uploadType=media&fields=modifiedTime`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tk}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(state.data, null, 1),
    });
    if (!r.ok) throw new Error(`저장하지 못했습니다 (${r.status})`);
    const info = await r.json();
    drive.lastModified = info.modifiedTime;
    state.dirty = false;
    emitDrive(`드라이브에 저장됨 (${new Date(info.modifiedTime).toLocaleTimeString('ko-KR')})`);
    return info;
  } finally {
    drive.busy = false; emitDrive();
  }
}

/* ---------- 네이버 증권·업비트 실시간 금융 시세·펀드 기준가 차트 조회 (/market) ---------- */
export async function fetchMarket(params = {}) {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')
  ).toString();
  const wBase = normalizeWorkerUrl(drive.workerUrl);
  const isLocal = typeof location !== 'undefined' && (location.hostname === '127.0.0.1' || location.hostname === 'localhost');
  const candidates = [];
  if (isLocal) candidates.push(`/market?${qs}`);
  if (wBase) candidates.push(`${wBase}/market?${qs}`);

  let lastErr = null;
  for (const url of candidates) {
    try {
      const r = await fetch(url, { cache: 'no-store' });
      const j = await r.json().catch(() => null);
      if (r.ok && j?.ok) return j;
      lastErr = new Error(j?.error || `시세 서버 응답 오류 (${r.status})`);
    } catch (e) {
      lastErr = e;
    }
  }

  // 워커 재배포 전에도 환율·코인은 브라우저 직접 공개 API로 즉시 폴백
  if ((params.action || 'snapshot') === 'snapshot') {
    const [fxR, coinR] = await Promise.allSettled([
      fetch('https://open.er-api.com/v6/latest/USD').then((r) => r.json()),
      fetch('https://api.upbit.com/v1/ticker?markets=KRW-BTC,KRW-XLM').then((r) => r.json()),
    ]);
    const fx = fxR.status === 'fulfilled' && fxR.value?.rates?.KRW
      ? { symbol: 'USDKRW', price: Number(fxR.value.rates.KRW), changePrice: 0, changeRate: 0, source: '글로벌 환율' }
      : null;
    const coins = {};
    if (coinR.status === 'fulfilled' && Array.isArray(coinR.value)) {
      coinR.value.forEach((it) => {
        const sym = String(it.market || '').replace(/^KRW-/, '');
        coins[sym] = {
          symbol: sym,
          price: Number(it.trade_price) || 0,
          changePrice: Number(it.signed_change_price) || 0,
          changeRate: Number(((Number(it.signed_change_rate) || 0) * 100).toFixed(2)),
          source: '업비트 실시간',
        };
      });
    }
    if (fx || Object.keys(coins).length) {
      return { ok: true, fallback: true, fx, coins, funds: {} };
    }
  }
  throw lastErr || new Error('실시간 시세를 불러오지 못했습니다.');
}
