'use strict';

// ---------------------------------------------------------------- konstantos
const R = {
  EMP: 'darbuotojas', HEAD: 'padalinio_vadovas', RESP: 'atsakingas_asmuo',
  FIN: 'finansu_skyrius', DIR: 'generalinis_direktorius', ADM: 'administratorius',
};
const ROLES = {
  darbuotojas: 'Darbuotojas', padalinio_vadovas: 'Padalinio vadovas', atsakingas_asmuo: 'Atsakingas asmuo',
  finansu_skyrius: 'Finansų skyrius', generalinis_direktorius: 'Generalinis direktorius', administratorius: 'Administratorius',
};
const ITEM_ST = { LAISVAS: 'Laisvas', REZERVUOTAS: 'Rezervuotas', NAUDOJAMAS: 'Naudojamas', GRAZINTAS: 'Grąžintas', SUGADINTAS: 'Sugadintas', ISREGISTRUOTAS: 'Išregistruotas' };
const REQ_ST = { SUKURTA: 'Sukurta', PATEIKTA: 'Pateikta', PATVIRTINTA: 'Patvirtinta', ATMESTA: 'Atmesta', IVYKDYTA: 'Įvykdyta', ATSAUKTA: 'Atšaukta' };
const ACT_ST = { RENGIAMAS: 'Rengiamas', LAUKIA_PATVIRTINIMO: 'Laukia patvirtinimo', UZBAIGTAS: 'Užbaigtas', ANULIUOTAS: 'Anuliuotas' };
const RET_ST = { PATEIKTAS: 'Pateiktas', PRIIMTAS: 'Priimtas' };
const PO_ST = { RENGIAMAS: 'Rengiamas', UZSAKYTAS: 'Užsakytas', DALINAI_GAUTAS: 'Dalinai gautas', GAUTAS: 'Gautas', ATSAUKTAS: 'Atšauktas' };
const PAY_ST = { NEAPMOKETA: 'Neapmokėta', APMOKETA: 'Apmokėta' };
const NOTIF_ST = { LAUKIA: 'Laukia', ISSIUSTA: 'Išsiųsta', KLAIDA: 'Klaida' };
const PRI = { itprastas: 'Įprastas', aukstas: 'Aukštas', skubus: 'Skubus' };
const MOVE_T = { REGISTRAVIMAS: 'Registravimas', PERDAVIMAS: 'Perdavimas', GRAZINIMAS: 'Grąžinimas' };
const PARTY = { perdavejas: 'Perduodantis', gavejas: 'Gaunantis' };
const NAV = {
  darbuotojas: [['#/inventorius', 'Mano inventorius'], ['#/aktai', 'Perdavimo aktai'], ['#/grazinimai', 'Grąžinimai']],
  padalinio_vadovas: [['#/uzklausos', 'Užklausos'], ['#/inventorius', 'Padalinio inventorius'], ['#/ataskaitos', 'Ataskaitos']],
  atsakingas_asmuo: [['#/uzklausos', 'Užklausos'], ['#/aktai', 'Aktai'], ['#/grazinimai', 'Grąžinimai'], ['#/inventorius', 'Inventorius'],
    ['#/pirkimai', 'Pirkimai'], ['#/kategorijos', 'Kategorijos'], ['#/tiekejai', 'Tiekėjai'], ['#/ataskaitos', 'Ataskaitos']],
  finansu_skyrius: [['#/inventorius', 'Inventorius'], ['#/uzklausos', 'Užklausos'], ['#/aktai', 'Aktai'], ['#/pirkimai', 'Pirkimai'],
    ['#/saskaitos', 'Sąskaitos'], ['#/ataskaitos', 'Ataskaitos']],
  generalinis_direktorius: [['#/uzklausos', 'Užklausos'], ['#/aktai', 'Aktai'], ['#/grazinimai', 'Grąžinimai'], ['#/inventorius', 'Inventorius'],
    ['#/pirkimai', 'Pirkimai'], ['#/saskaitos', 'Sąskaitos'], ['#/atsakomybes', 'Atsakomybės'], ['#/tiekejai', 'Tiekėjai'],
    ['#/kategorijos', 'Kategorijos'], ['#/ataskaitos', 'Ataskaitos']],
  administratorius: [['#/admin/vartotojai', 'Vartotojai'], ['#/admin/padaliniai', 'Padaliniai'], ['#/admin/auditas', 'Auditas'],
    ['#/admin/pranesimai', 'Pranešimai']],
};

// ---------------------------------------------------------------- būsena ir pagalbinės funkcijos
let me = null;
let responsible = false;
let renderSeq = 0;
let lineCatOpts = '';

const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sel = (list, value, label = x => x.name, val = x => x.id) =>
  list.map(x => `<option value="${esc(val(x))}"${String(val(x)) === String(value ?? '') ? ' selected' : ''}>${esc(label(x))}</option>`).join('');
const badge = (map, s) => `<span class="badge s-${esc(s)}">${esc(map[s] || s || '—')}</span>`;
const eur = c => (c === null || c === undefined) ? '—' : (c / 100).toFixed(2).replace('.', ',') + ' EUR';
const eurPlain = c => (c === null || c === undefined) ? '' : (c / 100).toFixed(2).replace('.', ',');
const vilnius = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Vilnius', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const when = s => {
  if (!s) return '—';
  const p = {};
  for (const x of vilnius.formatToParts(new Date(s))) p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
};
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vilnius' }).format(new Date());
const shift = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const qs = o => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined && v !== null)).toString();
const dash = v => (v === null || v === undefined || v === '') ? '—' : esc(v);
const row = (href, cells) => `<tr${href ? ` data-href="${href}"` : ''}>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`;
const table = (heads, rows) => `<div class="table-wrap"><table><thead><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr></thead>` +
  `<tbody>${rows.length ? rows.join('') : `<tr><td colspan="${heads.length}" class="muted">Įrašų nėra.</td></tr>`}</tbody></table></div>`;
