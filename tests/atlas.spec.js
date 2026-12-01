import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';

const data = JSON.parse(readFileSync(new URL('../public/dataset.json', import.meta.url), 'utf8'));
// The range comes from the dataset, as it does on the page, so a dataset
// rebuild over a different span needs no test edits.
const FIRST = data.years[0];
const LAST = data.years[data.years.length - 1];
const MID = data.years[10];
// The Play button, idle: "Play animation" mid-timeline, or "Play from <first
// year>" at the end, where it starts over. Its name always contains its label.
const PLAY = /^Play( animation| from \d{4})$/;

// Highcharts' UMD build registers itself as window._Highcharts, and each
// chart's container carries its index in data-highcharts-chart.
const markerYear = el => window._Highcharts.charts[Number(el.dataset.highchartsChart)]
  .xAxis[0].options.plotLines.find(line => line.id === 'year').value;

async function openAtlas(page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'The planet, mapped.' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Why it is getting warmer' })).toHaveAttribute('href', '/knowledge');
  await expect(page.getByRole('link', { name: /Donate via Wise/ })).toHaveAttribute('href', 'https://wise.com/pay/me/mdnaymulh4');
  const heroActions = await page.locator('.hero-actions a').allTextContents();
  expect(heroActions.map(label => label.trim())).toEqual(['Why it is getting warmer', 'Donate']);
  await expect(page.getByRole('heading', { name: 'Compare three countries' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'The Comparison' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'The World View' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'GDP, Emissions and Population' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'The Trends Side by Side' })).toBeVisible();
  await expect(page.locator('#controlsPanel').getByRole('button', { name: PLAY })).toBeEnabled({ timeout: 30000 });
  // One library draws everything: the bubble chart, the six trends and the globe.
  await expect(page.locator('#scatterChart .highcharts-root, #smGrid .highcharts-root')).toHaveCount(7);
  await expect(page.locator('#scatterChart .highcharts-bubble-series .highcharts-point').first()).toBeVisible();
  await expect(page.locator('#choroplethChart .highcharts-map-series path').first()).toBeVisible();
}

async function setYear(page, index) {
  await page.locator('#yearSlider').evaluate((input, value) => {
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, index);
  await expect(page.locator('#yearReadout')).toHaveText(String(data.years[index]));
}

// The country slots are type-to-search comboboxes, not selects.
async function pickCountry(page, slot, query, iso) {
  const input = page.locator(`#cmp${slot}`);
  await input.click();
  await input.fill(query);
  await page.locator(`#cmp${slot}List [data-iso="${iso}"]`).click();
  await expect(page.locator(`#cmp${slot}Pop`)).toBeHidden();
}

async function clearCountry(page, slot) {
  const clear = page.locator(`#cmp${slot}Clear`);
  if (await clear.isVisible()) {
    await clear.click();
    await page.keyboard.press('Escape');
  }
}

test('renders locally and keeps Play, Pause, slider, table, map and trends synchronized', async ({ page }) => {
  const errors = [];
  const externalRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (/^https?:/.test(request.url()) && !request.url().startsWith('http://127.0.0.1:4322')) externalRequests.push(request.url());
  });
  await openAtlas(page);
  await expect(page.locator('#compareTable tbody tr')).toHaveCount(3);
  await expect(page.locator('#yearReadout')).toHaveText(String(LAST));
  await page.locator('#controlsPanel').getByRole('button', { name: PLAY }).click();
  await expect(page.locator('#yearReadout')).not.toHaveText(String(LAST));
  await page.locator('#controlsPanel').getByRole('button', { name: 'Pause animation' }).click();
  const paused = await page.locator('#yearReadout').textContent();
  await page.waitForTimeout(850);
  await expect(page.locator('#yearReadout')).toHaveText(paused);
  await setYear(page, 10);
  await expect(page.locator('[data-year-output]')).toHaveText(Array(5).fill(String(MID)));
  // The globe paints each country from the shared band ramp, so the rendered
  // fill is the band assertion: the six Level steps of the seq scale.
  const usaMid = data.metrics.co2_per_capita.USA[10];
  const LEVEL_FILLS = ['#cde2fb', '#9ec5f4', '#6da7ec', '#3987e5', '#184f95', '#0d366b'];
  const usaBand = [1, 2, 5, 10, 20].filter(edge => usaMid >= edge).length;
  await expect(page.locator('#choroplethChart .highcharts-name-united-states').first())
    .toHaveAttribute('fill', LEVEL_FILLS[usaBand]);
  // A globe hides half the world, so the figure is read from the panel beside
  // it rather than from a tooltip that may be on the far side.
  await expect(page.locator('#choroFocus')).toContainText(usaMid.toFixed(2));
  for (const metric of ['co2', 'population']) {
    expect(await page.locator(`#sm-${metric}`).evaluate(markerYear)).toBe(MID);
    await expect(page.locator(`#sm-${metric} .highcharts-plot-line`)).toHaveCount(1);
  }
  // Every line keeps its end label, even where two lines end almost together
  // (China and India on population): the labels are spaced, never dropped.
  const endLabels = page.locator('#sm-population .highcharts-data-label');
  await expect(endLabels).toHaveText(['United States', 'China', 'India']);
  const [chinaBox, indiaBox] = [await endLabels.nth(1).boundingBox(), await endLabels.nth(2).boundingBox()];
  expect(Math.abs(chinaBox.y - indiaBox.y)).toBeGreaterThanOrEqual(10);
  await expect(page.locator('#compareTable tbody tr').first()).toContainText(data.metrics.co2_per_capita.USA[10].toFixed(2));
  expect(errors).toEqual([]);
  expect(externalRequests).toEqual([]);
});

