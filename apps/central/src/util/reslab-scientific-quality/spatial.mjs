// Spatial review uses the exact observations and screening indices of the A2 assessment.
// This is an independent, location-bearing artifact, not part of the aggregate report.
export const BANDS = Object.freeze([
  ['excellent', 'Excellent (0–5 m)', '#087b6b'],
  ['good', 'Good (>5–10 m)', '#2269ac'],
  ['acceptable', 'Acceptable (>10–20 m)', '#af771a'],
  ['poor', 'Poor (>20 m)', '#b83d39'],
  ['missing', 'Accuracy missing', '#687681'],
  ['invalid', 'Accuracy invalid', '#784c97']
]);

export function spatialSnapshot(observations, quality, duplicates, outliers, report) {
  const invalid = new Set(quality.validation_findings.map(f => f.index));
  const duplicate = new Set(duplicates.results.flatMap(p => [p.observation_a, p.observation_b]));
  const outlier = new Set(outliers.outliers.map(p => p.observation_index));
  const rules = report.scope.policy.accuracyBands;
  const features = observations.flatMap((o, i) => {
    if (invalid.has(i)) return [];
    const accuracy = o.accuracy_m;
    const band = o.accuracy_status === 'ACCURACY_INVALID' ? 'invalid'
      : accuracy == null ? 'missing'
        : accuracy <= rules.excellent ? 'excellent'
          : accuracy <= rules.good ? 'good'
            : accuracy <= rules.acceptable ? 'acceptable' : 'poor';
    return [{
      type: 'Feature',
      id: o.identity.submissionId,
      geometry: { type: 'Point', coordinates: [o.longitude, o.latitude] },
      properties: {
        accuracy_m: accuracy,
        accuracy_band: band,
        potential_duplicate: duplicate.has(i),
        potential_outlier: outliers.status === 'ASSESSED' ? outlier.has(i) : null
      }
    }];
  });
  if (features.length !== report.gps.valid) throw new Error('SPATIAL_COUNT_MISMATCH');
  for (const [band] of BANDS) {
    if (features.filter(f => f.properties.accuracy_band === band).length !== report.gps.accuracy.bands[band])
      throw new Error('SPATIAL_BAND_MISMATCH');
  }
  return {
    type: 'FeatureCollection',
    features,
    assessment: {
      report_sha256: report.sha256,
      input_sha256: report.input_sha256,
      project_id: report.scope.project_id,
      form_id: report.scope.form_id,
      form_version: report.scope.form_version,
      gps_field: report.scope.gps_field,
      total: report.scope.count,
      valid: report.gps.valid,
      missing: report.gps.missing,
      invalid: report.gps.invalid,
      outlier_status: report.gps.outlier_status,
      generated_at: report.generated_at
    }
  };
}

export function filterPoints(features, band = 'all', screening = 'all') {
  return features.filter(({ properties: p }) =>
    (band === 'all' || p.accuracy_band === band) &&
    (screening === 'all' ||
      (screening === 'duplicate' && p.potential_duplicate) ||
      (screening === 'outlier' && p.potential_outlier === true)));
}

// Geodesic display ring. The map is degree-based, not a metric projection.
// Avoid wraparound and pole-crossing rings rather than drawing misleading geometry.
export function accuracyRing(feature) {
  const [lon, lat] = feature.geometry.coordinates;
  const radius = feature.properties.accuracy_m;
  if (!Number.isFinite(radius) || radius <= 0 || radius > 100000) return null;
  const rad = Math.PI / 180;
  const delta = radius / 6371008.8;
  if (Math.abs(lat) + delta / rad >= 90) return null;
  const latitude = lat * rad;
  const longitude = lon * rad;
  const ring = [];
  for (let i = 0; i < 64; i++) {
    const bearing = i * Math.PI / 32;
    const phi = Math.asin(Math.sin(latitude) * Math.cos(delta) +
      Math.cos(latitude) * Math.sin(delta) * Math.cos(bearing));
    const lambda = longitude + Math.atan2(Math.sin(bearing) * Math.sin(delta) * Math.cos(latitude),
      Math.cos(delta) - Math.sin(latitude) * Math.sin(phi));
    const x = lambda / rad;
    if (x < -180 || x > 180) return null;
    ring.push([x, phi / rad]);
  }
  return [...ring, ring[0]];
}

export function submissionPath(scope, id) {
  const parts = [scope.project_id, scope.form_id, id];
  if (parts.some(p => typeof p !== 'string' || !p || p === '.' || p === '..')) return null;
  const [project, form, instance] = parts.map(encodeURIComponent);
  return `/projects/${project}/forms/${form}/submissions/${instance}`;
}
