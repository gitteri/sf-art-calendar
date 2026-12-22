import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const DOCS_DIR = path.resolve(process.cwd(), 'docs');
const SCREENSHOT_DIR = path.resolve(process.cwd(), 'tests', 'screenshots');
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg'
};

function findBrowserExecutable() {
  const candidates = [
    path.join(os.homedir(), 'Library/Caches/ms-playwright/chromium-1217/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
    path.join(os.homedir(), 'Library/Caches/ms-playwright/chromium-1217/chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ];
  return candidates.find(p => fs.existsSync(p));
}

function startStaticServer() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      if (reqPath === '/health') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('ok\n');
        return;
      }
      const filePath = path.join(DOCS_DIR, reqPath === '/' ? 'index.html' : reqPath);
      if (!filePath.startsWith(DOCS_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  PASS  ${name}`);
}

async function run() {
  const executablePath = findBrowserExecutable();
  assert(executablePath, 'No Chromium/Chrome executable found for Playwright tests');
  console.log(`Using browser: ${executablePath}`);

  const { server, url } = await startStaticServer();
  const browser = await chromium.launch({ executablePath, headless: true });

  const consoleErrors = [];
  try {
    const eventsPayload = JSON.parse(fs.readFileSync(path.join(DOCS_DIR, 'events.json'), 'utf8'));
    const editionsPayload = JSON.parse(fs.readFileSync(path.join(DOCS_DIR, 'editions.json'), 'utf8'));
    const sampleEvent = eventsPayload.events.find(e =>
      e.sources.includes('Southwest Contemporary') && e.sources.includes('Santa Fe Reporter')
    ) || eventsPayload.events[0];
    const latestEdition = editionsPayload.editions[0]; // No. 56
    const sampleFeatured = latestEdition.featuredPicks[0]; // Smoke the Moon / Shrine
    const sampleFeaturedWithImg = latestEdition.featuredPicks.find(p => p.imageUrl);
    const sampleGuide = latestEdition.guides[0].items[0]; // Radius Books

    // -------------------- DESKTOP TESTS (1440x900) --------------------
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      permissions: ['clipboard-read', 'clipboard-write']
    });
    const page = await ctx.newPage();
    page.on('pageerror', err => consoleErrors.push(`pageerror: ${err.message}`));
    page.on('console', msg => {
      if (msg.type() === 'error') {
        const txt = msg.text();
        // External image failures inside sandbox/offline don't indicate app JS errors
        if (!txt.includes('Failed to load resource') || txt.includes('127.0.0.1')) {
          consoleErrors.push(`console.error: ${txt}`);
        }
      }
    });

    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForSelector('.featured-card');
    await page.waitForSelector('.event-card');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-top.png') });

    await test('Initial load: NO dropdown menus or popovers are visibly open', async () => {
      const visibleCalMenus = await page.locator('.cal-dropdown-menu:visible').count();
      const visibleDatePop = await page.locator('#date-picker-popover:visible').count();
      const visibleDrawer = await page.locator('#detail-drawer:visible').count();
      assert.equal(visibleCalMenus, 0, `Expected 0 visible calendar menus on load, got ${visibleCalMenus}`);
      assert.equal(visibleDatePop, 0, 'Date picker popover should be hidden on load');
      assert.equal(visibleDrawer, 0, 'Detail drawer should be hidden on load');
    });

    await test('Featured section preserves EXACT newsletter order + balanced 2-column grid (No. 56)', async () => {
      const metrics = await page.evaluate(() => {
        const grid = document.getElementById('featured-grid');
        const cards = Array.from(document.querySelectorAll('.featured-card'));
        const lead = cards[0].getBoundingClientRect();
        const second = cards[1].getBoundingClientRect();
        const third = cards[2].getBoundingClientRect();
        return {
          gridOverflowX: grid.scrollWidth - grid.clientWidth,
          cardIds: cards.map(c => c.dataset.pickId),
          containerWidth: grid.getBoundingClientRect().width,
          leadWidth: lead.width,
          leadText: cards[0].textContent || '',
          sameRowTopDiff: Math.abs(second.top - third.top),
          sideBySide: third.left >= second.right - 2,
          photoCards: cards.filter(c => c.querySelector('img')).length
        };
      });
      const expectedIds = latestEdition.featuredPicks.map(p => p.id);
      const expectedPhotoCount = latestEdition.featuredPicks.filter(p => Boolean(p.imageUrl)).length;
      assert.deepEqual(metrics.cardIds, expectedIds, `Featured order must match newsletter strictly! Got ${metrics.cardIds}, expected ${expectedIds}`);
      assert(metrics.gridOverflowX <= 2, `Featured grid should not horizontally scroll (overflow=${metrics.gridOverflowX})`);
      assert.equal(metrics.photoCards, expectedPhotoCount, `Expected all ${expectedPhotoCount} edition image(s) to render on No. 56, got ${metrics.photoCards}`);
      assert(metrics.leadWidth >= metrics.containerWidth - 4, 'Lead card should span full width (no orphan card)');
      assert(
        metrics.leadText.includes('Still on view') || metrics.leadText.includes('Past'),
        `Lead featured pick should display a date-status badge (Still on view / Past), got: "${metrics.leadText.slice(0, 120)}"`
      );
      assert(metrics.sameRowTopDiff <= 2 && metrics.sideBySide, 'Remaining cards should sit in a balanced 2-column grid');
      const subHref = await page.locator('#btn-subscribe').getAttribute('href');
      assert.equal(subHref, 'https://lp.constantcontactpages.com/sl/iRaTuGG/THESCENEST', 'Subscribe button should link to Constant Contact signup page');
    });

    await test('Homepage renders Holiday Pop-Ups Guide Part Four collapsed to 6, expands to 8', async () => {
      const collapsedCount = await page.locator('#featured-guides .guide-card').count();
      assert.equal(collapsedCount, 6, `Expected 6 collapsed guide cards, got ${collapsedCount}`);
      await page.locator('#btn-toggle-guides').click();
      const expandedCount = await page.locator('#featured-guides .guide-card').count();
      assert.equal(expandedCount, 8, `Expected 8 expanded Part Four guide cards, got ${expandedCount}`);
      await page.locator('#featured-guides').scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-guides.png') });
      await page.locator('#btn-toggle-guides').click();
    });

    await test('Epigraph interlude and jump bar render cleanly (Sherwin Bitsui)', async () => {
      assert(await page.locator('#jump-bar').isVisible(), 'Jump bar should be visible on calendar view');
      assert(await page.locator('#epigraph-interlude').isVisible(), 'Epigraph interlude should be visible');
      const epiText = await page.locator('#epigraph-interlude').textContent();
      assert(epiText.includes('Sherwin Bitsui'), 'Epigraph should attribute Sherwin Bitsui for No. 56');
    });

    await test('No horizontal page overflow on desktop', async () => {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert(overflow <= 2, `Desktop overflowX=${overflow}px`);
    });

    await test('Calendar scope tabs (Events & Openings | On View), Load More, and jump-bar On View work', async () => {
      const explainer = await page.locator('#calendar-explainer').textContent();
      assert(explainer.includes('On View') && explainer.includes('dated upcoming events'), `Missing clear grouping explainer: "${explainer}"`);
      // Default tab is pure dated Events & Openings (no On View stacked below!)
      assert.equal(await page.locator('#ongoing-section').count(), 0, 'Default Events tab should NOT stack On View below');
      const initialEvCards = await page.locator('#events-container .event-card').count();
      assert.equal(initialEvCards, 30, `Expected initial page of 30 dated events, got ${initialEvCards}`);
      assert(await page.locator('#btn-load-more-events').isVisible(), 'Load more events button should be visible');
      await page.locator('#btn-load-more-events').click();
      const afterLoadMore = await page.locator('#events-container .event-card').count();
      assert.equal(afterLoadMore, 60, `Expected 60 events after clicking Load more, got ${afterLoadMore}`);

      // Jump-bar "On View" link switches straight to the On View tab
      await page.locator('#jump-ongoing-link').click();
      await page.waitForTimeout(150);
      const ovCards = await page.locator('#events-container .event-card').count();
      assert(ovCards >= 30, `Expected all On View exhibitions on On View tab, got ${ovCards}`);
      await page.locator('#calendar-section').scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-onview-tab.png') });

      // Jump-bar "Today" link switches right BACK to Events & Openings tab
      await page.locator('#jump-calendar-link').click();
      await page.waitForTimeout(150);
      assert.equal(await page.locator('#ongoing-section').count(), 0, 'Clicking Today jump link should switch back to Events & Openings');

      // All tab is also still available
      await page.locator('.scope-tab[data-scope="all"]').click();
      assert(await page.locator('#ongoing-section').count() === 1, 'All tab should include On View section');
      await page.locator('.scope-tab[data-scope="events"]').click();
      assert.equal(await page.locator('#ongoing-section').count(), 0, 'Switching back to Events hides On View');
    });

    await test('Desktop Filters drawer expands to reveal Venue, Area (neighborhood), Type & Source', async () => {
      assert(!(await page.locator('#filters-collapsible').isVisible()), 'Desktop extra filters should start collapsed for progressive disclosure');
      await page.locator('#btn-mobile-filters').click();
      assert(await page.locator('#filters-collapsible').isVisible(), 'Desktop Filters should expand on click');
      const areaCount = await page.locator('#neighborhood-pills .pill').count();
      assert(areaCount >= 6, `Expected Santa Fe neighborhood pills, got ${areaCount}`);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-filters-expanded.png') });
      await page.locator('#btn-mobile-filters').click();
    });

    await test('Venue dropdown contains NO duplicate EVOKE or RELAY venues', async () => {
      const options = await page.locator('#venue-filter option').allTextContents();
      const evoke = options.filter(o => /evoke/i.test(o));
      const relay = options.filter(o => /relay/i.test(o));
      const folk = options.filter(o => /international folk art/i.test(o));
      assert(evoke.length <= 1, `Expected no duplicate EVOKE venues, got: ${evoke}`);
      assert(relay.length <= 1, `Expected no duplicate Relay venues, got: ${relay}`);
      assert(folk.length <= 1, `Expected no duplicate Folk Art venues, got: ${folk}`);
      assert.equal(new Set(options).size, options.length, 'Venue dropdown should contain no duplicate entries');
    });

    await test('Event cards have no raw markdown asterisks (**)', async () => {
      const cardTexts = await page.locator('.event-desc').allTextContents();
      const bad = cardTexts.filter(t => t.includes('**'));
      assert.equal(bad.length, 0, `Found raw markdown ** in card previews: ${bad.slice(0, 2)}`);
    });

    await test('Event cards link directly to underlying Event Page, venue website, and Maps', async () => {
      const renderedIds = await page.locator('.event-card').evaluateAll(els => els.map(el => el.dataset.eventId));
      const renderedEvents = renderedIds.map(id => eventsPayload.events.find(e => e.id === id)).filter(Boolean);
      const expectedEventLinks = renderedEvents.filter(e => e.listingUrl || e.ticketUrl).length;
      const expectedVenueLinks = renderedEvents.filter(e => e.venueUrl && /^https?:\/\//i.test(e.venueUrl)).length;
      const expectedMapLinks = renderedEvents.filter(e => e.address).length;

      const hasEventLink = await page.locator('.event-card .icon-btn-link').count();
      const hasVenueLink = await page.locator('.event-card .venue-link').count();
      const hasMapLink = await page.locator('.event-card .map-link').count();
      assert(hasEventLink > 0, 'Expected event cards to render Event Page icon links');
      assert(hasVenueLink > 0, 'Expected event cards to render venue website links');
      assert(hasMapLink > 0, 'Expected event cards to render map address links');
      assert.equal(hasEventLink, expectedEventLinks, `Rendered Event Page links (${hasEventLink}) should match data (${expectedEventLinks})`);
      assert.equal(hasVenueLink, expectedVenueLinks, `Rendered venue website links (${hasVenueLink}) should match data (${expectedVenueLinks})`);
      assert.equal(hasMapLink, expectedMapLinks, `Rendered map links (${hasMapLink}) should match data (${expectedMapLinks})`);
      const sampleMapHref = await page.locator('.event-card .map-link').first().getAttribute('href');
      assert(sampleMapHref.includes('maps.google.com') || sampleMapHref.includes('google.com/maps'), `Unexpected map href: ${sampleMapHref}`);
    });

    await test('Calendar dropdown opens on click, shows Google & Apple options, closes on outside click', async () => {
      const firstCard = page.locator('.event-card').first();
      await firstCard.scrollIntoViewIfNeeded();
      await firstCard.locator('.btn-cal-trigger').click();
      const menu = firstCard.locator('.cal-dropdown-menu');
      assert(await menu.isVisible(), 'Calendar dropdown should be visible after click');
      assert.equal(await menu.locator('.cal-dropdown-item').count(), 2, 'Should have Google and Apple/.ics options');
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-cal-dropdown.png') });
      // Click outside to close
      await page.locator('#calendar-heading').click();
      assert.equal(await page.locator('.cal-dropdown-menu:visible').count(), 0, 'Dropdown should close on outside click');
    });

    await test('Date range picker popover opens, filters, and clears cleanly', async () => {
      await page.locator('#btn-date-picker').scrollIntoViewIfNeeded();
      await page.locator('#btn-date-picker').click();
      assert(await page.locator('#date-picker-popover').isVisible(), 'Date picker popover should open');
      await page.locator('#date-range-start').fill('2026-12-18');
      await page.locator('#date-range-end').fill('2026-12-20');
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-date-picker.png') });
      await page.locator('#date-range-apply').click();
      assert(!(await page.locator('#date-picker-popover').isVisible()), 'Popover should close after Apply');
      const countText = await page.locator('#results-count').textContent();
      assert(countText.includes('Showing') && countText.includes('dated event'), `Expected dated events count, got ${countText}`);
      // Clear back
      await page.locator('#btn-date-picker').click();
      await page.locator('#date-range-clear').click();
    });

    // Screenshot main calendar section
    await page.locator('.calendar-section').scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-calendar.png') });

    await test('Featured Read Full Note opens RIGHT-SIDE slide-over drawer and updates hash', async () => {
      const targetCard = page.locator(`.featured-card[data-pick-id="${sampleFeaturedWithImg.id}"]`);
      await targetCard.scrollIntoViewIfNeeded();
      await targetCard.locator('.btn-read-pick').click();
      await page.waitForTimeout(320);
      const drawer = page.locator('#detail-drawer');
      assert(await drawer.isVisible(), 'Slide-over drawer should be visible');
      const box = await drawer.boundingBox();
      assert(box.x + box.width >= 1438, `Drawer should anchor to right edge (right=${box.x + box.width})`);
      assert(box.width >= 500 && box.width <= 700, `Drawer width should be spacious (${box.width}px)`);
      assert.equal(
        new URL(page.url()).hash,
        `#featured/${encodeURIComponent(sampleFeaturedWithImg.id)}`,
        'Opening featured pick should sync URL hash for sharing'
      );
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-drawer-featured.png') });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      assert(!(await drawer.isVisible()), 'Escape should close drawer');
    });

    await test('Event slide-over drawer renders accurate per-source links & formatted paragraphs', async () => {
      const card = page.locator(`.event-card[data-event-id="${sampleEvent.id}"]`);
      if ((await card.count()) > 0) {
        await card.scrollIntoViewIfNeeded();
        await card.click();
      } else {
        await page.evaluate(id => { window.location.hash = `#event/${encodeURIComponent(id)}`; }, sampleEvent.id);
      }
      await page.waitForTimeout(320);
      const drawer = page.locator('#detail-drawer');
      assert(await drawer.isVisible(), 'Event drawer should open');
      const drawerText = await drawer.textContent();
      assert(!drawerText.includes('**'), 'Drawer should render markdown without raw **');
      const plainLines = (sampleEvent.description || '')
        .split(/\n+/)
        .map(l => l.replace(/\*\*|\*/g, '').replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      if (plainLines.length > 0) {
        const tailWords = plainLines[plainLines.length - 1].slice(-24).trim();
        assert(
          drawerText.replace(/\s+/g, ' ').includes(tailWords),
          `Drawer description appears truncated; missing ending "${tailWords}"`
        );
      }
      const sfrHref = await drawer.locator('.modal-sources-row a', { hasText: 'Santa Fe Reporter' }).getAttribute('href');
      const sfnmHref = await drawer.locator('.modal-sources-row a', { hasText: 'Santa Fe New Mexican' }).getAttribute('href');
      const swcHref = await drawer.locator('.modal-sources-row a', { hasText: 'Southwest Contemporary' }).getAttribute('href');
      assert(sfrHref.includes('sfreporter.com'), `SF Reporter link must go to sfreporter.com, got ${sfrHref}`);
      assert(sfnmHref.includes('santafenewmexican.com'), `SFNM link must go to santafenewmexican.com, got ${sfnmHref}`);
      assert(swcHref.includes('southwestcontemporary.com'), `SWC link must go to southwestcontemporary.com, got ${swcHref}`);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-drawer-event.png') });
      await page.locator('#drawer-close').click();
      await page.waitForTimeout(300);

      // Verify descriptions containing "p.m." never truncate mid-abbreviation
      const pmEvent = eventsPayload.events.find(e => /p\.m\.\s+\S+/i.test(e.description || ''));
      if (pmEvent) {
        const snippet = pmEvent.description.match(/\S+\s+p\.m\.\s+\S+/i)[0];
        const pmPage = await ctx.newPage();
        await pmPage.goto(`${url}/#event/${encodeURIComponent(pmEvent.id)}`, { waitUntil: 'networkidle' });
        await pmPage.waitForSelector('#detail-drawer.is-open');
        const pmText = (await pmPage.locator('#detail-drawer').textContent()).replace(/\s+/g, ' ');
        assert(pmText.includes(snippet), `Drawer truncated at "p.m."; expected snippet "${snippet}"`);
        await pmPage.close();
      }
    });

    await test('Month Calendar View renders clean 7-column grid without browser borders', async () => {
      await page.locator('#mode-month').scrollIntoViewIfNeeded();
      await page.locator('#mode-month').click();
      await page.waitForSelector('.month-cal-grid');
      const dayCount = await page.locator('.cal-day').count();
      assert(dayCount >= 28 && dayCount % 7 === 0, `Month grid should be multiples of 7 days, got ${dayCount}`);
      const borderTop = await page.locator('.cal-day').first().evaluate(el => getComputedStyle(el).borderTopWidth);
      assert.equal(borderTop, '0px', `cal-day should have no default button borderTop, got ${borderTop}`);
      const colWidths = await page.evaluate(() =>
        Array.from(document.querySelectorAll('.month-cal-grid .cal-day')).slice(0, 7).map(el => el.getBoundingClientRect().width)
      );
      const widthSpread = Math.max(...colWidths) - Math.min(...colWidths);
      assert(widthSpread <= 2, `All 7 calendar columns must be equal width (spread=${widthSpread.toFixed(1)}px, widths=${colWidths.map(w => w.toFixed(0))})`);
      await page.locator('.month-cal').scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-month.png') });
      await page.locator('#cal-next-month').click();
      await page.locator('#cal-today-btn').click();
      await page.locator('#mode-list').click();
    });

    await test('Newsletter Archive switches cleanly between Issue No. 56 and Issue No. 55', async () => {
      await page.locator('#tab-archive').click();
      await page.waitForSelector('.edition-epigraph');
      await page.waitForTimeout(250);
      assert.equal(await page.locator('.nav-tab.active').count(), 1, 'Only one nav tab should be active');
      const pillsCount = await page.locator('#archive-selector .pill').count();
      assert(pillsCount >= 2, `Archive should list at least No. 56 and No. 55, got ${pillsCount}`);
      assert.equal(pillsCount, editionsPayload.editions.length, `Archive selector count (${pillsCount}) should match editions.json (${editionsPayload.editions.length})`);
      const text56 = await page.locator('#archive-reader').textContent();
      assert(text56.includes('Sherwin Bitsui'), 'No. 56 archive should show Sherwin Bitsui epigraph');
      assert(text56.includes('La Fonda'), 'No. 56 archive should show La Fonda essay');
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-archive.png') });
      // Switch to No. 55
      await page.locator('#archive-selector .pill[data-edition-slug="no-55"]').click();
      const text55 = await page.locator('#archive-reader').textContent();
      assert(text55.includes('Arthur Sze'), 'No. 55 archive should show Arthur Sze epigraph');
      assert(text55.includes('Krampus Holiday Market'), 'No. 55 archive should show Holiday Pop-Ups Guide Part Three');
      // Verify Readable View | Original Issue toggle on any Constant Contact edition with both
      const dualEd = editionsPayload.editions.find(ed => ed.featuredPicks?.length > 0 && ed.graphicPanels?.length > 0);
      if (dualEd) {
        await page.locator(`#archive-selector .pill[data-edition-slug="${dualEd.slug}"]`).click();
        await page.waitForSelector('.archive-mode-toggle');
        await page.locator('[data-archive-mode="panels"]').click();
        const imgCount = await page.locator('.archive-panels-stack img').count();
        assert.equal(imgCount, dualEd.graphicPanels.length, `Original Issue view should render all ${dualEd.graphicPanels.length} panels`);
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-archive-panels.png') });
        await page.locator('[data-archive-mode="readable"]').click();
      }
    });

    // -------------------- FRESH DEEP-LINK SHARING TESTS --------------------
    // -------------------- REAL END-TO-END SHARE BUTTON & DEEP-LINK TESTS --------------------
    await test('Clicking Share triggers native navigator.share sheet with exact URL, and opening it opens the drawer', async () => {
      await page.locator('#tab-calendar').click();
      await page.waitForSelector('.featured-card');
      await page.evaluate(() => {
        window.__lastSharePayload = null;
        Object.defineProperty(navigator, 'share', {
          configurable: true,
          value: async payload => {
            window.__lastSharePayload = payload;
          }
        });
      });
      const targetCard = page.locator('.featured-card[data-pick-id="no-56-fira-ceramics-market"]');
      await targetCard.scrollIntoViewIfNeeded();
      await targetCard.locator('.btn-share-item').click();
      await page.waitForTimeout(150);
      const payload = await page.evaluate(() => window.__lastSharePayload);
      assert(payload && payload.url, 'Expected navigator.share to be called with a URL');
      assert.equal(payload.text, undefined, 'Do not pass `text` into navigator.share (macOS Share Sheet glues it onto #hash URLs)');
      assert(payload.url.includes('#featured/no-56-fira-ceramics-market'), `Unexpected shared URL: "${payload.url}"`);
      assert(payload.title.includes('Fira Ceramics'), `Unexpected shared title: "${payload.title}"`);

      // Open that EXACT shared URL in a brand-new tab
      const sharedTab = await ctx.newPage();
      await sharedTab.goto(payload.url, { waitUntil: 'networkidle' });
      await sharedTab.waitForSelector('#detail-drawer.is-open');
      const title = await sharedTab.locator('#drawer-title').textContent();
      assert(title.includes('Fira Ceramics'), `Shared URL should open Fira Ceramics drawer, got "${title}"`);
      await sharedTab.close();
    });

    await test('Deep-link parser recovers even when macOS share text is appended after %20', async () => {
      const messyTab = await ctx.newPage();
      const messyUrl = `${url}/#featured/no-56-cca-tone-ranger%20Tone%20Ranger's%20Trip%20to%20the%20Moon%20@%20Center%20for%20Contemporary%20Arts`;
      await messyTab.goto(messyUrl, { waitUntil: 'networkidle' });
      await messyTab.waitForSelector('#detail-drawer.is-open');
      const title = await messyTab.locator('#drawer-title').textContent();
      assert(title.includes('Tone Ranger'), `Expected Tone Ranger drawer from messy share URL, got "${title}"`);
      await messyTab.close();
    });

    await test('Past-edition deep link #featured/no-55-scenest-anniversary opens drawer cleanly', async () => {
      const deepPage = await ctx.newPage();
      await deepPage.goto(`${url}/#featured/no-55-scenest-anniversary`, { waitUntil: 'networkidle' });
      await deepPage.waitForSelector('#detail-drawer.is-open');
      const title = await deepPage.locator('#drawer-title').textContent();
      assert(title.includes('First Year Anniversary'), `Expected Anniversary drawer, got ${title}`);
      await deepPage.close();
    });

    await test('Hashchange from #archive/no-55 to #featured/<id> switches back to Calendar and opens drawer', async () => {
      const deepPage = await ctx.newPage();
      await deepPage.goto(`${url}/#archive/no-55`, { waitUntil: 'networkidle' });
      await deepPage.evaluate(() => { window.location.hash = '#featured/no-56-evoke-louisa-mcelwain'; });
      await deepPage.waitForSelector('#detail-drawer.is-open');
      assert(await deepPage.locator('#view-calendar').evaluate(el => el.classList.contains('active')), 'Calendar tab should reactivate');
      assert(await deepPage.locator('#jump-bar').isVisible(), 'Jump bar should be visible again');
      const title = await deepPage.locator('#drawer-title').textContent();
      assert(title.includes('Louisa McElwain'), `Expected Louisa McElwain drawer, got ${title}`);
      await deepPage.close();
    });

    await test('Deep-link #event/<id> opens exact event drawer on fresh page load', async () => {
      const deepPage = await ctx.newPage();
      await deepPage.goto(`${url}/#event/${encodeURIComponent(sampleEvent.id)}`, { waitUntil: 'networkidle' });
      await deepPage.waitForSelector('#detail-drawer.is-open');
      const title = await deepPage.locator('#drawer-title').textContent();
      assert(title.includes(sampleEvent.title.slice(0, 20)), `Expected ${sampleEvent.title}, got ${title}`);
      await deepPage.close();
    });

    await test('Deep-link #featured/no-56-evoke-louisa-mcelwain opens exact drawer on fresh load', async () => {
      const deepPage = await ctx.newPage();
      await deepPage.goto(`${url}/#featured/no-56-evoke-louisa-mcelwain`, { waitUntil: 'networkidle' });
      await deepPage.waitForSelector('#detail-drawer.is-open');
      const title = await deepPage.locator('#drawer-title').textContent();
      assert(title.includes('Louisa McElwain'), `Expected Louisa McElwain drawer, got ${title}`);
      await deepPage.close();
    });

    await test('Deep-link #guide/no-56-guide-tumbleroot opens exact guide drawer on fresh load', async () => {
      const deepPage = await ctx.newPage();
      await deepPage.goto(`${url}/#guide/${encodeURIComponent('no-56-guide-tumbleroot')}`, { waitUntil: 'networkidle' });
      await deepPage.waitForSelector('#detail-drawer.is-open');
      const title = await deepPage.locator('#drawer-title').textContent();
      assert(title.includes('Tumbleroot'), `Expected Tumbleroot guide drawer, got ${title}`);
      await deepPage.close();
    });

    await test('Deep-link #featured/<id> opens exact featured drawer on fresh page load', async () => {
      const deepPage = await ctx.newPage();
      await deepPage.goto(`${url}/#featured/${encodeURIComponent(sampleFeatured.id)}`, { waitUntil: 'networkidle' });
      await deepPage.waitForSelector('#detail-drawer.is-open');
      const title = await deepPage.locator('#drawer-title').textContent();
      assert(title.includes('Shrine'), `Expected Shrine featured drawer, got ${title}`);
      const body = await deepPage.locator('#drawer-body').textContent();
      assert(body.includes('Afterlife Press'), 'Featured drawer should show Joshua full writeup');
      await deepPage.close();
    });

    await ctx.close();

    // -------------------- MOBILE TESTS (390x844) --------------------
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
    const mobilePage = await mobileCtx.newPage();
    await mobilePage.goto(url, { waitUntil: 'networkidle' });
    await mobilePage.waitForSelector('.featured-card');
    await mobilePage.screenshot({ path: path.join(SCREENSHOT_DIR, 'mobile-top.png') });

    await test('Mobile: no horizontal overflow and zero open dropdowns', async () => {
      const overflow = await mobilePage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert(overflow <= 2, `Mobile overflowX=${overflow}px`);
      assert.equal(await mobilePage.locator('.cal-dropdown-menu:visible').count(), 0);
    });

    await test('Mobile: filters start collapsed and expand with active count badge', async () => {
      await mobilePage.locator('#controls-panel').scrollIntoViewIfNeeded();
      await mobilePage.waitForTimeout(150);
      assert(!(await mobilePage.locator('#filters-collapsible').isVisible()), 'Mobile filter pills should start collapsed');
      await mobilePage.screenshot({ path: path.join(SCREENSHOT_DIR, 'mobile-filters-collapsed.png') });
      await mobilePage.locator('#btn-mobile-filters').click();
      assert(await mobilePage.locator('#filters-collapsible').isVisible(), 'Filters should expand when tapped');
      await mobilePage.locator('#date-pills .pill[data-value="weekend"]').click();
      const badge = mobilePage.locator('#active-filter-badge');
      assert(await badge.isVisible(), 'Active filter count badge should show when a filter is set');
      assert.equal(await badge.textContent(), '1', 'Badge should display 1 active filter');
      await mobilePage.screenshot({ path: path.join(SCREENSHOT_DIR, 'mobile-filters-expanded.png') });
      await mobilePage.locator('#btn-reset-filters').click();
      await mobilePage.locator('#btn-mobile-filters').click();
    });

    await test('Mobile: tapping a card opens bottom-sheet drawer and resets scroll on next open', async () => {
      await mobilePage.locator('.featured-card').nth(0).scrollIntoViewIfNeeded();
      await mobilePage.locator('.featured-card').nth(0).locator('.btn-read-pick').click();
      await mobilePage.waitForTimeout(350);
      const box = await mobilePage.locator('#detail-drawer').boundingBox();
      assert(box.width >= 388, `Mobile bottom sheet should span full width (${box.width}px)`);
      assert(box.y > 40, 'Mobile bottom sheet should sit near bottom below handle');
      await mobilePage.locator('#drawer-body').evaluate(el => { el.scrollTop = 420; });
      const scrolled = await mobilePage.locator('#drawer-body').evaluate(el => el.scrollTop);
      assert(scrolled > 100, `Expected drawer body to scroll (got ${scrolled})`);
      await mobilePage.locator('#drawer-close').click();
      await mobilePage.waitForTimeout(320);
      await mobilePage.locator('.featured-card').nth(2).locator('.btn-read-pick').click();
      await mobilePage.waitForTimeout(350);
      const resetScroll = await mobilePage.locator('#drawer-body').evaluate(el => el.scrollTop);
      assert.equal(resetScroll, 0, `Drawer scrollTop should reset to 0 on new event open (got ${resetScroll})`);
      await mobilePage.screenshot({ path: path.join(SCREENSHOT_DIR, 'mobile-drawer.png') });
    });

    await mobileCtx.close();

    assert.equal(consoleErrors.length, 0, `Unexpected console/page errors:\n${consoleErrors.join('\n')}`);
    console.log(`\nALL ${passed} E2E TESTS PASSED — screenshots saved to tests/screenshots/`);
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch(err => {
  console.error('\nE2E TEST FAILED:', err);
  process.exit(1);
});
