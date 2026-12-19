const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const planner = vm.runInNewContext([
  source('assets/project.js'),
  'const { activities, roundId, validDuration } = ScheduleProject;',
  source('assets/planner.js'),
  '({ ...ScheduleProject, estimate, recalculate, setEventSelected, setRoundValue })',
].join('\n'));

const oldProject = planner.newProject();
oldProject.version = 1;
delete oldProject.plan;
oldProject.events = { '222': [45] };
const project = planner.parseProject(JSON.stringify(oldProject));
planner.recalculate(project);
const plan = project.plan;
assert.equal(planner.parseProject(planner.serializeProject(project)).plan.capacity, null);
plan.capacity = 16;
plan.total = 100;
assert.equal(planner.estimate(project, '222', 0).count, null);
project.events['333'] = [30, 30];
plan.counts['333-r2'] = 17;
plan.minutes['333'] = 13;
planner.recalculate(project);
assert.equal(planner.estimate(project, '222', 0).count, 90);
assert.equal(project.events['222'][0], 45); // Legacy duration
assert.equal(project.events['333'][0], 90);
assert.equal(project.events['333'][1], 25);
assert.equal(planner.estimate(project, 'fto', 0).count, 50);
plan.manual = [];
plan.capacity = 20;
planner.recalculate(project);
assert.equal(project.events['222'][0], 75);
assert.equal(project.events['333'][1], 15);
plan.counts['222-r1'] = 40;
delete project.events['333'];
planner.recalculate(project);
assert.equal(project.events['222'][0], 30);
assert.equal(plan.counts['333-r2'], undefined);
const json = planner.serializeProject(project);
assert.equal(planner.serializeProject(planner.parseProject(json)), json);
const legacy = planner.parseProject(source('tests/fixtures/legacy-project-v1.json'));
const before = JSON.stringify(legacy.events);
planner.recalculate(legacy);
assert.equal(JSON.stringify(legacy.events), before);

// A dual second round tracks changes without losing the previous manual count.
project.events['333'] = [30, 30, 30];
plan.dual = ['333'];
plan.counts['333-r2'] = 32;
delete plan.minutes['333'];
planner.recalculate(project);
assert.equal(project.events['333'][0], 100);
assert.equal(project.events['333'][1], 100);
plan.counts['333-r1'] = 60;
planner.recalculate(project);
assert.equal(planner.estimate(project, '333', 1).count, 60);
assert.equal(project.events['333'][1], 60);
assert.equal(planner.parseProject(planner.serializeProject(project)).plan.dual[0], '333');
project.events['333'].pop();
planner.recalculate(project);
assert.equal(plan.dual.length, 0);
assert.equal(planner.estimate(project, '333', 1).count, 32);

// Unchecked events survive a save without becoming schedulable.
project.events['333'].push(35);
plan.manual.push('333-r3');
plan.dual.push('333');
plan.minutes['333'] = 17;
planner.setEventSelected(project, '333', false);
planner.recalculate(project);
const reopened = planner.parseProject(planner.serializeProject(project));
assert(!planner.activities(reopened).some(item => item.event === '333'));
reopened.days[0].items.push('333-r1');
assert.throws(() => planner.parseProject(planner.serializeProject(reopened)));
reopened.days[0].items.pop();
planner.setEventSelected(reopened, '333', true);
planner.recalculate(reopened);
assert.equal(planner.estimate(reopened, '333', 1).count, 60);
assert.equal(reopened.plan.counts['333-r2'], 32);
assert.equal(reopened.plan.minutes['333'], 17);
assert.equal(reopened.events['333'][2], 35);

// Group overrides drive automatic durations independently of fixed times.
reopened.plan.groups['333-r3'] = 3;
reopened.plan.groups['333-r1'] = 5;
planner.recalculate(reopened);
assert.equal(reopened.events['333'][2], 35);
assert.equal(reopened.events['333'][0], 85);
assert.equal(planner.parseProject(planner.serializeProject(reopened)).plan.groups['333-r1'], 5);
delete reopened.plan.groups['333-r1'];
reopened.events['333'].pop();
planner.recalculate(reopened);
assert.equal(reopened.plan.groups['333-r3'], undefined);
assert.equal(planner.estimate(reopened, '333', 0).groups, Math.ceil(60 / reopened.plan.capacity));

