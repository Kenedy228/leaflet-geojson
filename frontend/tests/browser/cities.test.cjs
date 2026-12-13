const test = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { randomUUID } = require("node:crypto");
const {
  baseURL,
  writeHeaders,
  openMap,
  drafts,
  activate,
  gate,
  layerURL,
  until,
} = require("./support.cjs");

const zones = {
  kazan: [49.06, 55.775, 49.155, 55.825],
  samara: [50.05, 53.175, 50.145, 53.225],
  saratov: [45.995, 51.505, 46.085, 51.555],
};
const layers = ["points", "roads", "polygons"];
const paths = (page, layer) =>
  page.locator(
    layer === "points"
      ? "[data-point-id]"
      : `[data-layer="${layer}"].leaflet-interactive`,
  );
const citySelect = (page) =>
  page.getByRole("combobox", { name: "Город", exact: true });

function withinCity(url, city) {
  const bbox = new URL(url).searchParams.get("bbox")?.split(",").map(Number);
  const [west, south, east, north] = zones[city];
  return (
    bbox?.length === 4 &&
    bbox[0] >= west &&
    bbox[1] >= south &&
    bbox[2] <= east &&
    bbox[3] <= north
  );
}

async function checkLayer(page, layer, city, response) {
  assert.equal(response.status(), 200);
  assert.equal(new URL(response.url()).searchParams.get("zoom"), "14");
  const [west, south, east, north] = zones[city];
  function checkGeometry(coords) {
    if (typeof coords[0] !== "number") {
      coords.forEach(checkGeometry);
      return;
    }
    const [lng, lat] = coords;
    assert.ok(
      lng >= west - 1e-8 &&
        lng <= east + 1e-8 &&
        lat >= south - 1e-8 &&
        lat <= north + 1e-8,
    );
  }
  const data = await response.json();
  assert.ok(data.length > 0);
  data.forEach((item) => checkGeometry(JSON.parse(item.geojson).coordinates));
  await paths(page, layer).first().waitFor();
}

let browser;
test.before(async () => {
  browser = await chromium.launch();
});
test.after(async () => {
  await browser?.close();
});

test("opens Kazan with all layers and switches the same map between three cities on a narrow screen", async (t) => {
  const { page } = await openMap(browser, t, {
    viewport: { width: 375, height: 812 },
    initialLayers: true,
  });
  const select = citySelect(page);
  assert.equal(await select.inputValue(), "kazan");
  for (const layer of layers) {
    assert.equal(await page.locator(`.${layer}-control`).isChecked(), true);
    await paths(page, layer).first().waitFor();
  }
  const map = await page.locator("#map").elementHandle();
  for (const city of ["samara", "saratov", "kazan"]) {
    const requests = layers.map((layer) =>
      page.waitForResponse(
        (response) =>
          layerURL(layer).test(response.url()) &&
          withinCity(response.url(), city),
      ),
    );
    await select.selectOption(city);
    for (const [index, layer] of layers.entries())
      await checkLayer(page, layer, city, await requests[index]);
    assert.equal(
      await map.evaluate(
        (element) => element === document.getElementById("map"),
      ),
      true,
    );
  }
  await page.locator(".roads-control").uncheck();
  await select.selectOption("samara");
  await paths(page, "points").first().waitFor();
  assert.equal(await page.locator(".roads-control").isChecked(), false);
  assert.equal(await paths(page, "roads").count(), 0);
  assert.equal(await page.locator(".polygons-control").isChecked(), true);
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
});

