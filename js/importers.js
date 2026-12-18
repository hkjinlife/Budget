// 카드사·은행에서 받은 파일을 읽어 거래로 바꾼다.
// 지원: 현대카드(.xls=HTML), 신한카드(.xlsx), 그 외 엑셀/CSV는 열을 추정해서 가져온다.
import { guessCategory } from './model.js';
import { state, dedupKey, markEdited } from './store.js';

const num = (v) => {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').replace(/[^\d.-]/g, '');
  return s ? Math.round(parseFloat(s)) : 0;
};
const isoDate = (v) => {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = String(v ?? '').trim();
  let m = s.match(/(\d{4})[.\-/년\s]+(\d{1,2})[.\-/월\s]+(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
};
const timeOf = (v) => (String(v ?? '').match(/(\d{1,2}:\d{2})(:\d{2})?/) || [])[0] || '';

/** 파일에 적힌 카드번호·계좌번호(예: "본인1234*", "1***-******-5678*")로 등록된 계정을 찾는다 */
export function matchAccount(cardRaw) {
  if (!cardRaw) return null;
  const raw = String(cardRaw);
  const digits = raw.replace(/\D/g, '');
  return state.data.accounts.find((a) => (a.match || []).some((m) => {
    const key = String(m).trim();
    if (!key) return false;
    const md = key.replace(/\D/g, '');
    if (md) return digits.includes(md);          // 숫자면 카드·계좌번호로 비교
    return raw.includes(key);                    // 글자면 카드 이름으로 비교 (예: "The Platinum Ed2")
  })) || null;
}

/** 확장자는 .xls지만 실제로는 HTML 표인 파일을 행(글자 배열)들로 바꾼다.
 *  template 안에 넣으면 파일 속 이미지·스크립트가 실행되지 않는다 */
function htmlRows(text) {
  const clean = text.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '');
  const tpl = document.createElement('template');
  return (clean.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || []).map((tr) =>
    (tr.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) || []).map((c) => {
      tpl.innerHTML = c.replace(/<t[dh][^>]*>|<\/t[dh]>/gi, '');
      return tpl.content.textContent.replace(/\s+/g, ' ').trim();
    }));
}

const dayGap = (a, b) => Math.abs(new Date(a) - new Date(b)) / 86400000;

/** 현대카드 실시간 이용내역 (.xls = HTML 표) */
function parseHyundai(text) {
  const rows = [];
  const skipped = [];
  const lines = htmlRows(text).filter((c) => c.length >= 11 && isoDate(c[0]));
  const paired = new Set();
  lines.forEach((cells, i) => {
    const date = isoDate(cells[0]);
    const status = cells[10];
    const amount = num(cells[5]);
    if (status === '취소') { skipped.push({ date, merchant: cells[4], amount, reason: '승인 취소' }); return; }
    const cardRaw = `${cells[2]} ${cells[3]}`.trim();      // 예: "가족 1***-******-5678*"
    const acct = matchAccount(cells[3]);
    const row = {
      date, time: cells[1] || '', merchant: cells[4], amount: -amount, cardRaw,
      accountId: acct ? acct.id : '', owner: acct ? acct.owner : '',
      type: 'expense', memo: '', source: 'import:현대카드',
    };
    if (status === '취소전표접수') {
      // 국내결제는 원래 결제 줄이 '취소전표접수'로 바뀌고(= 결제 자체가 취소), 해외결제는 취소가 따로 한 줄(환불)로 온다.
      // 해외 가맹점은 영문이라, 영문 가맹점이고 같은 카드·7일 안·금액 3% 안(환율 차이)의 영문 결제 줄이 있으면 환불로 본다.
      const hangul = /[가-힣]/;
      const orig = hangul.test(cells[4]) ? -1 : lines.findIndex((o, j) => j !== i && !paired.has(j)
        && o[3] === cells[3] && !/취소/.test(o[10]) && !hangul.test(o[4])
        && Math.abs(num(o[5]) - amount) <= amount * 0.03 && dayGap(isoDate(o[0]), date) <= 7);
      if (orig < 0) { skipped.push({ date, merchant: cells[4], amount, reason: '결제 후 취소' }); return; }
      paired.add(orig);
      Object.assign(row, { amount, memo: '환불' });
    }
    rows.push(row);
  });
  return { rows, skipped, kind: '현대카드' };
}

/** 신한카드 '이용대금명세서'(.xls = HTML): 카드사용내역, 할인혜택, 연회비(요약에만 있음) */
function parseShinhanStatement(text) {
  if (!/이용대금명세서/.test(text) || !/마이신한/.test(text) || !/이용카드/.test(text)) return null;
  const DOT = /^20\d\d\.\d\d\.\d\d$/;
  const rows = [];
  const discounts = new Map();
  const pending = [];   // 할인 줄 — 할인 내역 표가 사용내역 표보다 뒤에 있어서 메모는 다 읽은 뒤에 채운다
  let sec = '';
  let payDate = '';
  let fee = 0;
  htmlRows(text).forEach((c) => {
    if (c.length === 1 && /^\d\./.test(c[0])) sec = c[0];              // "3. 카드사용내역" 같은 제목
    if (!payDate && c.length >= 2 && DOT.test(c[1])) payDate = isoDate(c[1]);   // 맨 위 목록의 결제일
    if (c.length === 3 && c[0] === '이번달' && c[1] === '연회비') fee = num(c[2]);
    if (!DOT.test(c[0] || '')) return;
    const date = isoDate(c[0]);
    if (sec.startsWith('6')) {        // 할인혜택: 이용일, 가맹점, 적용구분, 이용금액, 원금할인, 할인금액, 수수료할인, 내역
      discounts.set(`${date}|${c[1]}|${num(c[3])}`, c[7] || '카드 할인');
      return;
    }
    if (!sec.startsWith('3') || c.length < 8) return;
    // 이용일, 이용카드, 가맹점, 이용금액, 할부기간, 회차, 이번달 납부금액, ...
    const [, cardRaw, merchant, usedText, months, turn, paidText] = c;
    if (months && turn && !/^0?1$/.test(turn)) return;     // 할부 2회차부터는 첫 달에 이미 넣었다
    const acct = matchAccount(cardRaw);
    const base = {
      date, time: '', cardRaw, accountId: acct ? acct.id : '', owner: acct ? acct.owner : '',
      type: 'expense', source: 'import:신한카드명세서',
    };
    // 해외이용은 이용금액이 외화(예: 39.95달러, 150엔)라서 원화 납부금액 + 해외 수수료를 쓴다. 0원(취소·미청구)은 건너뛴다.
    // 국내 일시불은 납부금액이 이용금액보다 클 수 없으니, 크면 해외로 본다.
    const krw = num(paidText) + num(c[7]);
    if (!months && (/\.\d\d$/.test(usedText) || krw > num(usedText) || (!krw && !/[가-힣]/.test(merchant)))) {
      if (krw > 0) rows.push({ ...base, merchant, amount: -krw, memo: `${cardRaw} · 해외 ${usedText}` });
      return;
    }
    const used = num(usedText);
    rows.push({ ...base, merchant, amount: -used, memo: cardRaw });
    // 할인은 따로 한 줄(+)로 넣는다. 실시간 내역·다른 달 명세서와 같은 거래로 맞춰지게 결제 줄은 이용금액 그대로 둔다.
    const paid = num(paidText);
    if (!months && paid > 0 && paid < used) {
      const row = { ...base, merchant: `${merchant} (카드 할인)`, amount: used - paid,
        categoryId: guessCategory(merchant), memo: '카드 할인' };
      rows.push(row);
      pending.push([row, `${date}|${merchant}|${used}`]);
    }
  });
  pending.forEach(([row, key]) => { row.memo = discounts.get(key) || row.memo; });
  if (fee && payDate) {
    const acct = rows[0] ? state.data.accounts.find((a) => a.id === rows[0].accountId) : null;
    rows.push({
      date: payDate, time: '', merchant: '신한카드 연회비', amount: -fee, cardRaw: rows[0]?.cardRaw || '',
      accountId: acct ? acct.id : '', owner: acct ? acct.owner : '',
      type: 'expense', categoryId: 'dues', memo: '명세서 결제일 기준', source: 'import:신한카드명세서',
    });
  }
  return rows.length ? { rows, skipped: [], kind: '신한카드 명세서' } : null;
}

