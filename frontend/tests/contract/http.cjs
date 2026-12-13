const assert = require("node:assert/strict");
const {
  loadContract,
  operation,
  response,
  examples,
} = require("./openapi.cjs");

async function main() {
  assert.equal(
    process.env.API_CONTRACT_ISOLATED,
    "1",
    "Use the owned PostGIS runner infra/api_contract_test.py",
  );
  const base = process.env.API_CONTRACT_BASE_URL;
  assert.match(base || "", /^http:\/\/127\.0\.0\.1:\d+$/);
  const contract = await loadContract();
  async function call(method, path, body, headers = {}) {
    const result = await fetch(base + path, {
      method,
      body,
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
    });
    assert.equal(result.headers.get("set-cookie"), null);
    const actual = {
      status: result.status,
      headers: result.headers,
      text: await result.text(),
    };
    const parsed = response(
      contract,
      operation(contract.api, method, path),
      actual,
      method,
    );
    return { ...actual, body: parsed };
  }
  let id;
  for (const example of examples.cases) {
    const headers = example.writeHeader ? { "X-Geoatlas-Write": "1" } : {};
    if (example.body !== undefined)
      headers["Content-Type"] = "application/json";
    const target = example.path.replace("${id}", id);
    const actual = await call(
      example.method,
      target,
      example.body === undefined ? undefined : JSON.stringify(example.body),
      headers,
    );
    assert.equal(actual.status, example.status, example.name);
    if (example.code)
      assert.equal(actual.body.code, example.code, example.name);
    if (example.nonempty) {
      assert.ok(actual.body.length > 0, example.name);
      const layer = target.split("?")[0].split("/").pop();
      for (const feature of actual.body)
        contract.validate(
          contract.api.components.schemas[`${layer}Geometry`],
          JSON.parse(feature.geojson),
        );
    }
    if (example.distance)
      assert.ok(Math.abs(actual.body.totalDistance - example.distance) < 0.001);
    if (example.captureId) {
      assert.equal(actual.body.inserted, example.body.length);
      id = actual.body.points[0].id;
      assert.match(id, /^user:[0-9a-f-]{36}$/);
      assert.deepEqual(JSON.parse(actual.body.points[0].geojson).coordinates, [
        example.body[0].lng,
        example.body[0].lat,
      ]);
    }
    // Use actual HTTP bytes to prove both schema and status drift are detected.
    if (example.name === "read-points") {
      const op = structuredClone(operation(contract.api, "GET", target));
      delete op.responses["200"];
      assert.throws(
        () => response(contract, op, actual, "GET"),
        /Undocumented response status/,
      );
      op.responses["200"] = {
        description: "mutation",
        content: { "application/json": { schema: { type: "object" } } },
      };
      assert.throws(
        () => response(contract, op, actual, "GET"),
        /must be object/,
      );
    }
    console.log(`Contract HTTP: ${example.name} ${actual.status}`);
  }
  for (const layer of ["points", "roads", "polygons"]) {
    assert.equal((await call("HEAD", `/api/v1/osm/${layer}`)).status, 200);
  }
  assert.equal((await call("OPTIONS", "/api/v1/osm/points")).status, 200);
  for (const path of ["/login", "/logout", "/api/v1/session"]) {
    for (const method of ["GET", "POST"]) {
      const result = await fetch(base + path, { method, redirect: "manual" });
      assert.equal(result.status, 404, `${method} ${path}`);
      assert.equal(result.headers.get("set-cookie"), null);
    }
  }
  for (const origin of [
    "https://untrusted.invalid",
    "null",
    base.replace("127.0.0.1", "localhost"),
  ]) {
    const headers = {
      "Content-Type": "application/json",
      "X-Geoatlas-Write": "1",
      Origin: origin,
    };
    assert.equal(
      (await call("POST", "/api/v1/osm/points/add", "[]", headers)).status,
      403,
    );
    assert.equal(
      (await call("DELETE", `/api/v1/osm/points/${id}`, undefined, headers))
        .status,
      403,
    );
  }
  assert.equal((await call("DELETE", `/api/v1/osm/points/${id}`)).status, 403);
  const preflight = await call("OPTIONS", "/api/v1/osm/points", undefined, {
    Origin: "https://untrusted.invalid",
    "Access-Control-Request-Method": "GET",
  });
  assert.equal(preflight.status, 403);
  assert.equal(preflight.headers.get("access-control-allow-origin"), null);
  for (const suffix of ["", "/liveness", "/readiness"]) {
    const health = await call("GET", `/actuator/health${suffix}`, undefined, {
      Accept: "application/vnd.spring-boot.actuator.v3+json",
    });
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, { status: "UP" });
  }
  console.log(
    "Contract HTTP: local writes, removed routes, HEAD/OPTIONS, CORS, health and drift mutations passed",
  );
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
