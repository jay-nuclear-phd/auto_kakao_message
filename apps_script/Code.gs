/**
 * 3반 결강 현황 – 데이터 저장용 Google Apps Script 웹앱
 *
 * 설치/업데이트:
 *   1) Apps Script 편집기에서 Code.gs 내용을 전부 이 코드로 바꾸고 저장
 *   2) 프로젝트 설정(톱니바퀴) → 스크립트 속성 → 속성 추가
 *        ADMIN_ID = 관리자 아이디,  ADMIN_PW = 관리자 비밀번호
 *      (비밀번호는 공개 저장소에 올라가지 않도록 코드가 아니라 여기에만 둔다)
 *   3) 함수 선택에서 setup 을 골라 ▶실행 → 권한 허용 (처음 한 번)
 *   4) 배포 → 배포 관리 → 기존 배포 연필 아이콘 → 버전: "새 버전" → 배포
 *      (새 버전으로 다시 배포해야 같은 /exec URL에 새 코드가 반영된다)
 *   웹앱 설정: 실행 사용자 = 나, 액세스 권한 = 모든 사용자
 *
 * 규칙:
 *   - 누구나: 지금 조사 중인 날짜(정오 전=오늘, 정오 후=다음 평일, 한국 시간)에 자기 입력 저장/삭제
 *   - 관리자만: 다른 날짜 저장/삭제, 총원 변경
 *   - 자동 복사: 조사 날짜가 새로 열리면(누가 목록을 불러올 때) 원본 날짜의 입력을 한 번 복사한다.
 *       지난주 같은 요일에서 복사한다. 그날 입력이 하나도 없으면(휴일) 한 주씩 더 거슬러 올라간다(최대 4주).
 *       휴가 유형(청원휴가 등)과 파견(기술유지비행 등)은 복사하지 않는다.
 *       그 날짜에 이미 입력한 사람은 건너뛴다. 복사한 날짜는 config 의 carried 에 기록해 다시 복사하지 않는다
 *       (복사된 입력을 지워도 되살아나지 않음).
 *
 * 시트 구성(없으면 자동 생성):
 *   entries: date | name | status | reason | times | updatedAt
 *            times 예: "08:00~08:30,15:30~17:30"
 *            한 사람이 같은 날 사유를 여러 개 쓰면 사유마다 한 줄 (setDay 가 그 사람의 그날 줄을 통째로 바꿈)
 *   config : key | value   (reasons: JSON 배열, total: 총원)
 */

const ENTRY_COLS = ['date', 'name', 'status', 'reason', 'times', 'updatedAt'];
const TZ = 'Asia/Seoul';

