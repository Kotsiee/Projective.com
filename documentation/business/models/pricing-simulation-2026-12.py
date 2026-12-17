"""Projective pricing simulation, December 2026.

Compares commission models, client fees, payment rails, task floors, plan prices and costs against the
targets set on 15 December 2026, then tests "Model 1B" (12%, 10%, 8% per client) with three ways to pay
sellers out. Every demand, price and cost input is read from expense-forecast-2026-12.xlsx. Inputs the workbook doesn't hold are in NEW below, each with its reason.

Run:  python pricing-simulation-2026-12.py            (writes pricing-simulation-2026-12.xlsx beside it)
Needs numpy and openpyxl. It has no random numbers, so a rerun gives the same figures.
"""
import sys
from dataclasses import dataclass, replace
from functools import lru_cache
from pathlib import Path

import numpy as np
import openpyxl

HERE = Path(__file__).resolve().parent
BOOK = next(p for p in [HERE / "expense-forecast-2026-12.xlsx",
                        Path(r"C:/Users/Ahmed/Documents/0_Websites/Projective/documentation/business/models/expense-forecast-2026-12.xlsx")] if p.exists())

STAGES = ["Startup", "Small", "Medium", "Large"]
SCEN = ["Low", "Base", "High"]

# region Workbook inputs
_wb = openpyxl.load_workbook(BOOK, data_only=True)


def _rows(sheet):
    out = {}
    for r in _wb[sheet].iter_rows(values_only=True):
        if isinstance(r[0], str):
            out.setdefault(r[0], r[1:])
    return out


_A, _P = _rows("Assumptions"), _rows("Plan inputs")


def a1(label): return float(_A[label][1])                       # one value
def a3(label): return [float(x) for x in _A[label][1:4]]        # Low, Base, High
def a4(label): return [float(x) for x in _A[label][1:5]]        # Startup to Large
def p4(label): return [float(x) for x in _P[label][1:5]]        # plan value, Startup to Large
def p1(label): return float(_P[label][0])


FX = a1("US dollars per pound")
USERS = a4("Registered users")
BANDS = [(k, float(_P[k][0]), float(_P[k][1])) for k in
         ("Micro, £5 to £20", "Low, £20 to £100", "Mid, £100 to £1,000", "High, over £1,000")]
TICKET = np.array([b[1] for b in BANDS])
MIX = np.array([b[2] for b in BANDS])
RUNGS = ["L1 New", "L2 Established", "L3 Trusted", "L4 Expert", "L5 Elite"]
RUNG_RATE = [float(_P[r][0]) for r in RUNGS]
RUNG_SHARE = {s: [float(_P[r][i + 1]) for r in RUNGS] for i, s in enumerate(STAGES + ["Mature"])}
CARD = {"uk": (a1("Paid by standard UK card"), a1("Stripe: standard UK card")),
        "prem": (a1("Paid by premium or business UK card"), a1("Stripe: premium UK card")),
        "eea": (a1("Paid by EEA card"), a1("Stripe: EEA card")),
        "intl": (a1("Paid by international card"), a1("Stripe: international card"))}
BLEND = sum(s * r for s, r in CARD.values())
UK_SHARE = CARD["uk"][0] + CARD["prem"][0]
UK_RATE = (CARD["uk"][0] * CARD["uk"][1] + CARD["prem"][0] * CARD["prem"][1]) / UK_SHARE
FIXED, RADAR = a1("Stripe: fixed fee per card payment"), a1("Stripe Radar per payment")
REFUND, SETTLE_SHARE, SETTLE = a1("Value refunded to cards"), a1("Value settling in USD, CAD, AUD, JPY, SGD, CHF, ZAR"), a1("Stripe: non-GBP settlement (EUR is free)")
CONV_COST = a1("Stripe: currency conversion")
VAT, UKFEES = a1("VAT rate"), a1("Fees and plans sold to UK customers")
VAT_IN = VAT / (1 + VAT)
ACCT, PO_PCT, PO_FIX, XB = a1("Stripe Connect: active account per month"), a1("Stripe Connect: payout volume"), a1("Stripe Connect: per payout"), a1("Stripe Connect: cross-border payout")
XB_SHARE, WD = a1("Payouts sent outside the UK"), a1("Withdrawals per paid account per month")
DISP, DISP_FEE, DISP_LOST = a1("Card payments disputed"), a1("Stripe dispute fee, then fee to contest"), a1("Disputes lost by Projective")
ANNUAL = a1("Subscribers on annual billing")
# endregion

# region Inputs the workbook does not hold
NEW = {
    "growth": ([.15, .15, .10, .05], "Monthly growth per stage. The workbook's own rates, used to date sellers' accounts."),
    "churn": (.03, "Share of sellers who leave each month. Estimate."),
    "earn_shape": ([150., 350., 750., 1600.], "Relative monthly earnings of a seller by task size. Estimate, scaled so the average is the workbook's £700."),
    "spread": (.8, "Spread of earnings between sellers (lognormal sigma). Set so that about 11% of Large's value comes from sellers past £50,000, close to the workbook's 10% for Elite."),
    "repeat": ([.5, .5, .6, .65], "Chance that an order is followed by another with the same client. Estimate."),
    "mature": (.45, "Share of value in the lowest bracket in the mature test. Your brief: 40% to 50%."),
    "gamers": (.4, "Share of sellers on tasks under £1,000 who split orders to climb an order-count ladder. Estimate."),
    "split": (5, "Parts they split each order into, never below the £5 minimum. Estimate."),
    "fx_share": (.10, "Stage value that a client or seller converts between currencies. Estimate."),
    "fx_open": (.5, "Part of that conversion the platform must buy from Stripe, because flows don't offset. Estimate."),
    "small_lost": (.2, "Value of £5 to £20 tasks lost if the smallest stage is £10: about 40% of it is under £10, and half of that moves up. Estimate."),
    "elast": (.10 / .02, "Value lost per point of take rate above 10%. Your brief: 10% for every 2 points."),
    "elast_from": (.10, "Take rate above which value is lost. Your brief."),
    "wd_ref": (45., "Smallest withdrawal behind the workbook's £1,050 earned per paid month. The payout variants move away from this point."),
    "wd_react": (.5, "Share of second withdrawals in a month that sellers drop once each one costs money. Estimate."),
    "wd_sizes": ([.5, .75, 1., 1.25, 1.5], "Stage prices inside each size band, as multiples of the band's average, so one price doesn't decide who reaches a minimum. Estimate."),
}


def new(k): return NEW[k][0]
# endregion


# region Commission schedules
@dataclass(frozen=True)
class Commission:
    """One commission model. `tiers` is ((up to, rate), ...) and the last tier has no limit."""
    kind: str                    # flat, standing, lifetime, client, orders
    tiers: tuple
    above: float = None          # rate on the part of a stage above `cap`, if lower
    cap: float = 1000.
    name: str = ""

    @property
    def low(self): return min(r for _, r in self.tiers) if self.above is None else min(self.above, min(r for _, r in self.tiers))


def marginal(tiers, lo, hi):
    """Average rate on the slice from `lo` to `hi` of a cumulative schedule."""
    lo, hi = np.broadcast_arrays(np.asarray(lo, float), np.asarray(hi, float))
    total, start = np.zeros(lo.shape), 0.
    for end, rate in tiers:
        end = np.inf if end is None else end
        total += rate * np.clip(np.minimum(hi, end) - np.maximum(lo, start), 0, None)
        start = end
    return total / (hi - lo)


def _overlay(c, rate, price):
    if c.above is None: return rate
    over = np.clip(price - c.cap, 0, None) / price
    return rate * (1 - over) + np.minimum(rate, c.above) * over


def _norm_ppf(q):
    """Inverse normal by bisection on erf, so SciPy isn't needed."""
    from math import erf, sqrt
    out = []
    for x in q:
        lo, hi = -8., 8.
        for _ in range(60):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if .5 * (1 + erf(mid / sqrt(2))) < x else (lo, mid)
        out.append((lo + hi) / 2)
    return np.array(out)


_Q = (np.arange(60) + .5) / 60
_Z = _norm_ppf(_Q)


def sellers(stage):
    """Seller cohort for a stage: monthly earnings, months on the platform, and share of stage value."""
    shape = np.array(new("earn_shape"))
    k = a1("Monthly earnings per paid account") * np.sum(MIX / shape)
    mean = shape * k                                        # so that value / sellers = £700
    sig = new("spread")
    m = mean[:, None] * np.exp(sig * _Z - sig ** 2 / 2)[None, :]
    m *= (mean / m.mean(1))[:, None]
    g = new("growth")[stage] + new("churn")
    t = np.arange(1, 121)
    tw = np.exp(-g * t); tw /= tw.sum()
    return m, t, tw


@lru_cache(maxsize=None)
def segments(c, stage, mature=False, gaming=True):
    """(price, share of value, commission rate) for every kind of deal, with equal deals added together."""
    price, w, r = _segments(c, stage, mature, gaming)
    key = np.round(r, 6) + price * 10
    _, i, back = np.unique(key, return_index=True, return_inverse=True)
    return price[i], np.bincount(back, w), r[i]


