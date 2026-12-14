const BASE = process.env.IVIS_URL || 'http://127.0.0.1:8000';
const jars = {};
async function call(user, method, path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (user) headers.Cookie = `ivis_sid=${jars[user]}`;
  const r = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie');
  if (sc && user === undefined) {}
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text.slice(0, 80); }
  return { status: r.status, data, setCookie: sc };
}
async function login(u) {
  const r = await call(undefined, 'POST', '/api/login', { username: u, password: 'demo1234' });
  jars[u] = /ivis_sid=([0-9a-f]+)/.exec(r.setCookie || '')[1];
}
const log = (label, r) => console.log(label.padEnd(34), r.status, typeof r.data === 'string' ? r.data : JSON.stringify(r.data).slice(0, 160));

for (const u of ['vadovas', 'atsakingas', 'darbuotojas2', 'finansai']) await login(u);

// 1. Vadovas sukuria ir pateikia užklausą darbuotojui darbuotojas2
const emps = await call('vadovas', 'GET', '/api/users?role=darbuotojas');
const emp2 = emps.data.items.find(x => x.full_name === 'Darbuotojas Du');
const cats = await call('vadovas', 'GET', '/api/categories');
const kompCat = cats.data.items.find(c => c.code === 'KOMP');
const rq = await call('vadovas', 'POST', '/api/requests', { recipient_id: emp2.id, category_id: kompCat.id, reason: 'Testas', priority: 'aukstas', submit: true });
log('1 create+submit request', rq);
const rqId = rq.data.id;

// 2. Atsakingas patvirtina
log('2 approve', await call('atsakingas', 'POST', `/api/requests/${rqId}/approve`));

// 3. Atsakingas sukuria aktą su laisvu vienetu
const items = await call('atsakingas', 'GET', '/api/items?status=LAISVAS&category_id=' + kompCat.id);
const act = await call('atsakingas', 'POST', `/api/requests/${rqId}/acts`, { item_id: items.data.items[0].id });
log('3 create act', act);
const actId = act.data.id;

// 4. Pateikti šalims, abi patvirtina
log('4 send act', await call('atsakingas', 'POST', `/api/acts/${actId}/send`));
log('5 gavejas confirms', await call('darbuotojas2', 'POST', `/api/acts/${actId}/confirm`));
const fin = await call('atsakingas', 'POST', `/api/acts/${actId}/confirm`);
log('6 perdavejas confirms (done)', fin);

// 7. Akto spausdinimas ir ataskaitos
const printed = await fetch(BASE + `/api/acts/${actId}/print`, { headers: { Cookie: `ivis_sid=${jars.atsakingas}` } });
console.log('7 print act'.padEnd(34), printed.status, printed.headers.get('content-type'), (await printed.text()).includes('Patvirtinimai') ? 'has confirmations' : 'MISSING');
const csv = await fetch(BASE + '/api/reports/assigned?format=csv', { headers: { Cookie: `ivis_sid=${jars.atsakingas}` } });
const bytes = new Uint8Array(await csv.arrayBuffer());
console.log('8 csv BOM'.padEnd(34), csv.status, Array.from(bytes.slice(0, 3)).map(b => b.toString(16)).join(' '), 'rows:', Buffer.from(bytes).toString('utf8').split('\r\n').length - 2);

// 9. Klaidos: EMP negali kurti aktų; neteisingas slaptažodis; audito įrašai
log('9 wrong password', await call(undefined, 'POST', '/api/login', { username: 'admin', password: 'nope' }));
await login('admin');
log('10 audit list (admin)', await call('admin', 'GET', '/api/admin/audit'));
log('11 notifications (admin)', await call('admin', 'GET', '/api/admin/notifications'));
log('12 flush outbox (admin)', await call('admin', 'POST', '/api/admin/notifications/flush', { force: true }));
log('13 404 unknown api', await call('admin', 'GET', '/api/nope'));
