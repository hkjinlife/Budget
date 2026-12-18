// 화면 렌더링 (V3 5탭 자산 포트폴리오 & 월간 아카이브 전용 UI)
import { state, touch, markEdited, mergeGifts, removeTransaction, editTransaction, addTransactions, today, canUseFileSystem, connectFile, exportFile, importFile, save, resetData, forgetDevice, lockDevice, addFeedback, updateFeedback, removeFeedback, saveUI, applyIncoming } from './store.js';
import * as M from './model.js';
import { monthlyChart, categoryChart, investChart, loanChart, cardTrendChart, navTrendChart } from './charts.js';
import { parseFile, parseGiftReturn, reconcile, applyInvestFlows, applyMyDataJeonbuk, matchOcrAssetsToState, suggestLinks, commitLinks, autoLinks, DEFAULT_AUTOLINKS } from './importers.js';
import * as gd from './gdrive.js';
import { CONFIG } from './config.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const toast = (msg) => {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 2600);
};

const monthLabel = (mo) => `${Number(mo.slice(5, 7))}월`;
const catOptions = (sel) => M.categories().map((c) =>
  `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
const txAmt = (t) => (t.amount > 0 ? M.won(t.amount, { sign: true }) : M.won(-t.amount));
const TYPES = { expense: '소비', income: '수입', transfer: '계좌이체', investment: '투자', card_payment: '카드대금' };
const editable = () => !!state.ui.edit;
const newFilter = (month = '') => ({ month, from: '', to: '', type: 'expense', q: '', cat: '', major: '', acct: '', accts: null });
const acctShort = (id) => (id ? M.accountName(id).replace(/\s*\(.*\)/, '') : '');
const acctLabel = (k) => (k === '_none' ? '현금·기타' : M.accountName(k));

function thisMonth() {
  const now = today().slice(0, 7);
  const mos = M.months();
  return !mos.length || mos.includes(now) ? now : (mos.filter((m) => m <= now).at(-1) || mos.at(-1));
}

/** 구버전 탭 이름이 저장소에 남아 있어도 새 5탭 구조로 자연스럽게 매핑한다 */
export function normalizeView() {
  const v = state.ui.view;
  if (v === 'dashboard' || v === 'report') { state.ui.view = 'spend'; state.ui.spendSub = 'trend'; }
  else if (v === 'transactions' || v === 'entry') { state.ui.view = 'spend'; state.ui.spendSub = 'archive'; }
  else if (v === 'loan') { state.ui.view = 'loan_ins'; state.ui.loanInsSub = 'loan'; }
  else if (v === 'insurance') { state.ui.view = 'loan_ins'; state.ui.loanInsSub = 'insurance'; }
  else if (v === 'monthly') { state.ui.view = 'manage'; state.ui.manageSub = 'monthly'; }
  else if (v === 'memo') { state.ui.view = 'manage'; state.ui.manageSub = 'memo'; }
  else if (v === 'settings') { state.ui.view = 'manage'; state.ui.manageSub = 'settings'; }
  else if (!['invest', 'spend', 'loan_ins', 'gift', 'manage'].includes(v)) {
    state.ui.view = 'invest';
  }
  state.ui.spendSub ||= 'trend';
  state.ui.loanInsSub ||= 'loan';
  state.ui.manageSub ||= 'monthly';
}

export function resetTab(view) {
  const mo = thisMonth();
  if (view === 'spend') {
    state.ui.month = mo;
    state.ui.reportMonth = mo;
    if (!state.ui.fromDash) state.ui.filter = newFilter(mo);
  }
  if (view === 'manage' && !state.ui.chkMonth) {
    state.ui.chkMonth = today().slice(0, 7);
  }
}

const lockNote = (what) => `<div class="notice" style="margin-bottom:10px">현재 <b>보기 모드</b>입니다. ${what} 수정은 상단 <b>편집</b> 버튼을 누르세요.</div>`;

/** 상용 금융앱 스타일 공통 팝업·바텀시트 모달 헬퍼 */
function openBankModal({ title, subtitle = '', size = '', bodyHtml = '', onMount = null }) {
  const root = document.getElementById('modalRoot') || document.body;
  const box = document.createElement('div');
  box.className = 'modal-backdrop';
  box.innerHTML = `<div class="modal${size ? ` ${size}` : ''}" role="dialog" aria-modal="true">
    <div class="modal-head">
      <div>
        <h2>${esc(title)}</h2>
        ${subtitle ? `<div class="modal-sub">${esc(subtitle)}</div>` : ''}
      </div>
      <button type="button" class="btn btn-quiet" data-bm-close aria-label="닫기" style="padding:4px 10px;font-size:16px">✕</button>
    </div>
    <div class="modal-body">${bodyHtml}</div>
  </div>`;
  root.appendChild(box);
  const close = () => {
    document.removeEventListener('keydown', onKey);
    box.remove();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  box.addEventListener('click', (e) => { if (e.target === box) close(); });
  box.querySelectorAll('[data-bm-close]').forEach((b) => { b.onclick = close; });
  const api = { box, close, q: (sel) => box.querySelector(sel), qa: (sel) => box.querySelectorAll(sel) };
  if (onMount) onMount(api);
  return api;
}

/* ================= 잠금 해제 · 첫 시작 게이트 ================= */
export function welcome() {
  const defUrl = CONFIG.defaultWorkerUrl || '';
  return `
  <div class="card lock-gate">
    <div style="text-align:center;margin-bottom:18px">
      <div style="font-size:38px;line-height:1;margin-bottom:10px">🔒</div>
      <h2 style="font-size:18px;margin-bottom:6px">자산관리 앱 잠금 해제</h2>
      <div class="muted">부부 전용 접속 암호를 한 번 입력하면 이후 로그인이 풀리지 않습니다.</div>
    </div>

    <form id="gatePassForm">
      <label class="field">부부 전용 접속 암호
        <input type="password" id="gatePassInput" placeholder="설정한 접속 암호 입력" autocomplete="current-password">
      </label>
      <button type="submit" class="btn btn-primary" style="width:100%;padding:12px" id="gateUnlockBtn">
        잠금 해제 (영구 자동 동기화)
      </button>
    </form>

    <details class="more" style="margin-top:14px">
      <summary class="muted">중계 주소 확인 · 다른 연결 방식</summary>
      <div style="padding-top:10px;display:flex;flex-direction:column;gap:8px">
        <label class="field" style="margin:0">중계기(Cloudflare Worker) 주소
          <input type="url" id="gateWorkerUrl" value="${esc(defUrl)}" placeholder="https://...workers.dev">
        </label>
        ${gd.isConfigured() ? '<button type="button" class="btn" id="setupDrive">기존 구글 계정 로그인 (파일 직접 선택)</button>' : ''}
        ${canUseFileSystem ? '<button type="button" class="btn" id="gateLocalBtn">맥 공유 폴더 JSON 파일 연결</button>' : ''}
        <label class="btn" style="text-align:center">데이터 JSON 파일 불러오기
          <input type="file" id="welcomeImport" accept=".json,application/json" hidden>
        </label>
      </div>
    </details>

    <details class="more" style="margin-top:8px">
      <summary class="muted">처음 만드는 경우 (빈 데이터로 시작)</summary>
      <div style="margin-top:10px">
        <div class="row-2">
          <label class="field">첫 번째 사용자 이름
            <input id="setupName1" placeholder="예: 남편"></label>
          <label class="field">두 번째 사용자 이름
            <input id="setupName2" placeholder="없으면 비워두세요"></label>
        </div>
        <button type="button" class="btn" style="width:100%" id="setupEmpty">이 이름으로 새로 시작</button>
      </div>
    </details>
  </div>`;
}

function mountWelcome() {
  const g = (id) => document.getElementById(id);
  const doImport = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const r = await importFile(file);
      state.data.onboarded = true;
      touch();
      state.ui.view = 'invest';
      toast(`${r.total}건 불러왔습니다.`);
      renderUserSwitch();
      render();
    } catch (err) { toast(err.message); }
  };
  if (g('welcomeImport')) g('welcomeImport').onchange = doImport;

  if (g('gatePassForm')) {
    g('gatePassForm').onsubmit = async (e) => {
      e.preventDefault();
      const pass = g('gatePassInput').value.trim();
      const wUrl = g('gateWorkerUrl')?.value?.trim() || CONFIG.defaultWorkerUrl || '';
      const btn = g('gateUnlockBtn');
      if (!pass) { toast('접속 암호를 입력해 주세요.'); return; }
      btn.disabled = true;
      btn.textContent = '연결 중…';
      try {
        await gd.connectWithPasscode({
          workerUrl: wUrl,
          passcode: pass,
          merge: (inc) => applyIncoming(inc, { mode: 'merge' }),
        });
        state.data.onboarded = true;
        try { localStorage.setItem('budget.data.v1', JSON.stringify(state.data)); } catch { /* 무시 */ }
        state.ui.view = 'invest';
        renderUserSwitch();
        render();
        toast('영구 자동 동기화가 연결되었습니다.');
      } catch (err) {
        toast(err.message);
        btn.disabled = false;
        btn.textContent = '잠금 해제 (영구 자동 동기화)';
      }
    };
  }

  if (g('gateLocalBtn')) {
    g('gateLocalBtn').onclick = async () => {
      try {
        const name = await connectFile({ create: false });
        state.data.onboarded = true;
        state.ui.view = 'invest';
        renderUserSwitch();
        render();
        toast(`${name} 연결됨`);
      } catch (e) { toast(e.message); }
    };
  }

  if (g('setupEmpty')) {
    g('setupEmpty').onclick = () => {
      const n1 = g('setupName1').value.trim();
      const n2 = g('setupName2').value.trim();
      if (!n1) { toast('첫 번째 사용자 이름을 넣어주세요.'); return; }
      state.data.users = [{ id: 'user1', name: n1 }];
      if (n2) state.data.users.push({ id: 'user2', name: n2 });
      state.data.onboarded = true;
      state.ui.view = 'invest';
      touch();
      renderUserSwitch();
      toast('시작합니다. 업데이트 탭에서 데이터를 올릴 수 있습니다.');
      render();
    };
  }

  if (g('setupDrive')) {
    g('setupDrive').onclick = async () => {
      try {
        toast('구글 로그인 창이 열립니다…');
        await gd.connect();
        const f = await gd.pickFile();
        if (!f) { toast('파일을 고르지 않았습니다.'); return; }
        const r = await gd.pull({ merge: (incoming) => applyIncoming(incoming, { mode: 'merge' }) });
        state.data.onboarded = true;
        state.ui.view = 'invest';
        toast(`${f.name}에서 ${r.total || 0}건 받았습니다.`);
        renderUserSwitch();
        render();
      } catch (e) { toast(e.message); }
    };
  }
}

/* ================= 1탭: 자산·펀드 (첫 화면) ================= */
function myOtherAssets() {
  return (state.data.otherAssets || []).map((a, i) => {
    const share = M.shareOf(a);
    return { a, i, share, value: Math.round((Number(a.value) || 0) * share), principal: Math.round((Number(a.principal) || 0) * share) };
  }).filter((o) => o.share > 0);
}
const shareText = (share) => `공동 ${Math.round(share * 100)}%`;

const otherKind = (name) => (/청약/.test(name) ? '청약' : /연금/.test(name) ? '연금'
  : /주식|증권/.test(name) ? '주식'
  : /보험|변액/.test(name) ? '보험' : /아파트|부동산|주택|오피스텔|토지/.test(name) ? '부동산' : '기타');

function assetSummary() {
  const s = M.investSummary();
  const withRate = (o) => ({ ...o, profit: o.value - o.principal, rate: o.principal > 0 ? (o.value - o.principal) / o.principal : null });
  const short = (name) => String(name || '').replace(/\s*\(.*?\)\s*/g, ' ').trim();
  const items = [];
  if (s.groups.jeonbuk) items.push({ key: 'jeonbuk', label: M.groupLabel('jeonbuk'), ...s.groups.jeonbuk });
  if (s.fund) items.push({ key: 'jb_fund', label: '└ 펀드', chart: '펀드', ...s.fund });
  if (s.fx) items.push({ key: 'jb_fx', label: '└ 외화예금', chart: '외화예금', ...s.fx });
  Object.entries(s.groups).forEach(([k, g]) => {
    if (k === 'jeonbuk') return;
    const name = M.groupLabel(k);
    items.push({ key: k, label: name, chart: short(name), ...g });
  });
  const others = myOtherAssets();
  others.forEach(({ a, i, share, value, principal }) => {
    items.push({
      key: `other_${a.name}`,
      otherIdx: i,
      label: a.name + (share < 1 ? ` (${shareText(share)})` : ''),
      chart: short(a.name),
      kind: otherKind(a.name),
      ...withRate({ value, principal: principal || value }),
      noPrincipal: !principal,
    });
  });
  const total = withRate({
    value: s.total.value + others.reduce((t, o) => t + o.value, 0),
    principal: s.total.principal + others.reduce((t, o) => t + (o.principal || o.value), 0),
  });
  const homes = others.filter((o) => otherKind(o.a.name) === '부동산');
  const homeSummary = homes.length ? withRate({
    value: homes.reduce((t, o) => t + o.value, 0),
    principal: homes.reduce((t, o) => t + (o.principal || o.value), 0),
  }) : null;
  const invested = homes.length ? withRate({
    value: total.value - homeSummary.value,
    principal: total.principal - homeSummary.principal,
  }) : null;
  return { s, items, total, invested, homeSummary };
}

function usdOf(h) {
  const m = (h.name || '').match(/([\d,.]+)\s*USD/);
  return m ? Number(m[1].replace(/,/g, '')) : null;
}

function fxRateText(usd, krw, principal) {
  if (!usd || !krw) return '달러와 원화 잔액을 입력해 주세요';
  const bank = krw / usd;
  let txt = `환산 환율 ${bank.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}원`;
  if (principal) {
    const avg = principal / usd;
    const diff = krw - principal;
    txt += ` · 평균 매입 ${avg.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}원`
      + ` · 환차 ${diff >= 0 ? '+' : ''}${Math.round(diff).toLocaleString('ko-KR')}원`;
  }
  return txt;
}

export function invest() {
  const { s, items, total, invested, homeSummary } = assetSummary();
  const loanSum = M.loanSummary();
  const netWorth = total.value - loanSum.balance;
  const fin = invested || total;
  const inv = state.data.investment || { holdings: [], flows: [] };
  const who = state.ui.user === 'all' ? null : M.userName(state.ui.user);

  const gainHtml = (o) => `<div class="sub gain ${o.profit >= 0 ? 'pos' : 'neg'}"><span>${o.profit >= 0 ? '수익' : '손실'} ${M.won(o.profit, { sign: true })}</span>${
    o.rate && o.profit ? ` <span>(${o.rate > 0 ? '+' : ''}${M.pct(o.rate)})</span>` : ''}</div>`;

  const fmtDec = (n, d = 2) => Number(n || 0).toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmtInt = (n) => Math.round(Number(n) || 0).toLocaleString('ko-KR');
  const mkt = state.market?.data || null;

  const tile = (label, o, cls = '') => {
    const singleH = (inv.holdings || []).filter((x) => (x.group || 'jeonbuk') === o.key);
    const hObj = singleH.length === 1 ? singleH[0] : null;
    const hIdx = hObj ? (inv.holdings || []).indexOf(hObj) : -1;
    const lm = hObj ? M.holdingLiveMetrics(hObj, mkt) : null;
    const linkUrl = hObj ? M.naverMarketUrl(hObj) : '';
    const shortLbl = M.shortAssetTitle(label);
    const titleHtml = linkUrl
      ? `<a class="fund-link" href="${esc(linkUrl)}" target="_blank" rel="noopener noreferrer" title="${esc(label)}">${esc(shortLbl)} <span class="ext-ico">↗</span></a>`
      : esc(shortLbl);
    const rateTxt = o.rate != null && o.principal > 0 ? `${o.rate > 0 ? '+' : ''}${M.pct(o.rate)}` : '';
    let liveSub = '';
    if (lm?.live && lm.kind === 'crypto') {
      const chgCls = lm.changeRate > 0 ? 'pos' : lm.changeRate < 0 ? 'neg' : '';
      const chgSign = lm.changeRate > 0 ? '+' : '';
      const prTxt = lm.price >= 10000 ? fmtInt(lm.price) : fmtDec(lm.price, lm.price < 1000 ? 1 : 0);
      liveSub = `<div class="sub" style="margin-top:5px">현재가 <b>${prTxt}원</b> <span class="${chgCls}">(${chgSign}${lm.changeRate}%)</span>${
        lm.qty > 0 && Math.abs(lm.liveVal - lm.savedVal) >= 1000 ? ` · 실시간 <b>${M.eokMan(lm.liveVal)}</b>` : ''}</div>`;
    }
    return `<div class="tile tap ${cls}" data-open-asset="${esc(o.key)}" style="padding:15px 17px" role="button" tabindex="0">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
        <div class="label" style="font-size:14px;font-weight:750;color:var(--text-primary)">${titleHtml}</div>
        ${rateTxt ? `<span class="fund-rate-hero ${o.profit >= 0 ? 'pos' : 'neg'}" style="font-size:17.5px">${rateTxt}</span>` : '<span class="bank-chev">›</span>'}
      </div>
      <div class="value" style="font-size:22.5px;margin-top:6px" title="${esc(M.won(o.value))}">${M.eokMan(o.value)}</div>
      ${o.noPrincipal ? '<div class="sub muted">원금 기록 없음 · 눌러서 상세 보기</div>'
      : o.principal > 0 ? `<div class="sub" style="margin-top:4px"><span class="${o.profit >= 0 ? 'pos' : 'neg'}" style="font-weight:700">${M.eokMan(o.profit, { sign: true })}</span> · 원금 ${M.eokMan(o.principal)}</div>`
      : `<div class="sub gain ${o.profit >= 0 ? 'pos' : 'neg'}">실현 손익 ${M.eokMan(o.profit, { sign: true })}</div>`}
      ${liveSub}
      ${lm?.kind === 'crypto' && hIdx >= 0 ? `<div style="margin-top:8px"><button type="button" class="chip tap-chip" data-trend-hold="${hIdx}">📈 시세 추세</button></div>` : ''}
    </div>`;
  };

  // 전북은행 포트폴리오 집중 보드
  const jbShare = M.groupShare('jeonbuk');
  const jbGroup = s.groups.jeonbuk;
  const jbHoldings = jbShare > 0 ? (inv.holdings || []).filter((h) => (h.group || 'jeonbuk') === 'jeonbuk') : [];
  const jbTotalVal = jbHoldings.reduce((acc, h) => acc + Math.round((Number(h.value) || 0) * jbShare), 0);

  // 실시간 시세가 저장된 평가금액과 차이가 있는 항목 목록
  const liveDiffCount = mkt ? (inv.holdings || []).filter((h) => {
    const lm = M.holdingLiveMetrics(h, mkt);
    return lm?.live && lm.liveVal > 0 && Math.abs(lm.liveVal - lm.savedVal) >= 100;
  }).length : 0;

  let jbSpotlightHtml = '';
  if (jbGroup && jbHoldings.length) {
    const jbCards = jbHoldings.map((h) => {
      const origIdx = (inv.holdings || []).indexOf(h);
      const val = Math.round((Number(h.value) || 0) * jbShare);
      const weight = jbTotalVal > 0 ? Math.min(100, (val / jbTotalVal) * 100) : 0;
      const lm = M.holdingLiveMetrics(h, mkt);
      const navUrl = M.naverMarketUrl(h);
      const shortName = M.shortAssetTitle(h.name);
      const fullTip = [h.name, h.account].filter(Boolean).join(' · ');
      const nameHtml = navUrl
        ? `<a class="fund-link" href="${esc(navUrl)}" target="_blank" rel="noopener noreferrer" title="${esc(fullTip)} (클릭 시 네이버 증권)">${esc(shortName)} <span class="ext-ico">↗</span></a>`
        : `<span title="${esc(fullTip)}">${esc(shortName)}</span>`;

      const canDca = h.kind === 'fund' && h.appPrincipal && val > 0;
      const canTrend = (h.kind === 'fund' && M.resolveFundCode(h)) || h.kind === 'fx';
      const needLink = h.kind === 'fund' && !M.resolveFundCode(h);

      let rightBadge = `<span class="chip">비중 ${weight.toFixed(0)}%</span>`;
      let subLine = '';
      let quoteBar = '';
      let progressPct = weight;

      if (h.kind === 'fund' && h.appPrincipal) {
        const prin = Math.round(Number(h.appPrincipal) * jbShare);
        const pf = val - prin;
        const rt = prin > 0 ? pf / prin : 0;
        rightBadge = `<div>
          <div class="fund-rate-hero ${pf >= 0 ? 'pos' : 'neg'}">${rt >= 0 ? '+' : ''}${M.pct(rt)}</div>
          <div class="muted" style="text-align:right;font-size:11px;margin-top:2px">비중 ${weight.toFixed(0)}%</div>
        </div>`;
        subLine = `<span class="${pf >= 0 ? 'pos' : 'neg'}" style="font-weight:750">${M.eokMan(pf, { sign: true })}</span><span>· 원금 ${M.eokMan(prin)}</span>`;
        if (lm?.live) {
          const cCls = lm.changeRate > 0 ? 'pos' : lm.changeRate < 0 ? 'neg' : '';
          const arrow = lm.changeRate > 0 ? '▲' : lm.changeRate < 0 ? '▼' : '';
          progressPct = lm.myAvgNav > 0 ? Math.min(100, (lm.basePrice / lm.myAvgNav) * 100) : weight;
          quoteBar = `<div class="live-quote-line">
            <span>현재 <b>${fmtInt(lm.basePrice)}원</b> <span class="${cCls}">(${arrow}${Math.abs(lm.changeRate).toFixed(1)}%)</span></span>
            ${lm.myAvgNav ? `<span class="muted">내 평단 <b>${fmtInt(lm.myAvgNav)}원</b></span>` : ''}
          </div>`;
        }
      } else if (h.kind === 'fx' && s.fx) {
        const usd = h.usd ?? usdOf(h);
        const pf = s.fx.profit;
        const rt = s.fx.rate || 0;
        rightBadge = `<div>
          <div class="fund-rate-hero ${pf >= 0 ? 'pos' : 'neg'}">${rt >= 0 ? '+' : ''}${M.pct(rt)}</div>
          <div class="muted" style="text-align:right;font-size:11px;margin-top:2px">외화예금</div>
        </div>`;
        subLine = `<span class="${pf >= 0 ? 'pos' : 'neg'}" style="font-weight:750">환차 ${M.eokMan(pf, { sign: true })}</span>${usd ? `<span>· ${usd.toLocaleString('en-US', { maximumFractionDigits: 0 })} USD</span>` : ''}`;
        if (lm?.live) {
          const cCls = lm.changeRate > 0 ? 'pos' : lm.changeRate < 0 ? 'neg' : '';
          const arrow = lm.changeRate > 0 ? '▲' : lm.changeRate < 0 ? '▼' : '';
          quoteBar = `<div class="live-quote-line">
            <span>실시간 <b>${fmtDec(lm.rate, 1)}원</b> <span class="${cCls}">(${arrow}${Math.abs(lm.changeRate)}%)</span></span>
            <span class="muted">환산 <b>${M.eokMan(lm.liveVal)}</b></span>
          </div>`;
        }
      } else {
        rightBadge = '<span class="chip">대기 현금</span>';
        subLine = `<span>${M.won(val)} · 즉시 매수 가능 예수금</span>`;
      }

      let btnRowHtml = '';
      if (canTrend && canDca) {
        btnRowHtml = `<div class="fund-btn-pair">
          <button type="button" data-trend-hold="${origIdx}">📈 추세 그래프</button>
          <button type="button" data-dca-jump="hold_${origIdx}">🧮 물타기</button>
        </div>`;
      } else if (canTrend) {
        btnRowHtml = `<div class="fund-btn-pair single">
          <button type="button" data-trend-hold="${origIdx}">📈 환율 추세 그래프</button>
        </div>`;
      } else if (needLink) {
        btnRowHtml = `<div class="fund-btn-pair single">
          <button type="button" data-link-fund="${origIdx}">🔍 네이버 펀드 연결</button>
        </div>`;
      }

      return `<div class="fund-card">
        <div>
          <div class="fund-top">
            <div class="fund-name">${nameHtml}</div>
            ${rightBadge}
          </div>
          <div class="fund-val-big" style="margin-top:8px" title="정확한 금액: ${esc(M.won(val))}">${M.eokMan(val)}</div>
          <div class="fund-sub-line">${subLine}</div>
        </div>
        <div>
          ${quoteBar}
          <div class="mini-bar" style="margin-top:8px"><i style="width:${progressPct.toFixed(1)}%"></i></div>
          ${btnRowHtml ? `<div style="margin-top:9px">${btnRowHtml}</div>` : ''}
        </div>
      </div>`;
    }).join('');

    const mktBusy = !!state.market?.loading;
    const mktNote = mktBusy ? '시세 조회 중…'
      : mkt ? `네이버·하나은행 연동${mkt.fx ? ` ($1=${fmtDec(mkt.fx.price, 1)}원)` : ''}`
      : (state.market?.error ? '시세 연결 대기' : '');

    jbSpotlightHtml = `
    <div class="card">
      <div class="card-head" style="align-items:flex-start;margin-bottom:10px">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <h2 style="font-size:17.5px;margin:0">전북은행 포트폴리오</h2>
            ${mktNote ? `<span class="chip">${esc(mktNote)}</span>` : ''}
          </div>
          <div class="jb-headline">
            <b class="big" title="${esc(M.won(jbGroup.value))}">${M.eokMan(jbGroup.value)}</b>
            <span class="${jbGroup.profit >= 0 ? 'pos' : 'neg'}" style="font-weight:800">${M.eokMan(jbGroup.profit, { sign: true })} (${jbGroup.rate >= 0 ? '+' : ''}${M.pct(jbGroup.rate)})</span>
            <span class="muted">· 순투입 원금 ${M.eokMan(jbGroup.principal)} (기준일 ${esc(inv.valuationDate || '-')})</span>
          </div>
        </div>
        <div class="btn-row">
          <button type="button" class="btn" id="btnRefreshMarket" style="font-size:12.5px;padding:6px 11px" ${mktBusy ? 'disabled' : ''}>↻ 시세</button>
          ${liveDiffCount ? `<button type="button" class="btn btn-primary" id="btnApplyLiveMarket" style="font-size:12.5px;padding:6px 12px">시세 반영 (${liveDiffCount})</button>` : ''}
          ${editable() ? '<button type="button" class="btn btn-quiet" id="btnSearchFundAny" style="font-size:12.5px;padding:6px 10px">🔍 펀드 연결</button>' : ''}
          <button type="button" class="btn btn-quiet" id="gotoMonthlyFromInvest" style="font-size:12.5px;padding:6px 10px">업데이트 ›</button>
        </div>
      </div>
      <div class="fund-grid">${jbCards}</div>
    </div>`;
  }

  const secondaryItems = jbSpotlightHtml
    ? items.filter((o) => !['jeonbuk', 'jb_fund', 'jb_fx'].includes(o.key))
    : items;
  const activeSecondary = secondaryItems.filter((o) => !o.soldOut && o.value > 0);
  const soldSecondary = secondaryItems.filter((o) => o.soldOut || o.value <= 0);

  const soldStripHtml = soldSecondary.map((o) => {
    const singleH = (inv.holdings || []).filter((x) => (x.group || 'jeonbuk') === o.key);
    const hObj = singleH.length === 1 ? singleH[0] : null;
    const hIdx = hObj ? (inv.holdings || []).indexOf(hObj) : -1;
    const lm = hObj ? M.holdingLiveMetrics(hObj, mkt) : null;
    const prTxt = lm?.live && lm.price ? ` · 참고 현재가 1 ${esc(lm.symbol)} ${fmtInt(lm.price)}원 (${lm.changeRate > 0 ? '+' : ''}${lm.changeRate}%)` : '';
    return `<div class="sold-strip">
      <div>
        <span class="badge badge-muted" style="margin-right:6px">전량 매도</span>
        <b>${esc(o.label)}</b> · 누적 투입 ${M.eokMan(o.inflow)} 대비 실현 손익 <b class="${o.profit >= 0 ? 'pos' : 'neg'}">${M.eokMan(o.profit, { sign: true })} (${o.rate >= 0 ? '+' : ''}${M.pct(o.rate)})</b>${prTxt}
      </div>
      ${hIdx >= 0 && lm?.kind === 'crypto' ? `<button type="button" class="chip tap-chip" data-trend-hold="${hIdx}">📈 시세 추세</button>` : ''}
    </div>`;
  }).join('');

  const totalLedgerCount = (inv.holdings?.length || 0) + (state.data.otherAssets?.length || 0);
  const totalFlowCount = (inv.flows || []).filter((f) => M.groupShare(f.group)).length;

  return `
  ${who ? `<div class="notice" style="margin-bottom:12px"><b>${esc(who)}</b> 지분 기준입니다. 공동명의 자산은 지분 비율만큼 계산됩니다.
    ${M.hasUnownedAssets() ? '소유자 미지정 자산은 전체 금액으로 표시됩니다.' : ''}</div>` : ''}
  ${editable() ? `<div class="notice" style="margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
    <span><b>편집 모드</b> · 개별 자산 카드를 누르거나 정밀 원장을 열어 평가금액·원금·항목을 수정할 수 있습니다.</span>
    <button type="button" class="btn btn-primary" id="btnQuickOpenLedger" style="font-size:12px;padding:5px 11px">📋 정밀 원장 편집 열기</button>
  </div>` : ''}

  <section class="wealth-hero">
    <div class="wh-main">
      <div class="wh-kicker">${who ? `${esc(who)} 순자산` : '부부 통합 순자산'}</div>
      <div class="wh-val" title="정확한 순자산: ${esc(M.won(netWorth))}">${M.eokMan(netWorth)}</div>
      <div class="wh-sub">총자산 ${M.eokMan(total.value)} − 총대출 ${M.eokMan(loanSum.balance)}</div>
    </div>
    <div class="wh-box">
      <div class="wh-box-top">
        <div class="wh-kicker">금융·투자 자산</div>
        <span class="wh-rate-badge ${fin.profit >= 0 ? 'up' : 'dn'}">${fin.rate ? `${fin.rate >= 0 ? '+' : ''}${M.pct(fin.rate)}` : '0.0%'}</span>
      </div>
      <div class="wh-num" title="${esc(M.won(fin.value))}">${M.eokMan(fin.value)}</div>
      <div class="wh-exact">원금 대비 ${M.eokMan(fin.profit, { sign: true })} (${M.won(fin.value)})</div>
    </div>
    <div class="wh-box">
      ${homeSummary ? `
        <div class="wh-box-top">
          <div class="wh-kicker">부동산 자산${who ? ' (지분)' : ''}</div>
          <span class="wh-rate-badge ${homeSummary.profit >= 0 ? 'up' : 'dn'}">${homeSummary.rate ? `${homeSummary.rate >= 0 ? '+' : ''}${M.pct(homeSummary.rate)}` : '0.0%'}</span>
        </div>
        <div class="wh-num" title="${esc(M.won(homeSummary.value))}">${M.eokMan(homeSummary.value)}</div>
        <div class="wh-exact">매입가 대비 ${M.eokMan(homeSummary.profit, { sign: true })} (매입 ${M.eokMan(homeSummary.principal)})</div>
      ` : `
        <div class="wh-kicker">총 투입 원금 합계</div>
        <div class="wh-num">${M.eokMan(total.principal)}</div>
        <div class="wh-exact">누적 손익 ${M.eokMan(total.profit, { sign: true })}</div>
      `}
    </div>
  </section>

  ${jbSpotlightHtml}

  ${activeSecondary.length ? `<div class="grid assets" style="margin-bottom:12px">
    ${activeSecondary.map((o) => tile(o.label, o)).join('')}
  </div>` : ''}

  ${soldStripHtml}

  <div class="menu-grid" style="margin-top:4px">
    <button type="button" class="menu-tile" id="menuOpenDca">
      <div class="menu-tile-left">
        <div class="menu-tile-ico">🧮</div>
        <div>
          <div class="menu-tile-title">물타기 · 반등 시뮬레이터</div>
          <div class="menu-tile-sub">실시간 기준가 연동 추가매수 수익률 예측</div>
        </div>
      </div>
      <span class="bank-chev">›</span>
    </button>
    <button type="button" class="menu-tile" id="menuOpenInvestChart">
      <div class="menu-tile-left">
        <div class="menu-tile-ico">📊</div>
        <div>
          <div class="menu-tile-title">자산별 원금 · 평가 그래프</div>
          <div class="menu-tile-sub">전체 포트폴리오 비교 막대 차트</div>
        </div>
      </div>
      <span class="bank-chev">›</span>
    </button>
    <button type="button" class="menu-tile" id="menuOpenLedger">
      <div class="menu-tile-left">
        <div class="menu-tile-ico">📋</div>
        <div>
          <div class="menu-tile-title">1원 단위 보유자산 원장${editable() ? ' (편집)' : ''}</div>
          <div class="menu-tile-sub">${totalLedgerCount}개 전체 자산 정밀 금액 · 추가/수정</div>
        </div>
      </div>
      <span class="bank-chev">›</span>
    </button>
    <button type="button" class="menu-tile" id="menuOpenFlows">
      <div class="menu-tile-left">
        <div class="menu-tile-ico">💸</div>
        <div>
          <div class="menu-tile-title">원금 입금 · 출금 아카이브</div>
          <div class="menu-tile-sub">순투입 원금 산출 내역 ${totalFlowCount}건</div>
        </div>
      </div>
      <span class="bank-chev">›</span>
    </button>
  </div>`;
}

function openAssetDetailModal(assetKey) {
  const { items } = assetSummary();
  const item = items.find((x) => x.key === assetKey);
  if (!item) return;
  const inv = state.data.investment || { holdings: [], flows: [] };
  const isOther = item.otherIdx != null;
  const otherObj = isOther ? state.data.otherAssets[item.otherIdx] : null;
  const singleH = !isOther ? (inv.holdings || []).filter((x) => (x.group || 'jeonbuk') === item.key) : [];
  const holdObj = singleH.length === 1 ? singleH[0] : null;
  const holdIdx = holdObj ? inv.holdings.indexOf(holdObj) : -1;

  const dcaList = M.dcaTargets().targets;
  const dcaHit = isOther
    ? dcaList.find((t) => t.id === `other_${item.otherIdx}`)
    : (holdIdx >= 0 ? dcaList.find((t) => t.id === `hold_${holdIdx}`) : null);

  const hist = otherObj?.history ? [...otherObj.history].sort((a, b) => b.month.localeCompare(a.month)) : [];
  const share = otherObj ? M.shareOf(otherObj) : 1;

  openBankModal({
    title: M.shortAssetTitle(item.label),
    subtitle: otherObj
      ? [otherKind(otherObj.name), otherObj.account, otherObj.memo, otherObj.updatedAt && `기준일 ${otherObj.updatedAt}`].filter(Boolean).join(' · ')
      : [holdObj?.account, M.groupLabel(item.key)].filter(Boolean).join(' · '),
    size: 'wide',
    bodyHtml: `
      <div class="grid" style="margin-bottom:12px">
        <div class="tile">
          <div class="label">현재 평가금액${share < 1 ? ` (${shareText(share)})` : ''}</div>
          <div class="value">${M.eokMan(item.value)}</div>
          <div class="sub">${M.won(item.value)}${share < 1 && otherObj ? ` (전체 ${M.won(otherObj.value)})` : ''}</div>
        </div>
        <div class="tile">
          <div class="label">투입 원금</div>
          <div class="value">${item.noPrincipal ? '-' : M.eokMan(item.principal)}</div>
          <div class="sub">${item.noPrincipal ? '원금 기록 없음' : M.won(item.principal)}</div>
        </div>
        <div class="tile">
          <div class="label">누적 평가손익</div>
          <div class="value ${item.profit >= 0 ? 'pos' : 'neg'}">${item.noPrincipal ? '-' : M.eokMan(item.profit, { sign: true })}</div>
          <div class="sub ${item.profit >= 0 ? 'pos' : 'neg'}">${item.rate != null && !item.noPrincipal ? `${item.rate >= 0 ? '+' : ''}${M.pct(item.rate)} (${M.won(item.profit, { sign: true })})` : '-'}</div>
        </div>
      </div>

      ${otherObj ? `
        <details class="card fold" ${editable() ? 'open' : ''} style="background:var(--subtle);margin-bottom:12px">
          <summary><h2 style="font-size:14.5px">✏️ 평가금액 · 원금 빠른 수정${share < 1 ? ' (전체 100% 기준)' : ''}</h2><span class="muted">즉시 저장</span></summary>
          <div class="row-2" style="margin-top:8px">
            <label class="field">평가금액 (원${share < 1 ? ' · 전체 시세' : ''})
              <input type="number" inputmode="numeric" id="adVal" value="${Number(otherObj.value) || 0}">
            </label>
            <label class="field">투입 원금 / 매입가 (원${share < 1 ? ' · 전체' : ''})
              <input type="number" inputmode="numeric" id="adPrin" value="${Number(otherObj.principal) || 0}">
            </label>
          </div>
          <label class="field">계좌 · 메모
            <input id="adMemo" value="${esc(otherObj.memo || '')}" placeholder="선택 입력">
          </label>
          <div class="btn-row">
            <button type="button" class="btn btn-primary" id="adSaveBtn">저장하기</button>
          </div>
        </details>
      ` : ''}

      ${hist.length ? `
        <h3 style="margin:4px 0 8px">월별 평가 이력</h3>
        <div class="table-wrap" style="margin-bottom:12px"><table>
          <thead><tr><th>기준월</th><th class="num">평가금액${share < 1 ? ' (전체)' : ''}</th><th class="num">원금</th><th>기록일</th></tr></thead>
          <tbody>${hist.map((h) => `<tr>
            <td><b>${esc(h.month)}</b></td>
            <td class="num"><b>${M.won(h.value)}</b></td>
            <td class="num muted">${h.principal ? M.won(h.principal) : '-'}</td>
            <td class="muted">${esc(h.at || '-')}</td>
          </tr>`).join('')}</tbody>
        </table></div>
      ` : ''}

      <div class="btn-row" style="justify-content:space-between">
        <div class="btn-row">
          ${holdIdx >= 0 && holdObj?.kind === 'crypto' ? `<button type="button" class="btn" id="adOpenTrend">📈 시세 추세 그래프</button>` : ''}
          ${dcaHit ? `<button type="button" class="btn" id="adOpenDca">🧮 물타기 시뮬레이션</button>` : ''}
        </div>
        <button type="button" class="btn btn-quiet" data-bm-close>닫기</button>
      </div>
    `,
    onMount: ({ q, close }) => {
      if (q('#adSaveBtn') && otherObj) {
        q('#adSaveBtn').onclick = () => {
          const nv = Math.round(Number(q('#adVal').value) || 0);
          const np = Math.round(Number(q('#adPrin').value) || 0);
          otherObj.value = nv;
          otherObj.principal = np;
          otherObj.memo = q('#adMemo').value.trim();
          otherObj.updatedAt = today();
          const ym = today().slice(0, 7);
          otherObj.history ||= [];
          otherObj.history = otherObj.history.filter((x) => x.month !== ym);
          otherObj.history.push({ month: ym, value: nv, ...(np > 0 ? { principal: np } : {}), at: today() });
          touch();
          close();
          toast(`${M.shortAssetTitle(otherObj.name)} 금액을 업데이트했습니다.`);
          render();
        };
      }
      if (q('#adOpenTrend') && holdIdx >= 0) {
        q('#adOpenTrend').onclick = () => { close(); openTrendModal(holdIdx); };
      }
      if (q('#adOpenDca') && dcaHit) {
        q('#adOpenDca').onclick = () => { close(); openDcaModal(dcaHit.id); };
      }
    },
  });
}

function openInvestChartModal() {
  const { items } = assetSummary();
  const chartItems = items.filter((o) => o.chart).map((o) => ({ ...o, name: o.chart }));
  openBankModal({
    title: '📊 자산별 투입 원금 대비 평가 그래프',
    subtitle: '현재 선택된 사용자 지분 기준 원금과 평가금액 비교입니다',
    size: 'xwide',
    bodyHtml: `<div class="chart-box" style="height:340px"><canvas id="mChartInvest"></canvas></div>`,
    onMount: ({ q }) => {
      requestAnimationFrame(() => investChart(q('#mChartInvest'), chartItems));
    },
  });
}

function openAssetLedgerModal() {
  const inv = state.data.investment ||= { holdings: [], flows: [] };
  const groupOpts = (sel) => Object.keys(M.GROUP_NAMES)
    .map((k) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(M.groupLabel(k))}</option>`).join('');
  const ownerOpts = (a) => {
    const cur = a.shares ? 'joint' : a.owner || '';
    return [['', '소유자 미지정'], ...state.data.users.map((u) => [u.id, u.name]), ['joint', '공동 (50:50)']]
      .map(([v, t]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(t)}</option>`).join('');
  };
  const profitCell = (o) => (o && o.principal
    ? `<td class="num ${o.profit >= 0 ? 'pos' : 'neg'}">${M.won(o.profit, { sign: true })}${o.rate != null ? ` (${M.pct(o.rate)})` : ''}</td>`
    : '<td class="num muted">-</td>');

  let localEdit = editable();

  openBankModal({
    title: '📋 보유 자산 정밀 원장 (1원 단위)',
    subtitle: '모든 투자 계좌와 기타 자산의 1원 단위 원금·평가금액을 확인하고 수정합니다',
    size: 'xwide',
    bodyHtml: `<div id="mLedgerWrap"></div>`,
    onMount: ({ q }) => {
      const paint = () => {
        const { s } = assetSummary();
        const others = state.data.otherAssets || [];
        const holdingResult = (h) => {
          if (h.kind === 'fx') return s.fx;
          if (h.kind === 'fund' && h.appPrincipal) {
            const sh = M.groupShare(h.group);
            const principal = Math.round(Number(h.appPrincipal) * sh);
            const value = Math.round((Number(h.value) || 0) * sh);
            return { principal, value, profit: value - principal, rate: (value - principal) / principal, bank: true };
          }
          const same = inv.holdings.filter((x) => (x.group || 'jeonbuk') === (h.group || 'jeonbuk'));
          return same.length === 1 ? s.groups[h.group || 'jeonbuk'] : null;
        };

        const wrap = q('#mLedgerWrap');
        wrap.innerHTML = `
          <div class="btn-row" style="justify-content:space-between;margin-bottom:10px">
            <div class="btn-row">
              <button type="button" class="btn ${localEdit ? 'btn-primary' : ''}" id="mlToggleEdit">${localEdit ? '✓ 편집 완료' : '✏️ 원장 직접 편집'}</button>
              ${localEdit ? `<button type="button" class="btn" id="mlAddOther">+ 기타자산 추가</button>
                <button type="button" class="btn btn-quiet" id="mlAddHold">+ 투자계좌 항목 추가</button>` : ''}
            </div>
            <span class="muted">총 ${(inv.holdings.length + others.length)}개 항목</span>
          </div>
          <div class="table-wrap"><table class="sticky-first">
            <thead><tr><th>자산</th><th>구분</th><th>계좌·메모</th><th class="num">원금</th><th class="num">평가금액</th>
              <th class="num">${localEdit ? '' : '손익'}</th></tr></thead>
            <tbody id="mlHoldBody"></tbody>
          </table></div>
          <p class="muted" style="margin-top:8px">개별 펀드 손익은 은행 매수원금(재투자 포함) 기준이며, 전북 계좌 전체 현금 투입금 대비 손익은 메인 화면 포트폴리오 요약 수치가 정확합니다.</p>
        `;

        const tbody = q('#mlHoldBody');
        tbody.innerHTML = inv.holdings.map((h, i) => {
          const sh = M.groupShare(h.group);
          if (!localEdit && !sh) return '';
          const r = holdingResult(h);
          return localEdit ? `<tr data-hold-i="${i}">
            <td><input data-f="name" value="${esc(h.name)}" style="min-width:170px"></td>
            <td><select data-f="group">${groupOpts(h.group)}</select></td>
            <td><input data-f="account" value="${esc(h.account || '')}" style="min-width:120px"></td>
            <td class="num muted">원금 내역</td>
            <td class="num"><input data-f="value" type="number" inputmode="numeric" value="${h.value}" style="min-width:120px;text-align:right"></td>
            <td><button class="btn btn-quiet" data-f="del" type="button">✕</button></td></tr>`
            : `<tr><td><b>${esc(h.name)}</b></td>
            <td>${esc(M.groupLabel(h.group || 'jeonbuk'))}</td><td>${esc(h.account || '')}</td>
            <td class="num">${r ? (r.soldOut ? `${M.won(r.inflow)}<div class="muted">누적 투입</div>`
              : `${M.won(r.principal)}${r.bank ? '<div class="muted">은행 투자원금</div>' : ''}`)
              : `<span class="muted">${h.kind === 'cash' ? '현금' : '-'}</span>`}</td>
            <td class="num"><b>${M.won(Math.round((Number(h.value) || 0) * sh))}</b></td>${profitCell(r)}</tr>`;
        }).join('') + others.map((a, i) => {
          const sh = M.shareOf(a);
          if (!localEdit && !sh) return '';
          const k = localEdit ? 1 : sh;
          const o = { principal: Math.round((Number(a.principal) || 0) * k), value: Math.round((Number(a.value) || 0) * k) };
          o.profit = o.value - o.principal;
          o.rate = o.principal > 0 ? o.profit / o.principal : null;
          return localEdit ? `<tr data-other-i="${i}">
            <td><input data-f="name" value="${esc(a.name)}" style="min-width:170px"></td>
            <td><select data-f="owner">${ownerOpts(a)}</select><div class="muted">${otherKind(a.name)}</div></td>
            <td><input data-f="memo" value="${esc(a.memo || '')}" style="min-width:120px"></td>
            <td class="num"><input data-f="principal" type="number" inputmode="numeric" value="${o.principal}" style="min-width:120px;text-align:right"></td>
            <td class="num"><input data-f="value" type="number" inputmode="numeric" value="${o.value}" style="min-width:120px;text-align:right"></td>
            <td><button class="btn btn-quiet" data-f="del" type="button">✕</button></td></tr>`
            : `<tr><td><b>${esc(a.name)}</b></td><td>${otherKind(a.name)}${sh < 1 ? `<div class="muted">${shareText(sh)}</div>` : ''}</td>
            <td>${esc(a.memo || '')}${a.updatedAt ? ` <span class="muted">${esc(a.updatedAt.slice(5))}</span>` : ''}</td>
            <td class="num">${o.principal ? M.won(o.principal) : '<span class="muted">-</span>'}</td>
            <td class="num"><b>${M.won(o.value)}</b></td>${profitCell(o)}</tr>`;
        }).join('');

        q('#mlToggleEdit').onclick = () => { localEdit = !localEdit; paint(); };
        if (q('#mlAddOther')) {
          q('#mlAddOther').onclick = () => {
            state.data.otherAssets ||= [];
            state.data.otherAssets.push({ name: '새 자산', value: 0, principal: 0, memo: '', updatedAt: today() });
            touch(); render(); paint();
          };
        }
        if (q('#mlAddHold')) {
          q('#mlAddHold').onclick = () => {
            inv.holdings.push({ name: '새 보유 항목', account: '', group: 'jeonbuk', value: 0, kind: 'fund' });
            touch(); render(); paint();
          };
        }
        if (!localEdit) return;
        tbody.querySelectorAll('tr').forEach((tr) => {
          const isHold = tr.dataset.holdI !== undefined;
          const arr = isHold ? inv.holdings : state.data.otherAssets;
          const idx = Number(isHold ? tr.dataset.holdI : tr.dataset.otherI);
          const obj = arr[idx];
          tr.querySelectorAll('[data-f]').forEach((el) => {
            const f = el.dataset.f;
            if (f === 'del') {
              el.onclick = () => {
                if (!confirm(`'${obj.name}' 항목을 삭제할까요?`)) return;
                arr.splice(idx, 1);
                touch(); render(); paint();
              };
              return;
            }
            el.onchange = () => {
              if (f === 'owner') {
                delete obj.owner; delete obj.shares;
                if (el.value === 'joint') obj.shares = Object.fromEntries(state.data.users.map((u) => [u.id, 1 / state.data.users.length]));
                else if (el.value) obj.owner = el.value;
                touch(); render(); paint();
                return;
              }
              obj[f] = el.type === 'number' ? Number(el.value) || 0 : el.value;
              if (!isHold && f === 'value') obj.updatedAt = today();
              touch(); render(); paint();
            };
          });
        });
      };
      paint();
    },
  });
}

function openFlowsModal() {
  const inv = state.data.investment ||= { holdings: [], flows: [] };
  const groupOpts = (sel) => Object.keys(M.GROUP_NAMES)
    .map((k) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(M.groupLabel(k))}</option>`).join('');
  let localEdit = editable();

  openBankModal({
    title: '💸 원금 입금 · 출금 아카이브',
    subtitle: '외부 입금은 양수(+), 출금은 음수(−)이며 계좌 내부 환전·이동은 원금 반영을 해제합니다',
    size: 'xwide',
    bodyHtml: `<div id="mFlowsWrap"></div>`,
    onMount: ({ q }) => {
      const paint = () => {
        const list = [...(inv.flows || [])].sort((a, b) => b.date.localeCompare(a.date));
        inv.flows = [...list].reverse();
        const wrap = q('#mFlowsWrap');
        wrap.innerHTML = `
          <div class="btn-row" style="justify-content:space-between;margin-bottom:10px">
            <div class="btn-row">
              <button type="button" class="btn ${localEdit ? 'btn-primary' : ''}" id="mfToggleEdit">${localEdit ? '✓ 편집 완료' : '✏️ 내역 편집'}</button>
              ${localEdit ? '<button type="button" class="btn" id="mfAddFlow">+ 입출금 추가</button>' : ''}
            </div>
            <span class="muted">최신순 표시 (${list.filter((f) => M.groupShare(f.group)).length}건)</span>
          </div>
          <div class="table-wrap" style="max-height:58vh;overflow:auto"><table>
            <thead><tr><th>날짜</th><th>내용</th><th>구분</th><th class="num">금액</th><th>원금 반영</th><th>메모</th>${localEdit ? '<th></th>' : ''}</tr></thead>
            <tbody id="mfBody"></tbody>
          </table></div>
        `;
        const tbody = q('#mfBody');
        tbody.innerHTML = inv.flows.map((f, i) => ({ f, i })).reverse().map(({ f, i }) => (localEdit ? `
          <tr data-i="${i}">
            <td><input data-f="date" type="date" value="${esc(f.date)}"></td>
            <td><input data-f="memo" value="${esc(f.memo || '')}" style="min-width:150px"></td>
            <td><select data-f="group">${groupOpts(f.group)}</select></td>
            <td class="num"><input data-f="amount" type="number" inputmode="numeric" value="${f.amount}" style="min-width:120px;text-align:right"></td>
            <td><input data-f="include" type="checkbox" ${f.include !== false ? 'checked' : ''}></td>
            <td style="white-space:normal;max-width:220px"><span class="muted">${esc(f.note || '')}</span></td>
            <td><button class="btn btn-quiet" data-f="del" type="button">✕</button></td>
          </tr>` : !M.groupShare(f.group) ? '' : `
          <tr><td>${esc(f.date)}</td><td style="white-space:normal;min-width:150px">${esc(f.memo || '')}</td>
            <td>${esc(M.groupLabel(f.group || 'jeonbuk'))}</td>
            <td class="num ${f.amount < 0 ? 'neg' : ''}"><b>${M.won(f.amount, { sign: true })}</b></td>
            <td>${f.include !== false ? '○' : '<span class="muted">제외</span>'}</td>
            <td style="white-space:normal;max-width:220px"><span class="muted">${esc(f.note || '')}</span></td></tr>`)).join('');

        q('#mfToggleEdit').onclick = () => { localEdit = !localEdit; paint(); };
        if (q('#mfAddFlow')) {
          q('#mfAddFlow').onclick = () => {
            inv.flows.push({ date: today(), amount: 0, group: 'jeonbuk', include: true, memo: '직접 입력', note: '' });
            touch(); render(); paint();
          };
        }
        if (!localEdit) return;
        tbody.querySelectorAll('tr').forEach((tr) => {
          const idx = Number(tr.dataset.i);
          const obj = inv.flows[idx];
          tr.querySelectorAll('[data-f]').forEach((el) => {
            const f = el.dataset.f;
            if (f === 'del') {
              el.onclick = () => { if (confirm('이 내역을 삭제할까요?')) { inv.flows.splice(idx, 1); touch(); render(); paint(); } };
            } else if (el.type === 'checkbox') {
              el.onchange = () => { obj[f] = el.checked; touch(); render(); };
            } else {
              el.onchange = () => { obj[f] = el.type === 'number' ? Number(el.value) : el.value; touch(); render(); };
            }
          });
        });
      };
      paint();
    },
  });
}