def _segments(c, stage, mature, gaming):
    """(price, share of value, commission rate) for every kind of deal under a schedule."""
    if c.kind == "standing":
        sh = np.array(RUNG_SHARE["Mature" if mature else STAGES[stage]])
        price = np.repeat(TICKET, 5); w = np.outer(MIX, sh).ravel()
        return price, w, _overlay(c, np.tile([r for _, r in c.tiers], 4), price)
    if c.kind == "flat":
        price, w, r = TICKET.copy(), MIX.copy(), np.full(4, c.tiers[0][1])
    elif c.kind == "client":
        q = new("repeat")[stage]
        n = np.arange(60)
        ow = (1 - q) * q ** n; ow /= ow.sum()
        price = np.repeat(TICKET, 60); nn = np.tile(n, 4)
        w = np.outer(MIX, ow).ravel(); r = marginal(c.tiers, nn * price, (nn + 1) * price)
    else:
        m, t, tw = sellers(stage)
        M = np.repeat(m[:, :, None], len(t), 2); T = np.broadcast_to(t, M.shape)
        W = (MIX[:, None, None] * (m / m.sum(1, keepdims=True))[:, :, None] * tw)
        P = np.broadcast_to(TICKET[:, None, None], M.shape)
        if c.kind == "lifetime":
            r = marginal(c.tiers, M * (T - 1), M * T)
        else:
            per = M / P
            r = marginal(c.tiers, per * (T - 1), per * T)
            if gaming:
                parts = np.clip(np.floor(P / 5), 1, new("split")) * (P <= 1000) + (P > 1000)
                rs = marginal(c.tiers, per * parts * (T - 1), per * parts * T)
                g = new("gamers") * (P <= 1000)
                r = r * (1 - g) + rs * g
        price, w, r = P.ravel(), W.ravel(), r.ravel()
    r = _overlay(c, r, price)
    if mature:
        target = new("mature")
        if c.kind == "flat":                                  # no seller ladder: more value moves to large stages
            if c.above is None: return price, w, r
            over = np.clip(price - c.cap, 0, None) / price
            lam = max(0, (target - (w * over).sum()) / (over[-1] - (w * over).sum()))
            w2 = w * (1 - lam); w2[-1] += lam
            return price, w2, r
        base_low = min(x for _, x in c.tiers)
        low = _overlay(c, np.full(4, base_low), TICKET)
        at_low = np.isclose(r, np.interp(price, TICKET, low)) | (r < np.interp(price, TICKET, low) + 1e-9)
        lam = max(0, (target - w[at_low].sum()) / (1 - w[at_low].sum()))
        price = np.concatenate([price, TICKET]); w = np.concatenate([w * (1 - lam), MIX * lam]); r = np.concatenate([r, low])
    return price, w, r
# endregion


# region Policy and cost levers
@dataclass(frozen=True)
class Policy:
    """Everything a candidate sets besides the commission."""
    client: float = 0.           # client fee, share of the stage price
    client_cap: float = None     # most it can be on one stage, £
    min_fee: float = 1.          # smallest commission on a stage, £
    min_pay: float = 20.         # smallest card payment or wallet top-up, £
    min_price: float = 5.        # smallest stage price, £
    bank: float = .30            # share of stage value paid by Pay by Bank
    bank_from: float = None      # only stages at or above this price; None spreads it as the workbook does
    fx_spread: float = 0.        # margin on converted value
    intl_pass: bool = False      # pass overseas card costs on at cost (breaks the no-surcharge rule)
    earn: float = 1050.          # earnings per paid account in a paid month
    plans: float = 1.            # plan take-up against the workbook
    annual_pro: float = None     # yearly price of Individual Pro
    costs: str = "plan"          # plan = the workbook's Plan inputs, today = its Assumptions, lean = LEAN below
    ticketed: bool = True        # False uses the workbook's single £350 payment
    vat_flag: bool = False       # True registers for VAT from Medium, as the workbook's Model sheet does
    prod: float = None           # product commission; None follows the stage schedule, as in the first run
    wd_min: float = None         # smallest withdrawal, £; None keeps `earn` and the workbook's 1.5 withdrawals
    wd_fee: float = 0.           # withdrawal fee, £
    wd_free: int = 0             # free withdrawals per calendar month


_MAP = {"sb_compute": "Supabase production compute", "sb_staging": "Supabase staging compute", "app": "App Platform, production",
        "allow": "App Platform egress allowance", "oxr": "Open Exchange Rates", "mon": "Monitoring, logs and alerts",
        "casa": "Google Drive security assessment", "seats": "Staff seats on software", "ai": "AI coding tools",
        "other": "Design, analytics, helpdesk, accounting", "acct": "Accountant and bookkeeping"}


def _cost_table(which):
    g = p4 if which == "plan" else a4
    t = {k: g(v) for k, v in _MAP.items()}
    t["pitr"] = p4("Point-in-time recovery") if which == "plan" else a4("Point-in-time recovery, 7 days")
    t["staging"] = p4("App Platform, staging") if which == "plan" else a4("App Platform, staging")
    t["node"] = p4("Safety node") if which == "plan" else a4("Safety node, production and staging")
    t["ins"] = p4("Insurance") if which == "plan" else a4("Insurance (professional, cyber, employer)")
    t["legal"], t["support"], t["content"] = g("Legal and compliance retainer"), g("Support, disputes, trust and safety"), g("Content production")
    t["gb"] = [p1("Stored files per user (GB)") if which == "plan" else a1("Stored files per user")] * 4
    for k, lab in [("sb_plan", "Supabase plan"), ("cache", "Managed Valkey (shared cache)"), ("reg", "Container Registry"), ("cf", "Cloudflare plan (Turnstile is free)"),
                   ("mail", "Resend transactional plan"), ("mail_inc", "Resend emails included"), ("mail_over", "Resend overage"), ("news", "Resend newsletter plan"),
                   ("se", "Sightengine plan"), ("se_inc", "Sightengine operations included"), ("stax", "Stripe Tax"), ("pen", "Penetration test, spread monthly"),
                   ("ico", "ICO fee and Companies House"), ("dom", "Domain names"), ("founder", "Founder pay"), ("eng", "Engineering"),
                   ("finops", "Finance and compliance"), ("mkt", "Marketing staff")]:
        t[k] = a4(lab)
    t["cac"] = [a1("Paid acquisition per new registration")] * 4
    return t


COSTS = {"today": _cost_table("today"), "plan": _cost_table("plan")}
LEAN = []                                                  # (key, stage, new value, note), filled by the audit


def set_lean(items):
    LEAN[:] = items
    t = {k: list(v) for k, v in COSTS["plan"].items()}
    for key, stage, value, _ in items: t[key][stage] = value
    COSTS["lean"] = t
# endregion


# region Payout model
@lru_cache(maxsize=None)
def _reach(minimum):
    """Paid sellers per £ earned, and the share of paid months with room for a second withdrawal.

    Each seller finishes a random (Poisson) number of stages a month at their own average, and withdraws the
    whole balance at month end once it reaches the minimum. What is left below it carries to the next month."""
    from math import ceil, exp
    m = sellers(1)[0]; paid = twice = 0.
    mult = new("wd_sizes")
    for b in range(4):
        for e in m[b]:
            count = MIX[b] * e / m[b].sum() / e / len(mult)             # sellers behind £1 of monthly value
            for x in mult:
                price = TICKET[b] * x; lam = e / price
                k = max(1, ceil(minimum / (price * (1 - new("elast_from"))) - 1e-9))
                top = int(max(2 * k, lam + 10 * lam ** .5 + 12)) + 1
                pmf = np.empty(top); pmf[0] = exp(-lam) if lam < 700 else 0.
                for n in range(1, top): pmf[n] = pmf[n - 1] * lam / n
                if lam > 300: paid += count; twice += count; continue
                T = np.zeros((k, k))
                for a in range(k):
                    T[a, a:] = pmf[:k - a]; T[a, 0] += 1 - pmf[:k - a].sum()
                A = np.vstack([T.T - np.eye(k), np.ones(k)]); pi = np.linalg.lstsq(A, np.r_[np.zeros(k), 1.], rcond=None)[0]
                paid += count * sum(pi[a] * (1 - pmf[:k - a].sum()) for a in range(k))
                twice += count * sum(pi[a] * (1 - pmf[:2 * k - a].sum()) for a in range(k))
    return paid, twice / paid


def payouts(pol):
    """(paid account-months per £ of stage value, withdrawals per paid month, fee income per paid month)."""
    if pol.wd_min is None: return 1 / pol.earn, WD, 0.
    (p, t), (p0, t0) = _reach(pol.wd_min), _reach(new("wd_ref"))
    extra = (WD - 1) * t / t0
    if pol.wd_fee: extra *= 1 - new("wd_react")
    charged = extra + 1 if not pol.wd_free else extra
    return p / p0 / pol.earn, 1 + extra, charged * pol.wd_fee
# endregion


