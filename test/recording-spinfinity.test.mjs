// Spinfinity, 2026-12-19 (CTT event 5777372): the timing line is 213 m before the route data. Zwift's
// event distance runs from the line, stands still for 22 s until the rider's place on the route has
// caught up, then is the route's own metre. 0.9.10 looked for the line no more than 150 m before the
// plan, so it took a later pass of the same street for it and ran every target 1.1 km out. Raced with
// the plan of the day (no road before the route data) and with the planner's plan since, which has it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createEngine} from '../pages/src/engine/engine.mjs';
import {normalisePlan} from '../pages/src/engine/plan.mjs';
import {bannerWords} from '../pages/src/views/banner-words.mjs';
import {boundariesOf} from '../pages/src/views/field-units.mjs';
import {parseJsonl, metaOf} from '../pages/src/replay.mjs';

const dir = new URL('./fixtures/recordings/', import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name, dir), 'utf8'));
const recording = parseJsonl(gunzipSync(readFileSync(new URL('spinfinity-2026-12-19.jsonl.gz', dir))).toString('utf8'));
const meta = metaOf(recording);
const info = recording.find(r => r.ch === 'rpc').d.result;
const home = recording.filter(r => r.ch === 'athlete/watching');
const ofTheDay = read('spinfinity-2026-12-19.plan.json');
const withRoad = read('spinfinity-2026-12-19.planner.plan.json');
const APPROACH_M = withRoad.route.approach_m;
const STOOD_AT_M = 591.6;

/** Where the rider was, in metres of the plan with the road: by event distance, or by the ride while that stood still. */
function trueMetre(s) {
    if (s.eventDistance < STOOD_AT_M - 0.5) {
        return s.eventDistance;
    }
    return s.eventDistance < STOOD_AT_M + 0.5 ? Math.min(s.distance, STOOD_AT_M + APPROACH_M) : s.eventDistance + APPROACH_M;
}

function replay(rawPlan, {fromS = null, roadInPlan = true} = {}) {
    const plan = normalisePlan(rawPlan);
    const engine = createEngine({plan, prefs: {smoothingSec: 0}});
    const ticks = [];
    let told = false;
    for (const row of home) {
        const s = row.d.state;
        if (fromS != null && s.time < fromS) {
            continue;
        }
        engine.tick(row.d, meta.startedAt + row.t);
        if (!told) {
            told = true;
            engine.event('eventInfo', {subgroupId: String(info.id), kind: 'tt', startMs: info.eventSubgroupStart, name: info.name}, meta.startedAt + row.t);
        }
        const v = engine.view();
        if (v.status === 'racing') {
            const at = trueMetre(s) - (roadInPlan ? 0 : APPROACH_M);
            ticks.push({s: s.time, ed: s.eventDistance, errM: v.race.planM - at, locked: v.race.alignment.locked, view: v});
        }
    }
    return {engine, plan, ticks, log: engine.view().log.map(l => l.msg)};
}
const worst = ticks => Math.max(...ticks.map(t => Math.abs(t.errM)));
const matched = log => log.filter(m => /^Course matched/.test(m));

test('fixture: the event is 20,102 m, stands still at 591.6 m, and the two plans are 20,073 m and 20,308 m', () => {
    assert.equal(home[100].d.remainingEnd, 20102);
    const still = home.map(r => r.d.state).filter(s => Math.abs(s.eventDistance - STOOD_AT_M) < 0.2);
    assert.ok(still.at(-1).distance - still[0].distance > 180 && still.at(-1).time - still[0].time > 18);
    assert.equal(ofTheDay.route.line_source, 'rule');
    assert.ok(Math.abs(ofTheDay.route.finish_m - 20073) < 1 && !('approach_m' in ofTheDay.route));
    assert.equal(withRoad.route.line_source, 'pens');
    assert.ok(Math.abs(withRoad.route.finish_m - 20308) < 2 && Math.abs(APPROACH_M - 213) < 2);
});

