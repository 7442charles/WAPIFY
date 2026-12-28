const assert = require('node:assert/strict');
const test = require('node:test');

process.env.APP_URL = 'https://wapify.chedcodes.com';

const app = require('../src/app');
const pool = require('../src/config/database');

test('public SEO metadata and crawler endpoints use configured URLs', async (t) => {
  const server = app.listen(0);
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  });
  await new Promise((resolve) => server.once('listening', resolve));

  const origin = `http://127.0.0.1:${server.address().port}`;
  const [response, loginResponse, robotsResponse, sitemapResponse] = await Promise.all([
    fetch(`${origin}/docs`),
    fetch(`${origin}/login`),
    fetch(`${origin}/robots.txt`),
    fetch(`${origin}/sitemap.xml`),
  ]);
  const [html, loginHtml, robots, sitemap] = await Promise.all([
    response.text(),
    loginResponse.text(),
    robotsResponse.text(),
    sitemapResponse.text(),
  ]);

  assert.equal(response.status, 200);
  assert.match(html, /<meta name="description" content="Explore the Wapify REST API/);
  assert.match(html, /<meta name="robots" content="index, follow">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/wapify\.chedcodes\.com\/docs">/);
  assert.match(html, /property="og:image" content="https:\/\/wapify\.chedcodes\.com\/images\/WP-wapify\.jpeg"/);
  assert.match(html, /href="\/images\/favicon_io\/favicon-32x32\.png"/);
  assert.equal(loginResponse.status, 200);
  assert.match(loginHtml, /<meta name="robots" content="noindex, nofollow">/);
  assert.doesNotMatch(loginHtml, /<link rel="canonical"/);
  assert.equal(robotsResponse.status, 200);
  assert.match(robots, /Disallow: \/dashboard/);
  assert.match(robots, /Sitemap: https:\/\/wapify\.chedcodes\.com\/sitemap\.xml/);
  assert.equal(sitemapResponse.status, 200);
  assert.match(sitemap, /<loc>https:\/\/wapify\.chedcodes\.com\/<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/wapify\.chedcodes\.com\/pricing<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/wapify\.chedcodes\.com\/docs<\/loc>/);
  assert.doesNotMatch(sitemap, /\/(login|register|admin|dashboard)\b/);
});
