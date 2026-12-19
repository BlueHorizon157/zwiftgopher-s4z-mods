// Placing the rider in the plan (docs/REVAMP_PLAN.md 6.2): the timing line's plan metre
// from the event's length, the file's start_line_m as the fallback, and what counts as a
// plan for another distance.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planMetre, lineOffsetM, lineInPlanM, mismatchM, eventLengthFor, LINE_MAX_M} from '../pages/src/engine/align.mjs';

const plan = {lengthM: 10710, startLineM: 0};
const tick = (eventDistance, remainingEnd) => ({state: {eventDistance, eventSubgroupId: 1}, remainingMetric: 'distance', remainingEnd});

test('the line is the plan length minus the event length', () => {
    assert.equal(lineOffsetM(tick(0, 10610), plan), 100);
    assert.equal(lineInPlanM(tick(0, 10610), plan), 100);
    assert.equal(planMetre(tick(0, 10610), {plan}), 100);
    assert.equal(planMetre(tick(500, 10610), {plan, offsetM: 10}), 610);
    assert.equal(mismatchM(tick(0, 10610), plan), null);
});

test('without an event length the file places the line; 0 without a line', () => {
    const noLength = d => ({state: {eventDistance: d, eventSubgroupId: 1}});
    assert.equal(planMetre(noLength(40), {plan: {...plan, startLineM: 30}}), 70);
    assert.equal(planMetre(noLength(40), {plan: {lengthM: 10710, startLineM: null}}), 40);
    assert.equal(planMetre(noLength(40), {}), 40);
});

test('a plan for another distance is a mismatch and the file\'s line is the fallback', () => {
    const lap = {lengthM: 22422, startLineM: 0};            // one lap planned, 16.15 km raced
    assert.equal(mismatchM(tick(0, 16150), lap), 16150 - 22422);
    assert.equal(lineOffsetM(tick(0, 16150), lap), null);
    assert.equal(planMetre(tick(100, 16150), {plan: lap}), 100);
    assert.equal(mismatchM(tick(0, 10900), plan), 190);     // the event longer by 1.8 %
    assert.equal(mismatchM(tick(0, 10710 - LINE_MAX_M), plan), null);
    assert.equal(mismatchM(tick(0, 10710 - LINE_MAX_M - 1), plan), -(LINE_MAX_M + 1));
});

test('the course, once locked, places the rider; the mode says whether the line was matched, given or assumed', async () => {
    const {alignmentOf, planMetre: pm} = await import('../pages/src/engine/align.mjs');
    const tk = (ed, extra = {}) => ({state: {eventDistance: ed, eventSubgroupId: 1}, ...extra});
    const planNoLine = {lengthM: 10710, startLineM: null};
    const planFile = {lengthM: 10710, startLineM: 0};
    assert.equal(alignmentOf(tk(40), planNoLine).mode, 'start');
    assert.equal(alignmentOf(tk(40), planFile).mode, 'line');
    assert.equal(alignmentOf(tk(40), planFile).lineM, 0);
    const locked = {locked: true, lineM: 160.2, residualM: -0.3};
    // The road has the line 160 m from where the file has it: matched, and the rider is told.
    assert.deepEqual(alignmentOf(tk(40), planFile, locked), {mode: 'course', locked: true, lineM: 160.2, residualM: -0.3, outOfStepM: 160.2, unmatched: false});
    // A line the planner measured to a few metres is in step; so is a plan made longer than the
    // event by its run to the line (the line is then plan length less event length).
    assert.equal(alignmentOf(tk(40), planFile, {locked: true, lineM: 6.5, residualM: 0}).outOfStepM, null);
    assert.equal(alignmentOf(tk(40, {remainingMetric: 'distance', remainingEnd: 10550}), planFile, locked).outOfStepM, null);
    assert.equal(alignmentOf(tk(40), planFile, {locked: true, lineM: -120, residualM: 0}).outOfStepM, -120);
    // A plan with a course that has not matched well into the event says so; without a course,
    // before then, or outside an event it does not.
    const withCourse = {...planFile, course: {count: 2}};
    assert.equal(alignmentOf(tk(900), withCourse).unmatched, true);
    assert.equal(alignmentOf(tk(300), withCourse).unmatched, false);
    assert.equal(alignmentOf(tk(900), planFile).unmatched, false);
    assert.equal(alignmentOf({state: {eventDistance: 900}}, withCourse).unmatched, false);
    // In the event the course metre places the rider; outside one, or without a lock, the rule does.
    assert.equal(pm(tk(40), {plan: planFile, courseM: 201}), 201);
    assert.equal(pm(tk(40), {plan: planFile, courseM: null}), 40);
    assert.equal(pm({state: {distance: 500}}, {plan: planFile, courseM: 201, anchorDistanceM: 300}), 200, 'outside an event the course is not used');
});

test('an event length belongs to the tick\'s category only when Sauce reports it as the event\'s', () => {
    const t = (remainingType, eventSubgroupId, remainingEnd = 18069.2) => ({state: {eventSubgroupId}, remainingMetric: 'distance', remainingType, remainingEnd});
    assert.equal(eventLengthFor(t('event', 7440397)), '7440397');
    assert.equal(eventLengthFor(t('route', 7440397)), null, 'a route length in the pen (the warm-up still reported)');
    assert.equal(eventLengthFor(t('route', 0)), null, 'a free ride');
    assert.equal(eventLengthFor(t('event', 0)), null, 'no category');
    assert.equal(eventLengthFor(t(undefined, 7440397)), '7440397', 'a Sauce without the type: the subgroup decides');
    assert.equal(eventLengthFor({state: {eventSubgroupId: 1}, remainingMetric: 'time', remainingType: 'event', remainingEnd: 3600}), null, 'a race by time has no length');
});

test('a plan with the road before the route data starts at the line, and is longer than its event by that road', () => {
    const road = {lengthM: 20308, startLineM: 0, approachM: 212.7};
    assert.equal(lineOffsetM(tick(0, 20102), road), null);
    assert.equal(lineInPlanM(tick(0, 20102), road), 0);
    assert.equal(planMetre(tick(300, 20102), {plan: road}), 300);
    assert.equal(planMetre(tick(5000, 20102), {plan: road, aheadM: 212.7}), 5212.7);
    assert.equal(planMetre(tick(5000, 20102), {plan: {...road, approachM: 0}, aheadM: 212.7}), 5206, 'a plan without it is in the route\'s own metres');
    assert.equal(mismatchM(tick(0, 20102), road), null);
    // One lap of it planned, two raced: still a plan for another distance.
    assert.ok(mismatchM(tick(0, 39589), road) > 19000);
    assert.ok(mismatchM(tick(0, 9000), road) < -11000);
});