# region Monthly profit
def month(c, pol, stage, scen=1, mature=False, elastic=True, users=None, gaming=True, volume=1., prod=None, reading="deal", live=False):
    """One month of Projective's income and costs. Every formula matches the workbook's 'Plan model' sheet."""
    t = COSTS[pol.costs]
    U = USERS[stage] if users is None else users
    v = lambda lab: a3(lab)[scen]
    regs0 = a4("New registrations per month")[stage]
    regs = regs0 if users is None else U * (regs0 / USERS[stage] if USERS[stage] else .15)
    mau = U * a1("Monthly active users")
    gmv0 = U * v("Registered users who buy in a year") * v("Spend per buyer per year") / 12 * volume
    price, w, r = segments(c, stage, mature, gaming)
    if pol.ticketed:
        rate = np.maximum(r, pol.min_fee / price)
        cli = pol.client * price if pol.client_cap is None else np.minimum(pol.client * price, pol.client_cap)
        cli = cli / price
    else:
        rate, cli = r, np.full_like(r, pol.client)
    take = rate + cli
    over = np.clip(take - new("elast_from"), 0, None)
    if not elastic: keep = np.ones_like(take)
    elif reading == "deal": keep = np.clip(1 - new("elast") * over, 0, None)
    else:
        avg = (w * take).sum(); keep = np.full_like(take, max(0, 1 - new("elast") * max(0, avg - new("elast_from"))))
    if pol.min_price > 5: keep = np.where(price <= TICKET[0], keep * (1 - new("small_lost")), keep)
    g = gmv0 * w * keep
    gmv = g.sum()
    fee, clf = (g * rate).sum(), (g * cli).sum()
    if pol.ticketed: n, pays = (g / price).sum(), (g / np.maximum(price, pol.min_pay)).sum()
    else: n = pays = gmv / a1("Average card payment")
    pays *= 1 + REFUND
    pro, team, biz, ag = (U * v(x) * pol.plans for x in ("Users on Individual Pro", "Users who hold a Pro Team plan", "Users who hold a Business Pro plan", "Users who hold an Agency or Enterprise plan"))
    py = pol.annual_pro or a1("Individual Pro, annual")
    sub = (pro * ((1 - ANNUAL) * a1("Individual Pro, monthly") + ANNUAL * py / 12) + team * ((1 - ANNUAL) * a1("Pro Team, monthly") + ANNUAL * a1("Pro Team, annual") / 12)
           + biz * ((1 - ANNUAL) * a1("Business Pro, monthly") + ANNUAL * a1("Business Pro, annual") / 12)
           + ag * (a1("Agency or Enterprise, base") + a1("Paid extra seats per Agency or Enterprise") * a1("Price per extra seat")))
    orders, pv = U * v("Marketplace product orders per month"), a1("Average product order")
    if prod is None: prod = pol.prod
    if prod is None:                                        # products use the model's own schedule
        prod = (w * r).sum() if c.kind in ("standing", "lifetime", "orders") else c.tiers[0][1]
    pk = max(0, 1 - new("elast") * max(0, prod - new("elast_from"))) if elastic else 1
    orders *= pk
    com = orders * pv * prod
    fxv = gmv * new("fx_share") if pol.fx_spread else 0
    fxr = fxv * pol.fx_spread
    ic = (CARD["intl"][0] * (CARD["intl"][1] - CARD["uk"][1]) + SETTLE_SHARE * SETTLE) if pol.intl_pass else 0
    per, wds, wfee = payouts(pol); accts = gmv * per
    gross = fee + clf + sub + com + fxr + accts * wfee
    reg = stage >= 2 if pol.vat_flag else gross * 12 > 90000
    net = gross - (gross * UKFEES * VAT_IN if reg else 0)
    vol = (gmv + clf) * (1 + REFUND)
    card = vol * BLEND + pays * FIXED
    if pol.bank_from is None: card -= vol * pol.bank * (UK_RATE - .005)
    else:
        ok = price >= pol.bank_from; elig = g[ok].sum()
        use = min(pol.bank * gmv, UK_SHARE * elig) if elig else 0
        pp = price[ok]; bs = g[ok] / elig * use * (1 + REFUND) * (1 + cli[ok]) if elig else 0
        pc = pp * (1 + cli[ok])
        card += (bs * (np.minimum(.005 * pc + .2, 5) / pc - UK_RATE - FIXED / pc)).sum() if elig else 0
    card -= vol * ic
    fxc = vol * SETTLE_SHARE * SETTLE + fxv * new("fx_open") * CONV_COST
    conn = accts * ACCT + gmv * (PO_PCT + XB_SHARE * XB) + accts * wds * PO_FIX
    disp = pays * DISP * DISP_FEE * (1 + DISP_LOST) + vol * DISP * DISP_LOST
    subc = sub * (BLEND + a1("Stripe Billing")) + (pro + team + biz) * ((1 - ANNUAL) + ANNUAL / 12) * FIXED + ag * FIXED
    prodc = orders * (pv * (BLEND + PO_PCT) + FIXED + RADAR)
    idc = regs * a1("New users who verify identity") * a1("Stripe Identity per verification")
    stripe = card + fxc + pays * RADAR + conn + disp + subc + prodc + idc + t["stax"][stage]
    s = {k: x[stage] for k, x in t.items()}
    if live: s.update(pitr=100., sb_compute=max(15., s["sb_compute"]))
    unc, ca = mau * a1("Files served per active user") * a1("Egress not served from cache"), mau * a1("Files served per active user") * (1 - a1("Egress not served from cache"))
    gb = U * s["gb"]
    sb = (s["sb_plan"] + s["sb_compute"] + s["sb_staging"] + s["pitr"] - 10 + max(0, U * a1("Database size per user") / 1000 - 8) * a1("Supabase disk above 8 GB")
          + max(0, gb - a1("File storage included")) * a1("Supabase file storage above 100 GB") + max(0, unc - 250) * a1("Supabase egress, uncached") + max(0, ca - 250) * a1("Supabase egress, cached")) / FX
    do = (s["app"] + s["staging"] + max(0, unc - s["allow"]) * a1("App Platform egress overage") + s["node"] + s["cache"] + s["reg"] + 5
          + max(0, gb * a1("Files copied nightly to Spaces") - 250) * a1("Spaces storage above 250 GiB")) / FX
    host = sb + do + s["cf"] / FX + s["dom"]
    soft = ((s["mail"] + max(0, mau * a1("Emails per active user") + regs * 5 - s["mail_inc"]) / 1000 * s["mail_over"] + s["news"] + s["se"]
             + max(0, mau * a1("Moderation checks per active user") - s["se_inc"]) * a1("Sightengine overage") + max(0, mau * a1("Link checks per active user") - 1e5) / 1000 * .5
             + mau * a1("Search tokens per active user") / 1e6 * .06 + s["oxr"] + s["casa"] + s["mon"] + s["seats"] * a1("GitHub Team per seat")) / FX
            + s["seats"] * a1("Google Workspace Starter per seat") + s["ai"] + s["other"])
    prof = s["acct"] + s["ins"] + s["legal"] + s["pen"] + s["ico"]
    extra = (0 if reg else VAT * (host + soft)) + a1("Contingency on hosting, software and professional costs") * (host + soft + prof)
    mkt = regs * s["cac"] + s["content"]
    people = s["founder"] + s["eng"] + s["support"] + s["finops"] + s["mkt"]
    op = net - stripe - host - soft - prof - extra - mkt - people
    return dict(users=U, gmv0=gmv0, gmv=gmv, fee=fee, client=clf, subs=sub, products=com, fx=fxr, payout_fees=accts * wfee, accounts=accts, connect=conn, net=net, vat=gross - net, stripe=stripe, running=host + soft + prof + extra,
                marketing=mkt, people=people, op=op, year=op * 12, margin=op / net if net else 0, take=(fee + clf) / gmv if gmv else 0, commission=fee / gmv if gmv else 0,
                client_rate=clf / gmv if gmv else 0, kept=gmv / gmv0 if gmv0 else 0, stages=n, pays=pays, reg=reg, host=host, soft=soft, prof=prof, extra=extra)
# endregion


STANDING_B = Commission("standing", tuple(zip([None] * 5, RUNG_RATE)), name="B. 12% to 5% by Standing")
FLAT5 = Commission("flat", ((None, .05),), name="A. Today, flat 5%")
POL_A = Policy(min_fee=0, min_pay=0, bank=0, earn=700, costs="today", ticketed=False, vat_flag=True)
POL_B = Policy(client=p1("Client fee on stages"))


# region Candidates
PCT_ = lambda x: f"{x * 100:g}%"
GBP_ = lambda x: f"£{x:,.0f}"
AUDIT = [  # key, stage, new value, what changes and why service holds up
    ("legal", 2, 350., "Fixed-price legal jobs instead of a retainer"),
    ("cac", 2, 1., "Cap paid sign-ups at £1,000 a month and lean on referrals"),
    ("legal", 3, 2500., "The in-house compliance person takes routine work off the retainer"),
    ("acct", 3, 1200., "The in-house finance person does the bookkeeping"),
    ("cac", 3, 1.5, "Paid sign-ups at £1.50 each, with more from referrals"),
]
set_lean(AUDIT)

CLIENT_FEES = {"0%": (0, None), "2.5%": (.025, None), "3.5%": (.035, None), "5%": (.05, None), "3.5%, at most £50": (.035, 50.)}


def ladder(kind, tiers, above=None):
    unit = (lambda x: f"{x:g}") if kind == "orders" else GBP_
    txt = ", ".join(f"{PCT_(r)} to {unit(e)}" if e else f"then {PCT_(r)}" for e, r in tiers)
    if above: txt += f"; at most {PCT_(above)} above £1,000 of a stage"
    return Commission(kind, tuple(tiers), above=above, name=txt)


def candidates():
    """Every commission schedule tested, as (model, asked for in the brief, schedule)."""
    out = [("Control: flat", False, Commission("flat", ((None, r),), name=f"{PCT_(r)} on everything")) for r in (.08, .085, .09, .095, .10, .11, .12)]
    asked = [((1e3, .10), (1e4, .08), (5e4, .065), (None, .05)), ((1e3, .12), (1e4, .08), (5e4, .06), (None, .05)), ((5e3, .10), (5e4, .075), (None, .05))]
    for t in asked: out += [("1 Lifetime earnings", True, ladder("lifetime", t)), ("1 + 4 combined", False, ladder("lifetime", t, .05))]
    for a, b in ((5e3, 5e4), (1e4, 5e4), (2.5e4, 1e5)):
        for r in ((.10, .08, .06), (.10, .085, .07), (.10, .09, .07), (.10, .09, .08), (.11, .09, .07), (.11, .09, .08), (.12, .09, .06), (.12, .09, .07), (.12, .10, .08)): out.append(("1 Lifetime earnings", False, ladder("lifetime", ((a, r[0]), (b, r[1]), (None, r[2])))))
    for e in (.10, .11, .12):
        for T in (1e3, 1.5e3, 2.5e3):
            for a in (.05, .06, .07, .08): out.append(("2 Per client", a < .07 and T != 1.5e3 and e != .11, ladder("client", ((T, e), (None, a)))))
    for r in ((.12, .10, .075, .05), (.10, .08, .06, .05), (.10, .09, .08, .07), (.11, .09, .08, .07), (.11, .10, .09, .08), (.12, .10, .08, .07), (.12, .10, .09, .08)):
        out.append(("3 Order count", r[2] == .075, ladder("orders", ((10, r[0]), (50, r[1]), (150, r[2]), (None, r[3])))))
    for e in (.08, .10, .11, .12):
        for a in (.04, .05, .06, .07): out.append(("4 Stage size", a < .06, Commission("flat", ((None, e),), above=a, name=f"{PCT_(e)} to £1,000 of each stage, {PCT_(a)} above")))
    return out