test(
  "rapid switches ignore a previous city's delayed geometry, errors and distance result",
  { timeout: 30000 },
  async (t) => {
    const { page } = await openMap(browser, t, { initialLayers: true });
    const delayedPoints = gate();
    const delayedRoads = gate();
    const delayedDistance = gate();
    for (const [layer, delayed] of [
      ["points", delayedPoints],
      ["roads", delayedRoads],
    ]) {
      await page.route(layerURL(layer), async (route) => {
        if (!withinCity(route.request().url(), "samara"))
          return route.continue();
        const response = await route.fetch();
        delayed.arrived();
        await delayed.wait;
        if (layer === "roads") {
          await route
            .fulfill({
              status: 500,
              json: { code: "internal_error", message: "Старая ошибка Самары" },
            })
            .catch(() => {});
        } else {
          const data = await response.json();
          data.forEach((item) => {
            item.name = "Запоздалый объект Самары";
          });
          await route.fulfill({ response, json: data }).catch(() => {});
        }
      });
    }
    await page.route("**/api/v1/osm/distances", async (route) => {
      const response = await route.fetch();
      delayedDistance.arrived();
      await delayedDistance.wait;
      await route.fulfill({ response }).catch(() => {});
    });
    try {
      await paths(page, "points").nth(1).waitFor();
      await page.locator(".points-distance-control").check();
      await activate(paths(page, "points").nth(0));
      await activate(paths(page, "points").nth(1));
      const select = citySelect(page);
      await select.evaluate((element) =>
        element.dispatchEvent(new Event("change", { bubbles: true })),
      );
      assert.equal(
        await page.locator(".points-distance-selected-list li").count(),
        2,
      );
      await page.getByRole("button", { name: "Рассчитать" }).click();
      await delayedDistance.arrival;
      await select.selectOption("samara");
      await Promise.all([delayedPoints.arrival, delayedRoads.arrival]);
      await select.selectOption("kazan");
      const response = page.waitForResponse(
        (r) =>
          layerURL("points").test(r.url()) && withinCity(r.url(), "saratov"),
      );
      await select.selectOption("saratov");
      await checkLayer(page, "points", "saratov", await response);
      delayedPoints.release();
      delayedRoads.release();
      delayedDistance.release();
      await page.waitForLoadState("networkidle");
      assert.equal(await select.inputValue(), "saratov");
      assert.equal(
        await page.locator('[aria-label="Запоздалый объект Самары"]').count(),
        0,
      );
      assert.equal(await page.getByText("Старая ошибка Самары").count(), 0);
      assert.equal(
        await page.locator(".points-distance-control").isChecked(),
        false,
      );
      assert.equal(
        await page
          .locator(".points-distance-selected-list li, [data-distance-line]")
          .count(),
        0,
      );
      assert.equal(
        (await page.locator(".distance-status").textContent()).trim(),
        "",
      );
      await page.unroute("**/api/v1/osm/distances");
      await page.locator(".points-distance-control").check();
      await activate(paths(page, "points").nth(0));
      await activate(paths(page, "points").nth(1));
      await page.getByRole("button", { name: "Рассчитать" }).click();
      await page.locator("[data-distance-line]").waitFor();
      await select.selectOption("kazan");
      await page.locator("[data-distance-line]").waitFor({ state: "detached" });
      assert.equal(
        (await page.locator(".distance-status").textContent()).trim(),
        "",
      );
    } finally {
      delayedPoints.release();
      delayedRoads.release();
      delayedDistance.release();
    }
  },
);