test('the plan of the day: the line is found before the plan starts, once, and the targets follow the road', () => {
    const {engine, ticks, log} = replay(ofTheDay, {roadInPlan: false});
    assert.deepEqual(matched(log).length, 1, log.join(' | '));
    assert.match(matched(log)[0], /^Course matched: the timing line is 2[01]\d m before the plan starts$/);
    assert.ok(!log.some(m => /Course lost/.test(m)));
    const on = ticks.filter(t => t.locked);
    assert.ok(on[0].s < 40, `locked ${on[0].s} s after the line (the plan starts 22 s after it)`);
    assert.ok(worst(on) < 20, `at most ${worst(on).toFixed(1)} m out (0.9.10: 1.1 km)`);
    const v = ticks.find(t => t.s >= 300).view;
    assert.ok(Math.abs(v.race.alignment.outOfStepM + 212) < 6, 'the rider is told the plan starts late');
    assert.match(bannerWords(v).text, /^plan off by 2[01]\d m$/);
    assert.equal(engine.view().status, 'finished');
    assert.ok(Math.abs(engine.state.finishS - 2152) < 2, `finish ${engine.state.finishS}`);
});

test('a plan with the road: matched at its own metre 0 from the first seconds to the finish, through the standstill', () => {
    const {engine, ticks, log} = replay(withRoad);
    assert.equal(matched(log).length, 1, log.join(' | '));
    assert.ok(!log.some(m => /Course lost|out of step|differs/.test(m)), log.join(' | '));
    const on = ticks.filter(t => t.locked);
    assert.ok(on[0].s <= 12, `locked ${on[0].s} s after the line`);
    assert.equal(on.length, ticks.length - ticks.indexOf(on[0]), 'locked from then on');
    assert.ok(worst(ticks) < 16, `at most ${worst(ticks).toFixed(1)} m out`);
    const sorted = ticks.map(t => Math.abs(t.errM)).sort((a, b) => a - b);
    assert.ok(sorted[Math.floor(sorted.length / 2)] < 5, `median ${sorted[Math.floor(sorted.length / 2)].toFixed(1)} m`);
    assert.equal(engine.view().status, 'finished');
    assert.ok(Math.abs(engine.state.finishS - 2152) < 2, `finish ${engine.state.finishS}`);
});

test('a plan with the road is the plan for this race: no notice, though it is 206 m longer than the event', () => {
    const {ticks} = replay(withRoad);
    for (const t of ticks) {
        assert.equal(t.view.event.mismatchM, null);
        assert.equal(t.view.race.alignment.outOfStepM, null);
        assert.ok(!/plan off|not matched/.test(bannerWords(t.view).text), `at ${t.s} s: ${bannerWords(t.view).text}`);
    }
});

test('a plan with the road: the finish is the plan\'s end from the first seconds, not 213 m short of it', () => {
    const {plan, ticks} = replay(withRoad);
    for (const t of ticks.filter(x => x.ed < 20000)) {
        assert.ok(Math.abs(t.view.race.finishM - plan.lengthM) < 25, `at ${t.s} s the finish is at ${t.view.race.finishM.toFixed(0)} of ${plan.lengthM}`);
    }
});

test('the window opened mid-race, after the standstill: the plan with the road is in step', () => {
    const {ticks, log} = replay(withRoad, {fromS: 600});
    assert.equal(matched(log).length, 1);
    assert.match(matched(log)[0], /^Course matched: the timing line is -?0 m into the plan$/);
    const on = ticks.filter(t => t.locked);
    assert.ok(on[0].s < 610 && worst(on) < 16, `at most ${worst(on).toFixed(1)} m out`);
    assert.ok(on.every(t => t.view.race.alignment.outOfStepM == null), 'no notice');
    assert.ok(on.every(t => Math.abs(t.view.race.finishM - normalisePlan(withRoad).lengthM) < 25), 'the finish is the plan\'s end');
});

test('the window opened mid-race: the plan of the day is the route\'s own metres from there', () => {
    const {ticks} = replay(ofTheDay, {fromS: 600, roadInPlan: false});
    const on = ticks.filter(t => t.locked);
    assert.ok(on[0].s < 610 && worst(on) < 16, `at most ${worst(on).toFixed(1)} m out`);
});

test('the field\'s sectors: the plan\'s boundaries in event metres leave the road out, with either plan', () => {
    for (const [raw, roadM] of [[withRoad, APPROACH_M], [ofTheDay, 0]]) {
        const {plan, ticks} = replay(raw, {roadInPlan: roadM > 0});
        const b = boundariesOf(ticks.find(t => t.s >= 300).view, plan);
        const k = plan.routeMPerGameM;
        const last = plan.intervals.at(-1).endM;
        assert.ok(Math.abs(b.at(-1) - (last - roadM) / k) < 12, `${b.at(-1).toFixed(0)} for ${((last - roadM) / k).toFixed(0)}`);
    }
});