function mountInvest() {
  const goUp = document.getElementById('gotoMonthlyFromInvest');
  if (goUp) {
    goUp.onclick = () => {
      state.ui.view = 'manage';
      state.ui.manageSub = 'monthly';
      saveUI();
      render();
      window.scrollTo(0, 0);
    };
  }

  document.querySelectorAll('[data-open-asset]').forEach((el) => {
    el.onclick = (e) => {
      if (e.target.closest('a, button')) return;
      openAssetDetailModal(el.dataset.openAsset);
    };
    el.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.target.closest('a, button')) openAssetDetailModal(el.dataset.openAsset);
    };
  });

  document.querySelectorAll('[data-dca-jump]').forEach((b) => {
    b.onclick = () => openDcaModal(b.dataset.dcaJump);
  });

  const btnDca = document.getElementById('menuOpenDca');
  if (btnDca) btnDca.onclick = () => openDcaModal('');
  const btnChart = document.getElementById('menuOpenInvestChart');
  if (btnChart) btnChart.onclick = () => openInvestChartModal();
  const btnLedger = document.getElementById('menuOpenLedger');
  if (btnLedger) btnLedger.onclick = () => openAssetLedgerModal();
  const btnQuickLedger = document.getElementById('btnQuickOpenLedger');
  if (btnQuickLedger) btnQuickLedger.onclick = () => openAssetLedgerModal();
  const btnFlows = document.getElementById('menuOpenFlows');
  if (btnFlows) btnFlows.onclick = () => openFlowsModal();

  mountLiveMarketControls();
}

/* ---------- 실시간 시세 자동 조회 · 반영 · 기준가 추세 그래프 모달 · 펀드 검색 연결 ---------- */
async function refreshLiveMarket({ force = false } = {}) {
  state.market ||= { loading: false, fetchedAt: 0, data: null, error: '' };
  if (state.market.loading) return;
  if (!force && state.market.data && (Date.now() - state.market.fetchedAt) < 120_000) return;

  const inv = state.data?.investment || { holdings: [] };
  const fundCodes = [...new Set((inv.holdings || []).map((h) => M.resolveFundCode(h)).filter(Boolean))];
  const coinSyms = [...new Set(['BTC', 'XLM', ...(inv.holdings || []).map((h) => M.resolveCoinSymbol(h)).filter(Boolean)])];

  state.market.loading = true;
  state.market.error = '';
  if (force && state.ui.view === 'invest') render();

  try {
    const res = await gd.fetchMarket({
      action: 'snapshot',
      funds: fundCodes.join(','),
      coins: coinSyms.join(','),
      refDate: inv.valuationDate || '',
    });
    state.market.data = res;
    state.market.fetchedAt = Date.now();
    state.market.error = '';
  } catch (e) {
    state.market.error = e.message || '시세 조회 실패';
    if (force) toast(`실시간 시세 조회 실패: ${state.market.error}`);
  } finally {
    state.market.loading = false;
    if (state.ui.view === 'invest' && !document.activeElement?.matches('input, select, textarea')) {
      render();
    }
  }
}

