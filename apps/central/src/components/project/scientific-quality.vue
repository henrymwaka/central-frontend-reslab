<template>
  <div id="scientific-quality">
    <div class="quality-heading">
      <div>
        <h1>Scientific Quality</h1>
        <p>Read-only analysis of current submissions from one published Form.</p>
      </div>
      <span>Project {{ projectId }}</span>
    </div>

    <div class="quality-notice" role="status">
      Preview analytics. No illustrative figures are used. Select a Form, a GPS field
      and any fields expected on every submission. Results describe OData-visible values,
      not verified scientific conclusions.
    </div>

    <section class="quality-section">
      <h2>Assessment scope</h2>
      <button type="button" class="btn btn-default" :disabled="busy" @click="loadForms">
        {{ formsLoaded ? 'Refresh Forms' : 'Load published Forms' }}
      </button>
      <p v-if="formsLoaded && forms.length === 0">No eligible published Forms.</p>
      <template v-if="forms.length !== 0">
        <div class="quality-controls">
          <label for="quality-form">Published Form</label>
          <select id="quality-form" v-model="formId" class="form-control" :disabled="busy" @change="loadFields">
            <option value="">Select a Form</option>
            <option v-for="form in forms" :key="form.xmlFormId" :value="form.xmlFormId">
              {{ form.name || form.xmlFormId }} ({{ form.version || 'unversioned' }})
            </option>
          </select>
        </div>
      </template>
      <template v-if="fieldsLoaded">
        <p v-if="gpsFields.length === 0">No supported root-level or grouped geopoint fields.</p>
        <template v-else>
          <div class="quality-controls">
            <label for="quality-gps">GPS field</label>
            <select id="quality-gps" v-model="gpsPath" class="form-control" :disabled="busy" @change="clearReport">
              <option value="">Select a GPS field</option>
              <option v-for="field in gpsFields" :key="field.path" :value="field.path">{{ field.path }}</option>
            </select>
          </div>
          <fieldset class="quality-controls">
            <legend>Expected fields (optional)</legend>
            <p>
              Select up to 20 applicable fields that should be present in every submission.
              Do not select fields governed by skip logic.
            </p>
            <div v-for="field in scalarFields" :key="field.path" class="checkbox">
              <label>
                <input v-model="requiredPaths" type="checkbox" :value="field.path" :disabled="busy" @change="clearReport">
                {{ field.path }}
              </label>
            </div>
          </fieldset>
          <button type="button" class="btn btn-primary"
            :disabled="busy || !gpsPath || requiredPaths.length > 20" @click="runAssessment">
            Assess current submissions
          </button>
        </template>
      </template>
      <p v-if="busy" class="quality-status" role="status">Retrieving data. Please wait.</p>
      <p v-if="error" class="quality-error" role="alert">{{ error }}</p>
    </section>

    <template v-if="report">
      <div class="quality-notice" role="status">
        {{ report.scope.count }} current submissions assessed for {{ report.scope.gps_field }}.
        Only the selected Form version is included. Data is not stored by this dashboard.
      </div>
      <p v-if="report.scope.count === 0">No current submissions to assess.</p>
      <div class="quality-grid">
        <section v-for="metric in metrics" :key="metric.label" class="quality-card">
          <span>{{ metric.label }}</span>
          <strong>{{ metric.value }}</strong>
        </section>
      </div>
      <section class="quality-section">
        <h2>GPS accuracy distribution</h2>
        <p>Configured operational bands, in metres. Missing and invalid accuracy are separate.</p>
        <div v-for="band in bands" :key="band.label" class="quality-band">
          <div class="quality-stat-row"><span>{{ band.label }}</span><strong>{{ band.count }}</strong></div>
          <div class="quality-bar-track">
            <div class="quality-bar" :style="{ width: band.percent + '%' }"></div>
          </div>
        </div>
        <p>GPS fields missing: {{ report.gps.missing }}; invalid geometry: {{ report.gps.invalid }}.</p>
      </section>
      <div class="quality-two-column">
        <section class="quality-section">
          <h2>Expected field observations</h2>
          <p v-if="report.study.field_observations.total === 0">No expected field observations assessed.</p>
          <div v-for="item in fieldSummary" :key="item.label" class="quality-stat-row">
            <span>{{ item.label }}</span><strong>{{ item.value }}</strong>
          </div>
          <p>
Completeness = valid / all expected observations. Observed-value validity = valid / non-missing observations.
            Validity is a basic OData type check, not an XLSForm constraint re-evaluation.
