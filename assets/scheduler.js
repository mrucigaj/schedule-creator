'use strict';

const {
  EVENTS, MAX_DAYS, MAX_EXTRAS, activities,
  newDay, newLunch, newId, newProject, normalizeDates, parseProject, roundId, roundLabel,
  serializeProject, validDate, validDuration,
} = ScheduleProject;
// Keep the original key so existing browser saves pass through the importer.
const STORAGE_KEY = 'wca-schedule-studio-v1';
const MAX_FILE_BYTES = 2_000_000;
const history = [];
const byId = id => document.getElementById(id);

let state = newProject();
let dragId = null;
let zoom = 1;
let toastTimer;

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value).replace(/[&<>"']/g, character => entities[character]);
}

function restoreProject() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) state = parseProject(saved);
  } catch {
    byId('status').textContent = 'Saved browser data could not be loaded. Open a project backup if needed.';
  }
}

function persist() {
  const status = byId('status');
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    const timestamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    status.textContent = 'Saved in this browser \u00b7 ' + timestamp;
  } catch {
    status.textContent = 'Browser saving unavailable \u2014 use Save project.';
  }
}

function normalizeRoundOrder() {
  const byActivityId = new Map(activities(state).map(activity => [activity.id, activity]));

  // Keep the slots chosen for an event, but put its rounds in chronological order.
  for (const [event] of EVENTS) {
    const slots = [];
    for (const day of state.days) {
      day.items.forEach((id, index) => {
        if (byActivityId.get(id)?.event === event) slots.push({ day, index, id });
      });
    }

    const rounds = slots.map(slot => byActivityId.get(slot.id));
    rounds.sort((a, b) => a.round - b.round || a.attempt - b.attempt);
    slots.forEach(({ day, index }, slotIndex) => {
      day.items[index] = rounds[slotIndex].id;
    });
  }
}

function change(update, refresh = render) {
  history.push(JSON.stringify(state));
  if (history.length > 60) history.shift();
  update();
  recalculate(state);

  const activityIds = new Set(activities(state).map(activity => activity.id));
  for (const day of state.days) {
    day.items = day.items.filter(id => activityIds.has(id));
  }
  normalizeRoundOrder();
  normalizeDates(state);
  persist();
  refresh();
}

function notify(message) {
  const toast = byId('toast');
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3500);
}

function minutes(startTime) {
  const [hours, minutes] = startTime.split(':').map(Number);
  return hours * 60 + minutes;
}

function durationTime(minutes) {
  const hours = String(Math.floor(minutes / 60)).padStart(2, '0');
  const remainder = String(minutes % 60).padStart(2, '0');
  return hours + ':' + remainder;
}

function plannedTime(items) {
  const minutes = items.reduce((sum, item) => sum + item.duration, 0);
  return 'Planned: ' + durationTime(minutes).replace(/^0/, '');
}

function time(minutes) {
  const days = Math.floor(minutes / 1440);
  const clock = durationTime(minutes % 1440);
  return days ? clock + ' (+' + days + 'd)' : clock;
}

function unscheduled(all = activities(state)) {
  const placed = new Set(state.days.flatMap(day => day.items));
  return all.filter(activity => !placed.has(activity.id));
}

function move(id, dayId, index) {
  change(() => {
    for (const day of state.days) {
      const oldIndex = day.items.indexOf(id);
      if (oldIndex < 0) continue;

      day.items.splice(oldIndex, 1);
      if (day.id === dayId && oldIndex < index) index--;
    }

    const destination = state.days.find(day => day.id === dayId);
    if (destination) {
      const position = Math.max(0, Math.min(index, destination.items.length));
      destination.items.splice(position, 0, id);
    }
  });
}

function timelineRange(byActivityId) {
  const starts = state.days.map(day => minutes(day.start));
  const ends = state.days.map((day, index) => {
    return starts[index] + day.items.reduce((total, id) => total + byActivityId.get(id).duration, 0);
  });
  return {
    start: Math.floor(Math.min(480, ...starts) / 60) * 60,
    end: Math.ceil(Math.max(1080, ...ends) / 60) * 60,
  };
}

function insertionIndex(dayBody, clientY) {
  const day = state.days.find(day => day.id === dayBody.dataset.dropDay);
  const byActivityId = new Map(activities(state).map(activity => [activity.id, activity]));
  const offset = (clientY - dayBody.getBoundingClientRect().top) / zoom;
  const minute = Number(dayBody.dataset.gridStart) + offset;
  let start = minutes(day.start);

  for (const [index, id] of day.items.entries()) {
    const duration = byActivityId.get(id).duration;
    if (minute < start + duration / 2) return index;
    start += duration;
  }
  return day.items.length;
}

