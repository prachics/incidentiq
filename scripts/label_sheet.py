#!/usr/bin/env python3
"""Build and score a human labelling sheet for the groundedness judge.

    python scripts/label_sheet.py build evals/results/claims_X.json --n 30
        writes evals/results/calibration_claims_X.json  (judge verdicts, for scoring)
        and    evals/results/label_claims_X.html        (open it; judge verdicts hidden)

    python scripts/label_sheet.py merge evals/results/calibration_claims_X.json labels.json
        copies your labels into the calibration file, then run:
        python -m evals.calibration --score evals/results/calibration_claims_X.json

The HTML never contains the judge's verdict, so labelling cannot be anchored by it.
"""

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from evals.calibration import build_sheet  # noqa: E402

PAGE = """<!doctype html><meta charset=utf-8><title>Label claims</title>
<style>
body{font:15px/1.5 system-ui;max-width:820px;margin:32px auto;padding:0 16px;color:#1a1a1a}
.c{border:1px solid #ddd;border-radius:8px;padding:14px 16px;margin:14px 0}.c.done{border-color:#7a7}
.claim{font-weight:600}details{margin:8px 0;color:#444}pre{white-space:pre-wrap;background:#f6f6f6;padding:10px;border-radius:6px;font-size:12px}
label{margin-right:16px;cursor:pointer}#bar{position:sticky;top:0;background:#fff;padding:10px 0;border-bottom:1px solid #ddd}
button{padding:8px 14px;font-size:14px}small{color:#666}
</style>
<div id=bar><b id=n>0</b> / %(total)d labelled &nbsp; <button onclick=exp()>Download labels.json</button></div>
<p><small>For each claim, judge ONLY against the evidence shown (the evidence the agent had). <b>supported</b>: the evidence states or clearly implies it.
<b>unsupported</b>: not in the evidence, even if plausibly true. <b>contradicted</b>: the evidence says otherwise. General advice or hedging is not a claim; pick <i>skip</i> for it.</small></p>
<div id=list></div>
<script>
const D=%(data)s, L={};
const list=document.getElementById('list');
D.forEach((d,i)=>{const e=document.createElement('div');e.className='c';e.id='c'+i;
e.innerHTML='<div class=claim></div><details><summary>Evidence the agent had</summary><pre></pre></details>'+
['supported','unsupported','contradicted','skip'].map(v=>`<label><input type=radio name=r${i} value=${v}> ${v}</label>`).join('');
e.querySelector('.claim').textContent=(i+1)+'. '+d.claim;e.querySelector('pre').textContent=d.evidence;
e.querySelectorAll('input').forEach(r=>r.onchange=()=>{L[i]=r.value;e.classList.add('done');
document.getElementById('n').textContent=Object.keys(L).length;localStorage.setItem('labels',JSON.stringify(L))});list.append(e)});
try{const s=JSON.parse(localStorage.getItem('labels')||'{}');Object.entries(s).forEach(([i,v])=>{const r=document.querySelector(`input[name=r${i}][value=${v}]`);if(r){r.checked=true;L[i]=v;document.getElementById('c'+i).classList.add('done')}});document.getElementById('n').textContent=Object.keys(L).length}catch(e){}
function exp(){const out=D.map((d,i)=>({scenario_id:d.scenario_id,claim:d.claim,human_verdict:L[i]||null}));
const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(out,null,1)],{type:'application/json'}));a.download='labels.json';a.click()}
</script>"""


def build(src: Path, n: int) -> None:
    cal = build_sheet(src, n)
    claims = json.loads(cal.read_text())["claims"]
    visible = [{"scenario_id": c["scenario_id"], "claim": c["claim"], "evidence": c.get("evidence", "")} for c in claims]
    out = cal.with_name(cal.name.replace("calibration_", "label_").replace(".json", ".html"))
    out.write_text(PAGE % {"total": len(visible), "data": json.dumps(visible).replace("</", "<\\/")})
    print(f"wrote {cal}\nwrote {out}\nopen {out}")


def merge(cal_path: Path, labels_path: Path) -> None:
    cal = json.loads(cal_path.read_text())
    labels = {(l["scenario_id"], l["claim"]): l["human_verdict"] for l in json.loads(labels_path.read_text())}
    n = 0
    for c in cal["claims"]:
        v = labels.get((c["scenario_id"], c["claim"]))
        if v in ("supported", "unsupported", "contradicted"):
            c["human_verdict"] = v; n += 1
    cal_path.write_text(json.dumps(cal, indent=2))
    print(f"merged {n} labels into {cal_path.name}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build"); b.add_argument("claims"); b.add_argument("--n", type=int, default=30)
    m = sub.add_parser("merge"); m.add_argument("calibration"); m.add_argument("labels")
    a = ap.parse_args()
    build(Path(a.claims), a.n) if a.cmd == "build" else merge(Path(a.calibration), Path(a.labels))
