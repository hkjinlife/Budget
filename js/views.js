// 화면 렌더링. 각 함수는 HTML 문자열을 만들고, mount()에서 이벤트를 붙인다.
import { state, touch, markEdited, mergeGifts, removeTransaction, editTransaction, addTransactions, today, canUseFileSystem, connectFile, exportFile, importFile, save, resetData, forgetDevice, lockDevice, addFeedback, updateFeedback, removeFeedback, saveUI as saveUIState, applyIncoming } from './store.js';
import * as M from './model.js';
import { monthlyChart, categoryChart, investChart, loanChart } from './charts.js';
import { parseFile, parseGiftReturn, reconcile, applyInvestFlows, suggestLinks, commitLinks, autoLinks, DEFAULT_AUTOLINKS } from './importers.js';
import * as gd from './gdrive.js';
import { CONFIG } from './config.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const toast = (msg) => {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 2600);
};

const monthLabel = (mo) => `${Number(mo.slice(5, 7))}월`;
const catOptions = (sel) => M.categories().map((c) =>
  `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
// 나간 돈은 그대로, 들어온 돈(수입·환불)은 +를 붙여 보여준다
const txAmt = (t) => (t.amount > 0 ? M.won(t.amount, { sign: true }) : M.won(-t.amount));
const TYPES = { expense: '소비', income: '수입', transfer: '계좌이체', investment: '투자', card_payment: '카드대금' };
const editable = () => !!state.ui.edit;
// 거래내역 필터 기본값 (acct: 결제수단, '_none'은 현금·기타)
const newFilter = (month = '') => ({ month, type: 'expense', q: '', cat: '', major: '', acct: '' });

/** 이번 달. 아직 이번 달 자료가 없으면 자료가 있는 가장 최근 달 */
function thisMonth() {
  const now = today().slice(0, 7);
  const mos = M.months();
  return !mos.length || mos.includes(now) ? now : (mos.filter((m) => m <= now).at(-1) || mos.at(-1));
}

/** 탭의 처음 화면: 가계부는 이번 달 달력, 대시보드·리포트·거래내역은 이번 달 */
export function resetTab(view) {
  const mo = thisMonth();
  if (view === 'entry') {
    Object.assign(state.ui, { entryDate: null, entryEdit: null, entryDraft: null, entryFrom: null, calMonth: today().slice(0, 7) });
  }
  if (view === 'dashboard') state.ui.month = mo;
  if (view === 'report') state.ui.reportMonth = mo;
  if (view === 'transactions') { state.ui.filter = newFilter(mo); state.ui.fromDash = false; }
}
const lockNote = (what) => `<div class="notice">지금은 <b>보기 모드</b>입니다. ${what}을 고치려면 위쪽 <b>편집</b> 버튼을 누르세요.</div>`;

/* ================= 잠금 해제 · 첫 시작 게이트 ================= */
export function welcome() {
  const defUrl = CONFIG.defaultWorkerUrl || '';
  return `
  <div class="card lock-gate">
    <div style="text-align:center;margin-bottom:16px">
      <div style="font-size:36px;line-height:1;margin-bottom:10px">🔒</div>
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
        <label class="btn" style="text-align:center">가계부 JSON 파일 불러오기
          <input type="file" id="welcomeImport" accept=".json,application/json" hidden>
        </label>
      </div>
    </details>

    <details class="more" style="margin-top:8px">
      <summary class="muted">처음 만드는 경우 (빈 가계부로 시작)</summary>
      <div style="margin-top:10px">
        <div class="row-2">
          <label class="field">첫 번째 사람 이름
            <input id="setupName1" placeholder="예: 홍길동"></label>
          <label class="field">두 번째 사람 이름
            <input id="setupName2" placeholder="없으면 비워두세요"></label>
        </div>
        <button type="button" class="btn" style="width:100%" id="setupEmpty">이 이름으로 빈 가계부 시작</button>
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
      resetTab('dashboard');
      toast(`${r.total}건 불러왔습니다.`);
      renderUserSwitch();
      render();
    } catch (err) { toast(err.message); }
  };
  if (g('welcomeImport')) g('welcomeImport').onchange = doImport;
  if (g('welcomeImport2')) g('welcomeImport2').onchange = doImport;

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
        resetTab('dashboard');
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
        resetTab('dashboard');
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
      if (!n1) { toast('첫 번째 사람 이름을 넣어주세요.'); return; }
      state.data.users = [{ id: 'user1', name: n1 }];
      if (n2) state.data.users.push({ id: 'user2', name: n2 });
      state.data.onboarded = true;
      touch();
      renderUserSwitch();
      toast('시작합니다. 가계부 탭에서 거래를 적어보세요.');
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
        resetTab('dashboard');
        toast(`${f.name}에서 ${r.total || 0}건 받았습니다.`);
        renderUserSwitch();
        render();
      } catch (e) { toast(e.message); }
    };
  }
}

