// Bounded, read-only OData assessment. No credentials, persistence or external API.
import { summarizeGpsQuality, detectSpatialDuplicates, detectSpatialOutliers, DEFAULT_POLICY } from './scientific-engine.mjs';
import { assessStudyQuality } from './study-engine.mjs';
import { spatialSnapshot } from './spatial.mjs';

export const MAX_SUBMISSIONS = 500;
const scalarTypes = new Set(['string', 'int', 'decimal']);
const own = (object, key) => object != null && Object.hasOwn(object, key);
const fail = (code) => { throw new Error(code); };

export function availableForms(forms) {
  if (!Array.isArray(forms)) fail('FORM_LIST_INVALID');
  return forms.filter(f => typeof f.xmlFormId === 'string' &&
    typeof f.version === 'string' && f.publishedAt != null &&
    f.keyId == null && f.encrypted !== true);
}

export function eligibleFields(fields) {
  if (!Array.isArray(fields)) fail('FIELD_SCHEMA_INVALID');
  const paths = new Set();
  for (const field of fields) {
    if (typeof field.path !== 'string' || !/^\/[A-Za-z_][\w]*(?:\/[A-Za-z_][\w]*)*$/.test(field.path))
      fail('FIELD_SCHEMA_INVALID');
    if (paths.has(field.path)) fail('FIELD_PATH_COLLISION');
    paths.add(field.path);
  }
  const repeats = fields.filter(f => f.type === 'repeat').map(f => f.path);
  return fields.filter(f => !repeats.some(r => f.path === r || f.path.startsWith(r + '/')) &&
    !f.path.startsWith('/meta/') && !f.path.startsWith('/__') &&
    (f.type === 'geopoint' || (scalarTypes.has(f.type) && !f.binary && !f.selectMultiple)));
}

export function assessmentQuery(gps, required) {
  if (!gps || gps.type !== 'geopoint' || !Array.isArray(required) ||
      required.length > 20 || required.some(f => !scalarTypes.has(f.type)))
    fail('INVALID_SELECTION');
  const paths = [gps.path, ...required.map(f => f.path)];
  if (new Set(paths).size !== paths.length ||
      paths.some(p => !/^\/[A-Za-z_][\w]*(?:\/[A-Za-z_][\w]*)*$/.test(p)))
    fail('INVALID_SELECTION');
  return {
    $top: MAX_SUBMISSIONS + 1,
    $count: true,
    $filter: '__system/deletedAt eq null',
    $select: ['__id', '__system', ...paths.map(p => p.slice(1))].join(',')
  };
}

function fieldValue(row, path) {
  let value = row;
  for (const name of path.slice(1).split('/')) {
    if (value === null) return null;
    if (!own(value, name)) fail('SELECTED_FIELD_NOT_RETURNED');
    value = value[name];
  }
  return value;
}

function scalarStatus(value, type) {
  if (value == null || (typeof value === 'string' && value.trim() === '')) return 'MISSING';
  if (type === 'string') return typeof value === 'string' ? 'VALID' : 'INVALID';
  if (type === 'int') return Number.isSafeInteger(value) ? 'VALID' : 'INVALID';
  return Number.isFinite(value) ? 'VALID' : 'INVALID';
}

function point(value, identity) {
  const coordinates = value?.coordinates;
  const positionValid = value?.type === 'Point' && Array.isArray(coordinates) &&
    [2, 3].includes(coordinates.length) &&
    Number.isFinite(coordinates[0]) && Math.abs(coordinates[0]) <= 180 &&
    Number.isFinite(coordinates[1]) && Math.abs(coordinates[1]) <= 90 &&
    (coordinates.length === 2 || Number.isFinite(coordinates[2]));
  const accuracy = value?.properties?.accuracy;
  const accuracyValid = Number.isFinite(accuracy) && accuracy >= 0;
  return {
    identity,
    latitude: positionValid ? coordinates[1] : null,
    longitude: positionValid ? coordinates[0] : null,
    altitude: positionValid ? coordinates[2] ?? null : null,
    accuracy_m: positionValid && accuracyValid ? accuracy : null,
    accuracy_status: !positionValid || accuracy == null ? 'ACCURACY_NOT_PROVIDED'
      : accuracyValid ? 'ACCURACY_AVAILABLE' : 'ACCURACY_INVALID'
  };
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalize(value[key])]));
  return value;
}