test('all map and scatter metrics work and country selection recovers from empty', async ({ page }) => {
  await openAtlas(page);
  for (const metric of Object.keys(data.metricMeta)) {
    await page.selectOption('#choroMetric', metric);
    await expect(page.locator('#choroSub')).toContainText(data.metricMeta[metric].label);
    await page.selectOption('#scatterX', metric);
    await page.selectOption('#scatterY', metric);
    const label = `${data.metricMeta[metric].label} (${data.metricMeta[metric].unit})`;
    await expect(page.locator('#scatterChart .highcharts-xaxis .highcharts-axis-title')).toHaveText(label);
    await expect(page.locator('#scatterChart .highcharts-yaxis .highcharts-axis-title')).toHaveText(label);
    // GDP per capita and population span orders of magnitude, so they are
    // drawn on log axes, and the chart's text alternative says so.
    const scale = ['population', 'gdp_per_capita'].includes(metric) ? 'logarithmic' : 'linear';
    expect(await page.locator('#scatterChart').evaluate(el =>
      window._Highcharts.charts[Number(el.dataset.highchartsChart)].xAxis[0].options.type)).toBe(scale);
    const { label: name, unit } = data.metricMeta[metric];
    expect(await page.locator('#scatterChart').getAttribute('aria-label'))
      .toContain(`against ${name} (${unit}${scale === 'logarithmic' ? ', log scale' : ''}).`);
  }
  await pickCountry(page, 0, 'bangl', 'BGD');
  await expect(page.locator('#cmp0')).toHaveValue('Bangladesh');
  await expect(page.locator('#compareTable tbody tr').first()).toContainText('Bangladesh');

  // A three-letter code ranks first, and Enter takes the top match.
  await page.locator('#cmp1').click();
  await page.locator('#cmp1').fill('bgd');
  await expect(page.locator('#cmp1List [role="option"]').first()).toContainText('Bangladesh');
  // The list warns that the pick will empty the slot already holding it.
  await expect(page.locator('#cmp1List [data-iso="BGD"]')).toContainText('In country 1');
  await page.locator('#cmp1').press('Enter');
  await expect(page.locator('#cmp1')).toHaveValue('Bangladesh');
  await expect(page.locator('#cmp0')).toHaveValue('');
  await expect(page.locator('#compareTable tbody tr')).toHaveCount(2);

  for (const slot of [0, 1, 2]) await clearCountry(page, slot);
  await expect(page.locator('#compareEmpty')).toBeVisible();
  await expect(page.locator('#smGrid')).toContainText('Pick at least one country');
  await pickCountry(page, 0, 'usa', 'USA');
  await expect(page.locator('#compareEmpty')).toBeHidden();
  await expect(page.locator('#compareTable tbody tr')).toHaveCount(1);
  await expect(page.locator('#smGrid .highcharts-root')).toHaveCount(6);
  await setYear(page, 0);
});

test('country search filters by name, code and common alias, and is keyboard operable', async ({ page }) => {
  await openAtlas(page);
  const input = page.locator('#cmp0');
  const list = page.locator('#cmp0List');

  // Closed until asked for, and unfiltered it keeps the continent grouping.
  await expect(page.locator('#cmp0Pop')).toBeHidden();
  await input.click();
  await expect(list.locator('[role="option"]')).toHaveCount(data.countries.length);
  await expect(list.locator('[role="group"]')).toHaveCount(5);

  // A name people type but the dataset does not carry still resolves.
  await input.fill('holland');
  await expect(list.locator('[role="option"]')).toHaveCount(1);
  await expect(list.locator('[role="option"]').first()).toContainText('Netherlands');

  // Whole-name matches outrank substring matches.
  await input.fill('india');
  await expect(list.locator('[role="option"] .combo-name').first()).toHaveText('India');

  // Arrow keys move the active option and Enter commits it.
  await input.fill('ind');
  await input.press('ArrowDown');
  const second = await list.locator('[data-active="true"] .combo-name').textContent();
  await input.press('Enter');
  await expect(input).toHaveValue(second.trim());
  await expect(page.locator('#compareTable tbody tr').first()).toContainText(second.trim());

  // Nothing matched says so instead of showing an empty box.
  await input.click();
  await input.fill('zzzz');
  await expect(list.locator('[role="option"]')).toHaveCount(0);
  await expect(page.locator('#cmp0Empty')).toContainText('No country matches');

  // Escape abandons the typing and restores the committed country.
  await input.press('Escape');
  await expect(page.locator('#cmp0Pop')).toBeHidden();
  await expect(input).toHaveValue(second.trim());
});

test('a shared link restores every comparison choice and stays current as the view changes', async ({ page }) => {
  await page.goto(`/?countries=BGD,,URY&year=${MID}&mapMetric=co2&xMetric=population&yMetric=share_global_co2&rankMetric=population&rankBasis=abs&view=change#controlsPanel`);
  await expect(page.getByRole('button', { name: 'Share this view' })).toBeEnabled({ timeout: 30000 });
  await expect(page.locator('#cmp0')).toHaveValue('Bangladesh');
  await expect(page.locator('#cmp1')).toHaveValue('');
  await expect(page.locator('#cmp2')).toHaveValue('Uruguay');
  await expect(page.locator('#yearReadout')).toHaveText(String(MID));
  await expect(page.locator('#choroMetric')).toHaveValue('co2');
  await expect(page.locator('#scatterX')).toHaveValue('population');
  await expect(page.locator('#scatterY')).toHaveValue('share_global_co2');
  await expect(page.locator('#rankMetric')).toHaveValue('population');
  await expect(page.getByRole('radio', { name: 'Change' })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Amount' })).toBeChecked();
  await expect(page.locator('#compareTable tbody tr')).toHaveCount(2);

  await pickCountry(page, 1, 'china', 'CHN');
  await setYear(page, 11);
  await page.selectOption('#scatterX', 'gdp_per_capita');
  await page.getByRole('radio', { name: 'Percent' }).check();
  const current = new URL(page.url());
  expect(current.searchParams.get('countries')).toBe('BGD,CHN,URY');
  expect(current.searchParams.get('year')).toBe(String(data.years[11]));
  expect(current.searchParams.get('xMetric')).toBe('gdp_per_capita');
  expect(current.searchParams.get('rankBasis')).toBe('pct');
  expect(current.searchParams.get('view')).toBe('change');
  expect(current.hash).toBe('#controlsPanel');

  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async text => { window.__copiedAtlasLink = text; } },
    });
  });
  // Share opens a card of destinations; Copy link is one of them.
  await page.getByRole('button', { name: 'Share this view' }).click();
  await expect(page.locator('#sharePop')).toBeVisible();
  await expect(page.locator('#shareUrlPreview')).toHaveAttribute('title', page.url());
  await expect(page.locator('[data-share-target="x"]')).toHaveAttribute('target', '_blank');
  const shareHref = await page.locator('[data-share-target="facebook"]').getAttribute('href');
  expect(shareHref).toContain(encodeURIComponent(page.url()));
  await page.locator('#shareCopyBtn').click();
  await expect(page.locator('#shareViewStatus')).toHaveText('Link copied');
  expect(await page.evaluate(() => window.__copiedAtlasLink)).toBe(page.url());
  await page.keyboard.press('Escape');
  await expect(page.locator('#sharePop')).toBeHidden();

  await page.reload();
  await expect(page.getByRole('button', { name: 'Share this view' })).toBeEnabled({ timeout: 30000 });
  await expect(page.locator('#cmp1')).toHaveValue('China');
  await expect(page.locator('#yearReadout')).toHaveText(String(data.years[11]));
  await expect(page.locator('#scatterX')).toHaveValue('gdp_per_capita');
  await expect(page.getByRole('radio', { name: 'Percent' })).toBeChecked();
  await expect(page.locator('#compareTable tbody tr')).toHaveCount(3);
});

