# Schedule creator for WCA competitions

Plan a WCA competition schedule and see how changes to round durations affect the rest of the day.

Set the competition start date and daily start times, choose events and round durations, then drag rounds and breaks into the timetable. Use **Save project** to keep an editable copy or **Export timetable** to share the schedule.

## Run and use the app

### Online

The tool is available at https://mrucigaj.github.io/schedule-creator/.

### Offline

Open [index.html](index.html) in a browser with the `assets/` directory alongside it. The app runs offline and needs no build step. The [tutorial](tutorial/index.html) is also linked from the editor.

The site uses relative paths, so GitHub Pages can serve the editor and `tutorial/` from the same publishing source, including under a repository URL.

[project.js](assets/project.js) contains the project model, import validation and serialization. [scheduler.js](assets/scheduler.js) handles the editor, timeline and timetable export. [styles.css](assets/styles.css) contains the editor, tutorial and print styles.

## Project JSON format

**Save project** downloads a version 1 JSON file for **Open project**. [The version 1 schema](schemas/project-v1.schema.json) describes the file structure, and [the legacy fixture](tests/fixtures/legacy-project-v1.json) shows a project saved without `startDate`.

| Field | Contents |
| --- | --- |
| `version` | The file format version, currently `1`. |
| `name` | Competition name. |
| `startDate` | First day in `YYYY-MM-DD` form, or `""` when unset. Optional in older version 1 files. |
| `events` | WCA event IDs mapped to arrays of round durations in whole minutes. For example, `"333": [40, 25]` defines `333-r1` and `333-r2`. |
| `extras` | Custom activities with `id`, `name`, and `duration` in whole minutes. |
| `days` | Days in chronological order. Each has an `id`, `name`, `date`, `start` in 24-hour `HH:MM` form, and an `items` array of activity IDs in timetable order. Activities absent from all `items` arrays are unscheduled. |

On import, the app checks that calendar dates exist, day and activity IDs are unique within their respective lists, and each scheduled activity is defined and placed at most once. Name fields are limited to 200 UTF-16 code units. For an older file without `startDate`, the app infers it from the first dated day and that day's position. It then derives every day date from the start date and keeps `days[].date` in the export for older readers.

For changes that affect the format, keep the v1 fixtures readable and round-trippable. Give incompatible formats a new version and schema, and add an explicit migration path for v1 files before writing the new format. Keep writing v1 as long as older editors need to open new saves directly.

## Test format compatibility

With Node.js and Python installed, run:

```sh
python -m pip install -r tests/requirements.txt
python tests/test_project_format.py
```

The tests validate the schema and run the same importer and serializer the browser uses against new projects, legacy files, and invalid input.
