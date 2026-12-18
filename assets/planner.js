'use strict';

// Mean share of registered competitors across Slovenian competitions with
// 3x3 in 2025–26. Each competition offering the event has equal weight.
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
  'fto': 0.5,
};

const groupMinutes = {
  '333': 20, '222': 15, '444': 22, '555': 25, '666': 25, '777': 25,
  '333bf': 20, '333fm': 70, '333oh': 20, clock: 20, minx: 25,
  pyram: 17, skewb: 17, sq1: 20, '444bf': 60, '555bf': 60,
  '333mbf': 75, fto: 22,
};

function ensurePlan(project) {
  if (project.plan) {
    project.plan.dual ??= [];
    return;
  }
  // Preserve all durations in files saved before planning was available.
  const manual = activities(project).filter(item => item.event).map(item => item.id);
  project.plan = { total: null, capacity: 16, counts: {}, minutes: {}, dual: [], manual };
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
  const dual = index === 1 && project.events[event].length > 2 && project.plan.dual.includes(event);
  const count = dual ? estimate(project, event, 0).count : counts[id] ?? automatic;
  const groups = count ? Math.ceil(count / capacity) : null;
  const perGroup = minutes[event] ?? groupMinutes[event];
  const duration = groups ? Math.max(5, Math.round(groups * perGroup / 5) * 5) : null;
  return { automatic, count, groups, duration, perGroup };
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
      durations[index] = validDuration(duration) ? duration : Math.max(5, Math.round(perGroup / 5) * 5);
    });
  }
  project.plan.manual = manual.filter(id => retained.has(id));
  for (const id of Object.keys(counts)) {
    if (!retained.has(id)) delete counts[id];
  }
}