/** 현대카드 '이용대금명세서': 가맹점과 금액이 한 칸에 붙어 있고, 카드가 상품명으로 적힌다 */
function parseHyundaiStatement(text) {
  if (!/이용대금명세서/.test(text) || !/결제원금/.test(text)) return null;
  const rows = [];
  htmlRows(text).forEach((cells) => {
    if (cells.length < 9) return;
    const date = isoDate(cells[0]);
    if (!date) return;
    const m = cells[2].match(/^(.*?)\s*(-?[\d,]+)$/);      // "씨유CU편의점 6,000"
    if (!m) return;
    const merchant = m[1].replace(/^#/, '').trim();          // '#'은 자동납부 표시
    const amount = num(m[2]);
    if (!merchant || !amount) return;
    const cardRaw = cells[1];
    const acct = matchAccount(cardRaw);
    rows.push({
      date, time: '', merchant, amount: -amount, cardRaw,
      accountId: acct ? acct.id : '', owner: acct ? acct.owner : '',
      type: 'expense', memo: cardRaw, source: 'import:현대카드명세서',
    });
  });
  return rows.length ? { rows, skipped: [], kind: '현대카드 명세서' } : null;
}

/** 신한카드 표준 엑셀 */
function parseShinhanCard(aoa) {
  const head = aoa.findIndex((r) => r.some((c) => /가맹점명/.test(String(c))) && r.some((c) => /금액/.test(String(c))));
  if (head < 0) return null;
  const cols = aoa[head].map((c) => String(c || '').trim());
  const ix = (re) => cols.findIndex((c) => re.test(c));
  const iDate = ix(/거래일|이용일|승인일/), iName = ix(/가맹점명/), iAmt = ix(/^금액|이용금액|승인금액/);
  const iState = ix(/취소상태|취소여부/);
  const iCard = ix(/이용카드|카드번호/);
  if (iDate < 0 || iName < 0 || iAmt < 0) return null;
  const rows = [];
  const skipped = [];
  aoa.slice(head + 1).forEach((r) => {
    const date = isoDate(r[iDate]);
    const amount = num(r[iAmt]);
    if (!date || !amount || /총\s*\d+건/.test(String(r[iName] || ''))) return;
    if (iState >= 0 && /취소/.test(String(r[iState] || ''))) {
      skipped.push({ date, merchant: r[iName], amount, reason: '취소 건' });
      return;
    }
    const cardRaw = iCard >= 0 ? String(r[iCard] || '').trim() : '';
    const acct = matchAccount(cardRaw);
    rows.push({
      date, time: timeOf(r[iDate]), merchant: String(r[iName]).trim(), amount: -amount,
      cardRaw,
      accountId: acct ? acct.id : '', owner: acct ? acct.owner : '',
      type: 'expense', memo: '', source: 'import:신한카드',
    });
  });
  return { rows, skipped, kind: '신한카드' };
}

/** 삼성카드 이용내역(.xlsx): 일시불·연회비가 시트마다 나뉘어 있다. 법인카드 사용분은 넣지 않는다 */
function parseSamsungCard(sheets) {
  const rows = [];
  const skipped = [];
  let found = false;
  sheets.forEach((aoa) => {
    const head = aoa.findIndex((r) => r.some((c) => String(c).trim() === '이용구분')
      && r.some((c) => String(c).trim() === '가맹점'));
    if (head < 0) return;
    found = true;
    const cols = aoa[head].map((c) => String(c || '').trim());
    const iDate = cols.indexOf('이용일'), iCard = cols.indexOf('이용구분');
    const iName = cols.indexOf('가맹점'), iAmt = cols.indexOf('이용금액');
    aoa.slice(head + 1).forEach((r) => {
      const date = isoDate(r[iDate]);
      const amount = num(r[iAmt]);
      if (!date || !amount) return;
      const cardRaw = String(r[iCard] || '').replace(/\s+/g, '');     // "본 인 658" → "본인658"
      const merchant = String(r[iName] || '').replace(/\s+/g, ' ').trim();
      if (/^법인/.test(cardRaw)) { skipped.push({ date, merchant, amount, reason: '법인카드' }); return; }
      const acct = matchAccount(cardRaw);
      rows.push({
        date, time: '', merchant, amount: -amount, cardRaw,
        accountId: acct ? acct.id : '', owner: acct ? acct.owner : '',
        type: 'expense', categoryId: /연회비/.test(merchant) ? 'dues' : undefined,
        memo: cardRaw, source: 'import:삼성카드',
      });
    });
  });
  return found ? { rows, skipped, kind: '삼성카드' } : null;
}

/** 표 위쪽(제목 영역)에 적힌 계좌번호를 찾는다. 예: "계좌번호 123-456-789012" */
function headerAccount(aoa, headRow) {
  const text = aoa.slice(0, Math.max(headRow, 0)).flat().map((c) => String(c || '')).join(' ');
  const m = text.match(/\d{2,4}-\d{2,6}-\d{3,7}/) || text.match(/계좌번호[^\d]{0,6}([\d-]{8,})/);
  return m ? (m[1] || m[0]) : '';
}

/** 일반 엑셀/CSV: 날짜·내용·금액(또는 입금/출금) 열을 추정 */
function parseGeneric(aoa, fileName = '') {
  let head = -1;
  for (let i = 0; i < Math.min(aoa.length, 20); i++) {
    const r = aoa[i].map((c) => String(c || ''));
    if (r.some((c) => /날짜|일자|거래일|승인일|이용일/.test(c)) &&
        r.some((c) => /금액|출금|입금|승인금액/.test(c))) { head = i; break; }
  }
  if (head < 0) return null;
  const cols = aoa[head].map((c) => String(c || '').trim());
  const ix = (re) => cols.findIndex((c) => re.test(c));
  const iDate = ix(/날짜|일자|거래일|승인일|이용일/);
  const iName = ix(/가맹점|내용|적요|기재|메모|거래처/);
  const iAmt = ix(/^금액|승인금액|이용금액|거래금액/);
  const iOut = ix(/출금|지급|인출/), iIn = ix(/입금|예입/);
  const iCard = ix(/이용카드|카드번호|계좌번호|계좌/);
  // 열에 없으면 표 위쪽이나 파일 이름에서 계좌번호를 찾는다
  const fallbackAccount = headerAccount(aoa, head)
    || (fileName.match(/\d{2,4}-\d{2,6}-\d{3,7}|\d{6,}/) || [''])[0];
  const rows = [];
  aoa.slice(head + 1).forEach((r) => {
    const date = isoDate(r[iDate]);
    if (!date) return;
    let amount = 0;
    if (iAmt >= 0 && num(r[iAmt])) amount = -Math.abs(num(r[iAmt]));
    if (iOut >= 0 && num(r[iOut])) amount = -Math.abs(num(r[iOut]));
    if (iIn >= 0 && num(r[iIn])) amount = Math.abs(num(r[iIn]));
    if (!amount) return;
    const cardRaw = (iCard >= 0 ? String(r[iCard] || '').trim() : '') || fallbackAccount;
    const acct = matchAccount(cardRaw);
    const merchant = String(r[iName >= 0 ? iName : 1] || '').trim();
    // 입금·출금 칸이 따로 있으면 통장 내역 → 적요로 종류를 나눈다
    const cls = (iOut >= 0 || iIn >= 0) ? classifyBank(merchant, amount) : { type: 'expense' };
    rows.push({
      date, time: timeOf(r[iDate]), merchant,
      amount, cardRaw, accountId: acct ? acct.id : '', owner: acct ? acct.owner : '',
      type: cls.type, categoryId: cls.categoryId, memo: cls.memo || '', source: 'import:파일',
    });
  });
  return { rows, skipped: [], kind: '일반 파일', columns: cols };
}


/* ---------- 통장·카드 내역 분류 (엑셀·PDF 공통) ---------- */
/** 통장 적요로 거래 종류를 정한다. 모르는 출금은 소비로 세지 않고 '확인 필요' 이체로 둔다 (카드대금 이중 계산 방지) */
export function classifyBank(memo, amount) {
  const m = memo || '';
  const names = (state.data.users || []).map((u) => u.name).filter((n) => n && n.length >= 2);
  if (/펀드|환매|증권|CMS|연금저축|청약/.test(m)) return { type: 'investment' };
  if (/카드환불|카드환급/.test(m) && amount > 0) return { type: 'card_payment', memo: '카드대금·환급' };
  if (/카드대금/.test(m) || (/카드/.test(m) && amount < 0)) return { type: 'card_payment' };
  if (/대출|원리금|장학재단/.test(m) && amount < 0) return { type: 'expense', categoryId: 'loan_interest' };
  // 등록된 대출 계좌번호로 빠져나간 원리금 출금도 자동으로 대출이자로 분류
  if (amount < 0) {
    const cleanMemoDigits = m.replace(/\D/g, '');
    const hitLoan = (state.data.loans || []).find((l) => {
      if (l.family) return false;
      const ld = String(l.number || '').replace(/\D/g, '');
      return (ld.length >= 6 && cleanMemoDigits.includes(ld))
        || (l.monthlyPayment && Math.abs(amount) === Number(l.monthlyPayment) && cleanMemoDigits.length >= 6);
    });
    if (hitLoan) return { type: 'expense', categoryId: 'loan_interest' };
    // 본인 이름 10만원 자동이체(주택청약 규칙 켜져 있을 때)
    if (Math.abs(amount) === 100000 && names.some((n) => m === n || m.startsWith(`${n}(`))) {
      const subRule = autoLinks().find((r) => r.id === 'sub_self' && r.on !== false);
      if (subRule) return { type: 'investment', memo: '주택청약' };
    }
  }
  if ((/이자|결산|캐시백/.test(m) || /^\d{2}\.\d{2}~\d{2}\.\d{2}/.test(m)) && amount > 0) {
    return { type: 'income', memo: /캐시백/.test(m) ? '캐시백' : '이자' };
  }
  if (/급여|월급|상여|인센티/.test(m) && amount > 0) return { type: 'income', memo: /인센티/.test(m) ? '급여 · 인센티브' : '급여' };
  if (/보험|화재|생명|손보|메리츠|METLIFE|메트라이프|예별/i.test(m) && amount > 0) {
    return { type: 'income', memo: '보험금·환급 수령' };
  }
  if (/^(네이버페이|카카오페이|당근페이|페이충전)$/.test(m.trim()) && amount < 0) return { type: 'expense', categoryId: 'pay_unknown' };
  if (names.some((n) => m.includes(n))) return { type: 'transfer', memo: '본인·가족 계좌 이동' };
  // 사람 이름만 있는 입금(예: "홈) 홍길동")은 월급이 아니라 개인에게 받은 돈일 가능성이 높다 (단 '신한은행'→'은행' 같은 기관명 제외)
  const bare = m.replace(/^[^가-힣A-Za-z]*(홈|모|폰|인뱅|스뱅)?[)>\s]*/, '').replace(/^(신한|국민|우리|하나|농협|기업|K뱅|카카오|토스)/, '').trim();
  if (amount > 0 && /^[가-힣]{2,4}$/.test(bare) && !/(은행|카드|증권|보험|학회|재단|병원|대학|공사|공단|국제)$/.test(bare)) {
    return { type: 'transfer', memo: '받은 돈 — 확인 필요' };
  }
  if (amount > 0) return { type: 'income' };
  const cat = guessCategory(m);
  if (cat !== 'etc') return { type: 'expense', categoryId: cat };
  return { type: 'transfer', memo: '확인 필요' };
}

/* ---------- Npay 마이데이터 통합 엑셀 파서 ---------- */
function parseMyDataSignedAmount(raw, ioLabel) {
  const clean = String(raw ?? '').replace(/,/g, '').replace(/원/g, '').trim();
  const m = clean.match(/\d+/);
  if (!m) return 0;
  const val = Number(m[0]);
  if (!val) return 0;
  if (ioLabel === '지출') return -val;
  if (ioLabel === '수입') return val;
  const prefix = clean.slice(0, m.index);
  return prefix.includes('-') ? -val : val;
}