TARGET = 500000 / 12
BEST_OPS = Policy(bank=.5, bank_from=250, fx_spread=.025, costs="lean")


def floor(c, pol, detail=False):
    """Worst net margin over every price, card, seller location and bracket, £ for each stage."""
    worst = None
    for price in (5, 10, 20, 50, 100, 250, 500, 1000, 2500, 5000, 10000):
        if price < pol.min_price: continue
        for seller in ("new", "mature"):
            for rail in ("uk", "prem", "eea", "intl", "usd", "bank"):
                if rail == "bank" and price < 250: continue
                for away in (False, True):
                    u = unit(c, pol, price, seller, rail, away)
                    if worst is None or u["net"] < worst[0]: worst = (u["net"], price, seller, rail, away)
    return worst if detail else worst[0]


def fx_margin(spread):
    """What is left of £1 converted when the platform buys all of it from Stripe and the spread carries VAT."""
    return spread * (1 - VAT_IN) - CONV_COST


def least_withdrawal(c, pol, worst=True):
    """Smallest monthly withdrawal whose sales cover Stripe's £2 account fee and 10p payout fee."""
    need = 0.
    for price in (5, 10, 20, 50, 100, 250, 500, 1000):
        for seller in ("new", "mature"):
            for rail in (("uk", "prem", "eea", "intl", "usd") if worst else ("uk",)):
                for away in ((False, True) if worst else (False,)):
                    u = unit(c, pol, price, seller, rail, away)
                    left = u["net"] + price * (ACCT + WD * PO_FIX) / pol.earn
                    need = max(need, (ACCT + PO_FIX) / left * u["gets"])
    return need


def rate_on(c, price, seller):
    """Commission rate on one stage for a seller who just joined, or one in the lowest bracket."""
    if c.kind in ("flat",): r = c.tiers[0][1]
    elif seller == "mature": r = c.tiers[-1][1]
    elif c.kind in ("client", "lifetime"): r = float(marginal(c.tiers, 0, price))
    else: r = c.tiers[0][1]
    return float(_overlay(c, np.array(r), np.array(float(price))))


def unit(c, pol, price, seller="new", rail="uk", away=False):
    """One paid stage. `away` is a seller outside the UK. 'usd' is an overseas card settling in dollars.
    'conv' is an overseas client paying in dollars for a stage priced in pounds, converted by Stripe at 2%.
    'conv3' also pays the 1% settlement fee, as when dollars land in a dollar balance before converting."""
    fee = max(pol.min_fee, price * rate_on(c, price, seller))
    cli = pol.client * price if pol.client_cap is None else min(pol.client * price, pol.client_cap)
    turned = rail in ("conv", "conv3")
    fxf = pol.fx_spread * (price + cli) if turned else 0.
    pays = price + cli + fxf
    share = price / max(price, pol.min_pay)
    uk_client = rail in ("uk", "prem", "bank")
    if rail == "bank": card = min(.005 * pays + .2, 5)
    else: card = pays * {"uk": CARD["uk"][1], "prem": CARD["prem"][1], "eea": CARD["eea"][1], "intl": CARD["intl"][1], "usd": CARD["intl"][1] + SETTLE, "conv": CARD["intl"][1] + CONV_COST, "conv3": CARD["intl"][1] + CONV_COST + SETTLE}[rail] + (FIXED + RADAR) * share
    per, wds, wfee = payouts(pol)
    out = price * (PO_PCT + (XB if away else 0) + per * (ACCT + wds * PO_FIX))
    wd = price * per * wfee                                    # this stage's part of the seller's withdrawal fees
    vat = VAT_IN * ((0 if away else fee + wd) + (cli if uk_client else 0))
    return dict(price=price, pays=pays, gets=price - fee, fee=fee, client=cli, fx=fxf, wd=wd, stripe=card + out, vat=vat, net=fee + cli + fxf + wd - card - out - vat, take=(fee + cli) / price)


def judge(c, pol):
    """Run one candidate against every target."""
    deal = [month(c, pol, s) for s in (1, 2, 3)]
    blend = [month(c, pol, s, reading="blend") for s in (1, 2, 3)]
    old = [month(c, pol, s, mature=True) for s in (1, 2, 3)]
    fails = []
    for tag, r in (("", deal), (" (average reading)", blend)):
        if r[0]["op"] < 0: fails.append("Small" + tag)
        if r[1]["op"] < 0: fails.append("Medium" + tag)
        if r[2]["op"] < TARGET or r[2]["margin"] < .2: fails.append("Large" + tag)
    fails += [STAGES[s + 1] + " (mature mix)" for s, goal in enumerate((0, 0, TARGET)) if old[s]["op"] < goal]
    if floor(c, pol) < 0: fails.append("Unit floor")
    if pol.fx_spread and fx_margin(pol.fx_spread) < 0: fails.append("Currency floor")
    return dict(c=c, pol=pol, small=deal[0], medium=deal[1], large=deal[2], blend=blend, mature=old[2], old=old, fails=fails, ok=not fails)


def grid():
    """Every schedule x client fee x Pay by Bank share x currency margin x cost plan."""
    rows = []
    for model, asked, c in candidates():
        for fee_name, (cl, cap) in CLIENT_FEES.items():
            for bank in (.3, .5, .6):
                for fx in (0., .015, .025):
                    for costs in ("plan", "lean"):
                        pol = Policy(client=cl, client_cap=cap, bank=bank, bank_from=250, fx_spread=fx, costs=costs)
                        rows.append(dict(model=model, asked=asked, fee_name=fee_name, **judge(c, pol)))
    return rows


def breakeven(c, pol, stage, live=True, scen=1):
    """Users and monthly stage value at which the stage's team and tools are just covered."""
    lo, hi = 1., 5e6
    f = lambda u: month(c, pol, stage, scen, users=u, live=live and stage == 0)["op"]
    if f(hi) < 0: return None
    for _ in range(60):
        mid = (lo + hi) / 2
        lo, hi = (lo, mid) if f(mid) > 0 else (mid, hi)
    r = month(c, pol, stage, scen, users=hi, live=live and stage == 0)
    return hi, r["gmv"], r["gmv0"]
# endregion


