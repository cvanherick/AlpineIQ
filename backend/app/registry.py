"""Sourced resort metadata and forecast locations.

Season status and published elevation facts are recorded separately from
forecast point metadata. Available forecasts have representative coordinates
with elevation provenance.
"""

from __future__ import annotations

from copy import deepcopy
from typing import Any

REGISTRY_REVIEWED_AT = "2026-12-16"
TAHOE_REVIEWED_AT = "2026-12-11"
STATUS_LABELS = {
    "open_for_2026_27_season": "Open for 2026/27 season",
    "closed_for_2026_27_season": "Closed for 2026/27 season",
    "open": "Open",
    "closed": "Closed",
    "temporarily_closed": "Temporarily closed",
}

PALISADES_SOURCES = {
    "resort_facts": "https://www.palisadestahoe.com/footer/mountain-statistics",
    "season_status": "https://www.palisadestahoe.com/mountain-information/hours-of-operation",
    "daily_conditions": "https://www.palisadestahoe.com/mountain-report",
}


def _published_elevations(
    base_ft: int | None,
    summit_ft: int | None,
    source_url: str | None,
    summit_name: str = "summit",
) -> dict[str, Any] | None:
    if base_ft is None and summit_ft is None:
        return None
    return {
        "base": {"feet": base_ft, "meters": round(base_ft * 0.3048, 4) if base_ft else None},
        "summit": {
            "name": summit_name,
            "feet": summit_ft,
            "meters": round(summit_ft * 0.3048, 4) if summit_ft else None,
        },
        "source_url": source_url,
        "note": "Published resort statistics; these are not validated forecast point coordinates.",
    }


_PALISADES_LOCATIONS = [
    {
        "id": "base",
        "name": "Palisades Base",
        "latitude": 39.196622,
        "longitude": -120.234547,
        "elevation_m": 1889.76,
        "coordinate_source_url": (
            "https://www.findlatitudeandlongitude.com/l/"
            "Palisades%2BTahoe%2C%2B1750%2C%2BVillage%2BEast%2BRoad%2C%2B"
            "Olympic%2BValley%2C%2BPlacer%2BCounty%2C%2BCalifornia%2C%2B96146%2C%2BUSA/10118426/"
        ),
        "elevation_source_url": PALISADES_SOURCES["resort_facts"],
        "metadata_note": "Base-area coordinate is an approximate geocoded resort address.",
    },
    {
        "id": "mid",
        "name": "Palisades Tahoe SNOTEL · Mid-mountain proxy",
        "latitude": 39.18986,
        "longitude": -120.26576,
        "elevation_m": 2441.448,
        "coordinate_source_url": "https://www.wcc.nrcs.usda.gov/ftpref/support/air_temp_bias/nrcs_air_temp_unbias.html",
        "elevation_source_url": "https://wcc.sc.egov.usda.gov/nwcc/site?sitenum=784",
        "metadata_note": (
            "NRCS station coordinates from its coordinate list; this is an observation-site "
            "proxy at 8,010 ft, not a mountain-wide mean or representative lift location."
        ),
    },
    {
        "id": "summit",
        "name": "Granite Chief Summit forecast point",
        "latitude": 39.1981842,
        "longitude": -120.2870868,
        "elevation_m": 2745.0288,
        "coordinate_source_url": "https://geo.mytopo.com/feature/california/placer/summit/260740/granite-chief/",
        "elevation_source_url": PALISADES_SOURCES["resort_facts"],
        "metadata_note": (
            "Granite Chief is a named 9,006 ft point. The coordinate is from a third-party "
            "viewer of USGS GNIS feature 260740. Palisades Tahoe separately publishes an "
            "overall resort peak of 9,050 ft; these are different figures and points. "
            "This is not a validated terrain grid."
        ),
    },
]


def _resort(
    slug: str,
    name: str,
    state: str,
    website: str,
    status_url: str,
    conditions_url: str,
    elevation_url: str | None,
    base_ft: int | None = None,
    summit_ft: int | None = None,
    summit_name: str = "summit",
    **extra: Any,
) -> dict[str, Any]:
    return {
        "slug": slug,
        "name": name,
        "region": "Lake Tahoe",
        "state": state,
        "forecast_available": False,
        "operating_status": "open_for_2026_27_season",
        "status_checked_at": TAHOE_REVIEWED_AT,
        "status_source_url": status_url,
        "daily_conditions_url": conditions_url,
        "website": website,
        "coordinates": None,
        "published_elevations": _published_elevations(
            base_ft, summit_ft, elevation_url, summit_name
        ),
        "sources": {
            "season_status": status_url,
            "daily_conditions": conditions_url,
            "resort_facts": elevation_url,
        },
        "locations": [],
        "metadata_reviewed_at": TAHOE_REVIEWED_AT,
        "unavailable_reason": (
            "Season status and available resort statistics are recorded. Forecasts are pending "
            "a representative point with authoritative coordinates and elevation provenance."
        ),
        **extra,
    }