export function dashboard() {
  const mos = M.months();
  if (!mos.length) {
    if (!state.data.onboarded) return welcome();
    return `<div class="card"><h2>아직 거래가 없습니다</h2>
      <p class="muted">위쪽 <b>가계부</b> 탭에서 날짜를 눌러 적거나, 월말 정리에서 카드사·은행 파일을 올리면 채워집니다.</p>
      <div class="btn-row" style="margin-top:12px">
        <button class="btn btn-primary" data-goto="entry">거래 입력하러 가기</button>
      </div></div>`;
  }
  const cur = state.ui.month && mos.includes(state.ui.month) ? state.ui.month : mos[mos.length - 1];
  state.ui.month = cur;
  const totals = M.monthTotals();
  // 평균은 고른 달 바로 앞의 '온전한 달' 두 개 (지난 달을 볼 때 나중 달과 비교하지 않도록)
  const avgBase = M.fullMonths().filter((mo) => mo < cur).slice(-2);
  const avg = (key) => (avgBase.length
    ? avgBase.reduce((s, mo) => s + (totals.get(mo)?.[key] || 0), 0) / avgBase.length : 0);

  const row = totals.get(cur) || { 고정비: 0, 변동비: 0, 일회성: 0, income: 0, incomeMain: 0 };
  const spend = row.고정비 + row.변동비;
  const avgSpend = avg('고정비') + avg('변동비');
  const diff = avgSpend ? spend - avgSpend : 0;
  const rows = M.categoryTotalsFor(cur).filter((r) => r.major !== '일회성');
  const prevMo = mos[mos.indexOf(cur) - 1];
  const prev = prevMo ? new Map(M.categoryTotalsFor(prevMo).map((r) => [r.id, r.amount])) : null;
  const once = M.categoryTotalsFor(cur).filter((r) => r.major === '일회성');

  return `
  <div class="filters">
    <label class="field">기준 달
      <select id="monthPick">${mos.map((m) => `<option value="${m}" ${m === cur ? 'selected' : ''}>${m}</option>`).join('')}</select>
    </label>
    <div class="muted" style="flex:2 1 260px">
      평균은 카드 상세가 온전한 달(${avgBase.map(monthLabel).join('·') || '없음'}) 기준입니다.
    </div>
  </div>

  <div class="grid" style="margin-bottom:14px">
    <div class="tile"><div class="label">${monthLabel(cur)} 소비 (일회성 제외)</div>
      <div class="value">${M.won(spend)}</div>
      <div class="sub ${diff > 0 ? 'neg' : 'pos'}">${avgSpend ? `평균 대비 ${diff > 0 ? '+' : ''}${M.manwon(diff)}원` : '비교할 평균 없음'}</div></div>
    <div class="tile tap" data-drill-tile="고정비" role="button" tabindex="0"><div class="label">고정비</div><div class="value">${M.won(row.고정비)}</div>
      <div class="sub">대출이자·보험·구독 등</div></div>
    <div class="tile tap" data-drill-tile="변동비" role="button" tabindex="0"><div class="label">변동비</div><div class="value">${M.won(row.변동비)}</div>
      <div class="sub">생활 소비</div></div>
    <div class="tile tap" data-drill-tile="income" role="button" tabindex="0"><div class="label">정기 수입</div><div class="value">${M.won(row.incomeMain)}</div>
      <div class="sub ${row.incomeMain - spend >= 0 ? 'pos' : 'neg'}">남는 돈 ${M.won(row.incomeMain - spend, { sign: true })}</div>
      ${row.income - row.incomeMain ? `<div class="sub">일회성 유입 ${M.manwon(row.income - row.incomeMain)}원 별도</div>` : ''}
      ${row.incomeMain === 0 ? '<div class="sub">아직 이 달 급여가 들어오기 전입니다</div>' : ''}</div>
  </div>

  <div class="card">
    <div class="card-head"><h2>월별 소비와 수입</h2><span class="muted">막대=소비(누적), 선=정기 수입 · 누르면 그달 내역</span></div>
    <div class="chart-box"><canvas id="chartMonthly"></canvas></div>
  </div>

  <div class="card">
    <div class="card-head"><h2>${monthLabel(cur)} 카테고리별 소비</h2>
      <span class="muted">막대를 누르면 내역이 보입니다${prevMo ? ` · 괄호는 ${monthLabel(prevMo)} 대비` : ''}</span></div>
    <div class="chart-box tall"><canvas id="chartCategory"></canvas></div>
    <div class="legend">
      <span><i style="background:var(--series-1)"></i>고정비</span>
      <span><i style="background:var(--series-2)"></i>변동비</span>
    </div>
  </div>

  ${once.length ? `<div class="card"><div class="card-head"><h2>${monthLabel(cur)} 일회성 지출</h2>
    <span class="muted">월 평균에서 제외됨</span></div>
    <table><tbody>${once.map((r) => `<tr data-drill-once="${r.id}" style="cursor:pointer"><td>${esc(r.name)} ›</td><td class="num">${M.won(r.amount)}</td></tr>`).join('')}</tbody></table></div>` : ''}

  ${(state.data.notes || []).length ? `<div class="card"><h2>참고</h2>
    <ul class="tight">${state.data.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></div>` : ''}
  `;
}

function mountDashboard() {
  const mos = M.months();
  if (!mos.length) {
    if (!state.data.onboarded) { mountWelcome(); return; }
    const go = document.querySelector('[data-goto="entry"]');
    if (go) go.onclick = () => { state.ui.view = 'entry'; render(); };
    return;
  }
  const cur = state.ui.month;
  const totals = M.monthTotals();
  const show = mos.slice(-8);
  // 막대를 누르면 거래내역 탭에서 그 항목만 걸러 보여준다
  const drill = (filter) => {
    state.ui.filter = { ...newFilter(), ...filter };
    state.ui.fromDash = true;
    state.ui.view = 'transactions';
    render();
    window.scrollTo(0, 0);
  };
  monthlyChart(document.getElementById('chartMonthly'), {
    labels: show.map(monthLabel),
    fixed: show.map((m) => totals.get(m)?.고정비 || 0),
    variable: show.map((m) => totals.get(m)?.변동비 || 0),
    income: show.map((m) => totals.get(m)?.incomeMain || 0),
    onPick: (i, ds) => {
      if (ds === 2) drill({ month: show[i], type: 'income' });        // 수입 선
      else drill({ month: show[i], major: ds === 0 ? '고정비' : '변동비' });
    },
  });
  const rows = M.categoryTotalsFor(cur).filter((r) => r.major !== '일회성');
  const prevMo = mos[mos.indexOf(cur) - 1];
  const prev = prevMo ? new Map(M.categoryTotalsFor(prevMo).map((r) => [r.id, r.amount])) : null;
  categoryChart(document.getElementById('chartCategory'), rows, {
    compare: prev,
    onPick: (row) => drill({ month: cur, cat: row.id }),
  });
  document.querySelectorAll('[data-drill-once]').forEach((tr) => {
    tr.onclick = () => drill({ month: cur, cat: tr.dataset.drillOnce });
  });
  // 위쪽 칸을 누르면 그달 내역 (수입은 들어온 돈 전부)
  document.querySelectorAll('[data-drill-tile]').forEach((el) => {
    const k = el.dataset.drillTile;
    el.onclick = () => drill(k === 'income' ? { month: cur, type: 'income' } : { month: cur, major: k });
    el.onkeydown = (e) => { if (e.key === 'Enter') el.onclick(); };
  });
  document.getElementById('monthPick').onchange = (e) => {
    state.ui.month = e.target.value;
    render();
  };
}

/* ================= 거래내역 ================= */
export function transactions() {
  const f = (state.ui.filter ||= newFilter(thisMonth()));
  const mos = M.months();
  const chips = [f.month && `${Number(f.month.slice(5))}월`, f.type && f.type !== 'expense' && TYPES[f.type],
    f.major, f.cat && M.categoryName(f.cat), f.acct && acctLabel(f.acct)].filter(Boolean);
  return `
  ${state.ui.fromDash ? `<div class="drill-bar">
    <button class="btn btn-quiet" id="backDash">‹ 대시보드</button>
    <span>${chips.map((c) => `<span class="chip">${esc(c)}</span>`).join(' ')}</span>
    <button class="btn btn-quiet" id="clearFilter">전체 보기</button>
  </div>` : ''}
  <div class="filters">
    <label class="field">달
      <select id="fMonth"><option value="">전체</option>
        ${mos.map((m) => `<option value="${m}" ${m === f.month ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
    <label class="field">종류
      <select id="fType"><option value="">전체</option>
        ${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${k === f.type ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    <label class="field">카테고리
      <select id="fCat"><option value="">전체</option>${catOptions(f.cat)}</select></label>
    <label class="field">수단
      <select id="fAcct"></select></label>
    <label class="field">검색
      <input id="fQ" type="search" placeholder="가맹점·적요" value="${esc(f.q)}"></label>
  </div>
  <details class="card fold" id="acctFold" ${state.ui.acctSumOpen ? 'open' : ''}>
    <summary><h2>수단별 합계</h2><span class="muted">위 조건 기준 · 누르면 그 수단만</span></summary>
    <div id="acctSum"></div>
  </details>
  <div class="card"><div id="txTable"></div></div>`;
}

// 결제수단 이름 ('_none' = 현금·기타)
const acctLabel = (k) => (k === '_none' ? '현금·기타' : M.accountName(k));

/** 합계를 낼 종류와 부호: 수입은 들어온 돈, 나머지는 나간 돈 (환불은 빼진다) */
function sumOf(list) {
  const tp = state.ui.filter.type || 'expense';
  const sign = tp === 'income' ? 1 : -1;
  const rows = list.filter((t) => t.type === tp && !t.excluded);
  return { label: TYPES[tp], n: rows.length, sum: rows.reduce((a, t) => a + sign * t.amount, 0) };
}

function filteredTx({ skipAcct = false } = {}) {
  const f = state.ui.filter;
  return M.visibleTx().filter((t) => (!f.month || t.date.startsWith(f.month))
    && (!f.type || t.type === f.type)
    && (!f.cat || t.categoryId === f.cat)
    && (skipAcct || !f.acct || (f.acct === '_none' ? !t.accountId : t.accountId === f.acct))
    && (!f.major || (t.type === 'expense' && M.majorOf(t.categoryId) === f.major))
    && (!f.q || (t.merchant || '').includes(f.q) || (t.memo || '').includes(f.q)))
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
      <td style="white-space:normal;min-width:160px">${esc(t.merchant)}${t.memo ? ` <span class="chip">${esc(t.memo)}</span>` : ''}</td>
      <td class="num ${t.amount > 0 ? 'pos' : ''}">${txAmt(t)}</td>
      <td>${ed ? `<select data-act="type">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${k === t.type ? 'selected' : ''}>${v}</option>`).join('')}</select>`
    : esc(TYPES[t.type] || t.type)}</td>
      <td>${ed ? `<select data-act="cat" ${t.type !== 'expense' ? 'disabled' : ''}>${catOptions(t.categoryId)}</select>`
    : (t.type === 'expense' ? esc(M.categoryName(t.categoryId)) : '<span class="muted">-</span>')}</td>
      ${ed ? `<td><input type="checkbox" data-act="excl" ${t.excluded ? 'checked' : ''} title="집계에서 제외"></td>
      <td><button class="btn btn-quiet" data-act="del" title="삭제">✕</button></td>` : `<td>${t.excluded ? '<span class="chip">제외</span>' : ''}</td>`}
    </tr>`).join('');
  return `<div class="card-head"><h2>${list.length}건</h2><span class="muted">${total.label} 합계 ${M.won(total.sum)}${list.length > 400 ? ' · 최근 400건만 표시' : ''} · 줄을 누르면 고칩니다</span></div>
    ${ed ? '' : lockNote('카테고리·종류')}
    <div class="table-wrap"><table>
      <thead><tr><th>날짜</th><th>사용자</th><th>수단</th><th>내용</th><th class="num">금액</th><th>종류</th><th>카테고리</th>${ed ? '<th>제외</th><th></th>' : '<th></th>'}</tr></thead>
      <tbody>${rows}</tbody></table></div>`;
}

/** 수단별 합계: 수단 필터만 빼고 지금 조건으로 모은다 */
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
  if (!rows.length) return '<p class="muted">해당하는 거래가 없습니다.</p>';
  const all = rows.reduce((a, r) => ({ n: a.n + r.n, sum: a.sum + r.sum }), { n: 0, sum: 0 });
  return `<div class="table-wrap"><table>
    <thead><tr><th>수단</th><th class="num">건수</th><th class="num">${rows[0].label}</th></tr></thead>
    <tbody>${rows.map((r) => `<tr data-acct="${r.k}" class="tap-row ${r.k === f.acct ? 'is-editing' : ''}">
      <td>${esc(acctLabel(r.k))}</td><td class="num">${r.n}</td><td class="num">${M.won(r.sum)}</td></tr>`).join('')}
    <tr><td><b>합계</b></td><td class="num">${all.n}</td><td class="num"><b>${M.won(all.sum)}</b></td></tr></tbody>
  </table></div>`;
}

function mountTransactions() {
  const f = state.ui.filter;
  const fillAcct = () => {
    const opts = [['', '전체'], ['_none', '현금·기타'], ...state.data.accounts.map((a) => [a.id, a.name])];
    document.getElementById('fAcct').innerHTML = opts.map(([v, n]) =>
      `<option value="${v}" ${v === (f.acct || '') ? 'selected' : ''}>${esc(n)}</option>`).join('');
  };
  const draw = () => {
    document.getElementById('txTable').innerHTML = txTableHtml();
    document.getElementById('acctSum').innerHTML = acctSumHtml();
    document.querySelectorAll('#acctSum tr[data-acct]').forEach((tr) => {
      tr.onclick = () => { f.acct = f.acct === tr.dataset.acct ? '' : tr.dataset.acct; fillAcct(); draw(); };
    });
    bindRows();
  };
  fillAcct();
  const fold = document.getElementById('acctFold');
  fold.ontoggle = () => { state.ui.acctSumOpen = fold.open; saveUIState(); };
  const on = (id, key, ev = 'change') => {
    const el = document.getElementById(id);
    el.addEventListener(ev, () => { f[key] = el.value; draw(); });
  };
  on('fMonth', 'month'); on('fType', 'type'); on('fCat', 'cat'); on('fAcct', 'acct'); on('fQ', 'q', 'input');
  const back = document.getElementById('backDash');
  if (back) back.onclick = () => { state.ui.fromDash = false; state.ui.view = 'dashboard'; render(); };
  const clr = document.getElementById('clearFilter');
  if (clr) clr.onclick = () => {
    state.ui.filter = newFilter();
    state.ui.fromDash = false;
    render();
  };
  function bindRows() {
    document.querySelectorAll('#txTable tbody tr').forEach((tr) => {
      const t = state.data.transactions.find((x) => x.id === tr.dataset.id);
      if (!t) return;
      // 줄을 누르면 가계부 입력 창에서 고친다 (칸 안의 선택·버튼은 제외)
      tr.onclick = (e) => { if (!e.target.closest('select, input, button')) openEdit(t, 'transactions'); };
      if (!editable()) return;
      tr.querySelector('[data-act="cat"]').onchange = (e) => { t.categoryId = e.target.value; markEdited(t); touch(); };
      tr.querySelector('[data-act="type"]').onchange = (e) => {
        t.type = e.target.value;
        if (t.type !== 'expense') t.categoryId = null; else t.categoryId ||= M.guessCategory(t.merchant);
        markEdited(t); touch(); draw();
      };
      tr.querySelector('[data-act="excl"]').onchange = (e) => { t.excluded = e.target.checked; markEdited(t); touch(); draw(); };
      tr.querySelector('[data-act="del"]').onclick = () => {
        if (confirm(`${t.date} ${t.merchant} ${M.won(-t.amount)} 삭제할까요?`)) { removeTransaction(t.id); draw(); }
      };
    });
  }
  draw();
}

/* ================= 입력 (달력) ================= */
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

export function entry() {
  // 날짜를 고른 상태면 입력 창, 아니면 달력
  return state.ui.entryDate ? entryForm(state.ui.entryDate) : entryCalendar();
}

function entryCalendar() {
  const month = state.ui.calMonth || today().slice(0, 7);
  state.ui.calMonth = month;
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const days = new Date(y, m, 0).getDate();
  const totals = M.dayTotals(month);
  const mt = M.monthTotals().get(month) || { 고정비: 0, 변동비: 0, 일회성: 0 };
  const regular = mt.고정비 + mt.변동비;
  const todayStr = today();
  const cells = [];
  for (let i = 0; i < first.getDay(); i += 1) cells.push('<div class="cal-cell is-empty"></div>');
  for (let d = 1; d <= days; d += 1) {
    const date = `${month}-${String(d).padStart(2, '0')}`;
    const amt = totals.get(date) || 0;
    const dow = (first.getDay() + d - 1) % 7;
    cells.push(`<button class="cal-cell ${date === todayStr ? 'is-today' : ''} ${dow === 0 ? 'is-sun' : dow === 6 ? 'is-sat' : ''}"
      data-date="${date}" aria-label="${m}월 ${d}일 ${amt ? M.won(amt) : '지출 없음'}">
      <span class="cal-day">${d}</span>
      <span class="cal-amt">${M.shortWon(amt)}</span></button>`);
  }
  return `
  <div class="card">
    <div class="cal-head">
      <button class="btn btn-quiet" id="calPrev" aria-label="이전 달">‹</button>
      <div class="cal-title"><b>${y}년 ${m}월</b>
        <span class="muted">소비 ${M.won(regular)}${mt.일회성 ? ` · 일회성 ${M.manwon(mt.일회성)}원 별도` : ''}</span></div>
      <button class="btn btn-quiet" id="calNext" aria-label="다음 달">›</button>
    </div>
    <div class="cal-grid">
      ${WEEK.map((w, i) => `<div class="cal-week ${i === 0 ? 'is-sun' : i === 6 ? 'is-sat' : ''}">${w}</div>`).join('')}
      ${cells.join('')}
    </div>
    <div class="btn-row" style="margin-top:12px">
      <button class="btn btn-primary" id="calToday">오늘 입력하기</button>
      <span class="muted" style="align-self:center">날짜를 누르면 그날 입력 창이 열립니다</span>
    </div>
  </div>`;
}

// 결제수단 이름에서 괄호(주인 이름)를 뺀 짧은 이름
const acctShort = (id) => (id ? M.accountName(id).replace(/\s*\(.*\)/, '') : '');

/** 거래를 가계부 입력 창에 채워 고치게 연다. from: 다 고친 뒤 돌아갈 탭 */
function openEdit(t, from = null) {
  Object.assign(state.ui, {
    view: 'entry', entryDate: t.date, calMonth: t.date.slice(0, 7), entryEdit: t.id, entryFrom: from,
    entryDraft: {
      forDate: t.date, eName: t.merchant || '', eAmt: String(Math.abs(t.amount)),
      eCat: t.categoryId || 'etc', eType: t.type, eOwner: t.owner, eAcct: t.accountId || '',
      eTime: t.time || '', eDate: t.date, eMemo: t.memo || '',
    },
  });
  saveUIState();
  render();
  window.scrollTo(0, 0);
}

// 입력 창에서 고치는 중인 거래 (다른 기기에서 지워졌으면 없음)
const editingTx = () => (state.ui.entryEdit
  ? state.data.transactions.find((t) => t.id === state.ui.entryEdit && !t.deleted) : null);

function entryForm(date) {
  const editing = editingTx();
  const list = M.visibleTx().filter((t) => t.date === date).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  const spend = list.filter((t) => t.type === 'expense' && !t.excluded).reduce((a, t) => a + -t.amount, 0);
  const d = new Date(date);
  const defaultOwner = state.ui.user !== 'all' ? state.ui.user : state.data.users[0]?.id;
  return `
  <div class="card">
    <div class="card-head">
      <button class="btn btn-quiet" id="backCal">‹ ${state.ui.entryFrom === 'transactions' ? '거래내역' : '달력'}</button>
      <h2 style="margin:0">${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEK[d.getDay()]})</h2>
      <span class="muted">${M.won(spend)}</span>
    </div>
    ${editing ? `<div class="notice" style="margin-bottom:10px">✎ <b>${esc(editing.merchant)}</b> ${txAmt(editing)} 기록을 고치는 중입니다.</div>` : ''}
    <label class="field">내용 (가맹점·적요)<input id="eName" placeholder="예: 동네마트" autocomplete="off"></label>
    <div class="row-2">
      <label class="field">금액<input id="eAmt" type="number" inputmode="numeric" placeholder="예: 34500"></label>
      <label class="field">카테고리<select id="eCat">${catOptions('food_grocery')}</select></label>
    </div>
    <div class="field-label">결제수단</div>
    <div class="pick" id="eAcctPick"></div>
    <input type="hidden" id="eAcct" value="">
    <details class="more">
      <summary class="muted">더 적기 (종류·사용자·시간·메모)</summary>
      <div class="row-2" style="margin-top:10px">
        <label class="field">종류<select id="eType">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
        <label class="field">사용자<select id="eOwner">${state.data.users.map((u) => `<option value="${u.id}" ${u.id === defaultOwner ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
      </div>
      <div class="row-2">
        <label class="field">시간<input type="time" id="eTime"></label>
        <label class="field">날짜<input type="date" id="eDate" value="${date}"></label>
      </div>
      <label class="field">메모<input id="eMemo" placeholder="선택"></label>
    </details>
    <div class="btn-row" style="margin-top:12px">
      ${editing ? `<button class="btn btn-primary" id="eSave">고친 내용 저장</button>
      ${editing.type === 'expense' && editing.amount < 0 ? '<button class="btn" id="eRefund">환불 넣기</button>' : ''}
      <button class="btn btn-quiet" id="eCancel">취소</button>`
    : `<button class="btn btn-primary" id="eSave">저장</button>
      <button class="btn" id="eSaveMore">저장하고 하나 더</button>`}
    </div>
  </div>

  <div class="card">
    <div class="card-head"><h2>이날 기록</h2><span class="muted">${list.length}건</span></div>
    ${list.length ? `<div class="table-wrap"><table><tbody>${list.map((t) => `<tr data-edit="${t.id}" class="tap-row ${t.excluded ? 'is-excluded' : ''} ${t.id === editing?.id ? 'is-editing' : ''}">
        <td style="white-space:normal">${esc(t.merchant)}${t.memo ? ` <span class="chip">${esc(t.memo)}</span>` : ''}
          <div class="muted">${esc(acctShort(t.accountId) || '현금·기타')}</div></td>
        <td>${t.type === 'expense' ? esc(M.categoryName(t.categoryId)) : esc(TYPES[t.type] || '')}</td>
        <td class="num ${t.amount > 0 ? 'pos' : ''}">${txAmt(t)}</td>
        <td><button class="btn btn-quiet" data-del="${t.id}" aria-label="삭제">✕</button></td></tr>`).join('')}</tbody></table></div>
      <p class="muted" style="margin:8px 0 0">기록을 누르면 고칠 수 있고, ✕를 누르면 지웁니다. 환불은 기록을 누른 뒤 '환불 넣기'로 넣습니다.</p>`
    : '<p class="muted">아직 기록이 없습니다.</p>'}
  </div>`;
}

function mountEntry() {
  const g = (id) => document.getElementById(id);
  if (!state.ui.entryDate) {
    const shift = (n) => {
      const [y, m] = state.ui.calMonth.split('-').map(Number);
      const dt = new Date(y, m - 1 + n, 1);
      state.ui.calMonth = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      render();
    };
    g('calPrev').onclick = () => shift(-1);
    g('calNext').onclick = () => shift(1);
    g('calToday').onclick = () => { state.ui.entryDate = today(); render(); };
    document.querySelectorAll('.cal-cell[data-date]').forEach((b) => {
      b.onclick = () => { state.ui.entryDate = b.dataset.date; render(); };
    });
    return;
  }

  // 적는 중인 내용을 임시 저장한다. 다른 앱에 다녀오는 사이 화면이 다시 그려지거나
  // (아이폰이 메모리를 아끼려고) 앱이 새로 열려도 입력칸을 그대로 채운다. 저장하거나 달력으로 나가면 지운다
  const FIELDS = ['eName', 'eAmt', 'eCat', 'eType', 'eOwner', 'eAcct', 'eTime', 'eDate', 'eMemo'];
  const editing = editingTx();
  if (!editing) state.ui.entryEdit = null;
  const draft = state.ui.entryDraft;
  if (draft && draft.forDate === state.ui.entryDate) {
    FIELDS.forEach((id) => { if (draft[id] != null && g(id)) g(id).value = draft[id]; });
    g('eCat').disabled = g('eType').value !== 'expense';
    if (draft.eType !== 'expense' || draft.eTime || draft.eMemo) document.querySelector('details.more')?.setAttribute('open', '');
  }
  const keep = () => {
    state.ui.entryDraft = { forDate: state.ui.entryDate, ...Object.fromEntries(FIELDS.map((id) => [id, g(id).value])) };
    saveUIState();
  };
  const clearDraft = () => { state.ui.entryDraft = null; saveUIState(); };
  FIELDS.forEach((id) => { g(id).addEventListener('input', keep); g(id).addEventListener('change', keep); });

  // 결제수단: 고른 사용자의 카드·통장만 버튼으로 보여준다 (카드 먼저). 사용자를 바꾸면 그 사람 것이 아닌 선택은 푼다
  const drawAcct = (reset = false) => {
    const own = (a) => !a.owner || a.owner === g('eOwner').value;
    if (reset && g('eAcct').value && !state.data.accounts.some((a) => a.id === g('eAcct').value && own(a))) g('eAcct').value = '';
    const mine = state.data.accounts.filter((a) => own(a) || a.id === g('eAcct').value)
      .sort((a, b) => (a.type === 'card' ? 0 : 1) - (b.type === 'card' ? 0 : 1));
    g('eAcctPick').innerHTML = [{ id: '', name: '현금·기타' }, ...mine].map((a) =>
      `<button type="button" data-acct="${a.id}" class="${a.id === g('eAcct').value ? 'is-active' : ''}">${esc(a.id ? acctShort(a.id) : a.name)}</button>`).join('');
    g('eAcctPick').querySelectorAll('button').forEach((b) => {
      b.onclick = () => { g('eAcct').value = b.dataset.acct; drawAcct(); keep(); };
    });
  };
  drawAcct();
  g('eOwner').addEventListener('change', () => { drawAcct(true); keep(); });
  const stopEdit = () => { state.ui.entryEdit = null; clearDraft(); };
  document.querySelectorAll('[data-del]').forEach((b) => {
    const t = state.data.transactions.find((x) => x.id === b.dataset.del);
    b.onclick = (e) => {
      e.stopPropagation();
      if (!t || !confirm(`${t.merchant} ${txAmt(t)} 지울까요?`)) return;
      removeTransaction(t.id);
      toast('지웠습니다.');
      if (t.id === state.ui.entryEdit) { stopEdit(); if (backToList()) return; }
      render();
    };
  });
  // 기록을 누르면 위 입력칸에 채워서 고친다
  document.querySelectorAll('tr[data-edit]').forEach((tr) => {
    tr.onclick = () => {
      const t = state.data.transactions.find((x) => x.id === tr.dataset.edit);
      if (t) openEdit(t, state.ui.entryFrom);
    };
  });
  // 거래내역에서 고치러 왔으면 끝나고 거래내역으로 돌아간다
  const backToList = () => {
    const from = state.ui.entryFrom;
    state.ui.entryFrom = null;
    if (from !== 'transactions') return false;
    Object.assign(state.ui, { view: 'transactions', entryDate: null });
    saveUIState();
    render();
    return true;
  };

  g('backCal').onclick = () => { stopEdit(); if (!backToList()) { state.ui.entryDate = null; render(); } };
  if (g('eCancel')) g('eCancel').onclick = () => { stopEdit(); if (!backToList()) render(); };
  // 내용을 바꿨을 때만 카테고리를 다시 짐작한다 (고른 카테고리를 덮어쓰지 않게)
  let lastName = g('eName').value;
  g('eName').addEventListener('blur', () => {
    const name = g('eName').value;
    if (name !== lastName && g('eType').value === 'expense' && name) g('eCat').value = M.guessCategory(name);
    lastName = name;
    keep();
  });
  g('eType').addEventListener('change', () => { g('eCat').disabled = g('eType').value !== 'expense'; });
  const saveOne = () => {
    const amtRaw = Math.abs(Number(g('eAmt').value));
    if (!g('eName').value.trim() || !amtRaw) { toast('내용과 금액을 넣어주세요.'); return false; }
    const type = g('eType').value;
    // 수입은 +, 나머지는 −. 고칠 때 종류가 그대로면 원래 부호를 따른다 (환불은 +로 남게)
    const sign = editing && editing.type === type ? Math.sign(editing.amount) || -1 : type === 'income' ? 1 : -1;
    const amount = sign * amtRaw;
    let categoryId = type === 'expense' ? g('eCat').value : null;
    const changed = !editing || editing.amount !== amount || editing.categoryId !== categoryId;
    if (changed && type === 'expense' && -amount >= BIG_SPEND && M.majorOf(categoryId) === '변동비'
      && confirm(ONCE_QUESTION)) categoryId = 'once_big';
    const row = {
      date: g('eDate').value, time: g('eTime').value, merchant: g('eName').value.trim(),
      amount, type, owner: g('eOwner').value, accountId: g('eAcct').value,
      categoryId, memo: g('eMemo').value.trim(),
    };
    if (editing) {
      editTransaction(editing.id, row);
      toast('고쳤습니다.');
      return true;
    }
    const { added, dup } = addTransactions([{ ...row, source: 'manual' }]);
    if (!added.length && dup.length) { toast('같은 거래가 이미 있습니다.'); return false; }
    toast('저장했습니다.');
    return true;
  };
  g('eSave').onclick = () => {
    const date = g('eDate').value;
    if (!saveOne()) return;
    if (editing) {
      stopEdit();
      if (backToList()) return;
      state.ui.entryDate = date;          // 고친 뒤에는 그날 기록을 다시 보여준다
    } else {
      clearDraft();
      state.ui.calMonth = date.slice(0, 7);
      state.ui.entryDate = null;          // 저장하면 달력으로 돌아간다
    }
    render();
  };
  // 환불: 원래 결제는 두고, 오늘 날짜로 + 금액 줄을 넣는다 (카드 명세서와 같은 방식)
  if (g('eRefund')) g('eRefund').onclick = () => {
    const v = prompt('환불받은 금액 (원)\n전액이면 그대로 확인을 누르세요.', String(-editing.amount));
    if (v == null) return;
    const amt = Math.abs(Number(String(v).replace(/[^\d.]/g, '')));
    if (!amt) { toast('금액을 넣어주세요.'); return; }
    const day = today();
    const { added } = addTransactions([{
      date: day, time: '', merchant: `${editing.merchant} 환불`, amount: amt, type: 'expense',
      owner: editing.owner, accountId: editing.accountId || '', categoryId: editing.categoryId,
      memo: `${Number(editing.date.slice(5, 7))}/${Number(editing.date.slice(8))} 결제 환불`, source: 'manual',
    }]);
    if (!added.length) { toast('같은 환불이 이미 있습니다.'); return; }
    stopEdit();
    toast(`${Number(day.slice(5, 7))}월 ${Number(day.slice(8))}일에 환불 ${M.won(amt)}을 넣었습니다.`);
    if (!backToList()) render();
  };
  if (g('eSaveMore')) g('eSaveMore').onclick = () => {
    if (!saveOne()) return;
    clearDraft();
    state.ui.entryDate = g('eDate').value;
    render();                              // 같은 날 입력 창을 비워서 다시 연다
    document.getElementById('eName')?.focus();
  };
  if (!editing) setTimeout(() => g('eName')?.focus(), 50);
}

/* ================= 파일 올리기 (월말 정리에서 사용) ================= */
function mountUpload(input, out, onDone) {
  input.onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    out.innerHTML = '<div class="card"><p class="muted">읽는 중…</p></div>';
    try {
      const parsed = await parseFile(file);
      const rec = reconcile(parsed);
      out.innerHTML = renderReconcile(parsed, rec);
      bindCardMapping(parsed, rec, out, onDone);
    } catch (err) {
      out.innerHTML = `<div class="card"><h2>읽지 못했습니다</h2><p class="neg">${esc(err.message)}</p></div>`;
    }
  };
}

/** 누구 것인지 추측: 등록된 계정 → 파일 이름의 사람 이름 → 카드 표기의 '가족' */
function guessOwner(parsed, card) {
  const acct = state.data.accounts.find((a) => a.id === card.accountId);
  if (acct?.owner) return acct.owner;
  const byName = state.data.users.find((u) => parsed.fileName.includes(u.name));
  if (byName) return byName.id;
  // 파일 이름에 '아내', '와이프' 같은 말이 있으면 두 번째 사용자로 본다
  if (/아내|와이프|집사람|처/.test(parsed.fileName) && state.data.users[1]) return state.data.users[1].id;
  if (/가족/.test(card.cardRaw)) {
    const other = state.data.users.find((u) => u.id !== state.data.users[0].id);
    if (other) return other.id;
  }
  return state.data.users[0].id;
}

/** 파일 이름·카드 표기에서 새 계정 이름을 추측한다 */
function guessAccountName(parsed, card) {
  const brand = (parsed.kind.match(/현대카드|신한카드|삼성카드/)
    || parsed.fileName.match(/신한|국민|우리|하나|농협|기업|카카오|토스|전북|삼성|현대|롯데|비씨/) || ['새 계좌'])[0];
  // 파일 이름에 사용자 이름이 있으면 같이 붙인다 (예: 신한은행_아내.xlsx)
  const person = state.data.users.find((u) => parsed.fileName.includes(u.name));
  const tail = (card.cardRaw.match(/(\d{3,4})\*?\s*$/) || [])[1] || '';
  return `${brand}${person ? `(${person.name})` : ''}${tail ? ` ${tail}` : ''}`.trim();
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
    // 1) 화면에서 고른 대로 카드 → 계정을 정한다 (새 계정이면 만든다)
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
    if (failed) { toast('새로 등록할 카드 이름을 넣어주세요.'); return; }

    // 2) 고른 카드·사용자를 반영한 뒤 중복을 다시 확인하고 넣는다 (카드를 바꾸면 중복 여부도 달라진다)
    parsed.rows.forEach((r) => {
      const m = mapping.get(r.cardRaw || '');
      if (m) { r.accountId = m.accountId; r.owner = m.owner; }
    });
    const again = reconcile(parsed);
    const { added } = addTransactions(again.fresh, { checked: true });
    const { dup } = again;
    // 기본(수기 모드)에서는 업로드가 자산·원금을 건드리지 않는다. 잔액·원금은 월말 정리에서 입력.
    const flowNotes = state.data.linkSuggest ? applyInvestFlows(added) : [];
    // 저축·투자로 보이는 출금을 자산에 연결할지 묻는 화면 (설정에서 켠 경우만. 기본은 월말에 잔액을 직접 입력)
    const sugg = state.data.linkSuggest ? suggestLinks(added) : [];
    if (flowNotes.length) touch();
    toast(`${added.length}건 추가했습니다.`);
    askBigSpend(added);
    onDone?.(added.length);
    out.innerHTML = `<div class="card"><h2>완료</h2>
      <p>${added.length}건을 가계부에 넣었습니다.${dup.length ? ` (중복 ${dup.length}건은 건너뜀)` : ''}</p>
      ${flowNotes.length ? `<div class="notice">자동으로 연결했습니다: ${flowNotes.map(esc).join(' · ')}</div>` : ''}
    </div>
    ${sugg.length ? renderLinkSuggestions(sugg) : ''}`;
    if (sugg.length) bindLinkSuggestions(sugg, out);
  };
}

/* ---------- 100만원 넘는 지출 확인 ---------- */
// 한 번에 100만원이 넘는 생활 소비는 가전·수리처럼 한 번뿐인 지출일 수 있다.
// '일회성 큰 지출'로 바꾸면 월 소비·평균에서 빠지고 대시보드에 따로 보인다.
const BIG_SPEND = 1000000;
const ONCE_QUESTION = "100만원이 넘는 지출이에요.\n가전·수리·여행처럼 한 번만 있는 지출이면 '일회성 큰 지출'로 둘까요?\n\n일회성은 월 소비와 평균에서 빠지고 대시보드에 따로 보입니다.";
const isBigSpend = (t) => t.type === 'expense' && !t.excluded && -t.amount >= BIG_SPEND
  && M.majorOf(t.categoryId) === '변동비';

/** 새로 넣은 거래 중 100만원 넘는 생활 소비를 일회성으로 바꿀지 창을 띄워 묻는다 */
function askBigSpend(list) {
  const big = list.filter(isBigSpend);
  if (!big.length) return;
  const box = document.createElement('div');
  box.className = 'modal-backdrop';
  box.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="bigTitle">
    <h2 id="bigTitle">100만원 넘는 지출이 ${big.length}건 있어요</h2>
    <p class="muted">가전·수리·여행처럼 한 번만 있는 지출이면 체크하세요. '일회성 큰 지출'로 바뀌어
      월 소비와 평균에서 빠지고, 대시보드에 따로 보입니다.</p>
    <div class="modal-list">${big.map((t, i) => `<label class="modal-row">
      <input type="checkbox" data-big="${i}">
      <span class="modal-main">${esc(t.merchant)}
        <small>${t.date.slice(5).replace('-', '/')} · ${esc(M.categoryName(t.categoryId))}</small></span>
      <b class="num">${M.won(-t.amount)}</b></label>`).join('')}</div>
    <div class="btn-row">
      <button class="btn btn-primary" type="button" data-act="apply">체크한 것 일회성으로</button>
      <button class="btn" type="button" data-act="skip">그대로 두기</button>
    </div></div>`;
  document.body.appendChild(box);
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
    if (n) { touch(); toast(`${n}건을 일회성 큰 지출로 바꿨습니다.`); }
  };
}

/* ---------- 저축·투자 연결 확인 ---------- */
function renderLinkSuggestions(sugg) {
  const assets = state.data.otherAssets || [];
  const pick = (s2) => {
    if (!s2.asset) return '';
    const re = new RegExp(s2.asset);
    return assets.find((a) => re.test(a.name))?.name || '';
  };
  return `<div class="card">
    <div class="card-head"><h2>저축·투자로 보이는 돈</h2><span class="muted">${sugg.length}건</span></div>
    <p class="muted">연금저축·청약처럼 자산으로 가는 돈이면 대상을 고르세요. 그 자산의 원금과 금액이 늘어납니다.
      <b>다음부터 자동</b>을 체크하면 같은 적요는 다음 달부터 미리 골라둡니다.</p>
    <div class="table-wrap"><table>
      <thead><tr><th>날짜</th><th>적요</th><th class="num">금액</th><th>어디로</th><th>다음부터 자동</th></tr></thead>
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
        <td style="text-align:center"><input type="checkbox" data-remember ${s2.ruleId ? 'disabled title="이미 자동으로 골라지는 항목"' : ''}></td>
      </tr>`;
  }).join('')}</tbody></table></div>
    <div class="btn-row" style="margin-top:10px"><button class="btn btn-primary" id="linkApply">반영하기</button>
      <span class="muted" style="align-self:center">평가금액은 월말 정리에서 실제 값으로 고치면 됩니다</span></div>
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
    btn.closest('.card').innerHTML = `<h2>반영했습니다</h2>
      <p>${notes.length ? notes.map(esc).join(' · ') : '연결한 항목이 없습니다.'}</p>`;
    toast(notes.length ? `자산에 반영했습니다: ${notes.join(', ')}` : '연결하지 않았습니다.');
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
      <div class="tile"><div class="label">새로 추가할 거래</div><div class="value">${rec.fresh.length}건</div>
        <div class="sub">소비 ${M.won(rec.fresh.filter((r) => r.type === 'expense').reduce((s, r) => s + -r.amount, 0))}${(() => {
    const other = rec.fresh.filter((r) => r.type !== 'expense').length;
    return other ? ` · 이체·투자·수입 ${other}건` : '';
  })()}</div></div>
      <div class="tile"><div class="label">이미 있는 거래</div><div class="value">${rec.dup.length}건</div><div class="sub">건너뜁니다</div></div>
      <div class="tile"><div class="label">금액이 다른 건</div><div class="value ${rec.mismatched.length ? 'neg' : ''}">${rec.mismatched.length}건</div><div class="sub">확인 필요</div></div>
      <div class="tile"><div class="label">앱에만 있는 거래</div><div class="value ${rec.onlyInApp.length ? 'neg' : ''}">${rec.onlyInApp.length}건</div><div class="sub">직접 입력했거나 파일에 없음</div></div>
    </div>
  </div>

  <div class="card">
    <div class="card-head"><h2>이 파일은 누구 것인가요?</h2>
      <span class="muted">파일에 적힌 카드·계좌 번호로 자동으로 찾습니다</span></div>
    <div class="table-wrap"><table>
      <thead><tr><th>파일 속 표기</th><th class="num">건수</th><th class="num">금액</th><th>넣을 곳</th><th>사용자</th></tr></thead>
      <tbody>
      ${parsed.cards.map((c, i) => `
        <tr data-card="${i}">
          <td>${esc(c.cardRaw || '(번호 없음)')}</td>
          <td class="num">${c.count}건</td>
          <td class="num">${M.won(c.amount)}</td>
          <td><select data-role="acct">
            ${state.data.accounts.map((a) => `<option value="${a.id}" ${a.id === c.accountId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}
            <option value="__new__" ${c.accountId ? '' : 'selected'}>+ 새 카드·계좌로 등록</option>
          </select>
          <input data-role="newname" placeholder="예: 신한카드(아내)" style="display:${c.accountId ? 'none' : 'block'};margin-top:6px"
            value="${esc(c.accountId ? '' : guessAccountName(parsed, c))}"></td>
          <td><select data-role="owner">
            ${state.data.users.map((u) => `<option value="${u.id}" ${u.id === guessOwner(parsed, c) ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}
          </select></td>
        </tr>`).join('')}
      </tbody></table></div>
    <p class="muted" style="margin-top:8px">새로 등록하면 다음부터는 이 카드가 자동으로 그 사람 것으로 들어갑니다.</p>
    ${rec.note ? `<div class="notice" style="margin-top:12px">${esc(rec.note)}</div>` : ''}
    <div class="btn-row" style="margin-top:12px">
      <button class="btn btn-primary" id="impAdd" ${rec.fresh.length ? '' : 'disabled'}>${rec.fresh.length}건 가계부에 넣기</button>
    </div>
  </div>

  ${rec.mismatched.length ? `<div class="card"><h2>금액이 다릅니다 — 확인하세요</h2>
    ${tbl(rec.mismatched.map((m) => `<tr><td>${m.app.date.slice(5)}</td><td>${esc(m.app.merchant)}</td>
      <td class="num">${(m.appRows || [m.app]).map((r) => M.won(-r.amount)).join(', ')}</td>
      <td class="num">${(m.fileRows || [m.file]).map((r) => M.won(-r.amount)).join(', ')}</td></tr>`).join(''),
  ['날짜', '내용', '앱', '파일'])}</div>` : ''}

  ${rec.onlyInApp.length ? `<div class="card"><h2>파일에는 없고 앱에만 있는 거래</h2>
    <p class="muted">직접 입력한 거래라면 정상입니다. 아니라면 취소된 건일 수 있습니다.</p>
    ${tbl(rec.onlyInApp.slice(0, 40).map((t) => `<tr><td>${t.date.slice(5)}</td><td>${esc(t.merchant)}</td>
      <td class="num">${M.won(-t.amount)}</td><td>${esc(t.source || '')}</td></tr>`).join(''), ['날짜', '내용', '금액', '출처'])}</div>` : ''}

  ${rec.skipped.length ? `<div class="card"><h2>넣지 않은 것 (취소·법인카드)</h2>
    ${tbl(rec.skipped.slice(0, 20).map((s) => `<tr><td>${s.date.slice(5)}</td><td>${esc(s.merchant)}</td>
      <td class="num">${M.won(s.amount)}</td><td>${esc(s.reason)}</td></tr>`).join(''), ['날짜', '내용', '금액', '사유'])}</div>` : ''}

  ${rec.fresh.length ? `<div class="card"><h2>새로 들어갈 거래 미리보기</h2>
    ${tbl(rec.fresh.slice(0, 30).map((r) => `<tr><td>${r.date.slice(5)}</td><td>${esc(r.merchant)}</td>
      <td class="num">${M.won(-r.amount)}</td><td>${esc(M.categoryName(r.categoryId))}</td></tr>`).join(''),
  ['날짜', '내용', '금액', '카테고리'])}</div>` : ''}`;
}


/* ================= 월말 정리 ================= */
/** 863500000 → "8억 6,350만원" */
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

/** 이름의 "(7,242.31 USD)"에서 달러를 꺼낸다 (예전 기록 호환) */
function usdOf(h) {
  const m = (h.name || '').match(/([\d,.]+)\s*USD/);
  return m ? Number(m[1].replace(/,/g, '')) : null;
}

/** 은행이 적용한 환율(원화÷달러)과 내 평균 매입 환율(넣은 원화÷달러) */
function fxRateText(usd, krw, principal) {
  if (!usd || !krw) return '달러와 원화 잔액을 은행 앱에서 보고 적으세요';
  const bank = krw / usd;
  let txt = `은행 환산 환율 ${bank.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}원`;
  if (principal) {
    const avg = principal / usd;
    const diff = krw - principal;
    txt += ` · 내 평균 매입 환율 ${avg.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}원`
      + ` · 환차 ${diff >= 0 ? '+' : ''}${Math.round(diff).toLocaleString('ko-KR')}원`;
  }
  return txt;
}

export function monthlyView() {
  const month = state.ui.chkMonth || today().slice(0, 7);
  state.ui.chkMonth = month;
  const items = M.checklist();
  const st = M.monthStatus(month);
  // '있을 때만' 항목은 한 경우에만 센다
  const counted = items.filter((it) => !it.optional || st[it.id]?.done);
  const done = counted.filter((it) => st[it.id]?.done).length;
  const [y, m] = month.split('-').map(Number);
  const folder = `자료/${y}.${String(m).padStart(2, '0')}`;
  const ed = editable();

  const itemHtml = (it) => {
    const s2 = st[it.id] || {};
    const head = `<div class="chk-head">
        <label class="chk-box"><input type="checkbox" data-chk="${it.id}" ${s2.done ? 'checked' : ''}>
          <b>${esc(it.name)}</b>${it.optional ? ' <span class="muted">(있을 때만)</span>' : ''}</label>
        <span class="muted">${s2.done ? `완료 ${esc((s2.at || '').slice(5, 10).replace('-', '/'))}${s2.note ? ` · ${esc(s2.note)}` : ''}` : esc(it.hint || '')}</span>
        ${ed ? `<button class="btn btn-quiet" data-delitem="${it.id}" title="항목 지우기">✕</button>` : ''}
      </div>
      ${it.get ? `<div class="chk-get">받아 둘 것: ${esc(it.get)}</div>` : ''}`;
    let body = '';
    if (it.kind === 'upload') {
      body = `<div class="btn-row"><label class="btn" style="display:inline-block">파일 올리기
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
        <div class="muted" data-assetpreview="${it.id}">${last ? `지금 기록: ${koWon(last)}` : '아직 기록이 없습니다'}</div>
        ${it.withPrincipal ? `<div class="muted" style="margin:10px 0 4px">원금 (넣은 돈 합계)</div>
        <div class="asset-row">
          <input type="number" inputmode="numeric" data-assetprin="${it.id}" placeholder="${lastP ? Math.round(lastP / 10000) : '예: 4466'}">
          <select data-prinunit="${it.id}"><option value="10000" selected>만원</option><option value="1">원</option></select>
          <button class="btn btn-primary" data-assetsave="${it.id}">저장</button>
        </div>
        <div class="muted" data-prinpreview="${it.id}">${lastP ? `지금 기록: ${koWon(lastP)}${last ? ` · 손익 ${M.won(last - lastP, { sign: true })}` : ''}` : ''}</div>` : ''}
        ${last ? `<button class="btn btn-quiet" data-assetsame="${it.id}" style="padding-left:0">지난 값과 같음 (${koWon(last)})</button>` : ''}
        ${it.alsoUpload ? `<details class="more" style="margin-top:6px"><summary class="muted">거래내역 파일도 올리기 (선택)</summary>
          <div class="btn-row" style="margin-top:8px"><label class="btn" style="display:inline-block">파일 올리기
            <input type="file" data-upload="${it.id}" accept=".xls,.xlsx,.csv,.pdf" hidden></label></div>
          <div id="upOut_${it.id}"></div></details>` : ''}`;
    } else if (it.kind === 'holdings') {
      const hs = (state.data.investment?.holdings || []).filter((h) => (h.group || 'jeonbuk') === (it.group || 'jeonbuk'));
      const fxInfo = M.investSummary().fx;
      body = hs.length ? `<div class="table-wrap"><table><tbody>${hs.map((h) => (h.kind === 'fx' ? `<tr>
          <td colspan="2" style="white-space:normal">
            <div>${esc(h.name.replace(/\s*\([\d,.]+\s*USD\)/, ''))}</div>
            <div class="fx-grid">
              <label class="fx-field"><span>달러 잔액</span>
                <input type="number" inputmode="decimal" step="0.01" data-fxusd="${esc(h.name)}" value="${h.usd ?? usdOf(h) ?? ''}" placeholder="7242.31"></label>
              <label class="fx-field"><span>원화 환산 잔액</span>
                <input type="number" inputmode="numeric" data-fxkrw-in="${esc(h.name)}" value="${h.value || ''}" placeholder="10016114"></label>
            </div>
            <div class="muted" data-fxinfo="${esc(h.name)}" data-fxprin="${fxInfo?.principal || 0}">${fxRateText(h.usd ?? usdOf(h), h.value, fxInfo?.principal)}</div>
            <input type="hidden" data-hold="${it.id}" data-hname="${esc(h.name)}" value="${h.value}"></td>
        </tr>` : `<tr>
          <td style="white-space:normal">${esc(h.name)}</td>
          <td class="num"><input type="number" inputmode="numeric" data-hold="${it.id}" data-hname="${esc(h.name)}" value="${h.value}" style="min-width:120px;text-align:right"></td>
        </tr>`)).join('')}</tbody></table></div>
        <div class="muted" style="margin:12px 0 4px">이번 달 이 계좌에 <b>밖에서 넣은 돈 / 밖으로 뺀 돈</b> (없으면 비워두세요)</div>
        <div class="row-2">
          <label class="field">넣은 돈 (만원)<input type="number" inputmode="numeric" data-flowin="${it.id}" placeholder="예: 500"></label>
          <label class="field">뺀 돈 (만원)<input type="number" inputmode="numeric" data-flowout="${it.id}" placeholder="예: 0"></label>
        </div>
        <p class="muted" style="margin-top:0">펀드를 사고판 것, 외화예금으로 환전한 것은 넣지 마세요. 원금이 바뀌는 돈만 적습니다.</p>
        <div class="btn-row" style="margin-top:8px"><button class="btn btn-primary" data-holdsave="${it.id}">평가금액 저장</button></div>`
        : '<p class="muted">투자 탭에 등록된 자산이 없습니다.</p>';
      if (it.alsoUpload) {
        body += `<details class="more" style="margin-top:6px"><summary class="muted">거래내역 파일도 올리기 (엑셀·PDF, 선택)</summary>
          <div class="btn-row" style="margin-top:8px"><label class="btn" style="display:inline-block">파일 올리기
            <input type="file" data-upload="${it.id}" accept=".xls,.xlsx,.csv,.pdf" hidden></label></div>
          <div id="upOut_${it.id}"></div></details>`;
      }
    }
    return `<div class="card chk-item ${s2.done ? 'is-done' : ''}">${head}<div class="chk-body">${body}</div></div>`;
  };

  return `
  <div class="card">
    <div class="cal-head">
      <button class="btn btn-quiet" id="chkPrev" aria-label="이전 달">‹</button>
      <div class="cal-title"><b>${y}년 ${m}월 정리</b><span class="muted">${counted.length}개 중 ${done}개 완료</span></div>
      <button class="btn btn-quiet" id="chkNext" aria-label="다음 달">›</button>
    </div>
    <div class="progress"><i style="width:${counted.length ? (done / counted.length) * 100 : 0}%"></i></div>
    <div class="notice" style="margin-top:10px">아래 '받아 둘 것'을 받아 구글 드라이브 앱 폴더의 <b>${esc(folder)}</b> 폴더에 넣고
      Claude에게 "${m}월 자료 반영해줘"라고 하면 됩니다. 반영이 끝난 항목은 체크되고 옆에 '반영'이라고 적힙니다.</div>
    <p class="muted" style="margin-top:8px">앱에서 바로 해도 됩니다: 카드·통장은 파일을 올리면, 자산은 금액을 저장하면 체크됩니다. 이번 달은 건너뛸 거면 직접 체크하세요.</p>
  </div>
  ${items.map(itemHtml).join('')}
  ${ed ? `<div class="card"><h2>항목 추가</h2>
    <div class="row-2">
      <label class="field">이름<input id="newItemName" placeholder="예: 카카오뱅크"></label>
      <label class="field">방식<select id="newItemKind">
        <option value="upload">파일 올리기 (카드·통장)</option>
        <option value="asset">금액 직접 입력 (자산)</option></select></label>
    </div>
    <label class="field">안내 문구 (선택)<input id="newItemHint" placeholder="예: 앱에서 거래내역 엑셀 받기"></label>
    <div class="btn-row"><button class="btn" id="addItem">추가</button></div></div>` : ''}`;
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

  document.querySelectorAll('[data-chk]').forEach((cb) => {
    cb.onchange = () => {
      if (cb.checked) mark(cb.dataset.chk, '직접 체크');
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

  // 자산 금액 직접 입력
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
    toast(`${it.name}: ${koWon(value)} 저장했습니다.`);
    render();
  };
  // '만원'인 채로 원 단위 숫자를 넣으면 1만 배가 된다. 만원으로 100만(=100억) 이상이면 원 단위로 적은 것으로 본다.
  const toWon = (raw, unit) => {
    const n = Number(raw || 0);
    return Number(unit) === 10000 && n >= 1000000 ? Math.round(n) : Math.round(n * Number(unit));
  };
  const unitNote = (raw, unit) => (Number(unit) === 10000 && Number(raw || 0) >= 1000000 ? ' (원 단위로 적은 것으로 봤어요)' : '');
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
      // 평가금액과 원금의 단위는 함께 바뀐다 (한쪽만 '원'으로 바꿔서 원금이 1만 배가 되는 일을 막는다)
      unit.addEventListener('change', () => { pUnit.value = unit.value; show(); showP(); });
      pUnit.addEventListener('change', () => { unit.value = pUnit.value; show(); showP(); });
      pIn.addEventListener('input', showP);
      input.addEventListener('input', showP);
    }
    document.querySelector(`[data-assetsave="${id}"]`).onclick = () => {
      const v = calc();
      if (!v) { toast('평가금액을 넣어주세요.'); return; }
      saveAsset(id, v, calcP());
    };
  });
  document.querySelectorAll('[data-assetsame]').forEach((b) => {
    b.onclick = () => {
      const it = M.checklist().find((x) => x.id === b.dataset.assetsame);
      saveAsset(it.id, M.findAsset(it)?.value || 0);
    };
  });

  // 전북은행 등 투자 평가금액
  // 외화예금: 은행 앱의 달러·원화 잔액을 그대로 적으면 환율은 앱이 계산한다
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
          if (usd) { h.usd = usd; h.rate = Math.round((h.value / usd) * 100) / 100; }
          if (usd) h.name = h.name.replace(/\([\d,.]+\s*USD\)/, `(${usd.toLocaleString('en-US', { minimumFractionDigits: 2 })} USD)`);
        }
      });
      state.data.investment.valuationDate = today();
      // 이번 달 원금 변동 → 투자 원금 기록
      const it2 = M.checklist().find((x) => x.id === id);
      const group = it2?.group || 'jeonbuk';
      const inAmt = toWon(document.querySelector(`[data-flowin="${id}"]`)?.value, 10000);
      const outAmt = toWon(document.querySelector(`[data-flowout="${id}"]`)?.value, 10000);
      const flows = state.data.investment.flows ||= [];
      const memo = `${month} 월말 정리 입력`;
      // 같은 달에 다시 저장하면 앞에 적은 값을 바꾼다 (두 번 더해지지 않게)
      state.data.investment.flows = flows.filter((f) => !(f.memo === memo && f.group === group));
      if (inAmt) state.data.investment.flows.push({ date: today(), amount: inAmt, group, include: true, memo, note: '넣은 돈' });
      if (outAmt) state.data.investment.flows.push({ date: today(), amount: -outAmt, group, include: true, memo, note: '뺀 돈' });
      mark(id, inAmt || outAmt ? `평가금액 갱신 · 원금 ${inAmt - outAmt >= 0 ? '+' : ''}${M.manwon(inAmt - outAmt)}원` : '평가금액 갱신');
      toast('평가금액을 저장했습니다. 투자 탭에 바로 반영됩니다.');
      render();
    };
  });

  // 편집 모드: 항목 추가·삭제
  const addBtn = document.getElementById('addItem');
  if (addBtn) {
    addBtn.onclick = () => {
      const name = document.getElementById('newItemName').value.trim();
      if (!name) { toast('이름을 넣어주세요.'); return; }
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
      if (!confirm(`'${it.name}' 항목을 월말 정리에서 뺄까요? (데이터는 지워지지 않습니다)`)) return;
      state.data.checklist = list.filter((x) => x.id !== it.id);
      touch(); render();
    };
  });
}

