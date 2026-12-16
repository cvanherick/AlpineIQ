import json
import tempfile
import unittest
from pathlib import Path

from backend.app.archive import ForecastArchive


class ForecastArchiveTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.archive = ForecastArchive(Path(self.tempdir.name) / "archive.sqlite3")
        self.location = {
            "id": "base",
            "latitude": 39.19,
            "longitude": -120.23,
            "elevation_m": 1890.0,
        }
        self.payload = {
            "hourly": {"time": ["2026-12-11T08:00-08:00", "2026-12-11T09:00-08:00"]},
            "value": [1, 2],
        }

    def tearDown(self):
        self.tempdir.cleanup()

    def test_appends_snapshot_without_model_initialization_claim(self):
        inserted = self.archive.append(
            resort_slug="palisades-tahoe",
            location=self.location,
            model_id="gfs_global",
            payload=self.payload,
            source_url="https://open-meteo.com/en/docs",
            retrieved_at="2026-12-11T18:00:00+00:00",
        )
        self.assertTrue(inserted)
        rows = self.archive.list_recent("palisades-tahoe")
        self.assertEqual(len(rows), 1)
        self.assertIsNone(rows[0]["model_initialized_at"])
        self.assertEqual(rows[0]["valid_start"], "2026-12-11T08:00-08:00")
        self.assertEqual(rows[0]["valid_end"], "2026-12-11T09:00-08:00")

    def test_exact_duplicate_is_deduped_and_newer_forecast_is_appended(self):
        kwargs = {
            "resort_slug": "palisades-tahoe",
            "location": self.location,
            "model_id": "gfs_global",
            "payload": self.payload,
            "source_url": "https://open-meteo.com/en/docs",
        }
        self.assertTrue(self.archive.append(**kwargs, retrieved_at="2026-12-11T18:00:00+00:00"))
        self.assertFalse(self.archive.append(**kwargs, retrieved_at="2026-12-11T19:00:00+00:00"))
        newer = json.loads(json.dumps(self.payload))
        newer["value"] = [3, 4]
        self.assertTrue(self.archive.append(**{**kwargs, "payload": newer}, retrieved_at="2026-12-11T20:00:00+00:00"))
        rows = self.archive.list_recent("palisades-tahoe")
        self.assertEqual(len(rows), 2)
        self.assertEqual(self.archive.count("palisades-tahoe"), 2)


if __name__ == "__main__":
    unittest.main()