function attemptSelector(event, key, label) {
  const count = state.plan.attempts[key] ?? 1;
  const formats = event === '333fm'
    ? [[1, 'Best of 1'], [3, 'Mean of 3']]
    : [[1, '1'], [2, '2'], [3, '3']];
  return `<select data-attempts="${key}" aria-label="${label} attempts">
    ${formats.map(([n, text]) =>
      `<option value="${n}" ${n === count ? 'selected' : ''}>${text}</option>`).join('')}
  </select>`;
}

function renderEventPicker() {
  byId('event-picker').innerHTML = EVENTS.map(([id, name]) => `
    <label><input type="checkbox" data-event="${id}" ${state.events[id]?.length ? 'checked' : ''}>
      ${name}</label>`).join('');
}

const collapsedEvents = new Set();

function renderEvent([id, name]) {
  const durations = state.events[id];
  const count = durations.length;
  const collapsed = collapsedEvents.has(id);
  const attempts = usesAttempts(id);
  return `
    <div class="event">
      <div class="event-head">
        <button class="event-toggle" data-toggle-event="${id}" aria-expanded="${!collapsed}"
          aria-controls="grid-${id}">${name}</button>
        <span class="event-total" id="total-${id}" ${collapsed ? '' : 'hidden'}></span>
        ${attempts ? '' : `<label class="group-time" id="minutes-${id}" ${collapsed ? 'hidden' : ''}>Minutes per group:
          <input type="number" min="1" max="1440" data-minutes="${id}"
            placeholder="Enter">
        </label>`}
        <div class="round-count" id="controls-${id}" ${collapsed ? 'hidden' : ''}>
          <small>Rounds:</small>
          <button class="small" data-round-minus="${id}" aria-label="Remove a round from ${name}" ${count === 1 ? 'disabled' : ''}>-</button>
          <span>${count}</span>
          <button class="small" data-round-plus="${id}" aria-label="Add a round to ${name}" ${count === 4 ? 'disabled' : ''}>+</button>
        </div>
      </div>
      <div class="round-grid" id="grid-${id}" ${collapsed ? 'hidden' : ''}>
        <div class="round-line round-heading">
          <span>Round</span><span>Competitors</span>
          <span>${id === '333fm' ? 'Format' : attempts ? 'Attempts' : 'Groups'}</span>
          <span>${attempts ? 'Min per attempt' : 'Duration (min)'}</span>
        </div>
        ${durations.map((_, index) => {
          const key = roundId(id, index + 1);
          const label = roundLabel(index, count);
          const reset = (field, description, text = 'A') =>
            `<button type="button" data-reset="${field}" aria-label="${description} for ${name} ${label}">${text}</button>`;
          return `<div class="round-line" data-event-id="${id}" data-index="${index}">
            <strong>${label}</strong>
            <div class="round-field">
              <input type="number" min="1" data-field="count" id="count-${key}" aria-label="${name} ${label} competitors">
              ${index === 0 ? reset('count', 'Use automatic competitor count') :
                index === 1 && count > 2 ? reset('count', 'Dual: match Round 1', 'Dual') : ''}
            </div>
            <div class="round-field">
              ${attempts ? attemptSelector(id, key, name + ' ' + label) : `
              <input type="number" min="1" id="groups-${key}" data-field="groups" aria-label="${name} ${label} groups">
              ${reset('groups', 'Use automatic groups')}`}
            </div>
            <div class="round-field">
              <input type="number" min="1" max="1440" step="5" aria-label="${name} ${label} minutes"
                data-field="duration" id="time-${key}">
              ${reset('duration', 'Use automatic duration')}
            </div>
          </div>`;
        }).join('')}
      </div>
    </div>`;
}

function renderExtra({ id, name, duration }) {
  const label = escapeHtml(name);
  return `
    <div class="extra">
      <input aria-label="Activity name" maxlength="200" value="${label}" data-extra-name="${id}">
      <input aria-label="Duration in minutes" type="number" min="${duration % 5 || 5}" max="1440"
        step="5" value="${duration}" data-extra-duration="${id}">
      <button class="small" data-duplicate-extra="${id}" aria-label="Duplicate ${label}" title="Duplicate activity"
        ${state.extras.length >= MAX_EXTRAS ? 'disabled' : ''}>Duplicate</button>
      <button class="small" data-delete-extra="${id}" aria-label="Delete ${label}">&times;</button>
    </div>`;
}

