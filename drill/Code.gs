/**
 * Micro Practice Bank — Google Sheet sync (Apps Script web app)
 *
 * 1. Change SECRET below to your own phrase. Type the same phrase into the site's sync panel.
 * 2. Deploy → New deployment → type "Web app" → Execute as: Me → Who has access: Anyone.
 * 3. Copy the Web app URL (ends in /exec) into the site's sync panel.
 *
 * The site sends every answer here. Each answer becomes one row on the "Attempts" tab and
 * is never deleted, so the Sheet keeps your full history. The "Summary" tab is rebuilt after
 * every sync with one row per question (times seen, times right, last result).
 * The "Goal" tab shows your deadline goal (finish-by date and which modules/banks it covers);
 * every device reads it from here, and the newest change from any device wins.
 * The "Session" tab holds your in-progress practice session so you can start on your phone and
 * continue on your computer (newest copy wins). It is a working tab; no need to edit it.
 */
const SECRET = 'change-this-phrase';

const ATTEMPTS = 'Attempts';
const SUMMARY = 'Summary';
const HEAD = ['uid', 'When', 'ts', 'Device', 'Bank', 'Module', 'Question ID', 'Q#', 'Question', 'Picked', 'Correct?', 'Source', 'Seen', 'Right'];
const LETTERS = 'ABCD';

function doGet(e) {
  const key = e && e.parameter ? e.parameter.key : '';
  if (key !== SECRET) return out_({ ok: false, error: 'Wrong secret phrase' });
  return out_({ ok: true, stats: stats_(), goal: goal_(), session: session_() });
}

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: 'Bad request' }); }
  if (!body || body.key !== SECRET) return out_({ ok: false, error: 'Wrong secret phrase' });
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = attempts_();
    const have = new Set();
    const last = sh.getLastRow();
    if (last > 1) sh.getRange(2, 1, last - 1, 1).getValues().forEach(function (r) { have.add(String(r[0])); });
    const rows = [];
    (body.attempts || []).forEach(function (a) {
      if (!a || !a.uid || have.has(String(a.uid))) return;   // already saved — safe to resend
      have.add(String(a.uid));
      const picked = Array.isArray(a.picked) ? a.picked.map(function (i) { return typeof i === 'number' ? LETTERS[i] : i; }).join('') : (a.picked || '');
      rows.push([a.uid, new Date(a.ts || Date.now()), a.ts || Date.now(), a.device || '', a.exam || '', a.topic || '', a.id, a.n || '', a.q || '',
                 picked, a.ok ? 'right' : 'wrong', a.source || 'answer', a.source === 'baseline' ? (a.seen || 0) : 1, a.source === 'baseline' ? (a.right || 0) : (a.ok ? 1 : 0)]);
    });
    if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, HEAD.length).setValues(rows);
    if (body.goal && Number(body.goal.at) > Number((goal_() || {}).at || 0)) saveGoal_(body.goal);
    if (body.session && body.session.sid && Number(body.session.at) > Number((sessionMeta_() || {}).at || 0)) saveSession_(body.session);
    const stats = stats_();
    summary_(stats);
    return out_({ ok: true, stats: stats, goal: goal_(), session: session_(), added: rows.length });
  } finally {
    lock.releaseLock();
  }
}

/* one entry per question: seen, right, last result, when, and a dated list of misses */
function stats_() {
  const sh = attempts_();
  const n = sh.getLastRow() - 1;
  const st = {};
  if (n < 1) return st;
  sh.getRange(2, 1, n, HEAD.length).getValues().forEach(function (r) {
    const id = String(r[6]); if (!id) return;
    const ts = Number(r[2]) || 0, ok = r[10] === 'right', src = r[11];
    const s = st[id] || (st[id] = { seen: 0, right: 0, last: null, lastAt: 0, misses: [], bank: r[4], topic: r[5], q: r[8] });
    if (src === 'baseline') { s.seen += Number(r[12]) || 0; s.right += Number(r[13]) || 0; }
    else { s.seen++; if (ok) s.right++; else s.misses.push([ts, String(r[9])]); }
    if (ts >= s.lastAt) { s.lastAt = ts; s.last = ok; }
  });
  return st;
}

