'use strict';

const {
  EVENTS, MAX_DAYS, MAX_EXTRAS, ROUND_COLOR, activities,
  newDay, newId, newProject, normalizeDates, parseProject, roundId, roundLabel,
  serializeProject, validDate, validDuration,
} = ScheduleProject;
const STORAGE_KEY = 'wca-schedule-studio-v1';
const MAX_FILE_BYTES = 2_000_000;
const history = [];
const byId = id => document.getElementById(id);

let state = newProject();
let target = '';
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
    status.textContent = 'Saved in this browser · ' + timestamp;
  } catch {
    status.textContent = 'Browser saving unavailable — use Save project.';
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
    rounds.sort((a, b) => a.round - b.round);
    slots.forEach(({ day, index }, slotIndex) => {
      day.items[index] = rounds[slotIndex].id;
    });
  }
}

function change(update) {
  history.push(JSON.stringify(state));
  if (history.length > 60) history.shift();
  update();

  const activityIds = new Set(activities(state).map(activity => activity.id));
  for (const day of state.days) {
    day.items = day.items.filter(id => activityIds.has(id));
  }
  normalizeRoundOrder();
  normalizeDates(state);
  persist();
  render();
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

function time(minutes) {
  const days = Math.floor(minutes / 1440);
  const clock = durationTime(minutes % 1440);
  return days ? clock + ' (+' + days + 'd)' : clock;
}

function unscheduled(all = activities(state)) {
  const placed = new Set(state.days.flatMap(day => day.items));
  return all.filter(activity => !placed.has(activity.id));
}

function selectedDay() {
  return state.days.find(day => day.id === target);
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

function renderEvent([id, name]) {
  const durations = state.events[id] || [];
  const count = durations.length;
  const controls = count ? `
    <div class="round-count">
      <button class="small" data-round-minus="${id}" aria-label="Remove a round from ${name}" ${count === 1 ? 'disabled' : ''}>−</button>
      <span>${count}</span>
      <button class="small" data-round-plus="${id}" aria-label="Add a round to ${name}" ${count === 4 ? 'disabled' : ''}>+</button>
    </div>` : '';
  const rounds = count ? `
    <div class="rounds">
      ${durations.map((duration, index) => `
        <label>
          ${roundLabel(index, count)} · min
          <input type="number" min="${duration % 5 || 5}" max="1440" step="5" value="${duration}"
            data-duration="${id}" data-index="${index}">
        </label>`).join('')}
    </div>` : '';

  return `
    <div class="event">
      <div class="event-head">
        <input type="checkbox" aria-label="Include ${name}" data-event="${id}" ${count ? 'checked' : ''}>
        <strong style="color:${ROUND_COLOR}">${name}</strong>
        ${controls}
      </div>
      ${rounds}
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
        ${state.extras.length >= MAX_EXTRAS ? 'disabled' : ''}>+</button>
      <button class="small" data-delete-extra="${id}" aria-label="Delete ${label}">×</button>
    </div>`;
}

function renderUnscheduledRow(heading, items, isEvent = false) {
  const label = escapeHtml(heading);
  const chips = items.map(activity => {
    const name = escapeHtml(activity.name);
    const chipText = isEvent ? escapeHtml(activity.roundName) : name;
    return `
      <div class="chip" draggable="true" data-drag="${activity.id}" style="--color:${activity.color}" title="${name}">
        <b>${chipText}</b>
        <span>${activity.duration}m</span>
        <button class="small" data-place="${activity.id}" aria-label="Place ${name} on selected day">+</button>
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
  byId('place-all').disabled = pending.length === 0;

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
    '<div class="hint">All activities scheduled. Drop a round here to remove it from the timetable.</div>';
}

function roundWarnings() {
  const warnings = [];
  const positions = new Map(state.days.flatMap(day => day.items).map((id, index) => [id, index]));

  for (const [event, name] of EVENTS) {
    const count = state.events[event]?.length || 0;
    for (let round = 1; round < count; round++) {
      const previous = positions.get(roundId(event, round));
      const next = positions.get(roundId(event, round + 1));
      if (next !== undefined && (previous === undefined || previous > next)) {
        warnings.push(`${name}: round ${round + 1} is scheduled before round ${round}, or round ${round} is unassigned.`);
      }
    }
  }
  return warnings;
}

function renderCard(activity, dayId, index, start, end, rangeStart) {
  const height = activity.duration * zoom;
  const timeRange = time(start) + ' - ' + time(end);
  const description = escapeHtml(activity.name + ' · ' + timeRange + ' · ' + activity.duration + ' min');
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
      <div class="card-round">${escapeHtml(activity.roundName || '')}</div>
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
    <div class="empty" style="top:${(dayStart - rangeStart) * zoom}px">Drop activities here · starts ${day.start}</div>`;

  return `
    <article class="day">
      <div class="day-head">
        <div class="section-title">
          <span class="hint">${day.items.length} activities</span>
          <button class="small" data-delete-day="${day.id}" ${state.days.length === 1 ? 'disabled' : ''}>Remove day</button>
        </div>
        <input class="day-name" aria-label="Day name" maxlength="200" value="${name}" data-day-name="${day.id}">
        <h3 class="print-only">${name}${date ? ' · ' + date : ''}</h3>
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
      <div class="day-foot">${time(dayStart)} → ${time(clock)} · ${durationTime(clock - dayStart)} total</div>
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

function render() {
  if (!selectedDay()) target = state.days[0].id;
  byId('name').value = state.name;
  byId('start-date').value = state.startDate;
  byId('undo').disabled = history.length === 0;
  byId('add-day').disabled = state.days.length >= MAX_DAYS;
  byId('add-extra').disabled = state.extras.length >= MAX_EXTRAS;
  document.querySelectorAll('[data-preset]').forEach(button => {
    button.disabled = state.extras.length >= MAX_EXTRAS;
  });
  byId('events').innerHTML = EVENTS.map(renderEvent).join('');
  byId('extras').innerHTML = state.extras.map(renderExtra).join('');
  byId('target').innerHTML = state.days.map(day => `
    <option value="${day.id}" ${target === day.id ? 'selected' : ''}>${escapeHtml(day.name)}</option>`).join('');

  const all = activities(state);
  const pending = unscheduled(all);
  renderUnscheduled(pending);
  const warnings = roundWarnings();
  renderTimeline(all, warnings);

  const planned = durationTime(all.reduce((total, activity) => total + activity.duration, 0));
  byId('summary').innerHTML = `
    <span><strong>${state.days.length}</strong> day${state.days.length > 1 ? 's' : ''}</span>
    <span><strong>${all.length - pending.length}/${all.length}</strong> activities placed</span>
    <span><strong>${planned}</strong> planned</span>`;
  byId('warnings').innerHTML = warnings.length
    ? '<div class="warnings">' + warnings.map(warning => '<div>⚠ ' + escapeHtml(warning) + '</div>').join('') + '</div>'
    : '';
  document.title = (state.name || 'Competition') + ' - Schedule';
}

function changeEvent(input, event) {
  const placed = !input.checked &&
    state.days.some(day => day.items.some(id => id.startsWith(event + '-r')));
  if (placed && !confirm('Remove this event and its scheduled rounds?')) {
    render();
    return;
  }
  change(() => {
    if (input.checked) state.events[event] = [30];
    else delete state.events[event];
  });
}

document.addEventListener('change', event => {
  const input = event.target;
  const { dataset, value } = input;

  switch (input.id) {
    case 'name':
      change(() => { state.name = value.slice(0, 200); });
      return;
    case 'start-date':
      if (validDate(value)) change(() => { state.startDate = value; });
      else render();
      return;
    case 'target':
      target = value;
      return;
    case 'zoom':
      zoom = Number(value);
      render();
      return;
  }

  if (dataset.event) {
    changeEvent(input, dataset.event);
  } else if (dataset.duration || dataset.extraDuration) {
    const duration = Number(value);
    if (!validDuration(duration)) {
      notify('Enter a whole number from 1 to 1440 minutes.');
      render();
      return;
    }

    change(() => {
      if (dataset.duration) {
        state.events[dataset.duration][Number(dataset.index)] = duration;
      } else {
        state.extras.find(extra => extra.id === dataset.extraDuration).duration = duration;
      }
    });
  } else if (dataset.extraName) {
    change(() => {
      state.extras.find(extra => extra.id === dataset.extraName).name = value.slice(0, 200);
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

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const data = button.dataset;

  if (data.preset) {
    if (data.preset === 'lunch') addExtra('Lunch', 60);
    else addExtra('Tutorial', 30);
  } else if (data.duplicateExtra) {
    const source = state.extras.find(extra => extra.id === data.duplicateExtra);
    if (source && state.extras.length < MAX_EXTRAS) {
      change(() => { state.extras.push({ ...source, id: newId() }); });
    }
  } else if (data.roundPlus || data.roundMinus) {
    resizeRounds(data.roundPlus || data.roundMinus, data.roundPlus ? 1 : -1);
  } else if (data.place) {
    move(data.place, target, selectedDay().items.length);
  } else if (data.unplace) {
    move(data.unplace, null, 0);
  } else if (data.deleteExtra && confirm('Delete this activity from the project?')) {
    change(() => { state.extras = state.extras.filter(extra => extra.id !== data.deleteExtra); });
  } else if (data.deleteDay && confirm('Remove this day? Its activities will return to Unscheduled.')) {
    change(() => { state.days = state.days.filter(day => day.id !== data.deleteDay); });
  }
});

byId('add-extra').onclick = () => addExtra('New activity', 30);
byId('add-day').onclick = () => {
  if (state.days.length < MAX_DAYS) {
    change(() => { state.days.push(newDay(state.days.length + 1)); });
  }
};
byId('place-all').onclick = () => {
  change(() => { selectedDay().items.push(...unscheduled().map(activity => activity.id)); });
};
byId('undo').onclick = () => {
  if (!history.length) return;
  state = JSON.parse(history.pop());
  persist();
  render();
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
      change(() => { state = next; });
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
    const date = day.date ? ' · ' + escapeHtml(day.date) : '';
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
render();