function renderUnscheduledRow(heading, items, isEvent = false) {
  const label = escapeHtml(heading);
  const chips = items.map(activity => {
    const name = escapeHtml(activity.name);
    const chipText = isEvent ? escapeHtml(activity.roundName) : name;
    return `
      <div class="chip" draggable="true" data-drag="${activity.id}" style="--color:${activity.color}" title="${name}">
        <div class="chip-name">${chipText}</div>
        <span>${activity.duration}m</span>
      </div>`;
  }).join('');

  return `
    <div class="shelf-row" role="group" aria-label="${label}">
      <strong class="shelf-row-title">${label}</strong>
      <div class="shelf-row-items">${chips}</div>
    </div>`;
}

function renderUnscheduled(pending) {
  byId('unassigned-count').textContent = '(' + pending.length + ')';

  const roundsByEvent = new Map(EVENTS.map(([id]) => [id, []]));
  const otherActivities = [];
  for (const activity of pending) {
    const items = activity.id.startsWith('id-') ? otherActivities : roundsByEvent.get(activity.event);
    items.push(activity);
  }

  const rows = [];
  for (const [id, name] of EVENTS) {
    const rounds = roundsByEvent.get(id);
    if (rounds.length) rows.push(renderUnscheduledRow(name, rounds, true));
  }
  if (otherActivities.length) rows.push(renderUnscheduledRow('Other activities', otherActivities));

  byId('unassigned').innerHTML = rows.join('') ||
    '<div class="hint">All activities scheduled.</div>';
}

function roundWarnings() {
  const warnings = [];
  const positions = new Map(state.days.flatMap(day => day.items).map((id, index) => [id, index]));

  const rounds = activities(state).filter(item => item.event);
  for (let i = 1; i < rounds.length; i++) {
    const current = rounds[i];
    const previous = rounds[i - 1];
    if (previous.event !== current.event || !positions.has(current.id)) continue;
    if (!positions.has(previous.id) || positions.get(previous.id) > positions.get(current.id)) {
      warnings.push(`${current.name} needs ${previous.roundName} scheduled before it.`);
    }
  }
  return warnings;
}

function renderCard(activity, dayId, index, start, end, rangeStart) {
  const height = activity.duration * zoom;
  const timeRange = time(start) + ' - ' + time(end);
  const description = escapeHtml(activity.name + ' \u00b7 ' + timeRange + ' \u00b7 ' + activity.duration + ' min');
  const classes = ['card', activity.event ? 'event-card' : 'activity-card'];
  if (height < 30) classes.push('short');
  if (height < 18) classes.push('tiny');
  if (height < 9) classes.push('micro');

  return `
    <div class="${classes.join(' ')}" tabindex="0" draggable="true"
      data-drag="${activity.id}" data-day="${dayId}" data-index="${index}"
      title="${description}" aria-label="${description}"
      style="--color:${activity.color};top:${(start - rangeStart) * zoom}px;height:${height}px">
      <div class="print-time">${timeRange}</div>
      <div class="card-title">${escapeHtml(activity.eventName || activity.name)}</div>
      <div class="card-round">${escapeHtml(activity.attempts > 1 ? 'R' + activity.round + ' / A' + activity.attempt : activity.roundName || '')}</div>
      <div class="card-actions">
        <button class="small" data-unplace="${activity.id}" aria-label="Unschedule ${escapeHtml(activity.name)}" title="Unschedule">&times;</button>
        <span class="duration">${activity.duration}m</span>
      </div>
    </div>`;
}

function renderDay(day, byActivityId, rangeStart, height, warnings) {
  const dayStart = minutes(day.start);
  let clock = dayStart;
  const cards = day.items.map((id, index) => {
    const activity = byActivityId.get(id);
    const start = clock;
    clock += activity.duration;
    return renderCard(activity, day.id, index, start, clock, rangeStart);
  }).join('');

  if (clock > 1440) warnings.push(day.name + ': schedule runs past midnight.');

  const date = escapeHtml(day.date);
  const name = escapeHtml(day.name);
  const empty = `
    <div class="empty" style="top:${(dayStart - rangeStart) * zoom}px">Drop activities here &middot; starts ${day.start}</div>`;

  return `
    <article class="day">
      <div class="day-head">
        <div class="section-title">
          <span class="hint">${day.items.length} activities</span>
        </div>
        <input class="day-name" aria-label="Day name" maxlength="200" value="${name}" data-day-name="${day.id}">
        <h3 class="print-only">${name}${date ? ' \u00b7 ' + date : ''}</h3>
        <div class="day-fields">
          <div class="day-date">
            <span>Date</span>
            <strong>${date || 'Set a start date'}</strong>
          </div>
          <label>
            Start time
            <input type="time" required value="${day.start}" data-start="${day.id}">
          </label>
        </div>
        <div class="column-head"><span>Time</span><span>Event / activity</span><span>Round</span><span></span></div>
      </div>
      <div class="day-body" data-drop-day="${day.id}" data-grid-start="${rangeStart}" style="height:${height}px">
        ${cards || empty}
      </div>
      <div class="day-foot">${time(dayStart)} &rarr; ${time(clock)} \u00b7 ${durationTime(clock - dayStart)} total</div>
    </article>`;
}

