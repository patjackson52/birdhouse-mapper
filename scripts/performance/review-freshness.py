#!/usr/bin/env python3
"""Review sanitized final rows; never turn missing authority into a visual timeout.

Nearest-rank quantiles are shown for complete observations and for every intended
case. An unknown authority observation has delay in (-infinity,+infinity), so its
rank can fall anywhere. Observer strata remain separate; a combined plan review
explicitly identifies both methods. No HTTP, credentials or business data.

Successful send and SQL COMMIT timestamps were not retained. clientStarted is a
coordinator mark before intent journaling and dispatch, so its elapsed time to
ACK/visibility is an upper bound for request-send elapsed time. Actual COMMIT is
between send and canonical ACK; ACK-to-visible alone is not COMMIT-to-visible.
"""
import collections
import json
import math
import sys


def quantiles(intervals):
    if not intervals:
        return None
    lower = sorted(a for a, _ in intervals)
    upper = sorted(b for _, b in intervals)
    complete = all(math.isfinite(a) and math.isfinite(b) for a, b in intervals)
    centers = sorted((a + b) / 2 for a, b in intervals) if complete else None
    result = {"n": len(intervals), "method": "empirical-nearest-rank"}
    for label, p in (("p50", .5), ("p95", .95), ("maximum", 1)):
        i = math.ceil(len(intervals) * p) - 1
        result[label] = {
            "lowerMs": lower[i] if math.isfinite(lower[i]) else None,
            "upperMs": upper[i] if math.isfinite(upper[i]) else None,
            "estimateMs": centers[i] if centers is not None else None,
        }
    return result


def authority_unknown(row):
    c = row["checks"]
    return row["outcome"] != "visible" and not c["currentChecked"] and all(
        c[k] for k in ("versionMatched", "bindingMatched", "fieldsMatched"))


def interval(value):
    return value["lowerMs"], value["upperMs"] if value["upperMs"] is not None else math.inf


def review(data, scope, cohort):
    field = "commitToVisible" if cohort == "connected" else "clientStartToVisible"
    known = [interval(r[field]) for r in data if r["outcome"] == "visible"]
    bounds = [(-math.inf, math.inf) if authority_unknown(r) else interval(r[field]) for r in data]
    return {
        "schema": 1, "role": "freshness-cohort-review", "scope": scope,
        "observerMethods": dict(collections.Counter(r["method"] for r in data)),
        "cohort": cohort, "primaryMetric": field, "intendedCases": len(data),
        "primaryClockMeaning": {
            "connected": "canonical-ack-witness-to-visible-not-exact-database-commit",
            "fresh": "navigation-intent-to-visible",
            "reconnecting": "network-restoration-interval-to-visible",
        }[cohort],
        "verifiedObservations": len(known),
        "unknownAuthorityObservations": sum(authority_unknown(r) for r in data),
        "genuineReadinessTimeouts": sum(r["outcome"] == "timeout" and not authority_unknown(r) for r in data),
        "actualFieldsMatched": sum(r["checks"]["fieldsMatched"] for r in data),
        "phaseComplete": sum(r["phaseComplete"] for r in data),
        "receiptMismatches": sum(r["receiptMatched"] is False for r in data),
        "completeCaseQuantiles": quantiles(known),
        "allIntendedRankBounds": quantiles(bounds),
        "unknownDelayMeaning": "unbounded-missing-observation-not-cutoff-lower-bound",
        "cachedComponentBaselineComparable": cohort != "fresh",
        "unchangedComponentNetworkBytes": sum(r["unchangedLargeBytes"] for r in data) if cohort != "fresh" else None,
        "offlineDuration": quantiles([interval(r["offlineDuration"]) for r in data]) if cohort == "reconnecting" else None,
    }


def upper_quantiles(values):
    values = sorted(values)
    return {"n": len(values), "method": "empirical-nearest-rank-upper-bounds",
            **{label: values[math.ceil(len(values) * p) - 1]
               if math.isfinite(values[math.ceil(len(values) * p) - 1]) else None
               for label, p in (("p50UpperMs", .5), ("p95UpperMs", .95), ("maximumUpperMs", 1))}}