/* ================= 투자 ================= */
/** 지금 보는 사람 몫의 기타 자산: [{ a(원래 항목), i(원래 순서), share, value, principal }] */
function myOtherAssets() {
  return (state.data.otherAssets || []).map((a, i) => {
    const share = M.shareOf(a);
    return { a, i, share, value: Math.round((Number(a.value) || 0) * share), principal: Math.round((Number(a.principal) || 0) * share) };
  }).filter((o) => o.share > 0);
}
const shareText = (share) => `공동 ${Math.round(share * 100)}%`;

/** 투자(전북·비트코인)와 기타 자산(아파트·연금 등)을 한 목록으로 모은다.
 *  위 요약 칸·그래프·표가 모두 이 목록을 써서, 자산을 추가하면 세 곳에 함께 나타난다 */
function assetSummary() {
  const s = M.investSummary();
  const withRate = (o) => ({ ...o, profit: o.value - o.principal, rate: o.principal > 0 ? (o.value - o.principal) / o.principal : null });
  const short = (name) => String(name || '').replace(/\s*\(.*?\)\s*/g, ' ').trim();   // 그래프 이름은 괄호를 뺀다
  const items = [];     // { label, chart(그래프 이름, 없으면 요약 칸에만), value, principal, profit, rate, noPrincipal }
  if (s.groups.jeonbuk) items.push({ label: M.groupLabel('jeonbuk'), ...s.groups.jeonbuk });
  if (s.fund) items.push({ label: '└ 펀드', chart: '펀드', ...s.fund });
  if (s.fx) items.push({ label: '└ 외화예금', chart: '외화예금', ...s.fx });
  Object.entries(s.groups).forEach(([k, g]) => {
    if (k === 'jeonbuk') return;
    const name = M.groupLabel(k);
    items.push({ label: name, chart: short(name), ...g });
  });
  // 기타 자산은 지금 보는 사람 몫만 (공동명의면 비율만큼)
  const others = myOtherAssets();
  others.forEach(({ a, share, value, principal }) => {
    // 원금을 모르면 손익을 셀 수 없으니 평가금액을 원금으로 본다 (전체 손익이 부풀지 않게)
    items.push({ label: a.name + (share < 1 ? ` (${shareText(share)})` : ''), chart: short(a.name),
      ...withRate({ value, principal: principal || value }), noPrincipal: !principal });
  });
  const total = withRate({
    value: s.total.value + others.reduce((t, o) => t + o.value, 0),
    principal: s.total.principal + others.reduce((t, o) => t + (o.principal || o.value), 0),
  });
  // 부동산(아파트 등)을 뺀 투자만의 손익 — 집값과 섞이지 않게 따로 본다
  const homes = others.filter((o) => otherKind(o.a.name) === '부동산');
  const invested = homes.length ? withRate({
    value: total.value - homes.reduce((t, o) => t + o.value, 0),
    principal: total.principal - homes.reduce((t, o) => t + (o.principal || o.value), 0),
  }) : null;
  return { s, items, total, invested };
}