function renderTimeline(all, warnings) {
  const byActivityId = new Map(all.map(activity => [activity.id, activity]));
  const range = timelineRange(byActivityId);
  const height = (range.end - range.start) * zoom;
  const step = zoom >= 2 ? 30 : 60;
  const ticks = [];
  for (let minute = range.start; minute <= range.end; minute += step) {
    ticks.push(`<span class="tick" style="top:${(minute - range.start) * zoom}px">${time(minute)}</span>`);
  }

  const timeline = byId('days');
  timeline.style.setProperty('--day-count', state.days.length);
  timeline.style.setProperty('--hour', 60 * zoom + 'px');
  timeline.style.setProperty('--half-hour', 30 * zoom + 'px');
  timeline.innerHTML = `
    <div class="axis" aria-hidden="true">
      <div class="axis-head">TIME</div>
      <div class="axis-body" style="height:${height}px">${ticks.join('')}</div>
    </div>
    ${state.days.map(day => renderDay(day, byActivityId, range.start, height, warnings)).join('')}`;
}

// Keep the input elements in place while editing so Tab and clicks still work.
function refreshPlan(project = state, editing = null) {
  const plan = project.plan;
  byId('total').value = plan.total ?? '';
  byId('capacity').value = plan.capacity ?? '';
  const missing = [];
  if (!plan.total) missing.push('Total competitors');
  if (!project.events['333']?.length) missing.push('3×3×3 Cube');
  const warning = byId('count-warning');
  warning.hidden = !missing.length;
  warning.textContent = missing.length
    ? 'Automatic first-round competitor counts require ' + missing.join(' and ') + '.'
    : '';
  byId('group-warning').hidden = Boolean(plan.capacity);
  byId('manual-count-warning').hidden = !missing.length && Boolean(plan.capacity);
  updateSetupNavigation();
  let incomplete = 0;
  for (const [event, durations] of Object.entries(project.events)) {
    const before = incomplete;
    const minutes = byId('minutes-' + event)?.querySelector('input');
    const perGroup = plan.minutes[event] ?? groupMinutes[event];
    if (minutes && minutes !== editing) minutes.value = perGroup ?? '';
    let needsMinutes = false;
    durations.forEach((value, index) => {
      const key = roundId(event, index + 1);
      const { targets, count, groups, duration } = estimate(project, event, index);
      const input = byId('count-' + key);
      if (input !== editing) input.value = count ?? '';
      input.placeholder = 'Enter';
      const previous = index ? estimate(project, event, index - 1).count : plan.total;
      const tooMany = previous && count > previous;
      const manual = plan.manual.includes(key);
      const ready = validDuration(duration);
      const groupInput = byId('groups-' + key);
      if (groupInput && groupInput !== editing) groupInput.value = groups ?? '';
      input.title = tooMany ? 'Check competitor count' : '';
      const time = byId('time-' + key);
      if (time !== editing) time.value = manual || ready ? value : '';
      if (time !== editing) time.min = value % 5 || 5;
      for (const button of time.closest('.round-line').querySelectorAll('[data-reset]')) {
        const field = button.dataset.reset;
        const target = targets[field];
        button.hidden = field === 'count' && index === 0 && target === null;
        button.disabled = target === null || (field === 'duration' && !ready);
        button.dataset.target = target ?? '';
        button.title = button.getAttribute('aria-label') + (target === null ? '' : ' (' + target + ')');
        const active = field === 'duration' ? !manual : field === 'groups' ? !plan.groups[key] :
          index === 0 ? !plan.counts[key] : plan.dual.includes(event);
        button.setAttribute('aria-pressed', String(!button.disabled && active));
      }
      const missing = manual ? !validDuration(value) : !ready;
      if (missing && !perGroup) needsMinutes = true;
      input.setAttribute('aria-invalid', String(Boolean(tooMany || (missing && !groups && !count))));
      groupInput?.setAttribute('aria-invalid', String(missing && !groups));
      time.title = missing && duration !== null ? 'Exceeds 24 hours' : '';
      time.setAttribute('aria-invalid', String(missing));
      if (missing) incomplete++;
    });
    minutes?.setAttribute('aria-invalid', String(needsMinutes));
    const summary = byId('total-' + event);
    const review = incomplete - before;
    summary.classList.toggle('needs-review', review > 0);
    const length = durationTime(durations.reduce((sum, n, i) =>
      sum + n * (plan.attempts[roundId(event, i + 1)] ?? 1), 0)).replace(/^0/, '');
    summary.textContent = durations.length + (durations.length === 1 ? ' round' : ' rounds') +
      ' / ' + (review ? review + ' to review' : length);
  }
  byId('plan-time').textContent = incomplete ? incomplete + ' to review' :
    plannedTime(activities(project));
  const blocked = incomplete > 0 || !Object.keys(project.events).length;
  updateRoundNavigation(blocked);
  return blocked;
}

