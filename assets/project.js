'use strict';

// Classic scripts also work when index.html is opened directly from disk.
const ScheduleProject = (() => {
  const VERSION = 2;
  const MAX_DAYS = 30;
  const MAX_EXTRAS = 300;
  const ROUND_COLOR = '#85c4ff';
  const ACTIVITY_COLOR = '#9caac0';
  const EVENTS = [
    ['333', '3×3×3 Cube'],
    ['222', '2×2×2 Cube'],
    ['444', '4×4×4 Cube'],
    ['555', '5×5×5 Cube'],
    ['666', '6×6×6 Cube'],
    ['777', '7×7×7 Cube'],
    ['333bf', '3×3×3 Blindfolded'],
    ['333fm', '3×3×3 Fewest Moves'],
    ['333oh', '3×3×3 One-Handed'],
    ['clock', 'Clock'],
    ['minx', 'Megaminx'],
    ['pyram', 'Pyraminx'],
    ['skewb', 'Skewb'],
    ['sq1', 'Square-1'],
    ['444bf', '4×4×4 Blindfolded'],
    ['555bf', '5×5×5 Blindfolded'],
    ['333mbf', '3×3×3 Multi-Blind'],
    ['fto', 'Face Turning Octahedron'],
  ];
  const EVENT_IDS = new Set(EVENTS.map(([id]) => id));
  const CUSTOM_ID = /^id-[a-z0-9-]+$/;
  const START_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

  function newId() {
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  function newDay(number) {
    return { id: newId(), name: 'Day ' + number, date: '', start: '09:00', items: [] };
  }

  function newLunch() {
    return { id: newId(), name: 'Lunch', duration: 60, autoLunch: true };
  }

  function newPlan() {
    return { total: null, capacity: null, attempts: {}, counts: {}, groups: {}, minutes: {}, dual: [], manual: [] };
  }

  function newProject() {
    return {
      version: VERSION,
      plan: newPlan(),
      name: 'My competition',
      startDate: '',
      events: {},
      extras: [
        { id: newId(), name: 'Tutorial for new competitors', duration: 20 },
        { id: newId(), name: 'Winners ceremony', duration: 20 },
        newLunch(),
      ],
      days: [newDay(1)],
    };
  }

  function roundId(event, round) {
    return event + '-r' + round;
  }

  function roundLabel(index, count) {
    return index === count - 1 ? 'Final' : 'Round ' + (index + 1);
  }

  function attemptId(id, attempt) {
    return attempt === 1 ? id : id + '-a' + attempt;
  }

  function activities(project) {
    const rounds = EVENTS.flatMap(([event, eventName]) => {
      const durations = project.events[event] || [];
      return durations.flatMap((duration, index) => {
        const round = index + 1;
        const id = roundId(event, round);
        const attempts = project.plan?.attempts?.[id] ?? 1;
        return Array.from({ length: attempts }, (_, i) => {
          const attempt = i + 1;
          const label = roundLabel(index, durations.length);
          const roundName = attempts === 1 ? label : label + ' / Attempt ' + attempt;
          return {
            id: attemptId(id, attempt), event, round, attempt, attempts, eventName, roundName,
            name: eventName + ' \u00b7 ' + roundName,
            duration,
            color: ROUND_COLOR,
          };
        });
      });
    });
    const extras = project.extras.map(activity => ({ ...activity, color: ACTIVITY_COLOR }));
    return [...rounds, ...extras];
  }

  function validDate(value) {
    if (value === '') return true;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }

  function offsetDate(value, offset) {
    if (!value) return '';
    const date = new Date(value + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  }

  function normalizeDates(project) {
    // Older v1 files only stored dates on individual days.
    if (project.startDate === undefined) {
      const firstDatedDay = project.days.findIndex(day => day.date);
      project.startDate = firstDatedDay < 0
        ? ''
        : offsetDate(project.days[firstDatedDay].date, -firstDatedDay);
    }

    project.days.forEach((day, index) => {
      day.date = offsetDate(project.startDate, index);
    });
  }

  function validDuration(value) {
    return Number.isInteger(value) && value >= 1 && value <= 1440;
  }

  function validName(value) {
    return typeof value === 'string' && value.length <= 200;
  }

  function validId(value) {
    return typeof value === 'string' && CUSTOM_ID.test(value);
  }

  function validateProject(project) {
    if (!project || typeof project !== 'object' || Array.isArray(project)) {
      throw new Error('Invalid project structure.');
    }
    if (project.version !== 1 && project.version !== VERSION) {
      throw new Error('Unsupported project version. This app opens version 1 and 2 projects.');
    }

    const { name, startDate, events, extras, days } = project;
    if (!validName(name) ||
        !events || typeof events !== 'object' || Array.isArray(events) ||
        !Array.isArray(extras) || extras.length > MAX_EXTRAS ||
        !Array.isArray(days) || days.length < 1 || days.length > MAX_DAYS) {
      throw new Error('Invalid project structure.');
    }
    if (startDate !== undefined && !validDate(startDate)) {
      throw new Error('Invalid competition start date.');
    }

    // See schemas/project-v2.schema.json for the file structure. The ID sets
    // also check uniqueness and references between different parts of a file.
    const { inactive = {} } = project.plan ?? {};
    if (!inactive || typeof inactive !== 'object' || Array.isArray(inactive) ||
        Object.keys(inactive).some(id => Object.hasOwn(events, id))) {
      throw new Error('Invalid inactive events.');
    }
    const allEvents = { ...inactive, ...events };
    const roundIds = new Set();
    const activityIds = new Set();
    for (const [event, durations] of Object.entries(allEvents)) {
      if (!EVENT_IDS.has(event) || !Array.isArray(durations) ||
          durations.length > 4 || !durations.every(validDuration)) {
        throw new Error('Invalid event or duration.');
      }
      durations.forEach((_, index) => {
        const id = roundId(event, index + 1);
        roundIds.add(id);
        if (events[event]) activityIds.add(id);
      });
    }

    for (const extra of extras) {
      if (!extra || !validId(extra.id) || activityIds.has(extra.id) ||
          (extra.autoLunch !== undefined && typeof extra.autoLunch !== 'boolean') ||
          !validName(extra.name) || !validDuration(extra.duration)) {
        throw new Error('Invalid activity.');
      }
      activityIds.add(extra.id);
    }

    if (project.version === VERSION || project.plan !== undefined) {
      const attempts = project.plan?.attempts ?? {};
      if (project.plan?.attempts === null || typeof attempts !== 'object' || Array.isArray(attempts)) {
        throw new Error('Invalid attempt settings.');
      }
      for (const [id, count] of Object.entries(attempts)) {
        const event = id.split('-')[0];
        const allowed = event === '333fm' ? [1, 3] : event === '333mbf' ? [1, 2, 3] : [];
        if (!roundIds.has(id) || !allowed.includes(count)) throw new Error('Invalid attempt count.');
        if (events[event]) {
          for (let n = 2; n <= count; n++) activityIds.add(attemptId(id, n));
        }
      }
      const positive = n => Number.isSafeInteger(n) && n > 0;
      const record = value => value && typeof value === 'object' && !Array.isArray(value);
      const { total, capacity, minutes, counts, groups = {}, manual, dual = [] } = project.plan || {};
      if (!record(project.plan) || !(total === null || positive(total)) || !(capacity === null || positive(capacity)) ||
          !record(minutes) || !record(counts) || !record(groups) || !Array.isArray(manual) ||
          !Object.entries(minutes).every(([id, n]) => EVENT_IDS.has(id) && validDuration(n)) ||
          ![...Object.entries(counts), ...Object.entries(groups)].every(([id, n]) => roundIds.has(id) && positive(n)) ||
          !Array.isArray(dual) || !dual.every(id => EVENT_IDS.has(id) && allEvents[id]?.length > 2) ||
          !manual.every(id => roundIds.has(id))) {
        throw new Error('Invalid round planning settings.');
      }
    }

    const dayIds = new Set();
    const scheduled = new Set();
    for (const day of days) {
      if (!day || !validId(day.id) || dayIds.has(day.id) ||
          !validName(day.name) || !validDate(day.date) ||
          typeof day.start !== 'string' || !START_TIME.test(day.start) ||
          !Array.isArray(day.items)) {
        throw new Error('Invalid day.');
      }
      dayIds.add(day.id);
      for (const id of day.items) {
        if (!activityIds.has(id) || scheduled.has(id)) {
          throw new Error('Missing or duplicated activity.');
        }
        scheduled.add(id);
      }
    }
  }

  function migrateV1(project) {
    // Development builds already saved planning data under version 1.
    if (!project.plan) {
      project.plan = newPlan();
      project.plan.manual = activities(project).filter(item => item.event).map(item => item.id);
    }
    project.version = VERSION;
  }

  function parseProject(json) {
    const project = JSON.parse(json);
    validateProject(project);
    if (project.version === 1) migrateV1(project);
    project.plan.attempts ??= {};
    project.plan.dual ??= [];
    project.plan.groups ??= {};
    normalizeDates(project);
    return project;
  }

  function serializeProject(project) {
    return JSON.stringify(project, null, 2);
  }

  return {
    EVENTS,
    MAX_DAYS,
    MAX_EXTRAS,
    ROUND_COLOR,
    activities,
    newDay,
    newLunch,
    newId,
    newProject,
    normalizeDates,
    parseProject,
    roundId,
    roundLabel,
    serializeProject,
    validDate,
    validDuration,
  };
})();
