import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measureRoute, positionAt } from '../src/group/groupRide.ts';
import { limits } from '../src/live/protocol.ts';
import { gpxToRoute, planToGpx, rideToGpx } from '../src/plan/gpx.ts';
import { distanceBetween } from '../src/ride.ts';

const coordinates = [[18.52, 73.85], [18.525, 73.845], [18.535, 73.84], [18.525, 73.845], [18.55, 73.83]];
const meters = measureRoute({ coordinates }).meters;
const plan = {
  name: 'Rain & <chai> "run" 🏍',
  meetAt: Date.UTC(2027, 0, 3, 1, 0),
  meetPlace: 'Joshi’s, near Gate 2 & bridge',
  route: {
    id: 'r', name: 'Lonavala', region: 'Maharashtra', start: 'Pune', meters, seconds: 5400, coordinates,
    roads: [{ at: 0, name: 'NH48' }], turns: [{ at: 0, kind: 'left', text: 'Turn left' }],
  },
  stops: [
    { id: 'a', label: 'HP & Sons', kind: 'fuel', distance: 1000.25 },
    // On the stretch that is ridden twice.
    { id: 'b', label: 'Regroup', kind: 'regroup', distance: 2600 },
  ],
};

const track = (points) => `<trk><trkseg>${points.map(([lat, lon]) => `<trkpt lat="${lat}" lon="${lon}"/>`).join('')}</trkseg></trk>`;
const gpx = (content) => `<?xml version="1.0"?><gpx version="1.1">${content}</gpx>`;

test('a plan comes back from its own file with the same name, meeting, stops and line', () => {
  const again = gpxToRoute(planToGpx(plan), 'file');
  for (const key of ['name', 'meetAt', 'meetPlace']) assert.equal(again[key], plan[key]);
  for (const key of ['name', 'region', 'start', 'seconds', 'coordinates']) {
    assert.deepEqual(again.route[key], plan.route[key]);
  }
  assert.ok(Math.abs(again.route.meters - meters) < 0.01);
  const withoutId = ({ id, ...stop }) => stop;
  assert.deepEqual(again.stops.map(withoutId), plan.stops.map(withoutId));
  assert.equal(new Set(again.stops.map(({ id }) => id)).size, 2);
  assert.equal(again.route.turns, undefined);
  assert.equal(again.route.roads[0].at, 0);
});

test('a plan without a name, meeting or stops still makes a useful file', () => {
  const again = gpxToRoute(planToGpx({ ...plan, name: '', meetAt: null, meetPlace: '', stops: [] }), 'file');
  assert.deepEqual([again.name, again.meetAt, again.meetPlace, again.stops], ['Pune to Lonavala', null, '', []]);
});

test('files from other apps work: prefixes, CDATA, entities, comments, segments and nearby waypoints', () => {
  const { name, route, stops } = gpxToRoute(`\uFEFF<?xml version='1.0' encoding='UTF-8'?>
    <!DOCTYPE gpx [ <!ENTITY big "aaaa"> ]>
    <!-- <trkpt lat="1" lon="1"/> -->
    <g:gpx xmlns:g="http://www.topografix.com/GPX/1/1" creator="a > b">
      <g:metadata><g:author><g:name>Someone</g:name></g:author></g:metadata>
      <g:wpt lat="18.5301" lon="73.8401"><g:name>Shell petrol pump</g:name></g:wpt>
      <g:wpt lat='18.5201' lon='73.8501'><g:name>Caf&#233; Goodluck</g:name><g:sym>Restaurant</g:sym></g:wpt>
      <g:wpt lat="28.6" lon="77.2"><g:name>Delhi</g:name></g:wpt>
      <g:trk><g:name><![CDATA[Ghats & <curves>]]> &big;</g:name>
        <g:trkseg>
          <g:trkpt lat="18.52" lon="73.85"><g:ele>560</g:ele><g:extensions><x:name>no</x:name></g:extensions></g:trkpt>
          <g:trkpt lon="73.84" lat="18.53" />
          <g:trkpt lat="" lon="73.84"/><g:trkpt lat="0" lon="0"/><g:trkpt lat="95" lon="73"/>
        </g:trkseg>
        <g:trkseg/>
        <g:trkseg><g:trkpt
          lat="18.55" lon="73.83"></g:trkpt></g:trkseg>
      </g:trk>
    </g:gpx>`, 'file');
  assert.equal(name, 'Ghats & <curves> &big;');
  assert.deepEqual(route.coordinates, [[18.52, 73.85], [18.53, 73.84], [18.55, 73.83]]);
  assert.deepEqual(stops.map(({ label, kind }) => [label, kind]), [['Café Goodluck', 'food'], ['Shell petrol pump', 'fuel']]);
  const placed = positionAt(measureRoute(route), stops[1].distance);
  assert.ok(distanceBetween(placed, { latitude: 18.5301, longitude: 73.8401 }) < 20);
});