function updateRoundNavigation(blocked) {
  byId('continue').disabled = blocked;
  if (!byId('rounds').hidden) byId('schedule-step').disabled = blocked;
  byId('rounds-hint').hidden = !blocked;
}

function updateSetupNavigation() {
  const details = [...document.querySelectorAll('.basic-fields input')];
  const complete = details.every(input => {
    if (!input.validity.valid) return false;
    if (!input.value.trim()) return input.id === 'total' || input.id === 'capacity';
    return input.type !== 'number' || Number.isSafeInteger(input.valueAsNumber);
  }) &&
    validDate(byId('start-date').value) &&
    document.querySelector('#event-picker input:checked') !== null &&
    [...document.querySelectorAll('#extras input')].every(input =>
      input.type === 'number' ? validDuration(input.valueAsNumber) : input.value.trim());
  const blocked = !byId('setup').hidden && !complete;
  for (const id of ['plan-next', 'rounds-step', 'schedule-step']) {
    byId(id).disabled = blocked;
  }
  byId('setup-hint').hidden = !blocked;
}

byId('setup').addEventListener('input', updateSetupNavigation);

const stageButtons = { setup: 'setup-step', rounds: 'rounds-step', arrange: 'schedule-step' };

function showStage(stage) {
  if (stage === 'arrange' && refreshPlan()) {
    stage = 'rounds';
    notify('Set a valid duration for every round.');
  }
  for (const [id, buttonId] of Object.entries(stageButtons)) {
    const active = id === stage;
    byId(id).hidden = !active;
    byId(buttonId).classList.toggle('primary', active);
    byId(buttonId).setAttribute('aria-current', active ? 'step' : 'false');
  }
  byId('print').hidden = byId('export').hidden = stage !== 'arrange';
  render();
  window.scrollTo(0, 0);
}

for (const [stage, buttonId] of Object.entries(stageButtons)) {
  byId(buttonId).onclick = () => showStage(stage);
}
byId('plan-next').onclick = () => showStage('rounds');
byId('back-basic').onclick = () => showStage('setup');
byId('continue').onclick = () => showStage('arrange');

function render() {
  byId('name').value = state.name;
  byId('start-date').value = state.startDate;
  byId('undo').disabled = history.length === 0;
  byId('day-count').max = MAX_DAYS;
  byId('day-count').value = state.days.length;
  byId('add-extra').disabled = state.extras.length >= MAX_EXTRAS;
  renderEventPicker();
  const selected = EVENTS.filter(([id]) => state.events[id]?.length);
  byId('no-events').hidden = selected.length > 0;
  byId('events').innerHTML = selected.map(renderEvent).join('');
  byId('extras').innerHTML = state.extras.map(renderExtra).join('');
  refreshPlan();
  const all = activities(state);
  const pending = unscheduled(all);
  renderUnscheduled(pending);
  const warnings = roundWarnings();
  renderTimeline(all, warnings);


  byId('summary').innerHTML = `
    <span><strong>${state.days.length}</strong> day${state.days.length > 1 ? 's' : ''}</span>
    <span><strong>${all.length - pending.length}/${all.length}</strong> activities placed</span>
    <span><strong>${plannedTime(all)}</strong></span>`;
  byId('warnings').innerHTML = warnings.length
    ? '<div class="warnings">' + warnings.map(warning => '<div>&#9888; ' + escapeHtml(warning) + '</div>').join('') + '</div>'
    : '';
  document.title = (state.name || 'Competition') + ' - Schedule';
}

