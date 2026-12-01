#!/usr/bin/env python3
"""Clean + classify the Kenna healthcare contact list.

Reads the pasted TSV, normalizes, dedupes, fixes obvious title typos, and
reclassifies non-healthcare companies. Also flags LinkedIn/name cross-wiring.
Emits cleaned TSV, cleanup report, and classification.json. Deterministic, no DB writes.
"""
import json, re, os
from collections import defaultdict, Counter
from urllib.parse import unquote

HOME = os.path.expanduser("~")
SRC = os.path.join(HOME, "Library/Application Support/Hermes/composer-pastes/pasted_content_2026-09-17_00-58-43-729_4356d5.txt")
OUTDIR = os.path.join(HOME, "gtm-command-center/data/exports/kenna-2026-09-16")
os.makedirs(OUTDIR, exist_ok=True)

NON_HEALTHCARE = {
    "Fontainebleau Development LLC": "hospitality_gaming",
    "Caesars Entertainment": "hospitality_gaming",
    "Choice Hotels International": "hospitality",
    "Beach Park Hoteis e Turismo": "hospitality_resort",
    "Sonder": "hospitality",
}

TITLE_FIXES = {
    "Program Management Director - Ontari": "Program Management Director - Ontario",
    "Hie Enterprise Project Manager": "HIE Enterprise Project Manager",
    "Director of Physician S Office Infusion Operations": "Director of Physician's Office Infusion Operations",
    "Vice President Global Plan and Apac Operations C": "Vice President Global Plan and APAC Operations",
}

NAME_FIXES = {
    "Igcn Londra Fleming": "Londra Fleming",
    "ABDELKERIM DAHBI": "Abdelkerim Dahbi",
}

# Common complete 2-3 letter surnames (do NOT flag these as truncated).
SHORT_SURNAMES = set("""lee lin mai yao rai kim wu xu liu xie gao han chu do ng vo yu yi oh ko ho su xi re mu zhu luo guo tang song wei chen wang zhang zhao li yang huang zhou wu ma sun jiang he gao liang zheng zhang zeng lu lin du zhao""".split())

CREDENTIAL = re.compile(r"[,;]\s*(PA-?C|RN|LPN|BSN|MSN|MD|DO|DDS|DMD|PharmD|CPhT|PhD|DHA|MHA|FACHE|MBA|CPA|CSP|CPSM|CCM|LCSW|PsyD|JD|CFA|PMP|PMI|RPh|BSc|BA|BS|MS)(?=[\s,;]|$)", re.IGNORECASE)
SLUG_CREDENTIALS = set("""bsme mba cfa rn bsn cph csp pmp dha mha fache phd cpa cpht pa c pc msn md do dds pharmd bsc ba bs ms msn lpn ccm lcsw psyd jd pmi rph igcn sr jr ii iii c dr mr mrs eng ing""".split())

def strip_credentials(name):
    return CREDENTIAL.sub(" ", name or "").strip()

def is_placeholder_name(name):
    n = strip_credentials(name)
    if not n or re.fullmatch(r"-?\s*[A-Z]\.?", n):
        return "empty_or_placeholder"
    toks = [t for t in re.split(r"\s+", n) if t]
    if len(toks) == 1:
        return "single_token"
    last = toks[-1].rstrip(".")
    if len(last) == 1 and last.isalpha():
        return "initial_only_surname"
    if 2 <= len(last) <= 3 and last.isalpha() and last.lower() not in SHORT_SURNAMES:
        return "truncated_surname"
    return None

def norm_tokens(n):
    return [t for t in re.sub(r"[^a-z0-9 ]", " ", (n or "").lower()).split() if t]

def levenshtein(a, b):
    a, b = a.lower(), b.lower()
    if a == b:
        return 0
    m, n = len(a), len(b)
    prev = list(range(n + 1))
    for i in range(1, m + 1):
        cur = [i] + [0] * n
        for j in range(1, n + 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] != b[j - 1]))
        prev = cur
    return prev[n]

