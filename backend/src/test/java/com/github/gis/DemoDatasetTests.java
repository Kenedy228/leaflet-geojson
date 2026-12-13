package com.github.gis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;

@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = {
      "EDITING_ENABLED=true",
      "EDITOR_USERNAME=editor",
      "EDITOR_PASSWORD=test-editor-password-only"
    })
class DemoDatasetTests {
  @Autowired private JdbcTemplate jdbc;
  private TestRestTemplate client;
  @LocalServerPort private int port;
  private final String userName = "demo-invariant-test-" + UUID.randomUUID();
  private static final long FOREIGN_ID = 9007199254741234L;
  private static final long LEGACY_DEMO_ID = 2469931302L;
  private static final long KAZAN_MUSEUM_ID = 1348003477L;
  private static final List<DemoLayer> LAYERS =
      List.of(
          new DemoLayer("points", "planet_osm_point", 80),
          new DemoLayer("roads", "planet_osm_roads", 55),
          new DemoLayer("polygons", "planet_osm_polygon", 20));
  private static final List<DemoArea> AREAS =
      List.of(
          new DemoArea(49.060, 55.775, 49.155, 55.825, 49.1055, 55.8000),
          new DemoArea(50.050, 53.175, 50.145, 53.225, 50.0940, 53.1975),
          new DemoArea(45.995, 51.505, 46.085, 51.555, 46.0365, 51.5285));

  @BeforeEach
  void loginEditor() {
    client = EditorHttpClient.login(port);
  }

  @AfterEach
  void cleanOnlyTestData() {
    for (String table : List.of("planet_osm_point", "planet_osm_roads", "planet_osm_polygon")) {
      jdbc.update("DELETE FROM public." + table + " WHERE tags ? 'leaflet:demo'");
    }
    jdbc.update(
        "DELETE FROM public.planet_osm_point WHERE osm_id = ? AND name = ?", FOREIGN_ID, userName);
    jdbc.update("DELETE FROM app.user_points WHERE name = ?", userName);
  }

  @Test
  void repeatedSeedResetsReferenceDataWithoutDuplicatingOrChangingUserPoints() throws IOException {
    var created =
        client.postForEntity(
            "/api/v1/osm/points/add",
            List.of(Map.of("name", userName, "lat", 52.339203, "lng", 35.350871)),
            JsonNode.class);
    String userId = created.getBody().path("points").get(0).path("id").asText();
    jdbc.update(
        "INSERT INTO public.planet_osm_point(osm_id,name,tags,way) VALUES (?, 'ВТБ', "
            + "hstore('leaflet:demo','osm-zheleznogorsk-2026-11-01'), "
            + "ST_Transform(ST_SetSRID(ST_MakePoint(35.3537589,52.3392233),4326),3857))",
        LEGACY_DEMO_ID);
    seed();
    jdbc.update(
        "UPDATE public.planet_osm_point SET name = 'Edited demo' WHERE osm_id = ?",
        KAZAN_MUSEUM_ID);
    seed();
    assertThat(count("planet_osm_point")).isEqualTo(240);
    assertThat(count("planet_osm_roads")).isEqualTo(165);
    assertThat(count("planet_osm_polygon")).isEqualTo(60);
    assertThat(
            jdbc.queryForObject(
                "SELECT count(*) FROM public.planet_osm_point WHERE osm_id = ?",
                Long.class,
                LEGACY_DEMO_ID))
        .isZero();
    assertThat(
            jdbc.queryForObject(
                "SELECT name FROM public.planet_osm_point WHERE osm_id = ?",
                String.class,
                KAZAN_MUSEUM_ID))
        .isEqualTo("Национальный музей Республики Татарстан");
    var saved =
        jdbc.queryForMap(
            "SELECT 'user:' || id::text AS id, ST_X(geom) AS lng, ST_Y(geom) AS lat "
                + "FROM app.user_points WHERE name = ?",
            userName);
    assertThat(saved.get("id")).isEqualTo(userId);
    assertThat(saved.get("lng")).isEqualTo(35.350871);
    assertThat(saved.get("lat")).isEqualTo(52.339203);
  }

  @Test
  void seedRefusesForeignImportWithoutDeletingTheExistingDataset() throws IOException {
    seed();
    jdbc.update(
        "INSERT INTO public.planet_osm_point(osm_id,name,way) VALUES (?, ?, "
            + "ST_Transform(ST_SetSRID(ST_MakePoint(35,52),4326),3857))",
        FOREIGN_ID,
        userName);
    assertThatThrownBy(this::seed).isInstanceOf(DataAccessException.class);
    assertThat(count("planet_osm_point")).isEqualTo(241);
    assertThat(
            jdbc.queryForObject(
                "SELECT name FROM public.planet_osm_point WHERE osm_id = ?",
                String.class,
                FOREIGN_ID))
        .isEqualTo(userName);
    assertThat(count("planet_osm_roads")).isEqualTo(165);
    assertThat(count("planet_osm_polygon")).isEqualTo(60);
  }

