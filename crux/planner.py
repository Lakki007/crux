"""Probe planner (v2).

Turns a service's base probe spec plus the ticket text into a probe spec with deterministic
scenario probes that reach stateful, time-dependent and boundary behaviour:

  * numbers in the ticket (limits, sizes, counts)  -> request bursts of N-1, N, N+1 and numeric pool values N-1, N, N+1
  * time windows in the ticket ("60-minute", "per hour", "30 seconds")
                                                   -> clock advances just under / at / just over the window
  * generic stateful bursts (same request repeated 2..6 times) even when the ticket names no numbers,
    plus a burst followed by a long clock jump and a retry

Random sequences from the base spec fill the rest. Everything here is deterministic for a given
(spec, ticket) pair, so a run can be replayed and audited.
"""
import copy, random, re

WORDS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
         "ten": 10, "twelve": 12, "fifteen": 15, "twenty": 20, "thirty": 30, "fifty": 50, "hundred": 100}
UNIT = {"second": 1, "sec": 1, "minute": 60, "min": 60, "hour": 3600, "hr": 3600, "day": 86400}
MAX_SCENARIOS = 90


def ticket_numbers(ticket):
    t = ticket.lower()
    nums = {int(n) for n in re.findall(r"(?<![\w.])(\d{1,4})(?![\w.])", t)}
    nums |= {v for w, v in WORDS.items() if re.search(rf"\b{w}\b", t)}
    return sorted(n for n in nums if 0 < n <= 1000)


def ticket_windows(ticket):
    t = ticket.lower()
    out = set()
    for n, u in re.findall(r"(\d+|\b(?:one|two|three|five|ten|fifteen|twenty|thirty|sixty)\b)[\s-]*(second|sec|minute|min|hour|hr|day)s?\b", t):
        k = int(n) if n.isdigit() else {"one": 1, "two": 2, "three": 3, "five": 5, "ten": 10, "fifteen": 15,
                                        "twenty": 20, "thirty": 30, "sixty": 60}[n]
        out.add(k * UNIT[u])
    for u, s in UNIT.items():
        if re.search(rf"\b(?:per|an?|each|every|rolling)\s+{u}\b", t) or re.search(rf"\b{u}ly\b", t):
            out.add(s)
    return sorted(out)


def _draw(tmpl, rnd, pick=None):
    if tmpl is None:
        return None
    out = {}
    for k, v in tmpl.items():
        if isinstance(v, dict) and "choice" in v:
            val = (pick or {}).get(k, rnd.choice(v["choice"]))
        else:
            val = v
        if val is not None:
            out[k] = val
    return out


def _step(ep, rnd, dt, pick=None):
    return {"dt": dt, "method": ep["method"], "path": ep["path"], "json": _draw(ep.get("json"), rnd, pick),
            "params": _draw(ep.get("params"), rnd, pick), "headers": _draw(ep.get("headers"), rnd, pick)}


def plan(spec, ticket):
    """Return (new_spec, summary). new_spec['scenarios'] holds the deterministic scenario probes."""
    sp = copy.deepcopy(spec)
    rnd = random.Random(sp.get("seed", 7))
    nums, wins = ticket_numbers(ticket), ticket_windows(ticket)
    small = [n for n in nums if n <= 8]

    # numeric pools: add boundary values around ticket numbers (only for pools that are already numeric)
    for ep in sp["endpoints"]:
        for part in ("json", "params"):
            for field, v in (ep.get(part) or {}).items():
                if isinstance(v, dict) and "choice" in v and any(isinstance(c, int) and not isinstance(c, bool) for c in v["choice"]):
                    extra = {x for n in nums for x in (n - 1, n, n + 1) if x >= 0}
                    v["choice"] = list(dict.fromkeys(v["choice"] + sorted(extra)))

    dts = set(sp.get("dt_choices", [1]))
    for w in wins:
        dts |= {max(1, w - 1), w + 1}
    sp["dt_choices"] = sorted(dts)

    scenarios = []
    burst_lengths = sorted({k for k in range(2, 7)} | {x for n in small for x in (n - 1, n, n + 1) if 1 <= x <= 9})
    gaps = sorted({1, 60} | {max(1, w // 8) for w in wins})
    for ep in sp["endpoints"]:
        for _ in range(3):                                   # a few concrete request shapes per endpoint
            pick = {}
            for part in ("json", "params", "headers"):
                for field, v in (ep.get(part) or {}).items():
                    if isinstance(v, dict) and "choice" in v:
                        pick[field] = rnd.choice(v["choice"])
            for k in burst_lengths:
                for gap in gaps:
                    scenarios.append([_step(ep, rnd, gap, pick) for _ in range(k)])
            for w in (wins or [3600]):                       # burst, then wait past (or just inside) the window, retry
                for jump in (max(1, w - 1), w + 1):
                    k = (small[-1] + 1) if small else 4
                    scenarios.append([_step(ep, rnd, 1, pick) for _ in range(min(k, 9))] + [_step(ep, rnd, jump, pick)])
    rnd.shuffle(scenarios)
    scenarios = scenarios[:MAX_SCENARIOS]
    sp["scenarios"] = scenarios
    sp["n"] = max(80, sp.get("n", 250) - len(scenarios))
    sp["max_len"] = max(sp.get("max_len", 6), 9 if small else 7)
    summary = {"ticket_numbers": nums, "time_windows_s": wins, "scenario_probes": len(scenarios),
               "random_probes": sp["n"], "dt_choices": sp["dt_choices"]}
    return sp, summary