test(
  "local workflow switches three cities and layers, creates and saves two points, reloads, measures and deletes",
  { timeout: 30000 },
  async (t) => {
    const { page, context } = await openMap(browser, t, {
      initialLayers: true,
    });
    const select = citySelect(page);
    await drafts(page, ["Черновик для отмены перехода"]);
    page.once("dialog", (dialog) => void dialog.dismiss());
    await select.selectOption("samara");
    assert.equal(await select.inputValue(), "kazan");
    assert.equal(
      await page.locator(".change-add-point-name input").inputValue(),
      "Черновик для отмены перехода",
    );
    assert.equal(
      await page.locator(".add-point-control input").isChecked(),
      true,
    );
    page.once("dialog", (dialog) => void dialog.accept());
    await select.selectOption("samara");
    await until(() => page.locator(".change-add-point-name").count(), 0);
    assert.equal(
      await page.locator(".add-point-control input").isChecked(),
      false,
    );
    for (const layer of layers) {
      await page.locator(`.${layer}-control`).uncheck();
      await paths(page, layer).first().waitFor({ state: "detached" });
    }
    await page.locator(".add-point-control input").check();
    assert.equal(await page.getByLabel("Широта").inputValue(), "53.1975");
    assert.equal(await page.getByLabel("Долгота").inputValue(), "50.0940");
    await page.getByLabel("Долгота").fill("49.1055");
    await page.getByRole("button", { name: "Добавить по координатам" }).click();
    await page
      .getByText("Точка должна находиться в границах выбранного города.")
      .waitFor();
    assert.equal(await page.locator(".change-add-point-name").count(), 0);
    await page.getByLabel("Долгота").fill("50.0940");
    await page.getByRole("button", { name: "Добавить по координатам" }).click();
    await page
      .locator(".change-add-point-name input")
      .fill(`GIS-05 ${randomUUID()}`);
    const map = page.locator("#map");
    const box = await map.boundingBox();
    assert.ok(box);
    await map.click({ position: { x: box.width * 0.7, y: box.height * 0.65 } });
    await until(() => page.locator(".change-add-point-name input").count(), 2);
    await page
      .locator(".change-add-point-name input")
      .last()
      .fill(`GIS-06 click ${randomUUID()}`);
    await page.locator(".points-control").check();
    const saving = gate();
    const deleting = gate();
    let ids = [];
    try {
      await page.route("**/api/v1/osm/points/add", async (route) => {
        saving.arrived();
        await saving.wait;
        await route.continue();
      });
      const saved = page.waitForResponse(
        (r) => r.url().endsWith("/points/add") && r.status() === 201,
      );
      await page.getByRole("button", { name: "Сохранить точки (2)" }).click();
      await saving.arrival;
      assert.equal(await select.isDisabled(), true);
      saving.release();
      const result = await (await saved).json();
      assert.equal(result.inserted, 2);
      ids = result.points.map((point) => point.id);
      const [id, otherId] = ids;
      const marker = page.locator(`[data-point-id="${id}"]`);
      await marker.waitFor();
      await select.selectOption("saratov");
      await marker.waitFor({ state: "detached" });
      await select.selectOption("samara");
      await marker.waitFor();
      await page.reload();
      assert.equal(await select.inputValue(), "kazan");
      await select.selectOption("samara");
      await marker.waitFor();
      const other = page.locator(`[data-point-id="${otherId}"]`);
      await other.waitFor();
      await page.locator(".points-distance-control").check();
      await activate(marker);
      await activate(other);
      const measured = page.waitForResponse(
        (r) => r.url().endsWith("/distances") && r.status() === 200,
      );
      await page.getByRole("button", { name: "Рассчитать" }).click();
      assert.ok((await (await measured).json()).totalDistance > 0);
      await page.locator("[data-distance-line]").waitFor();
      await page.locator(".points-distance-control").uncheck();
      await activate(marker);
      await page.route(
        `**/api/v1/osm/points/${encodeURIComponent(id)}`,
        async (route) => {
          deleting.arrived();
          await deleting.wait;
          await route.continue();
        },
      );
      await page.getByRole("button", { name: "Удалить точку" }).click();
      await deleting.arrival;
      assert.equal(await select.isDisabled(), true);
      deleting.release();
      await marker.waitFor({ state: "detached" });
      await until(() => select.isEnabled(), true);
      ids = [otherId];
      const stored = await (
        await context.request.get(`${baseURL}/api/v1/osm/points`)
      ).json();
      assert.equal(
        stored.some((point) => point.id === id),
        false,
      );
    } finally {
      saving.release();
      deleting.release();
      for (const id of ids) {
        await context.request.delete(`${baseURL}/api/v1/osm/points/${id}`, {
          headers: writeHeaders,
        });
      }
    }
  },
);