/** 기타 자산의 구분 (이름으로 짐작) */
const otherKind = (name) => (/청약/.test(name) ? '청약' : /연금/.test(name) ? '연금'
  : /보험|변액/.test(name) ? '보험' : /아파트|부동산|주택|오피스텔|토지/.test(name) ? '부동산' : '기타');

export function invest() {
  const { items, total, invested } = assetSummary();
  const inv = state.data.investment;
  // 한눈에 '원금 대비 얼마 벌었나(잃었나)'가 보이게: 번 돈을 굵게, 원금은 그 아래
  const gain = (o) => `<div class="sub gain ${o.profit >= 0 ? 'pos' : 'neg'}"><span>${o.profit >= 0 ? '번 돈' : '잃은 돈'} ${M.won(o.profit, { sign: true })}</span>${
    o.rate && o.profit ? ` <span>(${o.rate > 0 ? '+' : ''}${M.pct(o.rate)})</span>` : ''}</div>`;
  const tile = (label, o, cls = '') => `<div class="tile ${cls}"><div class="label">${esc(label)}</div>
    <div class="value">${M.won(o.value)}</div>
    ${o.noPrincipal ? '<div class="sub muted">원금 기록 없음</div>'
    : o.principal > 0 ? `${gain(o)}<div class="sub">원금 ${M.manwon(o.principal)}원</div>`
    // 다 팔았으면 원금 대신 지금까지 넣은 돈 합계에 대한 누적 손익을 보여준다
    : o.soldOut ? `${gain(o)}<div class="sub">다 팔았음 · 넣은 돈 합계 ${M.manwon(o.inflow)}원</div>`
    : `<div class="sub gain ${o.profit >= 0 ? 'pos' : 'neg'}">팔고 남긴 돈 ${M.won(o.profit, { sign: true })}</div>`}</div>`;
  const who = state.ui.user === 'all' ? null : M.userName(state.ui.user);
  return `
  ${who ? `<div class="notice" style="margin-bottom:12px"><b>${esc(who)}</b> 몫만 보여줍니다. 공동명의는 비율만큼 나눠서 셉니다.
    ${M.hasUnownedAssets() ? '주인이 적혀 있지 않은 자산은 어느 사람 탭에서나 전부 보입니다.' : ''}</div>` : ''}
  <div class="grid assets" style="margin-bottom:14px">
    ${tile('전체 자산', total, 'wide')}
    ${invested ? tile('투자 자산 (부동산 제외)', invested, 'wide') : ''}
    ${items.map((o) => tile(o.label, o)).join('')}
  </div>

  <div class="card">
    <div class="card-head"><h2>투입 원금 대비 평가금액</h2><span class="muted">평가일 ${esc(inv.valuationDate || '-')}</span></div>
    <div class="chart-box"><canvas id="chartInvest"></canvas></div>
  </div>

  <div class="card">
    <div class="card-head"><h2>보유 자산 — 평가금액</h2>
      ${editable() ? `<div class="btn-row"><button class="btn" id="addOther">+ 자산 추가</button>
        <button class="btn btn-quiet" id="addHolding">+ 전북·비트코인 계좌에 추가</button></div>` : ''}</div>
    ${editable() ? '' : lockNote('평가금액')}
    <div class="table-wrap"><table class="sticky-first">
      <thead><tr><th>자산</th><th>구분</th><th>계좌·메모</th><th class="num">원금</th><th class="num">평가금액</th>
        <th class="num">${editable() ? '' : '손익'}</th></tr></thead>
      <tbody id="holdBody"></tbody></table></div>
    ${editable() ? `<p class="muted" style="margin-top:8px">전북·비트코인의 원금은 아래 '원금 입금·출금 내역'으로 계산합니다.
      그 밖의 자산은 여기 원금 칸에 적으세요. 매달 금액은 월말 정리에서 넣는 게 편합니다.</p>`
      : `<p class="muted" style="margin-top:8px">펀드별 원금은 은행 화면의 투자원금(지금 가진 펀드를 산 값)입니다.
      예전에 팔아서 번 돈을 다시 사는 데 쓴 것도 들어가 있어서, 펀드별 손익을 더하면 실제보다 더 잃은 것처럼 보입니다.
      실제로 넣은 돈 대비 손익은 위 '└ 펀드' 칸을 보세요.</p>`}
  </div>

  <details class="card fold" id="flowFold" ${state.ui.flowsOpen ? 'open' : ''}>
    <summary><h2>원금 입금·출금 내역</h2><span class="muted">${(inv.flows || []).filter((f) => M.groupShare(f.group)).length}건</span></summary>
    ${editable() ? '<div class="btn-row" style="margin-bottom:8px"><button class="btn" id="addFlow">+ 내역 추가</button></div>' : ''}
    <p class="muted">입금은 양수(+), 출금은 음수(−). '원금 반영'을 끄면 계좌 안에서 옮긴 돈으로 보고 원금에서 뺍니다.</p>
    <div class="table-wrap"><table>
      <thead><tr><th>날짜</th><th>내용</th><th>구분</th><th class="num">금액</th><th>원금 반영</th><th>메모</th>${editable() ? '<th></th>' : ''}</tr></thead>
      <tbody id="flowBody"></tbody></table></div>
  </details>`;
}

function mountInvest() {
  const inv = state.data.investment;
  // 원금 내역은 길어지므로 접어 두고, 펼친 상태는 기억한다 (편집하다 다시 그려도 그대로)
  const fold = document.getElementById('flowFold');
  if (fold) fold.ontoggle = () => { state.ui.flowsOpen = fold.open; saveUIState(); };
  const { s, items } = assetSummary();
  investChart(document.getElementById('chartInvest'), items.filter((o) => o.chart).map((o) => ({ ...o, name: o.chart })));

  const groupOpts = (sel) => Object.keys(M.GROUP_NAMES)
    .map((k) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(M.groupLabel(k))}</option>`).join('');
  const profitCell = (o) => (o && o.principal
    ? `<td class="num ${o.profit >= 0 ? 'pos' : 'neg'}">${M.won(o.profit, { sign: true })}${o.rate != null ? ` (${M.pct(o.rate)})` : ''}</td>`
    : '<td class="num muted">-</td>');
  // 전북·비트코인 보유: 원금은 묶음(펀드 전체·외화·비트코인) 단위로만 안다.
  // 펀드는 은행 화면의 투자원금(appPrincipal)이 있으면 펀드별로 보여준다.
  const holdingResult = (h) => {
    if (h.kind === 'fx') return s.fx;
    if (h.kind === 'fund' && h.appPrincipal) {
      const sh = M.groupShare(h.group);
      const principal = Math.round(Number(h.appPrincipal) * sh), value = Math.round((Number(h.value) || 0) * sh);
      return { principal, value, profit: value - principal, rate: (value - principal) / principal, bank: true };
    }
    const same = inv.holdings.filter((x) => (x.group || 'jeonbuk') === (h.group || 'jeonbuk'));
    return same.length === 1 ? s.groups[h.group || 'jeonbuk'] : null;
  };

  // 기타 자산의 주인 고르기: 한 사람 / 공동(반반) / 모름
  const ownerOpts = (a) => {
    const cur = a.shares ? 'joint' : a.owner || '';
    return [['', '주인 모름'], ...state.data.users.map((u) => [u.id, u.name]), ['joint', '공동 (반반)']]
      .map(([v, t]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(t)}</option>`).join('');
  };

  const draw = () => {
    const ed = editable();
    const others = state.data.otherAssets || [];
    document.getElementById('holdBody').innerHTML = inv.holdings.map((h, i) => {
      // 보기 모드에서는 지금 보는 사람 몫만 (고칠 때는 전부 보여야 고칠 수 있다)
      const sh = M.groupShare(h.group);
      if (!ed && !sh) return '';
      const r = holdingResult(h);
      return ed ? `<tr data-hold-i="${i}">
        <td><input data-f="name" value="${esc(h.name)}" style="min-width:170px"></td>
        <td><select data-f="group">${groupOpts(h.group)}</select></td>
        <td><input data-f="account" value="${esc(h.account || '')}" style="min-width:120px"></td>
        <td class="num muted">원금 내역</td>
        <td class="num"><input data-f="value" type="number" inputmode="numeric" value="${h.value}" style="min-width:120px;text-align:right"></td>
        <td><button class="btn btn-quiet" data-f="del">✕</button></td></tr>`
        : `<tr><td>${esc(h.name)}</td>
        <td>${esc(M.groupLabel(h.group || 'jeonbuk'))}</td><td>${esc(h.account || '')}</td>
        <td class="num">${r ? (r.soldOut ? `${M.won(r.inflow)}<div class="muted">넣은 돈 합계</div>`
          : `${M.won(r.principal)}${r.bank ? '<div class="muted">은행 투자원금</div>' : ''}`)
          : `<span class="muted">${h.kind === 'cash' ? '현금' : '-'}</span>`}</td>
        <td class="num">${M.won(Math.round((Number(h.value) || 0) * sh))}</td>${profitCell(r)}</tr>`;
    }).join('') + others.map((a, i) => {
      const sh = M.shareOf(a);
      if (!ed && !sh) return '';
      const k = ed ? 1 : sh;     // 고칠 때는 원래 금액, 볼 때는 그 사람 몫
      const o = { principal: Math.round((Number(a.principal) || 0) * k), value: Math.round((Number(a.value) || 0) * k) };
      o.profit = o.value - o.principal;
      o.rate = o.principal > 0 ? o.profit / o.principal : null;
      return ed ? `<tr data-other-i="${i}">
        <td><input data-f="name" value="${esc(a.name)}" style="min-width:170px"></td>
        <td><select data-f="owner">${ownerOpts(a)}</select><div class="muted">${otherKind(a.name)}</div></td>
        <td><input data-f="memo" value="${esc(a.memo || '')}" style="min-width:120px"></td>
        <td class="num"><input data-f="principal" type="number" inputmode="numeric" value="${o.principal}" style="min-width:120px;text-align:right"></td>
        <td class="num"><input data-f="value" type="number" inputmode="numeric" value="${o.value}" style="min-width:120px;text-align:right"></td>
        <td><button class="btn btn-quiet" data-f="del">✕</button></td></tr>`
        : `<tr><td>${esc(a.name)}</td><td>${otherKind(a.name)}${sh < 1 ? `<div class="muted">${shareText(sh)}</div>` : ''}</td>
        <td>${esc(a.memo || '')}${a.updatedAt ? ` <span class="muted">${esc(a.updatedAt.slice(5))}</span>` : ''}</td>
        <td class="num">${o.principal ? M.won(o.principal) : '<span class="muted">-</span>'}</td>
        <td class="num">${M.won(o.value)}</td>${profitCell(o)}</tr>`;
    }).join('');
    if (!ed) return;
    // 고치면 위 요약·그래프도 다시 계산하도록 탭을 다시 그린다
    document.querySelectorAll('#holdBody tr').forEach((tr) => {
      const isHold = tr.dataset.holdI !== undefined;
      const arr = isHold ? inv.holdings : state.data.otherAssets;
      const idx = Number(isHold ? tr.dataset.holdI : tr.dataset.otherI);
      const obj = arr[idx];
      tr.querySelectorAll('[data-f]').forEach((el) => {
        const f = el.dataset.f;
        if (f === 'del') {
          el.onclick = () => {
            if (!confirm(`'${obj.name}'을(를) 지울까요?`)) return;
            arr.splice(idx, 1);
            touch(); render();
          };
          return;
        }
        el.onchange = () => {
          if (f === 'owner') {
            delete obj.owner; delete obj.shares;
            if (el.value === 'joint') obj.shares = Object.fromEntries(state.data.users.map((u) => [u.id, 1 / state.data.users.length]));
            else if (el.value) obj.owner = el.value;
            touch(); render();
            return;
          }
          obj[f] = el.type === 'number' ? Number(el.value) || 0 : el.value;
          if (!isHold && f === 'value') obj.updatedAt = today();
          touch(); render();
        };
      });
    });
  };

  const drawFlow = () => {
    const ed = editable();
    const list = [...inv.flows].sort((a, b) => a.date.localeCompare(b.date));
    inv.flows = list;
    document.getElementById('flowBody').innerHTML = list.map((f, i) => (ed ? `
      <tr data-i="${i}">
        <td><input data-f="date" type="date" value="${esc(f.date)}"></td>
        <td><input data-f="memo" value="${esc(f.memo || '')}" style="min-width:150px"></td>
        <td><select data-f="group">${groupOpts(f.group)}</select></td>
        <td class="num"><input data-f="amount" type="number" inputmode="numeric" value="${f.amount}" style="min-width:120px;text-align:right"></td>
        <td><input data-f="include" type="checkbox" ${f.include !== false ? 'checked' : ''}></td>
        <td style="white-space:normal;max-width:220px"><span class="muted">${esc(f.note || '')}</span></td>
        <td><button class="btn btn-quiet" data-f="del">✕</button></td>
      </tr>` : !M.groupShare(f.group) ? '' : `
      <tr><td>${esc(f.date)}</td><td style="white-space:normal;min-width:150px">${esc(f.memo || '')}</td>
        <td>${esc(M.groupLabel(f.group || 'jeonbuk'))}</td>
        <td class="num ${f.amount < 0 ? 'neg' : ''}">${M.won(f.amount, { sign: true })}</td>
        <td>${f.include !== false ? '○' : '<span class="muted">제외</span>'}</td>
        <td style="white-space:normal;max-width:220px"><span class="muted">${esc(f.note || '')}</span></td></tr>`)).join('');
    if (!ed) return;
    document.querySelectorAll('#flowBody tr').forEach((tr) => {
      const obj = inv.flows[Number(tr.dataset.i)];
      tr.querySelectorAll('[data-f]').forEach((el) => {
        const f = el.dataset.f;
        if (f === 'del') {
          el.onclick = () => { if (confirm('이 줄을 지울까요?')) { inv.flows.splice(Number(tr.dataset.i), 1); touch(); render(); } };
        } else if (el.type === 'checkbox') {
          el.onchange = () => { obj[f] = el.checked; touch(); render(); };
        } else {
          el.onchange = () => { obj[f] = el.type === 'number' ? Number(el.value) : el.value; touch(); render(); };
        }
      });
    });
  };

  if (editable()) {
    document.getElementById('addOther').onclick = () => {
      state.data.otherAssets ||= [];
      state.data.otherAssets.push({ name: '새 자산', value: 0, principal: 0, memo: '', updatedAt: today() });
      touch(); render();
    };
    document.getElementById('addHolding').onclick = () => {
      inv.holdings.push({ name: '새 보유', account: '', group: 'jeonbuk', value: 0, kind: 'fund' });
      touch(); render();
    };
    document.getElementById('addFlow').onclick = () => {
      inv.flows.push({ date: today(), amount: 0, group: 'jeonbuk', include: true, memo: '직접 입력', note: '' });
      state.ui.flowsOpen = true;
      touch(); render();
    };
  }
  draw(); drawFlow();
}

