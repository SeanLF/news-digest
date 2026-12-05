import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
const O = process.argv[2]!;
const runs = process.argv.slice(3);
const PORT = 9333;
const chrome = spawn(
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ["--headless=new", `--remote-debugging-port=${PORT}`, "--disable-gpu", "--user-data-dir=/private/tmp/claude-501/s/285279712846/scratchpad/re-chrome", "about:blank"],
  { stdio: "ignore" },
);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
try {
  let targets: any[] = [];
  for (let i = 0; i < 50; i++) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      if (targets.some((t) => t.type === "page")) break;
    } catch {}
    await sleep(200);
  }
  const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pending = new Map<number, (v: any) => void>();
  const waiters: Record<string, () => void> = {};
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id && pending.has(m.id)) pending.get(m.id)!(m);
    else if (m.method && waiters[m.method]) waiters[m.method]!();
  };
  const send = (method: string, params: object = {}) =>
    new Promise<any>((res, rej) => {
      const n = ++id;
      pending.set(n, (m) => (m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)));
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  for (const r of runs)
    for (const k of ["mjml", "react"]) {
      const loaded = new Promise<void>((res) => (waiters["Page.loadEventFired"] = res));
      await send("Page.navigate", { url: `file://${O}/${r}.${k}.html` });
      await loaded;
      await sleep(300);
      const { data } = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
      writeFileSync(`${O}/${r}.${k}.mobile.png`, Buffer.from(data, "base64"));
      const w = await send("Runtime.evaluate", { expression: "[innerWidth, document.documentElement.scrollWidth, document.querySelectorAll('.re-col-per-60,.mj-column-per-60')[0].getBoundingClientRect().width].join(',')", returnByValue: true });
      console.log(r, k, "innerWidth,scrollWidth,col60width =", w.result.value);
    }
  ws.close();
} finally {
  chrome.kill();
}