test('a hand-typed link with one, two or more than three countries still opens them', async ({ page }) => {
  const slots = () => Promise.all([0, 1, 2].map(slot => page.locator(`#cmp${slot}`).inputValue()));
  const open = async query => {
    await page.goto(`/?${query}`);
    await expect(page.locator('#playBtn')).toBeEnabled({ timeout: 30000 });
  };

  // One country: it takes slot 1, and the others stay empty, not the defaults.
  await open('countries=DEU');
  expect(await slots()).toEqual(['Germany', '', '']);
  await expect(page.locator('#compareTable tbody tr')).toHaveCount(1);

  // Two, typed loosely: case and stray spaces do not matter.
  await open('countries=deu,%20fra');
  expect(await slots()).toEqual(['Germany', 'France', '']);

  // More than three: the first three are used.
  await open('countries=DEU,FRA,GBR,ITA');
  expect(await slots()).toEqual(['Germany', 'France', 'United Kingdom']);

  // Unknown codes and repeats still leave their slot empty.
  await open('countries=DEU,XXX,DEU');
  expect(await slots()).toEqual(['Germany', '', '']);
});

test('share text reads cleanly with countries and with none', async ({ page }) => {
  const shareText = async () => {
    await page.getByRole('button', { name: 'Share this view' }).click();
    const href = await page.locator('[data-share-target="x"]').getAttribute('href');
    await page.keyboard.press('Escape');
    return new URL(href).searchParams.get('text');
  };
  await page.goto('/?countries=DEU,FRA');
  await expect(page.locator('#playBtn')).toBeEnabled({ timeout: 30000 });
  expect(await shareText()).toBe(`Carbon Atlas — Germany, France in ${LAST}`);

  await clearCountry(page, 0);
  await clearCountry(page, 1);
  // No empty list and no doubled space: just the year.
  expect(await shareText()).toBe(`Carbon Atlas — ${LAST}`);
});

test(`rankings order both ends of a metric and the movers since ${FIRST}`, async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await openAtlas(page);

  const top = page.locator('#rankTopList .rank-row');
  const bottom = page.locator('#rankBottomList .rank-row');
  await expect(top).toHaveCount(10);
  await expect(bottom).toHaveCount(10);

  // The leader and the trailer are the real extremes of the reporting set.
  const co2pc = Object.entries(data.metrics.co2_per_capita)
    .map(([iso, series]) => [iso, series[series.length - 1]])
    .filter(([, v]) => v !== null && !Number.isNaN(v))
    .sort((a, b) => b[1] - a[1]);
  const nameOf = iso => data.countries.find(c => c.iso3 === iso).name;
  await expect(top.first()).toContainText(nameOf(co2pc[0][0]));
  await expect(bottom.first()).toContainText(nameOf(co2pc[co2pc.length - 1][0]));
  await expect(page.locator('#rankTopMeta')).toContainText(`${co2pc.length} of ${data.countries.length} countries report`);

  // Each level list is scaled to its own longest bar, so both cards fill: on a
  // shared scale the lowest ten rendered as an empty frame. Each card says what
  // its full bar is worth, which is what makes the two comparable.
  const scaleOf = sel => page.locator(sel).evaluate(el => Number(el.style.transform.replace(/[^0-9.]/g, '')));
  expect(await scaleOf('#rankTopList .rank-row:first-child .rank-fill')).toBeCloseTo(1, 2);
  expect(await scaleOf('#rankBottomList .rank-row:last-child .rank-fill')).toBeCloseTo(1, 2);
  // The trailer is now a visible bar rather than a sub-pixel sliver.
  expect(await scaleOf('#rankBottomList .rank-row:first-child .rank-fill')).toBeGreaterThan(0.1);
  await expect(page.locator('#rankTopMeta')).toContainText('Full bar');
  await expect(page.locator('#rankBottomMeta')).toContainText('Full bar');

  // Every selected country is placed, whether or not it reaches a visible list.
  await expect(page.locator('#rankYours .rank-your-item')).toHaveCount(3);
  await expect(page.locator('#rankYours')).toContainText('highest of');

  // Percent scales each mover list to itself; Amount puts both on one scale.
  await expect(page.getByRole('radio', { name: 'Percent' })).toBeChecked();
  expect(await scaleOf('#rankRiseList .rank-row:first-child .rank-fill')).toBeCloseTo(1, 2);
  expect(await scaleOf('#rankFallList .rank-row:first-child .rank-fill')).toBeCloseTo(1, 2);
  await page.getByRole('radio', { name: 'Amount' }).check();
  // The biggest riser is the largest change from the first year to the last.
  const [riser, rise1st] = Object.entries(data.metrics.co2_per_capita)
    .filter(([, s]) => s[0] !== null && s[s.length - 1] !== null)
    .map(([iso, s]) => [iso, s[s.length - 1] - s[0]])
    .sort((a, b) => b[1] - a[1])[0];
  await expect(page.locator('#rankRiseList .rank-row').first()).toContainText(nameOf(riser));
  await expect(page.locator('#rankRiseList .rank-row').first()).toContainText(`+${rise1st.toFixed(2)} t`);
  const rise = await scaleOf('#rankRiseList .rank-row:first-child .rank-fill');
  const fall = await scaleOf('#rankFallList .rank-row:first-child .rank-fill');
  expect(Math.max(rise, fall)).toBeCloseTo(1, 2);
  expect(Math.min(rise, fall)).toBeLessThan(0.95);

  // A share metric is held to percentage points, never a percent of a percent.
  await page.selectOption('#rankMetric', 'renewables_share_energy');
  await expect(page.getByRole('radio', { name: 'Percent' })).toBeDisabled();
  await expect(page.locator('#rankMoveSub')).toContainText('percentage points');
  await expect(page.locator('#rankTopList .rank-row').first()).toContainText('Iceland');

  // Level bars wear the map's six fixed bands: the leader sits in the top band,
  // the trailer in the palest one, so a bar's shade matches its shade on the map.
  await page.selectOption('#rankMetric', 'co2_per_capita');
  const fillOf = sel => page.locator(sel).evaluate(el => getComputedStyle(el).backgroundColor);
  const seq = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    const hex = n => cs.getPropertyValue(`--seq-${n}`).trim();
    return { lowest: hex(100), highest: hex(700) };
  });
  const toRgb = h => `rgb(${[1,3,5].map(i => parseInt(h.slice(i, i+2), 16)).join(', ')})`;
  expect(await fillOf('#rankTopList .rank-row:first-child .rank-fill')).toBe(toRgb(seq.highest));
  expect(await fillOf('#rankBottomList .rank-row:first-child .rank-fill')).toBe(toRgb(seq.lowest));

  // A selected country is marked around the row in its own colour, since the
  // bar itself now carries the band rather than the country.
  await page.selectOption('#rankMetric', 'co2');
  await expect(page.locator('#rankTopList .rank-row[data-selected]').first()).toBeVisible();
  expect(await page.locator('#rankTopList .rank-row[data-selected]').first()
    .evaluate(el => el.style.getPropertyValue('--rank-mark'))).toMatch(/#|rgb/);

  // Rows leaving the visible ten fade out of flow; the list never drops below ten.
  await page.selectOption('#rankMetric', 'co2_per_capita');
  await page.locator('#controlsPanel').getByRole('button', { name: PLAY }).click();
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(150);
    expect(await page.locator('#rankTopList .rank-row:not([data-exit])').count()).toBe(10);
    expect(await page.locator('#rankYours .rank-your-item').count()).toBe(3);
  }
  await page.locator('#controlsPanel').getByRole('button', { name: 'Pause animation' }).click();
  await expect.poll(() => page.locator('.rank-row[data-exit]').count()).toBe(0);

  // The first year is the baseline, so the movers block says so instead of comparing it with itself.
  await page.selectOption('#rankMetric', 'co2_per_capita');
  await setYear(page, 0);
  await expect(page.locator('#rankMoversPair')).toBeHidden();
  await expect(page.locator('#rankMoveEmpty')).toContainText(`Move the year past ${FIRST}`);
  await expect(page.locator('#rankMoveSub')).toHaveText('');
  await setYear(page, data.years.length - 1);
  await expect(page.locator('#rankMoversPair')).toBeVisible();

  expect(errors).toEqual([]);
});