DIALS = [
    ["security.platform_params: change these rows (supabase/migrations/00005001_seed_platform_params.sql, edited in place)"],
    ["platform_fee_bp", "500", "1200", "Becomes the first-bracket rate and the fallback. Change it only in the same release as platform_fee_tiers and the new lookup, or every returning client is overcharged."],
    ["fx_spread_bp", '{"default": 150}', '{"default": 250}', "Stripe takes 2% to convert. Set this before fx_checkout_enabled is turned on."],
    ["min_withdrawal_minor", '{"default": 1000, "GBP": 1000, "USD": 1000, "EUR": 1000, "CHF": 1000, "CAD": 1500, "AUD": 2000, "SGD": 1500, "JPY": 2000, "INR": 100000, "ZAR": 20000, "NGN": 2000000, "AED": 4500}',
     '{"default": 5000, "GBP": 5000, "USD": 6500, "EUR": 6000, "CHF": 6000, "CAD": 9000, "AUD": 10000, "SGD": 9000, "JPY": 10000, "INR": 550000, "ZAR": 120000, "NGN": 10000000, "AED": 24000}', "£50, and the same value elsewhere at the seeded rates, rounded up. A plain 5x would leave $50 and €50 worth less than £50."],
    ["security.platform_params: add these rows"],
    ["platform_fee_tiers", "None", '{"GBP": [[100000, 1200], [400000, 1000], [null, 800]], "USD": [[130000, 1200], [520000, 1000], [null, 800]], "EUR": [[120000, 1200], [480000, 1000], [null, 800]], "CHF": [[110000, 1200], [440000, 1000], [null, 800]], "CAD": [[170000, 1200], [680000, 1000], [null, 800]], "AUD": [[190000, 1200], [760000, 1000], [null, 800]], "SGD": [[170000, 1200], [680000, 1000], [null, 800]], "JPY": [[190000, 1200], [760000, 1000], [null, 800]], "ZAR": [[2300000, 1200], [9200000, 1000], [null, 800]]}',
     "[upper limit in minor units, rate in basis points]. Read against what this seller has already been paid by this client in that currency. A stage that crosses a limit is split at it."],
    ["client_fee_bp", "None", "350", "3.5% of the stage price, inside the first price the client sees."],
    ["client_fee_cap_minor", "None", '{"GBP": 5000, "USD": 6400, "EUR": 5900, "CHF": 5600, "CAD": 8700, "AUD": 9700, "SGD": 8500, "JPY": 9600, "ZAR": 120000}', "£50 a stage. It starts to help above £1,429."],
    ["min_stage_price_minor", "None", '{"GBP": 500, "USD": 640, "EUR": 590, "CHF": 560, "CAD": 870, "AUD": 970, "SGD": 850, "JPY": 960, "ZAR": 12000}', "£5 smallest stage."],
    ["min_platform_fee_minor", "None", '{"GBP": 100, "USD": 130, "EUR": 120, "CHF": 110, "CAD": 170, "AUD": 190, "SGD": 170, "JPY": 190, "ZAR": 2300}', "Optional. £1 smallest stage commission, kept from the first run. It only acts under £12.50. Without it the worst £5 stage still keeps 21p."],
    ["min_card_payment_minor", "None", '{"GBP": 2000, "USD": 2500, "EUR": 2300, "CHF": 2200, "CAD": 3500, "AUD": 3900, "SGD": 3400, "JPY": 3800, "ZAR": 46000}', "Optional. £20 smallest card payment; the rest stays in the client's wallet. Worth £22 a month at Medium."],
    ["earned_placement_days", "None", "7", "Length of a promoted flight earned by Standing, as modelled here. Since replaced by counted clicks (Decision #770, finance-model.md 16.10)."],
    ["Leave these rows alone"],
    ["withdrawal_fee_minor, free_withdrawals_per_month", "None", "Don't add them", "Variant A has no withdrawal fee. Variants B and C would need both."],
    ["pending_release_days", "7", "7", "Stays as the standard. org.standing_levels carries the shorter earned windows."],
    ["instant_payout_fee_bp", "null", "null", "Still unpriced (Decision #337, ruling P3)."],
    ["Other seeds and tables this needs"],
    ["finance.standing_commission_tiers (00005030, line 222)", "800, 800, 750, 700, 650", "800, 800, 800, 800, 800", "Products become 8% flat with no code change: finance.fn_effective_commission_bp keeps reading it. Rewrite the five notes. Drop nothing."],
    ["org.standing_levels (00000011, line 1309; seed 00005020)", "No such columns", "clearing_days smallint: 7, 7, 5, 4, 3. earned_placements smallint: 0, 0, 1, 2, 3 a quarter", "The replacement rewards. Change the L5 text 'Boosted discovery and the lowest commission.'"],
    ["finance.client_seller_totals (new table)", "None", "payer, payee, currency, released_minor; unique on the first three; RLS on; no read by the other side", "The running total behind the tiers. Lock the row inside the release, and add the gross released, never what was only funded. Lower it on a refund."],
    ["finance.fn_escrow_fee_bp (00001200, line 1908)", "Takes the payer only", "Takes payer, payee, currency and amount, and returns a fee, not a rate", "Twelve call sites in 00001150, 00001155, 00001200, 00001210 and 00001260 multiply a rate today; the basket preview and the wallet's rate line in 00001210 (lines 2865 and 1163) read one too. A contract in finance.negotiated_rates still wins."],
    ["finance-model.md"],
    ["Header note, lines 3 to 11", "the platform service fee is **5%** — this is now canonical", "The stage commission is 12%, 10%, then 8% per client, plus a 3.5% client service fee", "Cite the new decision row. Keep 'Stripe processing costs are absorbed by Projective'."],
    ["§1.1 Project Service Fee, line 17", "**Standard Service Fee:** 5%, applied to each project stage upon escrow release.", "**Stage commission (the seller pays):** 12% of the first £1,000 one client pays one seller, 10% of the next £3,000 and 8% of everything after, taken on each release and split where a stage crosses a limit.", "Add: **Client service fee:** 3.5% of the stage price, at most £50 a stage, always inside the displayed total."],
    ["§1.2 Marketplace Commissions, lines 36 to 49", "8–20%; 'The base rate tapers with earned Standing' and its table", "**8% flat** for every seller. Standing and plans never change it", "Delete 'the single strongest retention mechanic available'. The 20% boost tier stays Planned."],
    ["§7 Wallet States, line 377", "Window length = pending_release_days (7 days)", "Add: shorter for L3 to L5, at 5, 4 and 3 days, when the client pressed Approve. Automatic approvals and product sales keep 7", "3 days matches aml_churn_window_hours and aml_safety_hold_hours (72)."],
    ["§11 Multi-Currency & FX, lines 765, 784 and the example after it", '{"default": 150}, 1.5%; £1.47 margin, £98.53, €115.28', '{"default": 250}, 2.5%; £2.43 margin, £97.57, €114.15', "Add: charged only when money is converted. A client can always pay in the stage's own currency without it."],
    ["§13 Money-Movement Rules, line 818", "roughly £10 each: GBP · USD · EUR · CHF 10.00 …", "roughly £50 each, with the values above. No withdrawal fee. Closing an account pays out the whole balance, whatever it is", "The threshold schedule's floor moves with it."],
    ["§16.1 entitlement matrix, line 1223", "Service fee: 5%; a rate only by contract", "Stage commission: 12%, 10%, 8% per client; a rate only by contract", ""],
    ["§16.3 The Standing ladder, table at line 1263", "Marketplace commission: 8%, 8%, 7.5%, 7%, 6.5%", "Clearing after approval: 7, 7, 5, 4, 3 days. Earned promoted placements a quarter: 0, 0, 1, 2, 3", "Standing no longer changes any price."],
    ["§16.4 title and text, lines 1355 to 1385", "The 5% service fee and where it may flex", "The stage commission and where it may flex. It falls only with what one client has paid one seller, or by contract", "Update the worked example: 12% of 1,050 is 126; 10% of 1,055 is 105, never 106."],
    ["New §1.6 Hiring gate", "None", "Hire the Medium team (£7,000 a month) after three months in a row of £100,000 paid stage value. First hire (£3,500) at £67,000", "Covers the mature mix, £700 paid per account and £1,000 to spare."],
    ["Worked figures at lines 154, 188, 257, 264, 426, 449, 463, 473, 584, 879 and 1560", "5% (or a 6.5% commission)", "'the stage commission', and 8% at line 1560", "Same-change rule: examples that state 5% become wrong."],
    ["PRODUCT_SPEC.md"],
    ["Line 1975 (moderation consequences)", "weighting and commission rate that rung carries", "weighting, clearing time and earned placements that rung carries", ""],
    ["Lines 2612 to 2616 (paying in your own currency)", "a disclosed conversion margin", "a disclosed 2.5% conversion fee, charged only when Projective converts", "The choice to pay in the listing's own currency must stay: it is what keeps the fee optional."],
    ["Line 2665 (withdrawals)", "a per-currency minimum (about £10, `finance-model.md` §13)", "a per-currency minimum (about £50, `finance-model.md` §13) and no fee", "Closing an account still pays out everything."],
    ["Lines 2678 to 2684 (safety window)", "a 7-day safety window", "a 7-day safety window, or 5, 4 or 3 days for a Trusted, Expert or Elite seller when the client pressed Approve", "Also line 4812: the client's time to dispute after approval follows the same window."],
    ["Line 2877 (pricing page promise)", "the 5% service fee — one sentence saying it is the same on every plan, with the Standing taper …", "the stage commission, 12%, 10% then 8% with the same client — one sentence saying it is the same on every plan", "Drop the sentence about the Standing taper."],
    ["Line 2918 (what never scales with a plan)", "and the 5% fee, which flexes only by contract", "and the stage commission, which falls with a client's spend and otherwise flexes only by contract", ""],
    ["Lines 3886 to 3887 (escrow preview)", "the client funds each stage's price with nothing added, and the payee is released that price less the flat 5%", "the client funds each stage's price plus the 3.5% service fee, shown as one total, and the payee is released that price less the stage commission", "The client's total must be the first figure shown (DMCC Act 2024 s.230)."],
    ["Lines 4178 to 4184 (direct sale)", "which tapers with the seller's Standing … never tapers with Standing (Decision #337, ruling M1)", "a flat 8% for every seller", "A product sale still never charges the buyer a service fee."],
    ["Lines 4723 and 4796 (what a rung unlocks)", "and a lower marketplace commission at the top rungs", "faster clearing of approved work, and earned promoted placements from Trusted up", "Add: no plan buys either, and neither touches W_i."],
    ["Line 4976 (tax on fees)", "The 5% stage-completion fee (charged to the payee)", "The stage commission (charged to the payee), the client service fee (charged to the client)", "The client fee is a new taxable supply: ask the accountant."],
    ["Not in your list, but they break or mislead if left"],
    ["Decision log", "#2, #187, #337 M1 and M5 (d), #531 (A), #626 (A)", "One new row at the next free number, ruling on each", "Your ruling comes first."],
    ["Legal drafts", "5% and 8% to 6.5%", "The new fees", "apps/web/features/legal/core/content/terms.ts and escrow-terms.ts. Counsel hasn't approved the drafts yet."],
    ["Code that pins 5%", "PLATFORM_FEE_BP = 500 in packages/types/finance/fee.ts", "A tier function shared by SQL and TypeScript", "Also the probes platform_fee_single_source, product_commission, payout_lifecycle and the fx_* set, plus the landing and pricing pages."],
    ["CLAUDE.md, business/CLAUDE.md, investor-summary.md", "Flat 5%, never tapers", "The new schedule", "The investor summary sells the 5% fee."],
]


# region Ranking
CUSHION = 50.                                              # £ a month to spare in every Small and Medium test


def pick(rows, model):
    """Lowest total take rate among passing versions of a model, with the cushion, on the recommended payment setup."""
    ok = [r for r in rows if r["model"] == model and r["ok"] and r["pol"] == replace(BEST_OPS, client=r["pol"].client, client_cap=r["pol"].client_cap)
          and min(r["small"]["op"], r["medium"]["op"], r["old"][0]["op"], r["old"][1]["op"], r["blend"][1]["op"]) >= CUSHION]
    return min(ok, key=lambda r: r["large"]["take"]) if ok else None


def label(r):
    c, p = r["c"], r["pol"]
    fee = "no client fee" if not p.client else f"client fee {PCT_(p.client)}" + (f", at most {GBP_(p.client_cap)} a stage" if p.client_cap else "")
    return f"{c.name}; {fee}"
# endregion


# region Model 1B
MODEL_1 = ladder("client", ((1e3, .11), (None, .08)))
MODEL_1B = ladder("client", ((1e3, .12), (4e3, .10), (None, .08)))
FLAT_12 = Commission("flat", ((None, .12),), name="12% on everything")
CLIENT_1B = dict(client=.035, client_cap=50.)
VARIANTS = {"A": ("£50 minimum, no fee", dict(wd_min=50.)), "B": ("£50 minimum, £1 each time", dict(wd_min=50., wd_fee=1.)),
            "C": ("£25 minimum, one free a month, then £1.50", dict(wd_min=25., wd_fee=1.5, wd_free=1))}
