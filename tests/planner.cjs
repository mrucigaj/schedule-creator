const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const planner = vm.runInNewContext([
  source('assets/project.js'),
  'const { activities, roundId, validDuration } = ScheduleProject;',
  source('assets/planner.js'),
  '({ ...ScheduleProject, estimate, recalculate, setEventSelected })',
].join('\n'));

const project = planner.newProject();
project.events = { '222': [45] };
planner.recalculate(project);
const plan = project.plan;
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
