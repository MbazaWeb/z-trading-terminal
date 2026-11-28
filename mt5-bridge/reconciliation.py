"""Read-only recovery candidates; never authorize a retry or clear a ledger."""
from uuid import UUID

def match_deals(request_id: str, deals, *, expected_symbol: str, expected_type: int):
    tag = UUID(request_id).hex[:24]
    if deals is None:
        return {"status": "history_unavailable"}
    matches = [d for d in deals if getattr(d, "comment", None) == tag]
    if not matches:
        return {"status": "unresolved"}
    if len(matches) != 1:
        return {"status": "ambiguous"}
    deal = matches[0]
    if (getattr(deal, "symbol", None) != expected_symbol
        or getattr(deal, "type", None) != expected_type
        or getattr(deal, "entry", None) != 0
        or not isinstance(getattr(deal, "ticket", None), int)
        or deal.ticket <= 0):
        return {"status": "ambiguous"}
    return {"status": "candidate", "dealId": str(deal.ticket)}


def verify_recovery_deal(request_id: str, deals, *, expected_symbol: str,
                         expected_type: int, expected_volume: float):
    """Require exact full-fill evidence; absence never authorizes a retry."""
    import math
    if isinstance(expected_volume, bool) or not math.isfinite(expected_volume) or expected_volume <= 0:
        raise ValueError("Invalid expected volume")
    result = match_deals(request_id, deals, expected_symbol=expected_symbol,
                         expected_type=expected_type)
    if result["status"] != "candidate":
        return result
    deal = next(d for d in deals if str(d.ticket) == result["dealId"])
    volume = getattr(deal, "volume", None)
    order = getattr(deal, "order", None)
    if (not isinstance(volume, (int, float)) or isinstance(volume, bool)
        or not math.isfinite(volume)
        or not math.isclose(volume, expected_volume, rel_tol=0, abs_tol=1e-8)
        or type(order) is not int or order <= 0):
        return {"status": "ambiguous"}
    return {"status": "verified_candidate", "dealId": result["dealId"],
            "brokerOrderId": str(order)}
