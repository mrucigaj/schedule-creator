# Schedule creator for WCA competitions

Estimate round durations and build a WCA competition schedule in three steps.

1. **Basic info** — Set the competition name, start date and number of days. Select events and add other activities.
2. **Plan rounds** — Choose the number of rounds for each event. Estimate first-round participation per event based on total competitor count. A maximum group size lets the planner estimate group counts and calculate durations of rounds.
3. **Arrange schedule** — Set daily start times and drag and drop rounds and other activities  into the timetable.

Use **Save project** to keep an editable JSON file or **Export timetable** to share the schedule as an HTML page.

## Run and use the app

### Online

The tool is available at https://mrucigaj.github.io/schedule-creator/.

### Offline

Open [index.html](index.html) in a browser with the `assets/` directory alongside it. The app runs offline and needs no build step.

## Project JSON format

**Save project** always writes [version 2](schemas/project-v2.schema.json). See the [v2 example](tests/fixtures/project-v2.json) for a schedule with planning settings and multiple attempts. Older editors that only support v1 cannot open v2 files.

**Open project** automatically upgrades [version 1](schemas/project-v1.schema.json) files in memory. For [older saves](tests/fixtures/legacy-project-v1.json) without a plan, it marks every existing round duration as manual so estimates cannot overwrite it. Development v1 files with planning settings and separate attempts retain those settings and placements.

| Field | Contents |
| --- | --- |
| `version` | The file format version, currently `2`. |
| `name` | Competition name. |
| `startDate` | First day in `YYYY-MM-DD` form, or `""` when unset. Optional in older version 1 files. |
| `events` | Selected event IDs mapped to round durations in whole minutes. For example, `"333": [40, 25]` defines `333-r1` and `333-r2`. For rounds with multiple attempts, the duration applies to each attempt. |
| `plan` | Required settings for estimates, manual overrides and separate attempts. See below. |
| `extras` | Other activities with `id`, `name` and `duration` in whole minutes. The optional flag `autoLunch: true` marks an automatically added lunch. |
| `days` | Days in chronological order. Each has an `id`, `name`, `date`, `start` in 24-hour `HH:MM` form, and an `items` array of activity IDs in timetable order. Activities absent from all `items` arrays are unscheduled. |

### Round planning

The `plan` object requires `total`, `capacity`, `counts`, `minutes` and `manual`. The remaining fields are optional.

| Field in `plan` | Contents |
| --- | --- |
| `total`, `capacity` | Total competitors and maximum competitors per group, respectively. Either can be `null` when unset. |
| `counts`, `groups` | Competitor and group count overrides, respectively, keyed by round ID. |
| `minutes` | Minutes per group overrides keyed by event ID. |
| `manual` | Round IDs whose durations in `events` or `plan.inactive` are preserved when estimates change. |
| `dual` | Event IDs where round two uses the first round’s competitor count. Requires at least three rounds. |
| `inactive` | Durations for deselected events, in the same format as `events`. Reselecting an event restores its rounds. |
| `attempts` | Attempt counts by round ID. Fewest Moves allows 1 or 3 attempts and Multi-Blind allows 1, 2 or 3. Omitted entries default to 1. |

For example, with `"333fm": [75]` in `events` and `"333fm-r1": 3` in `plan.attempts`, the timetable has three separate 75-minute activities. The first keeps the round ID `333fm-r1`. The others use `333fm-r1-a2` and `333fm-r1-a3`.

### Import and compatibility

On import, the app checks that calendar dates exist, day and activity IDs are unique within their respective lists, and each scheduled activity is defined and placed at most once. Name fields are limited to 200 UTF-16 code units. For an older file without `startDate`, the app infers it from the first dated day and that day's position. It then derives every day date from the start date and keeps `days[].date` in the export for compatibility.

Keep the v1 schema frozen. For incompatible changes, add a new version, schema and migration path. Test that older files retain their schedules after migration and that current files round-trip without changes.

## Test format compatibility

With Node.js and Python installed, run:

```sh
python -m pip install -r tests/requirements.txt
python tests/test_project_format.py
node tests/planner.cjs
```

The tests validate both schemas and run the same importer and serializer the browser uses against new projects, legacy files, and invalid input.
