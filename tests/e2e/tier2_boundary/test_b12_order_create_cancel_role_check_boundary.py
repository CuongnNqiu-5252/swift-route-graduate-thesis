"""
B12: A valid order creation payload does not bypass the driver's permissions.
"""

from tests.e2e.client.dual_client import DualClient
from tests.e2e.config import DeterministicIDs


def test_b12_valid_body_with_driver_role_rejected(
    client: DualClient, driver_token: str, test_ids: DeterministicIDs
):
    """Supplying a completely valid, comprehensive order creation payload is strictly rejected when caller is a DRIVER."""
    order_data = {
        "recipient_name": "Valid Recipient",
        "recipient_phone": "+84901234567",
        "delivery_address": "123 Le Loi, D1, HCMC",
        "cod_amount": 250000.0,
        "weight_kg": 1.5,
    }
    resp = client.create_order(
        tenant_id=test_ids.TENANT_A_ID,
        order_data=order_data,
        token=driver_token,
    )
    assert resp.status_code == 403, f"Expected 403 Forbidden for DRIVER order creation, got {resp.status_code}"
