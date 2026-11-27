// Content-script side of OCR: one port to the service worker per job. Messages carry text only.
export const OCR_PORT = 'claimcheck-ocr';
const MAX_LINES = 300;
const cleanLines = (lines) => (Array.isArray(lines) ? lines.slice(0, MAX_LINES).filter((l) => l && typeof l.t === 'string').map((l) => ({ t: l.t.slice(0, 200), c: Number(l.c) || 0 })) : null);
/**
 * handlers: { onProgress({pass,index,total}), onText({pass,index,text,confidence,lines}), onFound({index,kinds}), onDone({found,kinds,scanned}), onError(code) }.
 * job: optional { want: {ingredients, nutrition, disclaimer}, skip: [1-based image indices already read] }.
 * Returns { cancel }. Cancel stops the job and calls no handler.
 */
export function startOcr(urls, handlers, api = globalThis.chrome, job = null) {
  let finished = false;
  let port = null;
  const fail = (code) => { if (finished) return; finished = true; handlers.onError(code); };
  try {
    port = api.runtime.connect({ name: OCR_PORT });
  } catch (e) {
    Promise.resolve().then(() => fail('unavailable'));
    return { cancel() { finished = true; } };
  }
  port.onMessage.addListener((msg) => {
    if (finished || !msg || typeof msg !== 'object') return;
    if (msg.type === 'progress') handlers.onProgress({ pass: msg.pass, index: msg.index, total: msg.total });
    else if (msg.type === 'text' && typeof msg.text === 'string') {
      const lines = cleanLines(msg.lines);
      handlers.onText({ pass: msg.pass, index: msg.index, text: msg.text, confidence: Number(msg.confidence) || 0, ...(lines ? { lines } : {}) });
    } else if (msg.type === 'found') handlers.onFound({ index: msg.index, kinds: Array.isArray(msg.kinds) ? msg.kinds.map(String) : ['ingredients'] });
    else if (msg.type === 'done') { finished = true; handlers.onDone({ found: Boolean(msg.found), kinds: Array.isArray(msg.kinds) ? msg.kinds.map(String) : [], scanned: Number(msg.scanned) || 0 }); }
    else if (msg.type === 'error') fail(String(msg.error || 'failed').slice(0, 40));
  });
  port.onDisconnect.addListener(() => fail('disconnected'));
  port.postMessage({ type: 'start', urls, ...(job && job.want ? { want: job.want } : {}), ...(job && job.skip ? { skip: job.skip } : {}) });
  return { cancel() { if (finished) return; finished = true; try { port.disconnect(); } catch (e) { /* already closed */ } } };
}