function doGet(e) {
  try {
    const p = e.parameter || {};
    if (p.action === 'list') {
      migrateReasons();
      carryForward();
      return json({ ok: true, entries: listEntries(p.from, p.to), config: getConfig() });
    }
    return json({ ok: true, config: getConfig() });
  } catch (err) {
    return json({ ok: false, error: String(err.message || err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const b = JSON.parse(e.postData.contents);
    switch (b.action) {
      case 'login':
        if (!isAdmin(b.auth)) throw new Error('아이디 또는 비밀번호가 틀렸습니다');
        break;
      case 'upsert':
        requireOpenOrAdmin(b.entry && b.entry.date, b.auth);
        upsert(b.entry);
        break;
      case 'setDay':
        requireOpenOrAdmin(b.date, b.auth);
        setDay(b.date, b.name, b.parts);
        break;
      case 'remove':
        requireOpenOrAdmin(b.date, b.auth);
        removeEntry(b.date, b.name);
        break;
      case 'addReason':
        addReason(b.reason);
        break;
      case 'setTotal':
        if (!isAdmin(b.auth)) throw new Error('관리자 로그인이 필요합니다');
        setConfig('total', String(Number(b.total)));
        break;
      default:
        throw new Error('unknown action: ' + b.action);
    }
    return json({ ok: true });
  } catch (err) {
    return json({ ok: false, error: String(err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

/* ---------- 권한 ---------- */
function isAdmin(auth) {
  const props = PropertiesService.getScriptProperties();
  const pw = props.getProperty('ADMIN_PW');
  const id = props.getProperty('ADMIN_ID') || 'admin';
  if (!pw) throw new Error('서버에 관리자 비밀번호(ADMIN_PW)가 설정되지 않았습니다');
  return !!auth && auth.id === id && auth.pw === pw;
}

// 한국 시간 기준 조사 중인 날짜. 정오 전후로 화면과 몇 분 어긋날 수 있어 ±10분 모두 허용.
function openDates() {
  const now = Date.now();
  return [now - 600000, now, now + 600000].map(function (t) { return surveyDate(new Date(t)); });
}
function surveyDate(d) {
  const parts = Utilities.formatDate(d, TZ, 'yyyy-MM-dd-HH').split('-').map(Number);
  const day = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  if (parts[3] >= 12) day.setUTCDate(day.getUTCDate() + 1);
  while (day.getUTCDay() === 0 || day.getUTCDay() === 6) day.setUTCDate(day.getUTCDate() + 1);
  return Utilities.formatDate(day, 'UTC', 'yyyy-MM-dd');
}
function requireOpenOrAdmin(date, auth) {
  if (openDates().indexOf(date) >= 0) return;
  if (!isAdmin(auth)) throw new Error('조사 중인 날짜가 아니라서 관리자 로그인이 필요합니다');
}

/* ---------- 지운 사유 정리 ---------- */
// 지운 사유 → 옮길 사유. 사유 목록에 옛 사유가 남아 있으면 (목록을 불러올 때 한 번) 입력을 옮기고 목록에서 뺀다.
const REASON_RENAMES = { '기술유지비행 파견': '기술유지비행 (파견)' };

function migrateReasons() {
  const isOld = function (r) { return Object.prototype.hasOwnProperty.call(REASON_RENAMES, r.name); };
  if (!getConfig().reasons.some(isOld)) return;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const reasons = getConfig().reasons;
    if (!reasons.some(isOld)) return;
    const sh = entriesSheet();
    readAll(sh).forEach(function (e) {
      const to = REASON_RENAMES[e.reason];
      if (to) sh.getRange(e.row, ENTRY_COLS.indexOf('reason') + 1).setValue(to);
    });
    setConfig('reasons', JSON.stringify(reasons.filter(function (r) { return !isOld(r); })));
  } finally {
    lock.releaseLock();
  }
}

/* ---------- 이전 입력 자동 복사 ---------- */
const DEFAULT_LEAVE = ['청원휴가'];

// 복사해 올 원본 날짜 후보: 지난주 같은 요일, 그 전 주, … (weeks 주 전까지)
function carrySources(date, weeks) {
  const p = date.split('-').map(Number);
  const out = [];
  for (let w = 1; w <= weeks; w++) {
    const d = new Date(Date.UTC(p[0], p[1] - 1, p[2] - 7 * w));
    out.push(Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd'));
  }
  return out;
}

function carryForward() {
  const target = surveyDate(new Date());
  const done = configValue('carried');
  if (done && done >= target) return;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if ((configValue('carried') || '') >= target) return; // 기다리는 사이 다른 요청이 복사함
    const leave = DEFAULT_LEAVE.concat(getConfig().reasons
      .filter(function (r) { return r.type === 'leave'; }).map(function (r) { return r.name; }));
    const sh = entriesSheet();
    const all = readAll(sh);
    // 지난주 같은 요일부터, 입력이 있는 첫 날짜 (입력이 하나도 없는 날은 휴일로 보고 건너뜀)
    const source = carrySources(target, 4).find(function (d) { return all.some(function (e) { return e.date === d; }); });
    const have = {};
    all.forEach(function (e) { if (e.date === target) have[e.name] = true; });
    const now = new Date().toISOString();
    const rows = all
      .filter(function (e) { return e.date === source && e.status === 'absent' && leave.indexOf(e.reason) < 0 && !/파견|기술유지비행/.test(e.reason) && !have[e.name]; })
      .map(function (e) { return ["'" + target, e.name, e.status, e.reason, "'" + e.times, now]; });
    if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, ENTRY_COLS.length).setValues(rows);
    setConfig('carried', "'" + target);
  } finally {
    lock.releaseLock();
  }
}

/* ---------- spreadsheet ---------- */
function getSpreadsheet() {
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  const ss = SpreadsheetApp.create('3반 결강 현황 데이터');
  props.setProperty('SHEET_ID', ss.getId());
  return ss;
}

/** 편집기에서 한 번 실행: 권한 승인 + 시트 생성 */
function setup() {
  const ss = getSpreadsheet();
  entriesSheet();
  configSheet();
  Logger.log('데이터 시트: ' + ss.getUrl());
}

/* ---------- entries ---------- */
function entriesSheet() {
  const ss = getSpreadsheet();
  let sh = ss.getSheetByName('entries');
  if (!sh) sh = ss.insertSheet('entries');
  const head = sh.getRange(1, 1, 1, ENTRY_COLS.length).getDisplayValues()[0];
  if (head.join('|') !== ENTRY_COLS.join('|')) {
    sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), ENTRY_COLS.length)).clearContent();
    sh.getRange(1, 1, 1, ENTRY_COLS.length).setValues([ENTRY_COLS]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function readAll(sh) {
  const n = sh.getLastRow() - 1;
  if (n <= 0) return [];
  return sh.getRange(2, 1, n, ENTRY_COLS.length).getDisplayValues().map(function (r, i) {
    return { row: i + 2, date: r[0], name: r[1], status: r[2], reason: r[3], times: r[4], updatedAt: r[5] };
  });
}

function listEntries(from, to) {
  return readAll(entriesSheet())
    .filter(function (e) { return (!from || e.date >= from) && (!to || e.date <= to); })
    .map(function (e) { delete e.row; return e; });
}

const TIMES_RE = /^\d{2}:\d{2}~\d{2}:\d{2}(,\d{2}:\d{2}~\d{2}:\d{2})*$/;
function validateEntry(x) {
  if (!x || !/^\d{4}-\d{2}-\d{2}$/.test(x.date)) throw new Error('잘못된 날짜');
  if (!x.name || String(x.name).length > 40) throw new Error('잘못된 이름');
  if (x.status !== 'none' && x.status !== 'absent') throw new Error('잘못된 상태');
  if (x.status === 'absent') {
    if (!TIMES_RE.test(x.times || '')) throw new Error('잘못된 시간');
    x.times.split(',').forEach(function (r) {
      const se = r.split('~');
      if (!(se[0] >= '08:00' && se[1] <= '17:30' && se[0] < se[1])) throw new Error('잘못된 시간: ' + r);
    });
    if (!x.reason || String(x.reason).length > 30) throw new Error('잘못된 사유');
  }
}

function upsert(x) {
  validateEntry(x);
  const sh = entriesSheet();
  // 앞에 ' 를 붙여 시트가 날짜/시간으로 자동 변환하지 않게 텍스트로 저장
  const row = ["'" + x.date, x.name, x.status, x.reason || '', x.times ? "'" + x.times : '', new Date().toISOString()];
  const hits = readAll(sh).filter(function (e) { return e.date === x.date && e.name === x.name; });
  if (hits.length === 1) { sh.getRange(hits[0].row, 1, 1, row.length).setValues([row]); return; }
  hits.reverse().forEach(function (e) { sh.deleteRow(e.row); });
  sh.appendRow(row);
}

// 한 사람의 그날 입력을 사유별 parts [{reason, times}] 로 통째로 바꾼다.
function setDay(date, name, parts) {
  if (!Array.isArray(parts) || !parts.length || parts.length > 6) throw new Error('잘못된 입력');
  const rows = parts.map(function (p) {
    const x = { date: date, name: name, status: 'absent', reason: p && p.reason, times: p && p.times };
    validateEntry(x);
    return x;
  });
  const seen = {};
  rows.forEach(function (x) {
    if (seen[x.reason]) throw new Error('같은 사유가 두 번 있습니다: ' + x.reason);
    seen[x.reason] = true;
  });
  const ranges = [];
  rows.forEach(function (x) { x.times.split(',').forEach(function (r) { ranges.push(r.split('~')); }); });
  ranges.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i][0] < ranges[i - 1][1]) throw new Error('사유끼리 시간이 겹칩니다');
  }
  removeEntry(date, name);
  const now = new Date().toISOString();
  const values = rows.map(function (x) { return ["'" + x.date, x.name, x.status, x.reason, "'" + x.times, now]; });
  const sh = entriesSheet();
  sh.getRange(sh.getLastRow() + 1, 1, values.length, ENTRY_COLS.length).setValues(values);
}

function removeEntry(date, name) {
  const sh = entriesSheet();
  const hits = readAll(sh).filter(function (e) { return e.date === date && e.name === name; });
  hits.reverse().forEach(function (e) { sh.deleteRow(e.row); });
}

/* ---------- config ---------- */
function configSheet() {
  const ss = getSpreadsheet();
  let sh = ss.getSheetByName('config');
  if (!sh) {
    sh = ss.insertSheet('config');
    sh.getRange('B:B').setNumberFormat('@');
    sh.getRange(1, 1, 3, 2).setValues([['key', 'value'], ['reasons', '[]'], ['total', '45']]);
  }
  return sh;
}

function getConfig() {
  const rows = configSheet().getDataRange().getDisplayValues();
  const cfg = {};
  rows.slice(1).forEach(function (r) { cfg[r[0]] = r[1]; });
  let reasons = [];
  try { reasons = JSON.parse(cfg.reasons || '[]'); } catch (e) {}
  return { reasons: reasons, total: Number(cfg.total) || 45 };
}

function configValue(key) {
  const rows = configSheet().getDataRange().getDisplayValues();
  for (let i = 1; i < rows.length; i++) if (rows[i][0] === key) return rows[i][1];
  return '';
}

function setConfig(key, value) {
  const sh = configSheet();
  const rows = sh.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][0] === key) { sh.getRange(i + 1, 2).setValue(value); return; }
  }
  sh.appendRow([key, value]);
}

function addReason(r) {
  if (!r || !r.name || String(r.name).length > 30) throw new Error('잘못된 사유');
  if (r.type !== 'leave' && r.type !== 'time') throw new Error('잘못된 사유 유형');
  const reasons = getConfig().reasons;
  if (!reasons.some(function (x) { return x.name === r.name; })) {
    reasons.push({ name: String(r.name), type: r.type });
    setConfig('reasons', JSON.stringify(reasons));
  }
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