const details = pairs => `<dl class="details">${pairs.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
const parseHash = () => {
  const [p, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  return { parts: p.split('/').filter(Boolean), q: Object.fromEntries(new URLSearchParams(query)) };
};

let toastTimer = null;
function toast(msg, isErr = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (isErr ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, 4000);
}

// ---------------------------------------------------------------- HTTP
async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const isJson = (res.headers.get('Content-Type') || '').includes('application/json');
  const data = isJson ? await res.json() : null;
  if (res.status === 401 && url !== '/api/login') me = null;
  if (!res.ok) throw new Error((data && data.error) || `Klaida (${res.status})`);
  return data;
}
const get = u => api('GET', u);
const post = (u, b = {}) => api('POST', u, b);
const put = (u, b = {}) => api('PUT', u, b);

async function loadMe() {
  const r = await get('/api/me');
  me = r.user;
  responsible = !!r.responsible;
}

// ---------------------------------------------------------------- puslapiai
function viewLogin() {
  return `<section class="login"><h1>IVIS</h1><p class="muted">Įmonės IT inventoriaus valdymo sistema</p>
  <form data-form="login" class="stack">
    <label>Prisijungimo vardas<input name="username" required autocomplete="username"></label>
    <label>Slaptažodis<input name="password" type="password" required autocomplete="current-password"></label>
    <button>Prisijungti</button>
  </form>
  <details class="hint"><summary>Demo paskyros</summary>
    <p>admin · direktorius · vadovas · atsakingas · finansai · darbuotojas1 · darbuotojas2<br>Slaptažodis: <code>demo1234</code></p>
  </details></section>`;
}

async function viewDashboard() {
  const d = await get('/api/dashboard');
  return `<h1>Pradžia</h1>
  <p class="muted">${esc(ROLES[me.role])}${me.department_name ? ' · ' + esc(me.department_name) : ''}</p>
  <div class="tiles">${d.tiles.map(t => `<a class="tile" href="${esc(t.link)}"><span class="v">${esc(t.value)}</span><span>${esc(t.label)}</span></a>`).join('')}</div>`;
}

async function viewItems(q) {
  const f = { q: q.q || '', category_id: q.category_id || '', status: q.status || '', sort: q.sort || 'asset_code', dir: q.dir || 'asc' };
  const [{ items }, { items: cats }] = await Promise.all([get('/api/items?' + qs(f)), get('/api/categories')]);
  const rows = items.map(it => row(`#/inventorius/${it.id}`, [
    `<code>${esc(it.asset_code)}</code>`, esc(it.name), dash(it.category), dash(it.serial_no),
    badge(ITEM_ST, it.status), dash(it.holder_name), dash(it.department_name), dash(it.location),
  ]));
  const statusOpts = Object.entries(ITEM_ST).map(([k, v]) => `<option value="${k}"${f.status === k ? ' selected' : ''}>${v}</option>`).join('');
  const sortOpts = [['asset_code', 'Kodas'], ['name', 'Pavadinimas'], ['status', 'Būsena'], ['acquired_on', 'Įsigijimo data']]
    .map(([k, v]) => `<option value="${k}"${f.sort === k ? ' selected' : ''}>${v}</option>`).join('');
  const reg = responsible && me.role === R.RESP ? `<details class="card"><summary>Registruoti naują inventorių</summary>
    <form data-form="itemCreate" class="grid">
      <label>Kategorija<select name="category_id" required>${sel(cats.filter(c => c.active), '')}</select></label>
      <label>Pavadinimas<input name="name" required maxlength="120"></label>
      <label>Vieta<input name="location" required maxlength="120"></label>
      <label>Kiekis<input name="count" type="number" min="1" max="200" value="1" required></label>
      <label class="wide">Serijiniai numeriai (neprivaloma; po vieną eilutėje arba per kablelį)<textarea name="serials" rows="2"></textarea></label>
      <button>Registruoti</button>
    </form></details>` : '';
  return `<h1>Inventorius</h1>
  <form class="filters" data-form="filter">
    <label>Paieška<input name="q" placeholder="Kodas, pavadinimas, serijinis nr." value="${esc(f.q)}"></label>
    <label>Kategorija<select name="category_id"><option value="">Visos</option>${sel(cats, f.category_id)}</select></label>
    <label>Būsena<select name="status"><option value="">Visos</option>${statusOpts}</select></label>
    <label>Rūšiuoti pagal<select name="sort">${sortOpts}</select></label>
    <label>Tvarka<select name="dir"><option value="asc"${f.dir === 'asc' ? ' selected' : ''}>Didėjimo</option><option value="desc"${f.dir === 'desc' ? ' selected' : ''}>Mažėjimo</option></select></label>
    <button>Rodyti</button>
    <a class="btn ghost" href="/api/items?${qs({ ...f, format: 'csv' })}">Eksportuoti CSV</a>
  </form>
  ${reg}
  ${table(['Kodas', 'Pavadinimas', 'Kategorija', 'Serijinis nr.', 'Būsena', 'Naudotojas', 'Padalinys', 'Vieta'], rows)}`;
}

async function viewItem(id) {
  const d = await get(`/api/items/${id}`);
  const it = d.item;
  const mine = me.role === R.EMP && it.holder_id === me.id;
  let action = '';
  if (d.open_return) {
    action += `<p class="alert info">Grąžinimo prašymas <a href="#/grazinimai/${d.open_return.id}">${esc(d.open_return.number)}</a> laukia priėmimo.</p>`;
  } else if (mine && it.status === 'NAUDOJAMAS') {
    action += `<details class="card"><summary>Prašyti grąžinti inventorių</summary>
      <form data-form="returnCreate" data-id="${it.id}" class="stack narrow">
        <label>Grąžinimo priežastis<textarea name="reason" required maxlength="500"></textarea></label>
        <label>Pageidaujama data<input type="date" name="desired_date"></label>
        <button>Pateikti prašymą</button>
      </form></details>`;
  }
  if (me.role === R.FIN) {
    const { items: invs } = await get('/api/invoices');
    action += `<details class="card"><summary>Įsigijimo duomenys</summary>
      <form data-form="acquisition" data-id="${it.id}" class="grid">
        <label>Sąskaita<select name="invoice_id"><option value="">—</option>${sel(invs, it.invoice_id, i => `${i.number} (${i.supplier_name})`)}</select></label>
        <label>Įsigijimo data<input type="date" name="acquired_on" value="${esc(it.acquired_on || '')}"></label>
        <label>Vertė (EUR)<input name="value_eur" inputmode="decimal" placeholder="0,00" value="${eurPlain(it.value_cents)}"></label>
        <button>Išsaugoti</button>
      </form></details>`;
  }
  const rows = d.movements.map(m => row(null, [
    when(m.ts), esc(MOVE_T[m.type] || m.type), dash(m.from_name), dash(m.to_name), dash(m.document), dash(m.note), dash(m.actor_name),
  ]));
  return `<p><a href="#/inventorius">← Inventorius</a></p>
  <h1>${esc(it.name)}</h1>
  ${details([
    ['Kodas', `<code>${esc(it.asset_code)}</code>`], ['Serijinis nr.', dash(it.serial_no)], ['Kategorija', dash(it.category)],
    ['Būsena', badge(ITEM_ST, it.status)], ['Naudotojas', dash(it.holder_name)], ['Padalinys', dash(it.department_name)],
    ['Vieta', dash(it.location)], ['Įsigijimo data', dash(it.acquired_on)], ['Vertė', eur(it.value_cents)],
    ['Sąskaita', it.invoice_id ? `#${it.invoice_id}` : '—'],
  ])}
  ${d.open_act ? `<p class="alert info">Aktyvus perdavimo aktas: <a href="#/aktai/${d.open_act.id}">${esc(d.open_act.number)}</a> (${esc(ACT_ST[d.open_act.status])})</p>` : ''}
  ${action}
  <h2>Judėjimo istorija</h2>
  ${table(['Laikas', 'Veiksmas', 'Iš', 'Kam', 'Dokumentas', 'Pastaba', 'Atliko'], rows)}`;
}

async function viewRequests() {
  const { items } = await get('/api/requests');
  const rows = items.map(r => row(`#/uzklausos/${r.id}`, [
    `<code>${esc(r.number)}</code>`, dash(r.recipient_name), dash(r.category_name), esc(PRI[r.priority]),
    badge(REQ_ST, r.status), dash(r.author_name), dash(r.department_name), when(r.created_at),
  ]));
  const btn = me.role === R.HEAD ? '<a class="btn" href="#/uzklausos/nauja">+ Nauja užklausa</a>' : '';
  return `<div class="head"><h1>Priskyrimo užklausos</h1>${btn}</div>
  ${table(['Nr.', 'Gavėjas', 'Kategorija', 'Prioritetas', 'Būsena', 'Autorius', 'Padalinys', 'Sukurta'], rows)}`;
}

