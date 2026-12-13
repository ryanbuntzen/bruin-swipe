"use strict";
// Nutrition: nutrient vectors, daily targets, what the day is short on, and how an item
// is counted out in portions. Reads only the loaded food database (D, NUT, MEASURED).

// FDA Daily Values (2016 label rules), adult.  Calories come from the profile instead.
var DV = {
  protein:50, fat:78, satfat:20, transfat:null, chol:300, sodium:2300, carb:275,
  fiber:28, sugar:null, addsugar:50, calcium:1300, iron:18, potassium:4700,
  vit_a:900, vit_b6:1.7, vit_b12:2.4, vit_c:90, vit_d:20, vit_e:15, vit_k:120,
  thiamin:1.2, riboflavin:1.3, niacin:16, folate:400, pantothenic:5, choline:550,
  magnesium:420, phosphorus:1250, zinc:11, copper:0.9, manganese:2.3, selenium:55,
  mufa:null, pufa:null, omega3_ala:1.6, omega3_epa:null, omega3_dha:null, omega6:17
};
var UNIT = {
  kcal:"", protein:"g", fat:"g", satfat:"g", transfat:"g", chol:"mg", sodium:"mg",
  carb:"g", fiber:"g", sugar:"g", addsugar:"g", calcium:"mg", iron:"mg", potassium:"mg",
  vit_a:"µg", vit_b6:"mg", vit_b12:"µg", vit_c:"mg", vit_d:"µg", vit_e:"mg", vit_k:"µg",
  thiamin:"mg", riboflavin:"mg", niacin:"mg", folate:"µg", pantothenic:"mg", choline:"mg",
  magnesium:"mg", phosphorus:"mg", zinc:"mg", copper:"mg", manganese:"mg", selenium:"µg",
  mufa:"g", pufa:"g", omega3_ala:"g", omega3_epa:"g", omega3_dha:"g", omega6:"g"
};
var LABEL = {
  kcal:"Calories", protein:"Protein", fat:"Total fat", satfat:"Saturated", transfat:"Trans",
  chol:"Cholesterol", sodium:"Sodium", carb:"Carbohydrate", fiber:"Fiber", sugar:"Sugars",
  addsugar:"Added sugars", calcium:"Calcium", iron:"Iron", potassium:"Potassium",
  vit_a:"Vitamin A", vit_b6:"Vitamin B6", vit_b12:"Vitamin B12", vit_c:"Vitamin C",
  vit_d:"Vitamin D", vit_e:"Vitamin E", vit_k:"Vitamin K", thiamin:"Thiamin (B1)",
  riboflavin:"Riboflavin (B2)", niacin:"Niacin (B3)", folate:"Folate",
  pantothenic:"Pantothenic (B5)", choline:"Choline", magnesium:"Magnesium",
  phosphorus:"Phosphorus", zinc:"Zinc", copper:"Copper", manganese:"Manganese",
  selenium:"Selenium", mufa:"Monounsaturated", pufa:"Polyunsaturated",
  omega3_ala:"Omega-3 ALA", omega3_epa:"Omega-3 EPA", omega3_dha:"Omega-3 DHA", omega6:"Omega-6"
};
var SECTIONS = [
  ["Energy & macros", ["kcal","protein","carb","fiber","sugar","addsugar","fat","satfat",
                       "transfat","mufa","pufa","omega3_ala","omega3_epa","omega3_dha",
                       "omega6","chol"]],
  ["Minerals", ["sodium","potassium","calcium","iron","magnesium","phosphorus","zinc",
                "copper","manganese","selenium"]],
  ["Vitamins", ["vit_a","vit_c","vit_d","vit_e","vit_k","thiamin","riboflavin","niacin",
                "vit_b6","folate","vit_b12","pantothenic","choline"]]
];
var MAJOR = {kcal:1, protein:1, carb:1, fat:1};

var D = null;                 // the food database, set once foods.json loads
var NUT = [], MEASURED = 0;

// Per-nutrient target for the person eating.  The FDA's Daily Values assume a 2,000
// kcal day, so someone eating 3,100 needs proportionally more of anything the body
// spends alongside energy.  Opt-in, because it is a personal call, not label law.
function targets(p){
  var goal = p.goal || 3100, t = {kcal: goal};
  var k = (p.rules || []).indexOf("scale") >= 0 ? goal / 2000 : 1;
  Object.keys(DV).forEach(function(n){
    t[n] = DV[n] == null ? null : DV[n] * k;
  });
  // ceilings stay put: more calories is not a licence for more sodium or trans fat
  ["sodium", "satfat", "transfat", "addsugar", "chol"].forEach(function(n){
    if (DV[n] != null) t[n] = DV[n];
  });
  return t;
}