function changeEvent(input, event) {
  const scheduled = state.days.some(day => day.items.some(id => id.startsWith(event + '-r')));
  if (!input.checked && scheduled && !confirm('Remove this event from the timetable? Its round settings will be kept, but you will need to place the rounds again.')) {
    input.checked = true;
    return;
  }
  change(() => setEventSelected(state, event, input.checked));
}

function updateRound(input, value) {
  const { eventId, index } = input.closest('.round-line').dataset;
  change(() => setRoundValue(state, eventId, Number(index), input.dataset.field, value), refreshPlan);
}

// Preview dependent fields while typing. Commit once on change for undo and autosave.
byId('rounds').addEventListener('input', ({ target }) => {
  const { field, minutes } = target.dataset;
  if (!field && !minutes) return;
  const n = target.valueAsNumber;
  if (!Number.isSafeInteger(n) || n < 1 || ((minutes || field === 'duration') && !validDuration(n))) {
    updateRoundNavigation(true);
    if (field && target.nextElementSibling) target.nextElementSibling.setAttribute('aria-pressed', 'false');
    return;
  }
  const preview = structuredClone(state);
  if (minutes) preview.plan.minutes[minutes] = n;
  else {
    const { eventId, index } = target.closest('.round-line').dataset;
    setRoundValue(preview, eventId, Number(index), field, n);
  }
  recalculate(preview);
  refreshPlan(preview, target);
});

document.addEventListener('change', event => {
  const input = event.target;
  const { dataset, value } = input;

  if (dataset.attempts) {
    change(() => { state.plan.attempts[dataset.attempts] = Number(value); });
    return;
  }
  if (dataset.field || dataset.minutes || ['total', 'capacity'].includes(input.id)) {
    const n = Number(value);
    const optional = dataset.field || dataset.minutes || ['total', 'capacity'].includes(input.id);
    const minutes = dataset.minutes || dataset.field === 'duration';
    if (!(optional && value === '') && (!Number.isSafeInteger(n) || n < 1 || (minutes && n > 1440))) {
      notify('Enter a positive whole number within range.');
      refreshPlan();
      return;
    }
    if (dataset.field) updateRound(input, n || null);
    else change(() => {
      if (dataset.minutes) {
        if (n) state.plan.minutes[dataset.minutes] = n;
        else delete state.plan.minutes[dataset.minutes];
      } else state.plan[input.id] = n || null;
    }, refreshPlan);
    return;
  }

  switch (input.id) {
    case 'day-count':
      resizeDays(Number(value));
      return;
    case 'name':
      change(() => { state.name = value.slice(0, 200); });
      return;
    case 'start-date':
      if (validDate(value)) change(() => { state.startDate = value; });
      else render();
      return;
    case 'zoom':
      zoom = Number(value);
      render();
      return;
  }

  if (dataset.event) {
    changeEvent(input, dataset.event);
  } else if (dataset.extraDuration) {
    const duration = Number(value);
    if (!validDuration(duration)) {
      notify('Enter a whole number from 1 to 1440 minutes.');
      render();
      return;
    }

    change(() => {
      state.extras.find(extra => extra.id === dataset.extraDuration).duration = duration;
    });
  } else if (dataset.extraName) {
    change(() => {
      const extra = state.extras.find(item => item.id === dataset.extraName);
      extra.name = value.slice(0, 200);
      if (extra.name !== 'Lunch') delete extra.autoLunch;
    });
  } else if (dataset.dayName) {
    change(() => {
      state.days.find(day => day.id === dataset.dayName).name = value.slice(0, 200);
    });
  } else if (dataset.start) {
    if (!value) {
      render();
      return;
    }
    change(() => {
      state.days.find(day => day.id === dataset.start).start = value;
    });
  }
});

function addExtra(name, duration) {
  if (state.extras.length >= MAX_EXTRAS) return;
  change(() => { state.extras.push({ id: newId(), name, duration }); });
}

