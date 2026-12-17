// CDP-обёртка: node scripts/cdp_eval.mjs "<JS expression>"
// Подключается к WebView приложения через adb forward tcp:9222 и выполняет Runtime.evaluate.
const expr = process.argv[2];
const res = await fetch('http://localhost:9222/json');
const targets = await res.json();
// приоритет — целевой документ Google Photos (не служебные таргеты с opaque origin)
const page = targets.find(t => t.type === 'page' && /photos\.google\.com/.test(t.url || '')) || targets.find(t => t.type === 'page') || targets[0];
if (!page) { console.error('NO_TARGET'); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
function send(method, params) {
  return new Promise((resolve) => {
    const mid = ++id;
    pending.set(mid, resolve);
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
}
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
};
ws.onopen = async () => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result && r.result.exceptionDetails) console.error('EXC:', JSON.stringify(r.result.exceptionDetails).slice(0, 500));
  const v = r.result && r.result.result ? r.result.result.value : r.result;
  console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 1));
  ws.close();
  process.exit(0);
};
setTimeout(() => { console.error('TIMEOUT'); process.exit(2); }, 15000);