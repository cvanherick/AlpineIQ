import unittest
from urllib.parse import parse_qs, urlparse

from backend.app.providers.open_meteo import build_request_url


class OpenMeteoRequestTests(unittest.TestCase):
    def test_requests_the_named_model_and_si_units(self):
        points = [
            {"latitude": 39.2, "longitude": -120.2, "elevation_m": 1890.0},
            {"latitude": 39.18, "longitude": -120.26, "elevation_m": 2441.4},
        ]
        query = parse_qs(urlparse(build_request_url(points, "gfs_global")).query)
        self.assertEqual(query["models"], ["gfs_global"])
        self.assertEqual(query["forecast_days"], ["15"])
        self.assertEqual(query["temperature_unit"], ["celsius"])
        self.assertEqual(query["wind_speed_unit"], ["ms"])
        self.assertEqual(query["precipitation_unit"], ["mm"])
        self.assertEqual(query["latitude"], ["39.2,39.18"])

    def test_refuses_unknown_model_without_substitution(self):
        with self.assertRaises(ValueError):
            build_request_url([], "unsupported-model")

    def test_requests_horizon_appropriate_to_regional_models(self):
        points = [{"latitude": 39.2, "longitude": -120.2, "elevation_m": 2441.4}]
        nbm = parse_qs(urlparse(build_request_url(points, "ncep_nbm_conus")).query)
        rrfs = parse_qs(urlparse(build_request_url(points, "ncep_rrfs_conus")).query)
        self.assertEqual(nbm["forecast_days"], ["11"])
        self.assertEqual(rrfs["forecast_days"], ["3"])


if __name__ == "__main__":
    unittest.main()