function resizeDays(count) {
  const delta = count - state.days.length;
  if (!Number.isInteger(count) || count < 1 || count > MAX_DAYS) {
    notify(`Enter a whole number from 1 to ${MAX_DAYS} days.`);
    render();
    return;
  }
  if (delta > 0 && state.extras.length + delta > MAX_EXTRAS) {
    notify('Remove some activities to make room for the additional lunches.');
    render();
    return;
  }
  if (!delta) return;

  // Prefer lunches on removed days, then unplaced lunches, then other placements.
  const removed = new Set(state.days.slice(count).flatMap(day => day.items));
  const kept = new Set(state.days.slice(0, count).flatMap(day => day.items));
  const priority = id => removed.has(id) ? 0 : kept.has(id) ? 2 : 1;
  const lunches = state.extras.filter(extra => extra.autoLunch).reverse();
  const discard = lunches.sort((a, b) => priority(a.id) - priority(b.id))
    .slice(0, Math.max(0, lunches.length - count));
  if ((removed.size || discard.some(extra => kept.has(extra.id))) &&
      !confirm('Remove the last days and their extra lunches? Other activities on removed days will return to Unscheduled.')) {
    render();
    return;
  }

  change(() => {
    state.days = state.days.slice(0, count);
    state.extras = state.extras.filter(extra => !discard.includes(extra));
    while (state.days.length < count) {
      state.days.push(newDay(state.days.length + 1));
      state.extras.push(newLunch());
    }
  });
}

function resizeRounds(event, increment) {
  const durations = state.events[event];
  if (!durations) return;
  const count = durations.length + increment;
  if (count < 1 || count > 4) return;
  if (increment < 0 && !confirm('Remove the last round from this event and its schedule?')) return;

  change(() => {
    if (increment > 0) durations.push(30);
    else durations.pop();
  });
}

const projectMenu = byId('project-menu');
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && projectMenu.open) {
    projectMenu.open = false;
    projectMenu.querySelector('summary').focus();
  }
});

document.addEventListener('click', event => {
  if (projectMenu.open && !event.target.closest('summary')) projectMenu.open = false;
  const button = event.target.closest('button');
  if (!button) return;
  const data = button.dataset;

  if (data.reset) {
    updateRound(button.previousElementSibling, null);
  } else if (data.toggleEvent) {
    const id = data.toggleEvent;
    const collapsed = !collapsedEvents.has(id);
    if (collapsed) collapsedEvents.add(id);
    else collapsedEvents.delete(id);
    button.setAttribute('aria-expanded', String(!collapsed));
    byId('total-' + id).hidden = !collapsed;
    for (const prefix of ['minutes-', 'controls-', 'grid-']) {
      const section = byId(prefix + id);
      if (section) section.hidden = collapsed;
    }
  } else if (data.duplicateExtra) {
    const source = state.extras.find(extra => extra.id === data.duplicateExtra);
    if (source && state.extras.length < MAX_EXTRAS) {
      addExtra(source.name, source.duration);
    }
  } else if (data.roundPlus || data.roundMinus) {
    resizeRounds(data.roundPlus || data.roundMinus, data.roundPlus ? 1 : -1);
  } else if (data.unplace) {
    move(data.unplace, null, 0);
  } else if (data.deleteExtra && confirm('Delete this activity from the project?')) {
    change(() => { state.extras = state.extras.filter(extra => extra.id !== data.deleteExtra); });
  }
});

byId('add-extra').onclick = () => addExtra('', 30);
byId('clear').onclick = () => {
  if (!confirm('Clear the entire project and restore the defaults? This removes the plan, schedule and undo history from this browser. Downloaded files are unaffected. This cannot be undone.')) return;

  collapsedEvents.clear();
  state = newProject();
  history.length = 0;
  dragId = null;
  zoom = 1;
  byId('zoom').value = String(zoom);
  byId('toast').hidden = true;
  try {
    localStorage.removeItem(STORAGE_KEY);
    byId('status').textContent = '';
  } catch {
    byId('status').textContent = 'Project reset, but the saved browser copy could not be removed.';
  }
  showStage('setup');
};

byId('undo').onclick = () => {
  if (!history.length) return;
  state = JSON.parse(history.pop());
  persist();
  render();
  if (!byId('arrange').hidden && refreshPlan()) showStage('rounds');
};

function clearDrop() {
  document.querySelectorAll('.drop-before, .drop-after, .drop-zone').forEach(element => {
    element.classList.remove('drop-before', 'drop-after', 'drop-zone');
  });
}

document.addEventListener('dragstart', event => {
  if (event.target.closest('input, select, button')) {
    event.preventDefault();
    return;
  }
  const source = event.target.closest('[data-drag]');
  if (!source) return;
  dragId = source.dataset.drag;
  event.dataTransfer.setData('text/plain', dragId);
  event.dataTransfer.effectAllowed = 'move';
});

