import copy
import json
import subprocess
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator


ROOT = Path(__file__).resolve().parents[1]
V1_SCHEMA = json.loads((ROOT / "schemas/project-v1.schema.json").read_text(encoding="utf-8"))
V1_VALIDATOR = Draft202012Validator(V1_SCHEMA)
CURRENT = json.loads((ROOT / "tests/fixtures/project-v2.json").read_text(encoding="utf-8"))
SCHEMA = json.loads((ROOT / "schemas/project-v2.schema.json").read_text(encoding="utf-8"))
LEGACY = json.loads((ROOT / "tests/fixtures/legacy-project-v1.json").read_text(encoding="utf-8"))
VALIDATOR = Draft202012Validator(SCHEMA)


class ProjectFormatTests(unittest.TestCase):
    def run_codec(self, project=None, *flags):
        return subprocess.run(
            ["node", str(ROOT / "tests/project-codec.cjs"), *flags],
            input=json.dumps(project),
            capture_output=True,
            encoding="utf-8",
            check=False,
        )

    def round_trip(self, project):
        (V1_VALIDATOR if project["version"] == 1 else VALIDATOR).validate(project)
        result = self.run_codec(project)
        self.assertEqual(result.returncode, 0, result.stderr)
        exported = json.loads(result.stdout)
        VALIDATOR.validate(exported)
        return exported

    def test_schema_is_valid(self):
        Draft202012Validator.check_schema(V1_SCHEMA)
        Draft202012Validator.check_schema(SCHEMA)

    def test_v2_round_trip(self):
        self.assertEqual(CURRENT, self.round_trip(CURRENT))

    def test_development_v1_preserves_planning_and_attempts(self):
        draft = dict(CURRENT, version=1)
        self.assertFalse(V1_VALIDATOR.is_valid(draft))
        result = self.run_codec(draft)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(CURRENT, json.loads(result.stdout))

    def test_v2_requires_plan(self):
        project = dict(LEGACY, version=2)
        self.assertFalse(VALIDATOR.is_valid(project))
        self.assertNotEqual(self.run_codec(project).returncode, 0)

    def test_new_project_exports_and_reopens(self):
        result = self.run_codec(None, "--new")
        self.assertEqual(result.returncode, 0, result.stderr)
        project = json.loads(result.stdout)
        self.assertEqual(2, project["version"])
        self.assertEqual(project, self.round_trip(project))

    def test_legacy_dates_are_inferred_and_save_keeps_schedule(self):
        exported = self.round_trip(LEGACY)
        expected = copy.deepcopy(LEGACY)
        expected["version"] = 2
        expected["plan"] = {
            "total": None, "capacity": None, "counts": {}, "minutes": {}, "groups": {},
            "dual": [], "attempts": {}, "manual": ["333-r1", "333-r2", "fto-r1"],
        }
        expected["startDate"] = "2027-01-02"
        expected["days"][0]["date"] = "2027-01-02"
        self.assertEqual(expected, exported)
        self.assertEqual(exported, self.round_trip(exported))

    def test_start_date_controls_consecutive_dates(self):
        project = copy.deepcopy(LEGACY)
        project["startDate"] = "2028-02-28"
        project["organizerNote"] = {"language": "sl"}
        exported = self.round_trip(project)
        dates = [day["date"] for day in exported["days"]]
        self.assertEqual(["2028-02-28", "2028-02-29"], dates)
        self.assertEqual(project["organizerNote"], exported["organizerNote"])
        self.assertEqual(exported, self.round_trip(exported))

    def test_blank_dates_stay_blank_on_save(self):
        project = copy.deepcopy(LEGACY)
        project["startDate"] = ""
        self.assertEqual(["", ""], [day["date"] for day in self.round_trip(project)["days"]])

    def test_all_event_ids_and_duration_bounds_can_round_trip(self):
        project = copy.deepcopy(LEGACY)
        event_ids = SCHEMA["properties"]["events"]["propertyNames"]["enum"]
        project["events"] = {event: [1, 17, 30, 1440] for event in event_ids}
        project["days"][0]["items"] = [f"{event}-r4" for event in event_ids]
        exported = self.round_trip(project)
        self.assertEqual(project["events"], exported["events"])
        self.assertEqual(project["days"][0]["items"], exported["days"][0]["items"])

    def test_project_size_limits_match_the_schema(self):
        project = copy.deepcopy(CURRENT)
        project["startDate"] = ""
        fields = SCHEMA["properties"]
        for field in ("days", "extras"):
            maximum = fields[field]["maxItems"]
            template = project[field][0]
            project[field] = [dict(template, id=f"id-{field}-{i}") for i in range(maximum)]
        for day in project["days"]:
            day["date"] = ""
            day["items"] = []

        self.assertEqual(project, self.round_trip(project))
        for field in ("days", "extras"):
            with self.subTest(field=field):
                overflow = dict(project)
                overflow[field] = [*project[field], dict(project[field][0], id=f"id-{field}-overflow")]
                self.assertFalse(VALIDATOR.is_valid(overflow))
                self.assertNotEqual(self.run_codec(overflow).returncode, 0)

    def test_schema_and_importer_reject_invalid_structure(self):
        cases = {
            "future version": {"version": 3},
            "missing days": {"days": []},
            "unknown event": {"events": {"unknown": [30]}},
            "too many rounds": {"events": {"333": [1, 2, 3, 4, 5]}},
            "fractional duration": {"events": {"333": [2.5]}},
            "zero duration": {"events": {"333": [0]}},
            "duration out of range": {"events": {"333": [1441]}},
            "malformed date": {"startDate": "1. 2. 2027"},
            "non-string start time": {"days": [dict(LEGACY["days"][0], start=["09:00"])]},
            "invalid start time": {"days": [dict(LEGACY["days"][0], start="24:00")]},
            "duplicate item in one day": {"days": [dict(LEGACY["days"][0], items=["333-r1"] * 2)]},
        }
        for label, fields in cases.items():
            with self.subTest(label=label):
                project = {**CURRENT, **fields}
                self.assertFalse(VALIDATOR.is_valid(project))
                self.assertNotEqual(self.run_codec(project).returncode, 0)

    def test_importer_checks_calendar_and_cross_references(self):
        bad_calendar = dict(LEGACY, startDate="2027-02-29")
        duplicate_day = dict(LEGACY, days=[LEGACY["days"][0]] * 2)
        duplicate_extra = dict(LEGACY, extras=[LEGACY["extras"][0]] * 2)
        missing_round = dict(LEGACY, days=[dict(LEGACY["days"][0], items=["fto-r2"])])
        missing_extra = dict(LEGACY, days=[dict(LEGACY["days"][0], items=["id-unknown"])])
        repeated_item = dict(LEGACY, days=[
            LEGACY["days"][0],
            dict(LEGACY["days"][1], items=["333-r1"]),
        ])
        for project, message in [
            (bad_calendar, "Invalid competition start date"),
            (duplicate_day, "Invalid day"),
            (duplicate_extra, "Invalid activity"),
            (missing_round, "Missing or duplicated activity"),
            (missing_extra, "Missing or duplicated activity"),
            (repeated_item, "Missing or duplicated activity"),
        ]:
            with self.subTest(project=project):
                (V1_VALIDATOR if project["version"] == 1 else VALIDATOR).validate(project)
                result = self.run_codec(project)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(message, result.stderr)


if __name__ == "__main__":
    unittest.main()
