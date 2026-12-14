'use strict';
/** El. pašto siuntimo eilė (FR34). Laiškai įrašomi į lentelę Pranešimas, bandymai – į SiuntimoBandymas. */
const fs = require('node:fs');
const path = require('node:path');
const { OUTBOX_FILE, MAIL_FAIL, MAX_MAIL_ATTEMPTS } = require('./config');
const { all, get, run, count, audit } = require('./db');
const { nowIso, isoOf, uuid } = require('./util');

/** Įdeda laišką į eilę. Tas pats `key` dukart neįrašomas (idempotencija). */
function enqueueMail(key, recipient, subject, body) {
  if (!recipient) return;
  const ts = nowIso();
  run(
    `INSERT OR IGNORE INTO Pranešimas (id, raktas, gavėjo_el_paštas, tema, tekstas, būsena, bandymų_skaičius, sukurtas, kitas_bandymas)
     VALUES (?, ?, ?, ?, ?, 'LAUKIA', 0, ?, ?)`,
    uuid(), key, recipient, subject, body, ts, ts,
  );
}

/** „Siuntimas“ – laiškas įrašomas į outbox failą (prototipui vietoj tikro SMTP). */
function deliverMail(to, subject, body) {
  if (MAIL_FAIL) throw new Error('El. pašto serveris nepasiekiamas (IVIS_MAIL_FAIL=1)');
  fs.mkdirSync(path.dirname(OUTBOX_FILE), { recursive: true });
  fs.appendFileSync(OUTBOX_FILE, JSON.stringify({ ts: nowIso(), to, subject, body }) + '\n');
}

/** Ar yra laiškų, kuriuos reikia siųsti dabar (darbininkas nepradeda transakcijos be reikalo). */
function hasDueMail() {
  return count(
    `SELECT COUNT(*) AS c FROM Pranešimas WHERE būsena = 'LAUKIA' AND (kitas_bandymas IS NULL OR kitas_bandymas <= ?)`,
    nowIso(),
  ) > 0;
}

/** Siuntimo eilės apdorojimas: bandymai su atidėjimu, po 5 nesėkmių – KLAIDA (FR34). Kviečiama transakcijoje. */
function processOutbox(force = false) {
  const now = Date.now();
  const due = all(
    `SELECT id, gavėjo_el_paštas AS recipient, tema AS subject, tekstas AS body, bandymų_skaičius AS attempts
     FROM Pranešimas
     WHERE būsena = 'LAUKIA' AND (? = 1 OR kitas_bandymas IS NULL OR kitas_bandymas <= ?)`,
    force ? 1 : 0, nowIso(),
  );
  let sent = 0;
  let failed = 0;
  for (const n of due) {
    const nr = get('SELECT COALESCE(MAX(bandymo_nr), 0) + 1 AS nr FROM SiuntimoBandymas WHERE pranešimas_id = ?', n.id).nr;
    const attempts = Number(n.attempts) + 1;
    try {
      deliverMail(n.recipient, n.subject, n.body);
      run(`INSERT INTO SiuntimoBandymas (pranešimas_id, bandymo_nr, laikas, rezultatas, klaidos_tekstas) VALUES (?, ?, ?, 'OK', NULL)`,
        n.id, nr, nowIso());
      run(`UPDATE Pranešimas SET būsena = 'ISSIUSTA', bandymų_skaičius = ?, kitas_bandymas = NULL WHERE id = ?`, attempts, n.id);
      sent += 1;
    } catch (e) {
      run(`INSERT INTO SiuntimoBandymas (pranešimas_id, bandymo_nr, laikas, rezultatas, klaidos_tekstas) VALUES (?, ?, ?, 'KLAIDA', ?)`,
        n.id, nr, nowIso(), e.message);
      failed += 1;
      if (attempts >= MAX_MAIL_ATTEMPTS) {
        run(`UPDATE Pranešimas SET būsena = 'KLAIDA', bandymų_skaičius = ?, kitas_bandymas = NULL WHERE id = ?`, attempts, n.id);
        audit('PRANESIMAS', { type: 'pranesimas', id: n.id, result: 'KLAIDA', username: 'sistema',
          details: `Nepavyko išsiųsti po ${attempts} bandymų` });
      } else {
        run(`UPDATE Pranešimas SET bandymų_skaičius = ?, kitas_bandymas = ? WHERE id = ?`,
          attempts, isoOf(now + 5000 * attempts), n.id);
      }
    }
  }
  return { issiusta: sent, nepavyko: failed };
}

module.exports = { enqueueMail, deliverMail, processOutbox, hasDueMail };