test(`the map switches between level bands and change since ${FIRST}`, async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await openAtlas(page);
  await expect(page.locator('#choroLegend')).toContainText('20+');
  await expect(page.locator('#choroLegend')).toContainText('No data');
  await expect(page.locator('#choroFocus')).toContainText('highest of');

  await page.getByRole('radio', { name: 'Change' }).check();
  await expect(page).toHaveURL(/view=change/);
  await expect(page.locator('#choroSub')).toContainText(`since ${FIRST}`);
  await expect(page.locator('#choroLegend')).toContainText('Within ±5%');
  await expect(page.locator('#choroLegend')).toContainText('better for the planet');
  const usa = data.metrics.co2_per_capita.USA;
  const change = (usa[usa.length - 1] - usa[0]) / usa[0] * 100;
  const focus = page.locator('#choroFocus');
  await expect(focus).toContainText(`Since ${FIRST}`);
  await expect(focus).toContainText(change < 0 ? 'better for the planet' : 'worse for the planet');

  // Share metrics change in percentage points; GDP and population are never judged.
  await page.selectOption('#choroMetric', 'renewables_share_energy');
  await expect(page.locator('#choroLegend')).toContainText('pts');
  await page.selectOption('#choroMetric', 'population');
  await expect(page.locator('#choroLegend')).toContainText('not better or worse');
  await expect(page.locator('#choroFocus')).not.toContainText('planet');

  await setYear(page, 0);
  await expect(page.locator('#choroFocus')).toContainText(`Move the year past ${FIRST}`);

  await page.getByRole('radio', { name: 'Level' }).check();
  await expect(page).not.toHaveURL(/view=change/);
  await page.goto('/?view=change');
  await expect(page.getByRole('radio', { name: 'Change' })).toBeChecked({ timeout: 30000 });
  await expect(page.locator('#choroSub')).toContainText(`since ${FIRST}`);
  expect(errors).toEqual([]);
});

test('clicking a country turns the globe to it and names it', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await openAtlas(page);
  await page.locator('#worldMap').scrollIntoViewIfNeeded();
  await expect(page.locator('#choroFlag')).toBeHidden();

  await page.locator('#choroplethChart .highcharts-map-series .highcharts-name-egypt').first().click({ force: true });
  await expect(page.locator('#choroFlag')).toBeVisible();
  await expect(page.locator('#choroFlagImg')).toHaveAttribute('src', /\/flags\/eg\.svg$/);
  await expect(page.locator('#choroFlagName')).toHaveText('Egypt');

  // The globe turned: Egypt now sits near the centre of the disc rather than
  // wherever it happened to be. Measured against the sea, which is the globe.
  await expect.poll(async () => page.evaluate(() => {
    const sea = document.querySelector('#choroplethChart svg circle');
    const egypt = document.querySelector('#choroplethChart .highcharts-map-series .highcharts-name-egypt');
    if (!sea || !egypt) return 999;
    const s = sea.getBoundingClientRect(), e = egypt.getBoundingClientRect();
    const dx = (e.x + e.width / 2) - (s.x + s.width / 2);
    const dy = (e.y + e.height / 2) - (s.y + s.height / 2);
    return Math.round(Math.hypot(dx, dy) / (s.width / 2) * 100);
  }), { timeout: 10000 }).toBeLessThan(15);

  // The card restates a live figure, so it follows the year and the metric.
  const egyptLast = data.metrics.co2_per_capita.EGY[data.years.length - 1];
  await expect(page.locator('#choroFlagValue')).toHaveText(egyptLast.toFixed(2) + ' t');
  await setYear(page, 10);
  await expect(page.locator('#choroFlagValue')).toHaveText(data.metrics.co2_per_capita.EGY[10].toFixed(2) + ' t');
  await page.selectOption('#choroMetric', 'population');
  await expect(page.locator('#choroFlagValue')).toHaveText(
    data.metrics.population.EGY[10].toLocaleString('en-US', { maximumFractionDigits: 0 }));
  await expect(page.locator('#choroFlagName')).toHaveText('Egypt');
  expect(errors).toEqual([]);
});

