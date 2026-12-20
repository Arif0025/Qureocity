import test from 'node:test';
import assert from 'node:assert/strict';
import { noVisit, toggleVisit, visitMode } from '../src/lib/childVisit.ts';
import { overdueTime } from '../src/lib/visitTime.ts';

test('saving a child is independent of visits and membership', () => {
  assert.equal(visitMode(noVisit, false, false), 'none');
  const planOnly = toggleVisit(noVisit, 'membership', false, false);
  assert.equal(visitMode(planOnly, false, false), 'none');
  assert.equal(planOnly.membership, true);
  assert.equal(visitMode(toggleVisit(planOnly, 'checkIn', false, false), false, false), 'membership');
});

test('changing from a pass to a membership and back clears conflicting selections', () => {
  const walkIn = {...toggleVisit(noVisit, 'checkIn', false, false), passId:'pass'};
  assert.equal(visitMode(walkIn, false, false), 'day-pass');
  const both = toggleVisit(walkIn, 'membership', false, false);
  assert.equal(visitMode(both, false, false), 'membership');
  assert.equal(both.passId, undefined);
  const selected = {...both, plan:{id:'monthly'}};
  assert.equal(toggleVisit(selected, 'checkIn', false, false).plan.id, 'monthly');
  const back = toggleVisit(selected, 'membership', false, false);
  assert.deepEqual(back, {checkIn:true, membership:false});
  assert.equal(walkIn.passId, 'pass');
});

test('an active member checks in with membership for both roles', () => {
  for (const staff of [true, false]) {
    assert.equal(visitMode({checkIn:true,membership:false}, true, staff), 'membership');
    assert.equal(visitMode({checkIn:true,membership:true}, true, staff), 'membership');
  }
});

test('a pending staff request never charges a day pass or consumes a visit', () => {
  const request = toggleVisit({checkIn:true, membership:false, passId:'pass'}, 'membership', false, true);
  assert.deepEqual(request,{checkIn:false,membership:true});
  assert.equal(visitMode(request,false,true), 'none');
  assert.equal(visitMode({...request,checkIn:true},false,true), 'approval');
});

test('overdue timer shows elapsed minutes including the first minute and long visits', () => {
  assert.equal(overdueTime(0).label,'<1m');
  assert.equal(overdueTime(59999).label,'<1m');
  assert.equal(overdueTime(60000).spoken,'1 minute over');
  assert.equal(overdueTime(12*60000+750).label,'+12m');
  assert.equal(overdueTime(95*60000).label,'+95m');
});
