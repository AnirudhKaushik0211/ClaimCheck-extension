// Content-script side of OCR: one port to the service worker per job. Messages carry text only.
export const OCR_PORT = 'claimcheck-ocr';
/**
 * handlers: { onProgress({pass,index,total}), onText({pass,index,text}), onFound({index}), onDone({found}), onError(code) }.
 * Returns { cancel }. Cancel stops the job and calls no handler.
 */
export function startOcr(urls, handlers, api = globalThis.chrome) {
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
    else if (msg.type === 'text' && typeof msg.text === 'string') handlers.onText({ pass: msg.pass, index: msg.index, text: msg.text, confidence: Number(msg.confidence) || 0 });
    else if (msg.type === 'found') handlers.onFound({ index: msg.index });
    else if (msg.type === 'done') { finished = true; handlers.onDone({ found: Boolean(msg.found) }); }
    else if (msg.type === 'error') fail(String(msg.error || 'failed').slice(0, 40));
  });
  port.onDisconnect.addListener(() => fail('disconnected'));
  port.postMessage({ type: 'start', urls });
  return { cancel() { if (finished) return; finished = true; try { port.disconnect(); } catch (e) { /* already closed */ } } };
}