export async function fingerprint(value) {
  const data = new TextEncoder().encode(JSON.stringify(canonicalize(value)));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

export async function assessResponse(response, { projectId, form, gps, required }, { includeSpatial = false } = {}) {
  assessmentQuery(gps, required);
  if (!response || !Array.isArray(response.value)) fail('ODATA_RESPONSE_INVALID');
  const count = response['@odata.count'];
  if (!Number.isSafeInteger(count) || count < 0) fail('ODATA_COUNT_INVALID');
  if (count > MAX_SUBMISSIONS || response.value.length > MAX_SUBMISSIONS) fail('SUBMISSION_LIMIT_EXCEEDED');
  if (response['@odata.nextLink'] != null || response.value.length !== count) fail('INCOMPLETE_ODATA_RESULT');
  const expected = [...required].sort((a, b) => a.path.localeCompare(b.path, 'en'));
  const seen = new Set();
  const rows = [...response.value].sort((a, b) => String(a?.__id).localeCompare(String(b?.__id), 'en'));
  let missingGps = 0;
  const observations = [];
  const normalized = rows.map(row => {
    const sys = row?.__system;
    if (typeof row?.__id !== 'string' || !row.__id.trim() || seen.has(row.__id) ||
        !sys || typeof sys.submissionDate !== 'string' ||
        !Number.isSafeInteger(sys.edits) || sys.edits < 0 ||
        !own(sys, 'deletedAt') || sys.deletedAt !== null ||
        !own(sys, 'status') || sys.status !== null ||
        sys.formVersion !== form.version)
      fail('SUBMISSION_SCOPE_OR_METADATA_INVALID');
    seen.add(row.__id);
    // Current OData snapshot identifier, NOT an immutable database revision ID.
    const identity = {
      submissionId: row.__id,
      revisionId: JSON.stringify(['odata-current', sys.edits, sys.updatedAt ?? sys.submissionDate])
    };
    const value = fieldValue(row, gps.path);
    if (value == null) missingGps++;
    const observation = point(value, { ...identity, fieldPath: gps.path });
    observations.push(observation);
    return {
      identity,
      formId: form.xmlFormId,
      submittedAt: sys.submissionDate,
      enumeratorId: sys.submitterId == null ? null : String(sys.submitterId),
      requiredFields: expected.map(f => ({ fieldId: f.path, status: scalarStatus(fieldValue(row, f.path), f.type) })),
      gpsObservations: [observation]
    };
  });
  const study = assessStudyQuality(normalized, { studyId: String(projectId) });
  if (study.study.invalid_input_submissions !== 0 || study.study.duplicate_submission_revisions !== 0)
    fail('NORMALIZED_SUBMISSION_INVALID');
  const quality = summarizeGpsQuality(observations);
  const duplicates = detectSpatialDuplicates(observations);
  const outliers = detectSpatialOutliers(observations);
  const report = {
    report_type: 'RESLAB_ODATA_CURRENT_FORM_QUALITY',
    report_version: '1.0.0',
    scope: {
      project_id: String(projectId),
      form_id: form.xmlFormId,
      form_version: form.version,
      gps_field: gps.path,
      expected_fields: expected.map(f => ({ path: f.path, type: f.type })),
      source: 'ODK_CURRENT_ODATA',
      revision_identity: 'ODATA_SNAPSHOT_EDIT_COUNT_AND_TIMESTAMP',
      complete_result: true,
      count,
      policy: DEFAULT_POLICY
    },
    study: study.study,
    fields: study.forms[0]?.fields ?? [],
    // Use submitter IDs only, not names. A submitter is not necessarily an enumerator.
    submitters: study.enumerators,
    temporal: study.temporal,
    sampling: { configured: false, status: 'SAMPLING_PLAN_NOT_PROVIDED' },
    gps: {
      total: quality.total_observations,
      valid: quality.valid_observations,
      missing: missingGps,
      invalid: quality.invalid_observations - missingGps,
      coverage_percent: quality.gps_coverage_percent,
      accuracy: quality.accuracy,
      duplicate_pairs: duplicates.duplicate_pairs,
      outliers: outliers.outlier_count ?? null,
      outlier_status: outliers.status
    }
  };
  // Hash normalized inputs as well as the aggregate report, without exposing coordinates.
  const input_sha256 = await fingerprint(normalized);
  const payload = { ...report, input_sha256 };
  const aggregate = { ...payload, sha256: await fingerprint(payload), generated_at: new Date().toISOString() };
  if (!includeSpatial) return aggregate;
  return { report: aggregate, spatial: spatialSnapshot(observations, quality, duplicates, outliers, aggregate) };
}
