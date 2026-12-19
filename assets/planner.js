'use strict';

// Mean share of registered competitors across Slovenian competitions with
// 3x3 in 2025-26. Each competition offering the event has equal weight.
const participation = {
  '333': 0.9769755637423381,
  '222': 0.8959943661068837,
  '444': 0.6888787479721954,
  '555': 0.5299284321343144,
  '666': 0.3588682196525334,
  '777': 0.33923803139489417,
  '333bf': 0.25574880593262944,
  '333oh': 0.5930866019752841,
  'clock': 0.5564074796855885,
  'minx': 0.48828403264367515,
  'pyram': 0.7915136205112006,
  'skewb': 0.6952586301897545,
  'sq1': 0.38528381573336895,
  '444bf': 0.10633484162895929,
  '555bf': 0.0767219708396179,
  '333mbf': 0.14132730015082956,
  // Planning assumptions for events without survey estimates.
  '333fm': 0.1,
  'fto': 0.5,
};

const groupMinutes = {
  '333': 20, '222': 15, '444': 22, '555': 25, '666': 25, '777': 25,
  '333bf': 20, '333oh': 20, clock: 20, minx: 25,
  pyram: 17, skewb: 17, sq1: 20, fto: 22,
};

function usesAttempts(event) {
  return event === '333fm' || event === '333mbf';
}

function defaultsToOneGroup(event) {
  return event === '444bf' || event === '555bf';
}

function ensurePlan(project) {
  if (project.plan) {
    project.plan.attempts ??= {};
    project.plan.dual ??= [];
    project.plan.groups ??= {};
    return;
  }
  // Preserve all durations in files saved before planning was available.
  const manual = activities(project).filter(item => item.event).map(item => item.id);
  project.plan = { total: null, capacity: null, attempts: {}, counts: {}, groups: {}, minutes: {}, dual: [], manual };
}

function setEventSelected(project, event, selected) {
  const inactive = project.plan.inactive ??= {};
  if (selected) {
    project.events[event] = inactive[event] ?? [30];
    delete inactive[event];
  } else {
    inactive[event] = project.events[event];
    delete project.events[event];
  }
}

function estimate(project, event, index) {
  const { total, capacity, counts, minutes } = project.plan;
  const id = roundId(event, index + 1);
  const automatic = index === 0 && project.events['333']?.length && total && participation[event]
    ? Math.max(1, Math.round(total * participation[event]))
    : null;
  const canDual = index === 1 && project.events[event].length > 2;
  const dualCount = canDual ? estimate(project, event, 0).count : null;
  const count = canDual && project.plan.dual.includes(event) ? dualCount : counts[id] ?? automatic;
  if (usesAttempts(event)) {
    const duration = 75;
    return { automatic, count, duration, targets: { count: automatic ?? dualCount, duration } };
  }
  const automaticGroups = defaultsToOneGroup(event) ? 1 :
    count && capacity ? Math.ceil(count / capacity) : null;
  const groups = project.plan.groups[id] ?? automaticGroups;
  const perGroup = minutes[event] ?? groupMinutes[event] ?? null;
  const duration = groups && perGroup ? Math.max(5, Math.round(groups * perGroup / 5) * 5) : null;
  return { automatic, count, groups, duration, perGroup, targets: {
    count: automatic ?? dualCount, groups: automaticGroups, duration,
  } };
}

// A null value requests a reset. Typing the calculated value has the same effect.
function setRoundValue(project, event, index, field, value) {
  const { plan } = project;
  const key = roundId(event, index + 1);
  const target = estimate(project, event, index).targets[field];
  const reset = value === null || value === target;
  if (field === 'duration') {
    plan.manual = plan.manual.filter(id => id !== key);
    if (!reset) {
      plan.manual.push(key);
      project.events[event][index] = value;
    }
  } else if (field === 'groups') {
    if (reset) delete plan.groups[key];
    else plan.groups[key] = value;
  } else {
    if (index === 1 && project.events[event].length > 2) {
      plan.dual = plan.dual.filter(id => id !== event);
      if (reset && target !== null) plan.dual.push(event);
    }
    if (reset) delete plan.counts[key];
    else plan.counts[key] = value;
  }
}

function recalculate(project) {
  ensurePlan(project);
  const { manual, counts } = project.plan;
  // Keep settings for unchecked events, but only recalculate selected rounds.
  const allEvents = { ...project.plan.inactive, ...project.events };
  project.plan.dual = project.plan.dual.filter(event => allEvents[event]?.length > 2);
  const retained = new Set();
  for (const [event, durations] of Object.entries(allEvents)) {
    durations.forEach((_, index) => {
      const id = roundId(event, index + 1);
      retained.add(id);
      if (!project.events[event] || manual.includes(id)) return;
      const { duration, perGroup } = estimate(project, event, index);
      // Keep the numeric project slot while minutes per group is blank.
      if (duration === null && !perGroup) return;
      durations[index] = validDuration(duration) ? duration : Math.max(5, Math.round(perGroup / 5) * 5);
    });
  }
  project.plan.manual = manual.filter(id => retained.has(id));
  for (const overrides of [counts, project.plan.groups, project.plan.attempts]) {
    for (const id of Object.keys(overrides)) {
      if (!retained.has(id)) delete overrides[id];
    }
  }
}