test('themes update chart colors and mobile layout remains usable', async ({ page }) => {
  await openAtlas(page);
  await page.screenshot({ path: 'test-results/atlas-desktop-light.png', fullPage: true });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('#scatterChart .highcharts-background')).toHaveAttribute('fill', '#1a1a19');
  await expect(page.locator('#sm-co2 .highcharts-background')).toHaveAttribute('fill', '#1a1a19');
  await page.screenshot({ path: 'test-results/atlas-desktop-dark.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(page.locator('#cmp0')).toBeVisible();
  await page.locator('#controlsPanel').getByRole('button', { name: PLAY }).click();
  await expect(page.locator('#yearReadout')).not.toHaveText(String(LAST));
  await page.locator('#controlsPanel').getByRole('button', { name: 'Pause animation' }).click();
  // The headless renderer cannot capture past ~8192px in one texture, and the
  // mobile page is taller than that, so the reference lands in two halves.
  const tall = await page.evaluate(() => document.documentElement.scrollHeight);
  const half = Math.ceil(tall / 2);
  for (const [i, y] of [0, half].entries()) {
    await page.screenshot({
      path: `test-results/atlas-mobile-dark-${i + 1}.png`,
      fullPage: true,
      clip: { x: 0, y, width: 390, height: Math.min(half, tall - y) },
    });
  }
});

// A tone generated here, so the test does not depend on the real track shipping.
function toneWav(seconds = 1, rate = 8000) {
  const n = seconds * rate;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(2000 * Math.sin(2 * Math.PI * 220 * i / rate)), 44 + i * 2);
  return buf;
}

// The graph has no DOM element to inspect, so record the nodes as they are made.
async function probeAudio(page) {
  await page.addInitScript(() => {
    const Real = window.AudioContext;
    window.__sound = { ctxs: [], gains: [], loops: [] };
    window.AudioContext = class extends Real {
      constructor(...args) { super(...args); window.__sound.ctxs.push(this); }
      // Fades are scheduled on the audio clock, so record what was scheduled as
      // well as reading the live value: the schedule is the code's intent, and
      // holds even on a machine whose audio clock never moves.
      createGain() {
        const g = super.createGain();
        const ramp = g.gain.exponentialRampToValueAtTime.bind(g.gain);
        g.__ramps = [];
        g.gain.exponentialRampToValueAtTime = (value, time) => { g.__ramps.push({ value, time }); return ramp(value, time); };
        window.__sound.gains.push(g);
        return g;
      }
      createBufferSource() {
        const s = super.createBufferSource();
        window.__sound.loops.push(s);
        return s;
      }
    };
  });
  const downloads = { count: 0 };
  page.on('request', request => {
    if (request.method() === 'GET' && request.url().includes('/audio/')) downloads.count += 1;
  });
  const read = () => page.evaluate(() => {
    const s = window.__sound;
    const ctx = s.ctxs[s.ctxs.length - 1];
    const gain = s.gains[s.gains.length - 1];
    const loop = s.loops[s.loops.length - 1];
    return {
      state: ctx ? ctx.state : null,
      clock: ctx ? ctx.currentTime : null,
      gain: gain ? Number(gain.gain.value.toFixed(3)) : null,
      ramp: gain && gain.__ramps.length ? { ...gain.__ramps[gain.__ramps.length - 1] } : null,
      looping: loop ? loop.loop : null,
      seconds: loop && loop.buffer ? Math.round(loop.buffer.duration) : null,
      pressed: document.querySelector('[data-sound-toggle]').getAttribute('aria-pressed'),
      stored: localStorage.getItem('carbon-atlas:ambient'),
    };
  });
  return { read, downloads };
}

