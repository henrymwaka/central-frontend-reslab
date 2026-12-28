<template>
  <section id="quality-spatial-review" class="quality-section">
    <h2>Spatial review</h2>
    <p>
{{ snapshot.assessment.valid }} valid locations of {{ snapshot.assessment.total }} submissions.
      Missing GPS: {{ snapshot.assessment.missing }}; invalid geometry: {{ snapshot.assessment.invalid }}.
</p>
    <p v-if="snapshot.features.length === 0">No valid coordinates to display or export.</p>
    <template v-else>
      <p>
Coordinates are displayed only in this browser. This latitude/longitude map has no
        external basemap or boundary data. Screening flags are not confirmed anomalies.
</p>
      <div class="quality-map-controls">
        <label for="quality-map-band">Accuracy</label>
        <select id="quality-map-band" v-model="band" class="form-control">
          <option value="all">All accuracy bands</option>
          <option v-for="item in bands" :key="item[0]" :value="item[0]">{{ item[1] }}</option>
        </select>
        <label for="quality-map-screening">Screening</label>
        <select id="quality-map-screening" v-model="screening" class="form-control">
          <option value="all">All locations</option>
          <option value="duplicate">Potential duplicate locations</option>
          <option value="outlier" :disabled="snapshot.assessment.outlier_status !== 'ASSESSED'">Potential outliers</option>
        </select>
        <button type="button" class="btn btn-default" :disabled="visible.length === 0 || mapFailed" @click="fit">Fit visible points</button>
      </div>
      <p id="quality-map-count" role="status">{{ visible.length }} of {{ snapshot.features.length }} locations match the filters.</p>
      <p v-if="visible.length === 0">No matching locations.</p>
      <p v-if="mapFailed" role="alert">Map rendering is unavailable. Use the location selector below.</p>
      <div v-show="!mapFailed" ref="target" class="quality-map-canvas" tabindex="0"
        role="region" aria-label="Submission location map"></div>
      <div class="quality-map-legend">
        <span v-for="item in bands" :key="item[0]">
          <span class="quality-map-dot" :style="{ backgroundColor: item[2] }"></span>{{ item[1] }}
        </span>
      </div>
      <p>
Points near the antimeridian may appear at opposite edges of the map. Select a record
        from the list to distinguish overlapping locations.
</p>
      <label for="quality-map-record">Review location</label>
      <select id="quality-map-record" v-model="selectedId" class="form-control">
        <option value="">Select a submission</option>
        <option v-for="feature in visible" :key="feature.id" :value="feature.id">
          {{ feature.id }} ({{ feature.properties.accuracy_band }})
        </option>
      </select>
      <div v-if="selected" class="quality-map-detail">
        <strong>{{ selected.id }}</strong>
        <p>Latitude: {{ selected.geometry.coordinates[1] }}; longitude: {{ selected.geometry.coordinates[0] }}</p>
        <p>Recorded accuracy: {{ selected.properties.accuracy_m == null ? selected.properties.accuracy_band : selected.properties.accuracy_m + ' m' }}</p>
        <p>
Potential duplicate: {{ selected.properties.potential_duplicate ? 'Yes' : 'No' }};
          potential outlier: {{ selected.properties.potential_outlier == null ? 'Not assessed' : selected.properties.potential_outlier ? 'Yes' : 'No' }}.
</p>
        <p v-if="ring">The shaded circle represents the reported accuracy radius, not a confidence interval.</p>
        <p v-else>Accuracy radius not drawn (missing, invalid, zero, exceeds 100 km, or crosses a pole or the antimeridian).</p>
        <a v-if="detailPath" :href="detailPath">Open submission</a>
        <button type="button" class="btn btn-default" :disabled="mapFailed" @click="focusSelected">Zoom to selected location</button>
      </div>
      <div class="quality-map-export">
        <p>
GeoJSON contains exact coordinates and submission identifiers for all valid locations,
          not just the filtered view. Keep the file within your approved research data boundary.
</p>
        <label>
          <input v-model="confirmed" type="checkbox">
          I understand that this export contains sensitive location data.
        </label>
        <button id="quality-map-export" type="button" class="btn btn-default" :disabled="!confirmed" @click="download">Download locations (GeoJSON)</button>
      </div>
    </template>
  </section>
</template>

<script setup>
import Feature from 'ol/Feature';
import GeoJSON from 'ol/format/GeoJSON';
import Graticule from 'ol/layer/Graticule';
import OlMap from 'ol/Map';
import Polygon from 'ol/geom/Polygon';
import VectorLayer from 'ol/layer/Vector';
import VectorSource from 'ol/source/Vector';
import View from 'ol/View';
import Zoom from 'ol/control/Zoom';
import CircleStyle from 'ol/style/Circle';
import Fill from 'ol/style/Fill';
import Stroke from 'ol/style/Stroke';
import Style from 'ol/style/Style';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import { BANDS, filterPoints, accuracyRing, submissionPath } from '../../util/reslab-scientific-quality/spatial.mjs'; // eslint-disable-line import/extensions