/* ------------------------------------------------------------------ nutrition math */

function zero(){ return new Array(NUT.length).fill(0); }

function vecOf(entry){
  var out = zero(), it = D.items[entry.id];
  if (!it) return out;
  if (entry.comps) {                       // a build: sum its chosen components
    Object.keys(entry.comps).forEach(function(cid){
      var n = entry.comps[cid], c = D.items[cid];
      if (!n || !c || !c.v) return;
      for (var i = 0; i < NUT.length; i++) out[i] += (c.v[i] || 0) * n;
    });
  } else if (it.v) {
    for (var i = 0; i < NUT.length; i++) out[i] = it.v[i] || 0;
  }
  (entry.skip || []).forEach(function(k){
    var r = (D.removals || {})[k];
    if (!r) return;
    for (var i = 0; i < NUT.length; i++) out[i] = Math.max(0, out[i] - (r.v[i] || 0));
  });
  var q = entry.q == null ? 1 : entry.q;
  for (var j = 0; j < out.length; j++) out[j] *= q;
  return out;
}
function sumVecs(list){
  var out = zero();
  list.forEach(function(e){
    var v = vecOf(e);
    for (var i = 0; i < out.length; i++) out[i] += v[i];
  });
  return out;
}
function get(vec, key){
  var i = NUT.indexOf(key);
  return i < 0 ? 0 : vec[i];
}
function fmt(n, unit){
  if (n === 0) return "0" + unit;
  var a = Math.abs(n);
  var s = a < 1 ? n.toFixed(2) : (a < 10 ? n.toFixed(1) : Math.round(n).toString());
  return s.replace(/\.0+$/, "") + unit;
}
function isEstimated(key){ return NUT.indexOf(key) >= MEASURED; }

// Nutrients worth chasing.  Ceilings (sodium, saturated fat, added sugar) are left out:
// falling short of those is the goal, not a gap.
var CHASE = ["protein","fiber","potassium","calcium","iron","magnesium","phosphorus","zinc",
             "copper","manganese","selenium","vit_a","vit_c","vit_d","vit_e","vit_k",
             "thiamin","riboflavin","niacin","vit_b6","folate","vit_b12","pantothenic",
             "choline","omega3_ala","omega3_epa","omega3_dha"];

// What the body actually takes up. The targets already assume a mixed diet, so only the
// plant forms that absorb far worse than that are marked down: iron from plants (the RDA
// for vegetarians is 1.8x), zinc from plants (phytates, up to 1.5x), and calcium from
// high-oxalate greens (~5% absorbed against ~30% from dairy). Vitamin A is published as
// RAE, which already counts carotene's poor conversion. Panels keep the label's numbers;
// this is only what the gap tracking and the plates count.
var PLANT_ONLY = {iron: 1 / 1.8, zinc: 1 / 1.5};
var OXALATE = /\b(spinach|chard|beet greens|rhubarb)\b/i;
function absorbed(v, it){
  if (!it || (it.t || []).indexOf("vegan") < 0) return v;
  var out = v.slice();
  Object.keys(PLANT_ONLY).forEach(function(k){
    var i = NUT.indexOf(k); if (i >= 0) out[i] *= PLANT_ONLY[k];
  });
  var c = NUT.indexOf("calcium");
  if (c >= 0 && OXALATE.test(it.n)) out[c] *= 5 / 30;
  return out;
}
function sumAbsorbed(list){
  var out = zero();
  list.forEach(function(e){
    var v = absorbed(vecOf(e), D.items[e.id]);
    for (var i = 0; i < out.length; i++) out[i] += v[i];
  });
  return out;
}

// The nutrients today's log is furthest behind on, worst first. `omega` adds omega-3 as a
// gap when the omega-3 : omega-6 ratio has drifted past 1:2.
function gaps(log, T, omega){
  if (!log.length) return [];                       // nothing to advise on before the first meal
  var v = sumAbsorbed(log), out = [];
  CHASE.forEach(function(k){
    if (NUT.indexOf(k) < 0 || !T[k]) return;
    var got = get(v, k), frac = got / T[k];
    if (frac >= 0.95) return;
    out.push({k:k, frac:frac, missing:T[k] - got, target:T[k]});
  });
  if (omega) {
    var o3 = get(v, "omega3_ala") + get(v, "omega3_epa") + get(v, "omega3_dha");
    var o6 = get(v, "omega6");
    if (o3 > 0 && o6 / o3 > 2) out.push({k:"omega3_ala", frac:0.2, missing:o6 / 2 - o3,
                                         target:o6 / 2, ratio:true});
  }
  out.sort(function(a, b){ return a.frac - b.frac; });
  return out.slice(0, 8);
}

