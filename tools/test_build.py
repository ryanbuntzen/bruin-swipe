"""Checks the panel-fix passes in build_app_data.py on hand-made records.
python3 tools/test_build.py"""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_app_data import ORDER, rescale_rice, apply_ceilings, size_pieces, fix_impossible, PANEL_FIXES

def vec(**kw):
    return [kw.get(k, 0) for k in ORDER]

# rice worked out from dry rice is scaled to cooked rice of the same weight
out = {"1": {"n": "Steamed White Rice", "g": 100, "v": vec(kcal=360, carb=80)}}
rescale_rice(out, {"1": {"ingredients": ["rice", "water"]}}, [])
assert out["1"]["v"][0] == 130 and "note" in out["1"], out["1"]
# ... but rice that is already cooked is left alone
out = {"1": {"n": "Steamed White Rice", "g": 100, "v": vec(kcal=128)}}
rescale_rice(out, {"1": {"ingredients": ["rice", "water"]}}, [])
assert out["1"]["v"][0] == 128 and "note" not in out["1"]

# a soup denser than any soup is scaled down to the ceiling; cooked veg loses its extra oil
out = {"s": {"n": "Tomato Soup", "g": 200, "v": vec(kcal=400, fat=10)},
       "b": {"n": "Roasted Broccoli", "g": 100, "v": vec(kcal=250, fat=25)}}
apply_ceilings(out, {}, [])
assert out["s"]["v"][0] == 220 and out["s"]["e"] == 1, out["s"]
assert out["b"]["v"][0] == 150 and out["b"]["v"][ORDER.index("fat")] < 25, out["b"]

# a serving UCLA weighs as four pieces becomes one piece, same panel per gram
out = {"1": {"n": "Hawaiian BBQ Chicken", "g": 340, "v": vec(kcal=680)}}
size_pieces(out, {}, [])
assert out["1"]["g"] == 85 and out["1"]["v"][0] == 170, out["1"]

# a panel denser than pure oil is impossible: with nothing to borrow from, the oil comes out
out = {"1": {"n": "Grilled Zucchini", "g": 100, "v": vec(kcal=950, fat=100)}}
fix_impossible(out, {}, [])
assert out["1"]["v"][ORDER.index("fat")] == 10 and out["1"]["e"] == 1, out["1"]

assert len(PANEL_FIXES) == len(set(PANEL_FIXES))
print("all build checks passed")