test('ambient sound stays silent until asked for, and remembers the answer', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/audio/*', route =>
    route.fulfill({ status: 200, body: toneWav(), contentType: 'audio/wav' }));
  const { read, downloads } = await probeAudio(page);

  await page.goto('/');
  const toggle = page.locator('[data-sound-toggle]');
  await expect(toggle).toBeVisible({ timeout: 15000 });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  // Nothing is fetched or played before the visitor asks for it.
  expect(downloads.count).toBe(0);
  expect((await read()).state).toBe(null);

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  // The fade-in is scheduled up to an audible level, and no further: low
  // enough to sit under a reading session.
  await expect.poll(async () => (await read()).ramp?.value, { timeout: 4000 }).toBeGreaterThan(0.1);
  let playing = await read();
  expect(playing.ramp.value).toBeLessThanOrEqual(0.15);
  expect(playing.state).toBe('running');
  // Looping happens in the buffer, which is the only way it happens without a gap.
  expect(playing.looping).toBe(true);

  // Where the audio clock runs, the level must actually arrive. A CI runner
  // with no sound device can report "running" yet never advance the clock, so
  // the scheduled fade above is all that can be checked there; say so in the
  // report rather than pass silently.
  const fadeEnd = playing.ramp.time;
  const deadline = Date.now() + 4000;
  while (playing.clock < fadeEnd && Date.now() < deadline) {
    await page.waitForTimeout(100);
    playing = await read();
  }
  if (playing.clock >= fadeEnd) {
    expect(playing.gain).toBeGreaterThan(0.1);
    expect(playing.gain).toBeLessThanOrEqual(0.15);
  } else {
    const note = `audio clock stalled at ${playing.clock}s (fade ends at ${fadeEnd}s); checked the scheduled fade only`;
    test.info().annotations.push({ type: 'audio-clock', description: note });
    console.warn(`[ambient sound] ${note}`);
  }
  expect(downloads.count).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem('carbon-atlas:ambient'))).toBe('on');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(async () => (await read()).state, { timeout: 4000 }).toBe('suspended');
  // Faded to silence before the context is put to sleep, not cut off.
  expect((await read()).ramp.value).toBeLessThan(0.001);
  expect((await read()).gain).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem('carbon-atlas:ambient'))).toBe('off');

  // It must never sit on top of the back-to-top button.
  await page.evaluate(() => window.scrollTo(0, 3000));
  await expect(page.locator('[data-back-to-top]')).toBeVisible();
  const gap = await page.evaluate(() => {
    const s = document.querySelector('[data-sound-toggle]').getBoundingClientRect();
    const b = document.querySelector('[data-back-to-top]').getBoundingClientRect();
    return { gap: b.left - s.right, size: s.width };
  });
  expect(gap.gap).toBeGreaterThan(0);
  expect(gap.size).toBeGreaterThanOrEqual(44);
  expect(errors).toEqual([]);
});

test('Play starts the music, and an explicit mute outranks it', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/audio/*', route =>
    route.fulfill({ status: 200, body: toneWav(), contentType: 'audio/wav' }));
  const { read: sound, downloads } = await probeAudio(page);

  await openAtlas(page);
  await expect(page.locator('[data-sound-toggle]')).toBeVisible();
  // Nothing has been asked for yet, so nothing is fetched.
  expect(downloads.count).toBe(0);

  // Pressing Play is the gesture the browser wants, so the music may begin.
  await page.locator('#controlsPanel').getByRole('button', { name: PLAY }).click();
  await expect.poll(async () => (await sound()).pressed, { timeout: 5000 }).toBe('true');
  expect((await sound()).state).toBe('running');
  expect((await sound()).stored).toBe('on');

  // Pause stops the years, not the music: this is background sound, and the
  // speaker button is its off switch.
  await page.locator('#controlsPanel').getByRole('button', { name: 'Pause animation' }).click();
  expect((await sound()).state).toBe('running');

  await page.locator('[data-sound-toggle]').click();
  await expect.poll(async () => (await sound()).state, { timeout: 4000 }).toBe('suspended');
  expect((await sound()).stored).toBe('off');

  // Play must not talk a muted visitor back into sound.
  await page.locator('#controlsPanel').getByRole('button', { name: PLAY }).click();
  await page.waitForTimeout(1200);
  expect(await sound()).toMatchObject({ state: 'suspended', pressed: 'false', stored: 'off' });
  await page.locator('#controlsPanel').getByRole('button', { name: 'Pause animation' }).click();

  // And the refusal survives a reload.
  await page.reload();
  downloads.count = 0;
  await expect(page.locator('#controlsPanel').getByRole('button', { name: PLAY })).toBeEnabled({ timeout: 30000 });
  await page.locator('#controlsPanel').getByRole('button', { name: PLAY }).click();
  await page.waitForTimeout(1200);
  expect(downloads.count).toBe(0);
  expect((await sound()).state).toBe(null);
  expect(errors).toEqual([]);
});

test('the sound control stays away when no track is installed', async ({ page }) => {
  await page.route('**/audio/*', route => route.fulfill({ status: 404, body: '' }));
  const { downloads } = await probeAudio(page);
  await page.goto('/');
  await expect(page.locator('#controlsPanel').getByRole('button', { name: PLAY })).toBeEnabled({ timeout: 30000 });
  await expect(page.locator('[data-sound-toggle]')).toBeHidden();
  expect(downloads.count).toBe(0);
});

test('the shipped loop is small, seamless and long enough to not repeat at you', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const { read } = await probeAudio(page);

  // No route stub here: this one checks the real file on disk.
  const bytes = await page.request.get('/audio/atlas-ambient.m4a');
  expect(bytes.ok()).toBe(true);
  const size = (await bytes.body()).length;
  expect(size).toBeLessThan(1_100_000);

  await page.goto('/');
  await expect(page.locator('[data-sound-toggle]')).toBeVisible({ timeout: 15000 });
  await page.locator('[data-sound-toggle]').click();
  await expect.poll(async () => (await read()).seconds, { timeout: 10000 }).toBeGreaterThanOrEqual(60);
  expect((await read()).seconds).toBeLessThanOrEqual(90);

  const track = await page.evaluate(() => {
    const loop = window.__sound.loops[window.__sound.loops.length - 1];
    const data = loop.buffer.getChannelData(0);
    const n = Math.round(loop.buffer.sampleRate * 0.25);
    const rms = from => {
      let sum = 0;
      for (let i = 0; i < n; i++) sum += data[from + i] ** 2;
      return Math.sqrt(sum / n);
    };
    let peak = 0;
    let total = 0;
    for (let i = 0; i < data.length; i++) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
      total += data[i] * data[i];
    }
    let lead = 0;
    while (lead < data.length && Math.abs(data[lead]) < 1e-4) lead++;
    const db = v => 20 * Math.log10(v + 1e-9);
    return {
      head: db(rms(0)),
      tail: db(rms(data.length - n)),
      peak: db(peak),
      level: 10 * Math.log10(total / data.length),
      leadSilentMs: (lead / loop.buffer.sampleRate) * 1000,
    };
  });

  // The seam is a crossfade, so the two ends must line up in level: a loop that
  // lurches at the wrap is the one defect worth catching. Measured 5.2 dB.
  expect(Math.abs(track.head - track.tail)).toBeLessThan(8);
  // A container's encoder padding would show up here and tick every 75 seconds.
  expect(track.leadSilentMs).toBeLessThan(5);
  // The fader sits at 0.14, so a quietly mastered track lands near inaudible.
  // Any replacement has to arrive at roughly this level to be heard at all.
  expect(track.level).toBeGreaterThan(-30);
  expect(track.peak).toBeLessThan(-0.5);
  expect(errors).toEqual([]);
});

test('dataset failures show a recovery action and keep controls disabled', async ({ page }) => {
  await page.route('**/dataset.json', route => route.fulfill({ status: 503, body: 'Unavailable' }));
  await page.goto('/');
  await expect(page.locator('#loadStatus')).toContainText('atlas data could not load');
  await expect(page.getByRole('button', { name: 'Reload the atlas' })).toBeVisible();
  await expect(page.locator('#playBtn')).toBeDisabled();
  await page.unroute('**/dataset.json');
  await page.getByRole('button', { name: 'Reload the atlas' }).click();
  await expect(page.locator('#playBtn')).toBeEnabled({ timeout: 30000 });
});