</p>
        </section>
        <section class="quality-section">
          <h2>Spatial screening</h2>
          <div class="quality-stat-row">
            <span>Potential duplicate pairs (within 5 m)</span><strong>{{ report.gps.duplicate_pairs }}</strong>
          </div>
          <div class="quality-stat-row">
            <span>Potential outliers</span><strong>{{ report.gps.outliers ?? 'Not assessed' }}</strong>
          </div>
          <p>
            Screening flags require investigation. Legitimate repeated locations are possible.
            Outlier screening requires at least four valid points.
          </p>
        </section>
      </div>
      <section v-if="spatial && !mapShown" class="quality-section">
        <h2>Spatial review</h2>
        <p>Inspect individual locations from this same assessment. No external map services are used.</p>
        <button id="quality-open-map" type="button" class="btn btn-default" @click="mapShown = true">Show spatial map</button>
      </section>
      <ScientificQualityMap v-if="spatial && mapShown" :snapshot="spatial"/>
      <section class="quality-section">
        <h2>Submission activity by submitter</h2>
        <p>Submitter IDs are not verified enumerator identities. No rankings are generated.</p>
        <div v-for="item in report.submitters" :key="item.enumerator_id" class="quality-stat-row">
          <span>Submitter {{ item.enumerator_id }}</span>
          <strong>{{ item.submission_count }} submissions{{ item.sample_size_status === 'INSUFFICIENT_SAMPLE_SIZE' ? ' (small sample)' : '' }}</strong>
        </div>
      </section>
      <section class="quality-section">
        <h2>Daily submission activity (UTC)</h2>
        <div v-for="item in report.temporal.periods" :key="item.period" class="quality-stat-row">
          <span>{{ item.period }}</span><strong>{{ item.submission_count }}</strong>
        </div>
        <p>Sampling coverage is not assessed because no sampling plan has been configured.</p>
      </section>
      <section class="quality-section">
        <h2>Reproducibility</h2>
        <p>Current OData snapshot, not immutable XML revision evidence. Report fingerprint excludes generation time.</p>
        <code class="quality-hash">{{ report.sha256 }}</code>
        <button type="button" class="btn btn-default" @click="downloadReport">Download assessment (JSON)</button>
      </section>
    </template>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';

import ScientificQualityMap from './scientific-quality-map.vue';
import useRequest from '../../composables/request';
import { apiPaths } from '../../util/request';
import { availableForms, eligibleFields, assessmentQuery, assessResponse, MAX_SUBMISSIONS } from '../../util/reslab-scientific-quality/integration.mjs'; // eslint-disable-line import/extensions -- Webpack does not resolve extensionless .mjs modules.

defineOptions({ name: 'ScientificQuality' });
const props = defineProps({ projectId: { type: String, required: true } });
const { request } = useRequest();
const forms = ref([]);
const fields = ref([]);
const formId = ref('');
const gpsPath = ref('');
const requiredPaths = ref([]);
const formsLoaded = ref(false);
const fieldsLoaded = ref(false);
const busy = ref(false);
const error = ref('');
const report = ref(null);
const spatial = ref(null);
const mapShown = ref(false);
let operation = 0;

const gpsFields = computed(() => fields.value.filter(field => field.type === 'geopoint'));
const scalarFields = computed(() => fields.value.filter(field => field.type !== 'geopoint'));
const percent = value => (value == null ? 'Not assessed' : `${value.toFixed(1)}%`);
const metrics = computed(() => (report.value == null ? [] : [
  { label: 'Submissions assessed', value: report.value.scope.count },
  { label: 'Expected field completeness', value: percent(report.value.study.field_observations.completeness_percent) },
  { label: 'GPS coverage', value: percent(report.value.gps.coverage_percent) },
  { label: 'Median GPS accuracy', value: report.value.gps.accuracy.median == null ? 'Not assessed' : `${report.value.gps.accuracy.median.toFixed(1)} m` }
]));
const bands = computed(() => {
  if (report.value == null) return [];
  const { accuracy, valid } = report.value.gps;
  return [
    ['excellent', 'Excellent (0–5)'],
    ['good', 'Good (>5–10)'],
    ['acceptable', 'Acceptable (>10–20)'],
    ['poor', 'Poor (>20)'],
    ['missing', 'Missing accuracy'],
    ['invalid', 'Invalid accuracy']
  ].map(([key, label]) => ({
    label, count: accuracy.bands[key], percent: valid === 0 ? 0 : (accuracy.bands[key] / valid) * 100
  }));
});
const fieldSummary = computed(() => {
  if (report.value == null) return [];
  const { total, valid, missing, invalid } = report.value.study.field_observations;
  return [
    { label: 'Valid', value: valid },
    { label: 'Missing', value: missing },
    { label: 'Invalid', value: invalid },
    { label: 'Total expected observations', value: total },
    { label: 'Observed-value validity', value: percent(report.value.study.field_observations.validity_percent) }
  ];
});
const clearReport = () => {
  report.value = null;
  spatial.value = null;
  mapShown.value = false;
  error.value = '';
};
const clearFields = () => {
  fields.value = [];
  fieldsLoaded.value = false;
  gpsPath.value = '';
  requiredPaths.value = [];
  clearReport();
};