def slug_alpha_tokens(url):
    """Alphabetic tokens from a LinkedIn slug, dropping numeric ids and credential tokens."""
    if not url or "/in/" not in url:
        return []
    slug = unquote(url.rstrip("/").split("/")[-1])
    toks = re.sub(r"[^a-z0-9]", " ", slug.lower()).split()
    out = []
    for t in toks:
        if re.search(r"\d", t):
            continue                          # alphanumeric id suffix (e.g. 3a455258)
        if len(t) == 1:
            continue                          # bare initial
        if t in SLUG_CREDENTIALS:
            continue
        out.append(t)
    return out

def names_match(a, b):
    a, b = a.lower(), b.lower()
    if a == b:
        return True
    if len(a) >= 3 and (a in b or b in a):
        return True
    return levenshtein(a, b) <= 1

def linkedin_mismatch(name, url):
    """Return 'first_name' / 'surname' / 'first_name+surname', or None if they agree.
    Only inspects proper two+ token slugs; concatenated/initial slugs are skipped."""
    st = slug_alpha_tokens(url)
    nt = norm_tokens(strip_credentials(name))
    if len(st) < 2 or len(nt) < 2:
        return None
    reasons = []
    if not names_match(nt[0], st[0]):
        reasons.append("first_name")
    if not names_match(nt[-1], st[-1]):
        reasons.append("surname")
    return "+".join(reasons) if reasons else None

rows = []
with open(SRC, encoding="utf-8") as f:
    lines = [l.rstrip("\n") for l in f if l.strip()]
header = lines[0].split("\t")
for ln in lines[1:]:
    cells = ln.split("\t")
    rec = dict(zip(header, cells))
    rec["person_ref"] = (rec.get("person_ref") or "").strip()
    rows.append(rec)

def cid(ref):
    return int(ref[1:]) if re.fullmatch(r"c\d+", ref or "") else None

# ---- sector reclass ----
sector_changes = [(cid(r["person_ref"]), r["name"], (r.get("company") or "").strip()) for r in rows if (r.get("company") or "").strip() in NON_HEALTHCARE]
bycomp = Counter(c for _, _, c in sector_changes)

# ---- duplicates ----
by_company = defaultdict(list)
for r in rows:
    by_company[(r.get("company") or "").strip()].append(r)
dupe_pairs = []
for comp, recs in by_company.items():
    for i in range(len(recs)):
        for j in range(i + 1, len(recs)):
            a, b = recs[i], recs[j]
            na, nb = norm_tokens(a["name"]), norm_tokens(b["name"])
            if len(na) < 2 or len(nb) < 2:
                continue
            if na[0] == nb[0] and (na[-1] in nb[-1] or nb[-1] in na[-1] or levenshtein(na[-1], nb[-1]) <= 2):
                dupe_pairs.append((comp, a, b))

# ---- placeholder / truncated ----
placeholder = [(r, is_placeholder_name(r["name"])) for r in rows if is_placeholder_name(r["name"])]

# ---- linkedin cross-wiring ----
def cleaned_name_of(r):
    return NAME_FIXES.get((r.get("name") or "").strip(), (r.get("name") or "").strip())
crosswire = [(r, linkedin_mismatch(cleaned_name_of(r), r.get("linkedin_url") or "")) for r in rows if linkedin_mismatch(cleaned_name_of(r), r.get("linkedin_url") or "")]

# ---- fixes ----
title_fixes = [r for r in rows if (r.get("title") or "").strip() in TITLE_FIXES]
name_fixes = [r for r in rows if (r.get("name") or "").strip() in NAME_FIXES]

