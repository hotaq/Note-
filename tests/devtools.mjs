// Opens a DevTools target in a Chrome started with --remote-debugging-port.
// The first Chrome start on a fresh CI runner can take more than 10 s (font cache, profile),
// so wait up to timeoutMs, fail with a clear reason, and stop early if Chrome has exited.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function watchExit(chrome) {
  const state = { exit: null };
  chrome.on("exit", (code, signal) => { state.exit = signal ?? code; });
  chrome.on("error", (e) => { state.exit = e.code ?? e.message; });
  return state;
}

export async function newTarget(port, url, chromeState, timeoutMs = 30000) {
  const t0 = Date.now();
  let last = "no answer";
  for (;;) {
    if (chromeState?.exit != null) throw new Error(`Chrome exited (${chromeState.exit}) before DevTools was ready`);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/new?${url}`, { method: "PUT" });
      if (r.ok) {
        const t = await r.json();
        if (t?.webSocketDebuggerUrl) return { target: t, ms: Date.now() - t0 };
        last = "answer without webSocketDebuggerUrl";
      } else last = `HTTP ${r.status}`;
    } catch (e) { last = e.cause?.code ?? e.message; }
    if (Date.now() - t0 >= timeoutMs) throw new Error(`Chrome DevTools not ready on port ${port} after ${timeoutMs / 1000} s (${last})`);
    await sleep(200);
  }
}