const props = defineProps({ snapshot: { type: Object, required: true } });
const bands = BANDS;
const target = ref(null);
const mapFailed = ref(false);
const band = ref('all');
const screening = ref('all');
const selectedId = ref('');
const confirmed = ref(false);
const visible = computed(() => filterPoints(props.snapshot.features, band.value, screening.value));
const selected = computed(() => visible.value.find(feature => feature.id === selectedId.value));
const ring = computed(() => (selected.value ? accuracyRing(selected.value) : null));
const detailPath = computed(() => (selected.value ? submissionPath(props.snapshot.assessment, selected.value.id) : null));
const source = new VectorSource({ wrapX: false });
const radiusSource = new VectorSource({ wrapX: false });
const colours = Object.fromEntries(bands.map(item => [item[0], item[2]]));
const styles = new Map();
let mapInstance;
let observer;

const pointStyle = (feature) => {
  const active = feature.getId() === selectedId.value;
  const flagged = feature.get('potential_duplicate') || feature.get('potential_outlier') === true;
  const colour = colours[feature.get('accuracy_band')];
  const key = JSON.stringify([active, flagged, colour]);
  if (!styles.has(key)) {
    styles.set(key, new Style({
      image: new CircleStyle({
        radius: active ? 8 : 5,
        fill: new Fill({ color: colour }),
        stroke: new Stroke({ color: active ? '#11283e' : flagged ? '#272727' : '#fff', width: active || flagged ? 3 : 1.5 })
      }),
      zIndex: active ? 2 : flagged ? 1 : 0
    }));
  }
  return styles.get(key);
};
const pointLayer = new VectorLayer({ source, style: pointStyle });
const radiusLayer = new VectorLayer({
  source: radiusSource,
  style: new Style({
    fill: new Fill({ color: 'rgba(34,105,172,0.15)' }),
    stroke: new Stroke({ color: '#2269ac', width: 2 })
  })
});
const fit = () => {
  if (!mapInstance || source.isEmpty()) return;
  mapInstance.updateSize();
  const size = mapInstance.getSize();
  if (!size || size.some(value => value < 80)) return;
  mapInstance.getView().fit(source.getExtent(), { padding: [30, 30, 30, 30], maxZoom: 20 });
};
const focusSelected = () => {
  if (!mapInstance || !selected.value) return;
  const view = mapInstance.getView();
  view.setCenter(selected.value.geometry.coordinates);
  view.setZoom(19);
};
const renderSelection = () => {
  radiusSource.clear(true);
  if (ring.value) radiusSource.addFeature(new Feature(new Polygon([ring.value])));
  pointLayer.changed();
};
const updatePoints = () => {
  if (!selected.value) selectedId.value = '';
  source.clear(true);
  source.addFeatures(new GeoJSON().readFeatures({
    type: 'FeatureCollection',
    features: visible.value
  }, { dataProjection: 'EPSG:4326', featureProjection: 'EPSG:4326' }));
  renderSelection();
  fit();
};
const selectPoint = (event) => {
  const feature = mapInstance.forEachFeatureAtPixel(event.pixel, item => item, {
    layerFilter: layer => layer === pointLayer,
    hitTolerance: 5
  });
  if (feature) selectedId.value = feature.getId();
};

onMounted(() => {
  if (!target.value) return;
  try {
    mapInstance = new OlMap({
      target: target.value,
      layers: [
        new Graticule({
          showLabels: true,
          wrapX: false,
          strokeStyle: new Stroke({ color: 'rgba(90,110,120,0.25)', width: 1 })
        }),
        radiusLayer,
        pointLayer
      ],
      view: new View({ projection: 'EPSG:4326', center: [0, 0], zoom: 1, maxZoom: 22, extent: [-180, -90, 180, 90] }),
      controls: [new Zoom()]
    });
    mapInstance.on('singleclick', selectPoint);
    updatePoints();
    observer = new ResizeObserver(() => {
      if (mapInstance) mapInstance.updateSize();
    });
    observer.observe(target.value);
  } catch (error) {
    mapFailed.value = true;
    if (mapInstance) mapInstance.setTarget(null);
  }
});
watch(visible, updatePoints);
watch(selectedId, renderSelection);
onBeforeUnmount(() => {
  if (observer) observer.disconnect();
  if (mapInstance) {
    mapInstance.un('singleclick', selectPoint);
    mapInstance.setTarget(null);
    mapInstance.dispose();
    mapInstance = undefined;
  }
  source.clear(true);
  radiusSource.clear(true);
});
const download = () => {
  if (!confirmed.value || props.snapshot.features.length === 0) return;
  const blob = new Blob([JSON.stringify(props.snapshot, null, 2)], { type: 'application/geo+json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'scientific-quality-locations.geojson';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
</script>

<style lang="scss">
#quality-spatial-review {
  .quality-map-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin: 12px 0;
    .form-control { width: auto; max-width: 100%; }
  }
  .quality-map-canvas {
    position: relative;
    height: 440px;
    background: #f3f6f7;
    border: 1px solid #d6e0e3;
    border-radius: 5px;
  }
  .ol-zoom {
    position: absolute;
    top: 10px;
    right: 10px;
    display: flex;
    flex-direction: column;
    button { background: white; border: 1px solid #d6e0e3; font-size: 22px; width: 36px; height: 36px; }
  }
  .quality-map-legend { display: flex; flex-wrap: wrap; gap: 14px; margin: 12px 0; }
  .quality-map-dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 5px; }
  .quality-map-detail, .quality-map-export { padding: 12px 0; overflow-wrap: anywhere; }
  .quality-map-detail button { margin-left: 10px; }
  .quality-map-export button { display: block; margin-top: 8px; }
}
</style>
