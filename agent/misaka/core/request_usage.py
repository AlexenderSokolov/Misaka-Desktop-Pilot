"""Read logical request usage from runtime observations, including interrupted requests."""

from __future__ import annotations

import math

from misaka.ai.runtime_observation import normalized_purpose

TOKEN_FIELDS = ("input", "output", "cache_read", "cache_write", "total")
REQUEST_EVENTS = frozenset({
    "model_started", "model_finished", "provider_usage", "budget_refused",
    "circuit_rejected", "http_observable", "http_attempt",
})


def _merge_receipts(prior, current):
    """An identical observation may be replayed. Unequal complete receipts cannot be added."""
    if prior is None or prior.get("status") == "missing":
        return current
    if current.get("status") == "missing" or prior is current:
        return prior
    if "conflicting" in (prior.get("status"), current.get("status")):
        return {"status": "conflicting"}
    first, second = prior.get("raw") or {}, current.get("raw") or {}
    if any(first[key] != second[key] for key in first.keys() & second.keys()):
        return {"status": "conflicting"}
    if prior.get("issues") or current.get("issues"):
        return {"status": "conflicting"}
    if prior.get("status") == current.get("status") == "reported":
        if prior.get("normalized") != current.get("normalized"):
            return {"status": "conflicting"}
        old_price, new_price = prior.get("estimated_cost_usd"), current.get("estimated_cost_usd")
        if prior.get("price_conflict") or (old_price is not None and new_price is not None and old_price != new_price):
            return {**prior, "estimated_cost_usd": None, "price_conflict": True}
        return current if new_price is not None else prior
    return prior if prior.get("status") == "reported" else current


def _token_counts(usage):
    if not isinstance(usage, dict):
        return None
    counts = tuple(usage.get(key) for key in TOKEN_FIELDS)
    if any(type(amount) is not int or amount < 0 for amount in counts) or sum(counts[:-1]) != counts[-1]:
        return None
    return counts


def _record_request(facts, row):
    event = row["event"]
    if event == "provider_usage":
        facts[event] = _merge_receipts(facts.get(event), row)
    elif event == "http_observable":
        facts.setdefault("observed_http", 0)
    elif event == "http_attempt":
        facts["observed_http"] = facts.get("observed_http", 0) + 1
    else:
        facts[event] = row
    purpose = row.get("purpose")
    if not purpose and type(row.get("auxiliary")) is bool:
        purpose = "auxiliary" if row["auxiliary"] else "main"
    if purpose:
        purpose = normalized_purpose(purpose)
        if facts.setdefault("purpose", purpose) != purpose:
            facts["purpose"] = "unknown"


def _tally():
    return {"requests": 0, "tokens": 0, "priced_requests": 0, "unpriced_requests": 0, "estimated_cost_usd": 0.0}


def _add_confirmed(tally, counts, price):
    tally["requests"] += 1
    tally["tokens"] += counts[-1]
    if type(price) in (int, float) and math.isfinite(price) and price >= 0:
        tally["priced_requests"] += 1
        tally["estimated_cost_usd"] += price
    else:
        tally["unpriced_requests"] += 1


def summarize_requests(events, *, session_counts=None, roles=None, include_details=False):
    """Keep reported/normalized compatibility totals and a strictly provider-confirmed subtotal."""
    requests = {}
    for row in events:
        request_id = row.get("request_id")
        if request_id and row["event"] in REQUEST_EVENTS:
            _record_request(requests.setdefault(request_id, {}), row)

    totals = dict.fromkeys(TOKEN_FIELDS, 0)
    confirmed, by_purpose, confirmed_counts = _tally(), {}, {}
    by_role, details = {}, []
    reported = missing = partial = conflicting = refused = circuit_refused = 0
    http_attempts = observed_http = without_raw = unfinished_http = 0
    for request_id, facts in requests.items():
        end = facts.get("model_finished", {})
        receipt = facts.get("provider_usage")
        start = facts.get("model_started", {})
        fields = {**end, **(receipt or {}), **start}
        purpose = facts.get("purpose", "unknown")
        item = {"request_id": request_id, "purpose": purpose, "status": "missing"}
        if include_details:
            details.append(item)
            for key in ("parent_request_id", "session_id", "execution_id", "card_id", "model", "reported_model", "provider"):
                if fields.get(key) is not None:
                    item[key] = fields[key]
        if roles is not None:
            card_roles, session_roles = roles
            item["role"] = card_roles.get(fields.get("card_id"), session_roles.get(fields.get("session_id"), "unknown"))
        if isinstance(end.get("http_attempts"), int):
            observed_http += 1
            http_attempts += end["http_attempts"]
        elif "observed_http" in facts:
            observed_http += 1
            unfinished_http += 1
            http_attempts += facts["observed_http"]
        if "budget_refused" in facts:
            item["status"] = "budget_refused"
            refused += 1
            continue
        if "circuit_rejected" in facts:
            item["status"] = "circuit_refused"
            circuit_refused += 1
            continue
        if receipt is None:
            without_raw += 1
            usage = end.get("usage")
        else:
            status = receipt.get("status")
            if status == "conflicting" or (status == "reported" and receipt.get("issues")):
                item["status"] = "conflicting"
                conflicting += 1
                continue
            if status == "partial":
                item["status"] = "partial"
                partial += 1
                continue
            usage = receipt.get("normalized") if status == "reported" else None
        if not isinstance(usage, dict):
            missing += 1
            continue
        counts = _token_counts(usage)
        if counts is None:
            item["status"] = "conflicting"
            conflicting += 1
            continue
        reported += 1
        for key, count in zip(TOKEN_FIELDS, counts):
            totals[key] += count
        if receipt is not None:
            price = receipt.get("estimated_cost_usd")
            _add_confirmed(confirmed, counts, price)
            _add_confirmed(by_purpose.setdefault(purpose, _tally()), counts, price)
            if roles is not None:
                _add_confirmed(by_role.setdefault(item["role"], _tally()), counts, price)
            item.update(status="reported", tokens=dict(zip(TOKEN_FIELDS, counts)), estimated_cost_usd=price)
            confirmed_counts[request_id] = counts

    confirmed["by_purpose"] = by_purpose
    if roles is not None:
        confirmed["by_role"] = by_role
    if include_details:
        confirmed["receipts"] = details
    confirmed["missing"] = len(requests) - confirmed["requests"] - conflicting - partial - refused - circuit_refused
    confirmed["partial"] = partial
    confirmed["conflicting"] = conflicting
    if session_counts is not None:
        shared = confirmed_counts.keys() & session_counts.keys()
        confirmed["session_match"] = {
            "matched": sum(confirmed_counts[key] == session_counts[key] for key in shared),
            "different": sum(confirmed_counts[key] != session_counts[key] for key in shared),
            "confirmed_only": len(confirmed_counts.keys() - shared),
            "session_only": len(session_counts.keys() - shared),
        }
    return {"requests": len(requests), "http_attempts": http_attempts if observed_http else None,
            "requests_with_http_counts": observed_http, "reported": reported, "partial": partial, "missing": missing,
            "conflicting": conflicting, "circuit_refused": circuit_refused,
            "unfinished_http_counts": unfinished_http,
            "without_provider_usage_details": without_raw, "budget_refused": refused,
            "reported_tokens": totals if reported else None, "provider_confirmed": confirmed}