RAILS = ("uk", "prem", "eea", "intl", "usd", "bank", "conv", "conv3")


def side_by_side():
    """(name, commission, policy) for Model 1B and what it is compared with."""
    v = lambda k, prod: replace(BEST_OPS, prod=prod, **CLIENT_1B, **VARIANTS[k][1])
    out = [("Model 1: 11% then 8%, 3.5% client fee, products 11%", MODEL_1, replace(BEST_OPS, **CLIENT_1B)), ("Flat 12%, no client fee, products 12%", FLAT_12, BEST_OPS)]
    out += [(f"Model 1B-{k}: {VARIANTS[k][0]}, products {PCT_(pr)}", MODEL_1B, v(k, pr)) for pr in (.08, .10) for k in VARIANTS]
    return out + [("Like for like: Model 1 with products at 8%", MODEL_1, replace(BEST_OPS, prod=.08, **CLIENT_1B)), ("Like for like: flat 12% with products at 8%", FLAT_12, replace(BEST_OPS, prod=.08))]


def worst_stage(c, pol):
    """(lowest net, its case, how many cases lose money, cases tested) over every price, seller, card and location."""
    out = []
    for price in (5, 6, 8, 10, 12, 15, 20, 28, 30, 50, 100, 250, 500, 1000, 1430, 2500, 5000, 10000):
        for seller in ("new", "mature"):
            for rail in RAILS:
                if rail == "bank" and price < 250: continue
                for away in (False, True): out.append((unit(c, pol, price, seller, rail, away)["net"], price, seller, rail, away))
    return min(out), sum(x[0] < 0 for x in out), len(out)


def lone_withdrawal(c, pol, amount, fee, uk_only=False):
    """Net to Projective when a seller's only withdrawal in a month is `amount`: what those stages left, less Stripe's £2.10."""
    base, worst = replace(pol, wd_min=None, wd_fee=0., wd_free=0), None
    for price in (5, 10, 20, 50, 100, 250, 500, 1000):
        for seller in ("new", "mature"):
            for rail in (("uk",) if uk_only else [r for r in RAILS if r != "bank"]):
                for away in ((False,) if uk_only else (False, True)):
                    u = unit(c, base, price, seller, rail, away)
                    left = (u["net"] + price * (ACCT + WD * PO_FIX) / base.earn) / u["gets"] * amount
                    net = left - ACCT - PO_FIX + fee * (1 - (0 if away else VAT_IN))
                    worst = net if worst is None else min(worst, net)
    return worst


def product(rate, price, rail="uk", least=0.):
    """Net on one product sold on its own, with a smallest commission of `least`."""
    fee = max(rate * price, least); card = {"uk": CARD["uk"][1], "usd": CARD["intl"][1] + SETTLE}[rail]
    return fee * (1 - VAT_IN) - price * (card + PO_PCT + (ACCT + WD * PO_FIX) / 1050) - FIXED - RADAR


def value_needed(c, pol, stage, spare=0., mature=False, payroll=None):
    """Users and paid stage value a month at which profit reaches `spare`, with only `payroll` of the team hired."""
    people = sum(COSTS[pol.costs][k][stage] for k in ("founder", "eng", "support", "finops", "mkt"))
    goal = spare - (people - payroll if payroll is not None else 0); lo, hi = 1., 5e6
    for _ in range(60):
        mid = (lo + hi) / 2
        lo, hi = (lo, mid) if month(c, pol, stage, users=mid, mature=mature)["op"] > goal else (mid, hi)
    return hi, month(c, pol, stage, users=hi, mature=mature)["gmv"]
# endregion


# region Workbook
def write_1b(sheet, line, M, M2, P, N):
    """The Model 1B sheets."""
    from openpyxl.styles import Alignment
    rows = side_by_side(); A = rows[2][2]
    ws = sheet("Model 1B", "Model 1B against Model 1 and a flat 12%", "Same demand rule and costs as the first run. £ a month unless stated. Mature puts 45% of stage value in the 8% bracket.", [64] + [12] * 25)
    line(ws, ["Model", "Total take, Small", "Medium", "Large", "Sellers pay, Large", "Clients pay, Large", "GMV kept, Large", "Startup", "Small", "Medium", "Large", "Large, £ a year", "Large margin", "Mature: Small", "Medium", "Large", "Low demand: Medium", "Large", "High demand: Medium", "Large",
              "Withdrawal fees, Large", "Medium break-even, users", "Medium break-even, stage value", "Worst stage, £", "Stages losing money", "Targets missed"], kind="head")
    for n, c, p in rows:
        r = [month(c, p, s) for s in range(4)]; old = [month(c, p, s, mature=True)["op"] for s in (1, 2, 3)]; w, bad, total = worst_stage(c, p); be = breakeven(c, p, 2)
        line(ws, [n, r[1]["take"], r[2]["take"], r[3]["take"], r[3]["commission"], r[3]["client_rate"], r[3]["kept"], *[x["op"] for x in r], r[3]["year"], r[3]["margin"], *old, *[month(c, p, s, d)["op"] for d in (0, 2) for s in (2, 3)],
                  r[3]["payout_fees"], be[0], be[1], w[0], f"{bad} of {total}", ", ".join(judge(c, p)["fails"]) or "None"], [None] + [P] * 6 + [M] * 5 + [P] + [M] * 8 + [N, M, M2])
    ws.freeze_panes = "B5"

    ws = sheet("1B unit economics", "What each side pays and keeps on one stage", "'Returning' is a client past £4,000 with this seller. Dollar rows convert to pounds: overseas card 3.15% + 20p, Stripe conversion 2%, client fee for converting 2.5%.", [44, 12, 10, 26] + [12] * 11)
    line(ws, ["Model", "Client", "Stage, £", "Paid with", "Client pays", "Client fee", "Conversion fee", "Commission", "Seller receives", "Stripe", "VAT", "Projective keeps", "Share kept", "Also if dollars settle first (+1%)", "Total take"], kind="head")
    names = {"uk": "UK card", "bank": "Pay by Bank", "conv": "Dollars, converted to pounds"}
    for n, c, p in [(f"Model 1B-{k}", MODEL_1B, rows[2 + i][2]) for i, k in enumerate(VARIANTS)] + [("Model 1", MODEL_1, rows[0][2]), ("Flat 12%", FLAT_12, rows[1][2])]:
        for price in (5, 50, 250, 1000, 5000):
            for who in ("new", "mature"):
                for rail, rn in names.items():
                    u = unit(c, p, price, who, rail)
                    line(ws, [n, "New" if who == "new" else "Returning", price, rn, u["pays"], u["client"], u["fx"], u["fee"], u["gets"], u["stripe"], u["vat"], u["net"], u["net"] / price, unit(c, p, price, who, "conv3")["net"] if rail == "conv" else None, u["take"]],
                         [None, None, M, None] + [M2] * 8 + [P, M2, P])
    ws.auto_filter.ref = f"A4:O{ws.n - 1}"; ws.freeze_panes = "A5"

    ws = sheet("1B withdrawals", "Testing the three ways to pay sellers out", "Stripe charges £2 for each month a seller is paid in, then 10p for each payout. The £2 is the cost that matters.", [66] + [15] * 7)
    line(ws, ["How often sellers are paid, by minimum", "Paid seller-months per £1,000 of stage value", "Against £10", "Months with room for a second"], kind="head")
    ref = _reach(10.)[0]
    for m in (10., 25., 45., 50., 100.): line(ws, [f"£{m:.0f} minimum", _reach(m)[0] * 1000, _reach(m)[0] / ref - 1, _reach(m)[1]], [None, "0.000", P, P])
    ws.n += 1; line(ws, ["One withdrawal in a month, at the smallest amount allowed", "Minimum, £", "Fee on it, £", "Net, worst case, £", "Net, UK cards and sellers, £"], kind="head")
    for n, m, f in (("Today: £10, no fee", 10, 0), ("Variant A", 50, 0), ("Variant B", 50, 1), ("Variant C, the free one", 25, 0)):
        line(ws, [n, m, f, lone_withdrawal(MODEL_1B, A, m, f), lone_withdrawal(MODEL_1B, A, m, f, True)], [None, M, M2, M2, M2])
    line(ws, ["Smallest minimum that breaks even under Model 1B", None, None, least_withdrawal(MODEL_1B, A), least_withdrawal(MODEL_1B, A, False)], [None, None, None, M2, M2])
    ws.n += 1; line(ws, ["Against Variant A, £ a month", "Small", "Medium", "Large", "Fee income, Large", "If sellers count the fee as part of the take: Medium", "Large"], kind="head")
    for i, k in enumerate(VARIANTS):
        q = rows[2 + i][2]; r = [month(MODEL_1B, q, s) for s in (1, 2, 3)]; a = [month(MODEL_1B, A, s)["op"] for s in (1, 2, 3)]
        counted = [month(MODEL_1B, q, s, volume=(x["kept"] - new("elast") * x["payout_fees"] / x["gmv"]) / x["kept"])["op"] - b for s, x, b in zip((1, 2, 3), r, a)]
        line(ws, [f"Variant {k}: {VARIANTS[k][0]}"] + [x["op"] - b for x, b in zip(r, a)] + [r[2]["payout_fees"], counted[1], counted[2]], [None] + [M] * 6)
    ws.n += 1; line(ws, ["One product sold on its own: what Projective keeps, £", "£3", "£5", "£7.50", "£10", "£15", "£25"], kind="head")
    for rate, least in ((.08, 0.), (.08, .5), (.08, 1.), (.10, 0.)):
        for rail, rn in (("uk", "UK card"), ("usd", "overseas card in dollars")):
            line(ws, [f"{PCT_(rate)}{f', at least £{least:.2f}' if least else ''}: {rn}"] + [product(rate, x, rail, least) for x in (3, 5, 7.5, 10, 15, 25)], [None] + [M2] * 6)

    ws = sheet("1B sensitivity", "When the choice of model changes", "Profit in £ a month. Each block changes one assumption.", [60] + [13] * 9)
    trio = [("Model 1", *rows[0][1:]), ("Flat 12%", *rows[1][1:]), ("Model 1B-A", *rows[2][1:])]

    def block(title, cases, act):
        line(ws, [title] + [f"{n}: {s}" for n, _, _ in trio for s in STAGES[1:]], kind="head")
        for lab, value in cases: line(ws, [lab] + act(value), [None] + [M] * 9)
        ws.n += 1

    def with_new(key):
        def act(v):
            keep = NEW[key]; NEW[key] = (v, keep[1]); segments.cache_clear(); _reach.cache_clear()
            out = [month(c, p, s)["op"] for _, c, p in trio for s in (1, 2, 3)]
            NEW[key] = keep; segments.cache_clear(); _reach.cache_clear(); return out
        return act
    block("GMV lost per point of take above 10%", [(f"{e:g}%" + (" (your rule)" if e == 5 else ""), e) for e in (0, 2.5, 5, 6, 7, 8, 10)], with_new("elast"))
    block("Chance a client comes back", [(f"{d * 100:+.0f} points" if d else "As modelled: 50%, 60%, 65%", [x + d for x in new("repeat")]) for d in (-.2, -.1, 0, .1, .2)], with_new("repeat"))
    block("Earned per paid seller-month", [(f"£{e:,}", e) for e in (700, 850, 1050)], lambda e: [month(c, replace(p, earn=e), s)["op"] for _, c, p in trio for s in (1, 2, 3)])
    block("Earned per paid seller-month, mature mix", [(f"£{e:,}", e) for e in (700, 850, 1050)], lambda e: [month(c, replace(p, earn=e), s, mature=True)["op"] for _, c, p in trio for s in (1, 2, 3)])
    block("Cost changes", [("As planned", "lean"), ("None made", "plan")], lambda k: [month(c, replace(p, costs=k), s)["op"] for _, c, p in trio for s in (1, 2, 3)])

    ws = sheet("Hiring gate", "Paid stage value a month before hiring the Medium team", "Model 1B-A. Stage value is what clients actually pay after any drop from fees, so a stronger reaction to fees is already in it.", [60] + [17] * 6)
    line(ws, ["Case", "Payroll £3,500: users", "stage value", "Payroll £7,000: users", "stage value", "£7,000 and £1,000 spare: users", "stage value"], kind="head")
    for n, p, o in (("As modelled", A, False), ("Mature mix", A, True), ("Mature mix, £700 per paid seller-month", replace(A, earn=700), True),
                    ("The same, with none of the cost cuts made", replace(A, earn=700, costs="plan"), True)):
        line(ws, [n] + [v for k in (dict(payroll=3500.), dict(), dict(spare=1000.)) for v in value_needed(MODEL_1B, p, 2, mature=o, **k)], [None] + [N, M] * 3)
    line(ws, ["First hire with £1,000 spare, strictest case", *value_needed(MODEL_1B, replace(A, earn=700), 2, 1000., True, 3500.)], [None, N, M])
    ws.n += 1; line(ws, ["Gate: three months in a row of £100,000 for the full team, or £67,000 for the first £3,500 of payroll. If the cost cuts are not made, use £116,000."]); ws.cell(ws.n - 1, 1).alignment = Alignment(wrap_text=False)