function matchMyDataInstrument(instrument, kind, defaultOwner) {
  const raw = String(instrument || '').trim();
  const rawDigits = raw.replace(/\D/g, '');
  const accts = state.data.accounts || [];
  const okOwner = (a) => !defaultOwner || !a.owner || a.owner === defaultOwner || a.owner === 'both';
  const owned = (pred) => accts.find((a) => a.owner === defaultOwner && pred(a))
    || accts.find((a) => okOwner(a) && pred(a))
    || null;

  if (kind === '카드' && /하이패스|hi-pass/i.test(raw)) {
    if (/American Express|현대/i.test(raw)) {
      return owned((a) => /현대.*하이패스/.test(a.name)) || owned((a) => /하이패스/.test(a.name));
    }
    return owned((a) => /신한.*하이패스|후불하이패스/.test(a.name))
      || owned((a) => a.type === 'card' && /신한/.test(a.name) && /하이패스/.test(a.number || ''))
      || owned((a) => a.type === 'card' && /신한|EV/i.test(a.name))
      || owned((a) => /하이패스/.test(a.name));
  }

  const direct = accts.find((a) => okOwner(a) && (a.match || []).some((m) => {
    const key = String(m).trim();
    if (!key) return false;
    const md = key.replace(/\D/g, '');
    if (md) return rawDigits.includes(md);
    return raw.includes(key);
  })) || null;
  if (direct) return direct;

  if (kind === '계좌') {
    if (/신한/.test(raw)) return owned((a) => a.type === 'bank' && /신한/.test(a.name));
    if (/전북|저축예금/.test(raw)) return owned((a) => a.type === 'bank' && /전북/.test(a.name));
    return null;
  }
  if (kind === '카드') {
    if (/국민행복/.test(raw)) {
      return owned((a) => a.type === 'card' && /국민행복/.test(a.name));
    }
    if (/American Express|현대|Platinum/i.test(raw)) {
      return owned((a) => a.type === 'card' && /현대|아멕스|Platinum/i.test(a.name) && !/하이패스/.test(a.name));
    }
    if (/^EV$/i.test(raw) || /신한/.test(raw)) {
      return owned((a) => a.type === 'card' && /신한|EV/i.test(a.name) && !/하이패스|국민행복/.test(a.name));
    }
    if (/삼성|SFC|메리어트|본보이/i.test(raw)) {
      return owned((a) => a.type === 'card' && /삼성|SFC|메리어트|본보이/i.test(a.name) && !/법인/.test(a.name));
    }
  }
  return null;
}

function minuteStamp(date, time) {
  const [hh = '0', mm = '0'] = String(time || '00:00').split(':');
  const d = new Date(`${date}T00:00:00Z`);
  return Math.floor(d.getTime() / 60000) + Number(hh) * 60 + Number(mm);
}

