#!/usr/bin/env node

const http = require('http');

// Playwright is required for the Aliyun solver
let playwright = null;
try {
  playwright = require('playwright');
} catch (e) {
  playwright = null;
}

// ====
//  AliyunCaptchaSolver — Playwright + CDP humanized drag
//  Browser launch: bundled Chromium → installed Chrome → installed Edge
// ====

class AliyunCaptchaSolver {
  static UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
  static SLIDER = '#aliyunCaptcha-sliding-slider';
  static TRACK = '#aliyunCaptcha-sliding-body';
  static VERIFY_URL_FRAGS = ['verify', 'slideVerify', 'captcha', '____tmd____'];
  static VERIFY_OK_MARKERS = ['"VerifyResult":true', '"success":true', '"Success":true'];

  static humanDragPoints(dist) {
    const R = (a, b) => a + Math.random() * (b - a);
    const pts = [];
    let x = 0;
    const accEnd = dist * R(0.22, 0.32);
    for (let i = 0; i < 2 + Math.floor(Math.random() * 2); i++) {
      const step = R(5, 10) * (1 + i * 0.5);
      if (x + step >= accEnd) break;
      x += step;
      pts.push({ x, d: R(4, 7) });
    }
    const nf = 3 + Math.floor(Math.random() * 2);
    const rem = dist - x;
    for (let i = 0; i < nf; i++) {
      const step = rem / (nf - i) * R(0.85, 1.15);
      if (step < 4 || x + step >= dist - 1) break;
      x += step;
      pts.push({ x, d: R(2, 4) });
    }
    pts.push({ x: Math.min(dist - 0.4, x + R(0.5, 1.0)), d: R(3, 5) });
    pts.push({ x: dist, d: R(2, 4) });
    return pts;
  }

  static dragDy(prog, px, dist) {
    const wb = 2.6 * Math.sin(Math.PI * Math.min(Math.max(prog, 0), 1));
    return px >= dist ? wb * 0.3 : wb * (0.55 + Math.random() * 0.45);
  }

  static playwrightProxy(px) {
    if (!px) return undefined;
    const scheme = px.includes('://') ? px.split('://')[0] : 'http';
    const rest = px.includes('://') ? px.split('://', 2)[1] : px;
    const at = rest.lastIndexOf('@');
    if (at < 0) return { server: `${scheme}://${rest}` };
    const cred = rest.slice(0, at);
    const host = rest.slice(at + 1);
    const ci = cred.indexOf(':');
    return {
      server: `${scheme}://${host}`,
      username: ci >= 0 ? cred.slice(0, ci) : cred,
      password: ci >= 0 ? cred.slice(ci + 1) : undefined
    };
  }

  /**
   * Try bundled Chromium first, then installed Chrome, then installed Edge.
   * This lets the solver run on machines where `npx playwright install`
   * fails (e.g. broken OpenSSL in npm / blocked CDN).
   */
  static async launchBrowser(proxy, log) {
    if (!playwright) {
      throw new Error('playwright not installed — run: npm i playwright (browser binary optional if Chrome/Edge present)');
    }
    const baseOpts = {
      headless: true,
      proxy: this.playwrightProxy(proxy),
      args: ['--no-sandbox', '--disable-blink-features=AutomationControlled']
    };
    const attempts = [
      { label: 'bundled chromium', opts: { ...baseOpts } },
      { label: 'installed Chrome', opts: { ...baseOpts, channel: 'chrome' } },
      { label: 'installed Edge',   opts: { ...baseOpts, channel: 'msedge' } }
    ];
    const errors = [];
    for (const a of attempts) {
      try {
        const browser = await playwright.chromium.launch(a.opts);
        log(`[+] Playwright launched using ${a.label}`);
        return browser;
      } catch (e) {
        errors.push(`${a.label}: ${(e.message || '').split('\n')[0]}`);
      }
    }
    const msg = 'No usable Chromium/Chrome/Edge found. Tried:\n  ' + errors.join('\n  ') +
      '\nInstall one of:\n  - Chrome: https://www.google.com/chrome/\n  - Edge:   preinstalled on Windows 10/11\n  - Or:     npx playwright install chromium';
    throw new Error(msg);
  }