// Both a reset click and an exact manual match restore tracking.
const sample = planner.newProject();
planner.recalculate(sample);
sample.events = { '333': [30, 30, 30] };
sample.plan.total = 100;
sample.plan.capacity = 20;
sample.plan.manual = [];
function editRound(field, value, index = 0) {
  planner.setRoundValue(sample, '333', index, field, value);
  planner.recalculate(sample);
}
editRound('count', 70);
editRound('groups', 6);
assert.equal(sample.events['333'][0], 120);
editRound('duration', 55);
editRound('groups', 4);
assert.equal(sample.plan.groups['333-r1'], undefined);
assert.equal(sample.events['333'][0], 55);
editRound('duration', 80);
editRound('count', 98);
assert.equal(sample.events['333'][0], 100);
editRound('count', 98, 1);
sample.plan.total = 60;
planner.recalculate(sample);
assert.equal(planner.estimate(sample, '333', 1).count, 59);
assert.equal(sample.events['333'][0], 60);
editRound('count', 12, 1);
assert.equal(sample.plan.dual.length, 0);
editRound('count', null, 1);
assert.equal(planner.estimate(sample, '333', 1).count, 59);
editRound('groups', 7);
editRound('duration', 25);
editRound('duration', null);
assert.equal(sample.events['333'][0], 140);
editRound('groups', null);
assert.equal(sample.events['333'][0], 60);

// Large blindfolded events default to one group regardless of capacity.
for (const event of ['444bf', '555bf']) {
  const draft = planner.newProject();
  planner.recalculate(draft);
  draft.plan.capacity = 16;
  draft.events[event] = [30, 30];
  planner.setRoundValue(draft, event, 0, 'count', 18);
  planner.recalculate(draft);
  assert.equal(planner.estimate(draft, event, 0).groups, 1);
  assert.equal(planner.estimate(draft, event, 1).groups, 1);
  planner.setRoundValue(draft, event, 0, 'groups', 2);
  assert.equal(planner.estimate(draft, event, 0).duration, null);
  draft.plan.minutes[event] = 42;
  planner.recalculate(draft);
  assert.equal(draft.events[event][0], 85);
  planner.setRoundValue(draft, event, 0, 'duration', 95);
  planner.setRoundValue(draft, event, 0, 'groups', 3);
  planner.recalculate(draft);
  const saved = planner.parseProject(planner.serializeProject(draft));
  planner.recalculate(saved);
  assert.equal(saved.events[event][0], 95);
  assert(saved.plan.manual.includes(event + '-r1'));
  assert(!saved.plan.manual.includes(event + '-r2'));
  planner.setRoundValue(saved, event, 0, 'duration', null);
  assert(!saved.plan.manual.includes(event + '-r1'));
  planner.recalculate(saved);
  assert.equal(saved.events[event][0], 125);
  delete saved.plan.minutes[event];
  assert.equal(planner.estimate(saved, event, 0).duration, null);
}

for (const event of ['333fm', '333mbf']) {
  const draft = planner.newProject();
  planner.recalculate(draft);
  draft.events = { '333': [30], [event]: [30, 30] };
  draft.plan.total = 100;
  draft.plan.capacity = 16;
  const key = event + '-r1';
  const estimate = planner.estimate(draft, event, 0);
  assert.equal(estimate.count, event === '333fm' ? 10 : 14);
  assert.equal(estimate.groups, undefined);
  assert.equal(estimate.duration, 75);
  planner.recalculate(draft);
  assert.equal(draft.events[event][0], 75);
  if (event === '333mbf') planner.setRoundValue(draft, event, 0, 'duration', 90);
  draft.plan.attempts[key] = 3;
  planner.recalculate(draft);
  const items = planner.activities(draft).filter(item => item.event === event);
  assert.equal(items.length, 4);
  assert.equal(items[0].id, key);
  assert(items.slice(0, 3).every(item => item.duration === (event === '333fm' ? 75 : 90)));
  draft.days[0].items = [key];
  draft.days.push(planner.newDay(2));
  draft.days[1].items = [key + '-a2', key + '-a3'];
  const saved = planner.parseProject(planner.serializeProject(draft));
  assert.equal(saved.plan.attempts[key], 3);
  assert.equal(saved.days[1].items[1], key + '-a3');
  saved.plan.attempts[key] = 1;
  assert.throws(() => planner.parseProject(JSON.stringify(saved)));
  saved.days[1].items = [];
  saved.plan.attempts[key] = event === '333fm' ? 2 : 4;
  assert.throws(() => planner.parseProject(JSON.stringify(saved)));
  draft.events[event].pop();
  draft.plan.attempts[event + '-r2'] = 3;
  planner.recalculate(draft);
  assert.equal(draft.plan.attempts[event + '-r2'], undefined);
}
