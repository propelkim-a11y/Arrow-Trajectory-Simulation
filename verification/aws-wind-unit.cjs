'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { STATIONS, haversineKm, selectNearestStations, interpolateWind, parseAwsRows, kstStamp } = require('../server/weather/aws-wind');

const original = STATIONS.slice();

// 모듈의 정적 목록 중 실제 인접 지점을 사용하지 않고, 함수 계약을 검증하기 위한 관측 행을 구성한다.
test('AWS station master contains 720 coordinate records', () => {
  assert.equal(STATIONS.length, 720);
  assert.ok(STATIONS.every(row => Number.isInteger(row.stn) && Number.isFinite(row.latitude) && Number.isFinite(row.longitude) && Number.isFinite(row.elevation)));
});

test('haversine distance is zero at the same coordinate and symmetric', () => {
  assert.equal(haversineKm(37, 127, 37, 127), 0);
  assert.equal(haversineKm(37, 127, 38, 128), haversineKm(38, 128, 37, 127));
});

test('missing wind and 300m-or-greater altitude difference are excluded', () => {
  const rows = [
    { stn: original[0].stn, WD1: -99, WS1: 4 },
    { stn: original[1].stn, WD1: 90, WS1: 4 },
    { stn: original[2].stn, WD1: 180, WS1: 5 }
  ];
  const picked = selectNearestStations(original[0].latitude, original[0].longitude, original[0].elevation + 300, rows);
  assert.ok(picked.every(item => item.station.stn !== original[0].stn));
  assert.ok(picked.every(item => Math.abs(item.station.elevation - (original[0].elevation + 300)) < 300));
});

test('wind direction is decomposed as U=-WS*sin(WD), V=-WS*cos(WD)', () => {
  const point = original[0];
  const result = interpolateWind(point.latitude, point.longitude, null, [
    { stn: point.stn, TM: '202612081000', WD1: 90, WS1: 4, TA: 20, HM: 50, PA: 1000 }
  ]);
  assert.ok(Math.abs(result.wind_speed_10m - 4) < 1e-9);
  assert.ok(Math.abs(result.wind_direction_10m - 90) < 1e-9);
  assert.equal(result.stations.length, 1);
});

test('CSV parser accepts KMA comma output and keeps required fields', () => {
  const rows = parseAwsRows('# AWS\nTM,STN,LON,LAT,HT,WD1,WS1,TA,HM,PA\n202612081000,1,127,37,10,270,3,18,55,1005');
  assert.deepEqual(rows[0], { stn: 1, TM: '202612081000', WD1: 270, WS1: 3, TA: 18, HM: 55, PA: 1005 });
});

test('AWS official YYMMDDHHMI header and fixed-width fields are accepted', () => {
  const rows = parseAwsRows('#START7777\n# YYMMDDHHMI STN WD1 WS1 TA HM PA\n202612081112 42 90 4 19 51 1002');
  assert.deepEqual(rows[0], { stn: 42, TM: '202612081112', WD1: 90, WS1: 4, TA: 19, HM: 51, PA: 1002 });
});

test('AWS request time uses the latest confirmed KST minute, two minutes before now', () => {
  assert.equal(kstStamp(new Date('2026-12-09T02:14:28.000Z')), '202612091112');
});