  static async confirmSolve(page, ctx, deadlineMs, log) {
    const verifyOk = { v: false };
    const onResp = async (resp) => {
      try {
        const u = resp.url() || '';
        if (!this.VERIFY_URL_FRAGS.some(f => u.includes(f))) return;
        const txt = await resp.text();
        if (this.VERIFY_OK_MARKERS.some(m => txt.includes(m))) verifyOk.v = true;
      } catch (e) {}
    };
    try { page.on('response', onResp); } catch (e) {}

    let pre = new Set();
    try { pre = new Set((await ctx.cookies()).filter(c => c.name.startsWith('acw')).map(c => c.name)); } catch (e) {}

    const deadline = Date.now() + deadlineMs;
    while (Date.now() < deadline) {
      if (verifyOk.v) { try { page.removeListener('response', onResp); } catch (e) {} return true; }

      let names = new Set();
      try { names = new Set((await ctx.cookies()).map(c => c.name)); } catch (e) {}
      const newAcw = [...names].filter(n => n.startsWith('acw') && !pre.has(n));
      if (newAcw.length) { try { page.removeListener('response', onResp); } catch (e) {} return true; }

      let still = true;
      try { still = (await page.$(this.SLIDER)) !== null; } catch (e) {}
      if (!still) {
        await new Promise(r => setTimeout(r, 250));
        try { names = new Set((await ctx.cookies()).map(c => c.name)); } catch (e) {}
        if ([...names].some(n => n.startsWith('acw') && !pre.has(n))) {
          try { page.removeListener('response', onResp); } catch (e) {}
          return true;
        }
        break;
      }
      await new Promise(r => setTimeout(r, 50));
    }
    try { page.removeListener('response', onResp); } catch (e) {}
    return false;
  }