function scoreItem(it, gl){
  if (!it.v || !gl.length) return 0;
  var s = 0, av = absorbed(it.v, it);
  gl.forEach(function(g, i){
    var w = 1 - i / (gl.length + 1);                // the furthest-behind nutrient matters most
    var share = get(av, g.k) / Math.max(g.missing, 1e-9);
    s += w * Math.min(share, 1);
  });
  // per-calorie, so a 1,200 kcal platter does not win on bulk alone
  return s / (1 + (it.v[0] || 0) / 350);
}

// how much of today's shortfall a whole plate closes -- in total, not per calorie,
// because a swipe buys the plate, and juice only wins per calorie
function plateScore(plate, gl){
  var tot = zero();
  plate.picks.forEach(function(p){ for (var i = 0; i < tot.length; i++) tot[i] += p.av[i] * p.q; });
  return gl.reduce(function(s, g, i){
    return s + (1 - i / (gl.length + 1)) * Math.min(get(tot, g.k) / Math.max(g.missing, 1e-9), 1);
  }, 0);
}

// UCLA's serving is not the unit anyone counts in: one "serving" of scrambled eggs is
// already about two eggs, so a slot asking for five means five eggs, not five servings.
function unitsPerServing(it){
  if (!it.p || !it.p[0] || !it.g) return 1;
  return Math.max(1, Math.round(it.g / it.p[0]));
}
function servingsForUnits(it, units){
  return Math.max(1, Math.round(units / unitsPerServing(it)));
}

// UCLA publishes "3.29oz", which is useless in line. Each item carries the unit it is
// naturally counted in, so weight x servings becomes "5 eggs" or "3 scoops = 1 cup".
function cups(g, perCup){
  var c = g / (perCup || 150);
  if (c < 0.4) return Math.round(g) + " g";
  if (c < 0.6) return "\u00bd cup";
  if (c < 0.9) return "\u00be cup";
  if (c < 1.35) return "1 cup";
  return (Math.round(c * 2) / 2) + " cups";
}
function portionText(it, q){
  q = q || 1;
  var p = it.p;
  if (!p) return it.s ? (q > 1 ? q + " \u00d7 " + it.s : it.s) : "";
  var style = p[3], g = (it.g || 0) * q;
  if (style === "whole") {
    if (p[1] === "medium") return q + " medium";
    return q > 1 ? q + " of them" : "the whole thing";
  }
  if (style === "piece") {
    // size it by something you can see: ounces, and a deck of cards is about 3 oz
    var np = q % 1 ? q : Math.round(q), oz = (it.g || 0) / 28.35;
    var each = !oz ? "" : " \u00b7 \u2248 " + (Math.round(oz * 2) / 2) + " oz" +
      (oz >= 2.5 && oz <= 3.8 ? " (a deck of cards)" : oz < 2.5 ? " (half a palm)" : " (a palm)") + (np === 1 ? "" : " each");
    return np + " " + (np === 1 ? p[1] || "piece" : p[2] || "pieces") + each;
  }
  if (!p[0]) return it.s || "";
  // count one serving, then multiply -- rounding the scaled weight drifts (5 x 2 eggs
  // came out as 11)
  var per = Math.max(1, Math.round((it.g || 0) / p[0]));
  var n = q % 1 ? Math.max(1, Math.round(per * q)) : per * q;
  var label = n === 1 ? p[1] : p[2];
  if (style === "worth") return n + " " + label + "\u2019 worth";
  if (style === "handful") return "\u2248 " + n + " " + label + " \u00b7 a cupped handful";
  if (style === "cup")     return "\u2248 " + n + " " + label + " \u00b7 " + cups(g, 150);
  if (style === "halfcup") return n + " " + label + " \u00b7 " + cups(g, 226);
  if (style === "rice")    return n + " " + label + " \u2248 " + cups(g, 158);
  if (style === "basket")  return "\u2248 " + n + " " + label;
  if (style === "bowl")    return n + " " + label + " \u00b7 " + cups(g, 240);
  if (style === "plain")   return n + " " + label + " \u00b7 \u2248 " + cups(g, 150);
  return n + " " + label;
}