/** 네이버페이(Npay) 마이데이터 '수입/지출내역' 통합 엑셀 파싱 */
function parseMyDataExcel(sheets, fileName = '', ownerHint = '') {
  let targetAoa = null;
  let headIdx = -1;
  for (const aoa of sheets) {
    const idx = aoa.findIndex((r, i) => i < 20
      && r.some((c) => /거래수단\/출금처/.test(String(c)))
      && r.some((c) => /거래내역/.test(String(c)))
      && r.some((c) => /승인상태/.test(String(c))));
    if (idx >= 0) { targetAoa = aoa; headIdx = idx; break; }
  }
  if (!targetAoa || headIdx < 0) return null;

  const cols = targetAoa[headIdx].map((c) => String(c || '').trim());
  const ix = (re) => cols.findIndex((c) => re.test(c));
  const iDate = ix(/^날짜$/), iTime = ix(/^시간$/), iIo = ix(/^분류$/), iKind = ix(/^구분$/);
  const iInst = ix(/거래수단\/출금처/), iMerch = ix(/^거래내역$/), iBiz = ix(/^업종$/), iAmt = ix(/^금액$/);
  const iPayType = ix(/^결제구분$/), iStatus = ix(/^승인상태$/);
  if (iDate < 0 || iKind < 0 || iInst < 0 || iMerch < 0 || iAmt < 0) return null;

  const byName = (state.data.users || []).find((u) => u.name && fileName.includes(u.name));
  const defaultOwner = ownerHint
    || byName?.id
    || ((/아내|와이프|집사람|처/.test(fileName) && state.data.users?.[1]) ? state.data.users[1].id : '')
    || (state.ui.user && state.ui.user !== 'all' ? state.ui.user : state.data.users?.[0]?.id || '');

  const rawRecs = [];
  targetAoa.slice(headIdx + 1).forEach((r) => {
    const date = isoDate(r[iDate]);
    if (!date) return;
    const io = String(r[iIo] || '').trim();
    const amount = parseMyDataSignedAmount(r[iAmt], io);
    rawRecs.push({
      date,
      time: timeOf(r[iTime]),
      io,
      kind: String(r[iKind] || '').trim(),
      instrument: String(r[iInst] || '').trim(),
      merchant: String(r[iMerch] || '').replace(/\s+/g, ' ').trim(),
      biz: iBiz >= 0 ? String(r[iBiz] || '').trim() : '',
      amount,
      payType: iPayType >= 0 ? String(r[iPayType] || '').trim() : '',
      status: iStatus >= 0 ? String(r[iStatus] || '').trim() : '',
    });
  });

  // 1) 네이버페이 포인트·카카오페이 머니를 함께 쓴 결제의 실제 판매처 힌트 수집 (분 단위 매칭)
  const npayHints = new Map();
  const kpayHints = new Map();
  rawRecs.forEach((r) => {
    if (r.kind === '페이' && /네이버페이\s*포인트/.test(r.instrument) && r.amount < 0 && r.merchant
        && !/적립|충전|소멸|전환|페이머니/.test(r.merchant)) {
      const min = minuteStamp(r.date, r.time);
      for (const delta of [0, -1, 1]) {
        const key = `${r.date}|${min + delta}`;
        if (!npayHints.has(key)) npayHints.set(key, r.merchant);
      }
    }
    if (r.kind === '페이' && /카카오페이/.test(r.instrument) && r.amount < 0 && r.merchant
        && !/카카오페이|\*/.test(r.merchant)) {
      const min = minuteStamp(r.date, r.time);
      for (const delta of [0, -1, 1]) {
        const key = `${r.date}|${min + delta}`;
        if (!kpayHints.has(key)) kpayHints.set(key, r.merchant);
      }
    }
  });

  const skipped = [];
  const jeonbukRows = [];
  const cardNormals = [];
  const cardCancels = [];
  const bankRows = [];

  rawRecs.forEach((r) => {
    if (!r.amount) {
      skipped.push({ date: r.date, merchant: r.merchant, amount: 0, reason: '0원 내역' });
      return;
    }
    if (r.kind === '계좌' && r.amount === 1 && /^\*+$/.test(r.merchant)) {
      skipped.push({ date: r.date, merchant: r.merchant, amount: 1, reason: '1원 계좌 인증' });
      return;
    }
    if (r.kind === '카드' && Math.abs(r.amount) < 10 && !/[가-힣]/.test(r.merchant)) {
      skipped.push({ date: r.date, merchant: r.merchant, amount: Math.abs(r.amount), reason: '해외 소액 가승인 인증' });
      return;
    }
    if (r.kind === '페이') {
      skipped.push({ date: r.date, merchant: `${r.instrument} · ${r.merchant}`, amount: Math.abs(r.amount), reason: '페이·포인트 내부 내역' });
      return;
    }
    if (/복지포탈|복지포인트/.test(r.merchant)) {
      skipped.push({ date: r.date, merchant: r.merchant, amount: Math.abs(r.amount), reason: '복지포인트 차감' });
      return;
    }
    if (r.kind === '계좌') {
      const acct = matchMyDataInstrument(r.instrument, '계좌', defaultOwner);
      if (r.instrument === '저축예금' || (acct && investGroupOf(acct.id) === 'jeonbuk')) {
        jeonbukRows.push({ date: r.date, time: r.time, merchant: r.merchant, amount: r.amount });
        return;
      }
      if (/^(종합계좌|생활통장|토스뱅크\s*통장|종합매매|WON\s*통장|주거래\s*하나\s*통장)|외화보통예금|외화\s*체인지업|트래블\s*외화/.test(r.instrument)) {
        skipped.push({ date: r.date, merchant: `${r.instrument} · ${r.merchant}`, amount: Math.abs(r.amount), reason: '통로·보조 계좌 이동' });
        return;
      }
      bankRows.push({ ...r, acct });
      return;
    }
    if (r.kind === '카드') {
      if (r.status === '취소') cardCancels.push(r);
      else cardNormals.push(r);
    }
  });

  // 2) 카드 취소('취소') 중복 제거 및 정상 승인 건과 3단계(전액·분할전액·부분취소) 짝맞춤 소거
  const seenCancelDup = new Set();
  const uniqueCancels = cardCancels.filter((c) => {
    const k = `${c.date}|${c.time}|${c.instrument}|${c.merchant}|${c.amount}`;
    if (seenCancelDup.has(k)) return false;
    seenCancelDup.add(k);
    return true;
  });

  const canceledNormalSet = new Set();
  const matchedCancelSet = new Set();
  const normalAdjAmt = cardNormals.map((n) => (n.amount < 0 ? n.amount : -Math.abs(n.amount)));
  const normalAdjMemo = cardNormals.map(() => '');
  const refundRows = [];
  const normMerch = (s) => String(s || '')
    .replace(/_가승인$/, '')
    .replace(/네이버파이낸셜(\(주\)|주식회사)?/g, '네이버페이')
    .replace(/\s+/g, '')
    .toUpperCase();
  const sameMerch = (a, b) => {
    const na = normMerch(a), nb = normMerch(b);
    if (!na || !nb) return false;
    const pre = Math.min(6, na.length, nb.length);
    return na === nb || na.includes(nb) || nb.includes(na) || (pre >= 4 && na.slice(0, pre) === nb.slice(0, pre));
  };

  // 2-A) 1:1 전액 취소 짝맞춤
  uniqueCancels.forEach((c, cIdx) => {
    const absAmt = Math.abs(c.amount);
    const isFx = !/[가-힣]/.test(c.merchant);
    const cStamp = `${c.date} ${c.time || '23:59'}`;
    let bestIdx = -1;
    let bestGap = 999;

    cardNormals.forEach((n, idx) => {
      if (canceledNormalSet.has(idx) || n.instrument !== c.instrument || n.amount >= 0) return;
      const nStamp = `${n.date} ${n.time || '00:00'}`;
      if (nStamp > cStamp && c.time !== '00:00') return;
      const gap = dayGap(n.date, c.date);
      if (gap > 35 || n.date > c.date) return;
      if (!sameMerch(n.merchant, c.merchant)) return;
      const nAbs = Math.abs(normalAdjAmt[idx]);
      const amtOk = nAbs === absAmt || (isFx && Math.abs(nAbs - absAmt) <= Math.max(1000, absAmt * 0.03));
      if (amtOk && gap <= bestGap) { bestGap = gap; bestIdx = idx; }
    });

    if (bestIdx >= 0) {
      canceledNormalSet.add(bestIdx);
      matchedCancelSet.add(cIdx);
      skipped.push({ date: c.date, merchant: c.merchant, amount: absAmt, reason: '승인 후 취소 상계' });
      return;
    }

    // 파일 안에서 짝이 없고 지출(-) 취소인 경우: 이미 이전 달 앱 거래에 들어가 있던 건인지 확인
    if (c.amount < 0) {
      const acct = matchMyDataInstrument(c.instrument, '카드', defaultOwner);
      const hitInApp = acct && (state.data.transactions || []).find((t) => !t.deleted && t.accountId === acct.id
        && t.amount < 0 && t.date <= c.date && dayGap(t.date, c.date) <= 40
        && sameMerch(t.merchant, c.merchant)
        && (Math.abs(t.amount) === absAmt || (isFx && Math.abs(Math.abs(t.amount) - absAmt) <= absAmt * 0.03)));
      if (hitInApp) {
        matchedCancelSet.add(cIdx);
        refundRows.push({
          date: c.date, time: c.time, merchant: hitInApp.merchant, amount: Math.abs(hitInApp.amount),
          cardRaw: c.instrument, accountId: acct.id, owner: acct.owner || defaultOwner,
          type: 'expense', categoryId: hitInApp.categoryId, memo: '이전 결제 취소·환불', source: 'import:마이데이터',
        });
      }
    }
  });

  // 2-B) 분할 취소 합산 전액 상계 (예: -18,330 결제 후 -13,000 취소 + -5,330 취소)
  cardNormals.forEach((n, idx) => {
    if (canceledNormalSet.has(idx) || n.amount >= 0) return;
    const nAbs = Math.abs(normalAdjAmt[idx]);
    const nStamp = `${n.date} ${n.time || '00:00'}`;
    const cands = [];
    uniqueCancels.forEach((c, cIdx) => {
      if (matchedCancelSet.has(cIdx) || c.instrument !== n.instrument) return;
      const cStamp = `${c.date} ${c.time || '23:59'}`;
      if (n.date > c.date || dayGap(n.date, c.date) > 14) return;
      if (nStamp > cStamp && c.time !== '00:00') return;
      if (!sameMerch(n.merchant, c.merchant)) return;
      cands.push({ c, cIdx });
    });
    if (cands.length < 2) return;
    // 전체 후보 합 또는 같은 취소일자 그룹 합이 원결제 금액과 정확히 같으면 전액 상계
    let hitGroup = cands.reduce((s, x) => s + Math.abs(x.c.amount), 0) === nAbs ? cands : null;
    if (!hitGroup) {
      const byDate = new Map();
      cands.forEach((x) => {
        const arr = byDate.get(x.c.date) || [];
        arr.push(x);
        byDate.set(x.c.date, arr);
      });
      for (const arr of byDate.values()) {
        if (arr.length >= 2 && arr.reduce((s, x) => s + Math.abs(x.c.amount), 0) === nAbs) {
          hitGroup = arr;
          break;
        }
      }
    }
    if (hitGroup) {
      canceledNormalSet.add(idx);
      hitGroup.forEach(({ c, cIdx }) => {
        matchedCancelSet.add(cIdx);
        skipped.push({ date: c.date, merchant: c.merchant, amount: Math.abs(c.amount), reason: '분할 취소 전액 상계' });
      });
    }
  });

  // 2-C) 부분 취소 차감 (예: 네이버페이 -780,000 후 +690,000 취소 → -90,000, 전기차 선결제 -20,000 후 -11,350 취소 → -8,650)
  uniqueCancels.forEach((c, cIdx) => {
    if (matchedCancelSet.has(cIdx)) return;
    const absAmt = Math.abs(c.amount);
    const isEvPreauth = /자동차환경협회|충전|차저|차지비|볼트업|채비|파워큐브|에버온|일렉링크/.test(c.merchant);
    const isOnlinePg = /쿠팡|네이버|11번가|지마켓|옥션|SSG|컬리|무신사|오늘의집|배민|우아한형제들|요기요|KCP|이니시스|나이스|토스페이/i.test(c.merchant);
    if (c.amount > 0 || isEvPreauth) {
      const cStamp = `${c.date} ${c.time || '23:59'}`;
      let bestIdx = -1;
      let bestGap = 999;
      cardNormals.forEach((n, idx) => {
        if (canceledNormalSet.has(idx) || n.instrument !== c.instrument || n.amount >= 0) return;
        const nStamp = `${n.date} ${n.time || '00:00'}`;
        if (n.date > c.date || (nStamp > cStamp && c.time !== '00:00')) return;
        const gap = dayGap(n.date, c.date);
        const maxGap = isEvPreauth ? 5 : (isOnlinePg ? 7 : 0);
        if (gap > maxGap || !sameMerch(n.merchant, c.merchant)) return;
        if (absAmt < Math.abs(normalAdjAmt[idx]) && gap <= bestGap) {
          bestGap = gap;
          bestIdx = idx;
        }
      });
      if (bestIdx >= 0) {
        const origAbs = Math.abs(normalAdjAmt[bestIdx]);
        const nextAbs = origAbs - absAmt;
        matchedCancelSet.add(cIdx);
        if (nextAbs <= 0) {
          canceledNormalSet.add(bestIdx);
        } else {
          normalAdjAmt[bestIdx] = -nextAbs;
          normalAdjMemo[bestIdx] = `부분취소 반영 (원승인 ${origAbs.toLocaleString('ko-KR')}원 − 취소 ${absAmt.toLocaleString('ko-KR')}원)`;
        }
        skipped.push({ date: c.date, merchant: c.merchant, amount: absAmt, reason: '부분취소 차감 반영' });
        return;
      }
    }
    skipped.push({ date: c.date, merchant: c.merchant, amount: absAmt, reason: '가승인·미매입 취소' });
  });

  // 2-D) 체크카드·국민행복 바우처 중복 및 무출금 바우처 정리
  cardNormals.forEach((r, idx) => {
    if (canceledNormalSet.has(idx)) return;
    if (!/체크|국민행복/.test(r.instrument)) return;
    const rMin = minuteStamp(r.date, r.time);
    const rAbs = Math.abs(normalAdjAmt[idx]);
    const hitBank = bankRows.find((b) => !b._checkMatched && b.amount < 0
      && b.date === r.date && Math.abs(minuteStamp(b.date, b.time) - rMin) <= 2
      && Math.abs(b.amount) <= rAbs);
    if (hitBank) {
      hitBank._checkMatched = true;
      hitBank._checkCardMerchant = r.merchant;
      hitBank._checkVoucherDiff = rAbs - Math.abs(hitBank.amount);
      canceledNormalSet.add(idx);
      skipped.push({ date: r.date, merchant: r.merchant, amount: rAbs, reason: '체크카드 통장 실출금과 중복 제외' });
      return;
    }
    if (/국민행복/.test(r.instrument)) {
      canceledNormalSet.add(idx);
      skipped.push({ date: r.date, merchant: r.merchant, amount: rAbs, reason: '국민행복 정부바우처 차감 (실출금 없음)' });
    }
  });

  const outRows = [...refundRows];

  // 이미 명세서 월합계('고속도로 통행료 NNNN건/월')로 들어간 구간의 개별 후불하이패스 내역은 중복되지 않게 마지막 월합계 날짜를 찾는다
  const monthlyHipassCutoff = new Map();
  (state.data.transactions || []).forEach((t) => {
    if (!t.deleted && t.accountId && /통행료\s*\d+건\/월/.test(t.merchant || '')) {
      const cur = monthlyHipassCutoff.get(t.accountId) || '';
      if (t.date > cur) monthlyHipassCutoff.set(t.accountId, t.date);
    }
  });

  cardNormals.forEach((r, idx) => {
    if (canceledNormalSet.has(idx)) return;
    const acct = matchMyDataInstrument(r.instrument, '카드', defaultOwner);
    const adjAmount = normalAdjAmt[idx];
    if (acct && /후불하이패스|hi-pass/i.test(r.instrument) && r.payType !== '연회비') {
      const cutoff = monthlyHipassCutoff.get(acct.id);
      if (cutoff && r.date <= cutoff) {
        skipped.push({ date: r.date, merchant: r.merchant, amount: Math.abs(adjAmount), reason: '명세서 통행료 월합계 반영 구간' });
        return;
      }
    }
    let merchant = r.merchant;
    let hintCat = undefined;
    if (/^네이버(페이|파이낸셜)/.test(merchant)) {
      const shop = npayHints.get(`${r.date}|${minuteStamp(r.date, r.time)}`);
      if (shop) {
        merchant = `${merchant} (${shop})`;
        const g = guessCategory(shop);
        if (g !== 'etc') hintCat = g;
      }
    }
    if (r.payType === '연회비' || /연회비/.test(merchant)) hintCat = 'dues';
    if (/주차장/.test(r.biz || '')) hintCat ||= 'car_run';
    if (/지방세|국세/.test(r.biz || '')) hintCat ||= 'tax';
    if (/한식|일식|중식|양식|음식점|치킨|분식|패스트푸드/.test(r.biz || '')) hintCat ||= 'food_dining';
    if (/카페|제과|커피|편의점/.test(r.biz || '')) hintCat ||= 'food_cafe';
    if (/항공사|숙박|호텔|여행/.test(r.biz || '')) hintCat ||= 'travel';
    if (/병원|의원|약국/.test(r.biz || '')) hintCat ||= 'medical';
    if (/하이패스|hi-pass/i.test(r.instrument)) hintCat ||= 'car_run';
    if (/^결제대행_[12]$/.test(merchant) && Math.abs(adjAmount) === 8000) hintCat ||= 'kids';
    if (merchant === '자동결제' && Math.abs(adjAmount) === 8900) hintCat ||= 'subscription';

    outRows.push({
      date: r.date,
      time: r.time,
      merchant,
      amount: adjAmount,
      cardRaw: r.instrument,
      accountId: acct ? acct.id : '',
      owner: acct?.owner || defaultOwner,
      type: 'expense',
      categoryId: hintCat,
      memo: normalAdjMemo[idx] || '',
      source: 'import:마이데이터',
    });
  });

  bankRows.forEach((r) => {
    let merchant = r.merchant;
    let extraMemo = '';
    if (r._checkMatched && r._checkVoucherDiff > 0) {
      extraMemo = `바우처 ${r._checkVoucherDiff.toLocaleString('ko-KR')}원 차감 후 실출금`;
    }
    const kShop = /^카카오페이$/.test(merchant) ? kpayHints.get(`${r.date}|${minuteStamp(r.date, r.time)}`) : '';
    const cls = r._checkMatched
      ? { type: 'expense', categoryId: guessCategory(r._checkCardMerchant || merchant), memo: '체크카드 결제' }
      : classifyBank(merchant, r.amount);
    if (kShop && cls.type === 'expense') {
      const g = guessCategory(kShop);
      if (g !== 'etc') cls.categoryId = g;
      extraMemo = extraMemo ? `${extraMemo} · ${kShop}` : kShop;
    }
    outRows.push({
      date: r.date,
      time: r.time,
      merchant,
      amount: r.amount,
      cardRaw: r.instrument,
      accountId: r.acct ? r.acct.id : '',
      owner: r.acct?.owner || defaultOwner,
      type: cls.type,
      categoryId: cls.categoryId,
      memo: [cls.memo, extraMemo].filter(Boolean).join(' · '),
      source: 'import:마이데이터',
    });
  });

  outRows.sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  return {
    rows: outRows,
    skipped,
    jeonbukRows,
    defaultOwner,
    kind: '마이데이터 통합 내역',
  };
}