const errorMessage = (failure) => {
  if (failure.message === 'SUBMISSION_LIMIT_EXCEEDED')
    return `This preview supports at most ${MAX_SUBMISSIONS} submissions per assessment.`;
  if (failure.message === 'SUBMISSION_SCOPE_OR_METADATA_INVALID')
    return 'The result includes an unsupported Form version, encrypted or invalid submission metadata. No assessment produced.';
  if (failure.message === 'INCOMPLETE_ODATA_RESULT')
    return 'The complete submission result was not received. No partial assessment produced.';
  return 'Unable to assess the selected data. Check permissions, connectivity and supported fields.';
};

const run = async (task) => {
  operation += 1;
  const id = operation;
  clearReport();
  busy.value = true;
  try {
    await task(() => id === operation);
  } catch (failure) {
    if (id === operation) error.value = errorMessage(failure);
  } finally {
    if (id === operation) busy.value = false;
  }
};
const get = async (url) => {
  const { data } = await request({ method: 'GET', url, timeout: 30000, alert: false });
  return data;
};

const loadForms = () => {
  forms.value = [];
  formsLoaded.value = false;
  formId.value = '';
  clearFields();
  return run(async (current) => {
    const result = availableForms(await get(apiPaths.forms(props.projectId)));
    if (current()) {
      forms.value = result;
      formsLoaded.value = true;
    }
  });
};
const loadFields = () => {
  clearFields();
  if (!formId.value) return Promise.resolve();
  return run(async (current) => {
    const result = eligibleFields(await get(apiPaths.fields(props.projectId, formId.value, false, { odata: true })));
    if (current()) {
      fields.value = result;
      fieldsLoaded.value = true;
    }
  });
};
const runAssessment = () => run(async (current) => {
  const form = forms.value.find(item => item.xmlFormId === formId.value);
  const gps = gpsFields.value.find(item => item.path === gpsPath.value);
  const required = scalarFields.value.filter(item => requiredPaths.value.includes(item.path));
  const query = assessmentQuery(gps, required);
  const { projectId } = props;
  const response = await get(apiPaths.odataSubmissions(projectId, form.xmlFormId, false, query));
  if (!current()) return;
  const result = await assessResponse(response, { projectId, form, gps, required }, { includeSpatial: true });
  if (current()) {
    report.value = result.report;
    spatial.value = result.spatial;
  }
});
const downloadReport = () => {
  if (report.value == null) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(report.value, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'scientific-quality-assessment.json';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
watch(() => props.projectId, () => {
  operation += 1;
  busy.value = false;
  forms.value = [];
  formsLoaded.value = false;
  formId.value = '';
  clearFields();
});
onBeforeUnmount(() => { operation += 1; });
</script>

<style lang="scss">
#scientific-quality {
  padding-bottom: 35px;
  .quality-heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 18px;
    h1 { margin-top: 0; font-size: 22px; }
    p { color: #68727d; }
  }
  .quality-notice {
    padding: 12px 15px;
    margin-bottom: 18px;
    background: #fff8e8;
    border: 1px solid #e8d5a5;
    border-radius: 5px;
    color: #654d20;
  }
  .quality-controls { margin: 15px 0; }
  .quality-controls legend { font-size: 15px; }
  .quality-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 14px;
    margin-bottom: 20px;
  }
  .quality-card, .quality-section {
    background: white;
    border: 1px solid #e1e5e9;
    border-radius: 6px;
    padding: 17px;
  }
  .quality-card {
    display: flex;
    flex-direction: column;
    gap: 9px;
    strong { font-size: 24px; color: #243b53; }
  }
  .quality-section {
    margin-bottom: 18px;
    h2 { font-size: 16px; margin: 0 0 9px; }
    > p { color: #68727d; font-size: 13px; }
  }
  .quality-stat-row {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 0;
    border-bottom: 1px solid #edf0f2;
    overflow-wrap: anywhere;
  }
  .quality-band { margin-bottom: 12px; }
  .quality-bar-track { height: 9px; background: #edf0f2; border-radius: 5px; overflow: hidden; }
  .quality-bar { height: 100%; background: #4c8299; border-radius: 5px; }
  .quality-two-column { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
  .quality-status { margin-top: 10px; }
  .quality-error { margin-top: 10px; color: #a12d28; }
  .quality-hash { display: block; overflow-wrap: anywhere; margin: 12px 0; }
  @media (max-width: 850px) { .quality-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 550px) { .quality-grid, .quality-two-column { grid-template-columns: 1fr; } }
}
</style>