  @Test
  void seededLayersAreReadableAsWgs84GeoJson() throws IOException {
    seed();
    var mapper = new ObjectMapper();
    for (var layer : LAYERS) {
      var endpoint = layer.endpoint();
      var table = layer.table();
      assertThat(
              jdbc.queryForObject(
                  "SELECT count(*) FROM public."
                      + table
                      + " WHERE NOT ST_IsValid(way) OR ST_IsEmpty(way) OR ST_SRID(way) <> 3857 OR ST_NPoints(way)>400",
                  Long.class))
          .isZero();
      assertThat(
              jdbc.queryForObject("SELECT count(DISTINCT osm_id) FROM public." + table, Long.class))
          .isEqualTo((long) layer.count() * AREAS.size());
      assertThat(
              jdbc.queryForObject(
                  "SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND indexname=?",
                  String.class,
                  table + "_way_idx"))
          .contains("USING gist (way)");
      for (var area : AREAS) {
        assertThat(
                jdbc.queryForObject(
                    "SELECT sum(ST_NPoints(way)) FROM public."
                        + table
                        + " WHERE way && ST_Transform(ST_MakeEnvelope(?,?,?,?,4326),3857)",
                    Long.class,
                    area.west(),
                    area.south(),
                    area.east(),
                    area.north()))
            .isBetween(1L, 12000L);
        for (int zoom : List.of(10, 14, 19)) {
          var data = readLayer(endpoint, area, zoom);
          assertThat(data.size())
              .as("%s in %s at zoom %s", endpoint, area, zoom)
              .isEqualTo(layer.count());
          for (var row : data) {
            var geometry = mapper.readTree(row.path("geojson").asText());
            assertCoordinates(geometry.path("coordinates"), area);
          }
        }
        assertThat(readLayer(endpoint, area.initialView(), 14).isEmpty()).isFalse();
        var edge = area.westernEdge();
        for (var row : readLayer(endpoint, edge, 16)) {
          assertCoordinates(
              mapper.readTree(row.path("geojson").asText()).path("coordinates"), edge);
        }
      }
    }
  }

  private JsonNode readLayer(String layer, DemoArea area, int zoom) {
    var response =
        client.getForEntity(
            "/api/v1/osm/" + layer + "?bbox=" + area.bbox() + "&zoom=" + zoom, JsonNode.class);
    assertThat(response.getStatusCode().value())
        .as("%s in %s at zoom %s", layer, area, zoom)
        .isEqualTo(200);
    assertThat(response.getBody().isArray()).isTrue();
    return response.getBody();
  }

  private static void assertCoordinates(JsonNode coordinates, DemoArea area) {
    assertThat(coordinates.isArray() && !coordinates.isEmpty()).isTrue();
    if (coordinates.get(0).isNumber()) {
      assertThat(coordinates.size()).isEqualTo(2);
      assertThat(coordinates.get(0).asDouble()).isBetween(area.west() - 1e-8, area.east() + 1e-8);
      assertThat(coordinates.get(1).asDouble()).isBetween(area.south() - 1e-8, area.north() + 1e-8);
    } else {
      coordinates.forEach(child -> assertCoordinates(child, area));
    }
  }

  private record DemoLayer(String endpoint, String table, int count) {}

  private record DemoArea(
      double west, double south, double east, double north, double lng, double lat) {
    String bbox() {
      return west + "," + south + "," + east + "," + north;
    }

    DemoArea initialView() {
      return new DemoArea(lng - .014, lat - .007, lng + .014, lat + .007, lng, lat);
    }

    DemoArea westernEdge() {
      return new DemoArea(west - .012, south, west + .012, north, lng, lat);
    }
  }

  @Test
  void disabledDemoSeedLeavesRealImportsUntouched() throws IOException {
    jdbc.update(
        "INSERT INTO public.planet_osm_point(osm_id,name,way) VALUES (?, ?, "
            + "ST_Transform(ST_SetSRID(ST_MakePoint(35,52),4326),3857))",
        FOREIGN_ID,
        userName);
    jdbc.execute(seedSql().replace("${demo_data_enabled}", "false"));
    assertThat(count("planet_osm_point")).isEqualTo(1);
    assertThat(
            jdbc.queryForObject(
                "SELECT name FROM public.planet_osm_point WHERE osm_id = ?",
                String.class,
                FOREIGN_ID))
        .isEqualTo(userName);
    assertThat(count("planet_osm_roads")).isZero();
    assertThat(count("planet_osm_polygon")).isZero();
  }

  @Test
  void referenceSchemaRejectsWrongProjectionAndGeometryKind() {
    assertThatThrownBy(
            () ->
                jdbc.update(
                    "INSERT INTO public.planet_osm_point(osm_id,way) "
                        + "VALUES (?,ST_SetSRID(ST_MakePoint(35,52),4326))",
                    FOREIGN_ID))
        .isInstanceOf(DataAccessException.class);
    assertThatThrownBy(
            () ->
                jdbc.update(
                    "INSERT INTO public.planet_osm_roads(osm_id,way) "
                        + "VALUES (?,ST_SetSRID(ST_MakePoint(35,52),3857))",
                    FOREIGN_ID))
        .isInstanceOf(DataAccessException.class);
    assertThatThrownBy(
            () ->
                jdbc.update(
                    "INSERT INTO public.planet_osm_polygon(osm_id,way) "
                        + "VALUES (?,ST_SetSRID(ST_MakePoint(35,52),3857))",
                    FOREIGN_ID))
        .isInstanceOf(DataAccessException.class);
  }

  private void seed() throws IOException {
    jdbc.execute(seedSql().replace("${demo_data_enabled}", "true"));
  }

  private String seedSql() throws IOException {
    return new ClassPathResource("db/demo/R__reference_dataset.sql")
        .getContentAsString(StandardCharsets.UTF_8);
  }

  private long count(String table) {
    return jdbc.queryForObject("SELECT count(*) FROM public." + table, Long.class);
  }
}