async function viewRequestForm(id) {
  const rq = id ? (await get(`/api/requests/${id}`)).request : null;
  const [{ items: users }, { items: cats }] = await Promise.all([get('/api/users'), get('/api/categories')]);
  return `<h1>${rq ? 'Redaguoti užklausą ' + esc(rq.number) : 'Nauja priskyrimo užklausa'}</h1>
  <form data-form="requestSave"${rq ? ` data-id="${rq.id}"` : ''} class="stack narrow">
    <label>Gavėjas (darbuotojas)<select name="recipient_id" required>${sel(users, rq && rq.recipient_id, u => u.full_name, u => u.id)}</select></label>
    <label>Kategorija<select name="category_id" required>${sel(cats.filter(c => c.active), rq && rq.category_id, c => c.name)}</select></label>
    <label>Prioritetas<select name="priority">${Object.entries(PRI).map(([k, v]) => `<option value="${k}"${(rq ? rq.priority : 'itprastas') === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
    <label>Poreikio priežastis<textarea name="reason" required maxlength="500">${esc(rq ? rq.reason : '')}</textarea></label>
    ${rq ? `<input type="hidden" name="expected_version" value="${rq.version}">`
      : '<label class="check"><input type="checkbox" name="submit"> Pateikti vertinimui iš karto</label>'}
    <div><button>${rq ? 'Išsaugoti' : 'Sukurti'}</button></div>
  </form>`;
}

async function viewRequest(id) {
  const { request: r, acts, orders } = await get(`/api/requests/${id}`);
  const isAuthor = r.author_id === me.id;
  const openAct = acts.some(a => a.status === 'RENGIAMAS' || a.status === 'LAUKIA_PATVIRTINIMO');
  let act = '';
  if (me.role === R.HEAD && isAuthor) {
    if (r.status === 'SUKURTA') {
      act += `<a class="btn ghost" href="#/uzklausos/${r.id}/redaguoti">Redaguoti</a>
        <button data-act="reqSubmit" data-id="${r.id}">Pateikti vertinimui</button>
        <button class="ghost" data-act="reqCancel" data-id="${r.id}">Atšaukti</button>`;
    } else if (r.status === 'PATEIKTA' || (r.status === 'PATVIRTINTA' && acts.length === 0)) {
      act += `<button class="ghost" data-act="reqCancel" data-id="${r.id}">Atšaukti</button>`;
    }
  }
  if (me.role === R.RESP && responsible) {
    if (r.status === 'PATEIKTA') {
      act += `<div class="card"><h3>Įvertinimas</h3>
        <button data-act="reqApprove" data-id="${r.id}">Patvirtinti</button>
        <form data-form="requestReject" data-id="${r.id}" class="inline" style="margin-top:8px">
          <input name="reason" required maxlength="500" placeholder="Atmetimo motyvas">
          <button class="danger">Atmesti</button>
        </form></div>`;
    }
    if (r.status === 'PATVIRTINTA') {
      if (!openAct) {
        const { items: free } = await get(`/api/items?status=LAISVAS&category_id=${r.category_id}`);
        act += `<details class="card" open><summary>Rengti perdavimo aktą</summary>` + (free.length
          ? `<form data-form="actCreate" data-id="${r.id}" class="inline" style="margin-top:8px">
              <select name="item_id" required>${sel(free, '', i => `${i.asset_code} – ${i.name}${i.serial_no ? ' (' + i.serial_no + ')' : ''}`, i => i.id)}</select>
              <button>Rengti aktą</button></form>`
          : '<p class="muted">Laisvo šios kategorijos inventoriaus nėra. Užsakykite jį pirkimo užsakymu.</p>') + '</details>';
      }
      act += `<a class="btn ghost" href="#/pirkimai/nauja?request=${r.id}">Pirkimo užsakymas</a>`;
    }
  }
  const decided = r.decided_at ? `${when(r.decided_at)} (${dash(r.decided_by_name)})` : '—';
  return `<p><a href="#/uzklausos">← Užklausos</a></p>
  <h1>Užklausa ${esc(r.number)} ${badge(REQ_ST, r.status)}</h1>
  ${details([
    ['Gavėjas', dash(r.recipient_name)], ['Padalinys', dash(r.department_name)], ['Autorius', dash(r.author_name)],
    ['Kategorija', dash(r.category_name)], ['Prioritetas', esc(PRI[r.priority])], ['Priežastis', esc(r.reason)],
    ['Sukurta', when(r.created_at)], ['Pateikta', when(r.submitted_at)], ['Sprendimas', decided],
    ['Motyvas', dash(r.decision_reason)],
  ])}
  <div class="actions">${act}</div>
  <h2>Perdavimo aktai</h2>
  ${table(['Nr.', 'Inventorius', 'Būsena', 'Sukurta', 'Užbaigta'], acts.map(a => row(`#/aktai/${a.id}`, [
    `<code>${esc(a.number)}</code>`, dash(a.asset_code), badge(ACT_ST, a.status), when(a.created_at), when(a.completed_at),
  ])))}
  <h2>Pirkimo užsakymai</h2>
  ${table(['Nr.', 'Būsena', 'Sukurta'], orders.map(o => row(`#/pirkimai/${o.id}`, [
    `<code>${esc(o.number)}</code>`, badge(PO_ST, o.status), when(o.created_at),
  ])))}`;
}

async function viewActs() {
  const { items } = await get('/api/acts');
  return `<h1>Perdavimo-priėmimo aktai</h1>${table(['Nr.', 'Inventorius', 'Gavėjas', 'Perdavėjas', 'Būsena', 'Sukurta'],
    items.map(a => row(`#/aktai/${a.id}`, [
      `<code>${esc(a.number)}</code>`, `${esc(a.asset_code)} ${esc(a.item_name)}`, dash(a.recipient_name),
      dash(a.issuer_name), badge(ACT_ST, a.status), when(a.created_at),
    ])))}`;
}

async function viewAct(id) {
  const { act: a } = await get(`/api/acts/${id}`);
  const isIssuer = a.issuer_id === me.id;
  const isRecipient = a.recipient_id === me.id;
  const confirmedByMe = a.confirmations.some(c => c.user_id === me.id);
  const open = a.status === 'RENGIAMAS' || a.status === 'LAUKIA_PATVIRTINIMO';
  let act = '';
  if (isIssuer && a.status === 'RENGIAMAS') act += `<button data-act="actSend" data-id="${a.id}">Pateikti šalims patvirtinti</button>`;
  if (a.status === 'LAUKIA_PATVIRTINIMO' && (isIssuer || isRecipient) && !confirmedByMe) {
    act += `<button data-act="actConfirm" data-id="${a.id}">Patvirtinti ${isRecipient ? 'gavimą' : 'perdavimą'}</button>`;
  }
  if (isIssuer && open) act += `<button class="danger" data-act="actCancel" data-id="${a.id}">Anuliuoti aktą</button>`;
  act += `<a class="btn ghost" href="/api/acts/${a.id}/print" target="_blank" rel="noopener">Spausdinti / PDF</a>`;
  const conf = a.confirmations.length
    ? a.confirmations.map(c => `${PARTY[c.party] || c.party}: ${esc(c.user_name)} (${when(c.confirmed_at)})`).join('<br>')
    : 'Patvirtinimų dar nėra';
  return `<p><a href="#/aktai">← Aktai</a></p>
  <h1>Aktas ${esc(a.number)} ${badge(ACT_ST, a.status)}</h1>
  ${details([
    ['Inventorius', `<a href="#/inventorius/${a.item_id}">${esc(a.asset_code)}</a> – ${esc(a.item_name)}`],
    ['Serijinis nr.', dash(a.serial_no)], ['Perduodantis', dash(a.issuer_name)], ['Gaunantis', dash(a.recipient_name)],
    ['Užklausa', `<a href="#/uzklausos/${a.request_id}">${esc(a.request_number)}</a>`], ['Sukurta', when(a.created_at)],
    ['Pateikta šalims', when(a.sent_at)], ['Patvirtinimai', conf], ['Užbaigta', when(a.completed_at)],
    ...(a.cancel_reason ? [['Anuliavimo priežastis', esc(a.cancel_reason)]] : []),
  ])}
  <div class="actions">${act}</div>`;
}

async function viewReturns() {
  const { items } = await get('/api/returns');
  return `<h1>Grąžinimo prašymai</h1>${table(['Nr.', 'Inventorius', 'Darbuotojas', 'Priežastis', 'Būsena', 'Pateikta', 'Būklė'],
    items.map(r => row(`#/grazinimai/${r.id}`, [
      `<code>${esc(r.number)}</code>`, `${esc(r.asset_code)} ${esc(r.item_name)}`, dash(r.requester_name),
      esc(r.reason), badge(RET_ST, r.status), when(r.created_at), dash(r.condition),
    ])))}`;
}

async function viewReturn(id) {
  const { ret: r } = await get(`/api/returns/${id}`);
  const open = r.status === 'PATEIKTAS';
  let act = '';
  if (open && me.role === R.EMP && r.requester_id === me.id) {
    act += `<details class="card" open><summary>Keisti prašymą</summary>
      <form data-form="returnUpdate" data-id="${r.id}" class="stack narrow">
        <input type="hidden" name="expected_version" value="${r.version}">
        <label>Priežastis<textarea name="reason" required maxlength="500">${esc(r.reason)}</textarea></label>
        <label>Pageidaujama data<input type="date" name="desired_date" value="${esc(r.desired_date || '')}"></label>
        <button>Išsaugoti</button>
      </form></details>`;
  }
  if (open && me.role === R.RESP && responsible) {
    act += `<details class="card" open><summary>Priimti inventorių</summary>
      <form data-form="returnReceive" data-id="${r.id}" class="stack narrow">
        <label>Būklė<select name="condition">
          <option value="tinkama">Tinkama – grąžinti į laisvą būseną</option>
          <option value="sugadinta">Sugadinta</option></select></label>
        <label>Pastaba<textarea name="remark" maxlength="500"></textarea></label>
        <div><button>Patvirtinti priėmimą</button></div>
      </form></details>`;
  }
  return `<p><a href="#/grazinimai">← Grąžinimai</a></p>
  <h1>Grąžinimas ${esc(r.number)} ${badge(RET_ST, r.status)}</h1>
  ${details([
    ['Inventorius', `<a href="#/inventorius/${r.item_id}">${esc(r.asset_code)}</a> – ${esc(r.item_name)}`],
    ['Darbuotojas', dash(r.requester_name)], ['Priežastis', esc(r.reason)], ['Pageidaujama data', dash(r.desired_date)],
    ['Pateikta', when(r.created_at)], ['Priėmė', dash(r.received_by_name)], ['Priėmimo laikas', when(r.received_at)],
    ['Būklė', dash(r.condition)], ['Pastaba', dash(r.remark)],
  ])}
  <div class="actions">${act}</div>`;
}

async function viewPurchases() {
  const { items } = await get('/api/purchase-orders');
  const btn = me.role === R.RESP && responsible ? '<a class="btn" href="#/pirkimai/nauja">+ Naujas pirkimo užsakymas</a>' : '';
  return `<div class="head"><h1>Pirkimo užsakymai</h1>${btn}</div>
  ${table(['Nr.', 'Tiekėjas', 'Užklausa', 'Būsena', 'Gauta / užsakyta', 'Suma', 'Sukurta'], items.map(p => row(`#/pirkimai/${p.id}`, [
    `<code>${esc(p.number)}</code>`, dash(p.supplier_name), dash(p.request_number), badge(PO_ST, p.status),
    `${p.qty_received} / ${p.qty_ordered}`, eur(p.total_cents), when(p.created_at),
  ])))}`;
}

function lineRow() {
  return `<div class="line">
    <select name="category_id" required>${lineCatOpts}</select>
    <input name="description" placeholder="Pavadinimas" required maxlength="200">
    <input name="qty" type="number" min="1" max="500" value="1" required aria-label="Kiekis">
    <input name="unit_price_eur" placeholder="Kaina, EUR" required inputmode="decimal" aria-label="Vieneto kaina (EUR)">
    <button type="button" class="ghost" data-local="lineRemove" title="Pašalinti poziciją">✕</button>
  </div>`;
}

async function viewPurchaseForm(q) {
  const [{ items: sup }, { items: reqs }, { items: cats }] = await Promise.all([
    get('/api/suppliers'), get('/api/requests?status=PATVIRTINTA'), get('/api/categories'),
  ]);
  lineCatOpts = sel(cats.filter(c => c.active), '');
  return `<h1>Naujas pirkimo užsakymas</h1>
  <form data-form="poCreate" class="stack">
    <div class="grid">
      <label>Tiekėjas<select name="supplier_id" required>${sel(sup.filter(s => s.active), '', s => s.name)}</select></label>
      <label>Susijusi patvirtinta užklausa (neprivaloma)<select name="request_id"><option value="">—</option>${sel(reqs, q.request || '', r => `${r.number} – ${r.category_name}`)}</select></label>
    </div>
    <h3>Pozicijos</h3>
    <div id="lines">${lineRow()}</div>
    <div><button type="button" class="ghost" data-local="lineAdd">+ Pridėti poziciją</button></div>
    <div><button>Sukurti užsakymą</button></div>
  </form>`;
}

async function viewPurchase(id) {
  const { order: o, lines, invoices } = await get(`/api/purchase-orders/${id}`);
  const canAct = me.role === R.RESP && responsible;
  let act = '';
  if (canAct && o.status === 'RENGIAMAS') act += `<button data-act="poOrder" data-id="${o.id}">Pažymėti kaip užsakytą</button> `;
  if (canAct && (o.status === 'RENGIAMAS' || (o.status === 'UZSAKYTAS' && o.qty_received === 0))) {
    act += `<button class="danger" data-act="poCancel" data-id="${o.id}">Atšaukti užsakymą</button>`;
  }
  const open = lines.filter(l => l.qty_received < l.qty_ordered);
  if (canAct && (o.status === 'UZSAKYTAS' || o.status === 'DALINAI_GAUTAS') && open.length) {
    act += `<details class="card" open><summary>Registruoti gavimą</summary>
      <form data-form="poReceive" data-id="${o.id}" class="grid">
        <label>Pozicija<select name="line_id">${sel(open, '', l => `${l.description} (liko ${l.qty_ordered - l.qty_received})`)}</select></label>
        <label>Gautas kiekis<input type="number" name="count" min="1" value="1" required></label>
        <label>Vieta<input name="location" required maxlength="120"></label>
        <label class="wide">Serijiniai numeriai (neprivaloma)<textarea name="serials" rows="2"></textarea></label>
        <button>Registruoti gavimą</button>
      </form></details>`;
  }
  return `<p><a href="#/pirkimai">← Pirkimai</a></p>
  <h1>Užsakymas ${esc(o.number)} ${badge(PO_ST, o.status)}</h1>
  ${details([
    ['Tiekėjas', dash(o.supplier_name)],
    ['Užklausa', o.request_id ? `<a href="#/uzklausos/${o.request_id}">${esc(o.request_number)}</a>` : '—'],
    ['Sukurta', when(o.created_at)], ['Užsakyta', when(o.ordered_at)], ['Suma', eur(o.total_cents)],
  ])}
  <div class="actions">${act}</div>
  <h2>Pozicijos</h2>
  ${table(['Kategorija', 'Pavadinimas', 'Užsakyta', 'Gauta', 'Vnt. kaina', 'Suma'], lines.map(l => row(null, [
    dash(l.category_name), esc(l.description), l.qty_ordered, l.qty_received, eur(l.unit_price_cents), eur(l.line_total_cents),
  ])))}
  <h2>Sąskaitos</h2>
  ${table(['Nr.', 'Data', 'Suma', 'Apmokėjimas'], invoices.map(i => row(null, [
    esc(i.number), esc(i.invoice_date), eur(i.amount_cents), badge(PAY_ST, i.payment_status),
  ])))}`;
}

async function viewInvoices() {
  const [{ items }, { items: sup }, { items: pos }] = await Promise.all([
    get('/api/invoices'), get('/api/suppliers'), get('/api/purchase-orders'),
  ]);
  const canEdit = me.role === R.FIN;
  const form = canEdit ? `<details class="card"><summary>Įregistruoti sąskaitą</summary>
    <form data-form="invCreate" class="grid">
      <label>Tiekėjas<select name="supplier_id" required>${sel(sup, '', s => s.name)}</select></label>
      <label>Sąskaitos numeris<input name="number" required maxlength="64"></label>
      <label>Sąskaitos data<input type="date" name="invoice_date" required></label>
      <label>Suma (EUR)<input name="amount_eur" required inputmode="decimal" placeholder="0,00"></label>
      <label>Pirkimo užsakymas (neprivaloma)<select name="purchase_order_id"><option value="">—</option>${sel(pos, '', p => p.number)}</select></label>
      <button>Įregistruoti</button>
    </form></details>` : '';
  const rows = items.map(i => row(null, [
    esc(i.number), dash(i.supplier_name), esc(i.invoice_date), eur(i.amount_cents), badge(PAY_ST, i.payment_status), dash(i.order_number),
    canEdit && i.payment_status === 'NEAPMOKETA'
      ? `<form data-form="invPay" data-id="${i.id}" class="inline"><input type="date" name="paid_date" required><button>Pažymėti apmokėtą</button></form>`
      : dash(i.paid_date),
  ]));
  return `<h1>Sąskaitos</h1>${form}
  ${table(['Nr.', 'Tiekėjas', 'Data', 'Suma', 'Apmokėjimas', 'Užsakymas', 'Apmokėjimo data / veiksmas'], rows)}`;
}

async function viewResponsibilities() {
  const [{ items }, { items: users }, { items: deps }] = await Promise.all([
    get('/api/responsibilities'), get('/api/users?role=atsakingas_asmuo'), get('/api/departments'),
  ]);
  const now = today();
  const rows = items.map(r => {
    const active = r.valid_from <= now && (!r.valid_to || r.valid_to >= now);
    return row(null, [
      esc(r.user_name), esc(r.scope === 'visa_sritis' ? 'Visa sritis' : 'Padalinys'), dash(r.department_name),
      esc(r.valid_from), dash(r.valid_to),
      active ? '<span class="badge s-IVYKDYTA">Aktyvi</span>' : '<span class="badge">Neaktyvi</span>',
      active ? `<form data-form="respEnd" data-id="${r.id}" class="inline"><input type="date" name="valid_to" title="Pabaigos data (tuščias – šiandien)"><button class="ghost">Nutraukti</button></form>` : '',
    ]);
  });
  return `<h1>Atsakingi asmenys</h1>
  <details class="card" open><summary>Priskirti atsakomybę</summary>
    <form data-form="respCreate" class="grid">
      <label>Atsakingas asmuo<select name="user_id" required>${sel(users, '', u => u.full_name, u => u.id)}</select></label>
      <label>Sritis<select name="scope"><option value="visa_sritis">Visa sritis</option><option value="padalinys">Padalinys</option></select></label>
      <label>Padalinys (jei sritis – padalinys)<select name="department_id"><option value="">—</option>${sel(deps, '', d => d.name)}</select></label>
      <label>Galioja nuo<input type="date" name="valid_from" required value="${now}"></label>
      <label>Galioja iki (neprivaloma)<input type="date" name="valid_to"></label>
      <button>Priskirti</button>
    </form></details>
  ${table(['Asmuo', 'Sritis', 'Padalinys', 'Galioja nuo', 'Galioja iki', 'Būsena', 'Veiksmas'], rows)}`;
}

async function viewCategories() {
  const { items } = await get('/api/categories');
  const canEdit = me.role === R.RESP && responsible;
  const form = canEdit ? `<details class="card"><summary>Nauja kategorija</summary>
    <form data-form="catCreate" class="grid">
      <label>Kodas<input name="code" required maxlength="16"></label>
      <label>Pavadinimas<input name="name" required maxlength="120"></label>
      <label class="wide">Aprašymas<input name="description" maxlength="500"></label>
      <button>Sukurti</button>
    </form></details>` : '';
  const rows = items.map(c => row(null, [
    `<code>${esc(c.code)}</code>`, esc(c.name), esc(c.description), c.active ? 'Aktyvi' : '<span class="muted">Neaktyvi</span>',
    canEdit ? `<button class="ghost" data-act="catToggle" data-id="${c.id}" data-active="${c.active}">${c.active ? 'Deaktyvuoti' : 'Aktyvuoti'}</button>` : '',
  ]));
  return `<h1>Inventoriaus kategorijos</h1>${form}${table(['Kodas', 'Pavadinimas', 'Aprašymas', 'Būsena', ''], rows)}`;
}

async function viewSuppliers() {
  const { items } = await get('/api/suppliers');
  const canEdit = me.role === R.RESP && responsible;
  const form = canEdit ? `<details class="card"><summary>Naujas tiekėjas</summary>
    <form data-form="supCreate" class="grid">
      <label>Įmonės kodas (9 sk.)<input name="company_code" required pattern="\\d{9}"></label>
      <label>Pavadinimas<input name="name" required maxlength="160"></label>
      <label>Darbiniai kontaktai<input name="contacts" maxlength="300"></label>
      <button>Sukurti</button>
    </form></details>` : '';
  const rows = items.map(s => row(null, [
    `<code>${esc(s.company_code)}</code>`, esc(s.name), dash(s.contacts), s.active ? 'Aktyvus' : '<span class="muted">Neaktyvus</span>',
    canEdit ? `<button class="ghost" data-act="supToggle" data-id="${s.id}" data-active="${s.active}">${s.active ? 'Deaktyvuoti' : 'Aktyvuoti'}</button>` : '',
  ]));
  return `<h1>Tiekėjai</h1>${form}${table(['Įmonės kodas', 'Pavadinimas', 'Kontaktai', 'Būsena', ''], rows)}`;
}

async function viewReports(q) {
  const date = q.date || today();
  const from = q.from || shift(today(), -30);
  const to = q.to || today();
  const type = q.type || '';
  const [a, m] = await Promise.all([
    get('/api/reports/assigned?' + qs({ date })),
    get('/api/reports/movements?' + qs({ from, to, type })),
  ]);
  const aRows = a.items.map(r => row(null, [
    when(r.assigned_at), esc(r.document), `<code>${esc(r.asset_code)}</code>`, esc(r.item_name), dash(r.category),
    dash(r.serial_no), dash(r.holder_name), dash(r.department_name),
  ]));
  const mRows = m.items.map(v => row(null, [
    when(v.ts), esc(MOVE_T[v.type] || v.type), `<code>${esc(v.asset_code)}</code>`, dash(v.from_name), dash(v.to_name),
    dash(v.document), dash(v.note), dash(v.actor_name),
  ]));
  const counts = Object.entries(m.counts).map(([k, v]) => `${MOVE_T[k] || k}: ${v}`).join(' · ') || 'Įrašų nėra';
  return `<h1>Ataskaitos</h1>
  <form class="filters" data-form="reports">
    <label>Turtas, priskirtas dienai<input type="date" name="date" value="${esc(date)}"></label>
    <label>Judėjimas nuo<input type="date" name="from" value="${esc(from)}"></label>
    <label>iki<input type="date" name="to" value="${esc(to)}"></label>
    <label>Tipas<select name="type"><option value="">Visi</option>${Object.entries(MOVE_T).map(([k, v]) => `<option value="${k}"${type === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
    <button>Rodyti</button>
  </form>
  <h2>Priskirtas turtas (${esc(date)}) <a class="btn ghost" href="/api/reports/assigned?${qs({ date, format: 'csv' })}">CSV</a></h2>
  ${table(['Perduota', 'Aktas', 'Kodas', 'Pavadinimas', 'Kategorija', 'Serijinis nr.', 'Naudotojas', 'Padalinys'], aRows)}
  <h2>Judėjimo įrašai (${esc(from)} – ${esc(to)}) <a class="btn ghost" href="/api/reports/movements?${qs({ from, to, type, format: 'csv' })}">CSV</a></h2>
  <p class="muted">${esc(counts)}</p>
  ${table(['Laikas', 'Tipas', 'Kodas', 'Iš', 'Kam', 'Dokumentas', 'Pastaba', 'Atliko'], mRows)}`;
}

async function viewUsers() {
  const [{ items }, { items: deps }] = await Promise.all([get('/api/admin/users'), get('/api/departments')]);
  const rows = items.map(u => row(null, [
    `<code>${esc(u.username)}</code>`, esc(u.full_name), dash(u.email), esc(ROLES[u.role]), dash(u.department_name),
    u.active ? 'Aktyvus' : '<span class="muted">Blokuotas</span>',
    u.locked_until ? `Užrakinta iki ${when(u.locked_until)}` : '—',
    `<button class="ghost" data-act="userToggle" data-id="${u.id}" data-active="${u.active}">${u.active ? 'Blokuoti' : 'Aktyvuoti'}</button>
     <button class="ghost" data-act="userUnlock" data-id="${u.id}">Atrakinti</button>
     <button class="ghost" data-act="userPassword" data-id="${u.id}">Slaptažodis</button>`,
  ]));
  return `<h1>Vartotojai</h1>
  <details class="card"><summary>Naujas vartotojas</summary>
    <form data-form="userCreate" class="grid">
      <label>Prisijungimo vardas<input name="username" required pattern="[A-Za-z0-9._\\-]{3,64}"></label>
      <label>Vardas, pavardė<input name="full_name" required maxlength="120"></label>
      <label>El. paštas<input name="email" type="email" maxlength="120"></label>
      <label>Rolė<select name="role">${Object.entries(ROLES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      <label>Padalinys<select name="department_id"><option value="">—</option>${sel(deps, '', d => d.name)}</select></label>
      <label>Laikinas slaptažodis (min. 8)<input name="password" type="password" required minlength="8"></label>
      <button>Sukurti</button>
    </form></details>
  ${table(['Vartotojas', 'Vardas', 'El. paštas', 'Rolė', 'Padalinys', 'Būsena', 'Blokavimas', 'Veiksmai'], rows)}`;
}

async function viewDepts() {
  const { items } = await get('/api/departments');
  const rows = items.map(d => row(null, [
    `<code>${esc(d.code)}</code>`, esc(d.name), d.active ? 'Aktyvus' : '<span class="muted">Neaktyvus</span>',
    `<button class="ghost" data-act="deptToggle" data-id="${d.id}" data-active="${d.active}">${d.active ? 'Deaktyvuoti' : 'Aktyvuoti'}</button>`,
  ]));
  return `<h1>Padaliniai</h1>
  <details class="card"><summary>Naujas padalinys</summary>
    <form data-form="deptCreate" class="grid">
      <label>Kodas<input name="code" required maxlength="16"></label>
      <label>Pavadinimas<input name="name" required maxlength="120"></label>
      <button>Sukurti</button>
    </form></details>
  ${table(['Kodas', 'Pavadinimas', 'Būsena', ''], rows)}`;
}

async function viewAudit(q) {
  const f = { from: q.from || '', to: q.to || '', q: q.q || '' };
  const { items } = await get('/api/admin/audit?' + qs(f));
  const rows = items.map(a => row(null, [
    when(a.ts), dash(a.username), esc(a.action),
    dash(a.object_type ? a.object_type + (a.object_id ? ' #' + a.object_id : '') : ''),
    a.result === 'OK' ? 'OK' : `<span class="badge s-ATMESTA">${esc(a.result)}</span>`, dash(a.details),
  ]));
  return `<h1>Audito žurnalas</h1>
  <form class="filters" data-form="audit">
    <label>Nuo<input type="date" name="from" value="${esc(f.from)}"></label>
    <label>Iki<input type="date" name="to" value="${esc(f.to)}"></label>
    <label>Paieška<input name="q" value="${esc(f.q)}" placeholder="vartotojas, veiksmas, objektas"></label>
    <button>Filtruoti</button>
  </form>
  <p class="muted">Rodoma paskutinių 500 įrašų.</p>
  ${table(['Laikas', 'Vartotojas', 'Veiksmas', 'Objektas', 'Rezultatas', 'Detalės'], rows)}`;
}

async function viewNotifications() {
  const { items, counts } = await get('/api/admin/notifications');
  const rows = items.map(n => row(null, [
    when(n.created_at), esc(n.recipient), esc(n.subject), badge(NOTIF_ST, n.status), esc(n.attempts), dash(n.last_error),
    n.status === 'KLAIDA' ? `<button class="ghost" data-act="notifRetry" data-id="${n.id}">Pakartoti</button>` : '',
  ]));
  return `<h1>El. pašto pranešimų eilė</h1>
  <div class="head"><p class="muted">Laukia: ${counts.LAUKIA} · Išsiųsta: ${counts.ISSIUSTA} · Klaida: ${counts.KLAIDA}</p>
    <button data-act="notifFlush">Išsiųsti dabar</button></div>
  ${table(['Sukurta', 'Gavėjas', 'Tema', 'Būsena', 'Bandymai', 'Paskutinė klaida', ''], rows)}`;
}

// ---------------------------------------------------------------- maršrutai
function route([a = 'pradzia', b, c], q) {
  switch (a) {
    case 'pradzia': return viewDashboard();
    case 'inventorius': return b ? viewItem(b) : viewItems(q);
    case 'uzklausos':
      if (b === 'nauja') return viewRequestForm();
      if (b && c === 'redaguoti') return viewRequestForm(b);
      return b ? viewRequest(b) : viewRequests();
    case 'aktai': return b ? viewAct(b) : viewActs();
    case 'grazinimai': return b ? viewReturn(b) : viewReturns();
    case 'pirkimai':
      if (b === 'nauja') return viewPurchaseForm(q);
      return b ? viewPurchase(b) : viewPurchases();
    case 'saskaitos': return viewInvoices();
    case 'atsakomybes': return viewResponsibilities();
    case 'kategorijos': return viewCategories();
    case 'tiekejai': return viewSuppliers();
    case 'ataskaitos': return viewReports(q);
    case 'admin':
      if (b === 'vartotojai') return viewUsers();
      if (b === 'padaliniai') return viewDepts();
      if (b === 'auditas') return viewAudit(q);
      if (b === 'pranesimai') return viewNotifications();
      return '<div class="alert err">Puslapis nerastas.</div>';
    default: return '<div class="alert err">Puslapis nerastas.</div>';
  }
}

// ---------------------------------------------------------------- veiksmai (mygtukai)
const ACTIONS = {
  logout: async () => { await post('/api/logout'); me = null; return 'Atsijungta.'; },
  reqSubmit: async id => { await post(`/api/requests/${id}/submit`); return 'Užklausa pateikta vertinimui.'; },
  reqApprove: async id => { await post(`/api/requests/${id}/approve`); return 'Užklausa patvirtinta.'; },
  reqCancel: async id => {
    if (!confirm('Atšaukti užklausą?')) return null;
    await post(`/api/requests/${id}/cancel`, {});
    return 'Užklausa atšaukta.';
  },
  actSend: async id => { await post(`/api/acts/${id}/send`); return 'Aktas pateiktas šalims patvirtinti.'; },
  actConfirm: async id => {
    const r = await post(`/api/acts/${id}/confirm`);
    return r.completed ? 'Perdavimas užbaigtas: inventorius priskirtas gavėjui.' : 'Jūsų patvirtinimas užregistruotas. Laukiama kitos šalies.';
  },
  actCancel: async id => {
    const reason = prompt('Anuliavimo priežastis:');
    if (!reason) return null;
    await post(`/api/acts/${id}/cancel`, { reason });
    return 'Aktas anuliuotas.';
  },
  poOrder: async id => { await post(`/api/purchase-orders/${id}/order`); return 'Užsakymas pažymėtas kaip užsakytas.'; },
  poCancel: async id => {
    if (!confirm('Atšaukti pirkimo užsakymą?')) return null;
    await post(`/api/purchase-orders/${id}/cancel`);
    return 'Užsakymas atšauktas.';
  },
  catToggle: async (id, el) => { await put(`/api/categories/${id}`, { active: el.dataset.active !== 'true' }); return 'Kategorija atnaujinta.'; },
  supToggle: async (id, el) => { await put(`/api/suppliers/${id}`, { active: el.dataset.active !== 'true' }); return 'Tiekėjas atnaujintas.'; },
  deptToggle: async (id, el) => { await put(`/api/admin/departments/${id}`, { active: el.dataset.active !== 'true' }); return 'Padalinys atnaujintas.'; },
  userToggle: async (id, el) => { await put(`/api/admin/users/${id}`, { active: el.dataset.active !== 'true' }); return 'Vartotojo būsena pakeista.'; },
  userUnlock: async id => { await put(`/api/admin/users/${id}`, { unlock: true }); return 'Paskyra atrakinta.'; },
  userPassword: async id => {
    const password = prompt('Naujas laikinas slaptažodis (min. 8 simboliai):');
    if (!password) return null;
    await post(`/api/admin/users/${id}/password`, { password });
    return 'Slaptažodis pakeistas. Vartotojo sesijos nutrauktos.';
  },
  notifRetry: async id => { await post(`/api/admin/notifications/${id}/retry`); return 'Pranešimas įtrauktas pakartoti.'; },
  notifFlush: async () => {
    const r = await post('/api/admin/notifications/flush', { force: true });
    return `Išsiųsta: ${r.issiusta}, nepavyko: ${r.nepavyko}.`;
  },
};

const FORMS = {
  login: async d => { await post('/api/login', d); await loadMe(); location.hash = '#/pradzia'; return `Sveiki, ${me.full_name}!`; },
  filter: d => { location.hash = '#/inventorius?' + qs(d); return null; },
  reports: d => { location.hash = '#/ataskaitos?' + qs(d); return null; },
  audit: d => { location.hash = '#/admin/auditas?' + qs(d); return null; },
  itemCreate: async d => { const r = await post('/api/items', d); return `Įregistruota vienetų: ${r.ids.length}.`; },
  acquisition: async (d, f) => { await post(`/api/items/${f.dataset.id}/acquisition`, d); return 'Įsigijimo duomenys išsaugoti.'; },
  returnCreate: async (d, f) => {
    const r = await post(`/api/items/${f.dataset.id}/returns`, d);
    location.hash = `#/grazinimai/${r.id}`;
    return `Grąžinimo prašymas ${r.number} pateiktas.`;
  },
  returnUpdate: async (d, f) => { await put(`/api/returns/${f.dataset.id}`, d); return 'Prašymas atnaujintas.'; },
  returnReceive: async (d, f) => { await post(`/api/returns/${f.dataset.id}/receive`, d); return 'Grąžinimas priimtas.'; },
  requestSave: async (d, f) => {
    if (f.dataset.id) {
      await put(`/api/requests/${f.dataset.id}`, d);
      location.hash = `#/uzklausos/${f.dataset.id}`;
      return 'Užklausa atnaujinta.';
    }
    const r = await post('/api/requests', d);
    location.hash = `#/uzklausos/${r.id}`;
    return `Užklausa ${r.number} sukurta.`;
  },
  requestReject: async (d, f) => { await post(`/api/requests/${f.dataset.id}/reject`, d); return 'Užklausa atmesta.'; },
  actCreate: async (d, f) => {
    const r = await post(`/api/requests/${f.dataset.id}/acts`, d);
    location.hash = `#/aktai/${r.id}`;
    return `Perdavimo aktas ${r.number} sukurtas.`;
  },
  poCreate: async (d, f) => {
    const lines = [...f.querySelectorAll('.line')].map(r => ({
      category_id: r.querySelector('[name=category_id]').value,
      description: r.querySelector('[name=description]').value,
      qty: r.querySelector('[name=qty]').value,
      unit_price_eur: r.querySelector('[name=unit_price_eur]').value,
    }));
    const r = await post('/api/purchase-orders', { supplier_id: d.supplier_id, request_id: d.request_id || null, lines });
    location.hash = `#/pirkimai/${r.id}`;
    return `Užsakymas ${r.number} sukurtas.`;
  },
  poReceive: async (d, f) => {
    const r = await post(`/api/purchase-orders/${f.dataset.id}/receive`, d);
    return `Gauta vienetų: ${r.ids.length}. Būsena: ${PO_ST[r.status] || r.status}.`;
  },
  invCreate: async d => { const r = await post('/api/invoices', d); return `Sąskaita įregistruota (#${r.id}).`; },
  invPay: async (d, f) => { await post(`/api/invoices/${f.dataset.id}/pay`, d); return 'Apmokėjimas įregistruotas.'; },
  respCreate: async d => { await post('/api/responsibilities', d); return 'Atsakomybė priskirta.'; },
  respEnd: async (d, f) => { await post(`/api/responsibilities/${f.dataset.id}/end`, d); return 'Atsakomybė nutraukta.'; },
  catCreate: async d => { await post('/api/categories', d); return 'Kategorija sukurta.'; },
  supCreate: async d => { await post('/api/suppliers', d); return 'Tiekėjas sukurtas.'; },
  deptCreate: async d => { await post('/api/admin/departments', d); return 'Padalinys sukurtas.'; },
  userCreate: async d => { await post('/api/admin/users', d); return 'Vartotojas sukurtas.'; },
};

// Veiksmai, kurie keičia tik puslapio dalį (be perkrovimo)
const LOCAL = {
  lineAdd: () => { $('#lines').insertAdjacentHTML('beforeend', lineRow()); },
  lineRemove: el => {
    const lines = $('#lines');
    if (lines.children.length <= 1) { toast('Turi likti bent viena pozicija.', true); return; }
    el.closest('.line').remove();
  },
};

// ---------------------------------------------------------------- įvykiai ir atvaizdavimas
async function run(fn) {
  try {
    const msg = await fn();
    if (msg) toast(msg);
  } catch (e) {
    toast(e.message, true);
  }
  await render();
}

document.addEventListener('click', ev => {
  const el = ev.target.closest('[data-act],[data-local],tr[data-href]');
  if (!el) return;
  if (el.matches('tr[data-href]')) {
    if (!ev.target.closest('a,button,form,input,select,textarea')) location.hash = el.dataset.href;
    return;
  }
  ev.preventDefault();
  if (el.dataset.local) { LOCAL[el.dataset.local](el); return; }
  const fn = ACTIONS[el.dataset.act];
  if (fn) run(() => fn(el.dataset.id, el));
});

document.addEventListener('submit', ev => {
  const form = ev.target;
  if (!form.dataset || !form.dataset.form) return;
  ev.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  const fn = FORMS[form.dataset.form];
  if (fn) run(() => fn(data, form));
});

async function render() {
  const my = ++renderSeq;
  const app = $('#app');
  if (!me) {
    document.title = 'IVIS – prisijungimas';
    app.innerHTML = viewLogin();
    return;
  }
  const links = [['#/pradzia', 'Pradžia'], ...(NAV[me.role] || [])]
    .map(([h, t]) => `<a href="${h}" class="${location.hash.startsWith(h) ? 'active' : ''}">${t}</a>`).join('');
  app.innerHTML = `<header class="top">
      <div class="brand">IVIS</div>
      <nav>${links}</nav>
      <div class="who">${esc(me.full_name)}<span class="muted"> · ${esc(ROLES[me.role])}</span>
        <button class="ghost" data-act="logout">Atsijungti</button></div>
    </header>
    <main id="main"><p class="muted">Kraunama…</p></main>`;
  const { parts, q } = parseHash();
  let html;
  try {
    html = await route(parts, q);
  } catch (e) {
    if (my !== renderSeq) return;
    if (!me) return render();
    html = `<div class="alert err">${esc(e.message)}</div>`;
  }
  if (my !== renderSeq) return;
  $('#main').innerHTML = html;
  document.title = 'IVIS – ' + (document.querySelector('h1')?.textContent || '');
}

window.addEventListener('hashchange', render);

async function boot() {
  try { await loadMe(); } catch { me = null; }
  render();
}
boot();
