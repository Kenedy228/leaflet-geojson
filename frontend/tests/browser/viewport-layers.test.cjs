const test = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const {
  openMap,
  layerURL,
  until,
  assertEventually,
  points,
  drafts,
  activate,
  gate,
} = require("./support.cjs");

let browser;
test.before(async () => {
  browser = await chromium.launch({ headless: true });
});
test.after(async () => {
  await browser?.close();
});

function spatialQuery(request) {
  const url = new URL(request.url());
  assert.deepEqual([...url.searchParams.keys()].sort(), ["bbox", "zoom"]);
  const bbox = url.searchParams.get("bbox").split(",").map(Number);
  const zoom = Number(url.searchParams.get("zoom"));
  assert.equal(bbox.length, 4);
  assert.ok(bbox.every(Number.isFinite));
  assert.ok(bbox[0] >= -180 && bbox[0] <= 180);
  assert.ok(bbox[2] >= -180 && bbox[2] <= 180 && bbox[0] !== bbox[2]);
  assert.ok(bbox[1] >= -90 && bbox[3] <= 90 && bbox[1] < bbox[3]);
  assert.ok(Number.isInteger(zoom) && zoom >= 0 && zoom <= 22);
  return { bbox, zoom };
}

function nextLayerRequest(page, layer) {
  return page.waitForRequest(
    (request) =>
      request.method() === "GET" && layerURL(layer).test(request.url()),
  );
}

async function panRight(page) {
  await page.locator("#map").focus();
  await page.keyboard.press("ArrowRight");
}

function paths(page, layer) {
  return page.locator(
    layer === "points"
      ? "[data-point-id]"
      : `[data-layer="${layer}"].leaflet-interactive`,
  );
}

test("the map fills the desktop viewport and reloads its bounds after resizing to mobile", async (t) => {
  const { page } = await openMap(browser, t, {
    viewport: { width: 1200, height: 500 },
  });
  const map = page.locator("#map");
  const sidebar = await page.locator("#controls").boundingBox();
  assert.ok(sidebar);
  assert.equal(sidebar.y, 0);
  assert.equal(sidebar.height, 500);
  assert.deepEqual(await map.boundingBox(), {
    x: sidebar.width,
    y: 0,
    width: 1200 - sidebar.width,
    height: 500,
  });

  const initialRequest = nextLayerRequest(page, "points");
  await page.locator(".points-control").check();
  const initial = spatialQuery(await initialRequest);
  await paths(page, "points").first().waitFor();

  const resizedRequest = nextLayerRequest(page, "points");
  await page.setViewportSize({ width: 375, height: 812 });
  const resized = spatialQuery(await resizedRequest);
  const box = await map.boundingBox();
  assert.ok(box);
  assert.equal(box.x, 0);
  assert.equal(box.y, 0);
  assert.equal(box.width, 375);
  assert.ok(box.height < 812);
  assert.equal((await page.locator("#controls").boundingBox()).y, box.height);
  assert.equal(resized.zoom, initial.zoom);
  const mapWidth = await map.evaluate((element) => element.clientWidth);
  const expectedWidth = (mapWidth * 360) / (256 * 2 ** resized.zoom);
  assert.ok(Math.abs(resized.bbox[2] - resized.bbox[0] - expectedWidth) < 1e-6);
});

