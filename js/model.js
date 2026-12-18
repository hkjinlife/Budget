// 집계·분류 로직. 화면과 그래프는 모두 여기 함수를 쓴다.
import { state } from './store.js';


export function won(n, { sign = false } = {}) {
  if (n == null || Number.isNaN(n)) return '-';
  const s = Math.round(Math.abs(n)).toLocaleString('ko-KR');
  const pre = n < 0 ? '-' : (sign && n > 0 ? '+' : '');
  return `${pre}${s}원`;
}
/** 큰 금액을 읽기 쉽게: 1억 넘으면 '억', 아니면 '만' */
export function manwon(n) {
  if (n == null || Number.isNaN(n)) return '-';
  if (Math.abs(n) >= 100000000) {
    const eok = n / 100000000;
    return `${eok.toLocaleString('ko-KR', { maximumFractionDigits: Math.abs(eok) >= 10 ? 1 : 2 })}억`;
  }
  const v = n / 10000;
  const digits = Math.abs(v) >= 100 ? 0 : 1;
  return `${v.toLocaleString('ko-KR', { maximumFractionDigits: digits })}만`;
}

/** 메인 헤드라인용 직관적 한국어 금액 표기 (예: 12억 9,647만원, 1억 580만원, 7,871만원, 66.4만원) */
export function eokMan(n, { sign = false, suffix = '원' } = {}) {
  if (n == null || Number.isNaN(n)) return '-';
  const abs = Math.round(Math.abs(n));
  const pre = n < 0 ? '-' : (sign && n > 0 ? '+' : '');
  if (abs === 0) return `0${suffix}`;
  if (abs < 10000) return `${pre}${abs.toLocaleString('ko-KR')}${suffix}`;
  if (abs < 1000000) {
    const man = abs / 10000;
    return `${pre}${man.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}만${suffix}`;
  }
  const totalMan = Math.round(abs / 10000);
  if (totalMan < 10000) {
    return `${pre}${totalMan.toLocaleString('ko-KR')}만${suffix}`;
  }
  const eok = Math.floor(totalMan / 10000);
  const remMan = totalMan % 10000;
  if (remMan === 0) return `${pre}${eok.toLocaleString('ko-KR')}억${suffix}`;
  return `${pre}${eok.toLocaleString('ko-KR')}억 ${remMan.toLocaleString('ko-KR')}만${suffix}`;
}

/** 펀드·금융상품의 긴 법률 접미사(...증권자투자신탁 등)를 걷어내고 읽기 쉬운 핵심 이름만 반환 */
export function shortAssetTitle(raw = '') {
  let s = String(raw || '').trim();
  s = s.replace(/\s*\([\d,.]+\s*USD\)/i, '');
  s = s.replace(/증권자?투자신탁.*$/, '');
  s = s.replace(/외화보통예금/, '외화예금');
  s = s.replace(/^(미래에셋|신한|삼성|한국투자|한화|키움|KB|NH-Amundi)(?=[가-힣A-Za-z])/, '$1 ');
  return s.replace(/\s+/g, ' ').trim() || raw;
}

/** 자산·펀드·계좌 이름을 2단(핵심 상품명 + 기관·명의 보조줄)과 브랜드 배지로 분리 */
export function splitAssetLabel(raw = '', { kind = '', account = '', shareNote = '' } = {}) {
  const cleaned = shortAssetTitle(raw);
  const parens = [];
  let main = cleaned.replace(/\(([^)]+)\)/g, (_, inner) => {
    parens.push(inner.trim());
    return '';
  }).replace(/\s+/g, ' ').trim();

  // "해외주식 · 템퍼스 AI" 같은 접두 분류어는 보조줄로 이동
  let prefixNote = '';
  const dotParts = main.split(/\s*·\s*/);
  if (dotParts.length === 2 && /^(해외주식|국내주식|개인연금|퇴직연금|가상자산|외화)$/.test(dotParts[0])) {
    prefixNote = dotParts[0];
    main = dotParts[1];
  }

  // 운용사+펀드명 분리 (예: "미래에셋 코어테크" -> main: "코어테크", org: "미래에셋")
  let orgFromMain = '';
  const fundMatch = main.match(/^(미래에셋|NH-Amundi|신한|한국투자|삼성|KB|한화)\s+(.{2,})$/);
  if (fundMatch && !/아파트|은행|카드|증권/.test(fundMatch[2])) {
    orgFromMain = fundMatch[1];
    main = fundMatch[2].trim();
  }

  const subTokens = [];
  if (prefixNote) subTokens.push(prefixNote);
  if (orgFromMain) subTokens.push(orgFromMain);
  parens.forEach((p) => { if (p && !subTokens.includes(p)) subTokens.push(p); });
  if (!subTokens.length && shareNote) subTokens.push(shareNote);
  if (!subTokens.length && account && !/^\d/.test(account)) subTokens.push(account);
  if (!subTokens.length && (kind === '부동산' || /아파트|주택|오피스텔/.test(main))) subTokens.push('부동산');

  const sub = subTokens.length ? `(${subTokens.join(' · ')})` : '';
  const full = `${cleaned} ${account || ''}`;

  let badge = '자산';
  let tone = 'slate';
  if (/미래에셋/.test(full)) { badge = '미래'; tone = 'amber'; }
  else if (/NH-Amundi|필승/.test(full)) { badge = 'NH'; tone = 'green'; }
  else if (/한국투자/.test(full)) { badge = '한투'; tone = 'navy'; }
  else if (/장학|학자금/.test(full)) { badge = '장학'; tone = 'indigo'; }
  else if (/삼성/.test(full)) { badge = '삼성'; tone = 'navy'; }
  else if (/현대/.test(full)) { badge = '현대'; tone = 'slate'; }
  else if (/신한/.test(full)) { badge = '신한'; tone = 'blue'; }
  else if (/전북|JB/i.test(full)) { badge = 'JB'; tone = 'blue'; }
  else if (/메트라이프|변액/.test(full)) { badge = '메트'; tone = 'teal'; }
  else if (/스텔라|XLM|비트코인|BTC|업비트/i.test(full)) { badge = 'UP'; tone = 'indigo'; }
  else if (/아파트|부동산|오피스텔/.test(full) || kind === '부동산') { badge = '주택'; tone = 'slate'; }
  else if (/외화|USD|달러/i.test(full)) { badge = 'USD'; tone = 'teal'; }
  else if (/청약/.test(full)) { badge = '청약'; tone = 'blue'; }
  else if (/연금/.test(full)) { badge = '연금'; tone = 'navy'; }

  return { main: main || cleaned, sub, badge, tone };
}
export function pct(n) {
  return n == null || !Number.isFinite(n) ? '-' : `${(n * 100).toFixed(1)}%`;
}

export function categories() { return state.data.categories; }
export function categoryById(id) { return state.data.categories.find((c) => c.id === id); }
export function categoryName(id) { return categoryById(id)?.name || '미분류'; }
export function majorOf(id) { return categoryById(id)?.major || '변동비'; }
export function accountById(id) { return state.data.accounts.find((a) => a.id === id); }
export function accountName(id) { return accountById(id)?.name || id || '-'; }
export function userName(id) { return state.data.users.find((u) => u.id === id)?.name || id; }

/** 키워드 규칙으로 카테고리 추정 */
export function guessCategory(merchant) {
  // 순서가 중요하다: 예) '타이어'(자동차)가 '타이'(식당)보다 먼저
  const order = ['tax', 'car_charge', 'car_buy', 'car_run', 'insurance', 'telecom', 'subscription',
    'housing', 'transit', 'leisure', 'travel', 'kids', 'medical', 'beauty', 'food_cafe', 'food_grocery',
    'food_dining', 'shopping', 'dues', 'pay_unknown', 'card_unknown'];
  const rest = categories().map((c) => c.id).filter((id) => !order.includes(id) && id !== 'etc');
  for (const id of [...order, ...rest]) {
    const c = categoryById(id);
    try {
      if (c?.keywords && new RegExp(c.keywords, 'i').test(merchant)) return id;
    } catch { /* 설정에서 키워드를 잘못 적은 경우 건너뛴다 */ }
  }
  return 'etc';
}

/** 사용자 필터 적용 */
export function visibleTx() {
  const u = state.ui.user;
  return state.data.transactions.filter((t) => !t.deleted && (u === 'all' || t.owner === u));
}

export function months() {
  const s = new Set(state.data.transactions.filter((t) => !t.deleted).map((t) => t.date.slice(0, 7)));
  return [...s].sort();
}

const isSpend = (t) => t.type === 'expense' && !t.excluded;