_DEM_SOURCE = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer"


def _lift_point(
    point_id: str, name: str, node: int, latitude: float, longitude: float, elevation_m: float,
) -> dict[str, Any]:
    return {
        "id": point_id, "name": name, "latitude": latitude, "longitude": longitude,
        "elevation_m": elevation_m,
        "coordinate_source_url": f"https://www.openstreetmap.org/node/{node}",
        "elevation_source_url": _DEM_SOURCE,
        "metadata_note": "OpenStreetMap lift endpoint with USGS 3DEP ground elevation sampled on Dec 16, 2026.",
    }


def _atlas_resort(
    slug: str, name: str, state: str, region: str, timezone: str, report: str,
    locations: list[dict[str, Any]], **extra: Any,
) -> dict[str, Any]:
    base = locations[0]
    return {
        "slug": slug, "name": name, "state": state, "region": region, "timezone": timezone,
        "forecast_available": True, "operating_status": "not_verified",
        "daily_conditions_url": report,
        "coordinates": {key: base[key] for key in ("latitude", "longitude")},
        "locations": locations, "metadata_reviewed_at": REGISTRY_REVIEWED_AT,
        **extra,
    }


_RESORTS: list[dict[str, Any]] = [
    {
        "slug": "palisades-tahoe",
        "name": "Palisades Tahoe",
        "region": "Lake Tahoe",
        "state": "California",
        "forecast_available": True,
        "operating_status": "open_for_2026_27_season",
        "status_checked_at": TAHOE_REVIEWED_AT,
        "status_source_url": PALISADES_SOURCES["season_status"],
        "daily_conditions_url": PALISADES_SOURCES["daily_conditions"],
        "website": "https://www.palisadestahoe.com/",
        "coordinates": {"latitude": 39.196622, "longitude": -120.234547},
        "base_elevation_m": 1889.76,
        "published_resort_peak_m": 2758.44,
        "published_resort_peak_ft": 9050,
        "published_resort_peak_source_url": PALISADES_SOURCES["resort_facts"],
        "published_elevations": _published_elevations(6200, 9050, PALISADES_SOURCES["resort_facts"], "overall resort peak"),
        "elevation_note": (
            "Palisades Tahoe publishes an overall resort peak elevation of 9,050 ft. "
            "The Granite Chief forecast point is 9,006 ft; these refer to different points."
        ),
        "sources": PALISADES_SOURCES,
        "locations": [
            *_PALISADES_LOCATIONS,
            _lift_point("alpine-base", "Alpine Meadows · Summit Six base", 90076614, 39.1636117, -120.2392678, 2114),
            _lift_point("alpine-upper", "Alpine Meadows · Summit Six upper terminal", 90076619, 39.1507755, -120.2482237, 2588.9),
        ],
        "metadata_reviewed_at": REGISTRY_REVIEWED_AT,
    },
    _resort(
        "alpine-meadows", "Alpine Meadows", "California", "https://www.palisadestahoe.com/",
        PALISADES_SOURCES["season_status"], PALISADES_SOURCES["daily_conditions"],
        PALISADES_SOURCES["resort_facts"], 6835, 8637, "Ward Peak",
        area_of="palisades-tahoe",
        resort_note="Alpine Meadows operates as an area of Palisades Tahoe.",
    ),
    _resort(
        "sugar-bowl", "Sugar Bowl", "California", "https://www.sugarbowl.com/",
        "https://www.sugarbowl.com/hours", "https://www.sugarbowl.com/conditions",
        "https://www.sugarbowl.com/pressroom", 6883, 8383,
    ),
    _resort(
        "diamond-peak", "Diamond Peak", "Nevada", "https://www.diamondpeak.com/",
        "https://www.diamondpeak.com/the-mountain/", "https://www.diamondpeak.com/the-mountain/",
        "https://www.diamondpeak.com/the-mountain/trail-map/", 6700, 8540,
    ),
    _resort(
        "homewood", "Homewood Mountain Resort", "California", "https://skihomewood.com/",
        "https://skihomewood.com/", "https://skihomewood.com/snowreport/",
        "https://skihomewood.com/trailmap/", 6230, 7880,
    ),
    _resort(
        "donner-ski-ranch", "Donner Ski Ranch", "California", "https://www.donnerskiranch.com/",
        "https://www.donnerskiranch.com/liftstatus", "https://www.donnerskiranch.com/liftstatus",
        "https://www.donnerskiranch.com/about/",
        elevation_note="Resort states its highest peak is over 8,000 ft; an exact base/top pair was not found.",
    ),
    _resort(
        "boreal", "Boreal Mountain", "California", "https://www.rideboreal.com/",
        "https://www.rideboreal.com/explore/facilities/hours-of-operation-winter/",
        "https://www.rideboreal.com/explore/facilities/hours-of-operation-winter/",
        "https://www.rideboreal.com/press-media/press-kit/",
        elevation_note="Exact base and summit elevations were not found in an official readable source.",
    ),
    _resort(
        "mt-rose", "Mt. Rose", "Nevada", "https://skirose.com/",
        "https://skirose.com/snow-report/", "https://skirose.com/snow-report/",
        "https://skirose.com/the-mountain-web-cams/", 8260, 9700,
    ),
    _resort(
        "heavenly", "Heavenly", "California / Nevada", "https://www.skiheavenly.com/",
        "https://www.skiheavenly.com/explore-the-resort/about-the-resort/hours-of-operation",
        "https://www.skiheavenly.com/explore-the-resort/about-the-resort/hours-of-operation",
        "https://www.skiheavenly.com/the-mountain/about-the-mountain/mountain-info.aspx",
        6657, 10067, "highest point",
        elevation_note="The published 6,657 ft base figure represents one base area; Heavenly has multiple base areas.",
    ),
    _resort(
        "kirkwood", "Kirkwood", "California", "https://www.kirkwood.com/",
        "https://www.kirkwood.com/the-mountain/mountain-conditions/terrain-and-lift-status",
        "https://www.kirkwood.com/the-mountain/mountain-conditions/terrain-and-lift-status",
        "https://www.kirkwood.com/travel-guide/kirkwood-california-snow.aspx", 7800, 9800,
    ),
    _resort(
        "northstar", "Northstar California", "California", "https://www.northstarcalifornia.com/",
        "https://www.northstarcalifornia.com/the-mountain/mountain-conditions/terrain-and-lift-status",
        "https://www.northstarcalifornia.com/the-mountain/mountain-conditions/terrain-and-lift-status",
        "https://www.northstarcalifornia.com/the-mountain/about-the-mountain/mountain-info.aspx",
        6330, 8610, "highest point",
    ),
    _atlas_resort(
        "sierra-at-tahoe", "Sierra-at-Tahoe", "California", "Lake Tahoe", "America/Los_Angeles",
        "https://sierraattahoe.com/hours-of-operation/", [
            _lift_point("base", "West Bowl Express base", 460271573, 38.8008955, -120.098523, 2026.3),
            _lift_point("mid", "Nob Hill upper terminal", 460271050, 38.7898908, -120.0805531, 2479.9),
            _lift_point("summit", "Grandview Express upper terminal", 460268549, 38.7954853, -120.063306, 2695.3),
        ],
        website="https://sierraattahoe.com/",
        operating_status="open_for_2026_27_season",
        status_checked_at=TAHOE_REVIEWED_AT,
        status_source_url="https://sierraattahoe.com/hours-of-operation/",
        published_elevations=_published_elevations(6640, 8852, "https://sierraattahoe.com/maps-and-stats/"),
        sources={
            "season_status": "https://sierraattahoe.com/hours-of-operation/",
            "daily_conditions": "https://sierraattahoe.com/hours-of-operation/",
            "resort_facts": "https://sierraattahoe.com/maps-and-stats/",
        },
    ),
    _atlas_resort(
        "mammoth-mountain", "Mammoth Mountain", "California", "Eastern Sierra", "America/Los_Angeles",
        "https://www.mammothmountain.com/on-the-mountain/mountain-report", [
            _lift_point("base", "Eagle Lodge · Eagle Express base", 369251388, 37.6365519, -118.9903655, 2468.5),
            _lift_point("mid", "Panorama Gondola middle station", 96939622, 37.6424998, -119.030367, 2931.9),
            _lift_point("summit", "Panorama Gondola upper terminal", 96939624, 37.6306485, -119.033229, 3361.8),
        ],
    ),
    _atlas_resort(
        "mt-bachelor", "Mt. Bachelor", "Oregon", "Central Oregon", "America/Los_Angeles",
        "https://www.mtbachelor.com/the-mountain/mountain-report/", [
            _lift_point("base", "West Village · Pine Marten base", 8789706920, 44.0020176, -121.6788061, 1941.5),
            _lift_point("mid", "Pine Marten upper terminal", 481019563, 43.9904053, -121.6860262, 2357.1),
            _lift_point("summit", "Summit Express upper terminal", 481019531, 43.9775738, -121.685874, 2726.9),
        ],
    ),
    _atlas_resort(
        "brighton", "Brighton", "Utah", "Big Cottonwood Canyon", "America/Denver",
        "https://www.brightonresort.com/conditions", [
            _lift_point("base", "Crest 6 base", 12086516307, 40.5971851, -111.5844257, 2678.1),
            _lift_point("mid", "Majestic upper terminal", 12086641245, 40.5908183, -111.5782557, 2891.4),
            _lift_point("summit", "Great Western Express upper terminal", 12086516351, 40.5926076, -111.5616197, 3183.9),
        ],
    ),
    _atlas_resort(
        "solitude", "Solitude", "Utah", "Big Cottonwood Canyon", "America/Denver",
        "https://www.solitudemountain.com/mountain-and-village/conditions-and-maps", [
            _lift_point("base", "Moonbeam Express base", 1510801216, 40.6235642, -111.598279, 2469.2),
            _lift_point("mid", "Apex Express upper terminal", 12095811344, 40.6138146, -111.6016658, 2753.8),
            _lift_point("summit", "Summit Express upper terminal", 12095742217, 40.5988693, -111.6064411, 3051),
        ],
    ),
    _atlas_resort(
        "deer-valley", "Deer Valley", "Utah", "Park City", "America/Denver",
        "https://www.deervalley.com/explore-the-mountain/mountain-report", [
            _lift_point("base", "Snow Park · Carpenter Express base", 427143562, 40.6376337, -111.4793029, 2200.2),
            _lift_point("mid", "Silver Lake · Sterling Express base", 427109028, 40.6211502, -111.4886541, 2478.1),
            _lift_point("summit", "Empire Express upper terminal", 429425958, 40.6123779, -111.5275309, 2911.3),
        ],
    ),
    _atlas_resort(
        "alta", "Alta", "Utah", "Little Cottonwood Canyon", "America/Denver",
        "https://www.alta.com/status", [
            _lift_point("base", "Wildcat base · Collins lift", 12086601660, 40.5879626, -111.637994, 2603.8),
            _lift_point("mid", "Albion Basin · Sunnyside upper terminal", 1510040580, 40.5818921, -111.6161189, 2879.5),
            _lift_point("summit", "Sugarloaf upper terminal", 1509814217, 40.567215, -111.628372, 3215.4),
        ],
    ),
    _atlas_resort(
        "snowbird", "Snowbird", "Utah", "Little Cottonwood Canyon", "America/Denver",
        "https://www.snowbird.com/the-mountain/mountain-report/current-conditions-weather/", [
            _lift_point("base", "Snowbird Center · Aerial Tram base", 83516850, 40.5810051, -111.656343, 2466.7),
            _lift_point("mid", "Little Cloud base", 12099817690, 40.5622272, -111.6567301, 2903.7),
            _lift_point("summit", "Hidden Peak · Aerial Tram upper terminal", 12099818211, 40.5610538, -111.6452194, 3342.1),
        ],
    ),
]