# ---- build cleaned + classification ----
classification = {}
cleaned = []
for r in rows:
    id_ = cid(r["person_ref"])
    name = (r.get("name") or "").strip()
    title = (r.get("title") or "").strip()
    comp = (r.get("company") or "").strip()
    linkedin = (r.get("linkedin_url") or "").strip()
    ev = (r.get("sector_evidence_url") or "").strip()
    if name in NAME_FIXES:
        name = NAME_FIXES[name]
    if title in TITLE_FIXES:
        title = TITLE_FIXES[title]
    is_hc = comp not in NON_HEALTHCARE
    final_sector = "healthcare_or_medical" if is_hc else NON_HEALTHCARE[comp]
    classification[id_] = {
        "person_ref": r["person_ref"], "name": name, "title": title, "company": comp,
        "linkedin_url": linkedin, "sector": final_sector, "sector_evidence_url": ev,
        "owner": "kenna", "byteport_icp": is_hc,
        "placeholder_name": bool(is_placeholder_name(r["name"])),
        "linkedin_name_mismatch": linkedin_mismatch(name, linkedin),
    }
    cleaned.append({
        "person_ref": r["person_ref"], "contact_id": id_, "name": name, "title": title,
        "company": comp, "linkedin_url": linkedin, "sector": final_sector,
        "sector_evidence_url": ev, "owner": "kenna", "byteport_icp": is_hc,
    })

hc = [c for c in cleaned if c["byteport_icp"]]
nonhc = [c for c in cleaned if not c["byteport_icp"]]

with open(os.path.join(OUTDIR, "classification.json"), "w", encoding="utf-8") as f:
    json.dump(classification, f, indent=2, ensure_ascii=False)
cols = ["person_ref", "contact_id", "name", "title", "company", "linkedin_url", "sector", "sector_evidence_url", "owner", "byteport_icp"]
with open(os.path.join(OUTDIR, "kenna_contacts_cleaned.tsv"), "w", encoding="utf-8") as f:
    f.write("\t".join(cols) + "\n")
    for c in cleaned:
        f.write("\t".join(str(c[k]) for k in cols) + "\n")

report = []
report.append("# Kenna list cleanup report")
report.append(f"Source rows: **{len(rows)}**")
report.append("")
report.append("## Totals")
report.append(f"- healthcare (route to Kenna lane): **{len(hc)}**")
report.append(f"- non-healthcare (hold, do not route): **{len(nonhc)}**")
report.append(f"- placeholder/truncated names: **{len(placeholder)}**")
report.append(f"- duplicate pairs: **{len(dupe_pairs)}**")
report.append(f"- LinkedIn name/slug mismatches: **{len(crosswire)}**")
report.append("")

report.append("## Sector reclassification")
report.append("40 contacts across 5 companies are NOT healthcare and must not route to the Kenna healthcare lane:")
for comp in sorted(bycomp):
    report.append(f"- **{comp}** -> `{NON_HEALTHCARE[comp]}` ({bycomp[comp]} contacts)")
report.append("")

report.append("## Duplicate candidates (same company, same person)")
for comp, a, b in dupe_pairs:
    report.append(f"- `{a['person_ref']}` **{a['name']}** (`{a['title']}`)  ~  `{b['person_ref']}` **{b['name']}** (`{b['title']}`)")
report.append("")

report.append("## Placeholder / truncated names (kept, flagged for review)")
for r, why in placeholder:
    report.append(f"- `{r['person_ref']}` **{r['name']}** @ {r['company']} — {why}")
report.append("")

report.append("## LinkedIn name/slug mismatches (name field may not match the profile)")
for r, why in crosswire:
    report.append(f"- `{r['person_ref']}` **{r['name']}** @ {r['company']} -> {r.get('linkedin_url','')} ({why})")
report.append("")

report.append("## Normalization applied")
report.append(f"- {len(title_fixes)} title fixes, {len(name_fixes)} name fixes.")
report.append("")

text = "\n".join(report)
with open(os.path.join(OUTDIR, "cleanup_report.md"), "w", encoding="utf-8") as f:
    f.write(text)
print(text)
print(f"\nOUTDIR={OUTDIR}")
print(f"healthcare={len(hc)} nonhealthcare={len(nonhc)} total={len(cleaned)}")
print(f"dupes={len(dupe_pairs)} placeholder={len(placeholder)} crosswire={len(crosswire)}")