/** 월 × 카테고리 소비 합계 (지출은 양수로 변환) */
export function spendMatrix(txs = visibleTx()) {
  const m = new Map();
  txs.filter(isSpend).forEach((t) => {
    const key = t.date.slice(0, 7);
    const row = m.get(key) || new Map();
    const cid = t.categoryId || 'etc';
    row.set(cid, (row.get(cid) || 0) + -t.amount);
    m.set(key, row);
  });
  return m;
}

export function monthTotals(txs = visibleTx()) {
  const out = new Map();
  const bump = (mo, key, v) => {
    const row = out.get(mo) || { 고정비: 0, 변동비: 0, 일회성: 0, income: 0, incomeMain: 0 };
    row[key] += v;
    out.set(mo, row);
  };
  txs.forEach((t) => {
    const mo = t.date.slice(0, 7);
    if (isSpend(t)) bump(mo, majorOf(t.categoryId), -t.amount);
    else if (t.type === 'income' && !t.excluded) {
      bump(mo, 'income', t.amount);
      if (!/일회성|가족 입금|이자/.test(t.memo || '')) bump(mo, 'incomeMain', t.amount);
    }
  });
  return out;
}

export function categoryTotalsFor(month, txs = visibleTx()) {
  const row = spendMatrix(txs).get(month) || new Map();
  return [...row.entries()]
    .map(([id, amount]) => ({ id, name: categoryName(id), major: majorOf(id), amount }))
    .sort((a, b) => b.amount - a.amount);
}

/** 평균을 낼 만한 '온전한 달' — 카드 상세가 있는 달만 */
export function fullMonths() {
  const counts = new Map();
  state.data.transactions.filter((t) => !t.deleted && t.accountId?.includes('card')).forEach((t) => {
    const mo = t.date.slice(0, 7);
    counts.set(mo, (counts.get(mo) || 0) + 1);
  });
  const today = new Date().toISOString().slice(0, 7);
  return [...counts.entries()].filter(([mo, n]) => n >= 20 && mo < today).map(([mo]) => mo).sort();
}

/* ---------- 투자 ---------- */
/**
 * 지금 보는 사람(통합/남편/아내)이 이 자산을 얼마나 가졌는지 (0~1).
 * owner: 한 사람 id, shares: { id: 0.5, ... } (공동명의). 둘 다 없으면 주인을 몰라 어느 탭에서나 다 보인다.
 */
export function shareOf(item, user = state.ui.user) {
  if (!item || user === 'all') return 1;
  if (item.shares) return Number(item.shares[user]) || 0;
  if (item.owner) return item.owner === user ? 1 : 0;
  return 1;
}

/** 투자 묶음(전북·업비트 등)의 주인: investment.groupOwners[묶음] = 'id' 또는 { id: 비율 } */
export function groupShare(group, user = state.ui.user) {
  const o = state.data.investment?.groupOwners?.[group || 'jeonbuk'];
  return shareOf(typeof o === 'string' ? { owner: o } : o ? { shares: o } : null, user);
}

/** 주인이 적혀 있지 않은 자산이 있는지 (사람별 탭에서 '전부 보임' 안내용) */
export function hasUnownedAssets() {
  const inv = state.data.investment || {};
  const groups = new Set([...(inv.flows || []), ...(inv.holdings || [])].map((x) => x.group || 'jeonbuk'));
  return [...groups].some((g) => !inv.groupOwners?.[g])
    || (state.data.otherAssets || []).some((a) => !a.owner && !a.shares);
}

export function investSummary() {
  const inv = state.data.investment;
  const groups = {};
  const add = (g) => (groups[g] ||= { inflow: 0, outflow: 0, principal: 0, value: 0, internal: 0 });
  inv.flows.forEach((f) => {
    const g = add(f.group || 'jeonbuk');
    if (f.include === false) { g.internal += f.amount; return; }
    if (f.amount >= 0) g.inflow += f.amount; else g.outflow += f.amount;
    g.principal += f.amount;
  });
  inv.holdings.forEach((h) => { add(h.group || 'jeonbuk').value += Number(h.value) || 0; });
  // 사람별 탭: 그 사람 몫만 남긴다 (공동이면 비율만큼)
  Object.entries(groups).forEach(([k, g]) => {
    const sh = groupShare(k);
    if (!sh) { delete groups[k]; return; }
    if (sh !== 1) ['inflow', 'outflow', 'principal', 'value', 'internal'].forEach((f) => { g[f] = Math.round(g[f] * sh); });
  });
  Object.values(groups).forEach((g) => {
    g.profit = g.value - g.principal;
    // 다 팔아 원금(넣은 돈 − 뺀 돈)이 0 이하이면, 지금까지 넣은 돈 합계에 대한 누적 수익률로 본다
    g.soldOut = g.principal <= 0 && g.inflow > 0;
    g.rate = g.principal > 0 ? g.profit / g.principal : g.soldOut ? g.profit / g.inflow : null;
  });
  // 전북 안에서 외화예금으로 옮긴 돈은 원금이 아니라 내부 이동 — 달러 성과만 따로 본다
  const fxValue = Math.round(inv.holdings.filter((h) => h.kind === 'fx').reduce((s, h) => s + (Number(h.value) || 0), 0) * groupShare('jeonbuk'));
  const jb = groups.jeonbuk;
  const fx = jb && jb.internal ? {
    principal: -jb.internal, value: fxValue,
    profit: fxValue + jb.internal, rate: jb.internal ? (fxValue + jb.internal) / -jb.internal : null,
  } : null;
  const fund = jb ? {
    principal: jb.principal - (fx?.principal || 0),
    value: jb.value - (fx?.value || 0),
  } : null;
  if (fund) { fund.profit = fund.value - fund.principal; fund.rate = fund.principal ? fund.profit / fund.principal : null; }
  const total = Object.values(groups).reduce((a, g) => ({
    principal: a.principal + g.principal, value: a.value + g.value,
  }), { principal: 0, value: 0 });
  total.profit = total.value - total.principal;
  total.rate = total.principal ? total.profit / total.principal : null;
  return { groups, fx, fund, total };
}

export const GROUP_NAMES = { jeonbuk: '전북은행 (펀드+외화)', crypto: '비트코인', crypto_wife: '비트코인', etc: '기타' };