def clock_review(data, scope):
    known = [r for r in data if r["outcome"] == "visible"]
    ack_upper = [r["phases"]["commitConfirmed"]["upperMs"] - r["clientStarted"]["lowerMs"] for r in data]
    visible_upper = [r["clientVisible"]["upperMs"] - r["clientStarted"]["lowerMs"] for r in known]
    commit_bounds = []
    intended_visible_upper = []
    for row in data:
        if authority_unknown(row):
            commit_bounds.append((-math.inf, math.inf))
            intended_visible_upper.append(math.inf)
        elif row["outcome"] == "visible":
            # Send was after clientStarted; SQL COMMIT was after send and before
            # canonical ACK. The exact send and SQL COMMIT clocks were not saved.
            lower = row["clientVisible"]["lowerMs"] - row["phases"]["commitConfirmed"]["upperMs"]
            upper = row["clientVisible"]["upperMs"] - row["clientStarted"]["lowerMs"]
            commit_bounds.append((lower, upper))
            intended_visible_upper.append(upper)
        else:
            commit_bounds.append((row["commitToVisible"]["lowerMs"], math.inf))
            intended_visible_upper.append(math.inf)
    commit_quantiles = quantiles(commit_bounds)
    for label in ("p50", "p95", "maximum"):
        commit_quantiles[label]["estimateMs"] = None
    return {
        "schema": 1, "role": "write-clock-bounds-review", "scope": scope,
        "observerMethods": dict(collections.Counter(r["method"] for r in data)),
        "intendedCases": len(data), "verifiedVisibleCases": len(known),
        "exactRequestSendClockRetained": False, "exactDatabaseCommitClockRetained": False,
        "preDispatchWitness": "connected-clientStarted-before-state-and-intent-journal-fsync-and-fetch",
        "actualDatabaseCommitBracket": "after-request-send-before-canonical-ack",
        "retainedDatabaseCommitBracket": "after-pre-dispatch-witness-before-canonical-ack",
        "requestSendToCanonicalAckDuration": None,
        "requestSendToCanonicalAckUpperBounds": upper_quantiles(ack_upper),
        "verifiedRequestSendToVisibleUpperBounds": upper_quantiles(visible_upper),
        "allIntendedRequestSendToVisibleUpperBounds": upper_quantiles(intended_visible_upper),
        "actualDatabaseCommitToVisibleQuantileBounds": commit_quantiles,
        "unknownObservationHandling": "unbounded-rank-interval-no-cutoff-lower-bound",
        "upperBoundIncludesPreDispatchLocalJournalOverhead": True,
        "midpointIsNotAnEstimateOfUnobservedCommitTime": True,
    }


def main():
    rows = [json.loads(line) for line in open(sys.argv[1]) if line.strip()]
    assert len(rows) == 300
    assert {r["trial"] for r in rows} == set(range(2, 102))
    assert len({(r["trial"], r["cohort"]) for r in rows}) == 300
    assert all(r["method"] in ("freshness-interval-v2", "freshness-interval-v3") for r in rows)
    for method in ("freshness-interval-v2", "freshness-interval-v3", None):
        for cohort in ("connected", "fresh", "reconnecting"):
            data = [r for r in rows if r["cohort"] == cohort and (method is None or r["method"] == method)]
            scope = "planned-100-explicit-mixed-observers" if method is None else "observer-stratum"
            print(json.dumps(review(data, scope, cohort), separators=(",", ":"), allow_nan=False))
        connected = [r for r in rows if r["cohort"] == "connected" and (method is None or r["method"] == method)]
        print(json.dumps(clock_review(connected, "planned-100-explicit-mixed-observers" if method is None else "observer-stratum"),
                         separators=(",", ":"), allow_nan=False))
    trials = [r for r in rows if r["cohort"] == "connected"]
    def difference(a, b):
        return b["lowerMs"] - a["upperMs"], b["upperMs"] - a["lowerMs"]
    for phase in ("snapshotReady", "pointerPublished"):
        values = [difference(r["phases"]["commitConfirmed"], r["phases"][phase]) for r in trials]
        print(json.dumps({"schema": 1, "role": "publication-phase-review", "phase": "ack-to-" + phase,
                          "scope": "planned-100-explicit-mixed-observers", "quantiles": quantiles(values)}, separators=(",", ":"), allow_nan=False))
    # Both phase stamps came from one property actor, then used the same receipt
    # clock-offset interval. Subtraction cancels the offset; retain 2ms quantization.
    values = []
    for row in trials:
        p = row["phases"]
        assert abs((p["pointerPublished"]["upperMs"] - p["pointerPublished"]["lowerMs"]) -
                   (p["snapshotReady"]["upperMs"] - p["snapshotReady"]["lowerMs"])) < .01
        delta = p["pointerPublished"]["lowerMs"] - p["snapshotReady"]["lowerMs"]
        values.append((delta - 2, delta + 2))
    print(json.dumps({"schema": 1, "role": "publication-phase-review", "phase": "ready-to-published",
                      "scope": "planned-100-explicit-mixed-observers", "commonReceiptOffsetCancels": True,
                      "quantiles": quantiles(values)}, separators=(",", ":"), allow_nan=False))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.stderr.write("Could not review sanitized final freshness evidence.\n")
        sys.exit(1)
