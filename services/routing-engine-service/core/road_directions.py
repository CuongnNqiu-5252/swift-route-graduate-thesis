"""Goong road distances, times, and encoded geometry for an ordered path."""
from concurrent.futures import ThreadPoolExecutor, TimeoutError, as_completed
from dataclasses import dataclass
import math
import os
import time

import httpx

from core.road_matrix import DEFAULT_GOONG_BASE_URL, DEFAULT_TIMEOUT_SECONDS, MAX_CONCURRENT_REQUESTS


class RoadDirectionsError(RuntimeError):
    """Directions could not be fetched or did not describe the requested leg."""


@dataclass(frozen=True)
class RoadLeg:
    distance_km: float
    duration_minutes: float
    polyline: str | None


def measure_road_legs(locations: list[tuple[float, float]]) -> list[RoadLeg]:
    points = [f"{lat:.6f},{lng:.6f}" for lat, lng in locations]
    legs = list(zip(points, points[1:]))
    distinct_legs = dict.fromkeys((origin, destination) for origin, destination in legs if origin != destination)
    stationary = RoadLeg(0.0, 0.0, "")
    if not distinct_legs:
        return [stationary] * len(legs)

    key = os.getenv("GOONG_API_KEY", "").strip()
    if not key:
        raise RoadDirectionsError("GOONG_API_KEY is required for road directions")
    base = os.getenv("GOONG_BASE_URL", DEFAULT_GOONG_BASE_URL).rstrip("/")
    deadline = time.monotonic() + DEFAULT_TIMEOUT_SECONDS

    def fetch(origin: str, destination: str) -> RoadLeg:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise RoadDirectionsError("Goong road directions deadline exceeded")
        try:
            with httpx.Client(timeout=remaining) as client:
                response = client.get(f"{base}/Direction", params={
                    "origin": origin, "destination": destination, "vehicle": "bike", "api_key": key,
                })
                response.raise_for_status()
                route = response.json()["routes"][0]
            leg = route["legs"][0]
            distance = leg["distance"]["value"]
            duration = leg["duration"]["value"]
            polyline = route["overview_polyline"]["points"]
            if not isinstance(polyline, str) or not polyline or any(
                isinstance(value, bool) or not isinstance(value, (int, float))
                or not math.isfinite(value) or value < 0 for value in (distance, duration)
            ):
                raise ValueError("Invalid road leg")
            return RoadLeg(distance / 1000.0, duration / 60.0, polyline)
        except (httpx.HTTPError, IndexError, KeyError, TypeError, ValueError):
            raise RoadDirectionsError("Goong road direction request failed") from None

    executor = ThreadPoolExecutor(max_workers=min(MAX_CONCURRENT_REQUESTS, len(distinct_legs)))
    try:
        pending = {executor.submit(fetch, *leg): leg for leg in distinct_legs}
        measured = {pending[future]: future.result()
                    for future in as_completed(pending, timeout=max(0, deadline - time.monotonic()))}
    except TimeoutError:
        raise RoadDirectionsError("Goong road directions deadline exceeded") from None
    finally:
        executor.shutdown(wait=False, cancel_futures=True)

    return [stationary if origin == destination else measured[(origin, destination)] for origin, destination in legs]