test('the main track is used, joined with parts that carry on from it', () => {
  const file = gpx([
    track([[18.0, 73.0], [18.005, 73.0]]),
    track([[18.5, 73.5], [18.51, 73.5]]),
    track([[18.511, 73.5], [18.52, 73.5]]),
  ].join(''));
  assert.deepEqual(gpxToRoute(file, 'My file').route.coordinates, [[18.5, 73.5], [18.51, 73.5], [18.511, 73.5], [18.52, 73.5]]);
  assert.equal(gpxToRoute(file, 'My file').name, 'My file');
});

test('a route is read when there is no track, including the road Garmin keeps in extensions', () => {
  const { name, route } = gpxToRoute(gpx(`<rte><name>Old</name>
    <rtept lat="18.5" lon="73.5"><name>Start</name><extensions><gpxx:rpt lat="18.505" lon="73.5"/></extensions></rtept>
    <rtept lat="18.51" lon="73.5"/></rte>`), 'file');
  assert.equal(name, 'Old');
  assert.deepEqual(route.coordinates, [[18.5, 73.5], [18.505, 73.5], [18.51, 73.5]]);
});

test('files that cannot be ridden are refused with a clear reason', () => {
  for (const [xml, reason] of [
    ['', /not a GPX/],
    ['just some text', /not a GPX/],
    ['<!DOCTYPE html><html><body>Sign in</body></html>', /not a GPX/],
    ['<kml><Placemark/></kml>', /not a GPX/],
    [gpx('<wpt lat="18" lon="73"/>'), /no route/],
    [gpx(track([[18.5, 73.5]])), /no route/],
    [gpx(track([[18.5, 73.5], [18.50001, 73.5]])), /too short/],
    [gpx('<rte><rtept lat="18.5" lon="73.5"/><rtept lat="19.5" lon="73.5"/></rte>'), /only has a few points/],
    [gpx(track(coordinates)).slice(0, -20), /damaged/],
    [gpx('<trk></rte>'), /damaged/],
    ['<gpx><trk a="', /damaged/],
    ['<gpx><!-- ', /damaged/],
    ['<gpx>'.repeat(200_000), /damaged/],
  ]) {
    assert.throws(() => gpxToRoute(xml, 'file'), (error) => error.kind === 'file' && reason.test(error.message), xml.slice(0, 60));
  }
});

test('long names and too many stops are cut to what the ride server accepts', () => {
  const waypoints = Array.from({ length: 5000 }, (_, index) => `<wpt lat="18.525" lon="73.845"><name>${index} ${'x'.repeat(500)}</name></wpt>`);
  const { name, stops } = gpxToRoute(gpx(`<metadata><name>${'y'.repeat(900)}</name></metadata>${waypoints.join('')}${track(coordinates)}`), 'f');
  assert.equal(stops.length, limits.stops);
  assert.ok([name, ...stops.map(({ label }) => label)].every(({ length }) => length <= 200));
});

test('a huge recording is reduced to the limit without losing its length or taking long', () => {
  // A winding road recorded every few meters for hundreds of kilometers.
  const points = Array.from({ length: 200_000 }, (_, index) => [
    (15 + index * 2e-5).toFixed(6), (74 + 0.005 * Math.sin(index / 300)).toFixed(6),
  ]);
  const xml = gpx(track(points));
  const started = performance.now();
  const { route } = gpxToRoute(xml, 'file');
  assert.ok(performance.now() - started < 5000);
  assert.ok(route.coordinates.length <= limits.routePoints);
  const original = measureRoute({ coordinates: points.map((pair) => pair.map(Number)) }).meters;
  assert.ok(Math.abs(route.meters - original) / original < 0.02, `${route.meters} of ${original}`);
});

test('a recorded ride keeps its times and its gaps', () => {
  const at = Date.UTC(2026, 11, 20, 2, 0);
  const point = (latitude, seconds, startsSegment) => (
    { latitude, longitude: 73.85, timestamp: at + seconds * 1000, startsSegment, distanceMeters: 0 }
  );
  const xml = rideToGpx({
    id: 1, startedAt: at, endedAt: at + 60_000, distanceMeters: 0,
    points: [point(18.52, 0, 1), point(18.521, 10, 0), point(18.53, 50, 1), point(18.531, 60, 0)],
  });
  assert.equal(xml.match(/<trkseg>/g).length, 2);
  assert.ok(xml.includes('<trkpt lat="18.521000" lon="73.850000"><time>2026-12-20T02:00:10.000Z</time></trkpt>'));
  assert.equal(gpxToRoute(xml, 'file').route.coordinates.length, 4);
});