document.addEventListener('dragover', event => {
  if (!dragId) return;
  const day = event.target.closest('[data-drop-day]');
  const shelf = event.target.closest('#shelf');
  clearDrop();
  if (!day && !shelf) return;

  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  if (shelf) {
    shelf.classList.add('drop-zone');
    return;
  }

  const index = insertionIndex(day, event.clientY);
  const cards = day.querySelectorAll('.card');
  if (!cards.length) day.classList.add('drop-zone');
  else if (index < cards.length) cards[index].classList.add('drop-before');
  else cards[cards.length - 1].classList.add('drop-after');
});

document.addEventListener('drop', event => {
  if (!dragId) return;
  const day = event.target.closest('[data-drop-day]');
  const shelf = event.target.closest('#shelf');
  if (!day && !shelf) return;

  event.preventDefault();
  const id = dragId;
  dragId = null;
  clearDrop();
  if (shelf) move(id, null, 0);
  else move(id, day.dataset.dropDay, insertionIndex(day, event.clientY));
});

document.addEventListener('dragend', () => {
  dragId = null;
  clearDrop();
});

function download(content, extension, type) {
  const blob = new Blob([content], { type });
  const link = document.createElement('a');
  const name = state.name.replace(/[^a-z0-9 _-]/gi, '').trim() || 'competition';
  link.href = URL.createObjectURL(blob);
  link.download = name + '-schedule.' + extension;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

byId('save').onclick = () => download(serializeProject(state), 'json', 'application/json');
byId('load').onclick = () => byId('file').click();
byId('file').onchange = async event => {
  const input = event.target;
  const file = input.files[0];
  if (!file) return;

  try {
    if (file.size > MAX_FILE_BYTES) throw new Error('Project file is too large.');
    const next = parseProject(await file.text());
    if (confirm('Replace the current project with this file? You can undo this.')) {
      collapsedEvents.clear();
      change(() => { state = next; });
      showStage('setup');
      notify('Project loaded.');
    }
  } catch (error) {
    notify('Could not open project: ' + error.message);
  } finally {
    input.value = '';
  }
};

byId('print').onclick = () => {
  const heading = document.querySelector('header h1');
  const original = heading.textContent;
  heading.textContent = state.name || 'Competition';
  window.print();
  heading.textContent = original;
};

function renderTimetable() {
  const all = activities(state);
  const byActivityId = new Map(all.map(activity => [activity.id, activity]));
  const sections = state.days.map(day => {
    let clock = minutes(day.start);
    const rows = day.items.map(id => {
      const activity = byActivityId.get(id);
      const start = clock;
      clock += activity.duration;
      return `
        <tr><td>${time(start)}</td><td>${time(clock)}</td><td>${escapeHtml(activity.name)}</td><td>${activity.duration}</td></tr>`;
    }).join('');
    const date = day.date ? ' \u00b7 ' + escapeHtml(day.date) : '';
    return `
      <section>
        <h2>${escapeHtml(day.name)}${date}</h2>
        <table>
          <thead><tr><th>Start</th><th>End</th><th>Activity</th><th>Minutes</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </section>`;
  }).join('');

  const pending = unscheduled(all);
  const pendingItems = pending.length ? `
      <h2>Not yet scheduled</h2>
      <ul>${pending.map(activity => `
        <li>${escapeHtml(activity.name)} - ${activity.duration} minutes</li>`).join('')}
      </ul>` : '';

  // The downloaded timetable is self-contained and can be shared as one file.
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(state.name)} - Schedule</title>
    <style>
      body { font: 16px system-ui, sans-serif; max-width: 900px; margin: 40px auto; padding: 0 20px; color: #203044; }
      h1 { margin-bottom: 32px; }
      h2 { font-size: 20px; }
      table { border-collapse: collapse; width: 100%; margin-bottom: 35px; }
      th, td { text-align: left; padding: 10px; border-bottom: 1px solid #d5dce5; }
      th { background: #edf3f7; }
      td:first-child, td:nth-child(2) { white-space: nowrap; font-variant-numeric: tabular-nums; }
      section { break-inside: avoid; }
      @media print { body { margin: 0; font-size: 12px; } }
    </style>
  </head>
  <body>
    <h1>${escapeHtml(state.name || 'Competition')}</h1>
    ${sections}${pendingItems}
  </body>
</html>`;
}

byId('export').onclick = () => download(renderTimetable(), 'html', 'text/html');

restoreProject();
normalizeRoundOrder();
recalculate(state);
showStage('setup');
