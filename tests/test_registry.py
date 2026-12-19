import unittest

from backend.app.registry import _public_record, get_resort, list_resorts


class ResortRegistryTests(unittest.TestCase):
    def test_palisades_includes_alpine_meadows_points(self):
        palisades = get_resort("palisades-tahoe")
        self.assertEqual(palisades["status"].split(" (")[0], "Open for 2026/27 season")
        self.assertTrue(palisades["status_source"])
        self.assertEqual(
            [point["id"] for point in palisades["elevation_points"]],
            ["base", "mid", "summit", "alpine-base", "alpine-upper"],
        )

    def test_expansion_status_is_sourced_but_forecasts_wait_for_point_metadata(self):
        resorts = list_resorts()
        planned = [resort for resort in resorts if not resort["forecast_available"]]
        self.assertEqual([resort["slug"] for resort in planned], ["alpine-meadows"])
        for resort in planned:
            self.assertTrue(resort["status"].startswith("Open for 2026/27 season"))
            self.assertTrue(resort["status_source_url"])
            self.assertEqual(resort["status_checked_at"], "2026-12-11")
            self.assertIsNone(resort["coordinates"])
            self.assertFalse(resort["elevation_points"])
            self.assertIn("authoritative coordinates", resort["unavailable_reason"])

    def test_tahoe_map_resorts_have_three_sourced_elevation_points(self):
        resorts = list_resorts()
        for resort in resorts:
            if resort["region"] != "Lake Tahoe" or not resort["forecast_available"]:
                continue
            points = resort["locations"][:3]
            self.assertEqual([point["id"] for point in points], ["base", "mid", "summit"])
            self.assertEqual(
                sorted({point["elevation_m"] for point in points}),
                [point["elevation_m"] for point in points],
            )
            for point in points:
                self.assertGreaterEqual(point["latitude"], 38.62)
                self.assertLessEqual(point["latitude"], 39.40)
                self.assertGreaterEqual(point["longitude"], -120.47)
                self.assertLessEqual(point["longitude"], -119.82)
                self.assertTrue(point["coordinate_source_url"])
                self.assertTrue(point["elevation_source_url"])

    def test_registry_slugs_are_unique_and_published_elevations_are_separate(self):
        resorts = list_resorts()
        by_slug = {resort["slug"]: resort for resort in resorts}
        self.assertEqual(len(resorts), len(by_slug))
        self.assertEqual(
            by_slug["sierra-at-tahoe"]["published_elevations"]["base"]["feet"], 6640
        )
        self.assertEqual(
            by_slug["sierra-at-tahoe"]["published_elevations"]["summit"]["feet"], 8852
        )
        self.assertIsNone(by_slug["boreal"]["published_elevations"])
        self.assertIn("over 8,000 ft", by_slug["donner-ski-ranch"]["elevation_note"])
        self.assertEqual(by_slug["alpine-meadows"]["area_of"], "palisades-tahoe")

    def test_utah_points_have_sources_and_mountain_time(self):
        for slug in ("brighton", "solitude", "deer-valley", "alta", "snowbird"):
            resort = get_resort(slug)
            self.assertEqual(resort["timezone"], "America/Denver")
            self.assertTrue(resort["forecast_available"])
            self.assertGreaterEqual(len(resort["locations"]), 2)
            for point in resort["locations"]:
                self.assertIn("openstreetmap.org/node/", point["coordinate_source_url"])
                self.assertIn("3DEPElevation", point["elevation_source_url"])

    def test_status_label_reflects_checked_status_code(self):
        checked_closed = _public_record(
            {
                "slug": "example",
                "name": "Example",
                "operating_status": "closed_for_2026_27_season",
                "status_checked_at": "2026-12-11",
                "status_source_url": "https://example.com/status",
                "locations": [],
            }
        )
        self.assertTrue(checked_closed["status"].startswith("Closed for 2026/27 season"))
        self.assertNotIn("Open", checked_closed["status"])

        unknown = _public_record(
            {
                "slug": "example",
                "name": "Example",
                "operating_status": "not_verified",
                "status_checked_at": "2026-12-11",
                "status_source_url": "https://example.com/status",
                "locations": [],
            }
        )
        self.assertEqual(unknown["status"], "unknown")
        self.assertIsNone(unknown["status_source"])

    def test_published_resort_peak_is_distinct_from_forecast_summit_point(self):
        palisades = get_resort("palisades-tahoe")
        summit = next(point for point in palisades["locations"] if point["id"] == "summit")
        self.assertEqual(palisades["published_resort_peak_ft"], 9050)
        self.assertEqual(summit["name"], "Granite Chief Summit forecast point")
        self.assertEqual(summit["elevation_m"], 2745.0288)
        self.assertIn("9,006 ft", summit["metadata_note"])
        self.assertIn("9,050 ft", summit["metadata_note"])


if __name__ == "__main__":
    unittest.main()