/* ================= 증여 ================= */
// 신고서 숫자를 그대로 보여주고, 새 증여는 예상 세액을 계산해 '예상'으로 넣는다. 신고한 뒤 신고서 숫자로 고친다.
const nowStamp = () => new Date().toISOString().slice(0, 19);

// 신고서 PDF 확인 결과 (탭을 다시 그려도 남도록 여기에 둔다)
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

/** 신고서와 맞는 증여 내역 찾기: 증여일 → 받은 사람·준 사람 성(姓) → 금액 */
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
    const head = `<div class="card-head"><h2 style="font-size:15px">신고서 확인 · ${esc(r.date.replace(/-/g, '.'))}</h2>
      <span class="muted">${esc(r.filing ? `${r.filing} 신고` : '')}${r.docNo ? ` · ${esc(r.docNo)}` : ''} · ${esc(ck.fileName)}</span></div>`;
    if (!m.rec) {
      return `<div class="card" style="background:var(--surface-2)">${head}
        <p>${m.many ? '같은 날 비슷한 증여가 여러 건이라 어느 것인지 모르겠어요. 표에서 직접 고쳐 주세요.'
    : `앱에 이 증여가 없어요. 증여재산가액 ${M.won(r.amount)} · 낸 세금 ${M.won(r.paid)}`}</p>
        ${m.many ? '' : `<div class="btn-row"><button class="btn btn-primary" data-giftnew="${i}">새 증여로 넣기</button></div>`}</div>`;
    }
    const g = m.rec;
    const diffs = GIFT_FIELDS.filter(([, a, b]) => r[b] != null && !sameGiftValue(g[a], r[b], a));
    return `<div class="card" style="background:var(--surface-2)">${head}
      <p class="muted">${esc(M.userName(g.receiver))} ← ${esc(g.giver)} (${esc(g.relation)}) ${g.status === '예상' ? '<span class="badge">예상</span>' : ''} 과 비교</p>
      <div class="table-wrap"><table><thead><tr><th>항목</th><th class="num">앱</th><th class="num">신고서</th><th></th></tr></thead>
      <tbody>${GIFT_FIELDS.filter(([, , b]) => r[b] != null).map(([label, a, b]) => {
    const ok = sameGiftValue(g[a], r[b], a);
    const fmt = (v) => (a === 'rate' ? esc(v || '-') : M.won(Number(v) || 0));
    return `<tr><td>${label}</td><td class="num">${fmt(g[a])}</td><td class="num">${fmt(r[b])}</td>
          <td>${ok ? '<span class="pos">✓</span>' : '<span class="neg">다름</span>'}</td></tr>`;
  }).join('')}</tbody></table></div>
      ${diffs.length || g.status === '예상'
    ? `<div class="btn-row" style="margin-top:10px"><button class="btn btn-primary" data-giftapply="${i}">신고서 숫자로 고치기${diffs.length ? ` (${diffs.length}칸)` : ''}</button></div>`
    : '<p class="pos" style="margin-top:8px">모두 신고서와 같아요 ✓</p>'}</div>`;
  }).join('');
}

