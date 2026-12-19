import os
import tempfile
import time
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from backend.app import main
from backend.app.cache import TTLCache
from backend.app.providers.open_meteo import ProviderError


def fake_provider_response(locations):
    valid_time = (datetime.now(timezone.utc) + timedelta(hours=2)).astimezone(
        ZoneInfo("America/Los_Angeles")
    )
    time_value = valid_time.isoformat(timespec="minutes")
    response = []
    for location in locations:
        response.append(
            {
                "latitude": location["latitude"],
                "longitude": location["longitude"],
                "elevation": location["elevation_m"],
                "hourly": {
                    "time": [time_value],
                    "temperature_2m": [-3.0],
                    "apparent_temperature": [-6.0],
                    "precipitation": [1.2],
                    "snowfall": [2.0],
                    "wind_speed_10m": [3.0],
                    "wind_direction_10m": [240],
                    "wind_gusts_10m": [5.0],
                    "relative_humidity_2m": [80],
                    "cloud_cover": [90],
                    "freezing_level_height": [1600],
                    "precipitation_probability": [70],
                },
                "daily": {
                    "time": [valid_time.date().isoformat()],
                    "snowfall_sum": [4.0],
                    "precipitation_sum": [2.5],
                    "temperature_2m_min": [-7],
                    "temperature_2m_max": [1],
                    "wind_speed_10m_max": [8],
                    "precipitation_probability_max": [75],
                },
            }
        )
    return response