/** 투자 묶음 이름. 단일 종목 묶음이면 실제 종목 이름(예: 스텔라루멘 XLM)을 쓰고 주인 이름을 붙인다 */
export function groupLabel(k) {
  let base = GROUP_NAMES[k] || k;
  if (k !== 'jeonbuk') {
    const list = (state.data?.investment?.holdings || []).filter((h) => (h.group || 'jeonbuk') === k);
    if (list.length === 1 && list[0].name) {
      const clean = list[0].name.replace(/\s*\(.*?\)\s*/g, '').trim();
      if (clean) base = clean;
    }
  }
  const o = state.data.investment?.groupOwners?.[k];
  return typeof o === 'string' && !/\(/.test(base) ? `${base} (${userName(o)})` : base;
}


/* ---------- 보험 ---------- */
// 카드·통장마다 보험사 이름이 다르게 찍혀서(예: '현대08 003', 'METLIFE10232', 'DB손00310') 이름으로 보험사를 알아낸다
export const INSURERS = [
  ['메리츠화재', /메리츠/], ['DB손해보험 (동부)', /DB손|동부화재/], ['현대해상', /현대해상|^현대\d\d \d{3}$/],
  ['예별손해보험', /예별/], ['메트라이프', /METLIFE|메트라이프/i], ['삼성생명', /삼성생명/], ['삼성화재', /삼성화재/],
  ['한화', /한화(생명|손해|손보)/], ['KB손해보험', /KB손/], ['흥국', /흥국/], ['교보생명', /교보/], ['라이나', /라이나/],
];

export function insurerOf(t) {
  const m = t.merchant || '';
  const hit = INSURERS.find(([, re]) => re.test(m));
  if (hit) return hit[0];
  if (/자동차/.test(t.memo || '')) return '자동차 보험';
  return m.replace(/\s*\d{2}월-?보험료/, '').replace(/\d{3,}$/, '').trim() || '기타';
}

/**
 * '보험' 분류 결제를 보험사 × 내는 사람으로 묶는다 (최근 12개월).
 * 12개월 중 3달 이상 낸 것은 '매달', 그보다 적으면 '가끔'(연납·자동차 보험 등)으로 본다.
 */
export function insuranceSummary(txs = visibleTx()) {
  const d = new Date();
  const ym = (y, m) => `${y + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`;
  const to = ym(d.getFullYear(), d.getMonth());
  const from = ym(d.getFullYear() - 1, d.getMonth() + 1);
  const map = new Map();
  txs.filter((t) => isSpend(t) && t.categoryId === 'insurance').forEach((t) => {
    const mo = t.date.slice(0, 7);
    if (mo < from || mo > to) return;
    const insurer = insurerOf(t);
    const key = `${insurer}|${t.owner}`;
    const g = map.get(key) || { key, insurer, owner: t.owner, accounts: new Set(), total: 0, months: new Set(), last: '', rows: [] };
    g.accounts.add(t.accountId);
    g.total += -t.amount;
    if (t.amount < 0) g.months.add(mo);
    if (t.amount < 0 && t.date > g.last) g.last = t.date;
    g.rows.push(t);
    map.set(key, g);
  });
  let maxMo = '';
  map.forEach((g) => {
    const mo = g.last.slice(0, 7);
    if (mo > maxMo) maxMo = mo;
  });
  const prevOf = (mo) => {
    if (!mo) return '';
    const [yy, mm] = mo.split('-').map(Number);
    return mm === 1 ? `${yy - 1}-12` : `${yy}-${String(mm - 1).padStart(2, '0')}`;
  };
  const prevMo = prevOf(maxMo);

  const groups = [...map.values()].map((g) => {
    const rawLastMo = g.last.slice(0, 7);
    const paysOf = (mo) => g.rows.filter((t) => t.amount < 0 && t.date.startsWith(mo)).map((t) => -t.amount).sort((a, b) => b - a);
    let lastMonth = rawLastMo;
    let lastPays = paysOf(rawLastMo);
    // 월중 업데이트 시(예: 15일까지만 반영되어 20·25일 보험료가 아직 안 찍힌 달) 직전 온전한 달 금액을 대표 월납액으로 쓴다
    if (rawLastMo === maxMo && prevMo && g.months.has(prevMo)) {
      const prevPays = paysOf(prevMo);
      if (prevPays.length > lastPays.length) {
        lastMonth = prevMo;
        lastPays = prevPays;
      }
    }
    const active = !prevMo || rawLastMo >= prevMo;
    const isMonthlyPattern = g.months.size >= 3 || (g.months.size >= 2 && g.months.has(maxMo) && g.months.has(prevMo));
    const regular = active && isMonthlyPattern;
    const transferred = !active && g.months.size >= 3;
    return {
      ...g, accounts: [...g.accounts], regular, transferred, lastMonth, lastPays,
      lastTotal: lastPays.reduce((s, a) => s + a, 0),
    };
  }).sort((a, b) => (Number(b.regular) - Number(a.regular)) || (b.total - a.total));
  const regular = groups.filter((g) => g.regular);
  return {
    from, to, groups,
    monthly: regular.reduce((s, g) => s + g.lastTotal, 0),
    total: groups.reduce((s, g) => s + g.total, 0),
    rows: groups.flatMap((g) => g.rows.map((t) => ({ ...t, insurer: g.insurer }))).sort((a, b) => (a.date < b.date ? 1 : -1)),
  };
}


/* ---------- 대출 ---------- */
export const LOAN_TYPES = {
  equal_payment: '원리금균등',
  equal_principal: '원금균등',
  interest_only: '만기일시(이자만)',
};

export function loans() { return state.data.loans || []; }

export function visibleLoans() {
  const u = state.ui.user;
  return loans().filter((l) => u === 'all' || l.owner === u);
}

export function monthsBetween(from, to) {
  const a = new Date(from);
  const b = new Date(to);
  return (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
}

/** 월 납입액: 적어둔 값이 있으면 그대로, 없으면 계산 */
export function loanPayment(loan) {
  if (loan.monthlyPayment) return loan.monthlyPayment;
  const r = (loan.rate || 0) / 100 / 12;
  const n = Math.max(monthsBetween(loan.startDate, loan.endDate), 1);
  if (loan.type === 'interest_only') return Math.round((loan.balance || 0) * r);
  if (loan.type === 'equal_principal') return Math.round((loan.principal || 0) / n + (loan.balance || 0) * r);
  if (!r) return Math.round((loan.principal || 0) / n);
  return Math.round((loan.principal || 0) * r / (1 - (1 + r) ** -n));
}

/**
 * 남은 상환 일정. prepay만큼 지금 갚았다고 가정할 수도 있다.
 * 반환: {rows:[{month, date, interest, principal, balance}], totalInterest, months, endDate}
 */
export function loanSchedule(loan, prepay = 0) {
  const r = (loan.rate || 0) / 100 / 12;
  const pay = loanPayment(loan);
  const start = new Date(loan.balanceDate || new Date().toISOString().slice(0, 10));
  let balance = Math.max((loan.balance || 0) - prepay, 0);
  const n = Math.max(monthsBetween(loan.startDate, loan.endDate), 1);
  const fixedPrincipal = (loan.principal || 0) / n;
  const rows = [];
  let totalInterest = 0;
  for (let m = 1; m <= 720 && balance > 0; m += 1) {
    const interest = Math.round(balance * r);
    let principal;
    if (loan.type === 'interest_only') {
      principal = m >= monthsBetween(loan.balanceDate || loan.startDate, loan.endDate) ? balance : 0;
    } else if (loan.type === 'equal_principal') {
      principal = Math.min(Math.round(fixedPrincipal), balance);
    } else {
      principal = Math.min(pay - interest, balance);
    }
    if (principal <= 0 && loan.type !== 'interest_only') break;   // 납입액이 이자보다 적으면 끝나지 않는다
    balance -= principal;
    totalInterest += interest;
    const date = new Date(start);
    date.setMonth(date.getMonth() + m);
    rows.push({ month: m, date: date.toISOString().slice(0, 10), interest, principal, balance });
  }
  return {
    rows,
    totalInterest,
    months: rows.length,
    endDate: rows.length ? rows[rows.length - 1].date : loan.endDate,
  };
}

export function loanSummary(list = visibleLoans()) {
  const out = {
    count: list.length, principal: 0, balance: 0, payment: 0,
    interestThisMonth: 0, principalThisMonth: 0, remainInterest: 0, lastEnd: '',
  };
  list.forEach((l) => {
    const r = (l.rate || 0) / 100 / 12;
    const pay = loanPayment(l);
    const interest = Math.round((l.balance || 0) * r);
    const sch = loanSchedule(l);
    out.principal += l.principal || 0;
    out.balance += l.balance || 0;
    out.payment += pay;
    out.interestThisMonth += interest;
    out.principalThisMonth += Math.max(pay - interest, 0);
    out.remainInterest += sch.totalInterest;
    if (sch.endDate > out.lastEnd) out.lastEnd = sch.endDate;
  });
  out.paidRatio = out.principal ? (out.principal - out.balance) / out.principal : 0;
  return out;
}


/* ---------- 리포트 ---------- */

/** 매달 반복되는 결제(구독·고정지출)를 찾아낸다 */
export function recurringPayments(txs = visibleTx()) {
  const byMerchant = new Map();
  txs.filter(isSpend).forEach((t) => {
    const key = (t.merchant || '').replace(/\s+/g, '').slice(0, 20);
    if (!key) return;
    const g = byMerchant.get(key) || { name: t.merchant, months: new Set(), total: 0, count: 0, last: '', categoryId: t.categoryId };
    g.months.add(t.date.slice(0, 7));
    g.total += -t.amount;
    g.count += 1;
    if (t.date > g.last) g.last = t.date;
    byMerchant.set(key, g);
  });
  return [...byMerchant.values()]
    .filter((g) => g.months.size >= 3)                 // 세 달 이상 나타나면 반복 결제로 본다
    .map((g) => ({ ...g, monthCount: g.months.size, perMonth: Math.round(g.total / g.months.size) }))
    .sort((a, b) => b.perMonth - a.perMonth);
}

/** 한 달치 자동 리포트 */
export function report(month) {
  const txs = visibleTx();
  const totals = monthTotals(txs);
  const base = fullMonths().filter((m) => m !== month).slice(-3);   // 비교 기준: 최근 온전한 달들
  const cur = totals.get(month) || { 고정비: 0, 변동비: 0, 일회성: 0, income: 0, incomeMain: 0 };
  const avg = (key) => (base.length
    ? base.reduce((sum, m) => sum + (totals.get(m)?.[key] || 0), 0) / base.length : 0);

  const spend = cur.고정비 + cur.변동비;
  const avgSpend = avg('고정비') + avg('변동비');
  const curCats = new Map(categoryTotalsFor(month, txs).map((r) => [r.id, r.amount]));
  const avgCats = new Map();
  categories().forEach((c) => {
    const vals = base.map((m) => (spendMatrix(txs).get(m)?.get(c.id) || 0));
    avgCats.set(c.id, vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0);
  });
  const changes = categories()
    .filter((c) => c.major !== '일회성')
    .map((c) => ({
      id: c.id, name: c.name, major: c.major,
      now: curCats.get(c.id) || 0, avg: avgCats.get(c.id) || 0,
      diff: (curCats.get(c.id) || 0) - (avgCats.get(c.id) || 0),
    }))
    .filter((c) => Math.abs(c.diff) >= 30000)
    .sort((a, b) => b.diff - a.diff);

  const big = txs.filter((t) => t.type === 'expense' && !t.excluded && t.date.startsWith(month)
    && majorOf(t.categoryId) !== '일회성')
    .sort((a, b) => a.amount - b.amount).slice(0, 5)
    .map((t) => ({ date: t.date, merchant: t.merchant, amount: -t.amount, category: categoryName(t.categoryId) }));

  const once = categoryTotalsFor(month, txs).filter((r) => r.major === '일회성');
  const inv = investSummary();
  const loan = loanSummary();
  const fixedRatio = cur.incomeMain ? cur.고정비 / cur.incomeMain : null;
  const surplus = cur.incomeMain - spend;

  return {
    month, base, spend, avgSpend, diff: spend - avgSpend,
    fixed: cur.고정비, variable: cur.변동비, income: cur.incomeMain,
    oneTimeIncome: cur.income - cur.incomeMain, once,
    surplus, fixedRatio, changes, big,
    recurring: recurringPayments(txs).slice(0, 12),
    invest: inv, loan,
    netWorth: inv.total.value + (state.data.otherAssets || []).reduce((a, x) => a + (x.value || 0) * shareOf(x), 0) - loan.balance,
  };
}

/** 사람이 읽는 문장으로 정리 (복사해서 상담·기록에 쓰기 좋게) */
export function reportText(r) {
  const L = [];
  const m = `${r.month.slice(0, 4)}년 ${Number(r.month.slice(5, 7))}월`;
  L.push(`[${m} 가계 리포트]`);
  L.push('');
  L.push(`· 소비 ${won(r.spend)} (고정비 ${won(r.fixed)} + 변동비 ${won(r.variable)})`);
  if (r.avgSpend) L.push(`· 최근 평균 대비 ${r.diff >= 0 ? '+' : ''}${manwon(r.diff)}원 (기준: ${r.base.join(', ')})`);
  L.push(`· 정기 수입 ${won(r.income)} → 남는 돈 ${won(r.surplus, { sign: true })}`);
  if (r.fixedRatio != null) L.push(`· 수입 대비 고정비 ${pct(r.fixedRatio)}`);
  if (r.oneTimeIncome) L.push(`· 일회성 유입 ${won(r.oneTimeIncome)} (따로 계산)`);
  if (r.once.length) L.push(`· 일회성 지출: ${r.once.map((o) => `${o.name} ${manwon(o.amount)}원`).join(', ')}`);
  L.push('');
  const up = r.changes.filter((c) => c.diff > 0).slice(0, 3);
  const down = r.changes.filter((c) => c.diff < 0).slice(-3).reverse();
  if (up.length) L.push(`· 늘어난 항목: ${up.map((c) => `${c.name} +${manwon(c.diff)}원`).join(', ')}`);
  if (down.length) L.push(`· 줄어든 항목: ${down.map((c) => `${c.name} ${manwon(c.diff)}원`).join(', ')}`);
  if (r.big.length) {
    L.push('');
    L.push(`· 큰 지출: ${r.big.map((b) => `${b.merchant} ${manwon(b.amount)}원`).join(', ')}`);
  }
  if (r.recurring.length) {
    const sum = r.recurring.reduce((a, x) => a + x.perMonth, 0);
    L.push(`· 매달 반복되는 결제 ${r.recurring.length}건, 월 ${won(sum)}`);
  }
  L.push('');
  L.push(`· 투자: 원금 ${won(r.invest.total.principal)} → 평가 ${won(r.invest.total.value)} (${pct(r.invest.total.rate)})`);
  if (r.loan.count) {
    L.push(`· 대출: 잔액 ${won(r.loan.balance)}, 금리 적용 월 이자 ${won(r.loan.interestThisMonth)}, 월 납입 ${won(r.loan.payment)}`);
  }
  L.push(`· 순자산(부동산 등 기록 자산 포함 − 대출): ${won(r.netWorth)}`);
  return L.join('\n');
}


/* ---------- 달력 ---------- */
/** 날짜별 소비 합계 (YYYY-MM-DD → 원) */
export function dayTotals(month, txs = visibleTx()) {
  const out = new Map();
  txs.filter((t) => isSpend(t) && t.date.startsWith(month)).forEach((t) => {
    out.set(t.date, (out.get(t.date) || 0) + -t.amount);
  });
  return out;
}

/** 달력 칸에 들어갈 짧은 금액 (8,500 / 3.2만 / 299만 / 7.2억) */
export function shortWon(n) {
  if (!n) return '';
  const a = Math.abs(n);
  if (a >= 100000000) return `${(n / 100000000).toFixed(1).replace(/\.0$/, '')}억`;
  if (a >= 1000000) return `${Math.round(n / 10000)}만`;
  if (a >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}만`;
  return n.toLocaleString('ko-KR');
}

/* ---------- 월말 정리 ---------- */
// kind: upload(파일 올리기) / holdings(투자 평가금액 여러 개) / asset(자산 하나의 금액)
// get: 매달 받아 둘 자료 (드라이브 '자료/YYYY.MM' 폴더에 넣는다). optional: 있을 때만 — 완료 개수에 넣지 않는다
export const DEFAULT_CHECKLIST = [
  { id: 'bank_shinhan', name: '신한은행', kind: 'upload', hint: '입출금 거래내역', get: '거래내역 PDF (기간: 지난번 받은 날부터 오늘까지)' },
  { id: 'card_shinhan', name: '신한카드', kind: 'upload', hint: '이용내역 엑셀', get: '이용내역 엑셀(.xlsx)' },
  { id: 'card_hyundai', name: '현대카드', kind: 'upload', hint: '이용내역 또는 명세서(.xls)', get: '본인·가족 이용내역(.xls) 또는 이용대금명세서' },
  { id: 'bank_shinhan_wife', name: '신한은행 (아내)', kind: 'upload', hint: '아내 통장 거래내역', get: '아내 통장 거래내역 엑셀(.xls) — 지난번 받은 날부터 오늘까지' },
  { id: 'card_shinhan_wife', name: '신한카드 (아내)', kind: 'upload', hint: '아내 카드 명세서', get: '아내 카드 이용대금명세서(.xls)' },
  { id: 'card_samsung', name: '삼성카드', kind: 'upload', hint: '개인·법인 이용내역', get: '개인·법인 이용내역 엑셀(.xlsx) — 법인은 회사 경비라 소비에서 뺍니다' },
  { id: 'bank_jeonbuk', name: '전북은행', kind: 'holdings', group: 'jeonbuk', hint: '펀드·외화예금 평가금액', alsoUpload: true,
    get: 'PDF 4개: 저축예금 거래내역 · 외화예금 거래내역 · 외화 잔고(원화 환산액) · 펀드 평가금액(통합계좌 조회)' },
  { id: 'kis', name: '한국투자증권', kind: 'asset', match: '연금저축|한국투자', hint: '연금저축 평가금액과 원금', alsoUpload: true, withPrincipal: true,
    get: '앱의 총자산 화면과 펀드 잔고 화면 캡처' },
  { id: 'crypto', name: '업비트', kind: 'holdings', group: 'crypto', hint: '코인 평가금액', optional: true,
    get: '투자손익 상세(월별 입금·출금) 캡처 — 코인이 있을 때만' },
  { id: 'crypto_wife', name: '업비트 (아내)', kind: 'holdings', group: 'crypto_wife', hint: '아내 코인 평가금액',
    get: '아내 업비트 보유자산 화면 캡처 + 케이뱅크 거래내역(엑셀)' },
  { id: 'apt', name: '아파트 시세', kind: 'asset', match: '아파트', hint: 'KB시세나 실거래가', get: 'KB시세나 최근 실거래가 (금액만 알려줘도 됨)' },
  { id: 'housing_sub', name: '주택청약', kind: 'asset', match: '청약', hint: '지금까지 넣은 총액', get: '청약 통장 총 납입액 캡처' },
  { id: 'metlife', name: '변액유니버셜', kind: 'asset', match: '변액', hint: '보험사 앱의 적립금', get: '메트라이프 앱의 적립금 화면 캡처' },
];

export function checklist() {
  return state.data.checklist?.length ? state.data.checklist : DEFAULT_CHECKLIST;
}

export function monthStatus(month) {
  state.data.monthly ||= {};
  return (state.data.monthly[month] ||= {});
}

export function findAsset(item) {
  const assets = state.data.otherAssets || [];
  const re = item.match ? new RegExp(item.match) : null;
  const hit = (a) => (re ? re.test(a.name) : a.name === item.name);
  if (state.ui?.user && state.ui.user !== 'all') {
    const owned = assets.find((a) => a.owner === state.ui.user && hit(a));
    if (owned) return owned;
  }
  return assets.find(hit) || null;
}

/* ---------- 증여 ---------- */
// 세율·공제는 상속세 및 증여세법 기준(2026). 참고용 계산이며 최종 판단은 세무사 확인.
export const GIFT_RULES = {
  // [과세표준 상한, 세율, 누진공제]
  brackets: [[1e8, 0.1, 0], [5e8, 0.2, 1e7], [1e9, 0.3, 6e7], [3e9, 0.4, 1.6e8], [Infinity, 0.5, 4.6e8]],
  limits: { direct: 5e7, other: 1e7, birth: 1e8, spouse: 6e8 },   // 직계존속(10년), 기타친족(10년), 혼인·출산(평생), 배우자(10년)
  creditRate: 0.03,                                                // 기한 내 신고세액공제
  loanRate: 0.046,       // 가족 간 차용의 법정 적정이자율 (상증법 시행규칙)
  loanFree: 1e7,         // 1년 이자 혜택(적정이자 − 실제 이자)이 이보다 적으면 증여로 보지 않는다 (상증법 §41의4)
};
// 받은 사람 쪽에서 본 관계
export const GIFT_RELATIONS = ['부', '모', '조부', '조모', '배우자', '장인', '장모', '시부', '시모', '기타친족'];
const giftClass = (rel) => (['부', '모', '조부', '조모'].includes(rel) ? 'direct' : rel === '배우자' ? 'spouse' : 'other');

/** 증여세 산출세액 (과세표준 → 세액) */
export function giftTax(base) {
  if (!(base > 0)) return 0;
  const [, rate, ded] = GIFT_RULES.brackets.find(([upto]) => base <= upto);
  return Math.round(base * rate - ded);
}

/** 지금 과세표준이 속한 세율 구간과, 그 구간에서 더 받을 수 있는 금액 */
export function giftBracket(base) {
  const b = Math.max(0, base || 0);
  const i = GIFT_RULES.brackets.findIndex(([upto]) => b < upto);
  const [upto, rate] = GIFT_RULES.brackets[i];
  return { rate, upto, room: upto === Infinity ? null : upto - b };
}

export function giftList() {
  return (state.data.gifts || []).filter((g) => !g.deleted).sort((a, b) => a.date.localeCompare(b.date));
}

/** 10년 합산 묶음: 부모님(부·모)은 한 사람으로 본다(상증법 §47②). 조부모도 부부 합산. 그 밖에는 증여자별 */
export function giftGroupKey(g) {
  const who = ['부', '모'].includes(g.relation) ? '부모' : ['조부', '조모'].includes(g.relation) ? '조부모' : g.giver;
  return `${g.receiver}|${who}`;
}

const addYears = (iso, n) => `${Number(iso.slice(0, 4)) + n}${iso.slice(4)}`;

/** 증여 현황: 받은 사람별·합산 묶음별 누적, 지금 과세표준·세율 구간, 공제 사용 */
export function giftStatus(receiver = 'all', asOf = new Date().toISOString().slice(0, 10)) {
  const list = giftList().filter((g) => receiver === 'all' || g.receiver === receiver);
  const from = addYears(asOf, -10);             // 이 날 이후 증여만 10년 합산에 들어간다
  const groups = new Map();
  list.forEach((g) => {
    const k = giftGroupKey(g);
    if (!groups.has(k)) groups.set(k, { key: k, receiver: g.receiver, givers: [], relation: g.relation, items: [] });
    const gr = groups.get(k);
    if (!gr.givers.includes(g.giver)) gr.givers.push(g.giver);
    gr.items.push(g);
  });
  const order = (state.data.users || []).map((u) => u.id);
  const out = [...groups.values()].sort((a, b) => order.indexOf(a.receiver) - order.indexOf(b.receiver)).map((gr) => {
    const inWin = gr.items.filter((g) => g.date >= from);
    const last = gr.items[gr.items.length - 1];                    // 가장 최근 신고(또는 예상)
    const dropped = gr.items.filter((g) => g.date < from && g.date <= last.date);
    const base = last.date >= from ? (Number(last.base) || 0) : 0;
    const next = inWin[0];
    return {
      ...gr,
      cls: giftClass(gr.relation),
      total: gr.items.reduce((s, g) => s + (Number(g.amount) || 0), 0),
      paid: gr.items.reduce((s, g) => s + (Number(g.paid) || 0), 0),
      window: inWin.reduce((s, g) => s + (Number(g.amount) || 0), 0),
      base,
      prevTax: last.date >= from ? (Number(last.calcTax) || 0) : 0,  // 다음 증여 때 빼주는 기납부세액
      bracket: giftBracket(base),
      nextDrop: next ? { date: addYears(next.date, 10), amount: Number(next.amount) || 0 } : null,
      changedWindow: dropped.length > 0 && last.date >= from,         // 마지막 신고 뒤로 합산에서 빠진 증여가 있음
      estimated: gr.items.some((g) => g.status === '예상'),
    };
  });
  // 받은 사람별 공제 사용 (직계·기타친족은 10년, 혼인·출산은 평생). 같은 묶음 안에서는 마지막 신고의 공제가 누적 기준
  const recv = [...new Set(list.map((g) => g.receiver))].map((id) => {
    const mine = out.filter((o) => o.receiver === id);
    const lastOf = (o) => o.items[o.items.length - 1];
    const used = (cls, field) => mine.filter((o) => o.cls === cls && lastOf(o).date >= from)
      .reduce((s, o) => s + (Number(lastOf(o)[field]) || 0), 0);
    const items = list.filter((g) => g.receiver === id);
    const total = items.reduce((s, g) => s + (Number(g.amount) || 0), 0);
    const paid = items.reduce((s, g) => s + (Number(g.paid) || 0), 0);
    return {
      id, total, paid, count: items.length, rate: total ? paid / total : 0,
      direct: used('direct', 'deductDirect'),
      other: used('other', 'deductOther'),
      birth: Math.max(0, ...items.map((g) => Number(g.deductBirth) || 0)),
    };
  });
  const total = list.reduce((s, g) => s + (Number(g.amount) || 0), 0);
  const paid = list.reduce((s, g) => s + (Number(g.paid) || 0), 0);
  return { groups: out, receivers: recv, total, paid, count: list.length, rate: total ? paid / total : 0 };
}

/** 새 증여의 예상 세액. 같은 묶음의 마지막 신고 위에 얹는다고 보고 계산한다 (합산 제외·공제 변화는 세무사 확인) */
export function giftEstimate({ date, receiver, giver, relation, amount }) {
  const g0 = { date, receiver, giver, relation };
  const key = giftGroupKey(g0);
  const prev = giftList().filter((g) => giftGroupKey(g) === key && g.date <= date);
  const from = addYears(date, -10);
  const last = prev.filter((g) => g.date >= from).pop();
  const amt = Number(amount) || 0;
  let base;
  let ded = { deductDirect: 0, deductOther: 0, deductBirth: 0 };
  if (last) {
    // 공제는 이미 앞 신고에서 반영돼 있으므로 받은 금액이 그대로 과세표준에 더해진다
    base = (Number(last.base) || 0) + amt;
    ded = { deductDirect: last.deductDirect || 0, deductOther: last.deductOther || 0, deductBirth: last.deductBirth || 0 };
  } else {
    // 처음 받는 묶음: 같은 종류 공제 중 10년 안에 다른 사람에게서 쓴 만큼 빼고 남은 공제
    const cls = giftClass(relation);
    const st = giftStatus(receiver, date).receivers.find((r) => r.id === receiver);
    const field = cls === 'direct' ? 'deductDirect' : cls === 'other' ? 'deductOther' : null;
    const limit = cls === 'spouse' ? GIFT_RULES.limits.spouse : GIFT_RULES.limits[cls];
    const usedAlready = st ? (cls === 'direct' ? st.direct : cls === 'other' ? st.other : 0) : 0;
    const d = Math.min(amt, Math.max(0, limit - usedAlready));
    if (field) ded[field] = d;
    base = Math.max(0, amt - d);
  }
  const surcharge = ['조부', '조모'].includes(relation) ? 1.3 : 1;     // 세대생략 할증 30%
  const calcTax = Math.round(giftTax(base) * surcharge);
  const prevTax = last ? Number(last.calcTax) || 0 : 0;
  const credit = Math.max(0, Math.round((calcTax - prevTax) * GIFT_RULES.creditRate));
  const paid = Math.max(0, calcTax - prevTax - credit);
  return {
    ...ded, addBack: last ? Number(last.taxable) || 0 : 0, taxable: (last ? Number(last.taxable) || 0 : 0) + amt,
    // 이번 증여의 맨 위 금액에 붙는 세율 (과세표준이 구간 끝과 같으면 그 구간 세율)
    base, rate: `${Math.round(GIFT_RULES.brackets.find(([upto]) => base <= upto)[1] * 100)}%`, calcTax, prevTax, credit, paid,
    droppedSinceLast: prev.some((g) => g.date < from),
  };
}

/* ---------- 가족 간 차용 (대출 목록에서 family 표시가 된 것) ---------- */
export function familyLoans() {
  return (state.data.loans || []).filter((l) => l.family);
}

/** 무이자·저리 가족 차용이 증여로 보이지 않는지: 1년 이자 혜택, 한도, 만기·갱신까지 남은 날 */
export function familyLoanInfo(l, asOf = new Date().toISOString().slice(0, 10)) {
  const gap = Math.max(0, GIFT_RULES.loanRate - (Number(l.rate) || 0) / 100);
  const benefit = Math.round((Number(l.balance) || 0) * gap);                 // 1년 이자 혜택
  const limit = gap ? Math.floor(GIFT_RULES.loanFree / gap) : null;          // 이 금액까지는 증여로 보지 않음
  const days = (d) => (d ? Math.round((new Date(d) - new Date(asOf)) / 86400000) : null);
  return { benefit, limit, taxable: benefit >= GIFT_RULES.loanFree, toEnd: days(l.endDate), toRenew: days(l.renewPlan) };
}

/** 증여가 10년 합산에서 빠지는 날 */
export function giftDropDate(g) {
  return addYears(g.date, 10);
}

/* ---------- 카드별 월간 사용량 추세 ---------- */
export function cardMonthlyTrends({ anchorMonth = null, count = 6, includeOnce = false } = {}) {
  const allMos = months();
  if (!allMos.length) return { months: [], cards: [], monthTotals: [], onceExcludedSum: 0 };
  const endIdx = anchorMonth && allMos.includes(anchorMonth) ? allMos.indexOf(anchorMonth) : allMos.length - 1;
  const recentMos = allMos.slice(Math.max(0, endIdx - count + 1), endIdx + 1);
  const yearMos = new Set(allMos.slice(Math.max(0, endIdx - 11), endIdx + 1));

  const cardAccts = new Map();
  (state.data.accounts || []).forEach((a) => {
    if (a.type === 'card') cardAccts.set(a.id, a);
  });

  const byCard = new Map();
  let onceExcludedSum = 0;
  visibleTx().forEach((t) => {
    if (!isSpend(t) || !t.accountId) return;
    const acct = cardAccts.get(t.accountId);
    if (!acct) return;
    const mo = t.date.slice(0, 7);
    if (!yearMos.has(mo) && !recentMos.includes(mo)) return;
    const amt = -t.amount;
    if (!includeOnce && majorOf(t.categoryId) === '일회성') {
      if (recentMos.includes(mo)) onceExcludedSum += amt;
      return;
    }
    let rec = byCard.get(acct.id);
    if (!rec) {
      rec = {
        id: acct.id,
        name: acct.name,
        shortName: String(acct.name || '').replace(/\s*\(.*?\)\s*/g, '').trim() || acct.name,
        owner: acct.owner,
        byMonth: new Map(),
        yearTotal: 0,
      };
      byCard.set(acct.id, rec);
    }
    if (yearMos.has(mo)) rec.yearTotal += amt;
    rec.byMonth.set(mo, (rec.byMonth.get(mo) || 0) + amt);
  });

  const cards = [...byCard.values()]
    .map((c) => {
      const monthly = recentMos.map((m) => Math.round(c.byMonth.get(m) || 0));
      const recentSum = monthly.reduce((s, v) => s + v, 0);
      const activeMonths = monthly.filter((v) => v > 0).length || recentMos.length || 1;
      const uLabel = state.ui.user === 'all' && c.owner && c.owner !== 'both' ? userName(c.owner) : '';
      return {
        id: c.id,
        name: c.name,
        shortName: c.shortName,
        chartLabel: uLabel ? `${c.shortName}·${uLabel}` : c.shortName,
        owner: c.owner,
        monthly,
        recentSum,
        avg: Math.round(recentSum / activeMonths),
        yearTotal: Math.round(c.yearTotal),
        lastAmt: monthly[monthly.length - 1] || 0,
      };
    })
    .filter((c) => c.recentSum !== 0 || c.yearTotal !== 0)
    .sort((a, b) => (b.recentSum - a.recentSum) || (b.yearTotal - a.yearTotal));

  const monthSums = recentMos.map((_, mi) => cards.reduce((s, c) => s + (c.monthly[mi] || 0), 0));
  return { months: recentMos, cards, monthTotals: monthSums, yearMonthCount: yearMos.size, onceExcludedSum: Math.round(onceExcludedSum) };
}

/* ---------- 실시간 시세 매핑 · 물타기(추가 매수) 시뮬레이터 ---------- */
// 공모펀드 상품명 기반 기본 온라인 선취형(A-e) 표준코드 자동 매칭 (신규 펀드는 앱 내 네이버 검색으로 직접 지정 가능)
const PUBLIC_FUND_AE_CODES = [
  ['미래에셋코어테크', 'K55301CW6391'],
  ['필승코리아', 'K55232C99485'],
  ['패러다임코리아', 'KR5210AG4747'],
];

export function resolveFundCode(h) {
  if (!h) return '';
  if (h.fundCode) return String(h.fundCode).trim().toUpperCase();
  if (h.kind !== 'fund') return '';
  const nm = String(h.name || '').replace(/\s+/g, '');
  const hit = PUBLIC_FUND_AE_CODES.find(([kw]) => nm.includes(kw));
  return hit ? hit[1] : '';
}

export function resolveCoinSymbol(h) {
  if (!h) return '';
  if (h.coinSymbol) return String(h.coinSymbol).trim().toUpperCase();
  const nm = String(h.name || '');
  if (/비트코인|\bBTC\b/i.test(nm)) return 'BTC';
  if (/스텔라루멘|\bXLM\b/i.test(nm)) return 'XLM';
  if (/이더리움|\bETH\b/i.test(nm)) return 'ETH';
  return '';
}

export function naverMarketUrl(h) {
  if (!h) return '';
  if (h.kind === 'fx') return 'https://m.stock.naver.com/marketindex/exchange/FX_USDKRW';
  const fCode = resolveFundCode(h);
  if (fCode) return `https://m.stock.naver.com/domestic/fund/${encodeURIComponent(fCode)}/total`;
  const cSym = resolveCoinSymbol(h);
  if (cSym) return `https://upbit.com/exchange?code=CRIX.UPBIT.KRW-${encodeURIComponent(cSym)}`;
  if (h.kind === 'fund' && h.name) return `https://m.stock.naver.com/search?q=${encodeURIComponent(h.name)}`;
  return '';
}

/**
 * 보유 항목(펀드·외화·코인)에 실시간 시세(state.market.data)를 결합해
 * 현재 기준가, 내 추정 평단 기준가, 실시간 추정 평가금액을 계산한다.
 */
export function holdingLiveMetrics(h, marketData = state.market?.data) {
  if (!h) return null;
  const grp = h.group || 'jeonbuk';
  const sh = groupShare(grp);
  const savedVal = Math.round((Number(h.value) || 0) * sh);
  const savedPrin = h.appPrincipal ? Math.round(Number(h.appPrincipal) * sh) : 0;
  const url = naverMarketUrl(h);

  if (h.kind === 'fund') {
    const code = resolveFundCode(h);
    const q = code ? marketData?.funds?.[code] : null;
    if (!q || !q.basePrice) return { kind: 'fund', code, naverUrl: url, linked: !!code, live: false };
    const valDate = state.data?.investment?.valuationDate || '';
    const isNewerThanSaved = !valDate || !q.tradeDate || q.tradeDate > valDate;
    const refPrice = isNewerThanSaved ? (q.refPrice > 0 ? q.refPrice : q.basePrice) : q.basePrice;
    const myAvgNav = (savedPrin > 0 && savedVal > 0) ? (refPrice * (savedPrin / savedVal)) : null;
    const liveVal = (isNewerThanSaved && savedVal > 0) ? Math.round(savedVal * (q.basePrice / refPrice)) : savedVal;
    const liveProfit = savedPrin > 0 ? liveVal - savedPrin : null;
    const liveRate = savedPrin > 0 ? liveProfit / savedPrin : null;
    return {
      kind: 'fund',
      code,
      linked: true,
      live: true,
      naverUrl: url,
      officialName: q.fundName || h.fundOfficialName || h.name,
      basePrice: q.basePrice,
      changePrice: q.changePrice,
      changeRate: q.changeRate,
      tradeDate: q.tradeDate,
      refPrice,
      myAvgNav,
      savedPrin,
      savedVal,
      liveVal,
      liveProfit,
      liveRate,
      totalFee: q.totalFee,
      companyName: q.companyName,
    };
  }

  if (h.kind === 'fx') {
    const fx = marketData?.fx;
    const usd = (Number(h.usd) || 0) * sh;
    if (!fx?.price || !(usd > 0)) return { kind: 'fx', naverUrl: url, live: false };
    const liveVal = Math.round(usd * fx.price);
    return {
      kind: 'fx',
      live: true,
      naverUrl: url,
      rate: fx.price,
      changePrice: fx.changePrice,
      changeRate: fx.changeRate,
      tradedAt: fx.tradedAt,
      source: fx.source,
      usd,
      savedVal,
      liveVal,
    };
  }

  const sym = resolveCoinSymbol(h);
  if (sym) {
    const cq = marketData?.coins?.[sym];
    if (!cq?.price) return { kind: 'crypto', symbol: sym, naverUrl: url, live: false };
    const qty = h.coinQty != null ? Number(h.coinQty) * sh : null;
    const liveVal = qty != null ? Math.round(qty * cq.price) : savedVal;
    const myAvgNav = (qty && qty > 0 && savedPrin > 0)
      ? (savedPrin / qty)
      : (savedPrin > 0 && savedVal > 0 ? cq.price * (savedPrin / savedVal) : null);
    const liveProfit = savedPrin > 0 && liveVal > 0 ? liveVal - savedPrin : null;
    const liveRate = savedPrin > 0 && liveVal > 0 ? liveProfit / savedPrin : null;
    return {
      kind: 'crypto',
      symbol: sym,
      live: true,
      naverUrl: url,
      price: cq.price,
      changePrice: cq.changePrice,
      changeRate: cq.changeRate,
      qty,
      myAvgNav,
      savedPrin,
      savedVal,
      liveVal,
      liveProfit,
      liveRate,
      source: cq.source,
    };
  }
  return null;
}

export function dcaTargets() {
  const inv = state.data.investment || { holdings: [], flows: [] };
  const s = investSummary();
  const mkt = state.market?.data || null;
  const out = [];
  let jbFundPrin = 0;
  let jbFundVal = 0;
  let jbFundCount = 0;
  let jbCash = 0;

  (inv.holdings || []).forEach((h, idx) => {
    const grp = h.group || 'jeonbuk';
    const sh = groupShare(grp);
    if (!sh) return;
    const savedVal = Math.round((Number(h.value) || 0) * sh);
    if (h.kind === 'cash' && grp === 'jeonbuk') {
      jbCash += savedVal;
      return;
    }
    if (savedVal <= 0 || h.kind === 'fx' || h.kind === 'cash') return;
    let prin = h.appPrincipal ? Math.round(Number(h.appPrincipal) * sh) : 0;
    if (!prin) {
      const same = (inv.holdings || []).filter((x) => (x.group || 'jeonbuk') === grp);
      if (same.length === 1 && s.groups[grp]?.principal > 0) prin = s.groups[grp].principal;
    }
    if (prin <= 0) return;

    const lm = holdingLiveMetrics(h, mkt);
    const curVal = lm?.live && lm.liveVal > 0 ? lm.liveVal : savedVal;
    const liveNav = lm?.live ? (lm.basePrice || lm.price || null) : null;
    const myAvgNav = lm?.live && lm.myAvgNav ? lm.myAvgNav : 1000;
    const curNav = liveNav || (1000 * (curVal / prin));

    if (grp === 'jeonbuk' && h.kind === 'fund') {
      jbFundPrin += prin;
      jbFundVal += curVal;
      jbFundCount += 1;
    }
    out.push({
      id: `hold_${idx}`,
      holdIdx: idx,
      name: h.name,
      officialName: lm?.officialName || h.name,
      sub: h.account || groupLabel(grp),
      principal: prin,
      value: curVal,
      savedValue: savedVal,
      myAvgNav,
      curNav,
      isLive: !!liveNav,
      navUnit: liveNav ? '원' : 'pt',
      navDate: lm?.tradeDate || inv.valuationDate || '',
      naverUrl: lm?.naverUrl || naverMarketUrl(h),
    });
  });

  if (jbFundCount >= 2) {
    out.push({
      id: 'jb_funds_all',
      name: `전북은행 펀드 ${jbFundCount}종 합산 (은행 매수원금 기준)`,
      officialName: `전북은행 펀드 ${jbFundCount}종 합산`,
      sub: '개별 펀드 매수원금·실시간 평가액 합계',
      principal: jbFundPrin,
      value: jbFundVal,
      savedValue: jbFundVal,
      myAvgNav: 1000,
      curNav: 1000 * (jbFundVal / jbFundPrin),
      isLive: !!mkt,
      navUnit: 'pt',
      navDate: inv.valuationDate || '',
      naverUrl: '',
    });
  }
  if (s.fund && s.fund.principal > 0 && s.fund.value > 0) {
    out.push({
      id: 'jb_net_inflow',
      name: '전북은행 펀드+저축 전체 (실제 순투입 원금 기준)',
      officialName: '전북은행 펀드+저축 전체',
      sub: '재투자 제외 실제 입출금 원금 기준',
      principal: s.fund.principal,
      value: s.fund.value,
      savedValue: s.fund.value,
      myAvgNav: 1000,
      curNav: 1000 * (s.fund.value / s.fund.principal),
      isLive: false,
      navUnit: 'pt',
      navDate: inv.valuationDate || '',
      naverUrl: '',
    });
  }

  (state.data.otherAssets || []).forEach((a, idx) => {
    const nm = a.name || '';
    if (/아파트|주택|빌라|오피스텔|토지|부동산|청약/.test(nm)) return;
    const sh = shareOf(a);
    if (!sh) return;
    const prin = Math.round((Number(a.principal) || 0) * sh);
    const val = Math.round((Number(a.value) || 0) * sh);
    if (prin <= 0 || val <= 0) return;
    out.push({
      id: `other_${idx}`,
      name: nm,
      officialName: nm,
      sub: a.memo || '기타 투자자산',
      principal: prin,
      value: val,
      savedValue: val,
      myAvgNav: 1000,
      curNav: 1000 * (val / prin),
      isLive: false,
      navUnit: 'pt',
      navDate: a.updatedAt || inv.valuationDate || '',
      naverUrl: '',
    });
  });

  return { targets: out, cashAvailable: jbCash, valuationDate: inv.valuationDate || '' };
}

/**
 * 실시간 기준가·내 추정 평균 기준가 자동 반영 물타기(추가 매수) 시뮬레이션
 */
export function dcaSimulate({ principal, value, addAmount = 10000000, myAvgNav = 1000, curNav = null, targetRatePct = -20 }) {
  const P0 = Math.max(1, Number(principal) || 0);
  const V0 = Math.max(1, Number(value) || 0);
  const A = Math.max(0, Number(addAmount) || 0);

  const baseMyNav = Number(myAvgNav) > 0 ? Number(myAvgNav) : 1000;
  const curBuyNav = Number(curNav) > 0 ? Number(curNav) : baseMyNav * (V0 / P0);

  const units0 = P0 / baseMyNav;
  const addUnits = curBuyNav > 0 ? A / curBuyNav : 0;
  const units1 = units0 + addUnits;
  const newAvgNav = units1 > 0 ? (P0 + A) / units1 : baseMyNav;
  const avgNavDropRate = baseMyNav > 0 ? (newAvgNav - baseMyNav) / baseMyNav : 0;

  const profit0 = V0 - P0;
  const rate0 = profit0 / P0;
  const P1 = P0 + A;
  const V1 = V0 + A;
  const profit1 = V1 - P1;
  const rate1 = profit1 / P1;
  const rateDiff = rate1 - rate0;

  const breakEven0 = profit0 < 0 ? (P0 - V0) / V0 : 0;
  const breakEven1 = profit1 < 0 ? (P1 - V1) / V1 : 0;

  const tgt = (Number(targetRatePct) || -20) / 100;
  let requiredForTarget = null;
  if (profit0 < 0 && tgt < 0 && rate0 < tgt) {
    requiredForTarget = Math.max(0, Math.round((P0 - V0) / Math.abs(tgt) - P0));
  } else if (profit0 < 0 && tgt < 0 && rate0 >= tgt) {
    requiredForTarget = 0;
  }

  const scenarios = [-0.10, 0.10, 0.20, 0.30, 0.50].map((g) => {
    const v0f = Math.round(V0 * (1 + g));
    const pf0f = v0f - P0;
    const r0f = pf0f / P0;
    const v1f = Math.round(V1 * (1 + g));
    const pf1f = v1f - P1;
    const r1f = pf1f / P1;
    return {
      move: g,
      navFuture: curBuyNav * (1 + g),
      holdVal: v0f,
      holdProfit: pf0f,
      holdRate: r0f,
      dcaVal: v1f,
      dcaProfit: pf1f,
      dcaRate: r1f,
      extraGain: pf1f - pf0f,
    };
  });

  return {
    P0, V0, A, P1, V1,
    baseMyNav, curBuyNav, newAvgNav, avgNavDropRate,
    profit0, rate0, profit1, rate1, rateDiff,
    breakEven0, breakEven1,
    targetRate: tgt, requiredForTarget,
    scenarios,
  };
}

/* ---------- 카드별 기간 결제 총액 · 실적 인정 추정 조회 ---------- */
export function cardPerfTargets() {
  const accts = (state.data.accounts || []).filter((a) => a.type === 'card' && !/법인/.test(a.name || ''));
  const txs = (state.data.transactions || []).filter((t) => !t.deleted && !t.excluded && t.type === 'expense' && t.accountId);

  const stats = new Map();
  txs.forEach((t) => {
    const s = stats.get(t.accountId) || { count: 0, first: '9999-99-99', last: '', sum: 0 };
    s.count += 1;
    s.sum += -t.amount;
    if (t.date < s.first) s.first = t.date;
    if (t.date > s.last) s.last = t.date;
    stats.set(t.accountId, s);
  });

  const guessGoal = (nm) => {
    if (/본보이|메리어트|프레스티지/i.test(nm)) return 12000000;
    if (/현대|아멕스|Platinum/i.test(nm)) return 500000;
    if (/EV|신한/i.test(nm)) return 300000;
    return 500000;
  };

  const singleTargets = accts
    .map((a) => {
      const st = stats.get(a.id) || { count: 0, first: '', last: '', sum: 0 };
      const short = String(a.name || '').replace(/\s*\(.*?\)\s*/g, '').trim() || a.name;
      const ownerLbl = a.owner ? userName(a.owner) : '';
      return {
        id: a.id,
        isGroup: false,
        label: ownerLbl && !a.name.includes(ownerLbl) ? `${a.name} (${ownerLbl})` : a.name,
        shortLabel: short,
        owner: a.owner || '',
        ownerLabel: ownerLbl,
        accountIds: [a.id],
        count: st.count,
        firstDate: st.first === '9999-99-99' ? '' : st.first,
        lastDate: st.last,
        totalSum: st.sum,
        defaultGoal: guessGoal(a.name || ''),
        isAnnualCard: /본보이|메리어트|프레스티지/i.test(a.name || ''),
      };
    })
    .filter((x) => x.count > 0 || !/체크/.test(x.label))
    .sort((a, b) => (b.lastDate || '').localeCompare(a.lastDate || '') || (b.totalSum - a.totalSum));

  const out = [...singleTargets];

  const hyundaiCards = singleTargets.filter((c) => /현대|아멕스|Platinum/i.test(c.label));
  if (hyundaiCards.length >= 2) {
    const firsts = hyundaiCards.map((c) => c.firstDate).filter(Boolean).sort();
    const lasts = hyundaiCards.map((c) => c.lastDate).filter(Boolean).sort();
    out.push({
      id: 'grp_hyundai',
      isGroup: true,
      label: '현대카드 합산 (본인·가족·하이패스)',
      shortLabel: '현대카드 합산',
      owner: 'all',
      ownerLabel: '부부 합산',
      accountIds: hyundaiCards.map((c) => c.id),
      count: hyundaiCards.reduce((s, c) => s + c.count, 0),
      firstDate: firsts[0] || '',
      lastDate: lasts[lasts.length - 1] || '',
      totalSum: hyundaiCards.reduce((s, c) => s + c.totalSum, 0),
      defaultGoal: 500000,
      isAnnualCard: false,
    });
  }

  if (singleTargets.length >= 2) {
    const firsts = singleTargets.map((c) => c.firstDate).filter(Boolean).sort();
    const lasts = singleTargets.map((c) => c.lastDate).filter(Boolean).sort();
    out.push({
      id: 'grp_all_cards',
      isGroup: true,
      label: '전체 개인카드 합산',
      shortLabel: '전체 카드',
      owner: 'all',
      ownerLabel: '전체',
      accountIds: singleTargets.map((c) => c.id),
      count: singleTargets.reduce((s, c) => s + c.count, 0),
      firstDate: firsts[0] || '',
      lastDate: lasts[lasts.length - 1] || '',
      totalSum: singleTargets.reduce((s, c) => s + c.totalSum, 0),
      defaultGoal: 2000000,
      isAnnualCard: false,
    });
  }

  return out;
}

export function cardPeriodSummary({
  targetId,
  fromDate = '',
  toDate = '',
  excludeAnnualFee = true,
  excludeTax = true,
  excludeHousing = false,
  excludeInsurance = false,
} = {}) {
  const targets = cardPerfTargets();
  const target = targets.find((t) => t.id === targetId) || targets[0] || null;
  if (!target) {
    return {
      target: null, targets, fromDate, toDate, grossSum: 0, recognizedSum: 0, excludedSum: 0,
      exclDetail: { annualFee: 0, tax: 0, housing: 0, insurance: 0 },
      rows: [], byMonth: [], byCat: [], count: 0, recognizedCount: 0,
    };
  }

  const idSet = new Set(target.accountIds);
  const pool = target.id === 'grp_all_cards'
    ? visibleTx()
    : (state.data.transactions || []).filter((t) => !t.deleted);

  let grossSum = 0;
  let recognizedSum = 0;
  let recognizedCount = 0;
  const exclDetail = { annualFee: 0, tax: 0, housing: 0, insurance: 0 };
  const byMonthMap = new Map();
  const byCatMap = new Map();
  const rows = [];

  pool.forEach((t) => {
    if (t.deleted || t.excluded || t.type !== 'expense' || !idSet.has(t.accountId)) return;
    if (fromDate && t.date < fromDate) return;
    if (toDate && t.date > toDate) return;

    const amt = -t.amount;
    grossSum += amt;

    const merch = t.merchant || '';
    const isAnnual = /연회비/.test(merch) || (t.categoryId === 'dues' && /연회비/.test(t.memo || ''));
    const isTax = t.categoryId === 'tax' || t.categoryId === 'tax_big' || /지방세|국세|세입금|세무서/.test(merch);
    const isHousing = t.categoryId === 'housing' || /아파트관리비|도시가스/.test(merch);
    const isIns = t.categoryId === 'insurance';

    let exclReason = '';
    if (excludeAnnualFee && isAnnual) { exclReason = '연회비'; exclDetail.annualFee += amt; }
    else if (excludeTax && isTax) { exclReason = '세금·공과금'; exclDetail.tax += amt; }
    else if (excludeHousing && isHousing) { exclReason = '관리비·도시가스'; exclDetail.housing += amt; }
    else if (excludeInsurance && isIns) { exclReason = '보험료'; exclDetail.insurance += amt; }

    if (!exclReason) {
      recognizedSum += amt;
      if (amt > 0) recognizedCount += 1;
      const mo = t.date.slice(0, 7);
      byMonthMap.set(mo, (byMonthMap.get(mo) || 0) + amt);
      const cid = t.categoryId || 'etc';
      byCatMap.set(cid, (byCatMap.get(cid) || 0) + amt);
    }

    rows.push({ tx: t, amt, exclReason });
  });

  rows.sort((a, b) => (b.tx.date + (b.tx.time || '')).localeCompare(a.tx.date + (a.tx.time || '')));
  const byMonth = [...byMonthMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([month, sum]) => ({ month, sum }));
  const byCat = [...byCatMap.entries()]
    .map(([id, sum]) => ({ id, name: categoryName(id), sum }))
    .filter((x) => x.sum > 0)
    .sort((a, b) => b.sum - a.sum);

  return {
    target,
    targets,
    fromDate,
    toDate,
    grossSum: Math.round(grossSum),
    recognizedSum: Math.round(recognizedSum),
    excludedSum: Math.round(grossSum - recognizedSum),
    exclDetail,
    rows,
    count: rows.length,
    recognizedCount,
    byMonth,
    byCat,
  };
}