test('a missing chart library shows a chart-library error', async ({ page }) => {
  await page.route('**/_astro/highmaps*', route => route.abort());
  await page.goto('/');
  await expect(page.locator('#loadStatus')).toContainText('chart library could not load');
  await expect(page.locator('#playBtn')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Reload the atlas' })).toBeVisible();
});

test('a trend chart with no data for the selected countries says so and names them', async ({ page }) => {
  await openAtlas(page);
  const metric = 'renewables_share_energy';
  const chart = page.locator(`#sm-${metric}`);
  const empty = page.locator(`#sm-empty-${metric}`);
  const missing = page.locator(`#sm-missing-${metric}`);

  // The default three all report renewables, so nothing is flagged anywhere.
  await expect(empty).toBeHidden();
  await expect(page.locator('.sm-missing:not([hidden])')).toHaveCount(0);

  // One country without data: the chart still draws, and names who is missing.
  await pickCountry(page, 0, 'Afghanistan', 'AFG');
  await expect(missing).toBeVisible();
  await expect(missing.locator('.sm-chip')).toHaveText(['Afghanistan']);
  await expect(chart.locator('path.highcharts-graph')).toHaveCount(2);

  // None with data: an explicit empty state replaces the blank plot.
  await pickCountry(page, 1, 'Albania', 'ALB');
  await pickCountry(page, 2, 'Andorra', 'AND');
  await expect(empty).toBeVisible();
  await expect(empty).toContainText('No data available for the selected countries');
  await expect(empty.locator('.sm-chip')).toHaveText(['Afghanistan', 'Albania', 'Andorra']);
  const covered = Object.keys(data.metrics[metric]).length;
  await expect(empty).toContainText(`This measure covers ${covered} of ${data.countries.length} countries.`);
  await expect(chart).toHaveCSS('visibility', 'hidden');
  await expect(missing).toBeHidden();
  // Metrics these countries do report keep drawing.
  await expect(page.locator('#sm-empty-co2')).toBeHidden();
  await expect(page.locator('#sm-co2 path.highcharts-graph')).toHaveCount(3);

  // A country with observations brings the chart back.
  await pickCountry(page, 0, 'United States', 'USA');
  await expect(empty).toBeHidden();
  await expect(chart).toHaveCSS('visibility', 'visible');
  await expect(chart.locator('path.highcharts-graph')).toHaveCount(1);
  await expect(missing.locator('.sm-chip')).toHaveText(['Albania', 'Andorra']);
});

test('the timeline steps by year, labels its ends, and announces the year', async ({ page }) => {
  await openAtlas(page);
  const slider = page.locator('#yearSlider');
  const play = page.locator('#playBtn');
  const last = data.years.length - 1;

  // At the last year Play says it will start over, instead of rewinding silently.
  await expect(slider).toHaveAttribute('aria-valuetext', String(data.years[last]));
  await expect(play).toHaveAccessibleName(`Play from ${data.years[0]}`);
  await expect(play).not.toHaveAttribute('aria-pressed', /.*/);
  await expect(page.locator('#yearNext')).toHaveAttribute('aria-disabled', 'true');

  await page.getByRole('button', { name: 'Previous year' }).first().click();
  await expect(page.locator('#yearReadout')).toHaveText(String(data.years[last - 1]));
  await expect(slider).toHaveAttribute('aria-valuetext', String(data.years[last - 1]));
  await expect(play).toHaveAccessibleName('Play animation');
  await expect(page.locator('[data-year-output]').first()).toHaveText(String(data.years[last - 1]));

  // Play keeps one width whatever it says, so the row never shifts.
  const before = (await play.boundingBox()).width;
  await play.click();
  await expect(play).toHaveAccessibleName('Pause animation');
  expect((await play.boundingBox()).width).toBeCloseTo(before, 0);
  await play.click();

  // The ruler prints its decades and both ends.
  await expect(page.locator('.ruler-label')).toHaveText(data.years.filter(y => y % 10 === 0 || y === FIRST || y === LAST).map(String));
});

test('country slots open on click or typing, not on Tab, and show their colour state', async ({ page }) => {
  await openAtlas(page);
  await page.locator('#cmp0').focus();
  await expect(page.locator('#cmp0Pop')).toBeHidden();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#cmp0Pop')).toBeVisible();
  await page.keyboard.press('Escape');

  await expect(page.locator('#cmp2').locator('..')).toHaveAttribute('data-empty', 'false');
  await clearCountry(page, 3 - 1);
  await expect(page.locator('#cmp2').locator('..')).toHaveAttribute('data-empty', 'true');
  await expect(page.locator('#cmp2')).toHaveAttribute('placeholder', 'Add a country');
});

test('a docked strip keeps the year and countries in reach once the controls scroll away', async ({ page }) => {
  await openAtlas(page);
  const dock = page.locator('#atlasDock');
  await expect(dock).toBeHidden();

  await page.locator('#trends').scrollIntoViewIfNeeded();
  await expect(dock).toBeVisible();
  await expect(dock.locator('#dockYear')).toHaveText(String(LAST));
  await expect(dock.locator('[data-dock-slot] .dock-name')).toHaveText(['United States', 'China', 'India']);

  await dock.getByRole('button', { name: 'Previous year' }).click();
  await expect(dock.locator('#dockYear')).toHaveText(String(data.years[data.years.length - 2]));
  await expect(page.locator('#yearReadout')).toHaveText(String(data.years[data.years.length - 2]));

  // A country chip returns to the controls with that slot focused.
  await dock.getByRole('button', { name: 'Change country 2, China' }).click();
  await expect(page.locator('#cmp1')).toBeFocused();
  await expect(dock).toBeHidden();
});

// Rows and the hero fade in; axe would measure their contrast part-way through
// the fade and report colours nobody reads. Scan the settled page.
async function settleAnimations(page) {
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter(animation => animation.effect?.getTiming().iterations !== Infinity)
    .map(animation => animation.finished.catch(() => {}))));
}