  static async slide(page, ctx, log) {
    let box = null, track = null;
    for (let i = 0; i < 24; i++) {
      const sl = await page.$(this.SLIDER);
      const tr = await page.$(this.TRACK);
      if (sl && tr) {
        box = await sl.boundingBox();
        track = await tr.boundingBox();
        if (box && track) break;
      }
      await page.waitForTimeout(500);
    }
    if (!box || !track) { log('[-] slider/track not found'); return false; }

    const dist = Math.max(40, track.width - box.width - 2);
    const x0 = box.x + box.width / 2;
    const y0 = box.y + box.height / 2;
    const pts = this.humanDragPoints(dist);

    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0 });
    await page.waitForTimeout(120);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', clickCount: 1 });

    for (const p of pts) {
      const prog = Math.min(p.x / dist, 1);
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved', x: x0 + p.x, y: y0 + this.dragDy(prog, p.x, dist),
        button: 'left', buttons: 1
      });
      await page.waitForTimeout(Math.round(p.d));
    }
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x: x0 + dist, y: y0, button: 'left', clickCount: 1
    });

    log(`[*] slid ${dist.toFixed(0)}px, confirming...`);
    return await this.confirmSolve(page, ctx, 30000, log);
  }

  static async solve(targetUrl, ua = this.UA, log = console.log, proxy = null) {
    let effectiveProxy = proxy;
    if (!effectiveProxy && process.env.PROXY) effectiveProxy = process.env.PROXY;
    if (!effectiveProxy && process.env.PROXY_IP && process.env.PROXY_PORT) {
      const { PROXY_IP: ip, PROXY_PORT: port, PROXY_USER: user = '', PROXY_PASS: pass = '' } = process.env;
      effectiveProxy = user && pass ? `http://${user}:${pass}@${ip}:${port}` : `http://${ip}:${port}`;
    }
    if (effectiveProxy) log(`[*] Proxy: ${effectiveProxy.substring(0, 50)}...`);

    const t0 = Date.now();
    const browser = await this.launchBrowser(effectiveProxy, log);
    const ctx = await browser.newContext({
      userAgent: ua,
      viewport: { width: 1200, height: 900 },
      locale: 'en-US'
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(25000);

    try {
      log(`[*] Opening ${targetUrl}`);
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForTimeout(2600);

      for (let round = 0; round < 3; round++) {
        const slider = await page.$(this.SLIDER);
        if (!slider) {
          log('[*] no slider present — checking for result JSON...');
          break;
        }
        log(`[*] slider round ${round + 1}`);
        const ok = await this.slide(page, ctx, log);
        if (ok) { log('[+] slider solved'); break; }
        log('[-] slider failed, reloading');
        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForTimeout(2000);
      }

      const cookies = await ctx.cookies();
      const acw = cookies.filter(c => c.name.startsWith('acw'));
      const result = acw.map(c => `${c.name}=${c.value}`).join('; ');

      let text = '';
      try { text = await page.evaluate(() => document.body ? document.body.innerText : ''); } catch (e) {}
      const m = text.match(/\{[^{}]*"code"\s*:\s*\d+[^{}]*\}/);
      const json = m ? m[0] : '';

      const elapsed = ((Date.now() - t0) / 1000).toFixed(2);

      if (result) return `${elapsed}:${result}`;
      if (json) return `${elapsed}:${json}`;
      throw new Error('Aliyun captcha not solved (no acw cookie, no JSON result)');
    } finally {
      try { await browser.close(); } catch (e) {}
    }
  }
}

// ====
//  HTTP server + Web GUI
// ====

// FIX: default Aliyun WAF challenge target URL.
// Priority: ?url= query param > env WAF_TARGET_URL > this default.
const DEFAULT_TARGET_URL = process.env.WAF_TARGET_URL || 'https://mtpassapi.moba5v5.com/mpass';

// FIX: upstream checker backend where clienter.py's /check payloads go.
// Override via env CHECKER_URL (or legacy API_URL).
const CHECKER_URL = (process.env.CHECKER_URL || process.env.API_URL || 'http://13.140.67.205:10000').replace(/\/+$/, '');

function readJsonBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('payload too large'));
        try { req.destroy(); } catch (e) {}
        return;
      }
      body += chunk;
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try { resolve(JSON.parse(body)); }
      catch (e) { reject(new Error('invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url, 'http://localhost');
  const pathname = parsed.pathname;
  const q = Object.fromEntries(parsed.searchParams);

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');

  if (req.method === 'OPTIONS') { res.writeHead(200); res.end(); return; }

  // ---- health endpoint consumed by clienter.py at startup ----
  if (pathname === '/health' || pathname === '/healthz' || pathname === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'X-Powered-By': '@ZyronDevv' });
    res.end(JSON.stringify({
      author: '@ZyronDevv',
      status: 'ok',
      success: true,
      service: 'aliyun-captcha-solver',
      playwright: !!playwright,
      checker: CHECKER_URL,
      target: DEFAULT_TARGET_URL,
      uptime: process.uptime(),
      timestamp: Date.now()
    }));
    return;
  }

  // ---- /check proxy — forwards clienter.py account checks to the real backend ----
  if (pathname === '/check' && req.method === 'POST') {
    try {
      const obj = await readJsonBody(req);
      // If client didn't specify a waf target, inject the default.
      if (!obj.waf_url && DEFAULT_TARGET_URL) obj.waf_url = DEFAULT_TARGET_URL;
      const upstream = await fetch(`${CHECKER_URL}/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(obj)
      });
      const txt = await upstream.text();
      let out = txt;
      try { out = JSON.parse(txt); } catch (e) { /* pass through raw */ }
      res.writeHead(upstream.status, { 'Content-Type': 'application/json', 'X-Powered-By': '@ZyronDevv' });
      res.end(typeof out === 'string' ? out : JSON.stringify(out));
    } catch (e) {
      res.writeHead(502, { 'Content-Type': 'application/json', 'X-Powered-By': '@ZyronDevv' });
      res.end(JSON.stringify({ status: 'error', message: e.message }));
    }
    return;
  }

  if (pathname === '/solve') {
    // FIX: fall back to the default target URL when ?url= is omitted.
    const targetUrl = q.url || q.target || DEFAULT_TARGET_URL;
    let proxyUrl = null;
    if (q.proxy) {
      const p = q.proxy.split(':');
      if (p.length === 4) proxyUrl = `http://${p[2]}:${p[3]}@${p[0]}:${p[1]}`;
      else if (p.length === 2) proxyUrl = `http://${p[0]}:${p[1]}`;
      else { res.writeHead(400, {'Content-Type':'application/json'}); res.end(JSON.stringify({error:'Invalid proxy format'})); return; }
    } else if (process.env.PROXY) proxyUrl = process.env.PROXY;
    else if (process.env.PROXY_IP && process.env.PROXY_PORT) {
      const { PROXY_IP: ip, PROXY_PORT: port, PROXY_USER: user = '', PROXY_PASS: pass = '' } = process.env;
      proxyUrl = user && pass ? `http://${user}:${pass}@${ip}:${port}` : `http://${ip}:${port}`;
    }

    if (targetUrl && !/^https?:\/\//i.test(targetUrl)) {
      res.writeHead(400, {'Content-Type':'application/json'});
      res.end(JSON.stringify({author:'@ZyronDevv',success:false,error:'URL must start with http:// or https://'}));
      return;
    }

    try {
      console.log(`[*] Request: ${targetUrl}`);
      const result = await AliyunCaptchaSolver.solve(targetUrl, AliyunCaptchaSolver.UA, (msg) => console.log(msg), proxyUrl);
      const i = result.indexOf(':');
      const elapsed = result.slice(0, i);
      const token = result.slice(i + 1);
      console.log(`    [+] Solved in ${elapsed}s`);
      res.writeHead(200, {'Content-Type':'application/json','X-Powered-By':'@ZyronDevv'});
      res.end(JSON.stringify({author:'@ZyronDevv',success:true,target:targetUrl,token,elapsed:elapsed+'s'}));
    } catch (e) {
      res.writeHead(500, {'Content-Type':'application/json','X-Powered-By':'@ZyronDevv'});
      res.end(JSON.stringify({author:'@ZyronDevv',success:false,target:targetUrl,error:e.message}));
    }
  } else if (pathname === '/') {
    res.writeHead(200, {'Content-Type':'text/html'});
    res.end(`<!DOCTYPE html><html><head><title>Aliyun Captcha Solver</title>
<style>
  body{font-family:Arial;margin:40px;background:#f5f5f5}
  .container{background:#fff;padding:20px;border-radius:8px;max-width:700px;margin:auto}
  input{width:100%;padding:10px;margin:10px 0;font-size:14px;box-sizing:border-box}
  button{padding:10px 20px;background:#007bff;color:#fff;border:none;border-radius:4px;cursor:pointer;font-size:16px}
  button:hover{background:#0056b3}
  .result{margin-top:20px;padding:10px;background:#f8f9fa;border-radius:4px;word-break:break-all}
  .error{color:#dc3545}.success{color:#28a745}.loading{color:#ffc107}
  .hint{color:#6c757d;font-size:12px}
</style></head><body><div class="container">
<h1>Aliyun Captcha Solver</h1>
<p>Target URL (pre-filled with default; override as needed):</p>
<input type="text" id="urlInput" value="${DEFAULT_TARGET_URL.replace(/"/g, '&quot;')}" placeholder="https://mtpassapi.moba5v5.com/mpass">
<p class="hint">Leave unchanged to use the server default: <code>${DEFAULT_TARGET_URL.replace(/</g, '&lt;')}</code></p>
<button onclick="solveWAF()">Solve</button>
<div id="result"></div></div>
<script>
async function solveWAF(){
  const u=document.getElementById('urlInput').value.trim();
  const r=document.getElementById('result');
  r.innerHTML='<p class="loading">Solving...</p>';
  try{
    const qs = u ? ('?url='+encodeURIComponent(u)) : '';
    const resp=await fetch('/solve'+qs);
    const d=await resp.json();
    if(resp.ok&&d.success){r.innerHTML='<h3 class="success">✓ Result:</h3><div class="result">'+d.token+'</div>'}
    else{r.innerHTML='<p class="error">Error: '+(d.error||'Unknown')+'</p>'}
  }catch(e){r.innerHTML='<p class="error">'+e.message+'</p>'}
}
document.getElementById('urlInput').addEventListener('keypress',e=>{if(e.key==='Enter')solveWAF()});
</script></body></html>`);
  } else {
    res.writeHead(404, {'Content-Type':'application/json'});
    res.end(JSON.stringify({author:'@ZyronDevv',error:'Not found'}));
  }
});

const PORT = process.env.PORT || 5555;
server.listen(PORT, () => {
  console.log('\n====');
  console.log(` Aliyun Solver running on port ${PORT} - by @ZyronDevv`);
  console.log('====');
  console.log(`Browser:      http://localhost:${PORT}`);
  console.log(`API:          http://localhost:${PORT}/solve?url=<URL>`);
  console.log(`Default WAF:  ${DEFAULT_TARGET_URL}`);
  console.log(`Health:       http://localhost:${PORT}/health`);
  console.log(`Check proxy:  POST http://localhost:${PORT}/check -> ${CHECKER_URL}/check`);
  console.log(`Playwright JS: ${playwright ? 'YES' : 'NO (run: npm i playwright)'}`);
  console.log(`Browser binary: tries bundled Chromium → installed Chrome → installed Edge\n`);
});

process.on('SIGINT', () => { console.log('\n[*] shutting down...'); process.exit(0); });
