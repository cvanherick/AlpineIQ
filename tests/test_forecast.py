import unittest

from backend.app.forecast import hours_after_issue, normalize_model_payload


class ForecastNormalizationTests(unittest.TestCase):
    def setUp(self):
        self.locations = [
            {
                "id": "base",
                "name": "Palisades Base",
                "latitude": 39.19,
                "longitude": -120.23,
                "elevation_m": 1890.0,
            }
        ]

    def test_normalizes_provider_units_and_nulls(self):
        payload = {
            "hourly": {
                "time": ["2026-12-11T08:00-08:00"],
                "temperature_2m": [-4.5],
                "apparent_temperature": [-8.0],
                "precipitation": [2.4],
                "snowfall": [1.2],
                "wind_speed_10m": [4.0],
                "wind_direction_10m": [270],
                "wind_gusts_10m": [7.0],
                "relative_humidity_2m": [88],
                "cloud_cover": [95],
                "freezing_level_height": [1500],
                "precipitation_probability": [65],
            },
            "daily": {
                "time": ["2026-12-11"],
                "snowfall_sum": [5.2],
                "precipitation_sum": [8.1],
                "temperature_2m_min": [-9],
                "temperature_2m_max": [-2],
                "wind_speed_10m_max": [9],
                "precipitation_probability_max": [80],
            },
        }
        models = normalize_model_payload(payload, self.locations, "gfs_global")
        hourly = models[0]["hourly"][0]
        daily = models[0]["daily"][0]
        self.assertEqual(hourly["snowfall_mm"], 12.0)
        self.assertEqual(hourly["precipitation_mm"], 2.4)
        self.assertEqual(hourly["wind_speed_m_s"], 4.0)
        self.assertEqual(hourly["humidity_pct"], 88.0)
        self.assertEqual(daily["snowfall_mm"], 52.0)
        self.assertTrue(models[0]["available"])

    def test_marks_missing_variables_null_without_fabricating_values(self):
        payload = {"hourly": {"time": ["2026-12-11T08:00-08:00"]}, "daily": {"time": []}}
        result = normalize_model_payload(payload, self.locations, "ecmwf_ifs025")[0]
        row = result["hourly"][0]
        self.assertIsNone(row["temperature_c"])
        self.assertIsNone(row["snowfall_mm"])
        self.assertEqual(result["daily"], [])

    def test_requires_one_provider_row_per_requested_location(self):
        with self.assertRaises(ValueError):
            normalize_model_payload([], self.locations, "gfs_global")

    def test_elapsed_hours_from_alpineiq_issue_time(self):
        hours = hours_after_issue("2026-12-11T10:00:00-08:00", "2026-12-12T16:00:00-08:00")
        self.assertEqual(hours, 30.0)

    def test_normalized_rows_expose_elapsed_time_from_retrieval(self):
        payload = {
            "hourly": {"time": ["2026-12-11T12:00-08:00", "2026-12-11T15:00-08:00"]},
            "daily": {"time": []},
        }
        rows = normalize_model_payload(
            payload,
            self.locations,
            "gfs_global",
            issued_at="2026-12-11T10:00:00-08:00",
        )[0]["hourly"]
        self.assertEqual(rows[0]["lead_hours_from_retrieval"], 2.0)
        self.assertEqual(rows[1]["lead_hours_from_retrieval"], 5.0)


if __name__ == "__main__":
    unittest.main()