for (const layer of ["points", "roads", "polygons"]) {
  test(`${layer}: real keyboard pan and zoom send the displayed viewport and zoom`, async (t) => {
    const { page } = await openMap(browser, t);
    const initialRequest = nextLayerRequest(page, layer);
    await page.locator(`.${layer}-control`).check();
    const initial = spatialQuery(await initialRequest);
    await paths(page, layer).first().waitFor();
    const mapWidth = await page
      .locator("#map")
      .evaluate((map) => map.clientWidth);
    // Web Mercator spans 360 longitude degrees over 256 * 2^zoom CSS pixels.
    const expectedWidth = Math.min(
      49.155 - 49.06,
      (mapWidth * 360) / (256 * 2 ** initial.zoom),
    );
    assert.ok(
      Math.abs(initial.bbox[2] - initial.bbox[0] - expectedWidth) < 1e-6,
    );
    assert.ok(initial.bbox[0] < 49.1055 && initial.bbox[2] > 49.1055);
    assert.ok(initial.bbox[1] < 55.8 && initial.bbox[3] > 55.8);

    const pannedRequest = nextLayerRequest(page, layer);
    await panRight(page);
    const panned = spatialQuery(await pannedRequest);
    assert.equal(panned.zoom, initial.zoom);
    assert.ok(panned.bbox[0] > initial.bbox[0]);
    assert.ok(panned.bbox[2] > initial.bbox[2]);
    assert.ok(panned.bbox[2] - panned.bbox[0] <= expectedWidth + 1e-6);
    await paths(page, layer).first().waitFor();

    const zoomedRequest = nextLayerRequest(page, layer);
    await page.locator(".leaflet-control-zoom-in").click();
    const zoomed = spatialQuery(await zoomedRequest);
    assert.equal(zoomed.zoom, panned.zoom + 1);
    assert.ok(
      Math.abs(
        zoomed.bbox[2] -
          zoomed.bbox[0] -
          (mapWidth * 360) / (256 * 2 ** zoomed.zoom),
      ) < 1e-6,
    );
    assert.ok(zoomed.bbox[1] > panned.bbox[1]);
    assert.ok(zoomed.bbox[3] < panned.bbox[3]);
    await paths(page, layer).first().waitFor();
  });

  test(`${layer}: an older viewport response arriving last cannot replace the current geometry`, async (t) => {
    const { page } = await openMap(browser, t);
    await page.locator(`.${layer}-control`).check();
    await paths(page, layer).first().waitFor();
    const delayed = gate();
    let calls = 0;
    const requested = [];
    await page.route(layerURL(layer), async (route) => {
      const call = ++calls;
      requested.push(spatialQuery(route.request()));
      const response = await route.fetch();
      const data = await response.json();
      data.forEach((item) => {
        item.name = call === 1 ? "Старый вид карты" : "Текущий вид карты";
      });
      if (call === 1) {
        delayed.arrived();
        await delayed.wait;
      }
      await route.fulfill({ response, json: data }).catch(() => {});
    });
    try {
      await panRight(page);
      await delayed.arrival;
      assert.equal(await paths(page, layer).count(), 0);
      await panRight(page);
      await paths(page, layer).first().waitFor();
      delayed.release();
      await page.waitForLoadState("networkidle");
      assert.ok(requested.length >= 2);
      assert.ok(requested[1].bbox[0] > requested[0].bbox[0]);
      await activate(paths(page, layer).first());
      await assertEventually(async () => {
        const popup = await page
          .locator(".leaflet-popup-content")
          .last()
          .textContent();
        assert.match(popup, /Текущий вид карты/);
        assert.doesNotMatch(popup, /Старый вид карты/);
      });
    } finally {
      delayed.release();
    }
  });

  test(`${layer}: HTTP 413 explains the spatial limit and zooming retries the selected layer`, async (t) => {
    const { page } = await openMap(browser, t);
    await page.route(layerURL(layer), (route) =>
      route.fulfill({
        status: 413,
        json: {
          code: "spatial_limit_exceeded",
          message: "Слишком много объектов. Увеличьте масштаб карты.",
        },
      }),
    );
    const failedRequest = nextLayerRequest(page, layer);
    await page.locator(`.${layer}-control`).check();
    const failed = spatialQuery(await failedRequest);
    const status = page.locator(`.layer-status[data-layer="${layer}"]`);
    await assertEventually(async () =>
      assert.match(await status.textContent(), /Увеличьте масштаб карты/),
    );
    assert.equal(await paths(page, layer).count(), 0);
    assert.equal(await page.locator(`.${layer}-control`).isChecked(), true);
    await page.unroute(layerURL(layer));
    const retriedRequest = nextLayerRequest(page, layer);
    await page.locator(".leaflet-control-zoom-in").click();
    const retried = spatialQuery(await retriedRequest);
    assert.equal(retried.zoom, failed.zoom + 1);
    assert.ok(
      retried.bbox[2] - retried.bbox[0] < failed.bbox[2] - failed.bbox[0],
    );
    await paths(page, layer).first().waitFor();
    await assertEventually(async () =>
      assert.doesNotMatch(await status.textContent(), /Слишком много объектов/),
    );
  });
}

test("viewport reload keeps unsaved drafts and the calculated ordered selection snapshot", async (t) => {
  const { page } = await openMap(browser, t);
  await points(page);
  await drafts(page, ["Черновик при перемещении карты"]);
  await page.locator(".points-distance-control").check();
  for (let i = 0; i < 2; i++)
    await activate(page.locator('[data-point-id^="osm:"]').nth(i));
  const selected = await page
    .locator(".points-distance-selected-list li")
    .allTextContents();
  await page.locator(".points-distance-calculate-control").click();
  await until(() => page.locator("[data-distance-line]").count(), 1);
  const refresh = nextLayerRequest(page, "points");
  await panRight(page);
  await refresh;
  await paths(page, "points").first().waitFor();
  assert.deepEqual(
    await page.locator(".points-distance-selected-list li").allTextContents(),
    selected,
  );
  assert.equal(
    await page.locator(".change-add-point-name input").inputValue(),
    "Черновик при перемещении карты",
  );
  assert.equal(
    await page.locator("[data-draft-id].leaflet-interactive").count(),
    1,
  );
  assert.equal(await page.locator("[data-distance-line]").count(), 1);
});

test("leaving the active city clears its layers and sends no request for an empty intersection", async (t) => {
  const { page } = await openMap(browser, t);
  await points(page);
  const requests = [];
  page.on("request", (request) => {
    if (layerURL("points").test(request.url()))
      requests.push(spatialQuery(request));
  });
  await page.locator("#map").focus();
  for (let step = 0; step < 7; step++) {
    await page.keyboard.press("Shift+ArrowRight");
    await page.locator("#map .leaflet-pan-anim").waitFor({ state: "detached" });
  }
  await until(() => paths(page, "points").count(), 0);
  await page
    .locator('.layer-status[data-layer="points"] p')
    .waitFor({ state: "hidden" });
  assert.ok(
    requests.every(({ bbox }) => bbox[0] >= 49.06 && bbox[2] <= 49.155),
  );
  const noRequest = assert.rejects(
    page.waitForRequest((request) => layerURL("points").test(request.url()), {
      timeout: 850,
    }),
    /Timeout/,
  );
  await page.keyboard.press("Shift+ArrowRight");
  await noRequest;
  assert.equal(await page.locator(".points-control").isChecked(), true);
});