/** 신고서 숫자를 증여 내역에 넣는다 (상태는 '신고'로) */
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
  const ed = editable();
  const uname = (id) => M.userName(id);
  const groupName = (o) => `${esc(uname(o.receiver))} ← ${esc(o.givers.join('·'))}${o.key.endsWith('|부모') && o.givers.length ? ' <span class="muted">(부모 합산)</span>' : ''}`;
  const pctText = (r) => `${Math.round(r * 100)}%`;
  const room = (o) => (o.bracket.room == null ? '-' : M.won(o.bracket.room));
  const dedCell = (used, limit) => (used >= limit ? '<span class="neg">다 씀</span>'
    : `${M.manwon(limit - used)}원 남음 <span class="muted">(${M.manwon(used)}원 씀)</span>`);
  const rows = M.giftList().filter((g) => who === 'all' || g.receiver === who);
  // 준 사람 필터 (받은 사람은 위쪽 통합·사용자 버튼). 세금 현황의 부모 합산 줄은 나눠 계산할 수 없어서
  // 그 사람이 들어 있는 줄을 통째로 보여주고, 공제는 받은 사람 기준 그대로 둔다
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
  // 10년 합산에서 빠지는 날. 1년 안이면 표시 — 그 뒤 같은 사람에게 받으면 기납부세액을 다시 계산해야 한다
  const todayIso = new Date().toISOString().slice(0, 10);
  const dropCell = (g) => {
    const d = M.giftDropDate(g);
    const left = Math.round((new Date(d) - new Date(todayIso)) / 86400000);
    return `<td style="white-space:nowrap">${esc(d.replace(/-/g, '.'))}${left < 0 ? ' <span class="badge">합산 끝</span>'
      : left <= 365 ? ' <span class="badge">1년 안에 빠짐</span>' : ''}</td>`;
  };
  // 가족 차용 (대출 목록에서 family 표시)
  const fl = M.familyLoans().filter((l) => who === 'all' || l.owner === who);
  const dday = (n) => (n == null ? '' : n >= 0 ? `D-${n}` : `${-n}일 지남`);
  const ymd = (d) => (d ? esc(d.replace(/-/g, '.')) : '-');
  const loanCard = `<div class="card">
    <div class="card-head"><h2>가족 차용</h2>${ed ? '<button class="btn" id="addFamLoan">+ 가족 차용 추가</button>' : '<span class="muted">증여로 보지 않게 관리 · 대출 탭과 같은 기록</span>'}</div>
    ${fl.length ? `<div class="table-wrap"><table>
      <thead><tr><th>빌린 사람 ← 빌려준 사람</th><th class="num">금액</th><th class="num">이자율</th><th>빌린 날 ~ 만기</th>
        <th>차용증 확정일자</th><th>갱신 예정</th><th class="num">1년 이자 혜택</th><th>증여세</th>${ed ? '<th>메모</th>' : ''}</tr></thead>
      <tbody>${fl.map((l) => {
    const info = M.familyLoanInfo(l);
    const i = state.data.loans.indexOf(l);
    return ed ? `<tr data-famloan="${i}">
        <td>${esc(uname(l.owner))} ← <input data-f="lender" value="${esc(l.lender || '')}" placeholder="이름" style="width:80px">
          <select data-f="lenderRelation">${M.GIFT_RELATIONS.map((r) => `<option ${r === l.lenderRelation ? 'selected' : ''}>${r}</option>`).join('')}</select></td>
        <td class="num"><input data-f="balance" data-num type="number" value="${l.balance || 0}" style="min-width:120px;text-align:right"></td>
        <td class="num"><input data-f="rate" data-num type="number" step="0.01" value="${l.rate || 0}" style="width:70px;text-align:right"></td>
        <td><input data-f="startDate" type="date" value="${esc(l.startDate || '')}"> ~ <input data-f="endDate" type="date" value="${esc(l.endDate || '')}"></td>
        <td><input data-f="confirmedDate" type="date" value="${esc(l.confirmedDate || '')}"></td>
        <td><input data-f="renewPlan" type="date" value="${esc(l.renewPlan || '')}"></td>
        <td class="num">${M.won(info.benefit)}</td>
        <td>${info.taxable ? '<span class="neg">대상</span>' : '<span class="pos">없음</span>'}</td>
        <td><input data-f="memo" value="${esc(l.memo || '')}" style="min-width:160px"></td></tr>`
      : `<tr>
        <td>${esc(uname(l.owner))} ← ${esc(l.lender || '-')} <span class="muted">(${esc(l.lenderRelation || '')})</span></td>
        <td class="num">${M.won(l.balance)}</td><td class="num">${Number(l.rate) || 0}%</td>
        <td>${ymd(l.startDate)} ~ ${ymd(l.endDate)} <span class="muted">${dday(info.toEnd)}</span></td>
        <td>${ymd(l.confirmedDate)}</td>
        <td>${ymd(l.renewPlan)} ${l.renewPlan ? `<span class="badge">${dday(info.toRenew)}</span>` : ''}</td>
        <td class="num">${M.won(info.benefit)}</td>
        <td>${info.taxable ? '<span class="neg">1천만원 넘음 — 증여로 볼 수 있어요</span>'
    : `<span class="pos">없음</span> <span class="muted">(한도 ${info.limit ? M.won(info.limit) : '-'})</span>`}</td></tr>`;
  }).join('')}</tbody></table></div>` : '<p class="muted">가족에게 빌린 돈이 있으면 편집 → + 가족 차용 추가로 넣으세요. 대출 탭과 순자산에도 같이 반영됩니다.</p>'}
    <p class="muted" style="margin-top:8px">1년 이자 혜택 = 빌린 돈 × (법정 적정이자율 4.6% − 실제 이자율). 이 금액이 1년에 1천만원 이상이면 그만큼을 증여로 봅니다.
      한도는 무이자로 빌려도 증여세가 없는 금액입니다. 갱신만 반복하고 갚은 기록이 없으면 차용이 아니라 증여로 볼 수 있으니,
      원금 일부라도 계좌이체로 갚은 기록을 남기고 갱신할 때 차용증 확정일자를 다시 받아 두세요. 참고용이며 세무사 확인을 권합니다.</p>
  </div>`;

  const empty = !st.count ? `<div class="card"><h2>아직 증여 내역이 없습니다</h2>
    <p class="muted">위쪽 <b>편집</b>을 누르고 <b>+ 증여 추가</b>로 넣거나, 증여 파일(.json)을 불러오세요.</p></div>` : '';

  return `
  ${empty}
  ${st.count ? `<div class="filters">
    <label class="field">준 사람
      <select id="giftGiver"><option value="all">전체</option>
        ${givers.map((n) => `<option value="${esc(n)}" ${n === giver ? 'selected' : ''}>${esc(n)} (${esc(relOf(n))})</option>`).join('')}
      </select></label>
    <div class="muted" style="flex:2 1 260px">받은 사람은 위쪽 통합·사용자 버튼으로 고릅니다. 공제는 준 사람과 상관없이 받은 사람 기준이에요.</div>
  </div>
  <div class="grid" style="margin-bottom:14px">
    <div class="tile"><div class="label">받은 증여 합계${giver === 'all' ? '' : ` · ${esc(giver)}`}</div><div class="value">${M.won(tot.total)}</div>
      <div class="sub">${tot.count}건</div></div>
    <div class="tile"><div class="label">낸 증여세 합계</div><div class="value">${M.won(tot.paid)}</div>
      <div class="sub">평균 실효세율 ${M.pct(tot.rate)}</div></div>
    ${byRecv.length > 1 ? byRecv.map((r) => `<div class="tile"><div class="label">${esc(uname(r.id))}</div>
      <div class="value">${M.won(r.total)}</div><div class="sub">세금 ${M.won(r.paid)} · ${r.count}건 · ${M.pct(r.rate)}</div></div>`).join('') : ''}
  </div>

  <div class="card">
    <div class="card-head"><h2>지금 세금 현황</h2><span class="muted">${new Date().toISOString().slice(0, 10)} 기준 · 10년 합산</span></div>
    <div class="table-wrap"><table>
      <thead><tr><th>받은 사람 ← 준 사람</th><th class="num">10년 합산 증여</th><th class="num">지금 과세표준</th>
        <th class="num">다음 증여 세율</th><th class="num">이 세율로 더 받을 수 있는 돈</th><th class="num">다음 신고 기납부세액</th><th>다음 합산 제외</th></tr></thead>
      <tbody>${groups.map((o) => `<tr>
        <td style="white-space:normal;min-width:160px">${groupName(o)}${o.estimated ? ' <span class="badge">예상 포함</span>' : ''}</td>
        <td class="num">${M.won(o.window)}</td>
        <td class="num">${M.won(o.base)}</td>
        <td class="num">${pctText(o.bracket.rate)}</td>
        <td class="num">${room(o)}</td>
        <td class="num">${M.won(o.prevTax)}</td>
        <td>${o.nextDrop ? `${esc(o.nextDrop.date.replace(/-/g, '.'))} <span class="muted">${M.manwon(o.nextDrop.amount)}원</span>` : '-'}</td></tr>
        ${o.changedWindow ? `<tr><td colspan="7" class="muted" style="white-space:normal">↳ 마지막 신고 뒤로 10년이 지나 합산에서 빠진 증여가 있어요. 다음 신고 때 과세표준이 달라질 수 있으니 세무사와 확인하세요.</td></tr>` : ''}`).join('')}
      </tbody></table></div>
    <p class="muted" style="margin-top:8px">다음 증여 세율 = 지금 과세표준 위에 더 받을 때 붙는 세율. 더 받을 수 있는 돈 = 그 세율 구간의 끝(예: 과세표준 5억)까지 남은 금액이고, 넘는 부분에는 다음 세율이 붙습니다.</p>
  </div>

  <div class="card">
    <div class="card-head"><h2>공제 현황</h2><span class="muted">받은 사람 기준</span></div>
    <div class="table-wrap"><table>
      <thead><tr><th>받은 사람</th><th>부모(직계) · 10년 5천만</th><th>혼인·출산 · 평생 1억</th><th>기타친족 · 10년 1천만</th></tr></thead>
      <tbody>${st.receivers.map((r) => `<tr><td>${esc(uname(r.id))}</td>
        <td>${dedCell(r.direct, M.GIFT_RULES.limits.direct)}</td>
        <td>${dedCell(r.birth, M.GIFT_RULES.limits.birth)}</td>
        <td>${dedCell(r.other, M.GIFT_RULES.limits.other)}</td></tr>`).join('')}</tbody></table></div>
    <p class="muted" style="margin-top:8px">공제를 다 쓰면 앞으로 받는 돈은 그대로 과세표준에 더해집니다. 미성년자는 부모 공제가 2천만원입니다.</p>
  </div>` : ''}

  ${loanCard}

  ${ed ? `<div class="card" id="giftAdd">
    <div class="card-head"><h2>+ 증여 추가</h2><span class="muted">예상 세액으로 넣고, 신고한 뒤 신고서 숫자로 고칩니다</span></div>
    <div class="row-2">
      <label class="field">증여일<input type="date" id="gDate" value="${today()}"></label>
      <label class="field">받은 사람<select id="gRecv">${state.data.users.map((u) => `<option value="${u.id}" ${u.id === who ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
      <label class="field">준 사람<input id="gGiver" placeholder="이름"></label>
      <label class="field">관계 (받은 사람 쪽에서)<select id="gRel">${M.GIFT_RELATIONS.map((r) => `<option>${r}</option>`).join('')}</select></label>
      <label class="field">유형<input id="gType" value="현금"></label>
      <label class="field">증여재산가액 (원)<input id="gAmt" type="number" inputmode="numeric" placeholder="예: 100000000"></label>
    </div>
    <div class="notice" id="gEst" style="margin-top:10px">금액을 넣으면 예상 세액이 나옵니다.</div>
    <div class="btn-row" style="margin-top:10px"><button class="btn btn-primary" id="gSave">예상으로 추가</button></div>
  </div>` : ''}

  <details class="card fold" id="giftFold" ${state.ui.giftsOpen === false ? '' : 'open'}>
    <summary><h2>증여 내역</h2><span class="muted">${shown.length}건</span></summary>
    <div class="btn-row" style="margin-bottom:8px">
      <label class="btn">신고서 PDF로 확인<input type="file" id="giftPdf" accept=".pdf,application/pdf" multiple hidden></label>
      <label class="btn btn-quiet">증여 파일 불러오기 (.json)<input type="file" id="giftFile" accept=".json,application/json" hidden></label>
    </div>
    <div id="giftCheck">${renderGiftChecks()}</div>
    ${ed ? '' : lockNote('증여 내역')}
    <div class="table-wrap"><table>
      <thead><tr><th>증여일</th><th>합산 제외</th><th>받은 사람</th><th>준 사람</th><th>유형</th><th class="num">증여재산가액</th>
        <th class="num">과세표준</th><th class="num">산출세액</th><th class="num">낸 세금</th><th>상태</th><th>메모</th>${ed ? '<th></th>' : ''}</tr></thead>
      <tbody>${shown.map((g) => (ed ? `<tr data-gift="${esc(g.id)}">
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
        <td><button class="btn btn-quiet" data-f="del">✕</button></td></tr>`
    : `<tr><td>${esc(g.date.replace(/-/g, '.'))}</td>${dropCell(g)}<td>${esc(uname(g.receiver))}</td>
        <td>${esc(g.giver)} <span class="muted">(${esc(g.relation)})</span></td><td style="white-space:normal">${esc(g.type || '')}</td>
        <td class="num">${M.won(g.amount)}</td><td class="num">${M.won(g.base)}</td><td class="num">${M.won(g.calcTax)}</td>
        <td class="num">${M.won(g.paid)}</td>
        <td>${g.status === '예상' ? '<span class="badge">예상</span>' : '신고'}</td>
        <td style="white-space:normal;min-width:160px"><span class="muted">${esc(g.note || '')}</span></td></tr>`)).join('')}
      </tbody></table></div>
  </details>

  <p class="muted">합산 제외 = 증여일로부터 10년이 지나 합산에서 빠지는 날. 그 뒤 같은 사람(부모님은 두 분 합쳐)에게 다시 받으면 기납부세액을 새로 계산해야 하니 세무사와 확인하세요.</p>
  <p class="muted">세무사가 아닌 참고용 계산입니다. 세율 1억 이하 10% · 5억 이하 20% · 10억 이하 30% · 30억 이하 40% · 그 이상 50%, 기한 내 신고세액공제 3%.
    새 증여의 예상 세액은 같은 묶음의 마지막 신고 위에 더해지는 것으로 계산합니다(조부모는 세대생략 할증 30%). 최종 신고는 세무사와 확인하세요.</p>`;
}

function mountGift() {
  document.querySelectorAll('[data-famloan]').forEach((tr) => {
    const l = state.data.loans[Number(tr.dataset.famloan)];
    tr.querySelectorAll('[data-f]').forEach((el) => {
      const f = el.dataset.f;
      el.onchange = () => {
        l[f] = el.hasAttribute('data-num') ? Number(el.value) || 0 : el.value;
        if (f === 'balance') { l.balanceDate = today(); if (!l.principal) l.principal = l[f]; }
        if (f === 'lender' && (!l.name || l.name === '가족 차용')) l.name = `${l.lender} 차용`;
        touch(); render();
      };
    });
  });
  const addFam = document.getElementById('addFamLoan');
  if (addFam) addFam.onclick = () => {
    state.data.loans ||= [];
    const who = state.ui.user && state.ui.user !== 'all' ? state.ui.user : state.data.users[0].id;
    const d = today();
    state.data.loans.push({
      id: `loan_${Date.now().toString(36)}`, name: '가족 차용', bank: '가족 차용', number: '', owner: who,
      principal: 0, balance: 0, balanceDate: d, rate: 0, type: 'interest_only', startDate: d,
      endDate: `${Number(d.slice(0, 4)) + 2}${d.slice(4)}`, monthlyPayment: 0, payAccountId: '', memo: '',
      family: true, lender: '', lenderRelation: '부', confirmedDate: '', renewPlan: '',
    });
    touch(); render();
  };
  const giverSel = document.getElementById('giftGiver');
  if (giverSel) giverSel.onchange = () => { state.ui.giftGiver = giverSel.value; saveUIState(); render(); };
  const fold = document.getElementById('giftFold');
  if (fold) fold.ontoggle = () => { state.ui.giftsOpen = fold.open; saveUIState(); };

  // 신고서 PDF 확인 (여러 장 한 번에)
  const pdfIn = document.getElementById('giftPdf');
  if (pdfIn) pdfIn.onchange = async (e) => {
    const files = [...e.target.files];
    if (!files.length) return;
    document.getElementById('giftCheck').innerHTML = '<p class="muted">신고서를 읽는 중…</p>';
    giftChecks = [];
    for (const f of files) {
      try {
        const parsed = await parseGiftReturn(f);
        giftChecks.push(parsed ? { fileName: f.name, parsed } : { fileName: f.name, error: '증여세 신고서(과세표준신고 및 자진납부계산서)가 아닌 것 같아요.' });
      } catch (err) { giftChecks.push({ fileName: f.name, error: err.message }); }
    }
    state.ui.giftsOpen = true;
    render();
  };
  document.querySelectorAll('[data-giftapply]').forEach((b) => {
    b.onclick = () => {
      const ck = giftChecks[Number(b.dataset.giftapply)];
      const m = matchGiftReturn(ck.parsed);
      if (!m.rec) return;
      applyGiftReturn(m.rec, ck.parsed);
      touch(); toast('신고서 숫자로 고쳤습니다.'); render();
    };
  });
  document.querySelectorAll('[data-giftnew]').forEach((b) => {
    b.onclick = () => {
      const r = giftChecks[Number(b.dataset.giftnew)].parsed;
      const rel = { 자: '부', 녀: '부', 사위: '장인', 자부: '시부', 며느리: '시부' }[r.relationText] || '기타친족';
      const rec = { id: `g_${Date.now().toString(36)}`, date: r.date, receiver: matchGiftReturn(r).recvId || state.data.users[0].id,
        giver: `${r.giverInitial || ''}**`, relation: rel, type: '현금', note: '신고서 PDF로 넣음 — 준 사람 이름·관계·유형을 확인하세요' };
      applyGiftReturn(rec, r);
      state.data.gifts ||= [];
      state.data.gifts.push(rec);
      touch(); toast('새 증여로 넣었습니다. 표에서 준 사람 이름과 관계를 확인해 주세요.'); render();
    };
  });

  // 증여 파일 불러오기: {gifts:[...]} 또는 [...] 또는 가계부 파일 전체
  const file = document.getElementById('giftFile');
  if (file) file.onchange = async (e) => {
    try {
      const data = JSON.parse(await e.target.files[0].text());
      const list = Array.isArray(data) ? data : data.gifts;
      if (!Array.isArray(list)) throw new Error('증여 내역(gifts)이 들어 있는 파일이 아닙니다.');
      const r = mergeGifts(list);
      touch();
      toast(r.added || r.updated ? `증여 내역: 새로 ${r.added}건, 바뀐 것 ${r.updated}건` : '새로 들어온 증여 내역이 없습니다.');
      render();
    } catch (err) { toast(err.message); }
  };

  if (!editable()) return;
  const g = (id) => document.getElementById(id);
  const read = () => ({
    date: g('gDate').value, receiver: g('gRecv').value, giver: g('gGiver').value.trim(),
    relation: g('gRel').value, type: g('gType').value.trim() || '현금', amount: Number(g('gAmt').value) || 0,
  });
  const showEst = () => {
    const v = read();
    if (!v.amount) { g('gEst').textContent = '금액을 넣으면 예상 세액이 나옵니다.'; return; }
    const e2 = M.giftEstimate(v);
    g('gEst').innerHTML = `예상: 과세표준 <b>${M.won(e2.base)}</b> · 세율 ${esc(e2.rate)} · 산출세액 ${M.won(e2.calcTax)}
      − 기납부 ${M.won(e2.prevTax)} − 신고공제 ${M.won(e2.credit)} = <b>낼 세금 ${M.won(e2.paid)}</b>
      ${e2.droppedSinceLast ? '<br>※ 10년이 지나 합산에서 빠지는 증여가 있어 실제 세액과 다를 수 있습니다.' : ''}`;
  };
  ['gDate', 'gRecv', 'gGiver', 'gRel', 'gAmt'].forEach((id) => g(id).addEventListener('input', showEst));
  g('gRel').addEventListener('change', showEst);
  g('gRecv').addEventListener('change', showEst);
  g('gSave').onclick = () => {
    const v = read();
    if (!v.date || !v.giver || !v.amount) { toast('증여일, 준 사람, 금액을 넣어주세요.'); return; }
    const e2 = M.giftEstimate(v);
    state.data.gifts ||= [];
    state.data.gifts.push({
      id: `g_${Date.now().toString(36)}`, ...v, ...e2, filing: '', status: '예상',
      note: '앱에서 계산한 예상. 신고 후 신고서 숫자로 고치세요', mt: nowStamp(),
    });
    delete state.data.gifts[state.data.gifts.length - 1].droppedSinceLast;
    touch();
    toast('예상 세액으로 넣었습니다. 신고한 뒤 숫자를 고치고 상태를 "신고"로 바꾸세요.');
    render();
  };

  document.querySelectorAll('[data-gift]').forEach((tr) => {
    const rec = (state.data.gifts || []).find((x) => x.id === tr.dataset.gift);
    if (!rec) return;
    tr.querySelectorAll('[data-f]').forEach((el) => {
      const f = el.dataset.f;
      if (f === 'del') {
        el.onclick = () => {
          if (!confirm(`${rec.date} ${rec.giver} ${M.won(rec.amount)} 증여를 지울까요?`)) return;
          rec.deleted = true;          // 다른 기기에서도 지워지도록 표시만 남긴다
          rec.mt = nowStamp();
          touch(); render();
        };
        return;
      }
      el.onchange = () => {
        rec[f] = el.hasAttribute('data-num') ? Number(el.value) || 0 : el.value;
        rec.mt = nowStamp();
        touch(); render();
      };
    });
  });
}

/* ================= 대출 ================= */
export function loanView() {
  const list = M.visibleLoans();
  if (!list.length) {
    return `<div class="card">
      <h2>등록된 대출이 없습니다</h2>
      <p class="muted">주택담보대출, 신용대출, 전세자금대출 등을 등록하면 이자와 원금이 어떻게 줄어드는지 보여줍니다.</p>
      <div class="btn-row" style="margin-top:12px">
        ${editable() ? '<button class="btn btn-primary" id="addLoan">+ 대출 추가</button>'
    : '<span class="muted">위쪽 <b>편집</b> 버튼을 누르면 추가할 수 있습니다.</span>'}
      </div></div>`;
  }
  const s = M.loanSummary(list);
  const done = s.lastEnd ? s.lastEnd.slice(0, 7).replace('-', '년 ') + '월' : '-';
  return `
  <div class="grid" style="margin-bottom:14px">
    <div class="tile"><div class="label">남은 대출 잔액</div><div class="value">${M.won(s.balance)}</div>
      <div class="sub">처음 ${M.manwon(s.principal)}원 중 ${M.pct(s.paidRatio)} 갚음</div></div>
    <div class="tile"><div class="label">매달 나가는 돈</div><div class="value">${M.won(s.payment)}</div>
      <div class="sub">이자 ${M.manwon(s.interestThisMonth)}원 + 원금 ${M.manwon(s.principalThisMonth)}원</div></div>
    <div class="tile"><div class="label">앞으로 낼 이자</div><div class="value">${M.won(s.remainInterest)}</div>
      <div class="sub">지금 조건 그대로 끝까지 갈 경우</div></div>
    <div class="tile"><div class="label">다 갚는 시점</div><div class="value">${done}</div>
      <div class="sub">남은 기간 약 ${Math.round(M.monthsBetween(new Date().toISOString().slice(0, 10), s.lastEnd) / 12)}년</div></div>
  </div>

  <div class="notice">매달 나가는 ${M.manwon(s.payment)}원 중 <b>원금 ${M.manwon(s.principalThisMonth)}원은 없어지는 돈이 아니라 빚이 줄어드는 부분</b>입니다.
    실제 비용은 이자 ${M.manwon(s.interestThisMonth)}원입니다. (대시보드의 소비에는 실제로 통장에서 나간 전액이 잡힙니다)</div>

  <div class="card" style="margin-top:14px">
    <div class="card-head"><h2>대출 잔액이 줄어드는 모습</h2><span class="muted">지금 조건이 그대로 유지될 경우</span></div>
    <div class="chart-box"><canvas id="chartLoan"></canvas></div>
  </div>

  <div class="card">
    <div class="card-head"><h2>대출 목록</h2>
      ${editable() ? '<button class="btn" id="addLoan">+ 대출 추가</button>' : ''}</div>
    ${editable() ? '' : lockNote('대출 정보')}
    <div class="table-wrap"><table>
      <thead><tr><th>이름</th><th>사용자</th><th class="num">잔액</th><th class="num">금리</th><th>방식</th>
        <th class="num">월 납입</th><th>만기</th>${editable() ? '<th></th>' : ''}</tr></thead>
      <tbody id="loanBody"></tbody></table></div>
    ${editable() ? '<p class="muted" style="margin-top:8px">금리가 바뀌거나 잔액이 달라지면 여기서 고치세요. 아내분 대출도 추가할 수 있습니다.</p>' : ''}
  </div>

  <div class="card">
    <h2>미리 갚으면 얼마나 아낄까</h2>
    <div class="row-2">
      <label class="field">지금 더 갚을 금액
        <input id="prepayAmt" type="number" inputmode="numeric" placeholder="예: 50000000" value="50000000"></label>
      <label class="field">대상 대출
        <select id="prepayLoan">${list.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select></label>
    </div>
    <div id="prepayResult"></div>
    <p class="muted" style="margin-top:8px">중도상환수수료는 계산에 넣지 않았습니다. 은행에 남은 수수료율을 확인하세요.
      이 계산은 참고용이며, 상환 여부는 전문가와 상의해 결정하세요.</p>
  </div>

  <div class="card">
    <div class="card-head"><h2>실제 납부 내역</h2><span class="muted">통장에서 빠져나간 기록</span></div>
    <div id="loanPaid"></div>
  </div>`;
}

function mountLoan() {
  const list = M.visibleLoans();
  const addBtn = document.getElementById('addLoan');
  if (addBtn) {
    addBtn.onclick = () => {
      state.data.loans ||= [];
      const today2 = today();
      state.data.loans.push({
        id: `loan_${Date.now().toString(36)}`, name: '새 대출', bank: '', number: '',
        owner: state.data.users[0].id, principal: 0, balance: 0, balanceDate: today2,
        rate: 4, type: 'equal_payment', startDate: today2,
        endDate: `${Number(today2.slice(0, 4)) + 30}${today2.slice(4)}`,
        monthlyPayment: 0, payAccountId: '', memo: '',
      });
      touch(); render();
    };
  }
  if (!list.length) return;

  // 잔액 추이 (연 단위)
  const series = list.map((l) => ({ label: l.name, sch: M.loanSchedule(l) }));
  const maxLen = Math.max(...series.map((s) => s.sch.rows.length));
  const labels = [];
  for (let i = 0; i < maxLen; i += 12) labels.push(series[0].sch.rows[i]?.date.slice(0, 4) || '');
  const sets = series.map((s) => ({
    label: s.label,
    data: labels.map((_, i) => s.sch.rows[i * 12]?.balance ?? 0),
  }));
  loanChart(document.getElementById('chartLoan'), { labels, sets });

  const drawLoans = () => {
    const ed = editable();
    document.getElementById('loanBody').innerHTML = list.map((l, i) => (ed ? `
      <tr data-loan="${i}">
        <td><input data-f="name" value="${esc(l.name)}" style="min-width:150px"></td>
        <td><select data-f="owner">${state.data.users.map((u) => `<option value="${u.id}" ${u.id === l.owner ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></td>
        <td class="num"><input data-f="balance" type="number" value="${l.balance}" style="min-width:120px;text-align:right"></td>
        <td class="num"><input data-f="rate" type="number" step="0.01" value="${l.rate}" style="min-width:70px;text-align:right"></td>
        <td><select data-f="type">${Object.entries(M.LOAN_TYPES).map(([k, v]) => `<option value="${k}" ${k === l.type ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
        <td class="num"><input data-f="monthlyPayment" type="number" value="${l.monthlyPayment || ''}" placeholder="비우면 계산" style="min-width:110px;text-align:right"></td>
        <td><input data-f="endDate" type="date" value="${esc(l.endDate)}"></td>
        <td><button class="btn btn-quiet" data-f="del">✕</button></td>
      </tr>` : `
      <tr><td style="white-space:normal;min-width:160px">${esc(l.name)}<div class="muted">${esc(l.bank || '')} ${esc(l.number || '')}</div></td>
        <td>${esc(M.userName(l.owner))}</td>
        <td class="num">${M.won(l.balance)}</td>
        <td class="num">${l.rate}%</td>
        <td>${esc(M.LOAN_TYPES[l.type] || l.type)}</td>
        <td class="num">${M.won(M.loanPayment(l))}</td>
        <td>${esc(l.endDate)}</td></tr>`)).join('');
    if (ed) {
      document.querySelectorAll('[data-loan]').forEach((tr) => {
        const l = list[Number(tr.dataset.loan)];
        tr.querySelectorAll('[data-f]').forEach((el) => {
          const f = el.dataset.f;
          if (f === 'del') {
            el.onclick = () => {
              if (!confirm(`'${l.name}' 대출을 지울까요?`)) return;
              state.data.loans.splice(state.data.loans.indexOf(l), 1);
              touch(); render();
            };
          } else {
            el.onchange = () => {
              l[f] = el.type === 'number' ? Number(el.value) : el.value;
              if (f === 'balance') l.balanceDate = today();
              touch(); render();
            };
          }
        });
      });
    }
  };
  drawLoans();

  // 조기상환 시뮬레이션
  const calcPrepay = () => {
    const amt = Number(document.getElementById('prepayAmt').value) || 0;
    const loan = list.find((l) => l.id === document.getElementById('prepayLoan').value) || list[0];
    const before = M.loanSchedule(loan);
    const after = M.loanSchedule(loan, amt);
    const saveInterest = before.totalInterest - after.totalInterest;
    const saveMonths = before.months - after.months;
    document.getElementById('prepayResult').innerHTML = amt <= 0 ? '' : `
      <div class="grid">
        <div class="tile"><div class="label">아끼는 이자</div><div class="value pos">${M.won(saveInterest)}</div>
          <div class="sub">남은 이자 ${M.manwon(before.totalInterest)} → ${M.manwon(after.totalInterest)}</div></div>
        <div class="tile"><div class="label">빨라지는 기간</div><div class="value">${Math.floor(saveMonths / 12)}년 ${saveMonths % 12}개월</div>
          <div class="sub">${before.endDate.slice(0, 7)} → ${after.endDate.slice(0, 7)}</div></div>
        <div class="tile"><div class="label">갚은 돈 대비</div><div class="value">${M.pct(amt ? saveInterest / amt : 0)}</div>
          <div class="sub">${M.manwon(amt)}원을 갚아 이자 ${M.manwon(saveInterest)}원 절약</div></div>
      </div>`;
  };
  document.getElementById('prepayAmt').addEventListener('input', calcPrepay);
  document.getElementById('prepayLoan').addEventListener('change', calcPrepay);
  calcPrepay();

  // 실제 납부 내역 (거래에서 가져옴)
  const paid = M.visibleTx()
    .filter((t) => t.categoryId === 'loan_interest')
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 12);
  document.getElementById('loanPaid').innerHTML = paid.length
    ? `<div class="table-wrap"><table><thead><tr><th>날짜</th><th>내용</th><th class="num">금액</th></tr></thead>
       <tbody>${paid.map((t) => `<tr><td>${t.date}</td><td>${esc(t.merchant)}</td><td class="num">${M.won(-t.amount)}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="muted">통장 내역에서 대출이자로 분류된 거래가 아직 없습니다.</p>';
}


/* ================= 리포트 ================= */
export function reportView() {
  const mos = M.months();
  if (!mos.length) return welcome();
  const cur = state.ui.reportMonth && mos.includes(state.ui.reportMonth)
    ? state.ui.reportMonth : (M.fullMonths().at(-1) || mos.at(-1));
  state.ui.reportMonth = cur;
  const r = M.report(cur);
  const line = (label, value, sub, cls = '') => `<div class="tile"><div class="label">${label}</div>
    <div class="value ${cls}">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`;

  const upDown = (list, positive) => (list.length ? `<div class="table-wrap"><table><tbody>
    ${list.map((c) => `<tr><td>${esc(c.name)}</td>
      <td class="num ${positive ? 'neg' : 'pos'}">${c.diff > 0 ? '+' : ''}${M.manwon(c.diff)}원</td>
      <td class="num muted">${M.manwon(c.now)} / 평균 ${M.manwon(c.avg)}</td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted">눈에 띄는 변화가 없습니다.</p>');

  return `
  <div class="filters">
    <label class="field">기준 달
      <select id="reportMonth">${mos.map((m) => `<option value="${m}" ${m === cur ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
    <div class="muted" style="flex:2 1 240px">비교 기준: ${r.base.join(', ') || '비교할 달 없음'}</div>
  </div>

  <div class="grid" style="margin-bottom:14px">
    ${line('이 달 소비', M.won(r.spend), r.avgSpend ? `평균 대비 ${r.diff >= 0 ? '+' : ''}${M.manwon(r.diff)}원` : '비교 기준 없음', r.diff > 0 ? 'neg' : 'pos')}
    ${line('남는 돈', M.won(r.surplus, { sign: true }), `수입 ${M.manwon(r.income)}원 − 소비 ${M.manwon(r.spend)}원`, r.surplus >= 0 ? 'pos' : 'neg')}
    ${line('수입 대비 고정비', M.pct(r.fixedRatio), `고정비 ${M.manwon(r.fixed)}원`)}
    ${line('순자산', M.won(r.netWorth), `투자·자산 − 대출 ${M.manwon(r.loan.balance)}원`)}
  </div>

  <div class="card">
    <div class="card-head"><h2>이 달에 달라진 것</h2><span class="muted">최근 평균과 비교</span></div>
    <h3>늘어난 항목</h3>
    ${upDown(r.changes.filter((c) => c.diff > 0).slice(0, 5), true)}
    <h3 style="margin-top:14px">줄어든 항목</h3>
    ${upDown(r.changes.filter((c) => c.diff < 0).slice(-5).reverse(), false)}
  </div>

  <div class="card">
    <div class="card-head"><h2>큰 지출</h2><span class="muted">일회성 제외, 상위 5건</span></div>
    ${r.big.length ? `<div class="table-wrap"><table>
      <thead><tr><th>날짜</th><th>내용</th><th>카테고리</th><th class="num">금액</th></tr></thead>
      <tbody>${r.big.map((b) => `<tr><td>${b.date.slice(5)}</td><td>${esc(b.merchant)}</td>
        <td>${esc(b.category)}</td><td class="num">${M.won(b.amount)}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="muted">큰 지출이 없습니다.</p>'}
    ${r.once.length ? `<h3 style="margin-top:14px">일회성 지출 (월 평균에서 제외)</h3>
      <div class="table-wrap"><table><tbody>${r.once.map((o) => `<tr><td>${esc(o.name)}</td>
        <td class="num">${M.won(o.amount)}</td></tr>`).join('')}</tbody></table></div>` : ''}
  </div>

  <div class="card">
    <div class="card-head"><h2>매달 빠져나가는 돈</h2>
      <span class="muted">3개월 이상 반복된 결제 · 월 ${M.won(r.recurring.reduce((a, x) => a + x.perMonth, 0))}</span></div>
    <div class="table-wrap"><table>
      <thead><tr><th>가맹점</th><th>카테고리</th><th class="num">월 평균</th><th class="num">나타난 달</th></tr></thead>
      <tbody>${r.recurring.map((x) => `<tr><td style="white-space:normal">${esc(x.name)}</td>
        <td>${esc(M.categoryName(x.categoryId))}</td>
        <td class="num">${M.won(x.perMonth)}</td><td class="num">${x.monthCount}개월</td></tr>`).join('')}</tbody></table></div>
    <p class="muted" style="margin-top:8px">안 쓰는 구독이 있는지 확인해보세요.</p>
  </div>

  <div class="card">
    <div class="card-head"><h2>요약</h2>
      <button class="btn" id="copyReport">복사하기</button></div>
    <pre id="reportText" style="white-space:pre-wrap;font:13px/1.7 inherit;background:var(--surface-2);padding:12px;border-radius:9px;margin:0">${esc(M.reportText(r))}</pre>
    <p class="muted" style="margin-top:8px">이 요약을 복사해서 기록해두거나, 더 깊은 분석이 필요할 때 데이터 파일과 함께 보내면 됩니다.</p>
  </div>`;
}

function mountReport() {
  const sel = document.getElementById('reportMonth');
  if (!sel) { mountWelcome(); return; }
  sel.onchange = (e) => { state.ui.reportMonth = e.target.value; render(); };
  document.getElementById('copyReport').onclick = async () => {
    const text = document.getElementById('reportText').textContent;
    try {
      await navigator.clipboard.writeText(text);
      toast('요약을 복사했습니다.');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
      toast('요약을 복사했습니다.');
    }
  };
}

/* ================= 설정 ================= */
export function settings() {
  const d = state.data;
  const KINDS = { bug: '안 되는 것', idea: '이렇게 됐으면', ask: '궁금한 것' };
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
      <p class="muted" style="margin-bottom:10px">연결된 파일: <b>${esc(gd.drive.fileName || '가계부_데이터.json')}</b> (${esc(gd.drive.status)}) · 고치면 3초 뒤 자동 저장되고 앱을 열 때마다 최신 내용을 받아옵니다.</p>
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
        <option value="off" ${state.ui.autoSync === false ? 'selected' : ''}>끄기 — 저장 버튼을 눌렀을 때만</option>
      </select></label>

    <details class="more" style="margin-top:10px">
      <summary class="muted">기존 구글 계정 로그인 · 드라이브 파일 직접 고르기</summary>
      <div style="margin-top:10px">
        ${gd.isConfigured() ? `
          <div class="btn-row">
            <button type="button" class="btn" id="gdConnect">구글 연결</button>
            <button type="button" class="btn" id="gdPick">드라이브 파일 고르기</button>
            ${gd.drive.fileId ? '<button type="button" class="btn btn-quiet" id="gdForget">연결만 끊기</button>' : ''}
          </div>
          ${gd.drive.fileId ? '' : `<div style="margin-top:10px">
            <p class="muted">드라이브에 가계부 파일이 아직 없다면 지금 기기의 거래 ${state.data.transactions.length}건으로 처음 만들 수 있습니다.</p>
            <div class="btn-row">
              <button type="button" class="btn" id="gdCreate">폴더 골라서 올리기</button>
              <button type="button" class="btn" id="gdCreateRoot">내 드라이브 맨 위에 올리기</button>
            </div></div>`}
        ` : `
          <p class="muted">구글 OAuth 직접 연동 설정이 없습니다.</p>
          <label class="field">클라이언트 ID<input id="gdClientId" placeholder="1234-abcd.apps.googleusercontent.com"></label>
          <label class="field">API 키<input id="gdApiKey" placeholder="AIzaSy..."></label>
          <div class="btn-row"><button type="button" class="btn btn-primary" id="gdSaveCfg">저장하고 연결</button></div>
        `}
      </div>
    </details>
  </div>

  <div class="card">
    <div class="card-head"><h2>쓰면서 느낀 점 남기기</h2>
      <span class="muted">${open.length ? `아직 반영 안 된 ${open.length}건` : '모두 반영됨'}</span></div>
    <p class="muted">불편한 점, 있었으면 하는 기능을 적어두세요. 앱을 고칠 때 이 목록을 보고 같이 정리합니다.</p>
    <div class="row-2" style="margin-top:10px">
      <label class="field">누가
        <select id="fbUser">${d.users.map((u) => `<option value="${u.id}" ${u.id === (state.ui.user !== 'all' ? state.ui.user : d.users[0].id) ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
      <label class="field">무엇
        <select id="fbKind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
    </div>
    <label class="field">내용
      <textarea id="fbText" rows="3" placeholder="예: 폰에서 카테고리 글자가 잘려요 / 영수증 사진도 붙이고 싶어요"></textarea></label>
    <div class="btn-row">
      <button class="btn btn-primary" id="fbAdd">남기기</button>
      ${list.length ? '<button class="btn" id="fbCopy">전체 복사</button>' : ''}
    </div>
    ${list.length ? `<div class="table-wrap" style="margin-top:14px"><table>
      <thead><tr><th>언제</th><th>누가</th><th>무엇</th><th>내용</th><th>상태</th><th></th></tr></thead>
      <tbody>${list.map((f) => `<tr data-fb="${f.id}" class="${f.status === 'done' ? 'is-excluded' : ''}">
        <td>${esc(f.date.slice(5))}</td>
        <td>${esc(M.userName(f.user))}</td>
        <td><span class="chip">${esc(KINDS[f.kind] || f.kind)}</span></td>
        <td style="white-space:normal;min-width:200px">${esc(f.text)}</td>
        <td><button class="btn btn-quiet" data-fb-act="toggle">${f.status === 'done' ? '되돌리기' : '반영됨'}</button></td>
        <td><button class="btn btn-quiet" data-fb-act="del">✕</button></td>
      </tr>`).join('')}</tbody></table></div>` : ''}
  </div>

  <div class="card">
    <h2>데이터 파일</h2>
    <p class="muted">가계 데이터는 JSON 파일 하나로 관리합니다. iCloud나 구글드라이브 공유 폴더에 두면 아내분과 같이 볼 수 있습니다.</p>
    <div class="btn-row" style="margin-top:10px">
      ${canUseFileSystem ? `<button class="btn btn-primary" id="btnConnect">공유 폴더 파일 연결</button>
        <button class="btn" id="btnCreate">새 파일 만들기</button>` : ''}
      <button class="btn" id="btnExport">파일 내보내기</button>
      <label class="btn" style="display:inline-block">파일 가져와 합치기
        <input type="file" id="fileImport" accept=".json" hidden></label>
      <label class="btn" style="display:inline-block">통째로 바꾸기
        <input type="file" id="fileReplace" accept=".json" hidden></label>
    </div>
    <p class="muted" style="margin-top:10px">
      ${canUseFileSystem
    ? '연결해두면 고칠 때마다 2.5초 뒤 자동으로 그 파일에 저장됩니다.'
    : '아이폰에서는 저장을 누르면 공유 창이 열립니다. <b>파일에 저장</b> → 공유 폴더를 고르면 됩니다.'}
    </p>
    <p class="muted">마지막 수정: ${esc(d.updatedAt || '-')} · 거래 ${d.transactions.length}건</p>
  </div>

  <div class="card">
    <div class="card-head"><h2>화면 구성</h2><span class="muted">이 기기에만 적용됩니다</span></div>
    <label class="field">보이는 탭
      <select id="uiSimple">
        <option value="full" ${state.ui.simple ? '' : 'selected'}>전체 (대시보드·가계부·투자·대출·증여·리포트·거래내역·월말 정리·설정)</option>
        <option value="simple" ${state.ui.simple ? 'selected' : ''}>간단히 (대시보드·가계부·거래내역·설정)</option>
      </select></label>
    <p class="muted">투자·대출·리포트·월말 정리를 안 쓰는 가족에게는 '간단히'가 편합니다. 숨겨도 데이터는 그대로 있습니다.</p>
  </div>

  <div class="card">
    <h2>새로 시작하기</h2>
    <p class="muted">카드·은행 파일을 처음부터 다시 올리고 싶을 때 씁니다. 지우기 전에 <b>파일 내보내기</b>로 백업해두세요.</p>
    ${editable() ? `<div class="btn-row" style="margin-top:10px">
      <button class="btn" id="resetTx">거래내역만 지우기</button>
      <button class="btn" id="resetAll">전부 지우기</button>
      <button class="btn" id="forgetDev">이 기기의 사본 지우기</button>
    </div>
    <ul class="tight" style="margin-top:10px">
      <li><b>거래내역만 지우기</b> — 계좌·카테고리·대출·투자 설정은 그대로 두고 거래만 비웁니다</li>
      <li><b>전부 지우기</b> — 빈 가계부로 되돌립니다 (카테고리 기준표는 유지)</li>
      <li><b>이 기기의 사본 지우기</b> — 공유 폴더 파일은 그대로 두고, 이 브라우저에 남은 데이터만 지웁니다</li>
    </ul>` : lockNote('데이터 지우기')}
  </div>

  <div class="card">
    <h2>아이폰에서 앱처럼 쓰기</h2>
    <ol class="tight">
      <li>사파리에서 이 주소를 연다</li>
      <li>아래 <b>공유</b> 버튼(↑) → <b>홈 화면에 추가</b></li>
    </ol>
    <p class="muted" style="margin-top:8px">홈 화면 아이콘으로 열면 주소창 없이 전체화면이고, 인터넷이 없어도 열립니다.
      아이폰에서는 <b>저장</b>을 누르면 파일이 내려받아지니, 파일 앱에서 공유 폴더에 덮어쓰세요.</p>
  </div>

  <div class="card">
    <div class="card-head"><h2>사용자</h2>
      ${editable() ? '<button class="btn" id="addUser">+ 사용자 추가</button>' : ''}</div>
    ${editable() ? '' : lockNote('이름과 분류 규칙')}
    <div class="table-wrap"><table><thead><tr><th>이름</th><th class="num">거래</th>${editable() ? '<th></th>' : ''}</tr></thead>
      <tbody>${d.users.map((u) => {
    const n = d.transactions.filter((t) => t.owner === u.id).length;
    return `<tr data-userrow="${u.id}">
          <td>${editable() ? `<input data-user="${u.id}" value="${esc(u.name)}" style="min-width:140px">` : esc(u.name)}</td>
          <td class="num muted">${n.toLocaleString('ko-KR')}건</td>
          ${editable() ? '<td><button class="btn btn-quiet" data-deluser>✕</button></td>' : ''}
        </tr>`;
  }).join('')}</tbody>
    </table></div>
    ${editable() ? '<p class="muted" style="margin-top:8px">아이들 것도 따로 만들어두면 누가 얼마 썼는지 나눠 볼 수 있습니다.</p>' : ''}
  </div>

  <div class="card">
    <h2>카테고리와 자동분류 규칙</h2>
    <p class="muted">키워드가 가맹점 이름에 있으면 그 카테고리로 자동 분류합니다. | 로 구분합니다.</p>
    <div class="table-wrap"><table><thead><tr><th>대분류</th><th>카테고리</th><th>키워드</th></tr></thead>
      <tbody>${d.categories.map((c) => `<tr><td>${esc(c.major)}</td><td>${esc(c.name)}</td>
        <td style="white-space:normal">${editable() ? `<input data-cat="${c.id}" value="${esc(c.keywords || '')}" style="min-width:240px">` : `<span class="muted">${esc(c.keywords || '-')}</span>`}</td></tr>`).join('')}</tbody>
    </table></div>
  </div>

  <div class="card">
    <div class="card-head"><h2>저축·투자 자동 연결</h2><span class="muted">기본은 꺼짐</span></div>
    <p class="muted">꺼두면: 청약·연금저축 같은 잔액은 <b>월말 정리에서 직접 입력</b>합니다. 이체를 멈추거나 금액을 바꿔도 신경 쓸 게 없습니다.
      파일을 올리면 저축·투자로 나간 돈은 어느 쪽이든 소비에서 빠집니다.</p>
    <p class="muted">켜두면: 통장 파일을 올릴 때 '저축·투자로 보이는 돈' 목록이 뜨고, 고른 것만 자산에 더합니다. 아래 규칙으로 미리 골라둡니다.</p>
    <label class="field" style="margin-top:8px">업로드할 때 연결 제안
      <select id="linkSuggest" ${editable() ? '' : 'disabled'}>
        <option value="off" ${state.data.linkSuggest ? '' : 'selected'}>끄기 — 잔액은 월말에 직접 입력 (권장)</option>
        <option value="on" ${state.data.linkSuggest ? 'selected' : ''}>켜기 — 올릴 때 확인하고 연결</option>
      </select></label>
    ${state.data.linkSuggest ? `<div class="table-wrap"><table>
      <thead><tr><th>이름</th><th>적요 조건</th><th>대상 자산</th><th>사용</th>${editable() ? '<th></th>' : ''}</tr></thead>
      <tbody>${autoLinks().map((r, i) => `<tr data-rule="${i}">
        <td style="white-space:normal">${esc(r.name)}</td>
        <td class="muted" style="white-space:normal">${esc([r.match ? `"${r.match}" 포함` : '', r.userName ? '가족 이름' : '', r.amount ? `${Number(r.amount).toLocaleString('ko-KR')}원` : ''].filter(Boolean).join(' · '))}</td>
        <td>${esc(r.asset)}</td>
        <td>${editable() ? `<input type="checkbox" data-ruleon ${r.on !== false ? 'checked' : ''}>` : (r.on !== false ? '○' : '<span class="muted">꺼짐</span>')}</td>
        ${editable() ? '<td><button class="btn btn-quiet" data-ruledel>✕</button></td>' : ''}
      </tr>`).join('')}</tbody></table></div>
    ${editable() ? '<p class="muted" style="margin-top:8px">규칙이 안 맞아도 이체는 확인 목록에 나오니, 거기서 고르면 됩니다.</p>' : ''}` : ''}
  </div>

  <div class="card">
    <div class="card-head"><h2>계좌·카드</h2>
      ${editable() ? '<button class="btn" id="addAccount">+ 추가</button>' : ''}</div>
    <p class="muted">식별번호는 파일에 적힌 카드·계좌 번호의 일부입니다. 이 번호로 <b>누구 것인지 자동 구분</b>합니다.
      쉼표로 여러 개를 넣을 수 있습니다.</p>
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
        <tr><td>${esc(a.name)}</td><td>${a.type === 'card' ? '카드' : a.type === 'bank' ? '통장' : '현금'}</td>
          <td>${esc(M.userName(a.owner))}</td><td>${esc((a.match || []).join(', ')) || '<span class="muted">없음</span>'}</td></tr>`)).join('')}
      </tbody>
    </table></div>
  </div>`;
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
        toast('영구 자동 동기화로 전환되었습니다!');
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
      toast(r?.added ? `새 거래 ${r.added}건을 받았습니다.` : '최신 내용과 동기화했습니다.');
    });
  }
  if (g('gdPush')) {
    g('gdPush').onclick = wrap(async () => {
      await gd.push({ merge, interactive: true });
      toast('드라이브에 저장했습니다.');
    });
  }
  if (g('gdLockDevice')) {
    g('gdLockDevice').onclick = async () => {
      if (!confirm('이 기기의 자동 동기화 연결을 해제하고 잠금 상태로 전환할까요?\n구글 드라이브의 원본 파일은 그대로 안전하게 유지됩니다.')) return;
      gd.signOut();
      await lockDevice();
      state.ui.view = 'dashboard';
      saveUIState();
      renderUserSwitch();
      render();
      toast('이 기기의 연결을 해제하고 잠금 상태로 전환했습니다.');
    };
  }
  if (g('gdAuto')) {
    g('gdAuto').onchange = (e) => {
      state.ui.autoSync = e.target.value === 'on';
      saveUIState();
      toast(state.ui.autoSync ? '자동 동기화를 켰습니다.' : '자동 동기화를 껐습니다.');
    };
  }
  if (g('gdSaveCfg')) {
    g('gdSaveCfg').onclick = () => {
      const cfg = { googleClientId: g('gdClientId').value.trim(), googleApiKey: g('gdApiKey').value.trim() };
      if (!cfg.googleClientId || !cfg.googleApiKey) { toast('두 값을 모두 넣어주세요.'); return; }
      try { localStorage.setItem('budget.gdrive.config', JSON.stringify(cfg)); } catch { /* 무시 */ }
      toast('저장했습니다. 화면을 새로고침합니다.');
      setTimeout(() => location.reload(), 800);
    };
  }
  if (g('gdConnect')) {
    g('gdConnect').onclick = wrap(async () => { await gd.connect(); toast('구글에 연결했습니다.'); });
    if (g('gdPick')) {
      g('gdPick').onclick = wrap(async () => {
        const f = await gd.pickFile();
        if (!f) return;
        const r = await gd.pull({ merge, interactive: true });
        renderUserSwitch();
        toast(`${f.name} 연결됨. 새 거래 ${r.added || 0}건 받았습니다.`);
      });
    }
    const createIn = (withFolder) => wrap(async () => {
      const n = state.data.transactions.length;
      if (!n) {
        toast('지금 앱에 거래가 없습니다. 드라이브에 이미 파일이 있다면 "드라이브 파일 고르기"를 쓰세요.');
        return;
      }
      if (!confirm(`지금 이 기기에 있는 거래 ${n}건으로 드라이브에 새 파일을 만듭니다.\n\n`
        + '드라이브에 이미 가계부 파일이 있다면, 취소하고 "드라이브 파일 고르기"를 쓰세요. 파일이 두 개가 되면 헷갈립니다.\n\n계속할까요?')) return;
      let folder = null;
      if (withFolder) {
        folder = await gd.pickFolder();
        if (!folder) { toast('폴더를 고르지 않아 취소했습니다.'); return; }
      }
      const f = await gd.createFile('가계부_데이터.json', folder?.id);
      if (f.movedToRoot) toast(`'${folder.name}' 폴더에 만들 권한이 없어 내 드라이브 맨 위에 만들었습니다. 드라이브에서 옮기셔도 됩니다.`);
      else toast(`드라이브${folder ? `의 '${folder.name}' 폴더` : ''}에 ${f.name}을 만들었습니다. (거래 ${n}건)`);
    });
    if (g('gdCreate')) g('gdCreate').onclick = createIn(true);
    if (g('gdCreateRoot')) g('gdCreateRoot').onclick = createIn(false);
    if (g('gdForget')) {
      g('gdForget').onclick = wrap(async () => {
        gd.signOut();
        toast('연결을 끊었습니다.');
      });
    }
  }


  // 피드백은 보기 모드에서도 남길 수 있다
  g('fbAdd').onclick = () => {
    const text = g('fbText').value.trim();
    if (!text) { toast('내용을 적어주세요.'); return; }
    addFeedback({ text, kind: g('fbKind').value, user: g('fbUser').value });
    g('fbText').value = '';
    toast('남겼습니다. 저장 버튼을 눌러 공유 폴더에 반영하세요.');
    render();
  };
  const fbCopy = g('fbCopy');
  if (fbCopy) {
    fbCopy.onclick = async () => {
      const KINDS = { bug: '안 되는 것', idea: '이렇게 됐으면', ask: '궁금한 것' };
      const text = (state.data.feedback || [])
        .map((f) => `[${f.status === 'done' ? '반영됨' : '대기'}] ${f.date} ${M.userName(f.user)} (${KINDS[f.kind] || f.kind}): ${f.text}`)
        .join('\n');
      try { await navigator.clipboard.writeText(text); } catch {
        const ta = document.createElement('textarea');
        ta.value = text; document.body.appendChild(ta); ta.select();
        document.execCommand('copy'); ta.remove();
      }
      toast('피드백을 복사했습니다.');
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
      if (confirm('이 피드백을 지울까요?')) { removeFeedback(id); render(); }
    };
  });

  if (canUseFileSystem) {
    g('btnConnect').onclick = async () => {
      try { toast(`${await connectFile()} 연결됨`); render(); } catch (e) { toast(e.message); }
    };
    g('btnCreate').onclick = async () => {
      try { toast(`${await connectFile({ create: true })} 만들었습니다`); render(); } catch (e) { toast(e.message); }
    };
  }
  g('btnExport').onclick = async () => {
    const how = await exportFile();
    toast(how === 'share' ? '공유 창에서 "파일에 저장"을 고르세요.' : '내보냈습니다.');
  };
  g('fileImport').onchange = async (e) => {
    try {
      const r = await importFile(e.target.files[0]);
      toast(r.added || r.updated
        ? `합쳤습니다. 새 거래 ${r.added}건${r.updated ? `, 분류 수정 ${r.updated}건` : ''} (전체 ${r.total}건)`
        : `새로 들어온 거래가 없습니다. (전체 ${r.total}건)`);
      render();
    } catch (err) { toast(err.message); }
  };
  g('fileReplace').onchange = async (e) => {
    if (!confirm('지금 기기에 있는 내용을 버리고 파일 내용으로 통째로 바꿉니다.\n계속할까요?')) {
      e.target.value = ''; return;
    }
    try {
      const r = await importFile(e.target.files[0], { mode: 'replace' });
      toast(`${r.total}건으로 바꿨습니다.`);
      render();
    } catch (err) { toast(err.message); }
  };
  const ls = document.getElementById('linkSuggest');
  if (ls) ls.onchange = () => { state.data.linkSuggest = ls.value === 'on'; touch(); render(); };

  document.querySelectorAll('[data-rule]').forEach((tr) => {
    const i = Number(tr.dataset.rule);
    const own = () => { if (!state.data.autoLinks?.length) state.data.autoLinks = DEFAULT_AUTOLINKS.map((r) => ({ ...r })); return state.data.autoLinks; };
    const on = tr.querySelector('[data-ruleon]');
    if (on) on.onchange = () => { own()[i].on = on.checked; touch(); };
    const del = tr.querySelector('[data-ruledel]');
    if (del) del.onclick = () => {
      if (!confirm('이 규칙을 지울까요?')) return;
      own().splice(i, 1); touch(); render();
    };
  });

  const simpleSel = document.getElementById('uiSimple');
  if (simpleSel) {
    simpleSel.onchange = (e) => {
      state.ui.simple = e.target.value === 'simple';
      saveUIState();
      applyTabVisibility();
      if (state.ui.simple && ['invest', 'loan', 'gift', 'report', 'monthly'].includes(state.ui.view)) {
        state.ui.view = 'dashboard';
      }
      render();
      toast(state.ui.simple ? '간단히 보기로 바꿨습니다.' : '전체 화면으로 바꿨습니다.');
    };
  }

  const resetTx = document.getElementById('resetTx');
  if (resetTx) {
    resetTx.onclick = () => {
      const n = state.data.transactions.length;
      if (!confirm(`거래 ${n}건을 모두 지웁니다. 계좌·카테고리·대출·투자 설정은 남습니다.\n계속할까요?`)) return;
      resetData({ transactions: true });
      toast('거래내역을 비웠습니다.');
      render();
    };
    document.getElementById('resetAll').onclick = () => {
      if (!confirm('거래·투자·대출을 모두 지우고 빈 가계부로 되돌립니다.\n되돌릴 수 없습니다. 계속할까요?')) return;
      if (!confirm('정말 전부 지울까요? 백업 파일이 있는지 다시 확인하세요.')) return;
      resetData({ transactions: true, investment: true, loans: true });
      toast('빈 가계부로 되돌렸습니다.');
      render();
    };
    document.getElementById('forgetDev').onclick = async () => {
      if (!confirm('이 기기에 남은 사본을 지웁니다. 공유 폴더의 파일은 그대로입니다.\n계속할까요?')) return;
      await forgetDevice();
      toast('이 기기의 사본을 지웠습니다. 새로고침하면 파일을 다시 불러옵니다.');
    };
  }

  const addUserBtn = document.getElementById('addUser');
  if (addUserBtn) {
    addUserBtn.onclick = () => {
      const name = prompt('추가할 사람 이름을 적어주세요.');
      if (!name || !name.trim()) return;
      state.data.users.push({ id: `u${Date.now().toString(36)}`, name: name.trim() });
      touch(); renderUserSwitch(); render();
    };
  }
  document.querySelectorAll('[data-deluser]').forEach((btn) => {
    btn.onclick = () => {
      const id = btn.closest('[data-userrow]').dataset.userrow;
      const n = state.data.transactions.filter((t) => t.owner === id).length;
      if (state.data.users.length <= 1) { toast('사용자가 한 명은 있어야 합니다.'); return; }
      if (n && !confirm(`이 사람 이름으로 된 거래가 ${n}건 있습니다. 지우면 그 거래는 '누구 것인지 없음'이 됩니다.\n계속할까요?`)) return;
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
            if (used && !confirm(`이 계좌·카드로 기록된 거래가 ${used}건 있습니다. 그래도 지울까요?`)) return;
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
    const add = document.getElementById('addAccount');
    if (add) add.onclick = () => {
      state.data.accounts.push({
        id: `acct_${Date.now().toString(36)}`, name: '새 카드', type: 'card',
        owner: state.data.users[0].id, number: '', match: [],
      });
      touch(); render();
    };
  }
}

/* ================= 보험 ================= */
// '보험' 분류 결제를 보험사별로 모아 본다. 보험마다 무엇을 보장하는지는 메모로 적어 둔다(insuranceNotes).
function insuranceView() {
  const s = M.insuranceSummary();
  const notes = state.data.insuranceNotes || {};
  const saving = myOtherAssets().filter((o) => otherKind(o.a.name) === '보험');
  const ed = editable();
  const ym = (m) => `${Number(m.slice(5))}월`;
  const pays = (g) => (g.lastPays.length > 1 && g.lastPays.length <= 4
    ? `<div class="muted" style="white-space:normal;max-width:96px;margin-left:auto">${g.lastPays.map((a) => a.toLocaleString('ko-KR')).join(' + ')}</div>` : '');
  const row = (g) => `<tr>
      <td><b>${esc(g.insurer)}</b>${g.regular ? '' : ' <span class="badge">가끔</span>'}<div class="muted">${esc(M.userName(g.owner))}</div></td>
      <td class="num">${M.won(g.lastTotal)}<div class="muted">${ym(g.lastMonth)}</div>${pays(g)}</td>
      <td class="num">${M.won(g.total)}<div class="muted">${g.months.size}번</div></td>
      <td>${g.accounts.map((a) => esc(acctShort(a))).join(', ')}</td>
      <td style="white-space:normal;min-width:140px">${ed
    ? `<input data-insnote="${esc(g.key)}" value="${esc(notes[g.key] || '')}" placeholder="예: 실손·암 보장" style="min-width:140px">`
    : esc(notes[g.key] || '')}</td></tr>`;
  if (!s.groups.length) {
    return `<div class="card"><h2>보험료 기록이 없습니다</h2>
      <p class="muted">거래내역에서 보험료 결제의 분류를 '보험'으로 바꾸면 여기에 보험사별로 모입니다.</p></div>`;
  }
  return `
  <div class="grid" style="margin-bottom:14px">
    <div class="tile"><div class="label">매달 내는 보험료</div><div class="value">${M.won(s.monthly)}</div>
      <div class="sub">매달 내는 보험의 가장 최근 달 금액</div></div>
    <div class="tile"><div class="label">최근 12개월 낸 보험료</div><div class="value">${M.won(s.total)}</div>
      <div class="sub">${s.from.slice(2, 4)}년 ${ym(s.from)}~${s.to.slice(2, 4)}년 ${ym(s.to)} · 가끔 내는 보험 포함</div></div>
    <div class="tile"><div class="label">보험사</div><div class="value">${new Set(s.groups.map((g) => g.insurer)).size}곳</div>
      <div class="sub">${s.groups.filter((g) => g.regular).length}건은 매달, ${s.groups.filter((g) => !g.regular).length}건은 가끔</div></div>
    ${saving.length ? `<div class="tile"><div class="label">보험 적립금</div>
      <div class="value">${M.won(saving.reduce((t, o) => t + o.value, 0))}</div>
      <div class="sub">${saving.map((o) => esc(o.a.name)).join(', ')} · 투자 탭과 같은 값</div></div>` : ''}
  </div>

  <div class="card">
    <div class="card-head"><h2>보험사별 보험료</h2><span class="muted">최근 12개월 · 사람별</span></div>
    <div class="table-wrap"><table class="sticky-first">
      <thead><tr><th>보험사 · 내는 사람</th><th class="num">최근 달</th><th class="num">12개월 합계</th><th>결제 수단</th><th>메모</th></tr></thead>
      <tbody>${s.groups.map(row).join('')}</tbody></table></div>
    <p class="muted" style="margin-top:8px">결제 기록 중 분류가 '보험'인 것을 보험사 이름으로 묶었습니다. 빠진 보험료가 있으면 거래내역에서 분류를 '보험'으로 바꾸세요.
      ${ed ? '메모 칸에 무엇을 보장하는 보험인지 적어 두면 함께 보입니다.' : "메모는 위쪽 '편집'을 누르면 적을 수 있습니다."}</p>
  </div>

  <div class="card">
    <details class="more"><summary><h2 style="display:inline">결제 기록</h2> <span class="muted">${s.rows.length}건</span></summary>
    <div class="table-wrap" style="margin-top:8px"><table>
      <thead><tr><th>날짜</th><th>보험사</th><th>내용</th><th>사람</th><th>수단</th><th class="num">금액</th></tr></thead>
      <tbody>${s.rows.map((t) => `<tr><td>${t.date.slice(5)}</td><td>${esc(t.insurer)}</td><td>${esc(t.merchant)}</td>
        <td>${esc(M.userName(t.owner))}</td><td>${esc(acctShort(t.accountId))}</td>
        <td class="num ${t.amount > 0 ? 'pos' : ''}">${M.won(-t.amount)}</td></tr>`).join('')}</tbody></table></div>
    </details>
  </div>`;
}

function mountInsurance() {
  document.querySelectorAll('[data-insnote]').forEach((el) => {
    el.onchange = () => {
      state.data.insuranceNotes ||= {};
      const v = el.value.trim();
      if (v) state.data.insuranceNotes[el.dataset.insnote] = v; else delete state.data.insuranceNotes[el.dataset.insnote];
      touch();
    };
  });
}

/* ================= 메모 ================= */
// 나중에 찾아볼 것을 적어 두는 곳(memos). 첫 줄은 제목, '## '로 시작하면 소제목, '- '로 시작하면 목록으로 보인다.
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

function memoView() {
  const list = memoList();
  if (editable()) {
    return `
  <div class="card">
    <div class="card-head"><h2>메모</h2><button class="btn btn-primary" id="memoAdd">새 메모</button></div>
    <p class="muted">첫 줄은 제목입니다. '## '로 시작하는 줄은 소제목, '- '로 시작하는 줄은 목록으로 보입니다. 적는 대로 저장됩니다.</p>
  </div>
  ${list.map((m) => `<div class="card">
    <textarea data-memo="${esc(m.id)}" rows="${Math.min(24, Math.max(6, String(m.text || '').split('\n').length + 1))}">${esc(m.text)}</textarea>
    <div class="btn-row" style="margin-top:8px"><button class="btn btn-quiet" data-memo-del="${esc(m.id)}">✕ 지우기</button></div>
  </div>`).join('')}`;
  }
  const shown = list.filter((m) => String(m.text || '').trim());
  if (!shown.length) {
    return `<div class="card"><h2>메모가 없습니다</h2>
      <p class="muted">나중에 찾아볼 것(예: 카드를 바꿀 때 옮길 결제)을 적어 두는 곳입니다. 위쪽 '편집'을 누르면 적을 수 있습니다.</p></div>`;
  }
  return `${shown.map((m) => {
    const { title, body } = memoHtml(m.text);
    return `<div class="card"><div class="card-head"><h2>${esc(title)}</h2>
      ${m.mt ? `<span class="muted">${esc(memoDate(m.mt))} 고침</span>` : ''}</div>${body}</div>`;
  }).join('')}
  <p class="muted">고치거나 새로 적으려면 위쪽 '편집'을 누르세요.</p>`;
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
      // 글자마다 저장하지 않고, 잠깐 멈추면 저장한다 (고친 내용은 바로 메모에 들어가 있다)
      clearTimeout(memoTimer);
      memoTimer = setTimeout(() => touch(), 800);
    };
  });
  document.querySelectorAll('[data-memo-del]').forEach((b) => {
    b.onclick = () => {
      const m = (state.data.memos || []).find((x) => x.id === b.dataset.memoDel);
      if (!m || !confirm('이 메모를 지울까요?')) return;
      m.deleted = true;
      markEdited(m);
      touch(); render();
    };
  });
}

/* ================= 라우팅 ================= */
const VIEWS = {
  dashboard: [dashboard, mountDashboard],
  transactions: [transactions, mountTransactions],
  entry: [entry, mountEntry],
  invest: [invest, mountInvest],
  insurance: [insuranceView, mountInsurance],
  loan: [loanView, mountLoan],
  gift: [giftView, mountGift],
  monthly: [monthlyView, mountMonthly],
  report: [reportView, mountReport],
  memo: [memoView, mountMemo],
  settings: [settings, mountSettings],
};

export function isAppUnlocked() {
  return !!(gd.drive.fileId || state.fileHandle || state.data?.onboarded || window.__SEED__);
}

function syncHeaderLockState() {
  const unlocked = isAppUnlocked();
  const secondRow = document.getElementById('userSwitch')?.closest('.topbar-row');
  const tabsEl = document.getElementById('tabs');
  if (secondRow) secondRow.style.display = unlocked ? '' : 'none';
  if (tabsEl) tabsEl.style.display = unlocked ? '' : 'none';
}

export function render() {
  syncHeaderLockState();
  const app = document.getElementById('app');
  if (!isAppUnlocked()) {
    app.innerHTML = welcome();
    mountWelcome();
    return;
  }
  const [html, mount] = VIEWS[state.ui.view] || VIEWS.dashboard;
  app.innerHTML = html();
  mount?.();
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('is-active', b.dataset.view === state.ui.view));
  applyTabVisibility();
}

/** 간단히 보기일 때 투자·대출·리포트 탭을 숨긴다 */
export function applyTabVisibility() {
  const hide = state.ui.simple ? ['invest', 'loan', 'gift', 'report', 'monthly'] : [];
  document.querySelectorAll('.tab').forEach((b) => {
    b.style.display = hide.includes(b.dataset.view) ? 'none' : '';
  });
}

export function renderUserSwitch() {
  const el = document.getElementById('userSwitch');
  const opts = [{ id: 'all', name: '통합' }, ...state.data.users];
  el.innerHTML = opts.map((u) => `<button data-user="${u.id}" class="${state.ui.user === u.id ? 'is-active' : ''}">${esc(u.name)}</button>`).join('');
  el.querySelectorAll('button').forEach((b) => {
    b.onclick = () => { state.ui.user = b.dataset.user; renderUserSwitch(); render(); };
  });
}

export { save };