def list_resorts() -> list[dict[str, Any]]:
    """Return a deep copy so API consumers cannot mutate the registry."""

    return [_public_record(resort) for resort in _RESORTS]


def get_resort(slug: str) -> dict[str, Any] | None:
    for resort in _RESORTS:
        if resort["slug"] == slug:
            return _public_record(resort)
    return None


def get_forecast_locations(slug: str) -> list[dict[str, Any]]:
    resort = get_resort(slug)
    if not resort or not resort["forecast_available"]:
        return []
    return resort["locations"]


def _public_record(resort: dict[str, Any]) -> dict[str, Any]:
    record = deepcopy(resort)
    status_label = STATUS_LABELS.get(record.get("operating_status"))
    if status_label and record.get("status_checked_at") and record.get("status_source_url"):
        record["status"] = f"{status_label} (checked {record['status_checked_at']})"
        record["status_source"] = record["status_source_url"]
    else:
        record["status"] = "unknown"
        record["status_source"] = None
    record["operations_url"] = record.get("daily_conditions_url") or record.get("status_source_url")
    record["forecast_message"] = record.get("unavailable_reason")
    record["elevation_points"] = [
        {
            key: point.get(key)
            for key in (
                "id",
                "name",
                "elevation_m",
                "latitude",
                "longitude",
                "metadata_note",
                "coordinate_source_url",
                "elevation_source_url",
            )
        }
        for point in record.get("locations", [])
    ]
    return record