/** 마이데이터 엑셀의 전북 저축예금 내역을 원장·원금 흐름·펀드별 투자원금(appPrincipal)에 중복 없이 반영한다 */
export function applyMyDataJeonbuk(jeonbukRows = []) {
  if (!jeonbukRows.length) return [];
  const notes = [];
  const inv = state.data.investment ||= { flows: [], holdings: [], jeonbukLedger: [] };
  inv.jeonbukLedger ||= [];
  inv.flows ||= [];
  inv.holdings ||= [];
  state.data.linked ||= {};

  // 기존 원장은 시각이 초 단위(HH:MM:SS)일 수 있고 마이데이터는 분 단위(HH:MM)이므로 날짜+금액 건수로 중복을 가린다
  const existingCounts = new Map();
  inv.jeonbukLedger.forEach((x) => {
    const k = `${x.date}|${x.amount}`;
    existingCounts.set(k, (existingCounts.get(k) || 0) + 1);
  });
  const seenInFile = new Map();
  let addedLedger = 0;
  jeonbukRows.forEach((r) => {
    const k = `${r.date}|${r.amount}`;
    const cnt = (seenInFile.get(k) || 0) + 1;
    seenInFile.set(k, cnt);
    if (cnt <= (existingCounts.get(k) || 0)) return;
    const fm = (r.merchant || '').match(/펀드이체\((\d+)\)/);
    inv.jeonbukLedger.push({
      date: r.date,
      time: r.time || '',
      amount: r.amount,
      memo: r.merchant,
      kind: fm ? '펀드매수' : (/이자/.test(r.merchant || '') ? '이자' : (r.amount > 0 ? '외부 입금' : '외부 인출')),
      fundCode: fm ? fm[1] : '',
    });
    addedLedger += 1;
  });
  inv.jeonbukLedger.sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));

  const users = (state.data.users || []).map((u) => u.name).filter((n) => n && n.length >= 2);
  const flowKeys = new Set(inv.flows.map((f) => `${f.date}|${f.amount}`));
  let flowDelta = 0;
  let fundBuyCount = 0;

  jeonbukRows.forEach((r) => {
    const m = r.merchant || '';
    // 1) 펀드이체(뒷4자리) → 해당 펀드의 appPrincipal 자동 가산 (11/1 마지막 기준일 이후 매수분만, 중복 방지)
    const fm = m.match(/펀드이체\((\d{3,6})\)/);
    if (fm && r.amount < 0 && r.date > (inv.valuationDate || '2026-11-01')) {
      const linkId = `fundbuy|${r.date}|${r.time || ''}|${m}|${r.amount}`;
      if (!state.data.linked[linkId]) {
        const tail = fm[1];
        const h = inv.holdings.find((x) => x.kind === 'fund' && String(x.account || '').replace(/\D/g, '').endsWith(tail));
        if (h && h.appPrincipal != null) {
          h.appPrincipal = Number(h.appPrincipal) + Math.abs(r.amount);
          state.data.linked[linkId] = 'appPrincipal';
          fundBuyCount += 1;
        }
      }
      return;
    }

    // 2) 밖에서 들어오고 나간 원금 변동
    if (/펀드|환매|취소|이자|결산/.test(m)) return;
    const fk = `${r.date}|${r.amount}`;
    if (flowKeys.has(fk)) return;
    const own = users.some((n) => m.includes(n));
    const internal = own && !OTHER_BANK.test(m.replace(/^[^가-힣A-Za-z]*/, ''));
    inv.flows.push({
      date: r.date,
      amount: r.amount,
      group: 'jeonbuk',
      include: !internal,
      memo: m,
      note: internal ? '같은 은행 본인 계좌 이동 — 원금 변동 아님' : '마이데이터 저축예금 자동 연결',
    });
    flowKeys.add(fk);
    if (!internal) flowDelta += r.amount;
  });

  if (addedLedger) notes.push(`전북 원장 ${addedLedger}건`);
  if (flowDelta) notes.push(`전북 투자 원금 ${flowDelta > 0 ? '+' : ''}${flowDelta.toLocaleString('ko-KR')}원`);
  if (fundBuyCount) notes.push(`펀드 매수 원금 ${fundBuyCount}건 반영`);
  return notes;
}

/** AI가 캡처 사진에서 추출한 항목들을 현재 가계부의 보유자산·기타자산·대출과 동적으로 매칭한다 */
export function matchOcrAssetsToState(ocrItems = [], ownerHint = '') {
  const inv = state.data.investment || { holdings: [] };
  const holdings = inv.holdings || [];
  const others = state.data.otherAssets || [];
  const loans = (state.data.loans || []).filter((l) => !l.family);
  const proposals = [];
  const digitsOf = (s) => String(s || '').replace(/\D/g, '');

  // 1) 연금저축: 운용펀드 총액(pension_fund) + 미운용 예수금(pension_cash) 자동 합산
  const okOtherOwner = (a) => !ownerHint || !a.owner || a.owner === ownerHint;
  const pensionItems = ocrItems.filter((it) => it.category === 'pension_fund' || it.category === 'pension_cash'
    || (/연금저축/.test(it.name || '') && it.category !== 'fund'));
  if (pensionItems.length) {
    const targetOther = others.find((a) => {
      const ad = digitsOf(a.account || a.memo);
      return ad.length >= 6 && pensionItems.some((p) => digitsOf(p.accountNumber).includes(ad));
    }) || others.find((a) => okOtherOwner(a) && /연금/.test(a.name));
    if (targetOther) {
      // 동일 category·동일 금액 중복 제거 후 합산
      const uniq = new Map();
      pensionItems.forEach((p) => {
        const k = `${p.category}|${Number(p.value) || 0}`;
        if (!uniq.has(k)) uniq.set(k, p);
      });
      const list = [...uniq.values()];
      const sumVal = list.reduce((s, p) => s + (Number(p.value) || 0), 0);
      const prinItem = list.find((p) => Number(p.principal) > 0);
      if (sumVal > 0) {
        proposals.push({
          targetType: 'otherAsset',
          targetIndex: others.indexOf(targetOther),
          chkId: 'kis',
          label: targetOther.name,
          subLabel: list.length > 1
            ? `운용상품 + 예수금 ${list.length}건 자동 합산`
            : (prinItem ? '운용 평가액 + 납부 총액' : '연금 평가액'),
          oldValue: Number(targetOther.value) || 0,
          newValue: sumVal,
          oldPrincipal: Number(targetOther.principal) || 0,
          newPrincipal: prinItem ? Number(prinItem.principal) : (Number(targetOther.principal) || 0),
          hasPrincipal: true,
          checked: true,
        });
      }
    }
  }

  // 개별 대출 상세가 있으면 요약 파이차트의 대출 합계는 건너뛴다
  const hasDetailLoan = ocrItems.some((it) => it.category === 'loan' && !it.isSummary);
  const usedHoldings = new Set();
  const usedOthers = new Set(proposals.filter((p) => p.targetType === 'otherAsset').map((p) => p.targetIndex));
  const usedLoans = new Set();

  ocrItems.forEach((it) => {
    const val = Math.round(Number(it.value) || 0);
    if (val <= 10) return;
    if (it.category === 'pension_fund' || it.category === 'pension_cash' || (/연금저축/.test(it.name || '') && it.category !== 'fund')) return;
    if (it.category === 'loan' && it.isSummary && hasDetailLoan) return;

    const itemDigits = digitsOf(it.accountNumber);

    // A) 부동산 시세
    if (it.category === 'realestate') {
      const idx = others.findIndex((a, i) => !usedOthers.has(i) && /아파트|부동산|주택|오피스텔/.test(a.name));
      if (idx >= 0) {
        usedOthers.add(idx);
        proposals.push({
          targetType: 'otherAsset',
          targetIndex: idx,
          chkId: 'apt',
          label: others[idx].name,
          subLabel: '부동산 시세 (전체 100% 기준)',
          oldValue: Number(others[idx].value) || 0,
          newValue: val,
          oldPrincipal: Number(others[idx].principal) || 0,
          newPrincipal: Number(others[idx].principal) || 0,
          hasPrincipal: false,
          checked: true,
        });
      }
      return;
    }

    // B) 주택청약 (계좌번호 우선 → 소유자(ownerHint) 일치 우선)
    if (it.category === 'housing_sub' || /주택청약|청약종합/.test(it.name || '')) {
      let idx = itemDigits.length >= 6
        ? others.findIndex((a, i) => !usedOthers.has(i) && /청약/.test(a.name) && digitsOf(a.account || a.memo) && (itemDigits.includes(digitsOf(a.account || a.memo)) || digitsOf(a.account || a.memo).includes(itemDigits)))
        : -1;
      if (idx < 0 && ownerHint) {
        idx = others.findIndex((a, i) => !usedOthers.has(i) && /청약/.test(a.name) && a.owner === ownerHint);
      }
      if (idx < 0) {
        idx = others.findIndex((a, i) => !usedOthers.has(i) && /청약/.test(a.name) && okOtherOwner(a));
      }
      if (idx >= 0) {
        usedOthers.add(idx);
        proposals.push({
          targetType: 'otherAsset',
          targetIndex: idx,
          chkId: 'housing_sub',
          label: others[idx].name,
          subLabel: '주택청약 잔액 (원금 동일 갱신)',
          oldValue: Number(others[idx].value) || 0,
          newValue: val,
          oldPrincipal: Number(others[idx].principal) || 0,
          newPrincipal: Number(it.principal) > 0 ? Math.round(Number(it.principal)) : val,
          hasPrincipal: true,
          checked: true,
        });
      }
      return;
    }

    // B-2) 국내·해외 주식 증권 계좌 (otherAssets 내 주식·증권 항목과 매칭)
    if (it.category === 'stock' || (/주식|종합매매/.test(it.name || '') && !/연금|펀드/.test(it.name || ''))) {
      let idx = itemDigits.length >= 6
        ? others.findIndex((a, i) => !usedOthers.has(i) && !/연금/.test(a.name) && /주식|증권/.test(a.name) && digitsOf(a.account || a.memo) && itemDigits.includes(digitsOf(a.account || a.memo)))
        : -1;
      if (idx < 0 && ownerHint) {
        idx = others.findIndex((a, i) => !usedOthers.has(i) && !/연금/.test(a.name) && /주식|증권/.test(a.name) && a.owner === ownerHint);
      }
      if (idx < 0) {
        idx = others.findIndex((a, i) => !usedOthers.has(i) && !/연금/.test(a.name) && /주식|증권/.test(a.name) && okOtherOwner(a));
      }
      if (idx >= 0) {
        usedOthers.add(idx);
        proposals.push({
          targetType: 'otherAsset',
          targetIndex: idx,
          chkId: '',
          label: others[idx].name,
          subLabel: '주식·증권 평가금액',
          oldValue: Number(others[idx].value) || 0,
          newValue: val,
          oldPrincipal: Number(others[idx].principal) || 0,
          newPrincipal: Number(it.principal) > 0 ? Math.round(Number(it.principal)) : (Number(others[idx].principal) || 0),
          hasPrincipal: true,
          checked: true,
        });
      }
      return;
    }

    // C) 변액·저축성 보험 적립금
    if (it.category === 'insurance' || /변액|메트라이프|METLIFE/i.test(it.name || '')) {
      const idx = others.findIndex((a, i) => !usedOthers.has(i) && /보험|변액/.test(a.name) && okOtherOwner(a));
      if (idx >= 0) {
        usedOthers.add(idx);
        proposals.push({
          targetType: 'otherAsset',
          targetIndex: idx,
          chkId: 'metlife',
          label: others[idx].name,
          subLabel: '보험 적립금',
          oldValue: Number(others[idx].value) || 0,
          newValue: val,
          oldPrincipal: Number(others[idx].principal) || 0,
          newPrincipal: Number(it.principal) > 0 ? Math.round(Number(it.principal)) : (Number(others[idx].principal) || 0),
          hasPrincipal: true,
          checked: true,
        });
      }
      return;
    }

    // D) 대출 잔액
    if (it.category === 'loan') {
      let lIdx = loans.findIndex((l, i) => !usedLoans.has(i) && itemDigits.length >= 6 && digitsOf(l.number).includes(itemDigits));
      if (lIdx < 0) {
        lIdx = loans.findIndex((l, i) => {
          if (usedLoans.has(i)) return false;
          if (/학자금|장학재단/.test(it.name || '')) return /학자금|장학재단/.test(l.name);
          if (/주택|아파트|담보/.test(it.name || '')) return /주택|아파트|담보/.test(l.name);
          return (!ownerHint || l.owner === ownerHint);
        });
      }
      if (lIdx >= 0) {
        usedLoans.add(lIdx);
        const loanObj = loans[lIdx];
        proposals.push({
          targetType: 'loan',
          targetIndex: state.data.loans.indexOf(loanObj),
          chkId: '',
          label: loanObj.name,
          subLabel: `대출 잔액${it.rate ? ` · 금리 ${it.rate}%` : ''}`,
          oldValue: Number(loanObj.balance) || 0,
          newValue: val,
          rate: it.rate ? Number(it.rate) : null,
          hasPrincipal: false,
          checked: true,
        });
      }
      return;
    }

    // E) 투자 보유 자산 (펀드 · 외화예금 · 전북 저축예금 · 코인)
    let hIdx = -1;
    if (itemDigits.length >= 5) {
      hIdx = holdings.findIndex((h, i) => {
        if (usedHoldings.has(i) || h.pending) return false;
        const hd = digitsOf(h.account);
        return hd.length >= 5 && (hd.endsWith(itemDigits.slice(-6)) || itemDigits.endsWith(hd.slice(-6)));
      });
    }
    if (hIdx < 0 && it.category === 'crypto') {
      hIdx = holdings.findIndex((h, i) => !usedHoldings.has(i) && h.kind === 'crypto'
        && (!ownerHint || (ownerHint === (state.data.users?.[1]?.id) ? h.group === 'crypto_wife' : h.group === 'crypto')));
    }
    if (hIdx < 0 && (it.category === 'fund' || it.category === 'fx')) {
      const cleanIn = String(it.name || '').replace(/\s+/g, '');
      hIdx = holdings.findIndex((h, i) => {
        if (usedHoldings.has(i) || h.pending) return false;
        const cleanH = String(h.name || '').replace(/\s+/g, '');
        return cleanH.length >= 4 && (cleanIn.includes(cleanH.slice(0, 6)) || cleanH.includes(cleanIn.slice(0, 6)));
      });
    }
    if (hIdx >= 0) {
      usedHoldings.add(hIdx);
      const h = holdings[hIdx];
      proposals.push({
        targetType: 'holding',
        targetIndex: hIdx,
        chkId: h.kind === 'crypto' ? (h.group === 'crypto_wife' ? 'crypto_wife' : 'crypto') : 'bank_jeonbuk',
        label: h.name,
        subLabel: h.account || (h.kind === 'fx' ? '외화예금' : '투자 자산'),
        oldValue: Number(h.value) || 0,
        newValue: val,
        usd: it.usd ? Number(it.usd) : (h.usd || null),
        oldPrincipal: Number(h.appPrincipal) || 0,
        newPrincipal: Number(it.principal) > 0 ? Math.round(Number(it.principal)) : (Number(h.appPrincipal) || 0),
        hasPrincipal: Number(it.principal) > 0,
        checked: true,
      });
    }
  });

  return proposals;
}