class ForecastApiTests(unittest.TestCase):
    def setUp(self):
        self.tempdir = tempfile.TemporaryDirectory()
        self.old_db_path = os.environ.get("ALPINEIQ_DB_PATH")
        os.environ["ALPINEIQ_DB_PATH"] = os.path.join(self.tempdir.name, "api.sqlite3")
        self.old_cache = main.forecast_cache
        main.forecast_cache = TTLCache(ttl_seconds=900)
        self.client = TestClient(main.app)

    def tearDown(self):
        self.client.close()
        main.forecast_cache = self.old_cache
        if self.old_db_path is None:
            os.environ.pop("ALPINEIQ_DB_PATH", None)
        else:
            os.environ["ALPINEIQ_DB_PATH"] = self.old_db_path
        self.tempdir.cleanup()

    def test_health_and_static_frontend_routes(self):
        self.assertEqual(self.client.get("/health").json(), {"status": "ok"})
        page = self.client.get("/")
        self.assertEqual(page.status_code, 200)
        self.assertIn("AlpineIQ", page.text)

    def test_empty_archive_has_explicit_no_data_state(self):
        archive = self.client.get("/api/archive/palisades-tahoe")
        self.assertEqual(archive.status_code, 200)
        self.assertEqual(archive.json()["count"], 0)
        self.assertEqual(archive.json()["snapshots"], [])

    def test_registry_lists_supported_and_unavailable_resorts(self):
        payload = self.client.get("/api/resorts").json()
        self.assertEqual(payload["registry_reviewed_at"], "2026-12-18")
        resorts = payload["resorts"]
        self.assertEqual(len(resorts), 19)
        enabled = [item["slug"] for item in resorts if item["forecast_available"]]
        self.assertEqual(enabled, [
            "palisades-tahoe", "sugar-bowl", "diamond-peak", "homewood", "donner-ski-ranch",
            "boreal", "mt-rose", "heavenly", "kirkwood", "northstar",
            "sierra-at-tahoe", "mammoth-mountain", "mt-bachelor",
            "brighton", "solitude", "deer-valley", "alta", "snowbird",
        ])
        homewood = next(item for item in resorts if item["slug"] == "homewood")
        self.assertTrue(homewood["status"].startswith("Open for 2026/27 season"))
        self.assertTrue(homewood["status_source_url"])
        self.assertTrue(homewood["coordinates"])

    def test_unknown_model_and_unverified_resort_fail_explicitly(self):
        unknown_model = self.client.get(
            "/api/resorts/palisades-tahoe/forecast?models=unknown"
        )
        self.assertEqual(unknown_model.status_code, 422)
        unavailable = self.client.get("/api/resorts/alpine-meadows/forecast")
        self.assertEqual(unavailable.status_code, 409)
        self.assertIn("pending", unavailable.json()["detail"])

    def test_forecast_model_archive_and_cache_contract(self):
        fake = fake_provider_response
        with patch.object(main, "fetch_model", side_effect=lambda points, _model, **_: fake(points)) as fetch:
            first = self.client.get(
                "/api/resorts/palisades-tahoe/forecast?models=gfs_global"
            )
            self.assertEqual(first.status_code, 200)
            data = first.json()
            self.assertEqual(data["source"]["name"], "Open-Meteo")
            self.assertEqual(data["archive_status"], "complete")
            self.assertIsNone(data["model_initialized_at"])
            self.assertEqual(data["cache"]["gfs_global"]["status"], "refreshed")
            self.assertEqual(len(data["locations"]), 5)
            row = data["locations"][0]["models"][0]["hourly"][0]
            self.assertEqual(row["snowfall_mm"], 20.0)
            self.assertIsNotNone(row["lead_hours_from_retrieval"])

            second = self.client.get(
                "/api/resorts/palisades-tahoe/forecast?models=gfs_global"
            )
            self.assertEqual(second.status_code, 200)
            self.assertEqual(second.json()["cache"]["gfs_global"]["status"], "hit")
            self.assertTrue(
                all(
                    "age_seconds" in second.json()["cache"][model]
                    for model in second.json()["cache"]
                )
            )
            fetch.assert_called_once()

        archive = self.client.get("/api/archive/palisades-tahoe").json()
        self.assertEqual(archive["count"], 5)
        self.assertEqual(len(archive["snapshots"]), 5)

    def test_model_failure_is_reported_without_substitution(self):
        def one_success_one_failure(points, model_id, **_):
            if model_id == "gfs_global":
                return fake_provider_response(points)
            raise ProviderError("model unavailable in this request")

        with patch.object(main, "fetch_model", side_effect=one_success_one_failure):
            response = self.client.get(
                "/api/resorts/palisades-tahoe/forecast?models=gfs_global,ecmwf_ifs025"
            )
        self.assertEqual(response.status_code, 200)
        models = response.json()["locations"][0]["models"]
        by_id = {model["id"]: model for model in models}
        self.assertTrue(by_id["gfs_global"]["available"])
        self.assertFalse(by_id["ecmwf_ifs025"]["available"])
        self.assertIn("unavailable", by_id["ecmwf_ifs025"]["error"])

    def test_provider_failure_without_cache_returns_no_data(self):
        with patch.object(main, "fetch_model", side_effect=ProviderError("provider offline")):
            response = self.client.get(
                "/api/resorts/palisades-tahoe/forecast?models=gfs_global"
            )
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["archive_status"], "no_data")
        self.assertEqual(data["cache"]["gfs_global"]["status"], "unavailable")
        self.assertFalse(data["locations"][0]["models"][0]["available"])

    def test_expired_cache_is_served_with_stale_warning_after_provider_failure(self):
        main.forecast_cache = TTLCache(ttl_seconds=1)
        with patch.object(
            main,
            "fetch_model",
            side_effect=lambda points, _model, **_: fake_provider_response(points),
        ):
            first = self.client.get(
                "/api/resorts/palisades-tahoe/forecast?models=gfs_global"
            )
        self.assertEqual(first.status_code, 200)
        time.sleep(1.05)

        with patch.object(main, "fetch_model", side_effect=ProviderError("provider offline")) as fetch:
            second = self.client.get(
                "/api/resorts/palisades-tahoe/forecast?models=gfs_global"
            )
        self.assertEqual(second.status_code, 200)
        data = second.json()
        self.assertEqual(data["cache"]["gfs_global"]["status"], "stale_fallback")
        self.assertIn("age_seconds", data["cache"]["gfs_global"])
        model = data["locations"][0]["models"][0]
        self.assertTrue(model["available"])
        self.assertIn("serving cached data", model["error"])
        fetch.assert_called_once()


if __name__ == "__main__":
    unittest.main()
