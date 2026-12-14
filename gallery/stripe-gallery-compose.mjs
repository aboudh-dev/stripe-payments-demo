// Composes the 1280x769 Stripe gig gallery images from raw app screenshots.
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
const dir = process.argv[2];
const b64 = async (f) => 'data:image/png;base64,' + (await fs.readFile(`${dir}/build/${f}`)).toString('base64');
const fonts = `<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,700;12..96,800&family=Instrument+Sans:wght@500;600&display=block" rel="stylesheet">`;
const base = `*{margin:0;box-sizing:border-box} body{width:1280px;height:769px;overflow:hidden;font-family:'Instrument Sans',sans-serif;color:#1f2a24;
  background:radial-gradient(120% 100% at 15% 10%,#f3f6f1 0%,#dfe8dc 100%)}`;
const pages = {
  '01-thumbnail': `<style>${base}
    .l{position:absolute;left:64px;top:96px;width:560px}
    h1{font-family:'Bricolage Grotesque';font-weight:800;font-size:84px;line-height:.95;letter-spacing:-.045em}
    h1 em{font-style:normal;color:#1f9d63}
    .chips{display:flex;flex-wrap:wrap;gap:10px;margin-top:30px}
    .chips span{background:#fff;border:2.5px solid #1f2a24;border-radius:999px;padding:9px 18px;font-weight:600;font-size:20px}
    p{margin-top:24px;font-size:20px;color:#55635a}
    .card{position:absolute;right:-60px;top:70px;width:700px;border-radius:26px;overflow:hidden;box-shadow:0 40px 80px -30px rgba(31,42,36,.45);transform:rotate(-2.5deg)}
    .card img{width:100%;display:block}
    .bean{position:absolute;width:64px;height:44px;border-radius:50%;background:#4a2c1d;left:450px;top:205px;transform:rotate(-24deg)}
    .bean:after{content:'';position:absolute;left:12px;right:12px;top:19px;height:6px;border-radius:6px;background:#e9b872}
  </style><div class="l"><h1>Stripe payments<br>that <em>never get lost.</em></h1>
    <div class="chips"><span>Checkout</span><span>Webhooks</span><span>Subscriptions</span><span>Order repair</span></div>
    <p>Fixed, tested in Stripe test mode, explained in plain English.</p></div>
    <div class="card"><img src="${await b64('machine.png')}"></div><div class="bean"></div>`,
  '02-live-payments': `<style>${base} img{width:1280px;height:769px;object-fit:cover;object-position:top}</style><img src="${await b64('payments.png')}">`,
  '03-order-repair': `<style>${base}
    .wrap{position:absolute;inset:0;display:flex;gap:28px;padding:84px 44px 40px}
    .col{flex:1;display:flex;flex-direction:column;gap:14px}
    .lab{font-family:'Bricolage Grotesque';font-weight:800;font-size:34px;letter-spacing:-.03em}
    .lab.bad{color:#d9473f} .lab.ok{color:#1f9d63}
    .shot{flex:1;border-radius:20px;border:3px solid #1f2a24;background-repeat:no-repeat;background-size:1700px auto;box-shadow:0 26px 50px -24px rgba(0,0,0,.35)}
    h2{position:absolute;left:44px;top:26px;font-family:'Bricolage Grotesque';font-weight:800;font-size:40px;letter-spacing:-.035em}
  </style><h2>Orders out of sync with Stripe? Found and repaired.</h2><div class="wrap">
    <div class="col"><div class="lab bad">Before</div><div class="shot" style="background-image:url(${await b64('repair-problems.png')});background-position:-660px -95px"></div></div>
    <div class="col"><div class="lab ok">After</div><div class="shot" style="background-image:url(${await b64('repair-fixed.png')});background-position:-660px -95px"></div></div></div>`,
};
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 769 } });
for (const [name, html] of Object.entries(pages)) {
  await page.setContent(`<!doctype html><html><head>${fonts}</head><body>${html}</body></html>`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${dir}/${name}.png` });
}
await browser.close();
console.log('ok');