test('no serious or critical accessibility violations on either page, light or dark', async ({ page }) => {
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const path of ['/', '/knowledge']) {
      if (path === '/') await openAtlas(page);
      else await page.goto(path);
      await settleAnimations(page);
      const { violations } = await new AxeBuilder({ page }).analyze();
      const blocking = violations
        .filter(violation => ['serious', 'critical'].includes(violation.impact))
        .map(violation => `${violation.id}: ${violation.nodes.map(node => node.target.join(' ')).join(', ')}`);
      expect(blocking, `${path} in ${scheme}`).toEqual([]);
    }
  }
});

test('the bubble and trend charts are images with summaries that follow the selection', async ({ page }) => {
  await openAtlas(page);
  const last = data.years.length - 1;
  const scatter = page.locator('#scatterChart');
  const trend = page.locator('#sm-co2_per_capita');
  const usa = data.metrics.co2_per_capita.USA;
  const label = locator => locator.getAttribute('aria-label');

  // Each chart is one image to assistive tech; the SVG inside is hidden so a
  // virtual cursor does not read bare tick labels.
  for (const chart of ['#choroplethChart', '#scatterChart', ...Object.keys(data.metricMeta).map(m => `#sm-${m}`)]) {
    await expect(page.locator(chart)).toHaveAttribute('role', 'img');
    await expect(page.locator(`${chart} .highcharts-container`)).toHaveAttribute('aria-hidden', 'true');
  }

  // Trends: the whole record for each country, then the marked year.
  expect(await label(trend)).toContain(
    `United States ${usa[0].toFixed(2)} t in ${data.years[0]} to ${usa[last].toFixed(2)} t in ${data.years[last]}`);
  expect(await label(trend)).toContain(`In ${data.years[last]}, the marked year: United States ${usa[last].toFixed(2)} t`);
  // Population is spoken in millions and billions, not as ten digits.
  expect(await label(page.locator('#sm-population'))).toMatch(new RegExp(`China [\\d.]+ billion in ${FIRST}`));

  // Bubbles: the year, both axes, and where each selected country sits.
  const gdp = data.metrics.gdp_per_capita.USA[last];
  expect(await label(scatter)).toContain(`Bubble chart for ${data.years[last]}`);
  expect(await label(scatter)).toContain(
    `United States: GDP per capita $${gdp.toLocaleString('en-US', { maximumFractionDigits: 0 })}, CO2 per capita ${usa[last].toFixed(2)} t`);

  // A new year moves both summaries.
  await setYear(page, 10);
  expect(await label(trend)).toContain(`In ${MID}, the marked year: United States ${usa[10].toFixed(2)} t`);
  expect(await label(scatter)).toContain(`Bubble chart for ${MID}`);
  expect(await label(scatter)).toContain(`CO2 per capita ${usa[10].toFixed(2)} t`);

  // New axes are named.
  const renewables = data.metricMeta.renewables_share_energy;
  await page.selectOption('#scatterY', 'renewables_share_energy');
  expect(await label(scatter)).toContain(`${renewables.label} (${renewables.unit}) against`);

  // A new country replaces the old one, and a country without data is named.
  await pickCountry(page, 0, 'Afghanistan', 'AFG');
  expect(await label(trend)).toContain('Afghanistan');
  expect(await label(trend)).not.toContain('United States');
  expect(await label(page.locator('#sm-renewables_share_energy'))).toContain('No data for Afghanistan.');
  expect(await label(scatter)).toContain('Afghanistan is not plotted');
});

// The static HTML is what a reader sees before the script runs, and what
// search engines and link previews read, so it is checked raw rather than
// after the client has rewritten the year outputs.
test('every year range the build prints comes from the dataset', async ({ request }) => {
  const start = data.years[0];
  const end = data.years[data.years.length - 1];
  const home = await (await request.get('/')).text();
  const knowledge = await (await request.get('/knowledge')).text();
  // The knowledge page's account quotes real years from its sources ("grown
  // most since 1990", "Global Carbon Budget 2024"); only its head and the
  // closing hand-off to the atlas describe the dataset.
  const knowledgeAtlas = knowledge.slice(0, knowledge.indexOf('</head>')) +
    knowledge.slice(knowledge.indexOf('id="line-06"'), knowledge.indexOf('class="sources-note"'));
  const pages = { '/': home, '/knowledge': knowledgeAtlas };

  const YEAR = '((?:19|20)\\d{2})';
  const patterns = [
    [new RegExp(`${YEAR}\\s*(?:–|&ndash;|&#8211;|-|/)\\s*${YEAR}`, 'g'), m => [m[1], m[2]].join() === [start, end].join()],
    [new RegExp(`from ${YEAR} to ${YEAR}`, 'g'), m => [m[1], m[2]].join() === [start, end].join()],
    [new RegExp(`(?:since|Play from|animation from) ${YEAR}`, 'g'), m => Number(m[1]) === start],
    [new RegExp(`data-year-output[^>]*>${YEAR}<`, 'g'), m => Number(m[1]) === end],
  ];
  for (const [path, html] of Object.entries(pages)) {
    // The social image's alt text transcribes the words baked into the image.
    const checked = html.replace(/<meta (?:property|name)="(?:og|twitter):image:alt"[^>]*>/g, '');
    const wrong = patterns.flatMap(([pattern, ok]) => [...checked.matchAll(pattern)].filter(m => !ok(m)).map(m => m[0]));
    expect(wrong, `${path} prints a range that disagrees with the dataset`).toEqual([]);
  }

  // And the labels are there to check, not silently missing.
  expect(home).toContain(`Play from ${start}`);
  expect(home).toContain(`Biggest movers since ${start}`);
  expect(home).toMatch(new RegExp(`complete ${start}(–|&ndash;)${end} record`));
  expect([...home.matchAll(new RegExp(`data-year-output[^>]*>${end}<`, 'g'))]).toHaveLength(5);
  expect(home).toContain(`${data.countries.length} countries and ${data.years.length} years`);
  expect(home).toContain(`"temporalCoverage":"${start}/${end}"`);
  expect(knowledgeAtlas).toContain(`${data.countries.length} countries`);
});
