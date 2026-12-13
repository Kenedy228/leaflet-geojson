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
  </aside>
  <section class="map-panel" aria-label="Интерактивная карта">
    <LeafletMap {model} />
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
    grid-template-rows: minmax(0, 1fr);
    height: 100dvh;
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
  .map-panel {
    min-width: 0;
  }
  @media (max-width: 720px) {
    main {
      display: flex;
      flex-direction: column;
      height: auto;
    }
    aside {
      order: 2;
      overflow: visible;
      border-right: 0;
      padding: 0 18px 20px;
    }
    .map-panel {
      order: 1;
      height: min(470px, 75dvh);
    }
  }
</style>
