import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.routes import router
from api.schemas import BatchOptimizationRequest, LocationPoint, StopItem


def test_ordered_route_uses_the_same_directed_legs_for_metrics_and_map(monkeypatch):
    routes = {
        ("10.000000,105.000000", "10.030000,105.000000"): (2000, 300, "first-leg"),
        ("10.030000,105.000000", "10.010000,105.000000"): (4000, 480, "second-leg"),
    }

    def handle(request):
        assert request.url.path == "/Direction"
        params = request.url.params
        assert params["vehicle"] == "bike"
        distance, duration, polyline = routes[(params["origin"], params["destination"])]
        return httpx.Response(200, json={"routes": [{
            "legs": [{"distance": {"value": distance}, "duration": {"value": duration}}],
            "overview_polyline": {"points": polyline},
        }]})

    monkeypatch.setenv("GOONG_API_KEY", "test-key")
    monkeypatch.setenv("GOONG_BASE_URL", "https://mock.goong.io")
    monkeypatch.setenv("TENANT_INTERNAL_KEY", "test-internal-key")
    app = FastAPI()
    app.include_router(router)
    api = TestClient(app)
    client = httpx.Client
    transport = httpx.MockTransport(handle)
    monkeypatch.setattr(httpx, "Client", lambda **kwargs: client(transport=transport, **kwargs))

    request = BatchOptimizationRequest(
        depot=LocationPoint(lat=10, lng=105),
        stops=[
            StopItem(id="B", location=LocationPoint(lat=10.03, lng=105)),
            StopItem(id="B2", location=LocationPoint(lat=10.03, lng=105)),
            StopItem(id="A", location=LocationPoint(lat=10.01, lng=105)),
        ],
    )
    response = api.post("/optimize/measure", json=request.model_dump(mode="json"),
                        headers={"X-Internal-Key": "test-internal-key"})

    assert response.status_code == 200
    result = response.json()
    assert [stop["stop_id"] for stop in result["ordered_stops"]] == ["B", "B2", "A"]
    assert [stop["inbound_polyline"] for stop in result["ordered_stops"]] == ["first-leg", "", "second-leg"]
    assert [stop["estimated_arrival_minutes"] for stop in result["ordered_stops"]] == [5, 10, 23]
    assert result["total_distance_km"] == 6
    assert result["total_duration_minutes"] == 28