function openLiveApplyModal() {
  const mkt = state.market?.data;
  if (!mkt) return;
  const inv = state.data.investment;
  const candidates = [];
  (inv.holdings || []).forEach((h, idx) => {
    const sh = M.groupShare(h.group) || 1;
    const lm = M.holdingLiveMetrics(h, mkt);
    if (!lm?.live || !(lm.liveVal > 0)) return;
    const oldFull = Math.round(Number(h.value) || 0);
    const newFull = Math.round(lm.liveVal / sh);
    if (Math.abs(newFull - oldFull) < 100) return;
    const detail = h.kind === 'fx' ? `실시간 환율 ${lm.rate.toFixed(1)}원`
      : h.kind === 'fund' ? `네이버 기준가 ${lm.basePrice.toLocaleString()}원 (${lm.tradeDate})`
      : `업비트 실시간 ${lm.price.toLocaleString()}원`;
    candidates.push({ idx, h, lm, oldFull, newFull, diff: newFull - oldFull, detail });
  });

  if (!candidates.length) {
    toast('현재 모든 자산 평가금액이 최신 시세와 일치합니다.');
    return;
  }

  const root = document.getElementById('modalRoot');
  if (!root) return;
  root.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'modal-backdrop';
  box.innerHTML = `<div class="modal" role="dialog" aria-modal="true">
    <div class="modal-head">
      <h2>실시간 시세 반영 미리보기</h2>
      <button type="button" class="btn btn-quiet" data-la-close aria-label="닫기">✕</button>
    </div>
    <p class="muted" style="margin-top:0">체크한 항목만 현재 실시간 시세로 평가금액을 갱신해 저장합니다.</p>
    <div class="modal-list">
      ${candidates.map((c, i) => `<label class="modal-row">
        <input type="checkbox" data-la-i="${i}" checked>
        <div class="modal-main">
          <b>${esc(M.shortAssetTitle(c.h.name))}</b>
          <small>${esc(c.detail)} · 기존 ${M.won(c.oldFull)} → <b>${M.won(c.newFull)}</b></small>
        </div>
        <div class="num ${c.diff >= 0 ? 'pos' : 'neg'}"><b>${M.won(c.diff, { sign: true })}</b></div>
      </label>`).join('')}
    </div>
    <div class="btn-row" style="justify-content:flex-end">
      <button type="button" class="btn btn-quiet" data-la-close>취소</button>
      <button type="button" class="btn btn-primary" id="laConfirm">선택 항목 저장 반영</button>
    </div>
  </div>`;
  root.appendChild(box);

  const close = () => { document.removeEventListener('keydown', onKey); box.remove(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  box.addEventListener('click', (e) => { if (e.target === box) close(); });
  box.querySelectorAll('[data-la-close]').forEach((b) => { b.onclick = close; });

  box.querySelector('#laConfirm').onclick = () => {
    const picked = [...box.querySelectorAll('[data-la-i]:checked')].map((el) => candidates[Number(el.dataset.laI)]);
    if (!picked.length) { close(); return; }
    let latestFundDate = '';
    picked.forEach((c) => {
      c.h.value = c.newFull;
      if (c.h.kind === 'fx' && c.lm.rate > 0) c.h.rate = Number(c.lm.rate.toFixed(2));
      if (c.h.kind === 'fund' && c.lm.tradeDate && c.lm.tradeDate > latestFundDate) latestFundDate = c.lm.tradeDate;
    });
    if (latestFundDate && (!inv.valuationDate || latestFundDate > inv.valuationDate)) {
      inv.valuationDate = latestFundDate;
    }
    touch();
    close();
    render();
    toast(`시세 반영 완료: ${picked.map((c) => M.shortAssetTitle(c.h.name)).join(', ')}`);
  };
}

function mountLiveMarketControls() {
  const btnRef = document.getElementById('btnRefreshMarket');
  if (btnRef) btnRef.onclick = () => refreshLiveMarket({ force: true });
  const btnApp = document.getElementById('btnApplyLiveMarket');
  if (btnApp) btnApp.onclick = () => openLiveApplyModal();
  const btnAny = document.getElementById('btnSearchFundAny');
  if (btnAny) btnAny.onclick = () => openFundSearchModal(null);

  document.querySelectorAll('[data-trend-hold]').forEach((b) => {
    b.onclick = () => openTrendModal(Number(b.dataset.trendHold));
  });
  document.querySelectorAll('[data-link-fund]').forEach((b) => {
    b.onclick = () => openFundSearchModal(Number(b.dataset.linkFund));
  });

  if (!state.market?.data && !state.market?.loading && !state.market?.error) {
    refreshLiveMarket({ force: false });
  }
}

function openTrendModal(holdIdx) {
  const inv = state.data?.investment || { holdings: [] };
  const h = inv.holdings?.[holdIdx];
  if (!h) return;
  const root = document.getElementById('modalRoot');
  if (!root) return;
  root.innerHTML = '';

  const fCode = M.resolveFundCode(h);
  const cSym = M.resolveCoinSymbol(h);
  const isFx = h.kind === 'fx';
  const naverUrl = M.naverMarketUrl(h);
  const lm = M.holdingLiveMetrics(h);
  const fmtDec = (n, d = 2) => Number(n || 0).toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });

  let curTerm = fCode ? '6m' : '90';
  const termButtons = fCode
    ? [['1m', '1개월'], ['3m', '3개월'], ['6m', '6개월'], ['1y', '1년'], ['3y', '3년']]
    : cSym
      ? [['30', '1개월'], ['90', '3개월'], ['180', '6개월']]
      : [['3', '최근 추이']];

  const box = document.createElement('div');
  box.className = 'modal-backdrop';
  box.innerHTML = `<div class="modal wide" role="dialog" aria-modal="true">
    <div class="modal-head">
      <div>
        <h2>${esc(h.name.replace(/\s*\([\d,.]+\s*USD\)/, ''))}</h2>
        <div class="muted" id="tmSub">${fCode ? `펀드코드 ${esc(fCode)} · 네이버 증권 기준가 추세` : isFx ? '네이버 증권 (하나은행) 원·달러 환율 추세' : `업비트 KRW-${esc(cSym)} 일별 시세 추세`}</div>
      </div>
      <div class="btn-row">
        ${fCode ? '<button type="button" class="btn btn-quiet" id="tmChangeCode" style="font-size:12px;padding:5px 9px">종목·클래스 변경</button>' : ''}
        ${naverUrl ? `<a class="btn btn-primary" href="${esc(naverUrl)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;font-size:12.5px;padding:6px 11px">${cSym ? '업비트 시세 ↗' : '네이버 증권 ↗'}</a>` : ''}
        <button type="button" class="btn btn-quiet" data-tm-close aria-label="닫기">✕</button>
      </div>
    </div>

    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px">
      <div id="tmQuoteHeadline" style="font-size:14px">시세를 불러오는 중…</div>
      ${termButtons.length > 1 ? `<div class="segmented" id="tmTerms">
        ${termButtons.map(([k, lbl]) => `<button type="button" data-tm-term="${k}" class="${k === curTerm ? 'is-active' : ''}">${lbl}</button>`).join('')}
      </div>` : ''}
    </div>

    <div class="chart-box compact" style="height:255px;margin-bottom:12px">
      <canvas id="chartAssetTrend"></canvas>
    </div>

    <div id="tmPeriodTable"></div>
  </div>`;
  root.appendChild(box);

  const close = () => { document.removeEventListener('keydown', onKey); box.remove(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  box.addEventListener('click', (e) => { if (e.target === box) close(); });
  box.querySelectorAll('[data-tm-close]').forEach((b) => { b.onclick = close; });
  const chgBtn = box.querySelector('#tmChangeCode');
  if (chgBtn) chgBtn.onclick = () => { close(); openFundSearchModal(holdIdx); };

  const TERM_KO = { '1d': '1일', '1w': '1주', '1m': '1개월', '3m': '3개월', '6m': '6개월', '1y': '1년', '3y': '3년', '5y': '5년', 'ytd': '연초 이후' };

  const loadChart = async () => {
    const headEl = box.querySelector('#tmQuoteHeadline');
    const tblEl = box.querySelector('#tmPeriodTable');
    headEl.innerHTML = '<span class="muted">데이터를 불러오는 중…</span>';
    try {
      if (fCode) {
        const res = await gd.fetchMarket({ action: 'fund_chart', fundCode: fCode, term: curTerm });
        const cCls = res.changePrice > 0 ? 'pos' : res.changePrice < 0 ? 'neg' : '';
        const arrow = res.changePrice > 0 ? '▲' : res.changePrice < 0 ? '▼' : '';
        const myAvg = lm?.myAvgNav || null;
        box.querySelector('#tmSub').textContent = `${res.fundName || h.name} · 코드 ${fCode}${res.totalFee != null ? ` · 총보수 연 ${res.totalFee}%` : ''}`;
        headEl.innerHTML = `현재 기준가 <b>${fmtDec(res.basePrice)}원</b> <span class="${cCls}">${arrow}${fmtDec(Math.abs(res.changePrice))} (${res.changeRate > 0 ? '+' : ''}${Number(res.changeRate || 0).toFixed(2)}%)</span> <span class="muted">(${esc(res.tradeDate)})</span>${
          myAvg ? ` · 내 추정 평단가 <b>${fmtDec(myAvg)}원</b>` : ''}`;

        navTrendChart(box.querySelector('#chartAssetTrend'), {
          labels: (res.series || []).map((p) => p.date.slice(2).replace(/-/g, '.')),
          prices: (res.series || []).map((p) => p.price),
          myAvgPrice: myAvg,
          unit: '원',
          seriesLabel: '펀드 기준가',
        });

        const rets = (res.returns || []).filter((r) => ['1w', '1m', '3m', '6m', '1y', '3y'].includes(r.term));
        if (rets.length) {
          tblEl.innerHTML = `<h3 style="margin:4px 0 6px">기간별 수익률 추세${res.benchmarkName ? ` (벤치마크 ${esc(res.benchmarkName)})` : ''}</h3>
            <div class="table-wrap"><table>
              <thead><tr><th>기간</th>${rets.map((r) => `<th class="num">${TERM_KO[r.term] || r.term}</th>`).join('')}</tr></thead>
              <tbody>
                <tr><td><b>이 펀드</b></td>${rets.map((r) => {
                  const v = r.fundReturn;
                  return `<td class="num ${v > 0 ? 'pos' : v < 0 ? 'neg' : ''}"><b>${v != null ? `${v > 0 ? '+' : ''}${Number(v).toFixed(2)}%` : '-'}</b></td>`;
                }).join('')}</tr>
                <tr><td class="muted">벤치마크</td>${rets.map((r) => {
                  const v = r.benchmarkReturn;
                  return `<td class="num muted">${v != null ? `${v > 0 ? '+' : ''}${Number(v).toFixed(2)}%` : '-'}</td>`;
                }).join('')}</tr>
              </tbody>
            </table></div>`;
        } else {
          tblEl.innerHTML = '';
        }
      } else if (isFx) {
        const res = await gd.fetchMarket({ action: 'fx_chart', pages: 4 });
        const usd = h.usd ?? usdOf(h);
        const avgFx = (usd && state.data.investment) ? (() => {
          const s = M.investSummary();
          return s.fx?.principal && usd ? (s.fx.principal / (usd * M.groupShare('jeonbuk'))) : null;
        })() : null;
        const cCls = res.changePrice > 0 ? 'pos' : res.changePrice < 0 ? 'neg' : '';
        const arrow = res.changePrice > 0 ? '▲' : res.changePrice < 0 ? '▼' : '';
        headEl.innerHTML = `현재 환율 <b>${fmtDec(res.price, 2)}원</b> <span class="${cCls}">${arrow}${fmtDec(Math.abs(res.changePrice), 2)} (${res.changeRate > 0 ? '+' : ''}${res.changeRate}%)</span>`;
        navTrendChart(box.querySelector('#chartAssetTrend'), {
          labels: (res.series || []).map((p) => p.date.slice(5).replace('-', '.')),
          prices: (res.series || []).map((p) => p.price),
          myAvgPrice: avgFx,
          unit: '원',
          seriesLabel: 'USD/KRW 매매기준율',
        });
      } else if (cSym) {
        const res = await gd.fetchMarket({ action: 'crypto_chart', symbol: cSym, days: Number(curTerm) || 90 });
        const cCls = res.changeRate > 0 ? 'pos' : res.changeRate < 0 ? 'neg' : '';
        const prTxt = res.price >= 10000 ? Math.round(res.price).toLocaleString('ko-KR') : fmtDec(res.price, 1);
        headEl.innerHTML = `현재 시세 <b>${prTxt}원</b> <span class="${cCls}">(${res.changeRate > 0 ? '+' : ''}${res.changeRate}%)</span>${
          lm?.myAvgNav && lm.qty > 0 ? ` · 내 평균 매수가 <b>${fmtDec(lm.myAvgNav, 1)}원</b>` : ''}`;
        navTrendChart(box.querySelector('#chartAssetTrend'), {
          labels: (res.series || []).map((p) => p.date.slice(5).replace('-', '.')),
          prices: (res.series || []).map((p) => p.price),
          myAvgPrice: lm?.qty > 0 ? lm.myAvgNav : null,
          unit: '원',
          seriesLabel: `${cSym} 원화 시세`,
        });
      }
    } catch (e) {
      headEl.innerHTML = `<span class="neg">차트 데이터를 불러오지 못했습니다 (${esc(e.message)})</span>`;
    }
  };

  box.querySelectorAll('[data-tm-term]').forEach((b) => {
    b.onclick = () => {
      curTerm = b.dataset.tmTerm;
      box.querySelectorAll('[data-tm-term]').forEach((x) => x.classList.toggle('is-active', x === b));
      loadChart();
    };
  });

  loadChart();
}

function openFundSearchModal(defaultHoldIdx = null) {
  const inv = state.data?.investment || { holdings: [] };
  const fundHoldings = (inv.holdings || []).map((h, i) => ({ h, i })).filter(({ h }) => h.kind === 'fund');
  if (!fundHoldings.length) {
    toast('먼저 보유 자산 전체 원장에서 투자계좌 펀드 항목을 추가해 주세요.');
    return;
  }
  const root = document.getElementById('modalRoot');
  if (!root) return;
  root.innerHTML = '';

  const initIdx = defaultHoldIdx != null && inv.holdings[defaultHoldIdx] ? defaultHoldIdx : fundHoldings[0].i;
  const initName = (inv.holdings[initIdx]?.name || '').replace(/증권.*$/, '').trim();

  const box = document.createElement('div');
  box.className = 'modal-backdrop';
  box.innerHTML = `<div class="modal wide" role="dialog" aria-modal="true">
    <div class="modal-head">
      <h2>네이버 증권 펀드 검색 · 클래스 연결</h2>
      <button type="button" class="btn btn-quiet" data-fs-close aria-label="닫기">✕</button>
    </div>
    <p class="muted" style="margin-top:0">새로 추가한 펀드도 코드 수정 없이 여기서 펀드 이름을 검색해 본인 클래스(예: A-e)를 선택하면 실시간 기준가·차트·네이버 링크가 자동 연결됩니다.</p>
    <label class="field">연결할 내 보유 펀드
      <select id="fsHoldPick">
        ${fundHoldings.map(({ h, i }) => `<option value="${i}" ${i === initIdx ? 'selected' : ''}>${esc(h.name)}${h.fundCode ? ` (현재 ${esc(h.fundCode)})` : ''}</option>`).join('')}
      </select>
    </label>
    <div style="display:flex;gap:8px;align-items:end;margin-bottom:12px">
      <label class="field" style="flex:1;margin-bottom:0">네이버 펀드명 검색어
        <input id="fsQuery" type="search" placeholder="예: 미래에셋코어테크, 필승코리아, 미국S&P500" value="${esc(initName)}">
      </label>
      <button type="button" class="btn btn-primary" id="fsRun" style="height:40px">검색</button>
    </div>
    <div id="fsResults" style="max-height:320px;overflow:auto;border-top:1px solid var(--line)"></div>
  </div>`;
  root.appendChild(box);

  const close = () => { document.removeEventListener('keydown', onKey); box.remove(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  box.addEventListener('click', (e) => { if (e.target === box) close(); });
  box.querySelectorAll('[data-fs-close]').forEach((b) => { b.onclick = close; });

  const qIn = box.querySelector('#fsQuery');
  const holdSel = box.querySelector('#fsHoldPick');
  const resEl = box.querySelector('#fsResults');

  holdSel.onchange = () => {
    const h = inv.holdings[Number(holdSel.value)];
    if (h) qIn.value = (h.name || '').replace(/증권.*$/, '').trim();
  };

  const runSearch = async () => {
    const q = qIn.value.trim();
    if (!q) return;
    resEl.innerHTML = '<p class="muted" style="padding:12px 4px">네이버 증권에서 검색 중…</p>';
    try {
      const res = await gd.fetchMarket({ action: 'fund_search', q });
      const items = res.items || [];
      if (!items.length) {
        resEl.innerHTML = '<p class="muted" style="padding:12px 4px">일치하는 펀드가 없습니다. 핵심 단어(예: 코어테크, 필승코리아)만 입력해 보세요.</p>';
        return;
      }
      resEl.innerHTML = items.map((it) => {
        const isAe = /(A-e|ClassAe|종류Ae|종류A-e)\b/i.test(it.fundName);
        return `<div class="modal-row" data-pick-code="${esc(it.fundCode)}" data-pick-name="${esc(it.fundName)}">
          <div class="modal-main">
            <b>${esc(it.fundName)}</b> ${isAe ? '<span class="badge badge-good">A-e 클래스</span>' : ''}
            <small>코드 ${esc(it.fundCode)}${it.totalFee != null ? ` · 총보수 연 ${it.totalFee}%` : ''}</small>
          </div>
          <button type="button" class="btn btn-primary" style="padding:5px 11px;font-size:12px">연결</button>
        </div>`;
      }).join('');
      resEl.querySelectorAll('[data-pick-code]').forEach((row) => {
        row.onclick = () => {
          const targetH = inv.holdings[Number(holdSel.value)];
          if (!targetH) return;
          targetH.fundCode = row.dataset.pickCode;
          targetH.fundOfficialName = row.dataset.pickName;
          touch();
          close();
          toast(`'${targetH.name}'에 네이버 코드(${targetH.fundCode})를 연결했습니다.`);
          refreshLiveMarket({ force: true });
        };
      });
    } catch (e) {
      resEl.innerHTML = `<p class="neg" style="padding:12px 4px">검색 오류: ${esc(e.message)}</p>`;
    }
  };

  box.querySelector('#fsRun').onclick = runSearch;
  qIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runSearch(); } });
  if (initName) runSearch();
}

/* ---------- 펀드·투자 물타기(추가 매수) · 반등 시뮬레이터 팝업 모달 ---------- */
function openDcaModal(initialTargetId = '') {
  const { targets, cashAvailable } = M.dcaTargets();
  if (!targets.length) {
    toast('물타기 시뮬레이션이 가능한 투자 종목이 없습니다.');
    return;
  }
  const st = (state.ui.dca ||= { targetId: targets[0].id, amount: 10000000, targetRate: -20 });
  if (initialTargetId && targets.some((t) => t.id === initialTargetId)) st.targetId = initialTargetId;
  else if (!targets.some((t) => t.id === st.targetId)) st.targetId = targets[0].id;

  const quickAmts = [
    [5000000, '+500만'],
    [10000000, '+1,000만'],
    [20000000, '+2,000만'],
    [30000000, '+3,000만'],
    [50000000, '+5,000만'],
  ];
  if (cashAvailable > 0) quickAmts.push([cashAvailable, `저축예금 전액 (${M.eokMan(cashAvailable)})`]);

  openBankModal({
    title: '🧮 물타기 · 반등 시뮬레이터',
    subtitle: '실시간 기준가와 내 추정 평균 기준가를 바탕으로 추가 매수 시 수익률·본전 반등률을 계산합니다',
    size: 'xwide',
    bodyHtml: `
      <div class="row-2" style="align-items:start">
        <label class="field" style="margin-bottom:6px">시뮬레이션 대상 종목
          <select id="dcaTarget">
            ${targets.map((t) => {
              const rt = (t.value - t.principal) / t.principal;
              return `<option value="${esc(t.id)}" ${t.id === st.targetId ? 'selected' : ''}>${esc(t.name)} (현재 ${rt >= 0 ? '+' : ''}${M.pct(rt)})</option>`;
            }).join('')}
          </select>
        </label>
        <label class="field" style="margin-bottom:6px">추가 매수 가정 금액 (원)
          <input id="dcaAmt" type="number" inputmode="numeric" step="1000000" min="0" value="${Number(st.amount) || 10000000}">
        </label>
      </div>
      <div class="pick" id="dcaQuickAmts" style="margin-top:4px;margin-bottom:8px">
        ${quickAmts.map(([v, lbl]) => `<button type="button" data-dca-amt="${v}" class="${Number(st.amount) === v ? 'is-active' : ''}">${esc(lbl)}</button>`).join('')}
      </div>
      <div id="dcaResult"></div>
    `,
    onMount: ({ q, qa }) => {
      const selEl = q('#dcaTarget');
      const amtEl = q('#dcaAmt');
      const resEl = q('#dcaResult');
      const curTarget = () => targets.find((t) => t.id === selEl.value) || targets[0];
      const fmtNav = (n, dec = 2) => Number(n || 0).toLocaleString('ko-KR', { minimumFractionDigits: dec, maximumFractionDigits: dec });

      const paintResult = () => {
        const t = curTarget();
        const addAmt = Math.max(0, Number(amtEl.value) || 0);
        st.targetId = t.id;
        st.amount = addAmt;

        const sim = M.dcaSimulate({
          principal: t.principal,
          value: t.value,
          addAmount: addAmt,
          myAvgNav: t.myAvgNav,
          curNav: t.curNav,
          targetRatePct: st.targetRate || -20,
        });

        const r0Txt = `${sim.rate0 >= 0 ? '+' : ''}${M.pct(sim.rate0)}`;
        const r1Txt = `${sim.rate1 >= 0 ? '+' : ''}${M.pct(sim.rate1)}`;
        const rDiffPp = ((sim.rate1 - sim.rate0) * 100);
        const beDiffPp = ((sim.breakEven1 - sim.breakEven0) * 100);
        const navUnit = t.navUnit || '원';
        const dec = sim.curBuyNav >= 10000 ? 0 : 2;
        const tgtOpts = [-30, -25, -20, -15, -10];

        const liveBanner = t.isLive
          ? `<div class="live-quote-line" style="margin-bottom:10px">
              <span>실시간 기준가 <b>${fmtNav(sim.curBuyNav, dec)}${navUnit}</b> 자동 반영${t.navDate ? ` (${esc(t.navDate)})` : ''} · 역산 내 평균 기준가 <b>${fmtNav(sim.baseMyNav, dec)}${navUnit}</b></span>
              ${t.naverUrl ? `<a class="fund-link" href="${esc(t.naverUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:12px;color:var(--brand);font-weight:700">네이버 증권 ↗</a>` : ''}
            </div>`
          : `<div class="live-quote-line" style="margin-bottom:10px">
              <span>저장된 평가금액 비율(내 평단가 1,000pt 환산 기준 현재 ${fmtNav(sim.curBuyNav, 2)}pt)로 자동 계산 중입니다.</span>
            </div>`;

        resEl.innerHTML = `
          ${liveBanner}
          <div class="dca-kpis">
            <div class="dca-kpi">
              <div class="k-label">추가 매수 직후 수익률</div>
              <div class="k-val">
                <span class="${sim.rate0 >= 0 ? 'pos' : 'neg'}">${r0Txt}</span>
                <span class="dca-arrow">→</span>
                <span class="${sim.rate1 >= 0 ? 'pos' : 'neg'}">${r1Txt}</span>
                <span class="badge ${rDiffPp >= 0 ? 'badge-good' : 'badge-warn'}">${rDiffPp >= 0 ? '+' : ''}${rDiffPp.toFixed(1)}%p</span>
              </div>
              <div class="k-sub">매수 시점 평가손익 ${M.eokMan(sim.profit1, { sign: true })} (${M.won(sim.profit1, { sign: true })})</div>
            </div>

            <div class="dca-kpi">
              <div class="k-label">${t.isLive ? '평균 매수 기준가 (평단가)' : '환산 평단가 (1,000pt 기준)'}</div>
              <div class="k-val">
                <span>${fmtNav(sim.baseMyNav, dec)}${navUnit}</span>
                <span class="dca-arrow">→</span>
                <span class="pos">${fmtNav(sim.newAvgNav, dec)}${navUnit}</span>
              </div>
              <div class="k-sub">매수 기준가 ${fmtNav(sim.curBuyNav, dec)}${navUnit} · 평단가 ${sim.avgNavDropRate <= 0 ? '' : '+'}${M.pct(sim.avgNavDropRate)} 변동</div>
            </div>

            <div class="dca-kpi">
              <div class="k-label">본전(0%) 회복에 필요한 반등률</div>
              <div class="k-val">
                ${sim.profit0 < 0 ? `
                  <span>+${M.pct(sim.breakEven0)}</span>
                  <span class="dca-arrow">→</span>
                  <span class="pos">+${M.pct(sim.breakEven1)}</span>
                  <span class="badge badge-good">${beDiffPp.toFixed(1)}%p 단축</span>
                ` : '<span class="pos">현재 수익 구간</span>'}
              </div>
              <div class="k-sub">${sim.profit0 < 0 ? `기준가 ${fmtNav(sim.newAvgNav, dec)}${navUnit} 도달 시 원금 회복` : '추가 반등 없이도 수익 상태입니다'}</div>
            </div>

            <div class="dca-kpi">
              <div class="k-label">물타기 후 총 평가 · 원금</div>
              <div class="k-val"><span>${M.eokMan(sim.V1)}</span></div>
              <div class="k-sub">원금 ${M.eokMan(sim.P0)} + 추매 ${M.eokMan(sim.A)} = <b>총 원금 ${M.eokMan(sim.P1)}</b></div>
            </div>
          </div>

          ${sim.profit0 < 0 ? `
          <div class="dca-target-bar">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              <b>목표 수익률 역산</b>
              <div class="segmented" style="background:var(--surface-1)">
                ${tgtOpts.map((v) => `<button type="button" data-dca-tgt="${v}" class="${Number(st.targetRate || -20) === v ? 'is-active' : ''}" style="padding:3px 9px;font-size:12px">${v}%</button>`).join('')}
              </div>
            </div>
            <div>
              ${sim.requiredForTarget === 0
                ? `<span class="pos"><b>이미 목표 수익률(${st.targetRate || -20}%)보다 양호합니다</b> (현재 ${r0Txt})</span>`
                : `수익률을 <b>${st.targetRate || -20}%</b>까지 올리려면 현 기준가 기준 <b>${M.eokMan(sim.requiredForTarget)}</b> (${M.won(sim.requiredForTarget)}) 추가 매수 필요`}
            </div>
          </div>` : ''}

          <h3 style="margin:6px 0 8px">향후 등락 시나리오 비교 (그냥 보유 vs +${M.eokMan(sim.A)} 물타기)</h3>
          <div class="table-wrap"><table>
            <thead>
              <tr>
                <th>현 기준가 대비 등락</th>
                <th class="num">예상 기준가</th>
                <th class="num">그냥 보유 시 손익</th>
                <th class="num">물타기 후 손익</th>
                <th class="num">추가 매수 손익 효과</th>
              </tr>
            </thead>
            <tbody>
              ${sim.scenarios.map((sc) => {
                const mvTxt = `${sc.move > 0 ? '+' : ''}${Math.round(sc.move * 100)}% ${sc.move < 0 ? '추가 하락' : '반등'}`;
                return `<tr>
                  <td><b>${mvTxt}</b></td>
                  <td class="num muted">${fmtNav(sc.navFuture, dec)}${navUnit}</td>
                  <td class="num ${sc.holdProfit >= 0 ? 'pos' : 'neg'}">${M.eokMan(sc.holdProfit, { sign: true })} (${sc.holdRate >= 0 ? '+' : ''}${M.pct(sc.holdRate)})</td>
                  <td class="num ${sc.dcaProfit >= 0 ? 'pos' : 'neg'}"><b>${M.eokMan(sc.dcaProfit, { sign: true })} (${sc.dcaRate >= 0 ? '+' : ''}${M.pct(sc.dcaRate)})</b></td>
                  <td class="num ${sc.extraGain >= 0 ? 'pos' : 'neg'}"><b>${M.eokMan(sc.extraGain, { sign: true })}</b></td>
                </tr>`;
              }).join('')}
            </tbody>
          </table></div>
          <p class="muted" style="margin-top:8px">선취·환매 수수료 및 세금 제외 단순 계산입니다. 추가 하락(-10%) 시 투입 원금 확대만큼 절대 손실액도 커지므로 분할 매수 한도를 함께 고려하세요.</p>`;

        resEl.querySelectorAll('[data-dca-tgt]').forEach((b) => {
          b.onclick = () => {
            st.targetRate = Number(b.dataset.dcaTgt) || -20;
            saveUI();
            paintResult();
          };
        });
      };

      selEl.onchange = () => { st.targetId = selEl.value; saveUI(); paintResult(); };
      amtEl.oninput = () => {
        const v = Number(amtEl.value) || 0;
        qa('#dcaQuickAmts button').forEach((b) => b.classList.toggle('is-active', Number(b.dataset.dcaAmt) === v));
        saveUI();
        paintResult();
      };
      qa('#dcaQuickAmts button').forEach((b) => {
        b.onclick = () => {
          amtEl.value = b.dataset.dcaAmt;
          qa('#dcaQuickAmts button').forEach((x) => x.classList.toggle('is-active', x === b));
          saveUI();
          paintResult();
        };
      });
      paintResult();
    },
  });
}

/* ================= 2탭: 소비·카드 (금융앱형 요약 · 카드 기간별 실적 조회 팝업 · 내역 아카이브) ================= */
export function spendView() {
  const sub = state.ui.spendSub === 'archive' ? 'archive' : 'trend';
  state.ui.spendSub = sub;
  const mos = M.months();
  if (!mos.length) {
    return `<div class="card"><h2>아직 업로드된 소비·카드 내역이 없습니다</h2>
      <p class="muted">하단 <b>업데이트</b> 탭에서 마이데이터 엑셀이나 카드 명세서를 올리면 월별 소비·카드 추세와 아카이브가 자동으로 채워집니다.</p>
      <div class="btn-row" style="margin-top:12px">
        <button class="btn btn-primary" id="gotoUploadEmpty">업데이트 탭으로 이동</button>
      </div></div>`;
  }
  const cur = state.ui.month && mos.includes(state.ui.month) ? state.ui.month : mos[mos.length - 1];
  state.ui.month = cur;
  const curIdx = mos.indexOf(cur);

  const subBar = `<div class="subnav-bar">
    <div class="subnav" role="tablist">
      <button type="button" data-spend-sub="trend" class="${sub === 'trend' ? 'is-active' : ''}">📊 소비 · 카드 요약</button>
      <button type="button" data-spend-sub="archive" class="${sub === 'archive' ? 'is-active' : ''}">🗂️ 내역 아카이브</button>
    </div>
    <div class="btn-row">
      <button type="button" class="btn btn-primary" id="btnOpenCardPerf" style="font-size:12.5px;padding:6px 12px">🎯 기간별 카드 실적</button>
      ${sub === 'trend' ? `
        <div class="month-bar">
          <button type="button" id="spPrevMo" ${curIdx <= 0 ? 'disabled' : ''} aria-label="이전 달">‹</button>
          <select id="monthPick" aria-label="기준 월">${mos.map((m) => `<option value="${m}" ${m === cur ? 'selected' : ''}>${m}</option>`).join('')}</select>
          <button type="button" id="spNextMo" ${curIdx >= mos.length - 1 ? 'disabled' : ''} aria-label="다음 달">›</button>
        </div>
      ` : `<button type="button" class="btn" id="btnAddManualTx" style="font-size:12.5px;padding:6px 11px">+ 수기 추가</button>`}
    </div>
  </div>`;

  return subBar + (sub === 'trend' ? spendTrendHtml(cur, mos) : transactionsHtml());
}

function spendTrendHtml(cur, mos) {
  const totals = M.monthTotals();
  const avgBase = M.fullMonths().filter((mo) => mo < cur).slice(-2);
  const avg = (key) => (avgBase.length
    ? avgBase.reduce((s, mo) => s + (totals.get(mo)?.[key] || 0), 0) / avgBase.length : 0);

  const row = totals.get(cur) || { 고정비: 0, 변동비: 0, 일회성: 0, income: 0, incomeMain: 0 };
  const spend = row.고정비 + row.변동비;
  const avgSpend = avg('고정비') + avg('변동비');
  const diff = avgSpend ? spend - avgSpend : 0;
  const once = M.categoryTotalsFor(cur).filter((r) => r.major === '일회성');
  const onceSum = once.reduce((s, x) => s + x.amount, 0);
  const incOnce = !!state.ui.cardTrendOnce;
  const cardTrends = M.cardMonthlyTrends({ anchorMonth: cur, count: 6, includeOnce: incOnce });
  const catRows = M.categoryTotalsFor(cur).filter((r) => r.major !== '일회성');
  const topCats = catRows.slice(0, 6);
  const maxCatAmt = Math.max(1, topCats[0]?.amount || 0);

  // 선택 월(cur)에 실제 사용액이 있거나 최근 주력인 카드 리스트
  const sortedCards = [...cardTrends.cards].sort((a, b) => (b.lastAmt - a.lastAmt) || (b.recentSum - a.recentSum));

  const cardRowsHtml = sortedCards.map((c) => {
    const goals = state.ui.cardGoals || {};
    const isAnnual = /본보이|메리어트|프레스티지/i.test(c.name || '');
    const goal = Number(goals[c.id]) || (isAnnual ? 12000000 : (/현대|아멕스|Platinum/i.test(c.name) ? 500000 : (/EV|신한/i.test(c.name) ? 300000 : 0)));
    const refAmt = isAnnual ? c.yearTotal : c.lastAmt;
    const pct = goal > 0 ? Math.min(100, Math.round((refAmt / goal) * 100)) : 0;
    const brandChar = /본보이|삼성/.test(c.name) ? 'S' : /현대|아멕스/i.test(c.name) ? 'H' : /신한|EV/i.test(c.name) ? 'E' : '💳';
    return `<button type="button" class="bank-row" data-open-cardperf="${esc(c.id)}">
      <div class="bank-row-left">
        <div class="bank-ico ${c.lastAmt > 0 ? '' : 'muted'}">${brandChar}</div>
        <div class="bank-title-wrap">
          <div class="bank-title">
            <span>${esc(c.shortName)}</span>
            <span class="chip">${esc(M.userName(c.owner))}</span>
            ${goal > 0 ? `<span class="badge ${refAmt >= goal ? 'badge-good' : 'badge-muted'}">${isAnnual ? '연간' : '월'} 목표 ${M.eokMan(goal)} 중 ${pct}%</span>` : ''}
          </div>
          <div class="bank-desc">최근 ${cardTrends.yearMonthCount}개월 누적 ${M.eokMan(c.yearTotal)} · 월평균 ${M.eokMan(c.avg)} · 눌러서 기간별 실적 조회</div>
        </div>
      </div>
      <div class="bank-row-right">
        <div>
          <div class="bank-amt">${c.lastAmt ? M.eokMan(c.lastAmt) : '0원'}</div>
          <div class="bank-amt-sub">${monthLabel(cur)} 이용액</div>
        </div>
        <span class="bank-chev">›</span>
      </div>
    </button>`;
  }).join('');

  const topCatRowsHtml = topCats.length ? topCats.map((c, idx) => {
    const sharePct = spend > 0 ? Math.round((c.amount / spend) * 100) : 0;
    const barW = Math.max(4, Math.round((c.amount / maxCatAmt) * 100));
    return `<button type="button" class="bank-row" data-drill-cat="${esc(c.id)}" style="padding:10px 8px">
      <div class="bank-row-left">
        <div class="bank-ico ${c.major === '고정비' ? 'muted' : ''}" style="width:32px;height:32px;font-size:13px">${idx + 1}</div>
        <div class="bank-title-wrap">
          <div class="bank-title" style="font-size:14px">
            <span>${esc(c.name)}</span>
            <span class="muted" style="font-size:11.5px;font-weight:600">${c.major} · ${sharePct}%</span>
          </div>
          <div class="mini-bar" style="margin-top:5px"><i style="width:${barW}%;background:${c.major === '고정비' ? 'var(--series-1)' : 'var(--series-2)'}"></i></div>
        </div>
      </div>
      <div class="bank-row-right">
        <div>
          <div class="bank-amt" style="font-size:15.5px" title="${esc(M.won(c.amount))}">${M.eokMan(c.amount)}</div>
          <div class="bank-amt-sub">${M.won(c.amount)}</div>
        </div>
        <span class="bank-chev">›</span>
      </div>
    </button>`;
  }).join('') : '<p class="muted">이번 달 소비 내역이 없습니다.</p>';

  return `
  <div class="grid" style="margin-bottom:14px">
    <div class="tile tap" data-drill-tile="all_spend" role="button" tabindex="0">
      <div class="label">${monthLabel(cur)} 일상 소비</div>
      <div class="value" title="${esc(M.won(spend))}">${M.eokMan(spend)}</div>
      <div class="sub ${diff > 0 ? 'neg' : 'pos'}">${avgSpend ? `직전 평균 대비 ${diff > 0 ? '+' : ''}${M.eokMan(diff)}` : M.won(spend)}</div>
    </div>
    <div class="tile tap" data-drill-tile="고정비" role="button" tabindex="0">
      <div class="label">고정비 ›</div>
      <div class="value" title="${esc(M.won(row.고정비))}">${M.eokMan(row.고정비)}</div>
      <div class="sub">대출이자·보험·통신·구독</div>
    </div>
    <div class="tile tap" data-drill-tile="변동비" role="button" tabindex="0">
      <div class="label">변동비 ›</div>
      <div class="value" title="${esc(M.won(row.변동비))}">${M.eokMan(row.변동비)}</div>
      <div class="sub">식비·쇼핑·차량·육아</div>
    </div>
    <div class="tile tap" data-drill-tile="income" role="button" tabindex="0">
      <div class="label">정기 수입 ›</div>
      <div class="value" title="${esc(M.won(row.incomeMain))}">${M.eokMan(row.incomeMain)}</div>
      <div class="sub ${row.incomeMain - spend >= 0 ? 'pos' : 'neg'}">잉여 ${M.eokMan(row.incomeMain - spend, { sign: true })}${row.income - row.incomeMain ? ` · 일회성 +${M.eokMan(row.income - row.incomeMain)}` : ''}</div>
    </div>
  </div>

  ${onceSum > 0 ? `<div class="sold-strip" style="margin-bottom:12px">
    <div><span class="badge badge-warn" style="margin-right:6px">일회성 분리</span><b>${monthLabel(cur)} 일회성 큰 지출 ${M.eokMan(onceSum)}</b> <span class="muted">(${M.won(onceSum)} · 월 평균 왜곡 방지를 위해 별도 분리됨)</span></div>
    <button type="button" class="chip tap-chip" data-drill-major="일회성">내역 보기 ›</button>
  </div>` : ''}

  ${sortedCards.length ? `
  <div class="card">
    <div class="card-head">
      <div>
        <h2>내 카드 이용액 · 실적 조회</h2>
        <div class="muted">카드를 누르면 원하는 기간(발급일~오늘, 전월 등)의 결제 총액과 연회비·세금 제외 실적을 계산합니다</div>
      </div>
      <div class="btn-row">
        <button type="button" class="btn" id="btnOpenCard6Mo" style="font-size:12.5px;padding:6px 11px">📊 6개월 카드 추세 표·그래프</button>
      </div>
    </div>
    <div class="bank-list">${cardRowsHtml}</div>
  </div>` : ''}

  <div class="row-2" style="align-items:stretch;margin-bottom:14px">
    <div class="card" style="margin-bottom:0;display:flex;flex-direction:column;justify-content:space-between">
      <div>
        <div class="card-head">
          <h2>월별 소비 · 수입 추세</h2>
          <span class="muted">막대 클릭 시 내역 이동</span>
        </div>
        <div class="chart-box" style="height:260px"><canvas id="chartMonthly"></canvas></div>
      </div>
    </div>
    <div class="card" style="margin-bottom:0">
      <div class="card-head">
        <h2>${monthLabel(cur)} 주요 지출 TOP 6</h2>
        <button type="button" class="btn btn-quiet" id="btnOpenAllCatChart" style="font-size:12px;padding:5px 10px">전체 차트 (${catRows.length}) ›</button>
      </div>
      <div class="bank-list">${topCatRowsHtml}</div>
    </div>
  </div>

  <div class="menu-grid">
    <button type="button" class="menu-tile" id="menuCardPerf">
      <div class="menu-tile-left">
        <div class="menu-tile-ico">🎯</div>
        <div>
          <div class="menu-tile-title">기간별 카드 실적 계산기</div>
          <div class="menu-tile-sub">임의 날짜 구간 · 연회비/세금 제외 토글</div>
        </div>
      </div>
      <span class="bank-chev">›</span>
    </button>
    <button type="button" class="menu-tile" id="menuCard6Mo">
      <div class="menu-tile-left">
        <div class="menu-tile-ico">💳</div>
        <div>
          <div class="menu-tile-title">카드별 6개월 사용량 비교</div>
          <div class="menu-tile-sub">월별 추세 그래프 및 전체 카드 비교표</div>
        </div>
      </div>
      <span class="bank-chev">›</span>
    </button>
    <button type="button" class="menu-tile" id="menuMonthReport">
      <div class="menu-tile-left">
        <div class="menu-tile-ico">📄</div>
        <div>
          <div class="menu-tile-title">${monthLabel(cur)} 증감 · 정기구독 점검</div>
          <div class="menu-tile-sub">전월 대비 증감, 반복 구독, 요약문 복사</div>
        </div>
      </div>
      <span class="bank-chev">›</span>
    </button>
  </div>`;
}

/** 특정 카드 · 임의 기간 결제 총액 및 실적 인정 추정액 조회 팝업 모달 */
function openCardPerfModal(initialTargetId = '') {
  const targets = M.cardPerfTargets();
  if (!targets.length) {
    toast('등록된 개인 카드 내역이 아직 없습니다.');
    return;
  }
  const td = today();
  const curYm = td.slice(0, 7);
  const [cy, cm] = curYm.split('-').map(Number);
  const prevYm = cm === 1 ? `${cy - 1}-12` : `${cy}-${String(cm - 1).padStart(2, '0')}`;
  const lastDayOf = (ym) => {
    const [y, m] = ym.split('-').map(Number);
    return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
  };
  const shiftMonthsIso = (iso, deltaMo) => {
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(y, m - 1 + deltaMo, d);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  };

  const st = (state.ui.cardPerf ||= {
    targetId: targets[0].id,
    preset: '',
    fromDate: `${curYm}-01`,
    toDate: td,
    excludeAnnualFee: true,
    excludeTax: true,
    excludeHousing: false,
    excludeInsurance: false,
  });
  state.ui.cardGoals ||= {};

  const applyPresetDates = (tgt, preset) => {
    if (preset === 'this_month') return { from: `${curYm}-01`, to: td };
    if (preset === 'last_month') return { from: `${prevYm}-01`, to: lastDayOf(prevYm) };
    if (preset === '3m') return { from: shiftMonthsIso(td, -3), to: td };
    if (preset === 'ytd') return { from: `${cy}-01-01`, to: td };
    if (preset === '1y') return { from: shiftMonthsIso(td, -12), to: td };
    if (preset === 'first') return { from: tgt?.firstDate || `${cy}-01-01`, to: td };
    return { from: st.fromDate || `${curYm}-01`, to: st.toDate || td };
  };

  if (initialTargetId && targets.some((t) => t.id === initialTargetId)) {
    st.targetId = initialTargetId;
    const picked = targets.find((t) => t.id === initialTargetId);
    st.preset = picked?.isAnnualCard ? 'first' : 'this_month';
    const dRange = applyPresetDates(picked, st.preset);
    st.fromDate = dRange.from;
    st.toDate = dRange.to;
  } else if (!targets.some((t) => t.id === st.targetId)) {
    st.targetId = targets[0].id;
    st.preset = targets[0].isAnnualCard ? 'first' : 'this_month';
    const dRange = applyPresetDates(targets[0], st.preset);
    st.fromDate = dRange.from;
    st.toDate = dRange.to;
  }

  const presets = [
    ['this_month', '이번 달'],
    ['last_month', '지난달'],
    ['first', '첫 사용일~오늘 (연간실적)'],
    ['3m', '최근 3개월'],
    ['ytd', '올해 누적'],
    ['1y', '최근 1년'],
  ];
  const goalQuick = [
    [300000, '30만'],
    [500000, '50만'],
    [1000000, '100만'],
    [12000000, '1,200만'],
    [24000000, '2,400만'],
  ];

  openBankModal({
    title: '🎯 카드별 기간 결제 · 실적 조회',
    subtitle: '원하는 날짜 구간의 총 결제액과 연회비·세금 등 실적 제외 차감액을 계산합니다',
    size: 'wide',
    bodyHtml: `
      <div class="row-2" style="margin-bottom:8px">
        <label class="field" style="margin-bottom:4px">조회할 카드
          <select id="cpCard">
            ${targets.map((t) => `<option value="${esc(t.id)}" ${t.id === st.targetId ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}
          </select>
        </label>
        <label class="field" style="margin-bottom:4px">목표 실적 금액 (원)
          <input id="cpGoal" type="number" inputmode="numeric" step="100000" min="0" placeholder="예: 500000 또는 12000000">
        </label>
      </div>
      <div class="pick" id="cpGoalPick" style="margin-bottom:10px">
        <span class="muted" style="align-self:center;margin-right:4px">목표 빠른선택</span>
        ${goalQuick.map(([v, lbl]) => `<button type="button" data-cp-goal="${v}" style="padding:4px 10px;font-size:12px">${lbl}</button>`).join('')}
      </div>

      <div class="field-label">조회 기간 선택</div>
      <div class="pick" id="cpPresetPick" style="margin-bottom:8px">
        ${presets.map(([k, lbl]) => `<button type="button" data-cp-preset="${k}" class="${st.preset === k ? 'is-active' : ''}" style="padding:5px 11px;font-size:12.5px">${lbl}</button>`).join('')}
      </div>
      <div class="row-2" style="margin-bottom:10px">
        <label class="field" style="margin-bottom:4px">시작일
          <input type="date" id="cpFrom" value="${esc(st.fromDate)}">
        </label>
        <label class="field" style="margin-bottom:4px">종료일
          <input type="date" id="cpTo" value="${esc(st.toDate)}">
        </label>
      </div>

      <div class="field-label">카드사 실적 제외 항목 (클릭하여 제외/포함 전환)</div>
      <div class="filter-chips" id="cpExclChips">
        <button type="button" class="filter-chip ${st.excludeAnnualFee ? 'is-on' : ''}" data-cp-excl="excludeAnnualFee">${st.excludeAnnualFee ? '✓ ' : ''}연회비 제외</button>
        <button type="button" class="filter-chip ${st.excludeTax ? 'is-on' : ''}" data-cp-excl="excludeTax">${st.excludeTax ? '✓ ' : ''}세금·공과금 제외</button>
        <button type="button" class="filter-chip ${st.excludeHousing ? 'is-on' : ''}" data-cp-excl="excludeHousing">${st.excludeHousing ? '✓ ' : ''}관리비·도시가스 제외</button>
        <button type="button" class="filter-chip ${st.excludeInsurance ? 'is-on' : ''}" data-cp-excl="excludeInsurance">${st.excludeInsurance ? '✓ ' : ''}보험료 제외</button>
      </div>

      <div id="cpResult"></div>
    `,
    onMount: ({ q, qa, close }) => {
      const cardEl = q('#cpCard');
      const goalEl = q('#cpGoal');
      const fromEl = q('#cpFrom');
      const toEl = q('#cpTo');
      const resEl = q('#cpResult');

      const syncGoalInput = () => {
        const tgt = targets.find((t) => t.id === cardEl.value) || targets[0];
        const saved = state.ui.cardGoals[tgt.id];
        const gVal = saved != null ? Number(saved) : (tgt.defaultGoal || 500000);
        goalEl.value = gVal;
        qa('[data-cp-goal]').forEach((b) => b.classList.toggle('is-active', Number(b.dataset.cpGoal) === gVal));
      };

      const paint = () => {
        st.targetId = cardEl.value;
        st.fromDate = fromEl.value;
        st.toDate = toEl.value;
        const goal = Math.max(0, Number(goalEl.value) || 0);
        state.ui.cardGoals[st.targetId] = goal;
        saveUI();

        const sum = M.cardPeriodSummary({
          targetId: st.targetId,
          fromDate: st.fromDate,
          toDate: st.toDate,
          excludeAnnualFee: st.excludeAnnualFee,
          excludeTax: st.excludeTax,
          excludeHousing: st.excludeHousing,
          excludeInsurance: st.excludeInsurance,
        });

        const pct = goal > 0 ? Math.min(100, Math.round((sum.recognizedSum / goal) * 1000) / 10) : 0;
        const remain = goal > 0 ? goal - sum.recognizedSum : 0;
        const exclParts = [];
        if (sum.exclDetail.annualFee) exclParts.push(`연회비 ${M.eokMan(sum.exclDetail.annualFee)}`);
        if (sum.exclDetail.tax) exclParts.push(`세금 ${M.eokMan(sum.exclDetail.tax)}`);
        if (sum.exclDetail.housing) exclParts.push(`관리비·가스 ${M.eokMan(sum.exclDetail.housing)}`);
        if (sum.exclDetail.insurance) exclParts.push(`보험 ${M.eokMan(sum.exclDetail.insurance)}`);

        resEl.innerHTML = `
          <div class="perf-hero">
            <div class="perf-hero-grid">
              <div>
                <div class="perf-hero-kicker">실적 인정 추정액 (${esc(st.fromDate || '처음')} ~ ${esc(st.toDate || '오늘')} · ${sum.recognizedCount}건)</div>
                <div class="perf-hero-val">${M.eokMan(sum.recognizedSum)}</div>
                <div class="perf-hero-exact">정확한 금액 ${M.won(sum.recognizedSum)}</div>
              </div>
              <div style="text-align:right">
                <div class="perf-hero-kicker">기간 내 총 결제액 (${sum.count}건)</div>
                <div style="font-size:20px;font-weight:800;margin-top:3px">${M.eokMan(sum.grossSum)}</div>
                <div class="perf-hero-exact">${sum.excludedSum
                  ? `실적 제외 −${M.eokMan(sum.excludedSum)} (${exclParts.join(' · ')})`
                  : M.won(sum.grossSum)}</div>
              </div>
            </div>
            ${goal > 0 ? `
              <div class="perf-bar-track ${remain <= 0 ? 'done' : ''}"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>
              <div class="perf-goal-meta">
                <span>목표 <b>${M.eokMan(goal)}</b> 대비 <b>${pct.toFixed(1)}%</b></span>
                <span>${remain <= 0
                  ? `<b>✓ 목표 달성 완료 (+${M.eokMan(-remain)} 초과)</b>`
                  : `목표까지 <b>${M.eokMan(remain)}</b> (${M.won(remain)}) 남음`}</span>
              </div>
            ` : ''}
          </div>

          ${sum.byMonth.length > 1 ? `
            <div style="margin-bottom:10px">
              <div class="field-label">월별 인정 실적 추이</div>
              <div style="display:flex;flex-wrap:wrap;gap:6px">
                ${sum.byMonth.map((m) => `<span class="chip" style="font-size:12px;padding:4px 10px">${esc(m.month)} · <b>${M.eokMan(m.sum)}</b></span>`).join('')}
              </div>
            </div>
          ` : ''}

          ${sum.byCat.length ? `
            <div style="margin-bottom:10px">
              <div class="field-label">주요 소비 카테고리 (실적 인정분)</div>
              <div style="display:flex;flex-wrap:wrap;gap:6px">
                ${sum.byCat.slice(0, 6).map((c) => `<span class="chip" style="font-size:12px;padding:4px 10px">${esc(c.name)} <b>${M.eokMan(c.sum)}</b></span>`).join('')}
              </div>
            </div>
          ` : ''}

          <div class="btn-row" style="justify-content:space-between;margin-bottom:8px">
            <span class="muted">기간 내 결제 내역 (${sum.rows.length}건${sum.rows.length > 80 ? ' 중 최근 80건 미리보기' : ''})</span>
            <button type="button" class="btn btn-quiet" id="cpJumpArchive" style="font-size:12px;padding:5px 10px">🗂️ 아카이브에서 전체 열기 ›</button>
          </div>
          ${sum.rows.length ? `
            <div class="table-wrap" style="max-height:240px;overflow:auto;border:1px solid var(--line);border-radius:10px">
              <table>
                <thead><tr><th>날짜</th><th>가맹점</th><th>분류</th><th class="num">결제액</th></tr></thead>
                <tbody>${sum.rows.slice(0, 80).map((r) => `<tr class="${r.exclReason ? 'is-excluded' : ''}">
                  <td>${esc(r.tx.date.slice(5))}</td>
                  <td style="white-space:normal">${esc(r.tx.merchant)}${r.exclReason ? ` <span class="badge badge-warn">제외: ${esc(r.exclReason)}</span>` : ''}</td>
                  <td>${esc(M.categoryName(r.tx.categoryId))}</td>
                  <td class="num ${r.amt < 0 ? 'pos' : ''}"><b>${M.won(r.amt)}</b></td>
                </tr>`).join('')}</tbody>
              </table>
            </div>
          ` : '<p class="muted">선택한 기간에 결제된 카드 내역이 없습니다.</p>'}
        `;

        const jumpBtn = q('#cpJumpArchive');
        if (jumpBtn) {
          jumpBtn.onclick = () => {
            const tgt = sum.target;
            state.ui.view = 'spend';
            state.ui.spendSub = 'archive';
            state.ui.fromDash = true;
            state.ui.filter = {
              ...newFilter(''),
              from: st.fromDate,
              to: st.toDate,
              acct: tgt && !tgt.isGroup ? tgt.id : '',
              accts: tgt && tgt.isGroup && tgt.id !== 'grp_all_cards' ? tgt.accountIds : (tgt?.id === 'grp_all_cards' ? tgt.accountIds : null),
            };
            saveUI();
            close();
            render();
            window.scrollTo(0, 0);
          };
        }
      };

      syncGoalInput();
      cardEl.onchange = () => {
        const tgt = targets.find((t) => t.id === cardEl.value) || targets[0];
        st.preset = tgt.isAnnualCard ? 'first' : 'this_month';
        const dRange = applyPresetDates(tgt, st.preset);
        fromEl.value = dRange.from;
        toEl.value = dRange.to;
        qa('[data-cp-preset]').forEach((b) => b.classList.toggle('is-active', b.dataset.cpPreset === st.preset));
        syncGoalInput();
        paint();
      };
      goalEl.oninput = () => {
        const v = Number(goalEl.value) || 0;
        qa('[data-cp-goal]').forEach((b) => b.classList.toggle('is-active', Number(b.dataset.cpGoal) === v));
        paint();
      };
      qa('[data-cp-goal]').forEach((b) => {
        b.onclick = () => {
          goalEl.value = b.dataset.cpGoal;
          qa('[data-cp-goal]').forEach((x) => x.classList.toggle('is-active', x === b));
          paint();
        };
      });
      qa('[data-cp-preset]').forEach((b) => {
        b.onclick = () => {
          st.preset = b.dataset.cpPreset;
          const tgt = targets.find((t) => t.id === cardEl.value) || targets[0];
          const dRange = applyPresetDates(tgt, st.preset);
          fromEl.value = dRange.from;
          toEl.value = dRange.to;
          qa('[data-cp-preset]').forEach((x) => x.classList.toggle('is-active', x === b));
          paint();
        };
      });
      const onCustomDate = () => {
        st.preset = 'custom';
        qa('[data-cp-preset]').forEach((x) => x.classList.remove('is-active'));
        paint();
      };
      fromEl.onchange = onCustomDate;
      toEl.onchange = onCustomDate;
      qa('[data-cp-excl]').forEach((b) => {
        b.onclick = () => {
          const key = b.dataset.cpExcl;
          st[key] = !st[key];
          b.classList.toggle('is-on', st[key]);
          const baseTxt = b.textContent.replace(/^✓\s*/, '');
          b.textContent = (st[key] ? '✓ ' : '') + baseTxt;
          paint();
        };
      });

      paint();
    },
  });
}

/** 카드별 6개월 사용량 비교 그래프·표 팝업 모달 */
function openCard6MoModal(cur, drillFn) {
  openBankModal({
    title: '💳 카드별 6개월 사용량 추세 비교',
    subtitle: '회사 경비(집계 제외)를 뺀 가계 카드별 월간 결제 추이입니다',
    size: 'xwide',
    bodyHtml: `
      <div style="display:flex;justify-content:flex-end;margin-bottom:10px">
        <div class="segmented" id="mCardOnceToggle">
          <button type="button" data-m-once="0" class="${!state.ui.cardTrendOnce ? 'is-active' : ''}">일상 소비</button>
          <button type="button" data-m-once="1" class="${state.ui.cardTrendOnce ? 'is-active' : ''}">일회성 포함 (총결제)</button>
        </div>
      </div>
      <div id="mCard6MoBody"></div>
    `,
    onMount: ({ q, qa, close }) => {
      const paint = () => {
        const incOnce = !!state.ui.cardTrendOnce;
        const ct = M.cardMonthlyTrends({ anchorMonth: cur, count: 6, includeOnce: incOnce });
        const body = q('#mCard6MoBody');
        body.innerHTML = `
          <div class="chart-box compact" style="margin-bottom:14px"><canvas id="mChartCardTrend"></canvas></div>
          <div class="table-wrap"><table class="sticky-first">
            <thead>
              <tr>
                <th>카드명</th>
                ${ct.months.map((m) => `<th class="num">${monthLabel(m)}</th>`).join('')}
                <th class="num">월평균</th>
                <th class="num">최근 ${ct.yearMonthCount}개월 누적</th>
              </tr>
            </thead>
            <tbody>
              ${ct.cards.map((c) => `<tr>
                <td class="tap-cell" data-mdrill-card="${esc(c.id)}" data-mdrill-mo="">
                  <b>${esc(c.shortName)}</b>
                  <div class="muted">${esc(M.userName(c.owner))}</div>
                </td>
                ${c.monthly.map((v, mi) => `<td class="num tap-cell" data-mdrill-card="${esc(c.id)}" data-mdrill-mo="${esc(ct.months[mi])}">
                  ${v ? M.eokMan(v) : '<span class="muted">-</span>'}
                </td>`).join('')}
                <td class="num"><b>${M.eokMan(c.avg)}</b></td>
                <td class="num" title="${esc(M.won(c.yearTotal))}"><b>${M.eokMan(c.yearTotal)}</b></td>
              </tr>`).join('')}
              <tr>
                <td><b>카드 합계</b></td>
                ${ct.monthTotals.map((v) => `<td class="num"><b>${v ? M.eokMan(v) : '-'}</b></td>`).join('')}
                <td class="num muted">-</td>
                <td class="num"><b>${M.eokMan(ct.cards.reduce((s, c) => s + c.yearTotal, 0))}</b></td>
              </tr>
            </tbody>
          </table></div>
        `;
        requestAnimationFrame(() => {
          cardTrendChart(q('#mChartCardTrend'), {
            labels: ct.months.map(monthLabel),
            cards: ct.cards,
            onPick: (mi, di) => {
              const card = ct.cards[di];
              const mo = ct.months[mi];
              if (card && mo && drillFn) { close(); drillFn({ month: mo, acct: card.id }); }
            },
          });
        });
        body.querySelectorAll('[data-mdrill-card]').forEach((cell) => {
          cell.onclick = () => {
            if (drillFn) {
              close();
              drillFn({ month: cell.dataset.mdrillMo || '', acct: cell.dataset.mdrillCard });
            }
          };
        });
      };
      qa('[data-m-once]').forEach((b) => {
        b.onclick = () => {
          state.ui.cardTrendOnce = b.dataset.mOnce === '1';
          qa('[data-m-once]').forEach((x) => x.classList.toggle('is-active', x === b));
          saveUI();
          paint();
        };
      });
      paint();
    },
  });
}

/** 전체 카테고리 소비 막대 그래프 팝업 모달 */
function openAllCategoryChartModal(cur, mos, drillFn) {
  const rows = M.categoryTotalsFor(cur).filter((r) => r.major !== '일회성');
  const prevMo = mos[mos.indexOf(cur) - 1];
  const prev = prevMo ? new Map(M.categoryTotalsFor(prevMo).map((r) => [r.id, r.amount])) : null;
  openBankModal({
    title: `📊 ${monthLabel(cur)} 전체 카테고리별 소비`,
    subtitle: `막대를 누르면 해당 카테고리 내역으로 이동합니다${prevMo ? ` (괄호는 ${monthLabel(prevMo)} 대비 증감)` : ''}`,
    size: 'wide',
    bodyHtml: `
      <div class="chart-box tall"><canvas id="mChartCategory"></canvas></div>
      <div class="legend">
        <span><i style="background:var(--series-1)"></i>고정비</span>
        <span><i style="background:var(--series-2)"></i>변동비</span>
      </div>
    `,
    onMount: ({ q, close }) => {
      requestAnimationFrame(() => {
        categoryChart(q('#mChartCategory'), rows, {
          compare: prev,
          onPick: (r) => { if (drillFn) { close(); drillFn({ month: cur, cat: r.id }); } },
        });
      });
    },
  });
}

/** 월별 증감 분석 · 반복 고정구독 점검 · 요약 리포트 복사 팝업 모달 */
function openMonthlyReportModal(cur, drillFn) {
  const rep = M.report(cur);
  const upDownTbl = (list, positive) => (list.length ? `<div class="table-wrap"><table><tbody>
    ${list.map((c) => `<tr class="tap-row" data-mrep-cat="${esc(c.id)}"><td><b>${esc(c.name)}</b> ›</td>
      <td class="num ${positive ? 'neg' : 'pos'}"><b>${c.diff > 0 ? '+' : ''}${M.eokMan(c.diff)}</b></td>
      <td class="num muted">${M.eokMan(c.now)} (평균 ${M.eokMan(c.avg)})</td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted">평균 대비 큰 변동 항목이 없습니다.</p>');

  openBankModal({
    title: `📄 ${monthLabel(cur)} 소비 증감 분석 · 정기구독 점검`,
    subtitle: '직전 평균 대비 변동 항목, 상위 지출, 3개월 이상 반복되는 구독 결제입니다',
    size: 'xwide',
    bodyHtml: `
      <div class="row-2" style="margin-bottom:14px">
        <div>
          <h3>평균 대비 늘어난 항목</h3>
          ${upDownTbl(rep.changes.filter((c) => c.diff > 0).slice(0, 5), true)}
        </div>
        <div>
          <h3>평균 대비 줄어든 항목</h3>
          ${upDownTbl(rep.changes.filter((c) => c.diff < 0).slice(-5).reverse(), false)}
        </div>
      </div>

      ${rep.big.length ? `<h3>${monthLabel(cur)} 상위 5대 지출 (일회성 제외)</h3>
        <div class="table-wrap" style="margin-bottom:14px"><table>
          <thead><tr><th>날짜</th><th>가맹점</th><th>카테고리</th><th class="num">금액</th></tr></thead>
          <tbody>${rep.big.map((b) => `<tr><td>${b.date.slice(5)}</td><td>${esc(b.merchant)}</td>
            <td>${esc(b.category)}</td><td class="num"><b>${M.eokMan(b.amount)}</b> <span class="muted">(${M.won(b.amount)})</span></td></tr>`).join('')}</tbody>
        </table></div>` : ''}

      ${rep.recurring.length ? `<h3>매달 반복되는 고정·구독 결제 (${rep.recurring.length}건 · 월 평균 합계 ${M.eokMan(rep.recurring.reduce((a, x) => a + x.perMonth, 0))})</h3>
        <div class="table-wrap" style="margin-bottom:14px"><table>
          <thead><tr><th>가맹점</th><th>카테고리</th><th class="num">월 평균</th><th class="num">감지 개월</th></tr></thead>
          <tbody>${rep.recurring.map((x) => `<tr><td style="white-space:normal">${esc(x.name)}</td>
            <td>${esc(M.categoryName(x.categoryId))}</td>
            <td class="num"><b>${M.won(x.perMonth)}</b></td><td class="num">${x.monthCount}개월</td></tr>`).join('')}</tbody>
        </table></div>` : ''}

      <div class="card-head" style="margin-top:8px">
        <h3 style="margin:0">텍스트 요약 리포트</h3>
        <button type="button" class="btn btn-primary" id="mCopyReport">요약 복사하기</button>
      </div>
      <pre id="mReportText" style="white-space:pre-wrap;font:13px/1.7 inherit;background:var(--subtle);border:1px solid var(--line);padding:12px;border-radius:10px;margin:6px 0 0">${esc(M.reportText(rep))}</pre>
    `,
    onMount: ({ q, qa, close }) => {
      qa('[data-mrep-cat]').forEach((tr) => {
        tr.onclick = () => { if (drillFn) { close(); drillFn({ month: cur, cat: tr.dataset.mrepCat }); } };
      });
      const copyBtn = q('#mCopyReport');
      if (copyBtn) {
        copyBtn.onclick = async () => {
          const text = q('#mReportText').textContent;
          try {
            await navigator.clipboard.writeText(text);
          } catch {
            const ta = document.createElement('textarea');
            ta.value = text; document.body.appendChild(ta); ta.select();
            document.execCommand('copy'); ta.remove();
          }
          toast('월별 요약 리포트를 복사했습니다.');
        };
      }
    },
  });
}

function transactionsHtml() {
  const f = (state.ui.filter ||= newFilter(thisMonth()));
  const mos = M.months();
  const rangeTxt = (f.from || f.to) ? `${f.from || '처음'} ~ ${f.to || '오늘'}` : '';
  const chips = [
    f.month && `${Number(f.month.slice(5))}월`,
    rangeTxt,
    f.type && f.type !== 'expense' && TYPES[f.type],
    f.major,
    f.cat && M.categoryName(f.cat),
    f.acct && acctLabel(f.acct),
    Array.isArray(f.accts) && f.accts.length > 1 && `선택 카드 ${f.accts.length}종 합산`,
  ].filter(Boolean);
  return `
  ${(state.ui.fromDash || rangeTxt || (Array.isArray(f.accts) && f.accts.length)) ? `<div class="drill-bar">
    <button class="btn btn-quiet" id="backDash" type="button">‹ 소비 · 카드 요약으로</button>
    <span>${chips.map((c) => `<span class="chip">${esc(c)}</span>`).join(' ')}</span>
    <button class="btn btn-quiet" id="clearFilter" type="button">필터 초기화</button>
  </div>` : ''}
  <div class="filters">
    <label class="field">기준 월
      <select id="fMonth"><option value="">기간 직접 지정 / 전체</option>
        ${mos.map((m) => `<option value="${m}" ${m === f.month ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
    <label class="field">시작일
      <input id="fFrom" type="date" value="${esc(f.from || '')}"></label>
    <label class="field">종료일
      <input id="fTo" type="date" value="${esc(f.to || '')}"></label>
    <label class="field">결제수단 (카드·통장)
      <select id="fAcct"></select></label>
    <label class="field">카테고리
      <select id="fCat"><option value="">전체</option>${catOptions(f.cat)}</select></label>
    <label class="field">종류
      <select id="fType"><option value="">전체</option>
        ${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${k === f.type ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label class="field">검색
      <input id="fQ" type="search" placeholder="가맹점·메모 검색" value="${esc(f.q)}"></label>
  </div>
  <details class="card fold" id="acctFold" ${state.ui.acctSumOpen ? 'open' : ''}>
    <summary><h2>결제수단별 합계</h2><span class="muted">현재 필터 기간 기준 · 클릭 시 해당 수단만 보기</span></summary>
    <div id="acctSum"></div>
  </details>
  <div class="card"><div id="txTable"></div></div>`;
}

function sumOf(list) {
  const tp = state.ui.filter.type || 'expense';
  const sign = tp === 'income' ? 1 : -1;
  const rows = list.filter((t) => t.type === tp && !t.excluded);
  return { label: TYPES[tp] || '합계', n: rows.length, sum: rows.reduce((a, t) => a + sign * t.amount, 0) };
}

function filteredTx({ skipAcct = false } = {}) {
  const f = state.ui.filter;
  const acctMatch = (t) => {
    if (skipAcct) return true;
    if (Array.isArray(f.accts) && f.accts.length) return f.accts.includes(t.accountId);
    if (!f.acct) return true;
    return f.acct === '_none' ? !t.accountId : t.accountId === f.acct;
  };
  return M.visibleTx().filter((t) => (!f.month || t.date.startsWith(f.month))
    && (!f.from || t.date >= f.from)
    && (!f.to || t.date <= f.to)
    && (!f.type || t.type === f.type)
    && (!f.cat || t.categoryId === f.cat)
    && acctMatch(t)
    && (!f.major || (t.type === 'expense' && M.majorOf(t.categoryId) === f.major))
    && (!f.q || (t.merchant || '').toLowerCase().includes(f.q.toLowerCase()) || (t.memo || '').toLowerCase().includes(f.q.toLowerCase())))
    .sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')));
}

function txTableHtml() {
  const list = filteredTx();
  const total = sumOf(list);
  const ed = editable();
  const rows = list.slice(0, 400).map((t) => `
    <tr data-id="${t.id}" class="tap-row ${t.excluded ? 'is-excluded' : ''}">
      <td>${t.date.slice(5)}</td>
      <td>${esc(M.userName(t.owner))}</td>
      <td title="${esc(M.accountName(t.accountId))}">${esc((M.accountName(t.accountId) || '').replace(/\(.*\)/, ''))}</td>
      <td style="white-space:normal;min-width:165px">${esc(t.merchant)}${t.memo ? ` <span class="chip">${esc(t.memo)}</span>` : ''}</td>
      <td class="num ${t.amount > 0 ? 'pos' : ''}"><b>${txAmt(t)}</b></td>
      <td>${ed ? `<select data-act="type">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${k === t.type ? 'selected' : ''}>${v}</option>`).join('')}</select>`
    : esc(TYPES[t.type] || t.type)}</td>
      <td>${ed ? `<select data-act="cat" ${t.type !== 'expense' ? 'disabled' : ''}>${catOptions(t.categoryId)}</select>`
    : (t.type === 'expense' ? esc(M.categoryName(t.categoryId)) : '<span class="muted">-</span>')}</td>
      ${ed ? `<td><input type="checkbox" data-act="excl" ${t.excluded ? 'checked' : ''} title="집계에서 제외"></td>
      <td><button class="btn btn-quiet" data-act="del" title="삭제" type="button">✕</button></td>` : `<td>${t.excluded ? '<span class="chip">제외</span>' : ''}</td>`}
    </tr>`).join('');
  return `<div class="card-head"><h2>아카이브 내역 ${list.length.toLocaleString('ko-KR')}건</h2>
    <span class="muted">${total.label} 합계 <b>${M.won(total.sum)}</b>${list.length > 400 ? ' · 최근 400건 표시' : ''} · 줄을 누르면 팝업에서 상세 보정</span></div>
    <div class="table-wrap"><table>
      <thead><tr><th>날짜</th><th>사용자</th><th>수단</th><th>내용</th><th class="num">금액</th><th>종류</th><th>카테고리</th>${ed ? '<th>제외</th><th></th>' : '<th></th>'}</tr></thead>
      <tbody>${rows}</tbody></table></div>`;
}

function acctSumHtml() {
  const f = state.ui.filter;
  const groups = new Map();
  filteredTx({ skipAcct: true }).forEach((t) => {
    const k = t.accountId || '_none';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  });
  const rows = [...groups.entries()].map(([k, list]) => ({ k, ...sumOf(list) }))
    .filter((r) => r.n).sort((a, b) => b.sum - a.sum);
  if (!rows.length) return '<p class="muted">해당 조건의 거래가 없습니다.</p>';
  const all = rows.reduce((a, r) => ({ n: a.n + r.n, sum: a.sum + r.sum }), { n: 0, sum: 0 });
  return `<div class="table-wrap"><table>
    <thead><tr><th>결제수단</th><th class="num">건수</th><th class="num">${rows[0].label}</th></tr></thead>
    <tbody>${rows.map((r) => `<tr data-acct="${r.k}" class="tap-row ${r.k === f.acct ? 'is-editing' : ''}">
      <td>${esc(acctLabel(r.k))}</td><td class="num">${r.n}</td><td class="num">${M.won(r.sum)}</td></tr>`).join('')}
    <tr><td><b>합계</b></td><td class="num">${all.n}</td><td class="num"><b>${M.won(all.sum)}</b></td></tr></tbody>
  </table></div>`;
}

const BIG_SPEND = 1000000;
const ONCE_QUESTION = "100만원이 넘는 지출입니다.\n가전·여행처럼 한 번만 있는 지출이면 '일회성 큰 지출'로 분류해 월 평균 왜곡을 막을까요?";

/** 달력 탭 없이 아카이브 화면 위에 바로 띄우는 깔끔한 거래 보정·추가 팝업 모달 */
function openTxModal(t = null, onSaved = null) {
  const root = document.getElementById('modalRoot') || document.body;
  const isEdit = !!t;
  const defaultOwner = t ? t.owner : (state.ui.user !== 'all' ? state.ui.user : state.data.users[0]?.id);
  const initType = t ? (t.type || 'expense') : 'expense';
  const initCat = t?.categoryId || 'food_grocery';
  const initAcct = t ? (t.accountId || '') : '';
  const initDate = t ? t.date : today();
  const initAmt = t ? Math.abs(t.amount) : '';

  const box = document.createElement('div');
  box.className = 'modal-backdrop';
  box.innerHTML = `<div class="modal" role="dialog" aria-modal="true">
    <div class="modal-head">
      <h2>${isEdit ? '내역 상세 보정' : '내역 수기 추가'}</h2>
      <button type="button" class="btn btn-quiet" data-m-close aria-label="닫기">✕</button>
    </div>
    <label class="field">가맹점 · 적요
      <input id="mMerchant" value="${esc(t?.merchant || '')}" placeholder="예: 가맹점명" autocomplete="off">
    </label>
    <div class="row-2">
      <label class="field">금액 (원)
        <input id="mAmt" type="number" inputmode="numeric" value="${initAmt}" placeholder="예: 34500">
      </label>
      <label class="field">종류
        <select id="mType">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${k === initType ? 'selected' : ''}>${v}</option>`).join('')}</select>
      </label>
    </div>
    <div class="row-2">
      <label class="field">카테고리
        <select id="mCat" ${initType !== 'expense' ? 'disabled' : ''}>${catOptions(initCat)}</select>
      </label>
      <label class="field">날짜
        <input id="mDate" type="date" value="${esc(initDate)}">
      </label>
    </div>
    <div class="row-2">
      <label class="field">결제수단
        <select id="mAcct">
          <option value="">현금·기타</option>
          ${state.data.accounts.map((a) => `<option value="${esc(a.id)}" ${a.id === initAcct ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
        </select>
      </label>
      <label class="field">사용자
        <select id="mOwner">${state.data.users.map((u) => `<option value="${esc(u.id)}" ${u.id === defaultOwner ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>
      </label>
    </div>
    <label class="field">메모
      <input id="mMemo" value="${esc(t?.memo || '')}" placeholder="선택 입력">
    </label>
    <label class="chk-box" style="font-size:13.5px;margin:6px 0 14px">
      <input type="checkbox" id="mExcl" ${t?.excluded ? 'checked' : ''}>
      <span>소비 통계 집계에서 제외 (회사 법인카드 경비·정산 대기 등)</span>
    </label>
    <div class="btn-row" style="justify-content:space-between">
      <div class="btn-row">
        <button type="button" class="btn btn-primary" id="mSave">${isEdit ? '보정 내용 저장' : '추가하기'}</button>
        ${isEdit && t.type === 'expense' && t.amount < 0 ? '<button type="button" class="btn" id="mRefund">환불 추가</button>' : ''}
      </div>
      <div class="btn-row">
        ${isEdit ? '<button type="button" class="btn btn-danger" id="mDel">삭제</button>' : ''}
        <button type="button" class="btn btn-quiet" data-m-close>취소</button>
      </div>
    </div>
  </div>`;
  root.appendChild(box);

  const q = (sel) => box.querySelector(sel);
  const close = () => { document.removeEventListener('keydown', onKey); box.remove(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  box.addEventListener('click', (e) => { if (e.target === box) close(); });
  box.querySelectorAll('[data-m-close]').forEach((b) => { b.onclick = close; });

  q('#mType').onchange = () => {
    q('#mCat').disabled = q('#mType').value !== 'expense';
  };
  if (!isEdit) {
    q('#mMerchant').addEventListener('blur', () => {
      const nm = q('#mMerchant').value.trim();
      if (nm && q('#mType').value === 'expense') q('#mCat').value = M.guessCategory(nm);
    });
  }

  q('#mSave').onclick = () => {
    const merchant = q('#mMerchant').value.trim();
    const amtRaw = Math.abs(Number(q('#mAmt').value));
    if (!merchant || !amtRaw) { toast('가맹점과 금액을 입력해 주세요.'); return; }
    const type = q('#mType').value;
    const sign = isEdit && t.type === type ? (Math.sign(t.amount) || -1) : (type === 'income' ? 1 : -1);
    const amount = sign * amtRaw;
    let categoryId = type === 'expense' ? q('#mCat').value : null;
    const changed = !isEdit || t.amount !== amount || t.categoryId !== categoryId;
    if (changed && type === 'expense' && -amount >= BIG_SPEND && M.majorOf(categoryId) === '변동비' && confirm(ONCE_QUESTION)) {
      categoryId = 'once_big';
    }
    const patch = {
      date: q('#mDate').value || today(),
      time: t?.time || '',
      merchant,
      amount,
      type,
      owner: q('#mOwner').value,
      accountId: q('#mAcct').value,
      categoryId,
      memo: q('#mMemo').value.trim(),
      excluded: q('#mExcl').checked,
    };
    if (isEdit) {
      editTransaction(t.id, patch);
      toast('내역을 보정했습니다.');
    } else {
      const { added, dup } = addTransactions([{ ...patch, source: 'manual' }]);
      if (!added.length && dup.length) { toast('동일한 내역이 이미 있습니다.'); return; }
      toast('내역을 추가했습니다.');
    }
    close();
    if (onSaved) onSaved(); else render();
  };

  if (q('#mRefund')) {
    q('#mRefund').onclick = () => {
      const v = prompt('환불받은 금액 (원)\n전액 환불이면 그대로 확인을 누르세요.', String(-t.amount));
      if (v == null) return;
      const amt = Math.abs(Number(String(v).replace(/[^\d.]/g, '')));
      if (!amt) { toast('금액을 입력해 주세요.'); return; }
      const day = today();
      const { added } = addTransactions([{
        date: day, time: '', merchant: `${t.merchant} 환불`, amount: amt, type: 'expense',
        owner: t.owner, accountId: t.accountId || '', categoryId: t.categoryId,
        memo: `${Number(t.date.slice(5, 7))}/${Number(t.date.slice(8))} 결제 환불`, source: 'manual',
      }]);
      if (!added.length) { toast('동일한 환불 내역이 이미 있습니다.'); return; }
      toast(`환불 ${M.won(amt)}을 반영했습니다.`);
      close();
      if (onSaved) onSaved(); else render();
    };
  }

  if (q('#mDel')) {
    q('#mDel').onclick = () => {
      if (!confirm(`${t.date} ${t.merchant} ${txAmt(t)} 내역을 삭제할까요?`)) return;
      removeTransaction(t.id);
      toast('삭제했습니다.');
      close();
      if (onSaved) onSaved(); else render();
    };
  }
}

function mountSpend() {
  const emptyBtn = document.getElementById('gotoUploadEmpty');
  if (emptyBtn) {
    emptyBtn.onclick = () => {
      state.ui.view = 'manage';
      state.ui.manageSub = 'monthly';
      saveUI();
      render();
    };
    return;
  }

  const topPerfBtn = document.getElementById('btnOpenCardPerf');
  if (topPerfBtn) {
    topPerfBtn.onclick = () => {
      const fAcct = state.ui.spendSub === 'archive' ? (state.ui.filter?.acct || '') : '';
      openCardPerfModal(fAcct);
    };
  }

  document.querySelectorAll('[data-spend-sub]').forEach((b) => {
    b.onclick = () => {
      state.ui.spendSub = b.dataset.spendSub;
      if (state.ui.spendSub === 'trend') state.ui.fromDash = false;
      saveUI();
      render();
    };
  });

  if (state.ui.spendSub === 'archive') {
    mountArchiveSub();
    return;
  }

  const mos = M.months();
  const cur = state.ui.month;
  const curIdx = mos.indexOf(cur);
  const prevBtn = document.getElementById('spPrevMo');
  const nextBtn = document.getElementById('spNextMo');
  if (prevBtn) prevBtn.onclick = () => { if (curIdx > 0) { state.ui.month = mos[curIdx - 1]; render(); } };
  if (nextBtn) nextBtn.onclick = () => { if (curIdx < mos.length - 1) { state.ui.month = mos[curIdx + 1]; render(); } };
  const pick = document.getElementById('monthPick');
  if (pick) pick.onchange = (e) => { state.ui.month = e.target.value; render(); };

  const drill = (filter) => {
    state.ui.filter = { ...newFilter(), ...filter };
    state.ui.fromDash = true;
    state.ui.spendSub = 'archive';
    saveUI();
    render();
    window.scrollTo(0, 0);
  };

  const totals = M.monthTotals();
  const show = mos.slice(-10);
  monthlyChart(document.getElementById('chartMonthly'), {
    labels: show.map(monthLabel),
    fixed: show.map((m) => totals.get(m)?.고정비 || 0),
    variable: show.map((m) => totals.get(m)?.변동비 || 0),
    income: show.map((m) => totals.get(m)?.incomeMain || 0),
    onPick: (i, ds) => {
      if (ds === 2) drill({ month: show[i], type: 'income' });
      else drill({ month: show[i], major: ds === 0 ? '고정비' : '변동비' });
    },
  });

  document.querySelectorAll('[data-open-cardperf]').forEach((btn) => {
    btn.onclick = () => openCardPerfModal(btn.dataset.openCardperf);
  });
  const btn6Mo = document.getElementById('btnOpenCard6Mo');
  if (btn6Mo) btn6Mo.onclick = () => openCard6MoModal(cur, drill);
  const menuPerf = document.getElementById('menuCardPerf');
  if (menuPerf) menuPerf.onclick = () => openCardPerfModal('');
  const menu6Mo = document.getElementById('menuCard6Mo');
  if (menu6Mo) menu6Mo.onclick = () => openCard6MoModal(cur, drill);
  const menuRep = document.getElementById('menuMonthReport');
  if (menuRep) menuRep.onclick = () => openMonthlyReportModal(cur, drill);
  const btnAllCat = document.getElementById('btnOpenAllCatChart');
  if (btnAllCat) btnAllCat.onclick = () => openAllCategoryChartModal(cur, mos, drill);

  document.querySelectorAll('[data-drill-cat]').forEach((tr) => {
    tr.onclick = () => drill({ month: cur, cat: tr.dataset.drillCat });
  });
  document.querySelectorAll('[data-drill-major]').forEach((el) => {
    el.onclick = () => drill({ month: cur, major: el.dataset.drillMajor });
  });
  document.querySelectorAll('[data-drill-tile]').forEach((el) => {
    const k = el.dataset.drillTile;
    el.onclick = () => {
      if (k === 'income') drill({ month: cur, type: 'income' });
      else if (k === 'all_spend') drill({ month: cur, type: 'expense' });
      else drill({ month: cur, major: k });
    };
    el.onkeydown = (e) => { if (e.key === 'Enter') el.onclick(); };
  });
}

function mountArchiveSub() {
  const addManual = document.getElementById('btnAddManualTx');
  if (addManual) addManual.onclick = () => openTxModal(null);

  const f = (state.ui.filter ||= newFilter(thisMonth()));
  const fillAcct = () => {
    const opts = [['', '전체 수단'], ['_none', '현금·기타'], ...state.data.accounts.map((a) => [a.id, a.name])];
    document.getElementById('fAcct').innerHTML = opts.map(([v, n]) =>
      `<option value="${v}" ${v === (f.acct || '') ? 'selected' : ''}>${esc(n)}</option>`).join('');
  };
  const draw = () => {
    document.getElementById('txTable').innerHTML = txTableHtml();
    document.getElementById('acctSum').innerHTML = acctSumHtml();
    document.querySelectorAll('#acctSum tr[data-acct]').forEach((tr) => {
      tr.onclick = () => { f.accts = null; f.acct = f.acct === tr.dataset.acct ? '' : tr.dataset.acct; fillAcct(); draw(); };
    });
    bindRows();
  };
  fillAcct();
  const fold = document.getElementById('acctFold');
  if (fold) fold.ontoggle = () => { state.ui.acctSumOpen = fold.open; saveUI(); };
  const moEl = document.getElementById('fMonth');
  const fromEl = document.getElementById('fFrom');
  const toEl = document.getElementById('fTo');
  if (moEl) {
    moEl.onchange = () => {
      f.month = moEl.value;
      if (f.month) {
        f.from = '';
        f.to = '';
        if (fromEl) fromEl.value = '';
        if (toEl) toEl.value = '';
      }
      draw();
    };
  }
  const onRangeChange = () => {
    f.from = fromEl?.value || '';
    f.to = toEl?.value || '';
    if (f.from || f.to) {
      f.month = '';
      if (moEl) moEl.value = '';
    }
    draw();
  };
  if (fromEl) fromEl.onchange = onRangeChange;
  if (toEl) toEl.onchange = onRangeChange;

  const on = (id, key, ev = 'change') => {
    const el = document.getElementById(id);
    if (el) el.addEventListener(ev, () => {
      if (key === 'acct') f.accts = null;
      f[key] = el.value;
      draw();
    });
  };
  on('fType', 'type'); on('fCat', 'cat'); on('fAcct', 'acct'); on('fQ', 'q', 'input');

  const back = document.getElementById('backDash');
  if (back) back.onclick = () => { state.ui.fromDash = false; state.ui.spendSub = 'trend'; saveUI(); render(); };
  const clr = document.getElementById('clearFilter');
  if (clr) clr.onclick = () => { state.ui.filter = newFilter(); state.ui.fromDash = false; render(); };

  function bindRows() {
    document.querySelectorAll('#txTable tbody tr').forEach((tr) => {
      const t = state.data.transactions.find((x) => x.id === tr.dataset.id);
      if (!t) return;
      tr.onclick = (e) => { if (!e.target.closest('select, input, button')) openTxModal(t, draw); };
      if (!editable()) return;
      tr.querySelector('[data-act="cat"]').onchange = (e) => { t.categoryId = e.target.value; markEdited(t); touch(); };
      tr.querySelector('[data-act="type"]').onchange = (e) => {
        t.type = e.target.value;
        if (t.type !== 'expense') t.categoryId = null; else t.categoryId ||= M.guessCategory(t.merchant);
        markEdited(t); touch(); draw();
      };
      tr.querySelector('[data-act="excl"]').onchange = (e) => { t.excluded = e.target.checked; markEdited(t); touch(); draw(); };
      tr.querySelector('[data-act="del"]').onclick = () => {
        if (confirm(`${t.date} ${t.merchant} ${txAmt(t)} 삭제할까요?`)) { removeTransaction(t.id); draw(); }
      };
    });
  }
  draw();
}

/* ================= 3탭: 대출·보험 ================= */
export function loanInsView() {
  const sub = state.ui.loanInsSub === 'insurance' ? 'insurance' : 'loan';
  state.ui.loanInsSub = sub;
  const ls = M.loanSummary();
  const ins = M.insuranceSummary();

  const bar = `<div class="subnav-bar">
    <div class="subnav" role="tablist">
      <button type="button" data-li-sub="loan" class="${sub === 'loan' ? 'is-active' : ''}">🏦 대출 (${M.eokMan(ls.balance)})</button>
      <button type="button" data-li-sub="insurance" class="${sub === 'insurance' ? 'is-active' : ''}">🛡️ 보험 (월 ${M.eokMan(ins.monthly)})</button>
    </div>
    ${sub === 'loan'
      ? '<button type="button" class="btn btn-primary" id="btnTopPrepay" style="font-size:12.5px;padding:6px 12px">🧮 중도상환 계산기</button>'
      : '<button type="button" class="btn" id="btnTopInsArchive" style="font-size:12.5px;padding:6px 12px">🧾 전체 납입 내역</button>'}
  </div>`;
  return bar + (sub === 'loan' ? loanViewHtml() : insuranceViewHtml());
}

function mountLoanIns() {
  document.querySelectorAll('[data-li-sub]').forEach((b) => {
    b.onclick = () => { state.ui.loanInsSub = b.dataset.liSub; saveUI(); render(); };
  });
  if (state.ui.loanInsSub === 'insurance') mountInsurance();
  else mountLoan();
}

function loanViewHtml() {
  const list = M.visibleLoans();
  if (!list.length) {
    return `<div class="card">
      <h2>등록된 대출이 없습니다</h2>
      <p class="muted">주택담보대출, 학자금 대출, 가족 차용 등을 등록하면 원금·이자 분해와 상환 곡선을 보여줍니다.</p>
      <div class="btn-row" style="margin-top:12px">
        <button class="btn btn-primary" id="btnEmptyAddLoan">+ 대출 추가</button>
      </div></div>`;
  }
  const s = M.loanSummary(list);
  const done = s.lastEnd ? s.lastEnd.slice(0, 7).replace('-', '년 ') + '월' : '-';

  const loanCards = list.map((l, idx) => {
    const paidPct = l.principal > 0 ? Math.max(0, Math.min(100, ((l.principal - l.balance) / l.principal) * 100)) : 0;
    const mPay = M.loanPayment(l);
    return `<div class="fund-card tap" data-open-loan="${idx}" style="cursor:pointer" role="button" tabindex="0">
      <div>
        <div class="fund-top">
          <div>
            <div class="fund-name">${esc(l.name)}</div>
            <div class="muted" style="font-size:12px;margin-top:2px">${esc(M.userName(l.owner))}${l.bank ? ` · ${esc(l.bank)}` : ''}${l.endDate ? ` · 만기 ${esc(l.endDate.slice(0, 7))}` : ''}</div>
          </div>
          ${l.family
            ? '<button type="button" class="badge badge-warn" data-goto-gift style="cursor:pointer">가족차용 관리 ›</button>'
            : `<span class="badge badge-good">금리 ${l.rate}%</span>`}
        </div>
        <div class="fund-val-big" style="margin-top:8px" title="${esc(M.won(l.balance))}">${M.eokMan(l.balance)}</div>
        <div class="fund-sub-line">
          <span>정확한 잔액 ${M.won(l.balance)}</span>
          <span>· 월 <b>${mPay ? M.eokMan(mPay) : '0원'}</b></span>
        </div>
      </div>
      <div>
        <div class="mini-bar" style="margin-top:8px"><i style="width:${paidPct.toFixed(1)}%"></i></div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;font-size:12px" class="muted">
          <span>원금 ${M.eokMan(l.principal)} 중 <b>${paidPct.toFixed(1)}%</b> 상환</span>
          <span style="color:var(--brand);font-weight:700">상세 · 스케줄 ›</span>
        </div>
      </div>
    </div>`;
  }).join('');

  return `
  ${editable() ? `<div class="notice" style="margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
    <span><b>편집 모드</b> · 개별 대출 카드를 누르거나 대출 원장을 열어 잔액·금리·만기를 수정할 수 있습니다.</span>
    <button type="button" class="btn btn-primary" id="btnQuickLoanLedger" style="font-size:12px;padding:5px 11px">📋 대출 원장 편집 열기</button>
  </div>` : ''}

  <div class="grid" style="margin-bottom:14px">
    <div class="tile">
      <div class="label">남은 총 대출 잔액</div>
      <div class="value" title="${esc(M.won(s.balance))}">${M.eokMan(s.balance)}</div>
      <div class="sub">${M.won(s.balance)} · ${M.pct(s.paidRatio)} 상환</div>
    </div>
    <div class="tile">
      <div class="label">매달 나가는 원리금</div>
      <div class="value" title="${esc(M.won(s.payment))}">${M.eokMan(s.payment)}</div>
      <div class="sub">이자 ${M.eokMan(s.interestThisMonth)} + 원금 ${M.eokMan(s.principalThisMonth)}</div>
    </div>
    <div class="tile">
      <div class="label">잔여 총 예상 이자</div>
      <div class="value" title="${esc(M.won(s.remainInterest))}">${M.eokMan(s.remainInterest)}</div>
      <div class="sub">현 금리·상환 조건 유지 시</div>
    </div>
    <div class="tile">
      <div class="label">최종 완납 예정</div>
      <div class="value">${done}</div>
      <div class="sub">${s.lastEnd ? `약 ${Math.max(0, Math.round(M.monthsBetween(today(), s.lastEnd) / 12))}년 남음` : '-'}</div>
    </div>
  </div>

  <div class="card">
    <div class="card-head">
      <div>
        <h2>보유 대출 현황</h2>
        <div class="muted">매달 원금 상환분(${M.eokMan(s.principalThisMonth)})만큼 순자산이 자동 증가합니다 · 카드를 누르면 상세 스케줄이 열립니다</div>
      </div>
    </div>
    <div class="fund-grid">${loanCards}</div>
  </div>

  <div class="menu-grid">
    <button type="button" class="menu-tile" id="menuLoanPrepay">
      <div class="menu-tile-left">
        <div class="menu-tile-ico">🧮</div>
        <div>
          <div class="menu-tile-title">중도상환 이자 절감 계산기</div>
          <div class="menu-tile-sub">여유 자금 상환 시 이자·기간 단축 효과</div>
        </div>
      </div>
      <span class="bank-chev">›</span>
    </button>
    <button type="button" class="menu-tile" id="menuLoanChart">
      <div class="menu-tile-left">
        <div class="menu-tile-ico">📉</div>
        <div>
          <div class="menu-tile-title">연도별 대출 잔액 감소 곡선</div>
          <div class="menu-tile-sub">만기까지의 잔액 변화 시뮬레이션 그래프</div>
        </div>
      </div>
      <span class="bank-chev">›</span>
    </button>
    <button type="button" class="menu-tile" id="menuLoanLedger">
      <div class="menu-tile-left">
        <div class="menu-tile-ico">📋</div>
        <div>
          <div class="menu-tile-title">대출 조건 전체 원장 · 추가</div>
          <div class="menu-tile-sub">잔액·금리·만기 일괄 편집 및 신규 등록</div>
        </div>
      </div>
      <span class="bank-chev">›</span>
    </button>
    <button type="button" class="menu-tile" id="menuLoanPaid">
      <div class="menu-tile-left">
        <div class="menu-tile-ico">🧾</div>
        <div>
          <div class="menu-tile-title">통장 원리금 출금 아카이브</div>
          <div class="menu-tile-sub">최근 자동이체 상환 내역 확인</div>
        </div>
      </div>
      <span class="bank-chev">›</span>
    </button>
  </div>`;
}

function openLoanDetailModal(loan) {
  if (!loan) return;
  const sch = M.loanSchedule(loan);
  const mPay = M.loanPayment(loan);
  const firstRow = sch.rows[0] || { interest: 0, principal: 0 };

  openBankModal({
    title: loan.name,
    subtitle: [M.userName(loan.owner), loan.bank, loan.number, loan.balanceDate && `잔액 기준일 ${loan.balanceDate}`].filter(Boolean).join(' · '),
    size: 'wide',
    bodyHtml: `
      <div class="grid" style="margin-bottom:12px">
        <div class="tile">
          <div class="label">현재 대출 잔액</div>
          <div class="value">${M.eokMan(loan.balance)}</div>
          <div class="sub">${M.won(loan.balance)} (원금 ${M.eokMan(loan.principal)})</div>
        </div>
        <div class="tile">
          <div class="label">적용 금리 · 상환 방식</div>
          <div class="value">${loan.rate}%</div>
          <div class="sub">${esc(M.LOAN_TYPES[loan.type] || loan.type)}${loan.rateNote ? ` · ${esc(loan.rateNote)}` : ''}</div>
        </div>
        <div class="tile">
          <div class="label">이번 달 원리금 분해</div>
          <div class="value">${mPay ? M.eokMan(mPay) : '0원'}</div>
          <div class="sub">${mPay ? `이자 ${M.won(firstRow.interest)} + 원금 ${M.won(firstRow.principal)}` : '무이자·만기상환'}</div>
        </div>
      </div>

      ${loan.memo ? `<div class="notice" style="margin-bottom:12px">${esc(loan.memo)}</div>` : ''}

      <details class="card fold" ${editable() ? 'open' : ''} style="background:var(--subtle);margin-bottom:12px">
        <summary><h2 style="font-size:14.5px">✏️ 잔액 · 금리 · 월 납입액 빠른 수정</h2><span class="muted">즉시 반영</span></summary>
        <div class="row-2" style="margin-top:8px">
          <label class="field">현재 잔액 (원)
            <input type="number" inputmode="numeric" id="ldBal" value="${Number(loan.balance) || 0}">
          </label>
          <label class="field">금리 (%)
            <input type="number" step="0.01" id="ldRate" value="${Number(loan.rate) || 0}">
          </label>
          <label class="field">월 납입액 (원 · 비워두면 자동 계산)
            <input type="number" inputmode="numeric" id="ldPay" value="${loan.monthlyPayment || ''}" placeholder="자동 계산">
          </label>
          <label class="field">만기일
            <input type="date" id="ldEnd" value="${esc(loan.endDate || '')}">
          </label>
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-primary" id="ldSaveBtn">저장하기</button>
        </div>
      </details>

      ${sch.rows.length ? `
        <h3 style="margin:4px 0 8px">향후 12개월 예상 상환 스케줄 (잔여 총 이자 ${M.eokMan(sch.totalInterest)})</h3>
        <div class="table-wrap" style="max-height:240px;overflow:auto;margin-bottom:12px"><table>
          <thead><tr><th>회차·월</th><th class="num">원금 상환</th><th class="num">이자</th><th class="num">상환 후 잔액</th></tr></thead>
          <tbody>${sch.rows.slice(0, 12).map((r) => `<tr>
            <td>${esc(r.date.slice(0, 7))}</td>
            <td class="num"><b>${M.won(r.principal)}</b></td>
            <td class="num muted">${M.won(r.interest)}</td>
            <td class="num">${M.eokMan(r.balance)} <span class="muted">(${M.won(r.balance)})</span></td>
          </tr>`).join('')}</tbody>
        </table></div>
      ` : ''}

      <div class="btn-row" style="justify-content:space-between">
        <div class="btn-row">
          ${!loan.family ? `<button type="button" class="btn btn-primary" id="ldJumpPrepay">🧮 이 대출 중도상환 계산</button>` : `<button type="button" class="btn btn-primary" id="ldJumpGift">가족차용 세무관리로 이동 ›</button>`}
        </div>
        <button type="button" class="btn btn-quiet" data-bm-close>닫기</button>
      </div>
    `,
    onMount: ({ q, close }) => {
      q('#ldSaveBtn').onclick = () => {
        loan.balance = Math.round(Number(q('#ldBal').value) || 0);
        loan.rate = Number(q('#ldRate').value) || 0;
        loan.monthlyPayment = Number(q('#ldPay').value) || 0;
        loan.endDate = q('#ldEnd').value;
        loan.balanceDate = today();
        touch();
        close();
        toast(`'${loan.name}' 정보를 업데이트했습니다.`);
        render();
      };
      if (q('#ldJumpPrepay')) {
        q('#ldJumpPrepay').onclick = () => { close(); openPrepayModal(loan.id); };
      }
      if (q('#ldJumpGift')) {
        q('#ldJumpGift').onclick = () => { close(); state.ui.view = 'gift'; saveUI(); render(); window.scrollTo(0, 0); };
      }
    },
  });
}

function openPrepayModal(initialLoanId = '') {
  const list = M.visibleLoans();
  if (!list.length) return;
  const ordered = list.filter((l) => !l.family).concat(list.filter((l) => l.family));
  const pickedId = initialLoanId && ordered.some((l) => l.id === initialLoanId) ? initialLoanId : ordered[0].id;
  const quick = [[10000000, '1,000만'], [30000000, '3,000만'], [50000000, '5,000만'], [100000000, '1억']];

  openBankModal({
    title: '🧮 중도상환 이자 절감 계산기',
    subtitle: '여유 자금으로 원금을 미리 상환했을 때 아끼는 총 이자와 기간 단축 효과입니다',
    size: 'wide',
    bodyHtml: `
      <div class="row-2">
        <label class="field">대상 대출
          <select id="mPrepayLoan">${ordered.map((l) => `<option value="${esc(l.id)}" ${l.id === pickedId ? 'selected' : ''}>${esc(l.name)} (잔액 ${M.eokMan(l.balance)} · ${l.rate}%)</option>`).join('')}</select>
        </label>
        <label class="field">추가 상환 가정 금액 (원)
          <input id="mPrepayAmt" type="number" inputmode="numeric" step="5000000" value="50000000">
        </label>
      </div>
      <div class="pick" id="mPrepayPick">
        ${quick.map(([v, lbl]) => `<button type="button" data-pp-amt="${v}" class="${v === 50000000 ? 'is-active' : ''}">${lbl}</button>`).join('')}
      </div>
      <div id="mPrepayResult"></div>
      <p class="muted" style="margin-top:8px">중도상환수수료는 제외된 참고 계산입니다.</p>
    `,
    onMount: ({ q, qa }) => {
      const amtEl = q('#mPrepayAmt');
      const loanEl = q('#mPrepayLoan');
      const paint = () => {
        const amt = Math.max(0, Number(amtEl.value) || 0);
        const loan = list.find((l) => l.id === loanEl.value) || ordered[0];
        const before = M.loanSchedule(loan);
        const after = M.loanSchedule(loan, amt);
        const saveInterest = before.totalInterest - after.totalInterest;
        const saveMonths = before.months - after.months;
        q('#mPrepayResult').innerHTML = amt <= 0 ? '<p class="muted">상환할 금액을 입력해 주세요.</p>' : `
          <div class="grid" style="margin-top:6px">
            <div class="tile"><div class="label">절감되는 총 이자</div><div class="value pos">${M.eokMan(saveInterest)}</div>
              <div class="sub">${M.won(saveInterest)} (${M.eokMan(before.totalInterest)} → ${M.eokMan(after.totalInterest)})</div></div>
            <div class="tile"><div class="label">단축되는 상환 기간</div><div class="value">${Math.floor(saveMonths / 12)}년 ${saveMonths % 12}개월</div>
              <div class="sub">${(before.endDate || '').slice(0, 7)} → ${(after.endDate || '즉시 완납').slice(0, 7)}</div></div>
            <div class="tile"><div class="label">상환금 대비 이자 절감률</div><div class="value">${M.pct(amt ? saveInterest / amt : 0)}</div>
              <div class="sub">${M.eokMan(amt)} 조기 상환 효과</div></div>
          </div>`;
      };
      amtEl.oninput = () => {
        const v = Number(amtEl.value) || 0;
        qa('[data-pp-amt]').forEach((b) => b.classList.toggle('is-active', Number(b.dataset.ppAmt) === v));
        paint();
      };
      loanEl.onchange = paint;
      qa('[data-pp-amt]').forEach((b) => {
        b.onclick = () => {
          amtEl.value = b.dataset.ppAmt;
          qa('[data-pp-amt]').forEach((x) => x.classList.toggle('is-active', x === b));
          paint();
        };
      });
      paint();
    },
  });
}

function openLoanChartModal() {
  const list = M.visibleLoans();
  if (!list.length) return;
  openBankModal({
    title: '📉 연도별 대출 잔액 감소 곡선',
    subtitle: '현재 금리와 월 상환 조건을 그대로 유지했을 때의 연도별 잔액 추이입니다',
    size: 'xwide',
    bodyHtml: `<div class="chart-box" style="height:320px"><canvas id="mChartLoan"></canvas></div>`,
    onMount: ({ q }) => {
      const series = list.map((l) => ({ label: l.name, sch: M.loanSchedule(l) }));
      const maxLen = Math.max(1, ...series.map((s) => s.sch.rows.length));
      const labels = [];
      for (let i = 0; i < maxLen; i += 12) labels.push(series[0].sch.rows[i]?.date.slice(0, 4) || '');
      const sets = series.map((s) => ({
        label: s.label,
        data: labels.map((_, i) => s.sch.rows[i * 12]?.balance ?? 0),
      }));
      requestAnimationFrame(() => loanChart(q('#mChartLoan'), { labels, sets }));
    },
  });
}

function openLoanLedgerModal({ addNew = false } = {}) {
  let localEdit = editable() || addNew;
  if (addNew) {
    state.data.loans ||= [];
    const d = today();
    state.data.loans.push({
      id: `loan_${Date.now().toString(36)}`, name: '새 대출', bank: '', number: '',
      owner: state.data.users[0].id, principal: 0, balance: 0, balanceDate: d,
      rate: 4, type: 'equal_payment', startDate: d,
      endDate: `${Number(d.slice(0, 4)) + 30}${d.slice(4)}`,
      monthlyPayment: 0, payAccountId: '', memo: '',
    });
    touch();
    render();
  }

  openBankModal({
    title: '📋 대출 조건 전체 원장',
    subtitle: '등록된 모든 대출의 잔액, 금리, 상환 방식, 만기일을 확인하고 편집합니다',
    size: 'xwide',
    bodyHtml: `<div id="mLoanLedgerWrap"></div>`,
    onMount: ({ q }) => {
      const paint = () => {
        const list = M.visibleLoans();
        q('#mLoanLedgerWrap').innerHTML = `
          <div class="btn-row" style="justify-content:space-between;margin-bottom:10px">
            <div class="btn-row">
              <button type="button" class="btn ${localEdit ? 'btn-primary' : ''}" id="mllToggle">${localEdit ? '✓ 편집 완료' : '✏️ 대출 정보 편집'}</button>
              ${localEdit ? '<button type="button" class="btn" id="mllAdd">+ 새 대출 추가</button>' : ''}
            </div>
            <span class="muted">총 ${list.length}건</span>
          </div>
          <div class="table-wrap"><table>
            <thead><tr><th>이름</th><th>사용자</th><th class="num">잔액</th><th class="num">금리(%)</th><th>방식</th>
              <th class="num">월 납입</th><th>만기</th>${localEdit ? '<th></th>' : ''}</tr></thead>
            <tbody id="mllBody"></tbody>
          </table></div>
        `;
        const tbody = q('#mllBody');
        tbody.innerHTML = list.map((l, i) => (localEdit ? `
          <tr data-loan="${i}">
            <td><input data-f="name" value="${esc(l.name)}" style="min-width:150px"></td>
            <td><select data-f="owner">${state.data.users.map((u) => `<option value="${u.id}" ${u.id === l.owner ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></td>
            <td class="num"><input data-f="balance" type="number" value="${l.balance}" style="min-width:120px;text-align:right"></td>
            <td class="num"><input data-f="rate" type="number" step="0.01" value="${l.rate}" style="min-width:70px;text-align:right"></td>
            <td><select data-f="type">${Object.entries(M.LOAN_TYPES).map(([k, v]) => `<option value="${k}" ${k === l.type ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
            <td class="num"><input data-f="monthlyPayment" type="number" value="${l.monthlyPayment || ''}" placeholder="자동 계산" style="min-width:110px;text-align:right"></td>
            <td><input data-f="endDate" type="date" value="${esc(l.endDate)}"></td>
            <td><button class="btn btn-quiet" data-f="del" type="button">✕</button></td>
          </tr>` : `
          <tr><td style="white-space:normal;min-width:160px"><b>${esc(l.name)}</b><div class="muted">${esc(l.bank || '')} ${esc(l.number || '')}</div></td>
            <td>${esc(M.userName(l.owner))}</td>
            <td class="num"><b>${M.won(l.balance)}</b></td>
            <td class="num">${l.rate}%</td>
            <td>${esc(M.LOAN_TYPES[l.type] || l.type)}</td>
            <td class="num">${M.won(M.loanPayment(l))}</td>
            <td>${esc(l.endDate || '-')}</td></tr>`)).join('');

        q('#mllToggle').onclick = () => { localEdit = !localEdit; paint(); };
        if (q('#mllAdd')) {
          q('#mllAdd').onclick = () => {
            state.data.loans ||= [];
            const d = today();
            state.data.loans.push({
              id: `loan_${Date.now().toString(36)}`, name: '새 대출', bank: '', number: '',
              owner: state.data.users[0].id, principal: 0, balance: 0, balanceDate: d,
              rate: 4, type: 'equal_payment', startDate: d,
              endDate: `${Number(d.slice(0, 4)) + 30}${d.slice(4)}`,
              monthlyPayment: 0, payAccountId: '', memo: '',
            });
            touch(); render(); paint();
          };
        }
        if (!localEdit) return;
        tbody.querySelectorAll('[data-loan]').forEach((tr) => {
          const l = list[Number(tr.dataset.loan)];
          tr.querySelectorAll('[data-f]').forEach((el) => {
            const f = el.dataset.f;
            if (f === 'del') {
              el.onclick = () => {
                if (!confirm(`'${l.name}' 대출을 삭제할까요?`)) return;
                state.data.loans.splice(state.data.loans.indexOf(l), 1);
                touch(); render(); paint();
              };
            } else {
              el.onchange = () => {
                l[f] = el.type === 'number' ? Number(el.value) : el.value;
                if (f === 'balance') l.balanceDate = today();
                touch(); render(); paint();
              };
            }
          });
        });
      };
      paint();
    },
  });
}

function openLoanPaidModal() {
  const paid = M.visibleTx()
    .filter((t) => t.categoryId === 'loan_interest')
    .sort((a, b) => b.date.localeCompare(a.date));
  openBankModal({
    title: '🧾 통장 대출원리금 출금 기록',
    subtitle: `통장에서 자동이체된 대출 상환 내역 총 ${paid.length}건입니다`,
    size: 'wide',
    bodyHtml: paid.length
      ? `<div class="table-wrap" style="max-height:55vh;overflow:auto"><table>
          <thead><tr><th>날짜</th><th>사용자</th><th>적요</th><th class="num">출금액</th></tr></thead>
          <tbody>${paid.slice(0, 60).map((t) => `<tr>
            <td>${esc(t.date)}</td>
            <td>${esc(M.userName(t.owner))}</td>
            <td>${esc(t.merchant)}${t.memo ? ` <span class="chip">${esc(t.memo)}</span>` : ''}</td>
            <td class="num"><b>${M.won(-t.amount)}</b></td>
          </tr>`).join('')}</tbody>
        </table></div>`
      : '<p class="muted">대출 원리금으로 분류된 통장 내역이 아직 없습니다.</p>',
  });
}

function mountLoan() {
  const topPp = document.getElementById('btnTopPrepay');
  if (topPp) topPp.onclick = () => openPrepayModal('');

  const emptyAdd = document.getElementById('btnEmptyAddLoan');
  if (emptyAdd) {
    emptyAdd.onclick = () => openLoanLedgerModal({ addNew: true });
    return;
  }

  document.querySelectorAll('[data-goto-gift]').forEach((b) => {
    b.onclick = (e) => {
      e.stopPropagation();
      state.ui.view = 'gift';
      saveUI();
      render();
      window.scrollTo(0, 0);
    };
  });

  const list = M.visibleLoans();
  document.querySelectorAll('[data-open-loan]').forEach((card) => {
    card.onclick = (e) => {
      if (e.target.closest('button')) return;
      openLoanDetailModal(list[Number(card.dataset.openLoan)]);
    };
    card.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.target.closest('button')) openLoanDetailModal(list[Number(card.dataset.openLoan)]);
    };
  });

  const mPp = document.getElementById('menuLoanPrepay');
  if (mPp) mPp.onclick = () => openPrepayModal('');
  const mCh = document.getElementById('menuLoanChart');
  if (mCh) mCh.onclick = () => openLoanChartModal();
  const mLd = document.getElementById('menuLoanLedger');
  if (mLd) mLd.onclick = () => openLoanLedgerModal();
  const qLd = document.getElementById('btnQuickLoanLedger');
  if (qLd) qLd.onclick = () => openLoanLedgerModal();
  const mPd = document.getElementById('menuLoanPaid');
  if (mPd) mPd.onclick = () => openLoanPaidModal();
}

function insuranceViewHtml() {
  const s = M.insuranceSummary();
  const notes = state.data.insuranceNotes || {};
  const saving = myOtherAssets().filter((o) => otherKind(o.a.name) === '보험');
  const savingSum = saving.reduce((t, o) => t + o.value, 0);
  const ym = (m) => `${Number(m.slice(5))}월`;

  if (!s.groups.length) {
    return `<div class="card"><h2>보험료 결제 기록이 없습니다</h2>
      <p class="muted">소비·카드 아카이브에서 보험 결제의 카테고리를 '보험'으로 지정하면 보험사별로 자동 집계됩니다.</p></div>`;
  }

  const activeGroups = s.groups.filter((g) => g.regular);
  const inactiveGroups = s.groups.filter((g) => !g.regular);

  const renderInsRow = (g) => {
    const idx = s.groups.indexOf(g);
    const memo = notes[g.key] || '';
    const acctTxt = g.accounts.map((a) => acctShort(a)).filter(Boolean).join(', ');
    const badge = g.regular
      ? '<span class="badge badge-good">월납</span>'
      : g.transferred
        ? '<span class="badge badge-muted">결제수단 이관</span>'
        : '<span class="badge badge-warn">연납·수시</span>';
    return `<button type="button" class="bank-row" data-open-ins="${idx}">
      <div class="bank-row-left">
        <div class="bank-ico ${g.regular ? 'good' : 'muted'}">🛡️</div>
        <div class="bank-title-wrap">
          <div class="bank-title">
            <span>${esc(g.insurer)}</span>
            <span class="chip">${esc(M.userName(g.owner))} 결제</span>
            ${badge}
          </div>
          <div class="bank-desc wrap">${memo ? esc(memo) : `${esc(acctTxt)} · 최근 12개월 ${g.months.size}회 납입 (눌러서 보장 메모 입력)`}</div>
        </div>
      </div>
      <div class="bank-row-right">
        <div>
          <div class="bank-amt" title="${esc(M.won(g.lastTotal))}">${M.eokMan(g.lastTotal)}</div>
          <div class="bank-amt-sub">${ym(g.lastMonth)} · ${M.won(g.lastTotal)}</div>
        </div>
        <span class="bank-chev">›</span>
      </div>
    </button>`;
  };

  return `
  <div class="grid" style="margin-bottom:14px">
    <div class="tile">
      <div class="label">월 고정 보험료</div>
      <div class="value" title="${esc(M.won(s.monthly))}">${M.eokMan(s.monthly)}</div>
      <div class="sub">정확히 ${M.won(s.monthly)} (${activeGroups.length}개 묶음)</div>
    </div>
    <div class="tile">
      <div class="label">최근 12개월 총 납입</div>
      <div class="value" title="${esc(M.won(s.total))}">${M.eokMan(s.total)}</div>
      <div class="sub">${s.from.slice(2, 4)}.${s.from.slice(5)} ~ ${s.to.slice(2, 4)}.${s.to.slice(5)} (자동차 포함)</div>
    </div>
    <div class="tile">
      <div class="label">활성 월납 보험사</div>
      <div class="value">${new Set(activeGroups.map((g) => g.insurer)).size}곳</div>
      <div class="sub">전체 기록 ${new Set(s.groups.map((g) => g.insurer)).size}곳</div>
    </div>
    ${saving.length ? `<div class="tile">
      <div class="label">변액·저축성 적립금</div>
      <div class="value" title="${esc(M.won(savingSum))}">${M.eokMan(savingSum)}</div>
      <div class="sub">${saving.map((o) => esc(M.shortAssetTitle(o.a.name))).join(', ')}</div>
    </div>` : ''}
  </div>

  <div class="card">
    <div class="card-head">
      <div>
        <h2>내 월납 보험 포트폴리오</h2>
        <div class="muted">항목을 누르면 보장 특약·만기 메모를 수정하고 회차별 결제 내역을 확인합니다</div>
      </div>
    </div>
    <div class="bank-list">${(activeGroups.length ? activeGroups : s.groups).map(renderInsRow).join('')}</div>
  </div>

  <div class="menu-grid">
    ${inactiveGroups.length ? `
    <button type="button" class="menu-tile" id="menuInsInactive">
      <div class="menu-tile-left">
        <div class="menu-tile-ico">🗂️</div>
        <div>
          <div class="menu-tile-title">자동차 연납 · 이전 결제카드 내역</div>
          <div class="menu-tile-sub">연납 및 본보이 이관 전 납입 묶음 ${inactiveGroups.length}건</div>
        </div>
      </div>
      <span class="bank-chev">›</span>
    </button>` : ''}
    <button type="button" class="menu-tile" id="menuInsArchive">
      <div class="menu-tile-left">
        <div class="menu-tile-ico">🧾</div>
        <div>
          <div class="menu-tile-title">보험료 결제 원본 아카이브</div>
          <div class="menu-tile-sub">최근 12개월 전체 결제 기록 ${s.rows.length}건</div>
        </div>
      </div>
      <span class="bank-chev">›</span>
    </button>
  </div>`;
}

function openInsurerModal(g) {
  if (!g) return;
  const notes = state.data.insuranceNotes || {};
  const acctTxt = g.accounts.map((a) => acctShort(a)).filter(Boolean).join(', ');
  const sortedRows = [...g.rows].sort((a, b) => b.date.localeCompare(a.date));

  openBankModal({
    title: `${g.insurer} (${M.userName(g.owner)} 결제)`,
    subtitle: `${acctTxt || '결제 수단'} · 최근 12개월 ${g.months.size}회 납입 · 누적 ${M.won(g.total)}`,
    size: 'wide',
    bodyHtml: `
      <div class="grid" style="margin-bottom:12px">
        <div class="tile">
          <div class="label">대표 월 납입액 (${Number(g.lastMonth.slice(5))}월 기준)</div>
          <div class="value">${M.eokMan(g.lastTotal)}</div>
          <div class="sub">${M.won(g.lastTotal)}${g.lastPays.length > 1 ? ` (${g.lastPays.map((a) => a.toLocaleString('ko-KR')).join(' + ')})` : ''}</div>
        </div>
        <div class="tile">
          <div class="label">최근 12개월 누적 납입</div>
          <div class="value">${M.eokMan(g.total)}</div>
          <div class="sub">${M.won(g.total)} (${g.rows.length}건)</div>
        </div>
      </div>

      <label class="field">보장 내용 · 계약자 · 만기 메모
        <textarea id="insMemoInput" rows="3" placeholder="예: 2세대 실손 + 건강 종합 (비갱신, 2056 만기)">${esc(notes[g.key] || '')}</textarea>
      </label>
      <div class="btn-row" style="margin-bottom:14px">
        <button type="button" class="btn btn-primary" id="insMemoSave">메모 저장</button>
      </div>

      <h3 style="margin:4px 0 8px">회차별 결제 기록 (${sortedRows.length}건)</h3>
      <div class="table-wrap" style="max-height:240px;overflow:auto"><table>
        <thead><tr><th>날짜</th><th>가맹점 표기</th><th>결제 수단</th><th class="num">금액</th></tr></thead>
        <tbody>${sortedRows.map((t) => `<tr>
          <td>${esc(t.date)}</td>
          <td>${esc(t.merchant)}</td>
          <td>${esc(acctShort(t.accountId))}</td>
          <td class="num"><b>${M.won(-t.amount)}</b></td>
        </tr>`).join('')}</tbody>
      </table></div>
    `,
    onMount: ({ q, close }) => {
      q('#insMemoSave').onclick = () => {
        state.data.insuranceNotes ||= {};
        const v = q('#insMemoInput').value.trim();
        if (v) state.data.insuranceNotes[g.key] = v;
        else delete state.data.insuranceNotes[g.key];
        touch();
        close();
        toast(`${g.insurer} 보장 메모를 저장했습니다.`);
        render();
      };
    },
  });
}

function openInsArchiveModal({ onlyInactive = false } = {}) {
  const s = M.insuranceSummary();
  const notes = state.data.insuranceNotes || {};
  if (onlyInactive) {
    const list = s.groups.filter((g) => !g.regular);
    openBankModal({
      title: '🗂️ 자동차 연납 · 결제수단 이관 전 내역',
      subtitle: '월 고정 보험료 이중 합산을 막기 위해 별도 분리된 연납 및 과거 카드 결제분입니다',
      size: 'wide',
      bodyHtml: `<div class="bank-list">${list.map((g) => `
        <button type="button" class="bank-row" data-sub-ins="${esc(g.key)}">
          <div class="bank-row-left">
            <div class="bank-ico muted">🛡️</div>
            <div class="bank-title-wrap">
              <div class="bank-title">
                <span>${esc(g.insurer)}</span>
                <span class="chip">${esc(M.userName(g.owner))}</span>
                <span class="badge badge-muted">${g.transferred ? '결제수단 이관' : '연납·수시'}</span>
              </div>
              <div class="bank-desc wrap">${esc(notes[g.key] || `${g.lastMonth} 마지막 납입 · 12개월 누적 ${M.won(g.total)}`)}</div>
            </div>
          </div>
          <div class="bank-row-right">
            <div>
              <div class="bank-amt">${M.eokMan(g.lastTotal)}</div>
              <div class="bank-amt-sub">누적 ${M.eokMan(g.total)}</div>
            </div>
            <span class="bank-chev">›</span>
          </div>
        </button>`).join('')}</div>`,
      onMount: ({ qa, close }) => {
        qa('[data-sub-ins]').forEach((b) => {
          b.onclick = () => {
            const hit = s.groups.find((x) => x.key === b.dataset.subIns);
            close();
            openInsurerModal(hit);
          };
        });
      },
    });
    return;
  }

  openBankModal({
    title: '🧾 보험료 결제 원본 아카이브',
    subtitle: `최근 12개월 보험 카테고리 전체 결제 내역 ${s.rows.length}건입니다`,
    size: 'xwide',
    bodyHtml: `<div class="table-wrap" style="max-height:62vh;overflow:auto"><table>
      <thead><tr><th>날짜</th><th>보험사</th><th>가맹점 표기</th><th>사용자</th><th>수단</th><th class="num">금액</th></tr></thead>
      <tbody>${s.rows.map((t) => `<tr>
        <td>${esc(t.date)}</td>
        <td><b>${esc(t.insurer)}</b></td>
        <td>${esc(t.merchant)}</td>
        <td>${esc(M.userName(t.owner))}</td>
        <td>${esc(acctShort(t.accountId))}</td>
        <td class="num ${t.amount > 0 ? 'pos' : ''}"><b>${M.won(-t.amount)}</b></td>
      </tr>`).join('')}</tbody>
    </table></div>`,
  });
}

function mountInsurance() {
  const s = M.insuranceSummary();
  const topArch = document.getElementById('btnTopInsArchive');
  if (topArch) topArch.onclick = () => openInsArchiveModal();

  document.querySelectorAll('[data-open-ins]').forEach((btn) => {
    btn.onclick = () => openInsurerModal(s.groups[Number(btn.dataset.openIns)]);
  });
  const mInact = document.getElementById('menuInsInactive');
  if (mInact) mInact.onclick = () => openInsArchiveModal({ onlyInactive: true });
  const mArch = document.getElementById('menuInsArchive');
  if (mArch) mArch.onclick = () => openInsArchiveModal();
}

/* ================= 4탭: 증여·차용 (프라이빗 뱅킹형 세무 요약 · 팝업 원장) ================= */
const nowStamp = () => new Date().toISOString().slice(0, 19);
let giftChecks = [];
const GIFT_FIELDS = [
  ['증여재산가액', 'amount', 'amount'], ['증여재산가산액', 'addBack', 'addBack'], ['증여세 과세가액', 'taxable', 'taxable'],
  ['직계존속 공제', 'deductDirect', 'deductDirect'], ['기타친족 공제', 'deductOther', 'deductOther'],
  ['혼인·출산 공제', 'deductBirth', 'deductBirthTotal'], ['과세표준', 'base', 'base'], ['세율', 'rate', 'rate'],
  ['산출세액', 'calcTax', 'calcTax'], ['기납부세액', 'prevTax', 'prevTax'], ['신고세액공제', 'credit', 'credit'],
  ['자진납부할 세액', 'paid', 'paid'],
];
const sameGiftValue = (a, b, key) => (key === 'rate'
  ? String(a || '').replace(/^-$/, '0%') === String(b || '').replace(/^-$/, '0%')
  : (Number(a) || 0) === (Number(b) || 0));

function matchGiftReturn(r) {
  const recvIds = state.data.users.filter((u) => (u.name || '')[0] === r.receiverInitial).map((u) => u.id);
  let c = M.giftList().filter((g) => g.date === r.date);
  if (recvIds.length) c = c.filter((g) => recvIds.includes(g.receiver));
  if (r.giverInitial) { const c2 = c.filter((g) => (g.giver || '')[0] === r.giverInitial); if (c2.length) c = c2; }
  if (c.length > 1 && r.amount != null) { const c3 = c.filter((g) => Number(g.amount) === r.amount); if (c3.length) c = c3; }
  return { rec: c.length === 1 ? c[0] : null, many: c.length > 1, recvId: recvIds[0] || '' };
}

function renderGiftChecks() {
  return giftChecks.map((ck, i) => {
    if (ck.error) return `<div class="notice" style="margin-bottom:8px">${esc(ck.fileName)}: ${esc(ck.error)}</div>`;
    const r = ck.parsed;
    const m = matchGiftReturn(r);
    const head = `<div class="card-head"><h2 style="font-size:15px">신고서 대조 · ${esc(r.date.replace(/-/g, '.'))}</h2>
      <span class="muted">${esc(r.filing ? `${r.filing} 신고` : '')}${r.docNo ? ` · ${esc(r.docNo)}` : ''} · ${esc(ck.fileName)}</span></div>`;
    if (!m.rec) {
      return `<div class="card" style="background:var(--subtle)">${head}
        <p>${m.many ? '동일 날짜에 여러 건이 있어 자동 매칭을 건너뛰었습니다. 아래 표에서 직접 확인해 주세요.'
    : `앱에 등록되지 않은 신고서입니다. 증여재산가액 ${M.won(r.amount)} · 납부세액 ${M.won(r.paid)}`}</p>
        ${m.many ? '' : `<div class="btn-row"><button class="btn btn-primary" data-giftnew="${i}">신규 증여로 등록</button></div>`}</div>`;
    }
    const g = m.rec;
    const diffs = GIFT_FIELDS.filter(([, a, b]) => r[b] != null && !sameGiftValue(g[a], r[b], a));
    return `<div class="card" style="background:var(--subtle)">${head}
      <p class="muted">${esc(M.userName(g.receiver))} ← ${esc(g.giver)} (${esc(g.relation)}) ${g.status === '예상' ? '<span class="badge">예상</span>' : ''} 내역과 비교</p>
      <div class="table-wrap"><table><thead><tr><th>항목</th><th class="num">앱 기록</th><th class="num">신고서 PDF</th><th>일치</th></tr></thead>
      <tbody>${GIFT_FIELDS.filter(([, , b]) => r[b] != null).map(([label, a, b]) => {
    const ok = sameGiftValue(g[a], r[b], a);
    const fmt = (v) => (a === 'rate' ? esc(v || '-') : M.won(Number(v) || 0));
    return `<tr><td>${label}</td><td class="num">${fmt(g[a])}</td><td class="num">${fmt(r[b])}</td>
          <td>${ok ? '<span class="pos">✓</span>' : '<span class="neg">불일치</span>'}</td></tr>`;
  }).join('')}</tbody></table></div>
      ${diffs.length || g.status === '예상'
    ? `<div class="btn-row" style="margin-top:10px"><button class="btn btn-primary" data-giftapply="${i}">신고서 수치로 반영${diffs.length ? ` (${diffs.length}항목)` : ''}</button></div>`
    : '<p class="pos" style="margin-top:8px">모든 항목이 국세청 신고서와 100% 일치합니다 ✓</p>'}</div>`;
  }).join('');
}

function applyGiftReturn(rec, r) {
  Object.assign(rec, {
    amount: r.amount ?? rec.amount, addBack: r.addBack ?? 0, taxable: r.taxable ?? 0,
    deductDirect: r.deductDirect ?? 0, deductOther: r.deductOther ?? 0, deductBirth: r.deductBirthTotal ?? 0,
    base: r.base ?? 0, rate: r.rate === '0%' ? '-' : (r.rate || rec.rate), calcTax: r.calcTax ?? 0, prevTax: r.prevTax ?? 0,
    credit: r.credit ?? 0, paid: r.paid ?? 0, filing: r.filing || rec.filing, status: '신고', mt: nowStamp(),
  });
  if (r.docNo && !String(rec.note || '').includes(r.docNo)) rec.note = `${rec.note ? `${rec.note} / ` : ''}관리번호 ${r.docNo}`;
}

export function giftView() {
  const who = state.ui.user || 'all';
  const st = M.giftStatus(who);
  const uname = (id) => M.userName(id);
  const pctText = (r) => `${Math.round(r * 100)}%`;
  const dedBadge = (label, used, limit) => (used >= limit
    ? `<span class="chip">${esc(label)} <b class="neg">소진</b></span>`
    : `<span class="chip">${esc(label)} <b class="pos">${M.eokMan(limit - used)} 남음</b></span>`);

  const rows = M.giftList().filter((g) => who === 'all' || g.receiver === who);
  const givers = [...new Set(rows.map((g) => g.giver))];
  const giver = givers.includes(state.ui.giftGiver) ? state.ui.giftGiver : 'all';
  const shown = rows.filter((g) => giver === 'all' || g.giver === giver);
  const sum = (list) => {
    const total = list.reduce((t, g) => t + (Number(g.amount) || 0), 0);
    const paid = list.reduce((t, g) => t + (Number(g.paid) || 0), 0);
    return { total, paid, count: list.length, rate: total ? paid / total : 0 };
  };
  const tot = sum(shown);
  const byRecv = [...new Set(shown.map((g) => g.receiver))].map((id) => ({ id, ...sum(shown.filter((g) => g.receiver === id)) }));
  const groups = st.groups.filter((o) => giver === 'all' || o.givers.includes(giver));
  const relOf = (name) => [...new Set(rows.filter((g) => g.giver === name).map((g) => g.relation))].join('·');
  const todayIso = today();

  const fl = M.familyLoans().filter((l) => who === 'all' || l.owner === who);
  const dday = (n) => (n == null ? '' : n >= 0 ? `D-${n}` : `${-n}일 경과`);
  const ymd = (d) => (d ? esc(d.replace(/-/g, '.')) : '-');

  const famLoanSpotlight = `<div class="card">
    <div class="card-head">
      <div>
        <h2>가족 차용 세무 사후관리</h2>
        <div class="muted">법정 적정이자율(4.6%) 기준 연간 이자 이익 1,000만원 미만 비과세 한도 및 만기·갱신 관리</div>
      </div>
      <div class="btn-row">
        <button type="button" class="btn" id="btnManageFamLoan" style="font-size:12.5px;padding:6px 11px">차용 조건 편집 · 추가</button>
      </div>
    </div>
    ${fl.length ? `<div class="fund-grid">${fl.map((l) => {
      const info = M.familyLoanInfo(l);
      const ratio = Math.min(100, Math.round((info.benefit / M.GIFT_RULES.loanFree) * 100));
      return `<div class="fund-card tap" data-open-famloan style="cursor:pointer" role="button" tabindex="0">
        <div>
          <div class="fund-top">
            <div>
              <div class="fund-name">${esc(uname(l.owner))} ← ${esc(l.lender || '-')} (${esc(l.lenderRelation || '')})</div>
              <div class="muted" style="font-size:12px;margin-top:2px">약정 ${ymd(l.startDate)} ~ ${ymd(l.endDate)} · 확정일자 ${ymd(l.confirmedDate)}</div>
            </div>
            <span class="badge ${info.taxable ? 'badge-bad' : 'badge-good'}">${info.taxable ? '과세 주의' : '증여의제 비대상'}</span>
          </div>
          <div class="fund-val-big" style="margin-top:8px" title="${esc(M.won(l.balance))}">${M.eokMan(l.balance)} <span class="muted" style="font-size:13px;font-weight:650">(이율 ${Number(l.rate) || 0}%)</span></div>
          <div class="fund-sub-line">
            <span>연 무이자 이익 <b>${M.eokMan(info.benefit)}</b> / 비과세 상한 1,000만원 (${ratio}%)</span>
          </div>
        </div>
        <div>
          <div class="mini-bar" style="margin-top:8px"><i style="width:${ratio}%;background:${info.taxable ? 'var(--bad)' : 'var(--good)'}"></i></div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:7px;font-size:12px;gap:6px;flex-wrap:wrap">
            <span class="muted">${esc(l.memo || '증빙자료 폴더 보관됨')}</span>
            ${l.renewPlan ? `<span class="badge badge-warn">갱신 ${ymd(l.renewPlan)} (${dday(info.toRenew)})</span>` : `<span class="badge">만기 ${dday(info.toEnd)}</span>`}
          </div>
        </div>
      </div>`;
    }).join('')}</div>` : '<p class="muted">현재 유지 중인 가족 차용 내역이 없습니다.</p>'}
  </div>`;

  const groupCardsHtml = groups.map((o, idx) => {
    const cap = o.bracket.upto === Infinity ? o.base : o.bracket.upto;
    const pctUsed = cap > 0 ? Math.min(100, Math.round((o.base / cap) * 100)) : 0;
    const isDirect = o.key.endsWith('|부모');
    return `<div class="fund-card tap" data-open-giftgrp="${idx}" style="cursor:pointer" role="button" tabindex="0">
      <div>
        <div class="fund-top">
          <div>
            <div class="fund-name">${esc(uname(o.receiver))} ← ${esc(o.givers.join('·'))}</div>
            <div class="muted" style="font-size:12px;margin-top:2px">${isDirect ? '직계존속 부·모 합산' : `${esc(o.relation)} 별도 합산`} · 신고 ${o.items.length}건</div>
          </div>
          <span class="badge badge-good">${pctText(o.bracket.rate)} 세율 구간</span>
        </div>
        <div style="margin-top:8px">
          <div class="muted" style="font-size:11.5px;font-weight:650">${pctText(o.bracket.rate)} 구간 잔여 한도</div>
          <div class="fund-val-big pos" title="${esc(o.bracket.room == null ? '-' : M.won(o.bracket.room))}">${o.bracket.room == null ? '상한 없음' : M.eokMan(o.bracket.room)}</div>
        </div>
        <div class="fund-sub-line">
          <span>10년 합산 <b>${M.eokMan(o.window)}</b></span>
          <span>· 과세표준 ${M.eokMan(o.base)}</span>
        </div>
      </div>
      <div>
        <div class="mini-bar" style="margin-top:8px"><i style="width:${pctUsed}%"></i></div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;font-size:11.5px" class="muted">
          <span>${o.nextDrop ? `최초 합산제외 ${esc(o.nextDrop.date.replace(/-/g, '.'))} (${M.eokMan(o.nextDrop.amount)})` : '10년 내 합산 제외 예정 없음'}</span>
          <span style="color:var(--brand);font-weight:700">내역 ›</span>
        </div>
      </div>
    </div>`;
  }).join('');

  return `
  <div class="subnav-bar" style="margin-bottom:12px">
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
      ${st.count ? `<select id="giftGiver" aria-label="증여자 필터" style="width:auto;margin:0;padding:6px 10px;font-size:13px;font-weight:650">
        <option value="all">전체 증여자 (${rows.length}건)</option>
        ${givers.map((n) => `<option value="${esc(n)}" ${n === giver ? 'selected' : ''}>${esc(n)} (${esc(relOf(n))})</option>`).join('')}
      </select>` : ''}
      <span class="chip">자료/증여증빙자료 원본 보관됨</span>
    </div>
    <div class="btn-row">
      <button type="button" class="btn btn-primary" id="btnTopGiftSim" style="font-size:12.5px;padding:6px 12px">🧮 증여세 계산기</button>
      <button type="button" class="btn" id="btnTopGiftLedger" style="font-size:12.5px;padding:6px 12px">📜 신고 원장 (${shown.length})</button>
    </div>
  </div>

  ${st.count ? `
  <div class="grid" style="margin-bottom:14px">
    <div class="tile">
      <div class="label">신고 증여재산 합계${giver === 'all' ? '' : ` · ${esc(giver)}`}</div>
      <div class="value" title="${esc(M.won(tot.total))}">${M.eokMan(tot.total)}</div>
      <div class="sub">${M.won(tot.total)} (${tot.count}건)</div>
    </div>
    <div class="tile">
      <div class="label">납부 증여세 합계</div>
      <div class="value" title="${esc(M.won(tot.paid))}">${M.eokMan(tot.paid)}</div>
      <div class="sub">${M.won(tot.paid)} · 평균 실효세율 ${M.pct(tot.rate)}</div>
    </div>
    ${byRecv.length > 1 ? byRecv.map((r) => `<div class="tile">
      <div class="label">${esc(uname(r.id))} 누적 수증</div>
      <div class="value" title="${esc(M.won(r.total))}">${M.eokMan(r.total)}</div>
      <div class="sub">세액 ${M.eokMan(r.paid)} (${r.count}건 · ${M.pct(r.rate)})</div>
    </div>`).join('') : ''}
  </div>` : `<div class="card"><h2>등록된 증여 신고 내역이 없습니다</h2>
    <p class="muted">아래 신고 원장·PDF 대조 메뉴에서 국세청 신고서 PDF나 증여 JSON을 불러올 수 있습니다.</p></div>`}

  ${famLoanSpotlight}

  ${st.count ? `
  <div class="card">
    <div class="card-head">
      <div>
        <h2>증여자 그룹별 10년 합산 · 세율 구간 잔여 한도</h2>
        <div class="muted">${todayIso} 기준 · 20% 구간 내 추가 수증 시 신고세액공제(3%) 반영 실효세율은 19.4%입니다 · 카드를 누르면 신고 이력을 봅니다</div>
      </div>
    </div>
    <div class="fund-grid">${groupCardsHtml}</div>
    <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:6px">
      ${st.receivers.map((r) => `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:13px">
        <b style="min-width:52px">${esc(uname(r.id))} 공제</b>
        ${dedBadge('직계 5천만', r.direct, M.GIFT_RULES.limits.direct)}
        ${dedBadge('혼인·출산 1억', r.birth, M.GIFT_RULES.limits.birth)}
        ${dedBadge('기타친족 1천만', r.other, M.GIFT_RULES.limits.other)}
      </div>`).join('')}
    </div>
  </div>` : ''}

  <div class="menu-grid">
    <button type="button" class="menu-tile" id="menuGiftSim">
      <div class="menu-tile-left">
        <div class="menu-tile-ico">🧮</div>
        <div>
          <div class="menu-tile-title">신규 증여 예상 세액 시뮬레이터</div>
          <div class="menu-tile-sub">10년 합산·기납부세액 반영 예상 증여세 계산</div>
        </div>
      </div>
      <span class="bank-chev">›</span>
    </button>
    <button type="button" class="menu-tile" id="menuGiftLedger">
      <div class="menu-tile-left">
        <div class="menu-tile-ico">📜</div>
        <div>
          <div class="menu-tile-title">국세청 신고 확정 원장 (${shown.length}건)</div>
          <div class="menu-tile-sub">1원 단위 신고 원장 · 홈택스 신고서 PDF 대조</div>
        </div>
      </div>
      <span class="bank-chev">›</span>
    </button>
  </div>`;
}

function openFamilyLoanModal() {
  const who = state.ui.user || 'all';
  const uname = (id) => M.userName(id);
  openBankModal({
    title: '가족 차용 조건 관리',
    subtitle: '무이자 한도(약 2억 1,739만원) 이내라도 만기 갱신 시 일부 원금 상환 기록과 확정일자를 함께 남기세요',
    size: 'xwide',
    bodyHtml: `<div id="mFamLoanWrap"></div>`,
    onMount: ({ q }) => {
      const paint = () => {
        const fl = M.familyLoans().filter((l) => who === 'all' || l.owner === who);
        q('#mFamLoanWrap').innerHTML = `
          <div class="btn-row" style="margin-bottom:10px">
            <button type="button" class="btn btn-primary" id="mAddFamLoan">+ 가족 차용 추가</button>
          </div>
          ${fl.length ? `<div class="table-wrap"><table>
            <thead><tr><th>차용인 ← 대여인</th><th class="num">차용 잔액(원)</th><th class="num">이율(%)</th><th>약정일 ~ 만기일</th>
              <th>확정일자</th><th>갱신 예정일</th><th class="num">연 이자혜택</th><th>메모</th></tr></thead>
            <tbody>${fl.map((l) => {
              const info = M.familyLoanInfo(l);
              const i = state.data.loans.indexOf(l);
              return `<tr data-famloan="${i}">
                <td>${esc(uname(l.owner))} ← <input data-f="lender" value="${esc(l.lender || '')}" placeholder="이름" style="width:80px">
                  <select data-f="lenderRelation">${M.GIFT_RELATIONS.map((r) => `<option ${r === l.lenderRelation ? 'selected' : ''}>${r}</option>`).join('')}</select></td>
                <td class="num"><input data-f="balance" data-num type="number" value="${l.balance || 0}" style="min-width:120px;text-align:right"></td>
                <td class="num"><input data-f="rate" data-num type="number" step="0.01" value="${l.rate || 0}" style="width:70px;text-align:right"></td>
                <td><input data-f="startDate" type="date" value="${esc(l.startDate || '')}"> ~ <input data-f="endDate" type="date" value="${esc(l.endDate || '')}"></td>
                <td><input data-f="confirmedDate" type="date" value="${esc(l.confirmedDate || '')}"></td>
                <td><input data-f="renewPlan" type="date" value="${esc(l.renewPlan || '')}"></td>
                <td class="num">${M.won(info.benefit)}</td>
                <td><input data-f="memo" value="${esc(l.memo || '')}" style="min-width:160px"></td></tr>`;
            }).join('')}</tbody>
          </table></div>` : '<p class="muted">등록된 가족 차용이 없습니다.</p>'}
        `;
        q('#mAddFamLoan').onclick = () => {
          state.data.loans ||= [];
          const uId = state.ui.user && state.ui.user !== 'all' ? state.ui.user : state.data.users[0].id;
          const d = today();
          state.data.loans.push({
            id: `loan_${Date.now().toString(36)}`, name: '가족 차용', bank: '가족 차용', number: '', owner: uId,
            principal: 0, balance: 0, balanceDate: d, rate: 0, type: 'interest_only', startDate: d,
            endDate: `${Number(d.slice(0, 4)) + 2}${d.slice(4)}`, monthlyPayment: 0, payAccountId: '', memo: '',
            family: true, lender: '', lenderRelation: '부', confirmedDate: '', renewPlan: '',
          });
          touch(); render(); paint();
        };
        q('#mFamLoanWrap').querySelectorAll('[data-famloan]').forEach((tr) => {
          const l = state.data.loans[Number(tr.dataset.famloan)];
          tr.querySelectorAll('[data-f]').forEach((el) => {
            const f = el.dataset.f;
            el.onchange = () => {
              l[f] = el.hasAttribute('data-num') ? Number(el.value) || 0 : el.value;
              if (f === 'balance') { l.balanceDate = today(); if (!l.principal) l.principal = l[f]; }
              if (f === 'lender' && (!l.name || l.name === '가족 차용')) l.name = `${l.lender} 차용`;
              touch(); render(); paint();
            };
          });
        });
      };
      paint();
    },
  });
}

function openGiftGroupModal(grp) {
  if (!grp) return;
  const uname = (id) => M.userName(id);
  const todayIso = today();
  openBankModal({
    title: `${uname(grp.receiver)} ← ${grp.givers.join('·')} 합산 그룹`,
    subtitle: `10년 합산 ${M.won(grp.window)} · 현재 과세표준 ${M.won(grp.base)} · 기납부세액 공제액 ${M.won(grp.prevTax)}`,
    size: 'xwide',
    bodyHtml: `
      <div class="grid" style="margin-bottom:12px">
        <div class="tile"><div class="label">${Math.round(grp.bracket.rate * 100)}% 구간 잔여 한도</div>
          <div class="value pos">${grp.bracket.room == null ? '상한 없음' : M.eokMan(grp.bracket.room)}</div>
          <div class="sub">${grp.bracket.room == null ? '-' : M.won(grp.bracket.room)}</div></div>
        <div class="tile"><div class="label">10년 합산 증여액</div>
          <div class="value">${M.eokMan(grp.window)}</div>
          <div class="sub">누적 총액 ${M.won(grp.total)}</div></div>
        <div class="tile"><div class="label">누적 납부 증여세</div>
          <div class="value">${M.eokMan(grp.paid)}</div>
          <div class="sub">${M.won(grp.paid)}</div></div>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>증여일</th><th>10년 합산 제외일</th><th>증여자</th><th>유형</th><th class="num">증여재산가액</th><th class="num">과세표준</th><th class="num">자진납부세액</th><th>비고</th></tr></thead>
        <tbody>${grp.items.map((g) => {
          const drop = M.giftDropDate(g);
          const left = Math.round((new Date(drop) - new Date(todayIso)) / 86400000);
          return `<tr>
            <td>${esc(g.date.replace(/-/g, '.'))}</td>
            <td>${esc(drop.replace(/-/g, '.'))} ${left < 0 ? '<span class="badge badge-good">제외됨</span>' : left <= 730 ? `<span class="badge badge-warn">D-${left}</span>` : ''}</td>
            <td><b>${esc(g.giver)}</b> (${esc(g.relation)})</td>
            <td>${esc(g.type || '')}</td>
            <td class="num"><b>${M.won(g.amount)}</b></td>
            <td class="num">${M.won(g.base)}</td>
            <td class="num"><b>${M.won(g.paid)}</b></td>
            <td style="white-space:normal" class="muted">${esc(g.note || '')}</td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>
    `,
  });
}

function openGiftSimModal() {
  const who = state.ui.user && state.ui.user !== 'all' ? state.ui.user : state.data.users[0].id;
  const quick = [[50000000, '5,000만'], [100000000, '1억'], [150000000, '1.5억'], [200000000, '2억'], [300000000, '3억']];
  openBankModal({
    title: '🧮 신규 증여 예상 세액 시뮬레이터',
    subtitle: '기존 10년 내 증여 합산액과 기납부세액·신고세액공제(3%)를 자동 반영해 예상 세금을 계산합니다',
    size: 'wide',
    bodyHtml: `
      <div class="row-2">
        <label class="field">예상 증여일<input type="date" id="mgDate" value="${today()}"></label>
        <label class="field">수증자<select id="mgRecv">${state.data.users.map((u) => `<option value="${u.id}" ${u.id === who ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
        <label class="field">증여자 성명<input id="mgGiver" placeholder="예: 부·모·시부·장인 성명"></label>
        <label class="field">관계 (수증자 기준)<select id="mgRel">${M.GIFT_RELATIONS.map((r) => `<option>${r}</option>`).join('')}</select></label>
        <label class="field">증여재산 유형<input id="mgType" value="현금"></label>
        <label class="field">증여재산가액 (원)<input id="mgAmt" type="number" inputmode="numeric" placeholder="예: 100000000" value="100000000"></label>
      </div>
      <div class="pick" id="mgQuick">
        ${quick.map(([v, lbl]) => `<button type="button" data-mg-amt="${v}" class="${v === 100000000 ? 'is-active' : ''}">${lbl}</button>`).join('')}
      </div>
      <div class="notice" id="mgEst" style="margin-top:8px"></div>
      <div class="btn-row" style="justify-content:space-between;margin-top:12px">
        <button type="button" class="btn btn-primary" id="mgSave">예상 내역으로 원장에 추가</button>
        <button type="button" class="btn btn-quiet" data-bm-close>닫기</button>
      </div>
    `,
    onMount: ({ q, qa, close }) => {
      const read = () => ({
        date: q('#mgDate').value, receiver: q('#mgRecv').value, giver: q('#mgGiver').value.trim(),
        relation: q('#mgRel').value, type: q('#mgType').value.trim() || '현금', amount: Number(q('#mgAmt').value) || 0,
      });
      const showEst = () => {
        const v = read();
        if (!v.amount) { q('#mgEst').textContent = '증여 금액을 입력해 주세요.'; return; }
        const e2 = M.giftEstimate(v);
        const eff = v.amount > 0 ? e2.paid / v.amount : 0;
        q('#mgEst').innerHTML = `
          <div style="font-size:15px;margin-bottom:4px">예상 자진납부 세액 <b class="neg" style="font-size:19px">${M.eokMan(e2.paid)}</b> (${M.won(e2.paid)} · 이번 증여액 대비 실효 <b>${M.pct(eff)}</b>)</div>
          <div>예상 과세표준 <b>${M.won(e2.base)}</b> · 한계세율 <b>${esc(e2.rate)}</b> · 산출세액 ${M.won(e2.calcTax)} − 기납부 ${M.won(e2.prevTax)} − 신고공제(3%) ${M.won(e2.credit)}</div>
          ${e2.droppedSinceLast ? '<div class="neg" style="margin-top:4px">※ 마지막 신고 이후 10년 경과로 합산 제외된 과거 증여가 있어 세무사 재검산을 권장합니다.</div>' : ''}`;
      };
      ['#mgDate', '#mgRecv', '#mgGiver', '#mgRel', '#mgAmt'].forEach((sel) => {
        q(sel).addEventListener('input', showEst);
        q(sel).addEventListener('change', showEst);
      });
      qa('[data-mg-amt]').forEach((b) => {
        b.onclick = () => {
          q('#mgAmt').value = b.dataset.mgAmt;
          qa('[data-mg-amt]').forEach((x) => x.classList.toggle('is-active', x === b));
          showEst();
        };
      });
      q('#mgSave').onclick = () => {
        const v = read();
        if (!v.date || !v.giver || !v.amount) { toast('증여일, 증여자 성명, 금액을 모두 입력해 주세요.'); return; }
        const e2 = M.giftEstimate(v);
        state.data.gifts ||= [];
        const rec = {
          id: `g_${Date.now().toString(36)}`, ...v, ...e2, filing: '', status: '예상',
          note: '앱 시뮬레이션 예상치 (신고 후 신고서 수치로 확정 필요)', mt: nowStamp(),
        };
        delete rec.droppedSinceLast;
        state.data.gifts.push(rec);
        touch();
        close();
        toast('예상 증여 내역을 추가했습니다.');
        render();
      };
      showEst();
    },
  });
}

function openGiftLedgerModal() {
  const who = state.ui.user || 'all';
  const uname = (id) => M.userName(id);
  let localEdit = editable();

  openBankModal({
    title: '📜 국세청 신고서 기준 확정 원장 · PDF 대조',
    subtitle: '홈택스 증여세 신고서 PDF를 올려 1원 단위 일치 여부를 검증하거나 원장을 편집합니다',
    size: 'xwide',
    bodyHtml: `<div id="mGiftLedgerWrap"></div>`,
    onMount: ({ q }) => {
      const paint = () => {
        const rows = M.giftList().filter((g) => who === 'all' || g.receiver === who);
        const givers = [...new Set(rows.map((g) => g.giver))];
        const giver = givers.includes(state.ui.giftGiver) ? state.ui.giftGiver : 'all';
        const shown = rows.filter((g) => giver === 'all' || g.giver === giver);
        const todayIso = today();
        const dropCell = (g) => {
          const d = M.giftDropDate(g);
          const left = Math.round((new Date(d) - new Date(todayIso)) / 86400000);
          return `<td style="white-space:nowrap">${esc(d.replace(/-/g, '.'))}${left < 0 ? ' <span class="badge badge-good">합산 제외됨</span>'
            : left <= 365 ? ` <span class="badge badge-warn">D-${left}</span>` : ''}</td>`;
        };

        const wrap = q('#mGiftLedgerWrap');
        wrap.innerHTML = `
          <div class="btn-row" style="justify-content:space-between;margin-bottom:10px">
            <div class="btn-row">
              <label class="btn btn-primary">📄 신고서 PDF 자동 대조<input type="file" id="mGiftPdf" accept=".pdf,application/pdf" multiple hidden></label>
              <label class="btn btn-quiet">증여 JSON 병합<input type="file" id="mGiftFile" accept=".json,application/json" hidden></label>
            </div>
            <button type="button" class="btn ${localEdit ? 'btn-primary' : ''}" id="mglToggle">${localEdit ? '✓ 편집 완료' : '✏️ 원장 직접 편집'}</button>
          </div>
          <div id="mGiftCheck">${renderGiftChecks()}</div>
          <div class="table-wrap" style="max-height:58vh;overflow:auto"><table>
            <thead><tr><th>증여일</th><th>10년 합산 제외</th><th>수증자</th><th>증여자</th><th>재산유형</th><th class="num">증여재산가액</th>
              <th class="num">과세표준</th><th class="num">산출세액</th><th class="num">자진납부세액</th><th>구분</th><th>관리번호·비고</th>${localEdit ? '<th></th>' : ''}</tr></thead>
            <tbody>${shown.map((g) => (localEdit ? `<tr data-gift="${esc(g.id)}">
              <td><input data-f="date" type="date" value="${esc(g.date)}"></td>
              ${dropCell(g)}
              <td>${esc(uname(g.receiver))}</td>
              <td><input data-f="giver" value="${esc(g.giver)}" style="min-width:80px">
                <select data-f="relation">${M.GIFT_RELATIONS.map((r) => `<option ${r === g.relation ? 'selected' : ''}>${r}</option>`).join('')}</select></td>
              <td><input data-f="type" value="${esc(g.type || '')}" style="min-width:110px"></td>
              <td class="num"><input data-f="amount" data-num type="number" value="${g.amount || 0}" style="min-width:120px;text-align:right"></td>
              <td class="num"><input data-f="base" data-num type="number" value="${g.base || 0}" style="min-width:120px;text-align:right"></td>
              <td class="num"><input data-f="calcTax" data-num type="number" value="${g.calcTax || 0}" style="min-width:110px;text-align:right"></td>
              <td class="num"><input data-f="paid" data-num type="number" value="${g.paid || 0}" style="min-width:110px;text-align:right"></td>
              <td><select data-f="status"><option ${g.status === '신고' ? 'selected' : ''}>신고</option><option ${g.status === '예상' ? 'selected' : ''}>예상</option></select></td>
              <td><input data-f="note" value="${esc(g.note || '')}" style="min-width:160px"></td>
              <td><button class="btn btn-quiet" data-f="del" type="button">✕</button></td></tr>`
            : `<tr><td>${esc(g.date.replace(/-/g, '.'))}</td>${dropCell(g)}<td>${esc(uname(g.receiver))}</td>
                <td><b>${esc(g.giver)}</b> <span class="muted">(${esc(g.relation)})</span></td><td style="white-space:normal">${esc(g.type || '')}</td>
                <td class="num"><b>${M.won(g.amount)}</b></td><td class="num">${M.won(g.base)}</td><td class="num">${M.won(g.calcTax)}</td>
                <td class="num"><b>${M.won(g.paid)}</b></td>
                <td>${g.status === '예상' ? '<span class="badge badge-warn">예상</span>' : '<span class="badge badge-good">신고</span>'}</td>
                <td style="white-space:normal;min-width:170px"><span class="muted">${esc(g.note || '')}</span></td></tr>`)).join('')}
            </tbody>
          </table></div>
        `;

        q('#mglToggle').onclick = () => { localEdit = !localEdit; paint(); };
        q('#mGiftPdf').onchange = async (e) => {
          const files = [...e.target.files];
          if (!files.length) return;
          q('#mGiftCheck').innerHTML = '<p class="muted">신고서 PDF를 판독하는 중…</p>';
          giftChecks = [];
          for (const f of files) {
            try {
              const parsed = await parseGiftReturn(f);
              giftChecks.push(parsed ? { fileName: f.name, parsed } : { fileName: f.name, error: '국세청 증여세 신고서 양식이 아닙니다.' });
            } catch (err) { giftChecks.push({ fileName: f.name, error: err.message }); }
          }
          paint();
        };
        wrap.querySelectorAll('[data-giftapply]').forEach((b) => {
          b.onclick = () => {
            const ck = giftChecks[Number(b.dataset.giftapply)];
            const m = matchGiftReturn(ck.parsed);
            if (!m.rec) return;
            applyGiftReturn(m.rec, ck.parsed);
            touch(); toast('신고서 수치로 확정 반영했습니다.'); render(); paint();
          };
        });
        wrap.querySelectorAll('[data-giftnew]').forEach((b) => {
          b.onclick = () => {
            const r = giftChecks[Number(b.dataset.giftnew)].parsed;
            const rel = { 자: '부', 녀: '부', 사위: '장인', 자부: '시부', 며느리: '시부' }[r.relationText] || '기타친족';
            const rec = { id: `g_${Date.now().toString(36)}`, date: r.date, receiver: matchGiftReturn(r).recvId || state.data.users[0].id,
              giver: `${r.giverInitial || ''}**`, relation: rel, type: '현금', note: '신고서 PDF 등록분 (증여자 성명·관계 확인 필요)' };
            applyGiftReturn(rec, r);
            state.data.gifts ||= [];
            state.data.gifts.push(rec);
            touch(); toast('새 증여로 추가했습니다.'); render(); paint();
          };
        });
        q('#mGiftFile').onchange = async (e) => {
          try {
            const data = JSON.parse(await e.target.files[0].text());
            const list = Array.isArray(data) ? data : data.gifts;
            if (!Array.isArray(list)) throw new Error('증여 내역(gifts) 형식의 JSON이 아닙니다.');
            const r = mergeGifts(list);
            touch();
            toast(r.added || r.updated ? `증여 내역 병합 완료 (추가 ${r.added}건, 갱신 ${r.updated}건)` : '변경된 증여 내역이 없습니다.');
            render(); paint();
          } catch (err) { toast(err.message); }
        };
        if (!localEdit) return;
        wrap.querySelectorAll('[data-gift]').forEach((tr) => {
          const rec = (state.data.gifts || []).find((x) => x.id === tr.dataset.gift);
          if (!rec) return;
          tr.querySelectorAll('[data-f]').forEach((el) => {
            const f = el.dataset.f;
            if (f === 'del') {
              el.onclick = () => {
                if (!confirm(`${rec.date} ${rec.giver} ${M.won(rec.amount)} 내역을 삭제할까요?`)) return;
                rec.deleted = true;
                rec.mt = nowStamp();
                touch(); render(); paint();
              };
              return;
            }
            el.onchange = () => {
              rec[f] = el.hasAttribute('data-num') ? Number(el.value) || 0 : el.value;
              rec.mt = nowStamp();
              touch(); render(); paint();
            };
          });
        });
      };
      paint();
    },
  });
}

function mountGift() {
  const who = state.ui.user || 'all';
  const st = M.giftStatus(who);
  const rows = M.giftList().filter((g) => who === 'all' || g.receiver === who);
  const givers = [...new Set(rows.map((g) => g.giver))];
  const giver = givers.includes(state.ui.giftGiver) ? state.ui.giftGiver : 'all';
  const groups = st.groups.filter((o) => giver === 'all' || o.givers.includes(giver));

  const giverSel = document.getElementById('giftGiver');
  if (giverSel) giverSel.onchange = () => { state.ui.giftGiver = giverSel.value; saveUI(); render(); };

  const btnFam = document.getElementById('btnManageFamLoan');
  if (btnFam) btnFam.onclick = () => openFamilyLoanModal();
  document.querySelectorAll('[data-open-famloan]').forEach((card) => {
    card.onclick = () => openFamilyLoanModal();
    card.onkeydown = (e) => { if (e.key === 'Enter') openFamilyLoanModal(); };
  });

  document.querySelectorAll('[data-open-giftgrp]').forEach((card) => {
    card.onclick = () => openGiftGroupModal(groups[Number(card.dataset.openGiftgrp)]);
    card.onkeydown = (e) => { if (e.key === 'Enter') openGiftGroupModal(groups[Number(card.dataset.openGiftgrp)]); };
  });

  ['btnTopGiftSim', 'menuGiftSim'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.onclick = () => openGiftSimModal();
  });
  ['btnTopGiftLedger', 'menuGiftLedger'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.onclick = () => openGiftLedgerModal();
  });
}

/* ================= 5탭: 업데이트 (월말 업로드 <-> 메모 <-> 설정) ================= */
export function manageView() {
  const sub = ['monthly', 'memo', 'settings'].includes(state.ui.manageSub) ? state.ui.manageSub : 'monthly';
  state.ui.manageSub = sub;
  const memoCnt = memoList().filter((m) => String(m.text || '').trim()).length;
  const permOn = gd.isPermanentMode() && !gd.drive.authError;

  const bar = `<div class="subnav-bar">
    <div class="subnav" role="tablist">
      <button type="button" data-mg-sub="monthly" class="${sub === 'monthly' ? 'is-active' : ''}">⚡ 월말 업로드</button>
      <button type="button" data-mg-sub="memo" class="${sub === 'memo' ? 'is-active' : ''}">📝 부부 메모${memoCnt ? ` (${memoCnt})` : ''}</button>
      <button type="button" data-mg-sub="settings" class="${sub === 'settings' ? 'is-active' : ''}">⚙️ 동기화·설정</button>
    </div>
    <span class="badge ${permOn ? 'badge-good' : 'badge-muted'}">${permOn ? '영구 동기화 활성' : (gd.drive.fileId ? '드라이브 연결됨' : '오프라인/로컬')}</span>
  </div>`;

  if (sub === 'memo') return bar + memoViewHtml();
  if (sub === 'settings') return bar + settingsHtml();
  return bar + monthlyViewHtml();
}

function mountManage() {
  document.querySelectorAll('[data-mg-sub]').forEach((b) => {
    b.onclick = () => { state.ui.manageSub = b.dataset.mgSub; saveUI(); render(); };
  });
  if (state.ui.manageSub === 'memo') mountMemo();
  else if (state.ui.manageSub === 'settings') mountSettings();
  else mountMonthly();
}

/* ---------- 파일 올리기 공통 헬퍼 (월말 업로드에서 사용) ---------- */
function askBigSpend(list) {
  const big = list.filter((t) => t.type === 'expense' && !t.excluded && -t.amount >= BIG_SPEND && M.majorOf(t.categoryId) === '변동비');
  if (!big.length) return;
  const root = document.getElementById('modalRoot') || document.body;
  const box = document.createElement('div');
  box.className = 'modal-backdrop';
  box.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="bigTitle">
    <h2 id="bigTitle">100만원 초과 지출 ${big.length}건 확인</h2>
    <p class="muted">가전·여행처럼 한 번만 있는 큰 지출을 체크하시면 '일회성 큰 지출'로 분리되어 월 평균 추세가 왜곡되지 않습니다.</p>
    <div class="modal-list">${big.map((t, i) => `<label class="modal-row">
      <input type="checkbox" data-big="${i}">
      <span class="modal-main">${esc(t.merchant)}
        <small>${t.date.slice(5).replace('-', '/')} · ${esc(M.categoryName(t.categoryId))}</small></span>
      <b class="num">${M.won(-t.amount)}</b></label>`).join('')}</div>
    <div class="btn-row">
      <button class="btn btn-primary" type="button" data-act="apply">체크 항목 일회성 분리</button>
      <button class="btn" type="button" data-act="skip">일반 소비로 유지</button>
    </div></div>`;
  root.appendChild(box);
  box.querySelector('[data-act="skip"]').onclick = () => box.remove();
  box.querySelector('[data-act="apply"]').onclick = () => {
    let n = 0;
    box.querySelectorAll('[data-big]').forEach((cb) => {
      if (!cb.checked) return;
      const t = big[Number(cb.dataset.big)];
      t.categoryId = 'once_big';
      markEdited(t);
      n += 1;
    });
    box.remove();
    if (n) { touch(); toast(`${n}건을 일회성 큰 지출로 분리했습니다.`); render(); }
  };
}

function guessOwner(parsed, card) {
  const acct = state.data.accounts.find((a) => a.id === card.accountId);
  if (acct?.owner) return acct.owner;
  const byName = state.data.users.find((u) => parsed.fileName.includes(u.name));
  if (byName) return byName.id;
  if (/아내|와이프|집사람|처/.test(parsed.fileName) && state.data.users[1]) return state.data.users[1].id;
  if (/가족/.test(card.cardRaw)) {
    const other = state.data.users.find((u) => u.id !== state.data.users[0].id);
    if (other) return other.id;
  }
  return state.data.users[0].id;
}

function guessAccountName(parsed, card) {
  const brand = (parsed.kind.match(/현대카드|신한카드|삼성카드/)
    || parsed.fileName.match(/신한|국민|우리|하나|농협|기업|카카오|토스|전북|삼성|현대|롯데|비씨/) || ['새 계좌'])[0];
  const person = state.data.users.find((u) => parsed.fileName.includes(u.name));
  const tail = (card.cardRaw.match(/(\d{3,4})\*?\s*$/) || [])[1] || '';
  return `${brand}${person ? `(${person.name})` : ''}${tail ? ` ${tail}` : ''}`.trim();
}

function mountUpload(input, out, onDone) {
  input.onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    out.innerHTML = '<div class="card"><p class="muted">파일 분석 중…</p></div>';
    try {
      const parsed = await parseFile(file);
      const rec = reconcile(parsed);
      out.innerHTML = renderReconcile(parsed, rec);
      bindCardMapping(parsed, rec, out, onDone);
    } catch (err) {
      out.innerHTML = `<div class="card"><h2>파일을 읽지 못했습니다</h2><p class="neg">${esc(err.message)}</p></div>`;
    }
  };
}

function renderLinkSuggestions(sugg) {
  const assets = state.data.otherAssets || [];
  const pick = (s2) => {
    if (!s2.asset) return '';
    const re = new RegExp(s2.asset);
    return assets.find((a) => re.test(a.name))?.name || '';
  };
  return `<div class="card">
    <div class="card-head"><h2>저축·투자 자동 연결 확인</h2><span class="muted">${sugg.length}건</span></div>
    <div class="table-wrap"><table>
      <thead><tr><th>날짜</th><th>적요</th><th class="num">금액</th><th>연결할 자산</th><th>규칙 기억</th></tr></thead>
      <tbody>${sugg.map((s2, i) => {
    const chosen = pick(s2);
    return `<tr data-sugg="${i}">
        <td>${s2.t.date.slice(5)}</td>
        <td style="white-space:normal">${esc(s2.t.merchant)}</td>
        <td class="num">${M.won(-s2.t.amount)}</td>
        <td><select data-sel>
          <option value="">연결 안 함</option>
          ${assets.map((a) => `<option value="${esc(a.name)}" ${a.name === chosen ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
        </select></td>
        <td style="text-align:center"><input type="checkbox" data-remember ${s2.ruleId ? 'disabled' : ''}></td>
      </tr>`;
  }).join('')}</tbody></table></div>
    <div class="btn-row" style="margin-top:10px"><button class="btn btn-primary" id="linkApply">자산 원금에 반영</button></div>
  </div>`;
}

function bindLinkSuggestions(sugg, out) {
  const btn = out.querySelector('#linkApply');
  if (!btn) return;
  btn.onclick = () => {
    const choices = [...out.querySelectorAll('[data-sugg]')].map((tr) => ({
      t: sugg[Number(tr.dataset.sugg)].t,
      assetName: tr.querySelector('[data-sel]').value,
      remember: tr.querySelector('[data-remember]').checked,
    }));
    const notes = commitLinks(choices);
    touch();
    btn.closest('.card').innerHTML = `<h2>반영 완료</h2><p>${notes.length ? notes.map(esc).join(' · ') : '연결한 항목이 없습니다.'}</p>`;
    toast(notes.length ? `자산 반영: ${notes.join(', ')}` : '연결을 건너뛰었습니다.');
  };
}

function renderReconcile(parsed, rec) {
  const tbl = (rows, cols) => `<div class="table-wrap"><table><thead><tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr></thead>
    <tbody>${rows}</tbody></table></div>`;
  return `
  <div class="card">
    <div class="card-head"><h2>${esc(parsed.kind)} · ${esc(parsed.fileName)}</h2>
      <span class="muted">${rec.range.from} ~ ${rec.range.to}</span></div>
    <div class="grid">
      <div class="tile"><div class="label">신규 반영 대상</div><div class="value">${rec.fresh.length}건</div>
        <div class="sub">소비 ${M.won(rec.fresh.filter((r) => r.type === 'expense').reduce((s, r) => s + -r.amount, 0))}</div></div>
      <div class="tile"><div class="label">기존 중복 건너뜀</div><div class="value">${rec.dup.length}건</div><div class="sub">자동 제외</div></div>
      <div class="tile"><div class="label">금액 불일치</div><div class="value ${rec.mismatched.length ? 'neg' : ''}">${rec.mismatched.length}건</div><div class="sub">확인 대상</div></div>
    </div>
  </div>
  <div class="card">
    <div class="card-head"><h2>계좌 · 카드 연결 확인</h2></div>
    <div class="table-wrap"><table>
      <thead><tr><th>파일 속 표기</th><th class="num">건수</th><th class="num">금액</th><th>연결 계정</th><th>사용자</th></tr></thead>
      <tbody>
      ${parsed.cards.map((c, i) => `
        <tr data-card="${i}">
          <td>${esc(c.cardRaw || '(번호 없음)')}</td>
          <td class="num">${c.count}건</td>
          <td class="num">${M.won(c.amount)}</td>
          <td><select data-role="acct">
            ${state.data.accounts.map((a) => `<option value="${a.id}" ${a.id === c.accountId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
            <option value="__new__" ${c.accountId ? '' : 'selected'}>+ 새 카드·계좌 등록</option>
          </select>
          <input data-role="newname" placeholder="예: 새 카드명" style="display:${c.accountId ? 'none' : 'block'};margin-top:6px"
            value="${esc(c.accountId ? '' : guessAccountName(parsed, c))}"></td>
          <td><select data-role="owner">
            ${state.data.users.map((u) => `<option value="${u.id}" ${u.id === guessOwner(parsed, c) ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}
          </select></td>
        </tr>`).join('')}
      </tbody></table></div>
    ${rec.note ? `<div class="notice" style="margin-top:12px">${esc(rec.note)}</div>` : ''}
    <div class="btn-row" style="margin-top:12px">
      <button class="btn btn-primary" id="impAdd" ${rec.fresh.length ? '' : 'disabled'}>${rec.fresh.length}건 아카이브에 반영</button>
    </div>
  </div>
  ${rec.fresh.length ? `<div class="card"><h2>신규 내역 미리보기 (최대 30건)</h2>
    ${tbl(rec.fresh.slice(0, 30).map((r) => `<tr><td>${r.date.slice(5)}</td><td>${esc(r.merchant)}</td>
      <td class="num">${M.won(-r.amount)}</td><td>${esc(M.categoryName(r.categoryId))}</td></tr>`).join(''),
  ['날짜', '내용', '금액', '카테고리'])}</div>` : ''}`;
}

function bindCardMapping(parsed, rec, out, onDone) {
  document.querySelectorAll('[data-card]').forEach((tr) => {
    const sel = tr.querySelector('[data-role="acct"]');
    const nameInput = tr.querySelector('[data-role="newname"]');
    const ownerSel = tr.querySelector('[data-role="owner"]');
    sel.onchange = () => {
      const isNew = sel.value === '__new__';
      nameInput.style.display = isNew ? 'block' : 'none';
      if (!isNew) {
        const a = state.data.accounts.find((x) => x.id === sel.value);
        if (a?.owner) ownerSel.value = a.owner;
      }
    };
  });

  document.getElementById('impAdd').onclick = () => {
    const mapping = new Map();
    let failed = false;
    document.querySelectorAll('[data-card]').forEach((tr) => {
      const i = Number(tr.dataset.card);
      const card = parsed.cards[i];
      const sel = tr.querySelector('[data-role="acct"]');
      const owner = tr.querySelector('[data-role="owner"]').value;
      let accountId = sel.value;
      if (accountId === '__new__') {
        const name = tr.querySelector('[data-role="newname"]').value.trim();
        if (!name) { failed = true; return; }
        accountId = `acct_${Date.now().toString(36)}${i}`;
        const digits = (card.cardRaw.match(/\d{3,}/g) || []);
        state.data.accounts.push({
          id: accountId, name, type: parsed.kind.includes('카드') ? 'card' : 'bank',
          owner, number: card.cardRaw, match: digits.slice(-1),
        });
      }
      mapping.set(card.cardRaw || '', { accountId, owner });
    });
    if (failed) { toast('새로 등록할 카드 이름을 입력해 주세요.'); return; }

    parsed.rows.forEach((r) => {
      const m = mapping.get(r.cardRaw || '');
      if (m) { r.accountId = m.accountId; r.owner = m.owner; }
    });
    const again = reconcile(parsed);
    const { added } = addTransactions(again.fresh, { checked: true });
    const { dup } = again;
    const jbNotes = parsed.jeonbukRows?.length ? applyMyDataJeonbuk(parsed.jeonbukRows) : [];
    const flowNotes = [...jbNotes, ...(state.data.linkSuggest ? applyInvestFlows(added) : [])];
    const sugg = state.data.linkSuggest ? suggestLinks(added) : [];
    if (flowNotes.length) touch();
    toast(`${added.length}건을 아카이브에 추가했습니다.`);
    askBigSpend(added);
    onDone?.(added.length);
    out.innerHTML = `<div class="card"><h2>반영 완료</h2>
      <p>신규 ${added.length}건 추가됨${dup.length ? ` (중복 ${dup.length}건 제외)` : ''}</p>
      ${flowNotes.length ? `<div class="notice">자동 반영: ${flowNotes.map(esc).join(' · ')}</div>` : ''}
    </div>${sugg.length ? renderLinkSuggestions(sugg) : ''}`;
    if (sugg.length) bindLinkSuggestions(sugg, out);
  };
}

function koWon(n) {
  if (!n) return '0원';
  const eok = Math.floor(n / 100000000);
  const man = Math.floor((n % 100000000) / 10000);
  const won = n % 10000;
  return [eok ? `${eok}억` : '', man ? `${man.toLocaleString('ko-KR')}만` : '', won ? won.toLocaleString('ko-KR') : '']
    .filter(Boolean).join(' ') + '원';
}

function shiftMonth(month, n) {
  const [y, m] = month.split('-').map(Number);
  const dt = new Date(y, m - 1 + n, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

function monthlyViewHtml() {
  const month = state.ui.chkMonth || today().slice(0, 7);
  state.ui.chkMonth = month;
  const items = M.checklist();
  const st = M.monthStatus(month);
  const counted = items.filter((it) => !it.optional || st[it.id]?.done);
  const done = counted.filter((it) => st[it.id]?.done).length;
  const [y, m] = month.split('-').map(Number);
  const folder = `자료/${y}.${String(m).padStart(2, '0')}`;
  const ed = editable();

  const itemHtml = (it) => {
    const s2 = st[it.id] || {};
    const head = `<div class="chk-head">
        <label class="chk-box"><input type="checkbox" data-chk="${it.id}" ${s2.done ? 'checked' : ''}>
          <b>${esc(it.name)}</b>${it.optional ? ' <span class="muted">(선택)</span>' : ''}</label>
        <span class="muted">${s2.done ? `완료 ${esc((s2.at || '').slice(5, 10).replace('-', '/'))}${s2.note ? ` · ${esc(s2.note)}` : ''}` : esc(it.hint || '')}</span>
        ${ed ? `<button class="btn btn-quiet" data-delitem="${it.id}" title="항목 삭제">✕</button>` : ''}
      </div>
      ${it.get ? `<div class="chk-get">준비 자료: ${esc(it.get)}</div>` : ''}`;
    let body = '';
    if (it.kind === 'upload') {
      body = `<div class="btn-row"><label class="btn" style="display:inline-block">개별 파일 올리기
          <input type="file" data-upload="${it.id}" accept=".xls,.xlsx,.csv,.pdf" hidden></label></div>
        <div id="upOut_${it.id}"></div>`;
    } else if (it.kind === 'asset') {
      const a = M.findAsset(it);
      const last = a?.value || 0;
      const lastP = a?.principal || 0;
      body = `${it.withPrincipal ? '<div class="muted" style="margin-bottom:4px">평가금액</div>' : ''}
        <div class="asset-row">
          <input type="number" inputmode="numeric" data-assetval="${it.id}" placeholder="${last ? Math.round(last / 10000) : '예: 86350'}">
          <select data-assetunit="${it.id}"><option value="10000" selected>만원</option><option value="1">원</option></select>
          ${it.withPrincipal ? '' : `<button class="btn btn-primary" data-assetsave="${it.id}">저장</button>`}
        </div>
        <div class="muted" data-assetpreview="${it.id}">${last ? `현재 기록: ${koWon(last)}` : '기록 없음'}</div>
        ${it.withPrincipal ? `<div class="muted" style="margin:10px 0 4px">총 입금 원금</div>
        <div class="asset-row">
          <input type="number" inputmode="numeric" data-assetprin="${it.id}" placeholder="${lastP ? Math.round(lastP / 10000) : '예: 4284'}">
          <select data-prinunit="${it.id}"><option value="10000" selected>만원</option><option value="1">원</option></select>
          <button class="btn btn-primary" data-assetsave="${it.id}">저장</button>
        </div>
        <div class="muted" data-prinpreview="${it.id}">${lastP ? `현재 원금: ${koWon(lastP)}${last ? ` · 손익 ${M.won(last - lastP, { sign: true })}` : ''}` : ''}</div>` : ''}
        ${last ? `<button class="btn btn-quiet" data-assetsame="${it.id}" style="padding-left:0">전월 금액 유지 (${koWon(last)})</button>` : ''}
        ${it.alsoUpload ? `<details class="more" style="margin-top:6px"><summary class="muted">거래내역 파일 별도 업로드</summary>
          <div class="btn-row" style="margin-top:8px"><label class="btn" style="display:inline-block">파일 선택
            <input type="file" data-upload="${it.id}" accept=".xls,.xlsx,.csv,.pdf" hidden></label></div>
          <div id="upOut_${it.id}"></div></details>` : ''}`;
    } else if (it.kind === 'holdings') {
      const hs = (state.data.investment?.holdings || []).filter((h) => (h.group || 'jeonbuk') === (it.group || 'jeonbuk'));
      const fxInfo = M.investSummary().fx;
      body = hs.length ? `<div class="table-wrap"><table><tbody>${hs.map((h) => (h.kind === 'fx' ? `<tr>
          <td colspan="2" style="white-space:normal">
            <div>${esc(h.name.replace(/\s*\([\d,.]+\s*USD\)/, ''))}</div>
            <div class="fx-grid">
              <label class="fx-field"><span>달러 잔액 (USD)</span>
                <input type="number" inputmode="decimal" step="0.01" data-fxusd="${esc(h.name)}" value="${h.usd ?? usdOf(h) ?? ''}" placeholder="7242.31"></label>
              <label class="fx-field"><span>원화 환산 잔액 (원)</span>
                <input type="number" inputmode="numeric" data-fxkrw-in="${esc(h.name)}" value="${h.value || ''}" placeholder="9673553"></label>
            </div>
            <div class="muted" data-fxinfo="${esc(h.name)}" data-fxprin="${fxInfo?.principal || 0}">${fxRateText(h.usd ?? usdOf(h), h.value, fxInfo?.principal)}</div>
            <input type="hidden" data-hold="${it.id}" data-hname="${esc(h.name)}" value="${h.value}"></td>
        </tr>` : `<tr>
          <td style="white-space:normal">${esc(h.name)}</td>
          <td class="num"><input type="number" inputmode="numeric" data-hold="${it.id}" data-hname="${esc(h.name)}" value="${h.value}" style="min-width:120px;text-align:right"></td>
        </tr>`)).join('')}</tbody></table></div>
        <div class="muted" style="margin:12px 0 4px">이번 달 외부 입금 / 외부 출금 (원금 변동이 있을 때만 입력)</div>
        <div class="row-2">
          <label class="field">외부 입금 (만원)<input type="number" inputmode="numeric" data-flowin="${it.id}" placeholder="예: 0"></label>
          <label class="field">외부 출금 (만원)<input type="number" inputmode="numeric" data-flowout="${it.id}" placeholder="예: 0"></label>
        </div>
        <div class="btn-row" style="margin-top:8px"><button class="btn btn-primary" data-holdsave="${it.id}">평가금액 수기 저장</button></div>`
        : '<p class="muted">등록된 보유 항목이 없습니다.</p>';
      if (it.alsoUpload) {
        body += `<details class="more" style="margin-top:6px"><summary class="muted">거래내역 파일 별도 업로드</summary>
          <div class="btn-row" style="margin-top:8px"><label class="btn" style="display:inline-block">파일 선택
            <input type="file" data-upload="${it.id}" accept=".xls,.xlsx,.csv,.pdf" hidden></label></div>
          <div id="upOut_${it.id}"></div></details>`;
      }
    }
    return `<div class="card chk-item ${s2.done ? 'is-done' : ''}">${head}<div class="chk-body">${body}</div></div>`;
  };

  return `
  <div class="card">
    <div class="card-head">
      <h2>⚡ 마이데이터 엑셀 · 자산 캡처 일괄 자동 업데이트</h2>
      <span class="badge ${gd.isPermanentMode() ? 'badge-good' : 'badge-muted'}">${esc(folder)} 자동 보관</span>
    </div>
    <p class="muted">마이데이터 통합 엑셀(.xls)과 자산·부동산·대출 캡처 사진(.png/.jpg)을 한꺼번에 선택하세요. 반영 전 인식된 숫자를 표에서 검토·수기 수정할 수 있고 구글 드라이브 <b>${esc(folder)}</b> 폴더에 원본까지 자동 아카이빙됩니다.</p>
    <div class="filters" style="margin-top:12px;margin-bottom:0">
      <label class="field" style="max-width:170px">대상 사용자
        <select id="batchOwner">
          ${state.data.users.map((u) => `<option value="${esc(u.id)}" ${u.id === (state.ui.user !== 'all' ? state.ui.user : state.data.users[0]?.id) ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}
        </select>
      </label>
      <div style="flex:2 1 240px">
        <label class="btn btn-primary" style="display:inline-block;text-align:center;width:100%;padding:11px 16px">
          📂 엑셀 + 캡처 사진 한꺼번에 선택하기
          <input type="file" id="smartBatchFiles" accept=".xls,.xlsx,.csv,.pdf,image/*" multiple hidden>
        </label>
      </div>
    </div>
    <div id="smartBatchOut"></div>
  </div>

  <div class="card">
    <div class="cal-head">
      <button class="btn btn-quiet" id="chkPrev" aria-label="이전 달">‹</button>
      <div class="cal-title"><b>${y}년 ${m}월 아카이브 체크리스트</b><span class="muted">${counted.length}개 항목 중 ${done}개 완료</span></div>
      <button class="btn btn-quiet" id="chkNext" aria-label="다음 달">›</button>
    </div>
    <div class="progress"><i style="width:${counted.length ? (done / counted.length) * 100 : 0}%"></i></div>
  </div>

  ${items.map(itemHtml).join('')}
  ${ed ? `<div class="card"><h2>체크리스트 항목 추가</h2>
    <div class="row-2">
      <label class="field">항목명<input id="newItemName" placeholder="예: 신규 증권계좌"></label>
      <label class="field">방식<select id="newItemKind">
        <option value="upload">파일 업로드 (카드·통장)</option>
        <option value="asset">금액 수기 입력 (자산)</option></select></label>
    </div>
    <label class="field">안내 메모 (선택)<input id="newItemHint" placeholder="예: 월말 잔고 캡처"></label>
    <div class="btn-row"><button class="btn" id="addItem">항목 추가</button></div></div>` : ''}`;
}

function mountMonthly() {
  const month = state.ui.chkMonth;
  const st = M.monthStatus(month);
  const mark = (id, note = '') => {
    st[id] = { done: true, at: new Date().toISOString().slice(0, 16).replace('T', ' '), note };
    touch();
  };
  const ensureOwnList = () => {
    if (!state.data.checklist?.length) state.data.checklist = JSON.parse(JSON.stringify(M.DEFAULT_CHECKLIST));
    return state.data.checklist;
  };
  document.getElementById('chkPrev').onclick = () => { state.ui.chkMonth = shiftMonth(month, -1); render(); };
  document.getElementById('chkNext').onclick = () => { state.ui.chkMonth = shiftMonth(month, 1); render(); };

  const batchInput = document.getElementById('smartBatchFiles');
  if (batchInput) {
    batchInput.onchange = async (e) => {
      const allFiles = [...(e.target.files || [])];
      if (!allFiles.length) return;
      const out = document.getElementById('smartBatchOut');
      const ownerSel = document.getElementById('batchOwner');
      const [yy, mm] = month.split('-');
      const folderYm = `${yy}.${mm}`;

      const matchedUser = state.data.users.find((u) => u.name && allFiles.some((f) => f.name.includes(u.name)));
      if (matchedUser && ownerSel) ownerSel.value = matchedUser.id;
      const ownerId = ownerSel?.value || state.data.users[0]?.id || '';

      const docFiles = allFiles.filter((f) => /\.(xls|xlsx|csv|pdf)$/i.test(f.name));
      const imgFiles = allFiles.filter((f) => /^image\//i.test(f.type) || /\.(png|jpe?g|webp|heic|heif)$/i.test(f.name));

      out.innerHTML = `<div class="notice" style="margin-top:12px">파일 ${allFiles.length}개(문서 ${docFiles.length}개 · 이미지 ${imgFiles.length}장)를 분석하고 있습니다…</div>`;

      const parsedDocs = [];
      const notices = [];
      for (const df of docFiles) {
        try {
          df._ownerHint = ownerId;
          const parsed = await parseFile(df);
          const rec = reconcile(parsed);
          parsedDocs.push({ file: df, parsed, rec });
        } catch (err) {
          notices.push(`${df.name}: ${err.message}`);
        }
      }

      let assetProposals = [];
      if (imgFiles.length) {
        try {
          const ocrItems = await gd.ocrAssets(imgFiles);
          assetProposals = matchOcrAssetsToState(ocrItems, ownerId);
          if (!assetProposals.length) notices.push('캡처 이미지에서 매칭 가능한 자산 항목을 찾지 못했습니다.');
        } catch (err) {
          notices.push(`캡처 사진 인식: ${err.message}`);
        }
      }

      const totalFresh = parsedDocs.reduce((s, d) => s + d.rec.fresh.length, 0);
      const totalDup = parsedDocs.reduce((s, d) => s + d.rec.dup.length, 0);
      const totalSkip = parsedDocs.reduce((s, d) => s + (d.parsed.skipped?.length || 0), 0);
      const totalJb = parsedDocs.reduce((s, d) => s + (d.parsed.jeonbukRows?.length || 0), 0);

      out.innerHTML = `
        ${notices.map((n) => `<div class="notice" style="margin-top:10px">${esc(n)}</div>`).join('')}

        ${parsedDocs.length ? `
          <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">
            <div class="card-head">
              <h3 style="margin:0;color:var(--text-primary)">1. 거래내역 분석 (${parsedDocs.map((d) => esc(d.file.name)).join(', ')})</h3>
              <span class="muted">신규 <b>${totalFresh}건</b> · 중복 ${totalDup}건 · 취소·내부제외 ${totalSkip}건${totalJb ? ` · 투자원장 ${totalJb}건` : ''}</span>
            </div>
            ${parsedDocs.map((d, di) => `
              <div class="table-wrap" style="margin-top:8px"><table>
                <thead><tr><th>파일 속 거래수단</th><th class="num">건수</th><th>연결할 계정</th><th>사용자</th></tr></thead>
                <tbody>${d.parsed.cards.map((c, ci) => `
                  <tr data-bdoc="${di}" data-bcard="${ci}">
                    <td>${esc(c.cardRaw || '(표기 없음)')}</td>
                    <td class="num">${c.count}건</td>
                    <td>
                      <select data-brole="acct">
                        ${state.data.accounts.map((a) => `<option value="${esc(a.id)}" ${a.id === c.accountId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
                        <option value="__new__" ${c.accountId ? '' : 'selected'}>+ 새 계좌·카드 등록</option>
                      </select>
                      <input data-brole="newname" placeholder="예: 새 카드명" style="display:${c.accountId ? 'none' : 'block'};margin-top:4px"
                        value="${esc(c.accountId ? '' : (c.cardRaw || guessAccountName(d.parsed, c)))}">
                    </td>
                    <td>
                      <select data-brole="owner">
                        ${state.data.users.map((u) => `<option value="${esc(u.id)}" ${u.id === (d.parsed.defaultOwner || guessOwner(d.parsed, c)) ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}
                      </select>
                    </td>
                  </tr>
                `).join('')}</tbody>
              </table></div>
            `).join('')}
            ${totalFresh ? `<details class="more" style="margin-top:8px"><summary class="muted">신규 거래 ${totalFresh}건 미리보기</summary>
              <div class="table-wrap" style="margin-top:6px"><table>
                <thead><tr><th>날짜</th><th>내용</th><th class="num">금액</th><th>분류</th></tr></thead>
                <tbody>${parsedDocs.flatMap((d) => d.rec.fresh).slice(0, 35).map((r) => `
                  <tr><td>${esc(r.date.slice(5))}</td><td>${esc(r.merchant)}</td>
                  <td class="num ${r.amount > 0 ? 'pos' : ''}">${txAmt(r)}</td>
                  <td>${esc(r.type === 'expense' ? M.categoryName(r.categoryId) : (TYPES[r.type] || r.type))}</td></tr>
                `).join('')}</tbody>
              </table></div></details>` : ''}
          </div>
        ` : ''}

        ${assetProposals.length ? `
          <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">
            <div class="card-head">
              <h3 style="margin:0;color:var(--text-primary)">2. 캡처 사진 자산·부동산·대출 인식 결과 (${assetProposals.length}건)</h3>
              <span class="muted">숫자를 직접 수정하거나 체크 해제할 수 있습니다</span>
            </div>
            <div class="table-wrap" style="margin-top:8px"><table>
              <thead><tr><th>반영</th><th>자산·대출 항목</th><th class="num">기존 금액</th><th class="num">새 금액 (원)</th><th class="num">원금 (원)</th></tr></thead>
              <tbody>${assetProposals.map((p, i) => `
                <tr data-prop-idx="${i}">
                  <td><input type="checkbox" data-prop-chk="${i}" ${p.checked ? 'checked' : ''}></td>
                  <td style="white-space:normal;min-width:150px"><b>${esc(p.label)}</b><div class="muted">${esc(p.subLabel || '')}</div></td>
                  <td class="num muted">${M.won(p.oldValue)}</td>
                  <td class="num"><input type="number" inputmode="numeric" data-prop-val="${i}" value="${p.newValue}" style="min-width:130px;text-align:right"></td>
                  <td class="num">${p.hasPrincipal
                    ? `<input type="number" inputmode="numeric" data-prop-prin="${i}" value="${p.newPrincipal}" style="min-width:125px;text-align:right">`
                    : '<span class="muted">기존 유지</span>'}</td>
                </tr>
              `).join('')}</tbody>
            </table></div>
          </div>
        ` : ''}

        <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">
          <label class="chk-box" style="font-size:13.5px;margin-bottom:10px">
            <input type="checkbox" id="batchArchiveChk" ${gd.isPermanentMode() ? 'checked' : ''}>
            <span>구글 드라이브 <b>자료/${esc(folderYm)}</b> 폴더에 원본 파일(${allFiles.length}개) 자동 보관</span>
          </label>
          <div class="btn-row">
            <button type="button" class="btn btn-primary" id="smartBatchApply" ${(!parsedDocs.length && !assetProposals.length) ? 'disabled' : ''}>
              ✨ 선택한 내역 한 번에 반영하기
            </button>
          </div>
        </div>
      `;

      out.querySelectorAll('[data-bdoc]').forEach((tr) => {
        const sel = tr.querySelector('[data-brole="acct"]');
        const inp = tr.querySelector('[data-brole="newname"]');
        const own = tr.querySelector('[data-brole="owner"]');
        sel.onchange = () => {
          const isNew = sel.value === '__new__';
          inp.style.display = isNew ? 'block' : 'none';
          if (!isNew) {
            const a = state.data.accounts.find((x) => x.id === sel.value);
            if (a?.owner) own.value = a.owner;
          }
        };
      });

      const applyBtn = document.getElementById('smartBatchApply');
      if (applyBtn) {
        applyBtn.onclick = async () => {
          applyBtn.disabled = true;
          applyBtn.textContent = '반영 및 원본 보관 중…';
          try {
            const addedTxAll = [];
            const touchedAccounts = new Set();

            for (let di = 0; di < parsedDocs.length; di += 1) {
              const { parsed } = parsedDocs[di];
              const map = new Map();
              let badName = false;
              out.querySelectorAll(`[data-bdoc="${di}"]`).forEach((tr) => {
                const ci = Number(tr.dataset.bcard);
                const card = parsed.cards[ci];
                const sel = tr.querySelector('[data-brole="acct"]');
                const ownVal = tr.querySelector('[data-brole="owner"]').value;
                let acctId = sel.value;
                if (acctId === '__new__') {
                  const newName = tr.querySelector('[data-brole="newname"]').value.trim();
                  if (!newName) { badName = true; return; }
                  acctId = `acct_${Date.now().toString(36)}${di}_${ci}`;
                  state.data.accounts.push({
                    id: acctId,
                    name: newName,
                    type: /통장|예금|계좌/.test(card.cardRaw || newName) ? 'bank' : 'card',
                    owner: ownVal,
                    number: card.cardRaw || '',
                    match: card.cardRaw ? [card.cardRaw] : [],
                  });
                }
                map.set(card.cardRaw || '', { accountId: acctId, owner: ownVal });
              });
              if (badName) {
                toast('새로 등록할 계좌·카드 이름을 입력해 주세요.');
                applyBtn.disabled = false;
                applyBtn.textContent = '✨ 선택한 내역 한 번에 반영하기';
                return;
              }
              parsed.rows.forEach((r) => {
                const m2 = map.get(r.cardRaw || '');
                if (m2) { r.accountId = m2.accountId; r.owner = m2.owner; touchedAccounts.add(m2.accountId); }
              });
              const again = reconcile(parsed);
              const { added } = addTransactions(again.fresh, { checked: true });
              addedTxAll.push(...added);
              if (parsed.jeonbukRows?.length) {
                applyMyDataJeonbuk(parsed.jeonbukRows);
                mark('bank_jeonbuk', '마이데이터 반영');
              }
            }

            const isSecondUser = (aid) => {
              const a = state.data.accounts.find((x) => x.id === aid);
              return a && state.data.users[1] && a.owner === state.data.users[1].id;
            };
            touchedAccounts.forEach((aid) => {
              const a = state.data.accounts.find((x) => x.id === aid);
              if (!a) return;
              const wife = isSecondUser(aid);
              if (a.type === 'bank' && /신한/.test(a.name)) mark(wife ? 'bank_shinhan_wife' : 'bank_shinhan', '마이데이터 반영');
              if (a.type === 'card' && /현대|Platinum|아멕스/i.test(a.name)) mark('card_hyundai', '마이데이터 반영');
              if (a.type === 'card' && /신한|EV/i.test(a.name)) mark(wife ? 'card_shinhan_wife' : 'card_shinhan', '마이데이터 반영');
              if (a.type === 'card' && /삼성|SFC|메리어트/i.test(a.name)) mark('card_samsung', '마이데이터 반영');
            });

            let updatedAssets = 0;
            let fundTouched = false;
            const inv = (state.data.investment ||= { flows: [], holdings: [] });

            assetProposals.forEach((p, i) => {
              const chk = out.querySelector(`[data-prop-chk="${i}"]`);
              if (!chk || !chk.checked) return;
              const newVal = Math.round(Number(out.querySelector(`[data-prop-val="${i}"]`)?.value || 0));
              const prinInput = out.querySelector(`[data-prop-prin="${i}"]`);
              const newPrin = prinInput ? Math.round(Number(prinInput.value || 0)) : null;

              if (p.targetType === 'holding') {
                const h = inv.holdings[p.targetIndex];
                if (!h) return;
                h.value = newVal;
                if (h.kind === 'fund') fundTouched = true;
                if (h.kind === 'fx') {
                  const usd = p.usd || h.usd || usdOf(h);
                  if (usd) { h.usd = usd; h.rate = Math.round((newVal / usd) * 100) / 100; }
                }
                if (newPrin && newPrin > 0) h.appPrincipal = newPrin;
                inv.valuationDate = today();
                updatedAssets += 1;
              } else if (p.targetType === 'otherAsset') {
                const a = state.data.otherAssets[p.targetIndex];
                if (!a) return;
                a.value = newVal;
                if (newPrin && newPrin > 0) a.principal = newPrin;
                a.updatedAt = today();
                a.history ||= [];
                a.history = a.history.filter((x) => x.month !== month);
                a.history.push({ month, value: newVal, ...(newPrin && newPrin > 0 ? { principal: newPrin } : {}), at: today() });
                updatedAssets += 1;
              } else if (p.targetType === 'loan') {
                const l = state.data.loans[p.targetIndex];
                if (!l) return;
                l.balance = newVal;
                l.balanceDate = today();
                if (p.rate) l.rate = p.rate;
                updatedAssets += 1;
              }
              if (p.chkId) mark(p.chkId, `반영 · ${koWon(newVal)}`);
            });

            if (fundTouched && Array.isArray(inv.holdings)) {
              inv.holdings = inv.holdings.filter((h) => !h.pending);
            }

            touch();

            let archiveNote = '';
            if (document.getElementById('batchArchiveChk')?.checked) {
              try {
                const arch = await gd.archiveFiles(folderYm, allFiles);
                if (arch?.ok) archiveNote = ` · ${arch.folder}에 원본 ${arch.count}개 보관됨`;
                else if (arch?.reason) archiveNote = ` (${arch.reason})`;
              } catch (archErr) {
                archiveNote = ` (원본 보관 실패: ${archErr.message})`;
              }
            }

            toast(`거래 ${addedTxAll.length}건 · 자산/대출 ${updatedAssets}건 반영 완료${archiveNote}`);
            render();
            if (addedTxAll.length) askBigSpend(addedTxAll);
          } catch (err) {
            toast(err.message);
            applyBtn.disabled = false;
            applyBtn.textContent = '✨ 선택한 내역 한 번에 반영하기';
          }
        };
      }
    };
  }

  document.querySelectorAll('[data-chk]').forEach((cb) => {
    cb.onchange = () => {
      if (cb.checked) mark(cb.dataset.chk, '수동 완료');
      else { delete st[cb.dataset.chk]; touch(); }
      render();
    };
  });

  document.querySelectorAll('[data-upload]').forEach((input) => {
    const id = input.dataset.upload;
    mountUpload(input, document.getElementById(`upOut_${id}`), (n) => {
      mark(id, `${n}건 추가`);
      setTimeout(render, 1500);
    });
  });

  const saveAsset = (id, value, principal = null) => {
    const it = M.checklist().find((x) => x.id === id);
    state.data.otherAssets ||= [];
    let a = M.findAsset(it);
    if (!a) {
      a = { name: it.name, value: 0, principal: 0, memo: '' };
      state.data.otherAssets.push(a);
    }
    a.value = value;
    if (principal) a.principal = principal;
    a.updatedAt = today();
    a.history ||= [];
    a.history = a.history.filter((h) => h.month !== month);
    a.history.push({ month, value, ...(principal ? { principal } : {}), at: today() });
    mark(id, koWon(value));
    toast(`${it.name}: ${koWon(value)} 반영됨`);
    render();
  };

  const toWon = (raw, unit) => {
    const n = Number(raw || 0);
    return Number(unit) === 10000 && n >= 1000000 ? Math.round(n) : Math.round(n * Number(unit));
  };
  const unitNote = (raw, unit) => (Number(unit) === 10000 && Number(raw || 0) >= 1000000 ? ' (원 단위로 자동 인식됨)' : '');

  document.querySelectorAll('[data-assetval]').forEach((input) => {
    const id = input.dataset.assetval;
    const unit = document.querySelector(`[data-assetunit="${id}"]`);
    const preview = document.querySelector(`[data-assetpreview="${id}"]`);
    const calc = () => toWon(input.value, unit.value);
    const show = () => { if (input.value) preview.textContent = `= ${koWon(calc())}${unitNote(input.value, unit.value)}`; };
    input.addEventListener('input', show);
    unit.addEventListener('change', show);
    const pIn = document.querySelector(`[data-assetprin="${id}"]`);
    const pUnit = document.querySelector(`[data-prinunit="${id}"]`);
    const pPrev = document.querySelector(`[data-prinpreview="${id}"]`);
    const calcP = () => (pIn && pIn.value ? toWon(pIn.value, pUnit.value) : null);
    if (pIn) {
      const showP = () => {
        const p2 = calcP();
        if (!p2) return;
        const v = calc();
        pPrev.textContent = `= ${koWon(p2)}${unitNote(pIn.value, pUnit.value)}${v ? ` · 손익 ${M.won(v - p2, { sign: true })} (${M.pct((v - p2) / p2)})` : ''}`;
      };
      unit.addEventListener('change', () => { pUnit.value = unit.value; show(); showP(); });
      pUnit.addEventListener('change', () => { unit.value = pUnit.value; show(); showP(); });
      pIn.addEventListener('input', showP);
      input.addEventListener('input', showP);
    }
    document.querySelector(`[data-assetsave="${id}"]`).onclick = () => {
      const v = calc();
      if (!v) { toast('평가금액을 입력해 주세요.'); return; }
      saveAsset(id, v, calcP());
    };
  });
  document.querySelectorAll('[data-assetsame]').forEach((b) => {
    b.onclick = () => {
      const it = M.checklist().find((x) => x.id === b.dataset.assetsame);
      saveAsset(it.id, M.findAsset(it)?.value || 0);
    };
  });

  document.querySelectorAll('[data-fxusd]').forEach((usdIn) => {
    const name = usdIn.dataset.fxusd;
    const krwIn = document.querySelector(`[data-fxkrw-in="${CSS.escape(name)}"]`);
    const hidden = document.querySelector(`[data-hold][data-hname="${CSS.escape(name)}"]`);
    const info = document.querySelector(`[data-fxinfo="${CSS.escape(name)}"]`);
    const calc = () => {
      const usd = Number(usdIn.value || 0);
      const krw = Number(krwIn.value || 0);
      if (krw) hidden.value = krw;
      info.textContent = fxRateText(usd, krw, Number(info.dataset.fxprin || 0));
    };
    usdIn.addEventListener('input', calc);
    krwIn.addEventListener('input', calc);
  });
  document.querySelectorAll('[data-holdsave]').forEach((b) => {
    b.onclick = () => {
      const id = b.dataset.holdsave;
      document.querySelectorAll(`[data-hold="${id}"]`).forEach((input) => {
        const h = state.data.investment.holdings.find((x) => x.name === input.dataset.hname);
        if (!h) return;
        h.value = Number(input.value) || 0;
        if (h.kind === 'fx') {
          const usd = Number(document.querySelector(`[data-fxusd="${CSS.escape(h.name)}"]`)?.value || 0);
          if (usd) {
            h.usd = usd;
            h.rate = Math.round((h.value / usd) * 100) / 100;
            h.name = h.name.replace(/\([\d,.]+\s*USD\)/, `(${usd.toLocaleString('en-US', { minimumFractionDigits: 2 })} USD)`);
          }
        }
      });
      state.data.investment.valuationDate = today();
      const it2 = M.checklist().find((x) => x.id === id);
      const group = it2?.group || 'jeonbuk';
      const inAmt = toWon(document.querySelector(`[data-flowin="${id}"]`)?.value, 10000);
      const outAmt = toWon(document.querySelector(`[data-flowout="${id}"]`)?.value, 10000);
      const flows = (state.data.investment.flows ||= []);
      const memo = `${month} 월말 정리 입력`;
      state.data.investment.flows = flows.filter((f) => !(f.memo === memo && f.group === group));
      if (inAmt) state.data.investment.flows.push({ date: today(), amount: inAmt, group, include: true, memo, note: '외부 입금' });
      if (outAmt) state.data.investment.flows.push({ date: today(), amount: -outAmt, group, include: true, memo, note: '외부 출금' });
      mark(id, inAmt || outAmt ? `평가금액 갱신 · 원금 ${inAmt - outAmt >= 0 ? '+' : ''}${M.manwon(inAmt - outAmt)}원` : '평가금액 갱신');
      toast('평가금액을 저장했습니다.');
      render();
    };
  });

  const addBtn = document.getElementById('addItem');
  if (addBtn) {
    addBtn.onclick = () => {
      const name = document.getElementById('newItemName').value.trim();
      if (!name) { toast('항목명을 입력해 주세요.'); return; }
      ensureOwnList().push({
        id: `it${Date.now().toString(36)}`, name,
        kind: document.getElementById('newItemKind').value,
        hint: document.getElementById('newItemHint').value.trim(),
        match: name,
      });
      touch(); render();
    };
  }
  document.querySelectorAll('[data-delitem]').forEach((b) => {
    b.onclick = () => {
      const list = ensureOwnList();
      const it = list.find((x) => x.id === b.dataset.delitem);
      if (!confirm(`'${it.name}' 항목을 체크리스트에서 제외할까요?`)) return;
      state.data.checklist = list.filter((x) => x.id !== it.id);
      touch(); render();
    };
  });
}

/* ---------- 메모 서브탭 ---------- */
const memoList = () => (state.data.memos || []).filter((m) => !m.deleted);
const memoDate = (mt) => {
  const d = new Date(`${mt}Z`);
  return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`;
};

function memoHtml(text) {
  const lines = String(text || '').split('\n');
  while (lines.length && !lines[0].trim()) lines.shift();
  const title = (lines.shift() || '').replace(/^#+\s*/, '').trim() || '제목 없음';
  const out = [];
  let items = null;
  const flush = () => { if (items) { out.push(`<ul class="tight">${items.join('')}</ul>`); items = null; } };
  lines.forEach((raw) => {
    const line = raw.trim();
    if (!line) { flush(); return; }
    if (/^#+\s/.test(line)) { flush(); out.push(`<h3 style="margin:14px 0 4px">${esc(line.replace(/^#+\s*/, ''))}</h3>`); return; }
    if (/^[-·•]\s/.test(line)) { (items ||= []).push(`<li>${esc(line.slice(2).trim())}</li>`); return; }
    flush();
    out.push(`<p class="muted" style="margin:4px 0 0">${esc(line)}</p>`);
  });
  flush();
  return { title, body: out.join('') };
}

function memoViewHtml() {
  const list = memoList();
  if (editable()) {
    return `
  <div class="card">
    <div class="card-head"><h2>부부 공유 메모 편집</h2><button class="btn btn-primary" id="memoAdd">+ 새 메모</button></div>
    <p class="muted">첫 줄은 제목, '## '로 시작하면 소제목, '- '로 시작하면 목록으로 렌더링되며 입력 후 자동 저장됩니다.</p>
  </div>
  ${list.map((m) => `<div class="card">
    <textarea data-memo="${esc(m.id)}" rows="${Math.min(24, Math.max(6, String(m.text || '').split('\n').length + 1))}">${esc(m.text)}</textarea>
    <div class="btn-row" style="margin-top:8px"><button class="btn btn-danger" data-memo-del="${esc(m.id)}">✕ 메모 삭제</button></div>
  </div>`).join('')}`;
  }
  const shown = list.filter((m) => String(m.text || '').trim());
  if (!shown.length) {
    return `<div class="card"><h2>저장된 메모가 없습니다</h2>
      <p class="muted">주력 카드 변경 시 옮길 정기결제 목록 등을 기록해 두는 공간입니다. 상단 '편집'을 눌러 작성하세요.</p></div>`;
  }
  return `${shown.map((m) => {
    const { title, body } = memoHtml(m.text);
    return `<div class="card"><div class="card-head"><h2>${esc(title)}</h2>
      ${m.mt ? `<span class="muted">${esc(memoDate(m.mt))} 수정</span>` : ''}</div>${body}</div>`;
  }).join('')}
  <p class="muted">내용을 수정하거나 새 메모를 추가하려면 상단 '편집' 버튼을 누르세요.</p>`;
}

let memoTimer = null;
function mountMemo() {
  const add = document.getElementById('memoAdd');
  if (add) {
    add.onclick = () => {
      state.data.memos ||= [];
      const m = { id: `memo_${Date.now().toString(36)}`, text: '' };
      markEdited(m);
      state.data.memos.push(m);
      touch(); render();
      document.querySelector(`[data-memo="${m.id}"]`)?.focus();
    };
  }
  document.querySelectorAll('[data-memo]').forEach((el) => {
    el.oninput = () => {
      const m = (state.data.memos || []).find((x) => x.id === el.dataset.memo);
      if (!m) return;
      m.text = el.value;
      markEdited(m);
      clearTimeout(memoTimer);
      memoTimer = setTimeout(() => touch(), 800);
    };
  });
  document.querySelectorAll('[data-memo-del]').forEach((b) => {
    b.onclick = () => {
      const m = (state.data.memos || []).find((x) => x.id === b.dataset.memoDel);
      if (!m || !confirm('이 메모를 삭제할까요?')) return;
      m.deleted = true;
      markEdited(m);
      touch(); render();
    };
  });
}

/* ---------- 설정 서브탭 (접이식 카드 정돈) ---------- */
function settingsHtml() {
  const d = state.data;
  const KINDS = { bug: '오류 제보', idea: '개선 아이디어', ask: '확인 메모' };
  const list = d.feedback || [];
  const open = list.filter((f) => f.status !== 'done');
  const permOn = gd.isPermanentMode();
  const workerDefault = gd.drive.workerUrl || CONFIG.defaultWorkerUrl || '';
  const syncBadgeCls = permOn && !gd.drive.authError
    ? 'badge-good'
    : (gd.drive.fileId ? 'badge-warn' : 'badge-muted');
  const syncBadgeTxt = permOn
    ? (gd.drive.authError ? '암호 재확인 필요' : '영구 연결됨 (만료 없음)')
    : (gd.drive.fileId ? '1시간 임시 구글연결' : '연결 안 됨');

  return `
  <div class="card">
    <div class="card-head">
      <h2>🔐 영구 클라우드 동기화</h2>
      <span class="badge ${syncBadgeCls}">${syncBadgeTxt}</span>
    </div>
    ${!permOn || gd.drive.authError ? `
      <p class="muted" style="margin-bottom:10px">${gd.drive.authError
    ? '접속 암호가 변경되었거나 일치하지 않습니다. 부부 전용 암호를 다시 입력해 주세요.'
    : '부부 전용 접속 암호를 한 번 연결하면 1시간마다 풀리는 재로그인 없이 평생 자동 동기화됩니다.'}</p>
      <div class="row-2">
        <label class="field">접속 암호
          <input type="password" id="stPasscodeInp" placeholder="부부 전용 암호 입력" autocomplete="current-password">
        </label>
        <label class="field">중계기 주소
          <input type="url" id="stWorkerAuthUrl" value="${esc(workerDefault)}" placeholder="https://...workers.dev">
        </label>
      </div>
      <button type="button" class="btn btn-primary" style="width:100%;margin-bottom:10px" id="stConnectPermBtn">
        🔐 부부 암호로 영구 동기화 켜기
      </button>
    ` : `
      <p class="muted" style="margin-bottom:10px">연결 파일 <b>${esc(gd.drive.fileName || '가계부_데이터.json')}</b> (${esc(gd.drive.status)}) · 변경 시 3초 뒤 자동 저장됩니다.</p>
    `}

    ${gd.drive.fileId ? `
      <div class="btn-row">
        <button type="button" class="btn" id="gdPull">↻ 지금 불러오기</button>
        <button type="button" class="btn" id="gdPush">💾 지금 저장하기</button>
        <button type="button" class="btn btn-danger" id="gdLockDevice">🔒 이 기기 연결 해제·잠금</button>
      </div>
    ` : ''}

    <label class="field" style="margin-top:12px;margin-bottom:0">자동 동기화
      <select id="gdAuto">
        <option value="on" ${state.ui.autoSync !== false ? 'selected' : ''}>켜기 (권장)</option>
        <option value="off" ${state.ui.autoSync === false ? 'selected' : ''}>끄기 (수동 저장 버튼 전용)</option>
      </select></label>

    <details class="more" style="margin-top:10px">
      <summary class="muted">구글 OAuth 직접 연동 (보조 방식)</summary>
      <div style="margin-top:10px">
        ${gd.isConfigured() ? `
          <div class="btn-row">
            <button type="button" class="btn" id="gdConnect">구글 연결</button>
            <button type="button" class="btn" id="gdPick">드라이브 파일 고르기</button>
            ${gd.drive.fileId ? '<button type="button" class="btn btn-quiet" id="gdForget">연결만 끊기</button>' : ''}
          </div>
        ` : `
          <label class="field">클라이언트 ID<input id="gdClientId" placeholder="1234-abcd.apps.googleusercontent.com"></label>
          <label class="field">API 키<input id="gdApiKey" placeholder="선택 입력"></label>
          <div class="btn-row"><button type="button" class="btn btn-primary" id="gdSaveCfg">저장하고 연결</button></div>
        `}
      </div>
    </details>
  </div>

  <div class="card">
    <div class="card-head"><h2>데이터 JSON 백업 · 가져오기</h2><span class="muted">거래 ${d.transactions.length.toLocaleString('ko-KR')}건 · 최종 수정 ${esc(d.updatedAt || '-')}</span></div>
    <div class="btn-row">
      ${canUseFileSystem ? `<button class="btn btn-primary" id="btnConnect">로컬 공유 폴더 파일 연결</button>
        <button class="btn" id="btnCreate">새 파일 생성</button>` : ''}
      <button class="btn" id="btnExport">JSON 백업 내보내기</button>
      <label class="btn" style="display:inline-block">파일 가져와 합치기
        <input type="file" id="fileImport" accept=".json" hidden></label>
      <label class="btn" style="display:inline-block">파일로 통째 교체
        <input type="file" id="fileReplace" accept=".json" hidden></label>
    </div>
  </div>

  <details class="card fold">
    <summary><h2>계좌 · 카드 목록 및 식별번호 관리</h2><span class="muted">${d.accounts.length}개 등록됨</span></summary>
    ${editable() ? '<div class="btn-row" style="margin-bottom:8px"><button class="btn" id="addAccount">+ 계좌·카드 추가</button></div>' : lockNote('계좌·카드 목록')}
    <p class="muted">명세서나 마이데이터 파일에 찍히는 끝자리 번호를 등록해 두면 업로드 시 소유자와 카드를 자동 판별합니다.</p>
    <div class="table-wrap"><table>
      <thead><tr><th>이름</th><th>종류</th><th>사용자</th><th>식별번호</th>${editable() ? '<th></th>' : ''}</tr></thead>
      <tbody>${d.accounts.map((a, i) => (editable() ? `
        <tr data-acct="${i}">
          <td><input data-f="name" value="${esc(a.name)}" style="min-width:150px"></td>
          <td><select data-f="type">${['card', 'bank', 'cash'].map((k) => `<option value="${k}" ${k === a.type ? 'selected' : ''}>${k === 'card' ? '카드' : k === 'bank' ? '통장' : '현금'}</option>`).join('')}</select></td>
          <td><select data-f="owner">${d.users.map((u) => `<option value="${u.id}" ${u.id === a.owner ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></td>
          <td><input data-f="match" value="${esc((a.match || []).join(', '))}" placeholder="예: 1234" style="min-width:120px"></td>
          <td><button class="btn btn-quiet" data-f="del">✕</button></td>
        </tr>` : `
        <tr><td><b>${esc(a.name)}</b></td><td>${a.type === 'card' ? '카드' : a.type === 'bank' ? '통장' : '현금'}</td>
          <td>${esc(M.userName(a.owner))}</td><td>${esc((a.match || []).join(', ')) || '<span class="muted">-</span>'}</td></tr>`)).join('')}
      </tbody>
    </table></div>
  </details>

  <details class="card fold">
    <summary><h2>카테고리 및 자동분류 키워드</h2><span class="muted">${d.categories.length}개 분류</span></summary>
    ${editable() ? '' : lockNote('자동분류 키워드')}
    <p class="muted">가맹점명에 포함된 단어를 | 기호로 구분해 등록하면 업로드 시 해당 카테고리로 자동 배정합니다.</p>
    <div class="table-wrap"><table><thead><tr><th>대분류</th><th>카테고리</th><th>자동분류 키워드</th></tr></thead>
      <tbody>${d.categories.map((c) => `<tr><td>${esc(c.major)}</td><td><b>${esc(c.name)}</b></td>
        <td style="white-space:normal">${editable() ? `<input data-cat="${c.id}" value="${esc(c.keywords || '')}" style="min-width:240px">` : `<span class="muted">${esc(c.keywords || '-')}</span>`}</td></tr>`).join('')}</tbody>
    </table></div>
  </details>

  <details class="card fold">
    <summary><h2>사용자 관리 및 앱 개선 메모</h2><span class="muted">${d.users.length}명 · 대기 피드백 ${open.length}건</span></summary>
    <div class="card-head"><h3>등록된 사용자</h3>${editable() ? '<button class="btn" id="addUser">+ 사용자 추가</button>' : ''}</div>
    <div class="table-wrap" style="margin-bottom:16px"><table><thead><tr><th>이름</th><th class="num">거래 건수</th>${editable() ? '<th></th>' : ''}</tr></thead>
      <tbody>${d.users.map((u) => {
    const n = d.transactions.filter((t) => t.owner === u.id).length;
    return `<tr data-userrow="${u.id}">
          <td>${editable() ? `<input data-user="${u.id}" value="${esc(u.name)}" style="min-width:140px">` : esc(u.name)}</td>
          <td class="num muted">${n.toLocaleString('ko-KR')}건</td>
          ${editable() ? '<td><button class="btn btn-quiet" data-deluser>✕</button></td>' : ''}
        </tr>`;
  }).join('')}</tbody>
    </table></div>

    <h3>개선 요청 · 피드백 메모</h3>
    <div class="row-2" style="margin-top:8px">
      <label class="field">작성자
        <select id="fbUser">${d.users.map((u) => `<option value="${u.id}" ${u.id === (state.ui.user !== 'all' ? state.ui.user : d.users[0].id) ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
      <label class="field">분류
        <select id="fbKind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
    </div>
    <label class="field">내용
      <textarea id="fbText" rows="2" placeholder="개선이 필요한 점을 남겨 두시면 다음 보수 시 반영합니다"></textarea></label>
    <div class="btn-row">
      <button class="btn btn-primary" id="fbAdd">메모 남기기</button>
      ${list.length ? '<button class="btn" id="fbCopy">전체 복사</button>' : ''}
    </div>
    ${list.length ? `<div class="table-wrap" style="margin-top:12px"><table>
      <thead><tr><th>날짜</th><th>작성자</th><th>분류</th><th>내용</th><th>상태</th><th></th></tr></thead>
      <tbody>${list.map((f) => `<tr data-fb="${f.id}" class="${f.status === 'done' ? 'is-excluded' : ''}">
        <td>${esc(f.date.slice(5))}</td>
        <td>${esc(M.userName(f.user))}</td>
        <td><span class="chip">${esc(KINDS[f.kind] || f.kind)}</span></td>
        <td style="white-space:normal;min-width:180px">${esc(f.text)}</td>
        <td><button class="btn btn-quiet" data-fb-act="toggle">${f.status === 'done' ? '되돌리기' : '완료처리'}</button></td>
        <td><button class="btn btn-quiet" data-fb-act="del">✕</button></td>
      </tr>`).join('')}</tbody></table></div>` : ''}
  </details>

  <details class="card fold">
    <summary><h2>고급 옵션 · 데이터 초기화 · 홈화면 안내</h2><span class="muted">주의 기능</span></summary>
    <label class="field">통장 업로드 시 저축·투자 자동 연결 제안
      <select id="linkSuggest" ${editable() ? '' : 'disabled'}>
        <option value="off" ${state.data.linkSuggest ? '' : 'selected'}>끄기 (자산 잔액은 캡처·월말 업로드로 갱신, 권장)</option>
        <option value="on" ${state.data.linkSuggest ? 'selected' : ''}>켜기 (통장 파일 업로드 시 연결 대상 질문)</option>
      </select></label>

    <h3 style="margin-top:14px">데이터 초기화</h3>
    ${editable() ? `<div class="btn-row" style="margin-top:8px">
      <button class="btn" id="resetTx">거래내역만 비우기</button>
      <button class="btn btn-danger" id="resetAll">전체 데이터 초기화</button>
      <button class="btn" id="forgetDev">이 브라우저 캐시만 지우기</button>
    </div>` : lockNote('데이터 초기화')}

    <h3 style="margin-top:16px">아이폰 홈 화면 추가 방법</h3>
    <p class="muted">사파리 하단 공유 버튼(↑) → <b>홈 화면에 추가</b>를 누르면 상단 주소창 없는 전체화면 앱으로 작동합니다.</p>
  </details>`;
}

function mountSettings() {
  const g = (id) => document.getElementById(id);
  const merge = (incoming) => applyIncoming(incoming, { mode: 'merge' });
  const wrap = (fn) => async () => {
    try { await fn(); render(); } catch (e) { toast(e.message); }
  };

  if (g('stConnectPermBtn')) {
    g('stConnectPermBtn').onclick = async () => {
      const pass = g('stPasscodeInp').value.trim();
      const wUrl = g('stWorkerAuthUrl').value.trim();
      if (!pass) { toast('접속 암호를 입력해 주세요.'); return; }
      const btn = g('stConnectPermBtn');
      btn.disabled = true;
      btn.textContent = '연결 중…';
      try {
        const wasDirty = state.dirty;
        await gd.connectWithPasscode({ workerUrl: wUrl, passcode: pass, merge });
        state.data.onboarded = true;
        if (wasDirty) await gd.push({ merge, interactive: false });
        renderUserSwitch();
        render();
        toast('영구 자동 동기화가 활성화되었습니다.');
      } catch (e) {
        toast(e.message);
        btn.disabled = false;
        btn.textContent = '🔐 부부 암호로 영구 동기화 켜기';
      }
    };
  }
  if (g('gdPull')) {
    g('gdPull').onclick = wrap(async () => {
      const r = await gd.pull({ merge, interactive: true });
      renderUserSwitch();
      toast(r?.added ? `새 거래 ${r.added}건을 불러왔습니다.` : '최신 상태입니다.');
    });
  }
  if (g('gdPush')) {
    g('gdPush').onclick = wrap(async () => {
      await gd.push({ merge, interactive: true });
      toast('드라이브에 즉시 저장했습니다.');
    });
  }
  if (g('gdLockDevice')) {
    g('gdLockDevice').onclick = async () => {
      if (!confirm('이 기기의 동기화 연결을 해제하고 잠금 화면으로 전환할까요?\n구글 드라이브의 원본 파일은 그대로 안전하게 유지됩니다.')) return;
      gd.signOut();
      await lockDevice();
      state.ui.view = 'invest';
      saveUI();
      renderUserSwitch();
      render();
      toast('이 기기를 잠금 상태로 전환했습니다.');
    };
  }
  if (g('gdAuto')) {
    g('gdAuto').onchange = (e) => {
      state.ui.autoSync = e.target.value === 'on';
      saveUI();
      toast(state.ui.autoSync ? '자동 동기화를 켰습니다.' : '자동 동기화를 껐습니다.');
    };
  }
  if (g('gdSaveCfg')) {
    g('gdSaveCfg').onclick = () => {
      const cfg = { googleClientId: g('gdClientId').value.trim(), googleApiKey: g('gdApiKey').value.trim() };
      if (!cfg.googleClientId || !cfg.googleApiKey) { toast('두 항목을 모두 입력해 주세요.'); return; }
      try { localStorage.setItem('budget.gdrive.config', JSON.stringify(cfg)); } catch { /* 무시 */ }
      toast('저장했습니다. 새로고침합니다.');
      setTimeout(() => location.reload(), 800);
    };
  }
  if (g('gdConnect')) {
    g('gdConnect').onclick = wrap(async () => { await gd.connect(); toast('구글 계정에 연결했습니다.'); });
    if (g('gdPick')) {
      g('gdPick').onclick = wrap(async () => {
        const f = await gd.pickFile();
        if (!f) return;
        const r = await gd.pull({ merge, interactive: true });
        renderUserSwitch();
        toast(`${f.name} 연결됨 (신규 ${r.added || 0}건)`);
      });
    }
    if (g('gdForget')) {
      g('gdForget').onclick = wrap(async () => { gd.signOut(); toast('연결을 해제했습니다.'); });
    }
  }

  g('fbAdd').onclick = () => {
    const text = g('fbText').value.trim();
    if (!text) { toast('내용을 입력해 주세요.'); return; }
    addFeedback({ text, kind: g('fbKind').value, user: g('fbUser').value });
    g('fbText').value = '';
    toast('메모를 남겼습니다.');
    render();
  };
  const fbCopy = g('fbCopy');
  if (fbCopy) {
    fbCopy.onclick = async () => {
      const KINDS = { bug: '오류 제보', idea: '개선 아이디어', ask: '확인 메모' };
      const text = (state.data.feedback || [])
        .map((f) => `[${f.status === 'done' ? '완료' : '대기'}] ${f.date} ${M.userName(f.user)} (${KINDS[f.kind] || f.kind}): ${f.text}`)
        .join('\n');
      try { await navigator.clipboard.writeText(text); } catch {
        const ta = document.createElement('textarea');
        ta.value = text; document.body.appendChild(ta); ta.select();
        document.execCommand('copy'); ta.remove();
      }
      toast('피드백 목록을 복사했습니다.');
    };
  }
  document.querySelectorAll('[data-fb]').forEach((tr) => {
    const id = tr.dataset.fb;
    tr.querySelector('[data-fb-act="toggle"]').onclick = () => {
      const f = state.data.feedback.find((x) => x.id === id);
      updateFeedback(id, { status: f.status === 'done' ? 'open' : 'done' });
      render();
    };
    tr.querySelector('[data-fb-act="del"]').onclick = () => {
      if (confirm('이 메모를 삭제할까요?')) { removeFeedback(id); render(); }
    };
  });

  if (canUseFileSystem && g('btnConnect')) {
    g('btnConnect').onclick = async () => {
      try { toast(`${await connectFile()} 연결됨`); render(); } catch (e) { toast(e.message); }
    };
    g('btnCreate').onclick = async () => {
      try { toast(`${await connectFile({ create: true })} 생성됨`); render(); } catch (e) { toast(e.message); }
    };
  }
  g('btnExport').onclick = async () => {
    const how = await exportFile();
    toast(how === 'share' ? '공유 창에서 파일에 저장을 선택하세요.' : 'JSON 백업 파일을 내려받았습니다.');
  };
  g('fileImport').onchange = async (e) => {
    try {
      const r = await importFile(e.target.files[0]);
      toast(r.added || r.updated ? `병합 완료 (신규 ${r.added}건, 수정 ${r.updated}건)` : `새로 추가된 내역 없음 (총 ${r.total}건)`);
      render();
    } catch (err) { toast(err.message); }
  };
  g('fileReplace').onchange = async (e) => {
    if (!confirm('현재 데이터를 버리고 선택한 파일로 통째 교체합니다. 계속할까요?')) {
      e.target.value = ''; return;
    }
    try {
      const r = await importFile(e.target.files[0], { mode: 'replace' });
      toast(`${r.total}건으로 교체했습니다.`);
      render();
    } catch (err) { toast(err.message); }
  };

  const ls = g('linkSuggest');
  if (ls) ls.onchange = () => { state.data.linkSuggest = ls.value === 'on'; touch(); render(); };

  const resetTx = g('resetTx');
  if (resetTx) {
    resetTx.onclick = () => {
      const n = state.data.transactions.length;
      if (!confirm(`거래 ${n}건을 비웁니다 (자산·대출·증여 설정은 유지). 계속할까요?`)) return;
      resetData({ transactions: true });
      toast('거래내역을 초기화했습니다.');
      render();
    };
    g('resetAll').onclick = () => {
      if (!confirm('모든 거래·투자·대출 데이터를 초기화합니다. 계속할까요?')) return;
      if (!confirm('정말 초기화할까요? 백업 여부를 다시 확인해 주세요.')) return;
      resetData({ transactions: true, investment: true, loans: true });
      toast('초기화했습니다.');
      render();
    };
    g('forgetDev').onclick = async () => {
      if (!confirm('이 브라우저의 로컬 캐시만 지웁니다. 드라이브 원본은 유지됩니다.')) return;
      await forgetDevice();
      toast('로컬 캐시를 삭제했습니다.');
    };
  }

  const addUserBtn = g('addUser');
  if (addUserBtn) {
    addUserBtn.onclick = () => {
      const name = prompt('추가할 사용자 이름을 입력해 주세요.');
      if (!name || !name.trim()) return;
      state.data.users.push({ id: `u${Date.now().toString(36)}`, name: name.trim() });
      touch(); renderUserSwitch(); render();
    };
  }
  document.querySelectorAll('[data-deluser]').forEach((btn) => {
    btn.onclick = () => {
      const id = btn.closest('[data-userrow]').dataset.userrow;
      const n = state.data.transactions.filter((t) => t.owner === id).length;
      if (state.data.users.length <= 1) { toast('최소 1명의 사용자가 필요합니다.'); return; }
      if (n && !confirm(`해당 사용자의 거래가 ${n}건 있습니다. 삭제할까요?`)) return;
      state.data.users = state.data.users.filter((u) => u.id !== id);
      if (state.ui.user === id) state.ui.user = 'all';
      touch(); renderUserSwitch(); render();
    };
  });
  document.querySelectorAll('[data-user]').forEach((el) => {
    el.onchange = () => {
      state.data.users.find((u) => u.id === el.dataset.user).name = el.value;
      touch(); renderUserSwitch();
    };
  });
  document.querySelectorAll('[data-cat]').forEach((el) => {
    el.onchange = () => {
      state.data.categories.find((c) => c.id === el.dataset.cat).keywords = el.value;
      touch();
    };
  });

  if (editable()) {
    document.querySelectorAll('[data-acct]').forEach((tr) => {
      const a = state.data.accounts[Number(tr.dataset.acct)];
      tr.querySelectorAll('[data-f]').forEach((el) => {
        const f = el.dataset.f;
        if (f === 'del') {
          el.onclick = () => {
            const used = state.data.transactions.filter((t2) => t2.accountId === a.id).length;
            if (used && !confirm(`이 수단으로 기록된 거래가 ${used}건 있습니다. 삭제할까요?`)) return;
            state.data.accounts.splice(Number(tr.dataset.acct), 1);
            touch(); render();
          };
        } else {
          el.onchange = () => {
            a[f] = f === 'match'
              ? el.value.split(',').map((x) => x.trim()).filter(Boolean)
              : el.value;
            touch();
          };
        }
      });
    });
    const add = g('addAccount');
    if (add) add.onclick = () => {
      state.data.accounts.push({
        id: `acct_${Date.now().toString(36)}`, name: '새 카드', type: 'card',
        owner: state.data.users[0].id, number: '', match: [],
      });
      touch(); render();
    };
  }
}

/* ================= 5탭 통합 라우팅 ================= */
const VIEWS = {
  invest: [invest, mountInvest],
  spend: [spendView, mountSpend],
  loan_ins: [loanInsView, mountLoanIns],
  gift: [giftView, mountGift],
  manage: [manageView, mountManage],
};

export function isAppUnlocked() {
  return !!(gd.drive.fileId || state.fileHandle || state.data?.onboarded || window.__SEED__);
}

function syncHeaderLockState() {
  const unlocked = isAppUnlocked();
  const actionsEl = document.getElementById('headerActions');
  const tabsEl = document.getElementById('tabs');
  const bottomEl = document.getElementById('bottomTabs');
  if (actionsEl) actionsEl.style.display = unlocked ? '' : 'none';
  if (tabsEl) tabsEl.style.display = unlocked ? '' : 'none';
  if (bottomEl) bottomEl.style.display = unlocked ? '' : 'none';
}

export function render() {
  normalizeView();
  syncHeaderLockState();
  const app = document.getElementById('app');
  if (!isAppUnlocked()) {
    app.innerHTML = welcome();
    mountWelcome();
    return;
  }
  const [html, mount] = VIEWS[state.ui.view] || VIEWS.invest;
  app.innerHTML = html();
  mount?.();
  document.querySelectorAll('.tab, .bnav-item').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.view === state.ui.view);
  });
}

export function applyTabVisibility() {}

export function renderUserSwitch() {
  const el = document.getElementById('userSwitch');
  if (!el) return;
  const opts = [{ id: 'all', name: '통합' }, ...state.data.users];
  el.innerHTML = opts.map((u) => `<button type="button" data-user="${u.id}" class="${state.ui.user === u.id ? 'is-active' : ''}">${esc(u.name)}</button>`).join('');
  el.querySelectorAll('button').forEach((b) => {
    b.onclick = () => { state.ui.user = b.dataset.user; saveUI(); renderUserSwitch(); render(); };
  });
}

export { save };