function summary_(stats) {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(SUMMARY) || ss.insertSheet(SUMMARY);
  sh.clearContents();
  const rows = [['Question ID', 'Bank', 'Module', 'Question', 'Seen', 'Right', 'Wrong', 'Last result', 'Last answered']];
  Object.keys(stats).sort().forEach(function (id) {
    const s = stats[id];
    rows.push([id, s.bank || '', s.topic || '', s.q || '', s.seen, s.right, s.seen - s.right, s.last ? 'right' : 'wrong', s.lastAt ? new Date(s.lastAt) : '']);
  });
  sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  sh.setFrozenRows(1);
}

function attempts_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(ATTEMPTS);
  if (!sh) { sh = ss.insertSheet(ATTEMPTS); sh.getRange(1, 1, 1, HEAD.length).setValues([HEAD]); sh.setFrozenRows(1); sh.hideColumns(1); sh.hideColumns(3); }
  return sh;
}

/* deadline goal: { deadline: 'YYYY-MM-DD' or '', topics: [...] | 'EVERY' (every module) | 'ALL' (Modules 1–17, from before Unit 3) | null (Modules 9–17, from before Modules 1–8 were added),
   banks: [...] or null (all), at: ms timestamp } */
function goal_() {
  const raw = PropertiesService.getScriptProperties().getProperty('goal');
  return raw ? JSON.parse(raw) : null;
}
function saveGoal_(g) {
  const clean = { deadline: String(g.deadline || ''), topics: Array.isArray(g.topics) ? g.topics : (g.topics === 'ALL' || g.topics === 'EVERY') ? g.topics : null,
                  banks: Array.isArray(g.banks) ? g.banks : null, at: Number(g.at) };
  PropertiesService.getScriptProperties().setProperty('goal', JSON.stringify(clean));
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName('Goal') || ss.insertSheet('Goal');
  sh.clearContents();
  sh.getRange(1, 1, 4, 2).setValues([
    ['Finish by', clean.deadline || '(none)'],
    ['Modules', Array.isArray(clean.topics) ? clean.topics.join(', ') : clean.topics === 'EVERY' ? 'Every module' : clean.topics === 'ALL' ? 'Modules 1–17' : 'Modules 9–17'],
    ['Banks', clean.banks ? clean.banks.map(function (b) { return b === 'S' ? 'Scenarios' : b === 'D' ? 'Direct' : b; }).join(', ') : 'Scenarios, Direct'],
    ['Last changed', new Date(clean.at)]]);
}

/* in-progress session: row 1 = labels, row 2 = sid / time / device / device name / cleared, rows 4+ = the session JSON in 40,000-character pieces */
const SESSION = 'Session';
const CHUNK = 40000;
function sessionMeta_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(SESSION);
  if (!sh || sh.getLastRow() < 2) return null;
  const m = sh.getRange(2, 1, 1, 5).getValues()[0];
  if (!m[0]) return null;
  return { sid: String(m[0]), at: Number(m[1]) || 0, device: String(m[2] || ''), dname: String(m[3] || ''), cleared: m[4] === true || m[4] === 'TRUE' || m[4] === 'true' };
}
function session_() {
  const meta = sessionMeta_();
  if (!meta) return null;
  if (!meta.cleared) {
    const sh = SpreadsheetApp.getActive().getSheetByName(SESSION);
    const n = sh.getLastRow() - 3;
    try { meta.data = n > 0 ? JSON.parse(sh.getRange(4, 1, n, 1).getValues().map(function (r) { return String(r[0]); }).join('')) : null; } catch (err) { meta.data = null; }
  }
  return meta;
}
function saveSession_(s) {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(SESSION) || ss.insertSheet(SESSION);
  sh.clearContents();
  sh.getRange(1, 1, 1, 5).setValues([['Session ID', 'Last changed (ms)', 'Device', 'Device name', 'Ended']]);
  sh.getRange(2, 1, 1, 5).setValues([[String(s.sid), Number(s.at), String(s.device || ''), String(s.dname || ''), !!s.cleared]]);
  if (s.cleared || !s.data) return;
  const json = JSON.stringify(s.data), pieces = [];
  for (let i = 0; i < json.length; i += CHUNK) pieces.push([json.substr(i, CHUNK)]);
  const rng = sh.getRange(4, 1, pieces.length, 1);
  rng.setNumberFormat('@');   // keep every piece as text so digits are never reinterpreted
  rng.setValues(pieces);
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
