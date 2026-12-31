// Gemeinsames fuer die Tests: Anmeldung und Aufrufe gegen den Testserver.
// RSB_PRIVATE zeigt auf dessen Ordner rsb_private (fuer den Einrichtungscode).
const fs = require('node:fs');

const BASE = process.env.RSB_URL ?? 'http://127.0.0.1:8099/';
const PRIVATE = process.env.RSB_PRIVATE ??= `${__dirname}/../rsb_private`;
const ADMIN = { name: 'test-chef', password: 'geheim-geheim-1' };

/** Angemeldeter Zugriff; action() wirft bei Fehlern, raw() liefert die Antwort. */
async function client(login, first = 'login') {
  let cookie = '';
  const raw = (path, options = {}) => fetch(BASE + path, { ...options, headers: { Cookie: cookie, ...options.headers } });
  const post = (name, body) => raw(`api/action.php?do=${name}`, { method: 'POST', headers: { 'X-RSB': '1' }, body: JSON.stringify(body ?? {}) });
  const action = async (name, body) => {
    const response = await post(name, body);
    const data = await response.json();
    if (!response.ok) throw new Error(`${name}: ${response.status} ${data.error}`);
    return data;
  };
  if (login) {
    const response = await post(first, login);
    if (!response.ok) throw new Error(`${first}: ${response.status} ${await response.text()}`);
    [cookie] = response.headers.get('set-cookie').split(';');
  }
  return { raw, post, action, cookie };
}

let ready;
/** Admin des Testservers; richtet ihn beim ersten Mal ueber den Code ein. */
function admin() {
  return ready ??= (async () => {
    const { reason } = await (await fetch(`${BASE}api/library.php`)).json();
    if (reason !== 'first-admin') return client(ADMIN);
    const code = fs.readFileSync(`${PRIVATE}/config/setup-code.txt`, 'utf8');
    return client({ ...ADMIN, code }, 'setup');
  })();
}

module.exports = { BASE, PRIVATE, admin, client };
