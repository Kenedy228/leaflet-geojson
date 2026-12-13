import { Api, ApiError, coordinate } from "./api";
import { cities, cityViewports, defaultCity, type CityId } from "./cities";
import type {
  DistanceResult,
  Draft,
  GeoItem,
  LayerName,
  Session,
  Viewport,
} from "./types";
interface LayerState {
  visible: boolean;
  loading: boolean;
  error: string;
  data: GeoItem[];
}
const layer = (): LayerState => ({
  visible: true,
  loading: false,
  error: "",
  data: [],
});
const readonly = (): Session => ({
  editing_enabled: false,
  can_edit: false,
  csrf_header: "X-CSRF-TOKEN",
  csrf_token: "",
});
const message = (error: unknown) =>
  error instanceof Error ? error.message : "Не удалось выполнить запрос.";
export class AppModel {
  layers = $state<Record<LayerName, LayerState>>({
    points: layer(),
    roads: layer(),
    polygons: layer(),
  });
  access = $state<Session>(readonly());
  accessError = $state("");
  accessPending = $state(false);
  logoutFailed = $state(false);
  drafts = $state<Draft[]>([]);
  addMode = $state(false);
  distanceMode = $state(false);
  selected = $state<GeoItem[]>([]);
  deleteTarget = $state<GeoItem | null>(null);
  distance = $state<DistanceResult | null>(null);
  distancePending = $state(false);
  distanceError = $state("");
  savePending = $state(false);
  savingIds = $state<string[]>([]);
  saveStatus = $state("");
  deletePending = $state(false);
  deleteStatus = $state("");
  private pendingWrites = $state(0);
  private confirmed = $state<GeoItem[]>([]);
  private deleted = $state<string[]>([]);
  cityId = $state<CityId>(defaultCity);
  viewport = $state.raw<Viewport | null>(null);
  private queryViewports = $derived(
    this.viewport ? cityViewports(this.viewport, this.city) : [],
  );
  private viewportTimer: ReturnType<typeof setTimeout> | undefined;
  private sequence = 0;
  private alive = true;
  private lifecycle = new AbortController();
  private requests: Partial<Record<LayerName, AbortController>> = {};
  private versions: Record<LayerName, number> = {
    points: 0,
    roads: 0,
    polygons: 0,
  };
  private distanceRequest: AbortController | undefined;
  private distanceVersion = 0;
  private sessionVersion = 0;
  private editorVersion = 0;
  private checkingSession = false;
  constructor(private api = new Api()) {}
  get city() {
    return cities[this.cityId];
  }
  get canSwitchCity() {
    return this.pendingWrites === 0;
  }
  switchCity(id: CityId, discardDrafts: boolean) {
    if (
      id === this.cityId ||
      !this.canSwitchCity ||
      (this.drafts.length && !discardDrafts)
    )
      return;
    this.setViewport(null);
    this.clearEditorState();
    this.setDistanceMode(false);
    this.cityId = id;
  }
  get canEdit() {
    return this.access.can_edit && !this.accessPending && !this.logoutFailed;
  }
  private clearEditorState() {
    this.editorVersion++;
    this.addMode = false;
    this.drafts = [];
    this.deleteTarget = null;
    this.saveStatus = "";
    this.deleteStatus = "";
    this.savePending = false;
    this.deletePending = false;
    this.savingIds = [];
  }
  private reconcilePoints() {
    if (this.alive && this.layers.points.visible)
      void this.toggleLayer("points", true);
  }
  async recheckSession() {
    if (
      !this.alive ||
      this.accessPending ||
      this.logoutFailed ||
      this.checkingSession
    )
      return;
    this.checkingSession = true;
    try {
      await this.refreshSession();
    } catch {
      // refreshSession owns the fail-closed state and public error message.
    } finally {
      this.checkingSession = false;
    }
  }
  get points() {
    if (!this.layers.points.visible || !this.queryViewports.length) return [];
    const items: Record<string, GeoItem> = Object.fromEntries(
      this.layers.points.data.map((p) => [p.id, p]),
    );
    this.confirmed.forEach((p) => {
      items[p.id] = p;
    });
    this.deleted.forEach((id) => {
      delete items[id];
    });
    return Object.values(items).filter((point) => {
      if (point.geojson.type !== "Point") return false;
      const [lng, lat] = point.geojson.coordinates;
      return (
        lng !== undefined &&
        lat !== undefined &&
        this.queryViewports.some(
          ({ bbox: [west, south, east, north] }) =>
            lng >= west && lng <= east && lat >= south && lat <= north,
        )
      );
    });
  }
  async refreshSession() {
    const version = ++this.sessionVersion;
    try {
      const access = await this.api.session(this.lifecycle.signal);
      if (!this.alive || version !== this.sessionVersion)
        throw new Error("Состояние сеанса изменилось. Повторите действие.");
      if (this.alive) {
        this.access =
          this.accessPending || this.logoutFailed
            ? { ...access, can_edit: false }
            : access;
        if (!this.logoutFailed) this.accessError = "";
        if (!access.can_edit) this.clearEditorState();
      }
      return access;
    } catch (error) {
      if (this.alive && version === this.sessionVersion) {
        this.access = readonly();
        // An unavailable check does not prove that the editor session ended.
        // Hide its tools/markers, but retain unsaved work until access is known.
        this.addMode = false;
        this.deleteTarget = null;
        this.accessError = message(error);
      }
      throw error;
    }
  }
  setViewport(viewport: Viewport | null) {
    if (
      !this.alive ||
      JSON.stringify(this.viewport) === JSON.stringify(viewport)
    )
      return;
    this.viewport = viewport;
    const hasView = this.queryViewports.length > 0;
    clearTimeout(this.viewportTimer);
    for (const name of Object.keys(this.layers) as LayerName[]) {
      this.requests[name]?.abort();
      this.versions[name]++;
      this.layers[name].data = [];
      this.layers[name].error = "";
      this.layers[name].loading = hasView && this.layers[name].visible;
    }
    const versions = { ...this.versions };
    if (hasView && Object.values(this.layers).some((state) => state.visible))
      this.viewportTimer = setTimeout(() => {
        this.viewportTimer = undefined;
        for (const name of Object.keys(this.layers) as LayerName[])
          if (
            this.layers[name].visible &&
            this.versions[name] === versions[name]
          )
            void this.toggleLayer(name, true);
      }, 150);
  }
  // A map can unmount independently of the owning application model.
  cancelViewportRefresh() {
    clearTimeout(this.viewportTimer);
    this.viewportTimer = undefined;
    for (const name of Object.keys(this.layers) as LayerName[]) {
      this.requests[name]?.abort();
      this.versions[name]++;
      this.layers[name].loading = false;
    }
  }
  async toggleLayer(name: LayerName, visible: boolean) {
    const state = this.layers[name];
    this.requests[name]?.abort();
    const version = ++this.versions[name];
    state.visible = visible;
    state.data = [];
    state.error = "";
    state.loading = false;
    if (name === "points" && !visible) {
      this.setDistanceMode(false);
      this.deleteTarget = null;
    }
    const viewports = this.queryViewports;
    if (!visible || !viewports.length) return;
    // Only writes confirmed after this GET began may overlay its result.
    const priorConfirmed = this.confirmed.map((point) => point.id);
    const priorDeleted = [...this.deleted];
    const request = new AbortController();
    this.requests[name] = request;
    state.loading = true;
    try {
      const data = (
        await Promise.all(
          viewports.map((viewport) =>
            this.api.layer(name, request.signal, viewport),
          ),
        )
      ).flat();
      if (this.alive && this.versions[name] === version && state.visible) {
        state.data = data;
        if (name === "points") {
          this.confirmed = this.confirmed.filter(
            (point) => !priorConfirmed.includes(point.id),
          );
          this.deleted = this.deleted.filter(
            (id) => !priorDeleted.includes(id),
          );
        }
      }
    } catch (error) {
      if (
        this.alive &&
        this.versions[name] === version &&
        !request.signal.aborted
      )
        state.error = message(error);
    } finally {
      if (this.alive && this.versions[name] === version) state.loading = false;
    }
  }
  setAddMode(value: boolean) {
    this.addMode = value && this.canEdit;
    this.deleteTarget = null;
    if (this.addMode) this.setDistanceMode(false);
  }
  setDistanceMode(value: boolean) {
    this.distanceMode = value && this.layers.points.visible;
    if (this.distanceMode) {
      this.addMode = false;
      this.deleteTarget = null;
    }
    this.clearDistance();
  }
  addDraft(lat: number, lng: number) {
    if (!this.addMode || !this.canEdit) return;
    try {
      coordinate([lng, lat]);
    } catch {
      this.saveStatus = "Укажите допустимые координаты WGS84.";
      return;
    }
    const [west, south, east, north] = this.city.bbox;
    if (lng < west || lng > east || lat < south || lat > north) {
      this.saveStatus = "Точка должна находиться в границах выбранного города.";
      return;
    }
    this.saveStatus = "";
    this.drafts.push({
      id: `draft:${++this.sequence}`,
      name: "Новая точка",
      lat,
      lng,
    });
  }
  renameDraft(id: string, name: string) {
    if (!this.canEdit || this.savingIds.includes(id)) return;
    const draft = this.drafts.find((d) => d.id === id);
    if (draft) draft.name = name;
  }
  dropDraft(id: string) {
    if (this.canEdit && !this.savingIds.includes(id))
      this.drafts = this.drafts.filter((d) => d.id !== id);
  }
  clearDistance() {
    this.distanceRequest?.abort();
    this.distanceVersion++;
    this.selected = [];
    this.distance = null;
    this.distancePending = false;
    this.distanceError = "";
  }
  clickPoint(point: GeoItem) {
    if (this.addMode) return;
    if (!this.distanceMode) {
      this.deleteTarget =
        this.canEdit && point.source === "user" ? point : null;
      return;
    }
    this.distanceRequest?.abort();
    this.distanceVersion++;
    this.distance = null;
    this.distancePending = false;
    this.distanceError = "";
    this.selected = this.selected.some((p) => p.id === point.id)
      ? this.selected.filter((p) => p.id !== point.id)
      : [...this.selected, structuredClone($state.snapshot(point))];
  }
  async calculate() {
    if (!this.distanceMode || this.selected.length < 2) {
      this.distanceError = "Выберите хотя бы 2 точки.";
      return;
    }
    this.distanceRequest?.abort();
    const request = new AbortController();
    this.distanceRequest = request;
    const version = ++this.distanceVersion;
    this.distance = null;
    this.distanceError = "";
    this.distancePending = true;
    const points = this.selected.map((p) =>
      coordinate(
        p.geojson.type === "Point" ? p.geojson.coordinates : undefined,
      ),
    );
    try {
      const result = await this.api.distance(points, request.signal);
      if (this.alive && version === this.distanceVersion)
        this.distance = result;
    } catch (error) {
      if (
        this.alive &&
        version === this.distanceVersion &&
        !request.signal.aborted
      )
        this.distanceError = message(error);
    } finally {
      if (this.alive && version === this.distanceVersion)
        this.distancePending = false;
    }
  }
  async save() {
    if (
      this.savePending ||
      this.accessPending ||
      !this.canEdit ||
      !this.drafts.length
    )
      return;
    const version = this.editorVersion;
    let sent = false;
    const snapshot = this.drafts.map((d) => ({ ...d }));
    const sentIds = snapshot.map((d) => d.id);
    this.pendingWrites++;
    this.savePending = true;
    this.savingIds = sentIds;
    this.saveStatus = "Сохранение точек…";
    try {
      const access = await this.refreshSession();
      if (version !== this.editorVersion || !access.can_edit || !this.canEdit)
        throw new Error("Редактирование недоступно. Войдите как редактор.");
      sent = true;
      const saved = await this.api.save(
        snapshot,
        access,
        this.lifecycle.signal,
      );
      if (!this.alive) return;
      if (version !== this.editorVersion) {
        this.reconcilePoints();
        return;
      }
      this.confirmed = [...this.confirmed, ...saved];
      this.drafts = this.drafts.filter((d) => !sentIds.includes(d.id));
      this.saveStatus = `Сохранено точек: ${saved.length}.`;
    } catch (error) {
      if (this.alive) {
        if (version !== this.editorVersion) {
          if (sent) this.reconcilePoints();
          return;
        }
        this.saveStatus = `${message(error)} Черновики сохранены; проверьте точки перед повторной отправкой.`;
        // Logout owns the session generation until its preflight and POST finish.
        if (!this.accessPending) {
          try {
            await this.refreshSession();
          } catch {
            /* readonly fallback */
          }
        }
      }
    } finally {
      this.pendingWrites--;
      if (this.alive && version === this.editorVersion) {
        this.savePending = false;
        this.savingIds = [];
      }
    }
  }
  async deleteSelected() {
    if (
      !this.deleteTarget ||
      !this.canEdit ||
      this.accessPending ||
      this.deletePending
    )
      return;
    const version = this.editorVersion;
    let sent = false;
    const id = this.deleteTarget.id;
    this.pendingWrites++;
    this.deletePending = true;
    this.deleteStatus = "Удаление точки…";
    try {
      const access = await this.refreshSession();
      if (version !== this.editorVersion || !access.can_edit || !this.canEdit)
        throw new Error("Редактирование недоступно.");
      sent = true;
      await this.api.remove(id, access, this.lifecycle.signal);
      if (!this.alive) return;
      if (version !== this.editorVersion) {
        this.reconcilePoints();
        return;
      }
      this.deleted = [...this.deleted, id];
      this.clearDistance();
      if (this.deleteTarget?.id === id) this.deleteTarget = null;
      this.deleteStatus = "Точка удалена.";
    } catch (error) {
      if (this.alive) {
        if (version !== this.editorVersion) {
          if (sent) this.reconcilePoints();
          return;
        }
        if (error instanceof ApiError && error.status === 404) {
          this.deleted = [...this.deleted, id];
          this.clearDistance();
          if (this.deleteTarget?.id === id) this.deleteTarget = null;
        }
        this.deleteStatus = message(error);
        // Logout owns the session generation until its preflight and POST finish.
        if (!this.accessPending) {
          try {
            await this.refreshSession();
          } catch {
            /* readonly fallback */
          }
        }
      }
    } finally {
      this.pendingWrites--;
      if (this.alive && version === this.editorVersion)
        this.deletePending = false;
    }
  }
  async logout() {
    if (this.accessPending) return;
    this.accessPending = true;
    this.logoutFailed = false;
    this.sessionVersion++;
    this.access = readonly();
    this.accessError = "";
    this.clearEditorState();
    try {
      const access = await this.refreshSession();
      await this.api.logout(access, this.lifecycle.signal);
      if (this.alive) {
        this.sessionVersion++;
        this.access = readonly();
        const after = await this.refreshSession();
        if (after.can_edit) throw new Error("Сеанс редактора всё ещё активен.");
      }
    } catch (error) {
      if (this.alive) {
        this.access = readonly();
        this.logoutFailed = true;
        this.accessError = `Не удалось подтвердить выход. ${message(error)} Повторите выход.`;
      }
    } finally {
      if (this.alive) this.accessPending = false;
    }
  }
  destroy() {
    this.alive = false;
    this.cancelViewportRefresh();
    this.sessionVersion++;
    this.lifecycle.abort();
    Object.values(this.requests).forEach((request) => request.abort());
    this.distanceRequest?.abort();
    this.distanceVersion++;
    Object.keys(this.versions).forEach(
      (name) => this.versions[name as LayerName]++,
    );
  }
}