/* ---------- PDF ---------- */
let pdfLoading = null;
function loadPdfJs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  pdfLoading ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'vendor/pdf.min.js';
    s.onload = () => {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
      res(window.pdfjsLib);
    };
    s.onerror = () => { pdfLoading = null; rej(new Error('PDF 읽기 도구를 불러오지 못했습니다. 인터넷 연결을 확인하세요.')); };
    document.head.appendChild(s);
  });
  return pdfLoading;
}

/** PDF의 글자를 줄 단위로 모은다. 한 줄 = 같은 높이(y)에 있는 글자 조각들을 왼쪽부터 */
async function pdfLines(file) {
  const pdfjsLib = await loadPdfJs();
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const lines = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const rows = [];
    content.items.forEach((it) => {
      const str = (it.str || '').trim();
      if (!str) return;
      const x = it.transform[4];
      const y = it.transform[5];
      let row = rows.find((r) => Math.abs(r.y - y) <= 3);
      if (!row) { row = { y, items: [] }; rows.push(row); }
      row.items.push({ x, w: it.width || 0, str });
    });
    rows.sort((a, b) => b.y - a.y);
    rows.forEach((r) => {
      r.items.sort((a, b) => a.x - b.x);
      // 가까이 붙은 조각은 한 칸으로 합친다 (예: "2026.09" + ".14")
      const cells = [];
      r.items.forEach((it) => {
        const last = cells[cells.length - 1];
        if (last && it.x - (last.x + last.w) < 2.5) {
          last.str += it.str;
          last.w = it.x + it.w - last.x;
        } else cells.push({ ...it });
      });
      lines.push({ page: p, y: r.y, cells });
    });
  }
  return lines;
}

const DATE_RE = /^(\d{4})[.\-/년\s]+(\d{1,2})[.\-/월\s]+(\d{1,2})/;
const NUM_RE = /^-?[\d,]+(\.\d+)?$/;
const COLS = [
  ['date', /거래일|일자|날짜|이용일|거래일시/],
  ['time', /시간|시각/],
  ['out', /출금|지급|찾으신/],
  ['in', /입금|맡기신|예입/],
  ['bal', /잔액/],
  ['amt', /이용금액|거래금액|^금액/],
  ['memo', /적요|내용|기재|가맹점|받는분|보낸분|메모/],
  ['branch', /취급|거래점|지점/],
];

/** 통장·카드 내역 PDF → 거래 목록 */
async function parsePdf(file) {
  const lines = await pdfLines(file);
  const allText = lines.map((l) => l.cells.map((c) => c.str).join(' ')).join('\n');
  if (!lines.length || allText.replace(/\s/g, '').length < 20) {
    throw new Error('PDF에서 글자를 찾지 못했습니다. 스캔한(사진으로 된) PDF는 읽을 수 없습니다.');
  }
  const acctMatch = allText.match(/계좌번호\s*[:：]?\s*([\d-]{8,})/) || allText.match(/\d{3,4}-\d{2,6}-\d{3,7}/);
  const cardRawAll = acctMatch ? (acctMatch[1] || acctMatch[0]) : '';

  // 표 머리글 찾기 (여러 쪽이면 쪽마다 머리글이 반복된다)
  let header = null;
  const rows = [];
  lines.forEach((line) => {
    const text = line.cells.map((c) => c.str).join(' ');
    const isHeader = (/출금|지급|찾으신/.test(text) && /입금|맡기신/.test(text))
      || (/이용금액|거래금액/.test(text) && /가맹점|이용일/.test(text));
    if (isHeader) {
      header = {};
      line.cells.forEach((c) => {
        const col = COLS.find(([, re]) => re.test(c.str));
        if (col && header[col[0]] == null) header[col[0]] = c.x + c.w / 2;
      });
      return;
    }
    if (!header || !DATE_RE.test(line.cells[0]?.str || '')) return;

    const cells = line.cells;
    const date = isoDate(cells[0].str);
    const time = timeOf(cells.map((c) => c.str).join(' '));
    const numCols = ['out', 'in', 'bal', 'amt'].filter((k) => header[k] != null)
      .sort((a, b) => header[a] - header[b]);
    const nums = cells.slice(1).filter((c) => NUM_RE.test(c.str.replace(/원$/, '')) && !/^\d{1,2}:\d{2}/.test(c.str));
    const vals = {};
    if (nums.length === numCols.length) {
      nums.forEach((c, i) => { vals[numCols[i]] = num(c.str); });   // 개수가 맞으면 순서대로
    } else {
      nums.forEach((c) => {                                          // 아니면 가까운 머리글로
        const mid = c.x + c.w / 2;
        const best = numCols.reduce((a, k) => (Math.abs(header[k] - mid) < Math.abs(header[a] - mid) ? k : a), numCols[0]);
        if (best && vals[best] == null) vals[best] = num(c.str);
      });
    }
    const texts = cells.slice(1).filter((c) => !nums.includes(c) && !/^\d{1,2}:\d{2}(:\d{2})?$/.test(c.str));
    let memoCells = texts;
    if (header.memo != null) {
      // 적요 칸 가장 가까운 글자들 (취급점 같은 오른쪽 칸은 뺀다)
      const textCols = ['memo', 'branch', 'bal', 'in', 'out', 'amt'].filter((k) => header[k] != null);
      memoCells = texts.filter((c) => {
        const mid = c.x + c.w / 2;
        const best = textCols.reduce((a, k) => (Math.abs(header[k] - mid) < Math.abs(header[a] - mid) ? k : a), 'memo');
        return best === 'memo';
      });
      if (!memoCells.length) memoCells = texts.slice(0, 1);
    }
    const memo = memoCells.map((c) => c.str).join(' ').trim();
    let amount = 0;
    if (vals.in) amount = Math.abs(vals.in);
    else if (vals.out) amount = -Math.abs(vals.out);
    else if (vals.amt) amount = -Math.abs(vals.amt);
    if (!date || !amount) return;
    rows.push({ date, time, merchant: memo || '(내용 없음)', amount, balance: vals.bal ?? null });
  });
  if (!rows.length) {
    throw new Error('PDF에서 거래 표를 찾지 못했습니다. 날짜·입금·출금(또는 이용금액) 머리글이 있는 내역 PDF를 넣어주세요.');
  }

  const isBank = header && (header.out != null || header.in != null);
  const acct = matchAccount(cardRawAll);
  return {
    kind: isBank ? '통장 PDF' : '카드 PDF',
    skipped: [],
    rows: rows.map((r) => {
      const cls = isBank ? classifyBank(r.merchant, r.amount) : { type: 'expense' };
      return {
        date: r.date, time: r.time, merchant: r.merchant, amount: r.amount, cardRaw: cardRawAll,
        accountId: acct ? acct.id : '', owner: acct ? acct.owner : '',
        type: cls.type, categoryId: cls.categoryId, memo: cls.memo || '', source: 'import:PDF',
      };
    }),
  };
}