def write(path, rows, picks):
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter as col
    wb = openpyxl.Workbook(); wb.remove(wb.active)
    F = lambda **k: Font(name="Arial", size=10, **k)
    head, band = PatternFill("solid", fgColor="1F2A44"), PatternFill("solid", fgColor="E8ECF4")
    P, M, M2, N = "0.0%", '£#,##0;-£#,##0;£0', '£#,##0.00;-£#,##0.00;£0.00', "#,##0"

    def sheet(name, title, note, widths):
        ws = wb.create_sheet(name); ws.sheet_view.showGridLines = False
        ws["A1"] = title; ws["A1"].font = Font(name="Arial", size=14, bold=True)
        ws["A2"] = note; ws["A2"].font = F(italic=True, color="555555")
        for i, w in enumerate(widths, 1): ws.column_dimensions[col(i)].width = w
        ws.n = 4
        return ws

    def line(ws, vals, fmt=None, kind=None):
        for i, v in enumerate(vals, 1):
            if v is None: continue
            x = ws.cell(ws.n, i, float(v) if isinstance(v, np.floating) else v); x.font = F()
            if kind == "head": x.font, x.fill, x.alignment = F(bold=True, color="FFFFFF"), head, Alignment(wrap_text=True, vertical="center", horizontal="left" if i == 1 else "center")
            elif kind == "sect": x.font = F(bold=True)
            else:
                x.alignment = Alignment(wrap_text=isinstance(v, str), vertical="top")
                if fmt and i <= len(fmt) and fmt[i - 1] and not isinstance(v, str): x.number_format = fmt[i - 1]
        if kind == "sect":
            for i in range(1, len(ws.column_dimensions) + 1): ws.cell(ws.n, i).fill = band
        ws.n += 1

    a = judge(FLAT5, POL_A); b = judge(STANDING_B, POL_B)
    shown = [("A. Today: flat 5%, no client fee", a), ("B. 12% to 5% by Standing, 5% client fee", b)] + picks

    ws = sheet("Summary", "Pricing simulation: results", "Base demand. GMV falls 5% for every point of total take rate above 10%. Values come from pricing-simulation-2026-12.py: rerun it to refresh them.", [58] + [13] * 17)
    line(ws, ["Model", "Total take, Small", "Medium", "Large", "Startup, £ a month", "Small", "Medium", "Large", "Large, £ a year", "Large margin", "GMV kept, Large", "Mature mix: Small", "Medium", "Large", "Worst stage margin, £", "Passes every target?", "Targets missed"], kind="head")
    for n, r in shown:
        fl = floor(r["c"], r["pol"])
        line(ws, [n, r["small"]["take"], r["medium"]["take"], r["large"]["take"], month(r["c"], r["pol"], 0)["op"], r["small"]["op"], r["medium"]["op"], r["large"]["op"], r["large"]["year"], r["large"]["margin"], r["large"]["kept"],
                  *[o["op"] for o in r["old"]], fl, "Yes" if r["ok"] else "No", ", ".join(r["fails"])], [None, P, P, P, M, M, M, M, M, P, P, M, M, M, M2])
    ws.n += 1
    for t in (f"The ranked versions are the lowest total take rate in each model that passes every test with at least £{CUSHION:.0f} a month to spare at Small and Medium.",
              "They assume Pay by Bank on 50% of stage value, a 2.5% currency margin and the cost changes on the Inputs sheet.",
              f"Combinations tested: {len(rows):,}. Passing: {sum(r['ok'] for r in rows):,}. Passing on the workbook's plan costs, without the cost changes: {sum(r['ok'] for r in rows if r['pol'].costs == 'plan')}."):
        line(ws, [t]); ws.cell(ws.n - 1, 1).alignment = Alignment(wrap_text=False)
    ws.freeze_panes = "B5"

    write_1b(sheet, line, M, M2, P, N)

    ws = sheet("Grid", "Every combination", "Filter column X for passes. 'Average' applies the demand rule to the average take rate instead of each deal.", [22, 60, 18, 11, 11, 10] + [12] * 17 + [42])
    line(ws, ["Model", "Commission", "Client fee", "Pay by Bank share", "Currency margin", "Costs", "Take, Small", "Take, Medium", "Take, Large", "Commission, Large", "GMV kept, Large", "Small, £/month", "Medium", "Large", "Large margin",
              "Average: Small", "Medium", "Large", "Mature: Small", "Medium", "Large", "Worst stage, £", "Passes", "Targets missed"], kind="head")
    for r in rows:
        p = r["pol"]
        line(ws, [r["model"], r["c"].name, r["fee_name"], p.bank, p.fx_spread, "Cut" if p.costs == "lean" else "Plan", r["small"]["take"], r["medium"]["take"], r["large"]["take"], r["large"]["commission"], r["large"]["kept"], r["small"]["op"], r["medium"]["op"], r["large"]["op"], r["large"]["margin"],
                  *[x["op"] for x in r["blend"]], *[x["op"] for x in r["old"]], r["floor"], "Yes" if r["ok"] else "No", ", ".join(r["fails"])],
             [None, None, None, "0%", P, None, P, P, P, P, P, M, M, M, P] + [M] * 6 + [M2])
    ws.auto_filter.ref = f"A4:X{ws.n - 1}"; ws.freeze_panes = "C5"

    ws = sheet("Demand stress", "Low, Base and High demand for every fee model", "£ a month after costs. Pay by Bank 50%, currency margin 2.5%, cost changes on.", [22, 60, 18] + [12] * 18)
    line(ws, ["Model", "Commission", "Client fee"] + [f"{m}{d}: {s}" for m in ("", "Mature, ") for d in SCEN for s in STAGES[1:]], kind="head")
    done = [("Baseline", FLAT5, POL_A, "0%"), ("Baseline", STANDING_B, POL_B, "5%")] + [(r["model"], r["c"], r["pol"], r["fee_name"]) for r in rows if r["pol"].bank == .5 and r["pol"].fx_spread == .025 and r["pol"].costs == "lean"]
    for m, c, p, f in done:
        line(ws, [m, c.name, f] + [month(c, p, s, d, mature=o)["op"] for o in (False, True) for d in range(3) for s in (1, 2, 3)], [None] * 3 + [M] * 18)
    ws.auto_filter.ref = f"A4:U{ws.n - 1}"; ws.freeze_panes = "D5"

    ws = sheet("Unit economics", "What each side pays and keeps on one stage", "'Mature' is a seller in the lowest bracket. 'Overseas' is a non-European card settling in dollars. Payout costs assume £1,050 earned per paid month.", [58, 11, 11, 22] + [13] * 9)
    rails = [("uk", "UK card"), ("bank", "Pay by Bank"), ("usd", "Overseas card, dollars")]
    line(ws, ["Model", "Seller", "Stage, £", "Paid with", "Client pays", "Client fee", "Seller receives", "Commission", "Stripe", "VAT", "Stripe and VAT", "Projective keeps", "Total take"], kind="head")
    for n, r in shown:
        for who in ("new", "mature"):
            for price in (5, 50, 250, 1000, 5000):
                for k, kn in rails:
                    if k == "bank" and price < 250: continue
                    pol = replace(r["pol"], earn=r["pol"].earn)
                    u = unit(r["c"], pol, price, who, k)
                    line(ws, [n, "New" if who == "new" else "Mature", price, kn, u["pays"], u["client"], u["gets"], u["fee"], u["stripe"], u["vat"], u["stripe"] + u["vat"], u["net"], u["take"]], [None, None, M] + [M2] * 9 + [P])
                    for i in (5, 6, 7, 8, 9, 10, 11, 12): ws.cell(ws.n - 1, i).number_format = M2
    ws.auto_filter.ref = f"A4:M{ws.n - 1}"; ws.freeze_panes = "A5"

    ws = sheet("Break-even", "Users and monthly stage value needed to cover costs", "Each stage's own team and tools. Startup is after live payments begin, with backups on. Stage value is what clients still spend after the fee.", [58] + [14] * 13)
    line(ws, ["Model", "Demand"] + [f"{s}: {x}" for s in STAGES for x in ("users", "stage value, £ a month")], kind="head")
    for n, r in shown:
        for d in (1, 0, 2):
            be = [breakeven(r["c"], r["pol"], s, scen=d) for s in range(4)]
            line(ws, [n, SCEN[d]] + [v for x in be for v in ((x[0], x[1]) if x else ("None", "None"))], [None, None] + [N, M] * 4)

    top = picks[0][1]; c, p = top["c"], top["pol"]
    base = [month(c, p, s) for s in (1, 2, 3)]
    ws = sheet("Levers and floors", "What each lever is worth on Model 1, the first run's top pick", "Change in £ a month against Model 1's setup. Each row changes one thing.", [62] + [14] * 5 + [60])
    line(ws, ["Lever", "Small", "Medium", "Large", "Total take, Large", "Worst stage, £", "Note"], kind="head")

    def lever(n, note="", cc=None, **k):
        q = replace(p, **k); x = [month(cc or c, q, s) for s in (1, 2, 3)]
        line(ws, [n] + [v["op"] - w["op"] for v, w in zip(x, base)] + [x[2]["take"], floor(cc or c, q), note], [None, M, M, M, P, M2])
    line(ws, ["Payment methods"], kind="sect")
    lever("Pay by Bank: 30% of stage value", bank=.3); lever("Pay by Bank: 60%", "About 62% is the most it can reach: UK payers on stages of £250 or more.", bank=.6); lever("No Pay by Bank", bank=0.)
    lever("Pass overseas card costs on at cost", "Not used. Your rule bans payment-method surcharges, and UK law allows this only when the client's bank is outside the UK.", intl_pass=True)
    line(ws, ["Currency conversion"], kind="sect")
    for x in (0., .015, .02): lever(f"Currency margin {PCT_(x)}" if x else "No currency conversion offered", f"Keeps {fx_margin(x) * 100:+.2f}% of a conversion bought from Stripe." if x else "", fx_spread=x)
    line(ws, ["Small-task floors"], kind="sect")
    lever("Smallest stage £10 instead of £5", min_price=10.); lever("Smallest commission £1.50 instead of £1", "Takes £1.50 of a £5 task.", min_fee=1.5); lever("No smallest commission", min_fee=0.)
    lever("Smallest card payment £25 instead of £20", min_pay=25.); lever("No smallest card payment", min_pay=0.)
    lever("No floors at all", "Leaves about 3p on a £5 task paid with an overseas card.", min_fee=0., min_pay=0.)
    line(ws, ["Plans"], kind="sect")
    lever("25% more plan sales", plans=1.25); lever("50% more plan sales", plans=1.5); lever("Individual Pro at £124 a year instead of £99", "Brings its yearly discount to about 20%, like the other plans. Assumes nobody cancels over it.", annual_pro=124.)
    line(ws, ["Costs"], kind="sect")
    lever("Undo every cost change on the Inputs sheet", costs="plan")
    for n, x, note in (("Hire two engineers at Large, not three", 6500, "Not used. Slower product work."), ("Part-time finance lead at Large", 2250, "Not used.")):
        line(ws, [n, 0, 0, x, base[2]["take"], floor(c, p), note], [None, M, M, M, P, M2])
    ws.n += 1
    line(ws, ["How hard fees hit demand", "Small", "Medium", "Large", "Total take, Large"], kind="head")
    keep = NEW["elast"]
    for e in (0, 2.5, 5, 7.5, 10):
        NEW["elast"] = (e, keep[1]); x = [month(c, p, s) for s in (1, 2, 3)]
        line(ws, [f"GMV falls {e:g}% per point above 10%" + (" (your rule)" if e == 5 else "")] + [v["op"] for v in x] + [x[2]["take"]], [None, M, M, M, P])
    NEW["elast"] = keep; ws.n += 1
    line(ws, ["Chance a client comes back to the same seller", "Small", "Medium", "Large", "Total take, Large"], kind="head")
    keep = NEW["repeat"]
    for d in (-.2, -.1, 0, .1, .2):
        NEW["repeat"] = ([v + d for v in keep[0]], keep[1]); segments.cache_clear(); x = [month(c, p, s) for s in (1, 2, 3)]
        line(ws, [f"{d * 100:+.0f} points" if d else "As modelled: 50%, 60%, 65%"] + [v["op"] for v in x] + [x[2]["take"]], [None, M, M, M, P])
    NEW["repeat"] = keep; segments.cache_clear(); ws.n += 1
    o3 = ladder("orders", ((10, .12), (50, .10), (150, .075), (None, .05)))
    line(ws, ["Order splitting: 12% to 10, 10% to 50, 7.5% to 150, then 5%", "Small", "Medium", "Large", "Total take, Large"], kind="head")
    keep = NEW["gamers"]
    for g in (0., .4, 1.):
        NEW["gamers"] = (g, keep[1]); segments.cache_clear(); x = [month(o3, p, s) for s in (1, 2, 3)]
        line(ws, [f"{g * 100:.0f}% of sellers on tasks under £1,000 split orders into 5"] + [v["op"] for v in x] + [x[2]["take"]], [None, M, M, M, P])
    NEW["gamers"] = keep; segments.cache_clear(); ws.n += 1
    line(ws, ["Smallest withdrawal that covers Stripe's £2.10 account and payout fees", "£"], kind="head")
    line(ws, ["Every card, currency and seller location", least_withdrawal(c, p)], [None, M2]); line(ws, ["UK cards and UK sellers only", least_withdrawal(c, p, False)], [None, M2])

    ws = sheet("Dials and rules", "What would have to change for Model 1B, Variant A", "Nothing here has been changed. Line numbers are from 15 December 2026.", [48, 52, 78, 70])
    line(ws, ["Dial or rule", "Today", "Change to", "Why, and what else it touches"], kind="head")
    for r in DIALS: line(ws, r, kind="sect" if len(r) == 1 else None)

    ws = sheet("Inputs", "Assumptions added for this simulation", "Everything else is read from expense-forecast-2026-12.xlsx.", [40, 34, 90])
    line(ws, ["Input", "Value", "Reason"], kind="head")
    names = dict(growth="Monthly growth, by stage", churn="Sellers leaving each month", earn_shape="Relative earnings by task size", spread="Spread of earnings", repeat="Chance of a repeat order, by stage", mature="Mature mix: share at the lowest rate",
                 gamers="Sellers who split orders", split="Parts per split order", fx_share="Stage value converted", fx_open="Conversion bought from Stripe", small_lost="Small tasks lost at a £10 minimum", elast="GMV lost per point of take", elast_from="Take rate where loss starts",
                 wd_ref="Withdrawal minimum behind the £1,050", wd_react="Second withdrawals dropped when charged", wd_sizes="Stage prices inside a size band")
    for k, (v, why) in NEW.items(): line(ws, [names[k], ", ".join(f"{x:g}" for x in v) if isinstance(v, list) else v, why])
    ws.n += 1; line(ws, ["Cost change", "From, to (£ a month or £ each)", "How"], kind="head")
    for k, s, v, why in AUDIT: line(ws, [{"legal": "Legal retainer", "cac": "Paid acquisition per sign-up", "acct": "Accountant and bookkeeping"}[k] + ", " + STAGES[s], f"£{COSTS['plan'][k][s]:,.2f} to £{v:,.2f}", why])
    wb.save(path)
# endregion


if __name__ == "__main__":
    rows = grid()
    for r in rows: r["floor"] = floor(r["c"], r["pol"])
    picks = []
    for m in ("2 Per client", "4 Stage size", "1 Lifetime earnings", "3 Order count", "Control: flat"):
        r = pick(rows, m)
        if r: picks.append((m[2:] if m[0].isdigit() else "Control, flat rate", r))
    picks = [(f"{i}. {n}: {label(r)}" if not n.startswith("Control") else f"{n}: {label(r)}", r) for i, (n, r) in enumerate(picks, 1)]
    for n, r in picks: print(f"{n}\n   take {r['large']['take']:.2%}  Small {r['small']['op']:,.0f}  Medium {r['medium']['op']:,.0f}  Large {r['large']['op']:,.0f}  mature {[round(o['op']) for o in r['old']]}")
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / "pricing-simulation-2026-12.xlsx"
    write(out, rows, picks)
    print("Wrote", out)
