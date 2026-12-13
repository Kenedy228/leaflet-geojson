<script lang="ts">
  import { onMount } from "svelte";
  import { AppModel } from "./lib/model.svelte";
  import { cities, isCityId } from "./lib/cities";
  import LeafletMap from "./lib/LeafletMap.svelte";
  import LayerControls from "./lib/LayerControls.svelte";
  import DraftEditor from "./lib/DraftEditor.svelte";
  import DistancePanel from "./lib/DistancePanel.svelte";
  const model = new AppModel();
  function selectCity(event: Event & { currentTarget: HTMLSelectElement }) {
    const select = event.currentTarget;
    if (
      isCityId(select.value) &&
      select.value !== model.cityId &&
      model.canSwitchCity
    ) {
      const discard =
        !model.drafts.length ||
        window.confirm("Перейти в другой город без сохранения черновиков?");
      model.switchCity(select.value, discard);
    }
    select.value = model.cityId;
  }
  onMount(() => () => model.destroy());
</script>

<svelte:head
  ><title>Геоатлас — интерактивная карта</title><meta
    name="description"
    content="Учебная GIS-карта: точки, дороги, полигоны и геодезические расстояния."
  /></svelte:head
>
<a class="skip-link" href="#controls">Перейти к управлению картой</a>
<header class="app-header">
  <div class="brand">
    <span class="brand-mark" aria-hidden="true">◈</span>
    <div>
      <h1>Геоатлас</h1>
      <p>Точки. Территории. Расстояния.</p>
    </div>
  </div>
  <span class="project-label">Учебная GIS · OpenStreetMap</span>
</header>
<main>
  <aside id="controls" tabindex="-1" aria-label="Управление картой">
    <section>
      <label for="city-select">Город</label>
      <select
        id="city-select"
        value={model.cityId}
        disabled={!model.canSwitchCity}
        onchange={selectCity}
      >
        {#each Object.entries(cities) as [id, city] (id)}
          <option value={id}>{city.name}</option>
        {/each}
      </select>
    </section>
    <LayerControls {model} />
    <DistancePanel {model} />
    <DraftEditor {model} />
    <section aria-labelledby="delete-heading">
      <h2 id="delete-heading">Выбранная точка</h2>
      <p>
        {model.deleteTarget
          ? model.deleteTarget.name
          : "Нажмите на пользовательскую точку вне режима расчёта."}
      </p>
      <button
        class="delete-points-control danger"
        type="button"
        disabled={!model.deleteTarget || model.deletePending}
        onclick={() => void model.deleteSelected()}>Удалить точку</button
      >
      <p class="delete-status" role="status">{model.deleteStatus}</p>
    </section>
    <footer>Учебный проект · Данные © OpenStreetMap contributors</footer>
  </aside>
  <section class="map-panel" aria-label="Интерактивная карта">
    <div class="map-caption">
      <span class="status-dot" aria-hidden="true"></span><span
        >Исследуйте карту</span
      ><span class="map-coordinate">WGS84 / EPSG:4326</span>
    </div>
    <LeafletMap {model} />
    <p class="map-hint">
      {model.addMode
        ? "Нажмите на карту, чтобы добавить черновик."
        : model.distanceMode
          ? "Нажимайте на точки в порядке расчёта."
          : model.layers.points.visible ||
              model.layers.roads.visible ||
              model.layers.polygons.visible
            ? "Перемещайте и масштабируйте карту выбранного города."
            : "Включите слои в панели, чтобы увидеть геоданные."}
    </p>
  </section>
</main>

<style>
  .skip-link {
    position: absolute;
    top: -100px;
    left: 12px;
    background: white;
    padding: 12px;
    z-index: 2000;
  }
  .skip-link:focus {
    top: 12px;
  }
  main {
    display: grid;
    grid-template-columns: 330px minmax(0, 1fr);
    height: calc(100dvh - 94px);
    min-height: 560px;
  }
  aside {
    overflow: auto;
    background: #fff;
    border-right: 1px solid #d6e0d9;
    padding: 0 22px 24px;
    min-width: 0;
  }
  aside :global(section) {
    padding: 23px 0;
    border-bottom: 1px solid #e4ebe6;
  }
  footer {
    font-size: 10px;
    color: #526b5c;
    padding: 25px 0;
  }
  .map-panel {
    position: relative;
    min-width: 0;
    display: flex;
    flex-direction: column;
    padding: 18px;
    gap: 0;
  }
  .map-caption {
    background: #fff;
    border: 1px solid #d4dfd7;
    border-bottom: 0;
    border-radius: 10px 10px 0 0;
    padding: 12px 16px;
    font-size: 12px;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .map-coordinate {
    margin-left: auto;
    color: #536d60;
    font-size: 10px;
  }
  .status-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #36966a;
  }
  .map-panel :global(#map) {
    flex: 1;
    min-height: 360px;
    width: 100%;
    border: 1px solid #cfdbd3;
    z-index: 0;
  }
  .map-hint {
    margin: 0;
    background: #fff;
    padding: 10px 14px;
    border: 1px solid #d4dfd7;
    border-top: 0;
    border-radius: 0 0 10px 10px;
    font-size: 11px;
    color: #536d60;
  }
  @media (max-width: 720px) {
    .app-header {
      padding: 14px 18px;
      height: 80px;
    }
    .project-label {
      display: none;
    }
    main {
      display: flex;
      flex-direction: column;
      height: auto;
      min-height: 0;
    }
    aside {
      order: 2;
      overflow: visible;
      border-right: 0;
      padding: 0 18px 20px;
    }
    .map-panel {
      order: 1;
      height: 470px;
      padding: 12px;
    }
    .map-panel :global(#map) {
      min-height: 320px;
    }
    .map-coordinate {
      font-size: 9px;
    }
    .map-caption {
      padding: 10px;
    }
    .brand h1 {
      font-size: 21px;
    }
  }
</style>
