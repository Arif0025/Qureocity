// Run locally with node --experimental-strip-types --test tests/widgets.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adminRows, widgetData, checkKey } from '../src/lib/widgetData.ts';
import { widgetConfig, refreshInterval } from '../src/lib/widgetConfig.ts';

test('admin rows retain deadlines and on-site punch times without contact details', () => {
  const at = '2026-12-15T10:00:00+05:30';
  const present = {employee_name:'Zee', role:'staff', status:'present', punch_in:at};
  const rows = adminRows([{child_name:'A',end_time:at,phone:'private'}], [
    present,{...present,role:'admin'},{...present,status:'left'},
    {...present,employee_name:'Ana',punch_in:null},
  ], widgetConfig.admin);
  assert.deepEqual(rows.kids,[{name:'A',end:at}]);
  assert.deepEqual(rows.staff,[{name:'Ana',punch:0},{name:'Zee',punch:Date.parse(at)}]);
  assert.equal(widgetConfig.admin.kidOrder,'urgency');
});

test('employee sees longest overdue first, then upcoming deadlines and untimed sessions', () => {
  const kids = [null, 20, -1, 5, -30].map(minutes => ({
    name: String(minutes), end: minutes == null ? null : new Date(Date.now() + minutes * 60000).toISOString(),
  }));
  const result = widgetData({role: 'staff', total: 10, kids, owner: 'private', onDuty: true}, [], widgetConfig.staff);
  assert.deepEqual(result.kids.map(k => k.name), ['-30','-1','5','20','null']);
  assert.equal(result.onDuty, true);
  assert.deepEqual(result.config.light, widgetConfig.staff.dark);
  assert.equal(result.total, 10);
  assert.equal('owner' in result, false);
});

test('admin can swap columns, hide kids and reverse staff without mutating the data', () => {
  const admin = widgetConfig.admin;
  const config = {...admin, staffFirst:true, staffOrder:'reverse', show:{...admin.show, kids:false}};
  const snapshot = {role:'admin', kids:[{name:'Hidden', end:null}], staff:['Amy','Zoe'], total:1, pending:2, checks:[]};
  const result = widgetData(snapshot, [], config);
  assert.deepEqual(result.staff, ['Zoe','Amy']);
  assert.deepEqual(snapshot.staff, ['Amy','Zoe']);
  assert.equal(result.config.staffFirst, true);
  assert.equal(JSON.stringify(result).includes('Hidden'), false);
  assert.equal(result.attention, 2);
  assert.deepEqual(result.config.light, admin.dark);
  assert.deepEqual(widgetData(snapshot, [], {...admin, theme:'light'}).config.dark, admin.light);
  assert.notDeepEqual(admin.dark, admin.light);
  assert.equal(result.kidCount, 1);
  assert.equal(result.staffCount, 2);
});

test('employee styling and labels travel with the data without altering punch state', () => {
  const staff = widgetConfig.staff;
  const config = {...staff, theme:'system', actionPosition:'top', warningMinutes:7, kidOrder:'name',
    labels:{...staff.labels, punchIn:'Scan in'}, sizes:{...staff.sizes, timer:18},
    dark:{...staff.dark, warning:'#FF8800'}};
  const snapshot = {role:'staff', kids:[{name:'Z',end:null},{name:'A',end:null}], onDuty:false, total:2};
  const result = JSON.parse(JSON.stringify(widgetData(snapshot, [], config)));
  assert.deepEqual(result.config, config);
  assert.equal(result.onDuty, false);
  assert.equal(result.kidCount, 2);
  assert.equal('staffCount' in result, false);
  assert.deepEqual(result.kids.map(k => k.name), ['A','Z']);
  assert.equal('staff' in result, false);
});

test('background refresh can be disabled or bounded to the cache lifetime', () => {
  for (const [minutes, expected] of [[null,null],[0,15],[30,30],[90,60],[NaN,15]]) {
    assert.equal(refreshInterval({...widgetConfig.admin, backgroundMinutes:minutes}), expected);
  }
});

test('admin count excludes dismissed checks and never persists finding details', () => {
  const finding = {day:'2026-12-15', kind:'staff', subject_id:'abc', details:{punches:[{id:'p'}]}};
  const result = widgetData({role:'admin', total:0, kids:[], staff:[], pending:3,
    checks:[finding, {...finding, subject_id:'xyz'}]}, [checkKey(finding)]);
  assert.equal(result.attention, 4);
  assert.equal('checks' in result, false);
});

test('Android offers the combined floor widget as a separate admin-only home screen choice', () => {
  const native = new URL('../modules/floor/android/src/main/', import.meta.url);
  const read = path => readFileSync(new URL(path, native), 'utf8');
  const manifest = read('AndroidManifest.xml');
  assert.match(manifest, /<receiver android:name="\.CombinedWidget"[^>]*android:enabled="false"[^>]*>[\s\S]*?android:resource="@xml\/qc_combined"\s*\/>\s*<\/receiver>/);
  assert.match(read('res/xml/qc_combined.xml'), /android:widgetCategory="home_screen"/);
  for (const receiver of ['AdminWidget', 'EmployeeWidget', 'StaffExpanded', 'StaffSmall']) {
    assert.ok(manifest.includes(`android:name=".${receiver}"`));
  }
});

test('Android clears rendered widget data without admin access when the cache has expired', () => {
  const module = readFileSync(new URL('../modules/floor/android/src/main/java/com/qureocity/floor/FloorModule.kt', import.meta.url), 'utf8');
  assert.match(module, /if \(!admin && snapshot\(ctx\)\?\.optString\("role"\) != "staff"\) publish\(ctx, null\)/);
});