/** 시트마다 표(행 배열)를 돌려준다 */
function sheetsToAoa(input, isText = false) {
  // CSV는 글자로 읽어야 한글이 깨지지 않는다
  const wb = XLSX.read(input, { type: isText ? 'string' : 'array', cellDates: true, raw: true });
  return wb.SheetNames.map((n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '' }));
}

export async function parseFile(file) {
  const name = file.name.toLowerCase();
  let result = null;
  if (name.endsWith('.pdf')) result = await parsePdf(file);
  if (name.endsWith('.xls')) {
    const text = await file.text();
    if (/<table|<tr/i.test(text)) {
      result = parseShinhanStatement(text) || parseHyundaiStatement(text) || parseHyundai(text);
    }
  }
  if (!result && /\.(xlsx|xls|csv|txt)$/.test(name)) {
    if (typeof XLSX === 'undefined') throw new Error('엑셀 읽기 도구를 불러오지 못했습니다. 인터넷 연결을 확인하세요.');
    const isText = /\.(csv|txt)$/.test(name);
    const input = isText
      ? (await file.text()).replace(/^\uFEFF/, '')
      : new Uint8Array(await file.arrayBuffer());
    const sheets = sheetsToAoa(input, isText);
    result = parseMyDataExcel(sheets, file.name, file._ownerHint || '')
      || parseSamsungCard(sheets) || parseShinhanCard(sheets[0]) || parseGeneric(sheets[0], file.name);
  }
  if (!result) throw new Error('읽을 수 있는 표를 찾지 못했습니다. 카드사·은행의 엑셀(.xls, .xlsx), CSV, PDF 내역을 넣어주세요.');
  result.rows.forEach((r) => {
    if (r.type === 'expense') r.categoryId ||= guessCategory(r.merchant);
    else r.categoryId = r.categoryId || null;
  });
  result.fileName = file.name;
  // 파일 안에 카드·계좌가 몇 개나 섞여 있는지 (내 것 / 아내 것 구분용)
  const cards = new Map();
  result.rows.forEach((r) => {
    const key = r.cardRaw || '(카드번호 없음)';
    const c = cards.get(key) || { cardRaw: r.cardRaw || '', count: 0, amount: 0, accountId: r.accountId || '' };
    c.count += 1;
    c.amount += r.amount;
    cards.set(key, c);
  });
  result.cards = [...cards.values()];
  return result;
}

/** 파일 내용과 앱에 이미 있는 내역을 대조한다 */
export function reconcile(parsed) {
  // 지운 카드 거래는 파일을 다시 올려도 되살리지 않는다. 지운 직접 입력은 카드 파일을 막지 않는다
  const existing = state.data.transactions.filter((t) => !(t.deleted && t.source === 'manual'));
  const live = existing.filter((t) => !t.deleted);
  const dates = parsed.rows.map((r) => r.date).sort();
  const range = { from: dates[0], to: dates[dates.length - 1] };

  // 같은 날·같은 곳·같은 금액이 여러 번일 수 있어(놀이기구 표 3장 등) 건수까지 맞춘다
  const pool = new Map();
  existing.forEach((t) => {
    const k = dedupKey(t);
    if (!pool.has(k)) pool.set(k, []);
    pool.get(k).push(t);
  });
  const matched = new Set();
  const exact = [];
  const dup = [];
  parsed.rows.forEach((r) => {
    const same = pool.get(dedupKey(r));
    if (same?.length) { matched.add(same.pop()); dup.push(r); } else exact.push(r);
  });

  // 형식이 다른 파일로 이미 넣은 같은 거래 (예: 실시간 이용내역 ↔ 명세서), 또는 카드를 골라 직접 입력한 거래.
  // 가게 이름 표기가 달라서 같은 카드·같은 금액·날짜 3일 안(환불은 7일, 해외결제는 환율 때문에 금액 3% 안)이면 같은 거래로 본다.
  const FX = /,(USD|KRW|EUR|JPY|GBP|CNY):/;
  const others = existing.filter((t) => !matched.has(t) && t.accountId && /^(import:|manual$)/.test(t.source || ''));
  const fresh = [];
  let similar = 0;
  const acctMeta = new Map((state.data.accounts || []).map((a) => [a.id, a]));
  const sameCardFamily = (aid1, aid2) => {
    if (aid1 === aid2) return true;
    const a1 = acctMeta.get(aid1), a2 = acctMeta.get(aid2);
    if (!a1 || !a2 || a1.owner !== a2.owner) return false;
    // 예전에 하이패스 계정이 생기기 전 본체 카드에 들어갔던 통행료와 중복 방지
    if (/하이패스/.test(a1.name) && /현대/.test(a1.name) && /현대/.test(a2.name)) return true;
    if (/하이패스/.test(a2.name) && /현대/.test(a2.name) && /현대/.test(a1.name)) return true;
    return false;
  };
  exact.forEach((r) => {
    let best = null;
    if (r.accountId) {
      others.forEach((t) => {
        if (matched.has(t) || !sameCardFamily(t.accountId, r.accountId) || t.source === r.source) return;
        if ((t.amount > 0) !== (r.amount > 0)) return;
        const fx = FX.test(r.merchant || '') || FX.test(t.merchant || '')
          || !/[가-힣]/.test(r.merchant || '') || !/[가-힣]/.test(t.merchant || '');
        const gap = dayGap(t.date, r.date);
        const maxGap = r.amount > 0 ? 7 : (fx ? 5 : 3);
        if (gap > maxGap || (best && best.gap <= gap)) return;
        if (t.amount === r.amount || (fx && Math.abs(t.amount - r.amount) <= Math.abs(r.amount) * 0.05)) best = { t, gap };
      });
    }
    if (best) { matched.add(best.t); dup.push(r); similar += 1; } else fresh.push(r);
  });

  // 같은 날·같은 가맹점인데 금액이 다른 건 (오타나 부분 취소일 수 있음).
  // 하루에 같은 가맹점을 여러 번 쓴 경우가 많아, 건수가 같은데 금액 구성이 다를 때만 알린다.
  const nameKey = (t) => `${t.date}|${(t.merchant || '').replace(/\s+/g, '')}`;
  const group = (list) => {
    const m = new Map();
    list.forEach((t) => {
      const k = nameKey(t);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(t);
    });
    return m;
  };
  const fileGroups = group(parsed.rows);
  const appGroups = group(live.filter((t) => t.type === 'expense'
    && t.date >= range.from && t.date <= range.to));
  const mismatched = [];
  fileGroups.forEach((fileRows, key) => {
    const appRows = appGroups.get(key);
    if (!appRows || appRows.length !== fileRows.length) return;   // 건수가 다르면 신규/누락 목록에서 다룬다
    const sortAmt = (rs) => rs.map((r) => r.amount).sort((a, b) => a - b);
    const a = sortAmt(appRows);
    const f = sortAmt(fileRows);
    if (a.join(',') === f.join(',')) return;
    mismatched.push({ app: appRows[0], file: fileRows[0], appRows, fileRows });
  });

  // 파일 기간 안에 앱에만 있는 거래 (파일에서 빠졌거나, 직접 입력한 건)
  const accounts = new Set(parsed.rows.map((r) => r.accountId).filter(Boolean));
  const onlyInApp = live.filter((t) => t.type === 'expense'
    && t.date >= range.from && t.date <= range.to
    && (accounts.size ? accounts.has(t.accountId) : true)
    && !matched.has(t));

  const note = similar
    ? `다른 형식의 파일(예: 실시간 이용내역)로 넣었거나 직접 입력한 거래 ${similar}건은 같은 카드·같은 금액·3일 안이라 같은 거래로 보고 건너뜁니다.`
    : '';
  return { fresh, dup, similar, mismatched, onlyInApp, range, note, skipped: parsed.skipped || [] };
}


/* ---------- 자동 연결: 은행 내역을 올리면 자산에도 반영 ---------- */
// 적요·금액이 맞으면 그 금액만큼 자산(연금저축·청약 등)의 원금과 평가금액을 늘린다.
// userName: 적요가 가족 이름일 때만 (예: 본인 명의 청약 자동이체), amount: 금액이 정확히 같을 때만
export const DEFAULT_AUTOLINKS = [
  { id: 'kis', name: '연금저축 자동이체', match: '한국증권|한국투자', dir: 'out', asset: '연금저축|한국투자', on: true },
  { id: 'sub', name: '주택청약 자동이체', match: '청약', dir: 'out', asset: '청약', on: true },
  { id: 'sub_self', name: '주택청약 (본인 이름 10만원 자동이체)', userName: true, amount: 100000, dir: 'out', asset: '청약', on: true },
];

export function autoLinks() {
  return state.data.autoLinks?.length ? state.data.autoLinks : DEFAULT_AUTOLINKS;
}

const OTHER_BANK = /신한|국민|우리|하나|농협|기업|K뱅|케이뱅|카카오|토스|새마을|우체국|SC|씨티|수협|부산|대구|광주|경남|제주|IBK|KB/;

/** 투자 계좌(예: 전북은행)로 쓰는 통장인지 */
function investGroupOf(accountId) {
  const a = state.data.accounts.find((x) => x.id === accountId);
  if (!a) return null;
  if (a.investGroup) return a.investGroup;
  return /전북/.test(a.name) ? 'jeonbuk' : null;
}

