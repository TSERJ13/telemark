'use strict';
/**
 * The logo in every form it is used in: a ring with a "t" whose bar is one
 * stroke of a judge's pen. On the icon and the picture of a shared link the ring
 * holds the name, "telemark judging"; the t alone is for browser tabs.
 *   node scripts/icons.js     writes public/icon*.png, icon.svg, favicon.ico, share.png
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const out = (name) => path.join(__dirname, '..', 'public', name);
const [NAVY, ROSE] = ['#152a5e', '#ff5f93'];
const T = `<path d="M212 118h76v190c0 22 12 32 32 32h30v64h-46c-60 0-92-32-92-88z" fill="#fff"/><path d="M146 206 366 158v66L146 272z" fill="${ROSE}"/>`;
const ring = (width) => `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset=".15" stop-color="#fff"/><stop offset=".85" stop-color="${ROSE}"/></linearGradient></defs>
  <circle cx="256" cy="256" r="196" fill="none" stroke="url(#g)" stroke-width="${width}"/>`;
const svg = (body, back = `<rect width="512" height="512" fill="${NAVY}"/>`) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${back}${body}</svg>`;
const scaled = (k, body) => `<g transform="translate(256 256) scale(${k}) translate(-256 -258)">${body}</g>`;
const font = (file) => `url(data:font/woff2;base64,${fs.readFileSync(out(`fonts/${file}.woff2`)).toString('base64')})`;
const name = `<style>@font-face{font-family:Logo;font-weight:700;src:${font('firago-latin-700-normal')}} @font-face{font-family:Logo;font-weight:400;src:${font('firago-latin-400-normal')}}</style>
  <g font-family="Logo" text-anchor="middle" letter-spacing="-1.5"><text x="256" y="262" font-size="87" font-weight="700" fill="#fff">tele<tspan font-weight="400" fill="${ROSE}">mark</tspan></text>
  <text x="256" y="340" font-size="70" font-weight="400" fill="#fff">judging</text></g>`;
const logo = ring(14).replace('r="196"', 'r="218"') + name;
const icon = svg(logo);
const maskable = svg(`<g transform="translate(256 256) scale(.84) translate(-256 -256)">${logo}</g>`); // Android cuts the edges
const tiny = svg(scaled(1.3, T), `<circle cx="256" cy="256" r="256" fill="${NAVY}"/>`); // in a browser tab only the t stays readable

/** An .ico that holds one PNG. */
function ico(png, size) {
  const head = Buffer.alloc(22);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4);
  head.writeUInt8(size, 6); head.writeUInt8(size, 7);
  head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12);
  head.writeUInt32LE(png.length, 14); head.writeUInt32LE(22, 18);
  return Buffer.concat([head, png]);
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const draw = async (html, width, height = width) => {
    await page.setViewportSize({ width, height });
    await page.setContent(`<style>body{margin:0}svg{display:block}</style>${html}`);
    await page.evaluate(() => document.fonts.ready);
    return page.screenshot({ omitBackground: true });
  };
  fs.writeFileSync(out('icon.svg'), tiny);
  fs.writeFileSync(out('favicon.ico'), ico(await draw(tiny, 48), 48));
  for (const [name, art, size] of [['icon-180', icon, 180], ['icon-192', icon, 192], ['icon-512', icon, 512], ['icon-maskable', maskable, 512]]) {
    fs.writeFileSync(out(`${name}.png`), await draw(art, size));
  }
  fs.writeFileSync(out('share.png'), await draw(`<main style="height:630px;display:grid;place-items:center;background:${NAVY}">
    <div style="width:660px">${svg(logo, '')}</div></main>`, 1200, 630));
  await browser.close();
})();