/** 투자 통장(전북 등)의 입출금 → 투자 원금 기록. 계좌 기준이라 금액이 바뀌어도 그대로 맞는다 */
export function applyInvestFlows(rows) {
  const notes = [];
  const users = (state.data.users || []).map((u) => u.name).filter((n) => n && n.length >= 2);
  state.data.linked ||= {};
  const inv = state.data.investment ||= { flows: [], holdings: [] };
  inv.flows ||= [];
  const flowKeys = new Set(inv.flows.map((f) => `${f.date}|${f.amount}`));
  let principalDelta = 0;
  let fxDelta = 0;
  rows.forEach((t) => {
    const group = investGroupOf(t.accountId);
    if (!group) return;
    const m = t.merchant || '';
    if (/펀드|환매|취소|이자|결산/.test(m)) return;          // 펀드 사고팔기·이자는 원금 변동 아님
    const k = `${t.date}|${t.amount}`;
    if (flowKeys.has(k) || state.data.linked[linkKey(t)]) return;
    const own = users.some((n) => m.includes(n));
    const internal = own && !OTHER_BANK.test(m.replace(/^[^가-힣A-Za-z]*/, ''));   // 같은 은행 안 본인 계좌(외화예금 등)
    inv.flows.push({
      date: t.date, amount: t.amount, group, include: !internal, memo: m,
      note: internal ? '같은 은행 본인 계좌(외화예금 등)로 이동 — 원금 변동 아님' : '통장 내역에서 자동 연결',
    });
    flowKeys.add(k);
    state.data.linked[linkKey(t)] = 'flow';
    if (internal) fxDelta += -t.amount; else principalDelta += t.amount;
  });
  if (principalDelta) notes.push(`투자 원금 ${principalDelta > 0 ? '+' : ''}${principalDelta.toLocaleString('ko-KR')}원`);
  if (fxDelta) notes.push(`외화예금으로 옮긴 돈 ${fxDelta > 0 ? '+' : ''}${fxDelta.toLocaleString('ko-KR')}원 — 달러 잔액은 월말 정리에서 고쳐주세요`);
  return notes;
}

export const linkKey = (t) => `${t.date}|${t.accountId}|${t.merchant}|${t.amount}`;

function ruleMatches(rule, t, users) {
  if (rule.on === false) return false;
  if (rule.dir === 'out' && t.amount >= 0) return false;
  if (rule.dir === 'in' && t.amount <= 0) return false;
  const m = t.merchant || '';
  if (rule.match && !new RegExp(rule.match).test(m)) return false;
  if (rule.userName && !users.some((n) => m.includes(n))) return false;
  if (rule.amount && Math.abs(t.amount) !== Number(rule.amount)) return false;
  return true;
}

/**
 * 저축·투자로 보이는 출금을 골라 '어디에 연결할지' 제안한다.
 * 규칙에 맞으면 대상 자산을 미리 골라두고, 안 맞아도 이체·투자로 분류된 출금은 목록에 꼭 올린다.
 */
export function suggestLinks(rows) {
  const users = (state.data.users || []).map((u) => u.name).filter((n) => n && n.length >= 2);
  state.data.linked ||= {};
  return rows
    .filter((t) => t.amount < 0 && !state.data.linked[linkKey(t)] && !investGroupOf(t.accountId))
    .map((t) => {
      const rule = autoLinks().find((r) => ruleMatches(r, t, users));
      const looksSaving = rule || t.type === 'investment'
        || (t.type === 'transfer' && /본인|가족|확인/.test(t.memo || ''));
      if (!looksSaving) return null;
      return { t, ruleId: rule?.id || null, asset: rule?.asset || '' };
    })
    .filter(Boolean);
}

/** 사용자가 고른 대로 자산에 반영하고, 원하면 다음부터 자동으로 고르도록 규칙을 저장한다 */
export function commitLinks(choices) {
  const notes = [];
  const users = (state.data.users || []).map((u) => u.name).filter((n) => n && n.length >= 2);
  const assets = state.data.otherAssets ||= [];
  state.data.linked ||= {};
  const sums = new Map();
  choices.forEach(({ t, assetName, remember }) => {
    if (!assetName) return;
    const a = assets.find((x) => x.name === assetName);
    if (!a) return;
    const amt = Math.abs(t.amount);
    a.principal = (a.principal || 0) + amt;
    a.value = (a.value || 0) + amt;               // 평가금액은 월말에 실제 값으로 고친다
    a.updatedAt = new Date().toISOString().slice(0, 10);
    state.data.linked[linkKey(t)] = assetName;
    const tx = state.data.transactions.find((x) => linkKey(x) === linkKey(t));
    if (tx) { tx.type = 'investment'; tx.memo = `${assetName} 납입`; markEdited(tx); }
    sums.set(assetName, (sums.get(assetName) || 0) + amt);
    if (remember) {
      // 적요가 가족 이름뿐이면 다른 이체와 헷갈리니 금액까지 같이 기억한다
      const m = (t.merchant || '').trim();
      const isName = users.some((n) => m.includes(n)) && m.replace(/[^가-힣]/g, '').length <= 5;
      const core = m.replace(/\d{3,}/g, '').replace(/[()[\]{}.*+?^$|\\]/g, '').trim() || m;
      state.data.autoLinks = autoLinks().map((r) => ({ ...r }));
      const exists = state.data.autoLinks.some((r) => ruleMatches(r, t, users) && new RegExp(r.asset).test(assetName));
      if (!exists) {
        state.data.autoLinks.push({
          id: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
          name: `${assetName} ${isName ? `(${Math.abs(t.amount).toLocaleString('ko-KR')}원)` : `(${core})`}`,
          ...(isName ? { userName: true, amount: Math.abs(t.amount) } : { match: core }),
          dir: 'out', asset: assetName.replace(/[()[\]{}.*+?^$|\\]/g, '.'), on: true,
        });
      }
    }
  });
  sums.forEach((v, k) => notes.push(`${k} +${v.toLocaleString('ko-KR')}원`));
  return notes;
}

/* ---------- 증여세 신고서 PDF (홈택스 '증여세과세표준신고 및 자진납부계산서') ---------- */
// 글자가 한 자씩 따로 들어 있어서, 위치로 단어를 다시 묶고 서식의 칸 번호(17·23·24·…·50) 옆 금액을 읽는다.
// 서식: 상속세 및 증여세법 시행규칙 별지 제10호(기본세율 적용). 왼쪽 칸 번호 x<140, 오른쪽 칸 번호 x 310~350.
const GIFT_LEFT = {
  23: 'addBack', 24: 'taxable', 25: 'deductSpouse', 26: 'deductDirect', 28: 'deductOther',
  29: 'deductMarriage', 30: 'deductBirth', 34: 'base', 35: 'rate', 36: 'calcTaxBase', 37: 'skipGen', 38: 'calcTax',
};
const GIFT_RIGHT = { 42: 'prevTax', 44: 'credit', 50: 'paid' };

async function pdfWords(file) {
  const pdfjsLib = await loadPdfJs();
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const page = await pdf.getPage(1);
  const tc = await page.getTextContent();
  const items = tc.items.filter((i) => i.str.trim()).map((i) => ({
    s: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: Math.abs(i.transform[3]),
  }));
  items.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  items.forEach((it) => {
    let r = rows.find((row) => Math.abs(row.y - it.y) < 2);
    if (!r) { r = { y: it.y, items: [] }; rows.push(r); }
    r.items.push(it);
  });
  const words = [];
  rows.forEach((r) => {
    r.items.sort((a, b) => a.x - b.x);
    let cur = null;
    r.items.forEach((it) => {
      if (cur && it.x - (cur.x + cur.w) < Math.max(1.5, it.h * 0.6)) { cur.s += it.s; cur.w = it.x + it.w - cur.x; }
      else { cur = { ...it }; words.push(cur); }
    });
  });
  return words.map((w) => ({ s: w.s.replace(/\s+/g, ''), x: w.x, y: w.y }));
}

/** 증여세 신고서 PDF를 읽어 칸별 숫자를 돌려준다. 신고서가 아니면 null */
export async function parseGiftReturn(file) {
  const words = await pdfWords(file);
  const text = words.map((w) => w.s).join('');
  if (!/증여세과세표준신고및자진납부계산서/.test(text)) return null;
  const isNum = (s) => /^[\d,]+%?$/.test(s);
  const value = (s) => (s.endsWith('%') ? s : Number(s.replace(/,/g, '')));
  // 칸 번호와 같은 줄(±3)에 있는 금액
  const pick = (fieldWord, minX, maxX) => {
    const hit = words.filter((w) => isNum(w.s) && w.x >= minX && w.x < maxX && Math.abs(w.y - fieldWord.y) <= 3)
      .sort((a, b) => Math.abs(a.y - fieldWord.y) - Math.abs(b.y - fieldWord.y))[0];
    return hit ? value(hit.s) : null;
  };
  const out = {};
  Object.entries(GIFT_LEFT).forEach(([no, key]) => {
    const fw = words.find((w) => w.s === no && w.x < 140 && words.some((v) => isNum(v.s) && v.x >= 200 && v.x < 316 && Math.abs(v.y - w.y) <= 3));
    if (fw) out[key] = pick(fw, 200, 316);
  });
  Object.entries(GIFT_RIGHT).forEach(([no, key]) => {
    const fw = words.find((w) => w.s === no && w.x > 310 && w.x < 350);
    if (fw) out[key] = pick(fw, 440, 10000);
  });
  // 17 증여재산가액: 왼쪽 칸 번호가 금액보다 한 줄 위에 있어, 같은 줄의 오른쪽 칸 번호 40으로 줄을 찾는다
  const f40 = words.find((w) => w.s === '40' && w.x > 310 && w.x < 350);
  if (f40) out.amount = pick(f40, 200, 316);
  const date = (text.match(/증여일자(\d{4})\.(\d{2})\.(\d{2})/) || []).slice(1).join('-');
  return {
    fileName: file.name,
    date,
    filing: (text.match(/\[✔\](기한내|수정|기한후)신고/) || [])[1] || '',
    docNo: (text.match(/(\d{3}-\d{4}-\d{7})/) || [])[1] || '',
    receiverInitial: (text.match(/1성명(\S)\*/) || [])[1] || '',
    giverInitial: (text.match(/8성명(\S)\*/) || [])[1] || '',
    relationText: (text.match(/증여자와의관계(\S{1,3}?)8성명/) || [])[1] || '',
    ...out,
    deductBirthTotal: (out.deductMarriage || 0) + (out.deductBirth || 0),     // 혼인·출산은 합쳐 1억
  };
}
