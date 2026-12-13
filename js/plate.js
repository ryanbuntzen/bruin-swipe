"use strict";
// Plates: what to eat at one place, from the menu that is up and the day so far.
// suggestPlate takes everything it needs as arguments (see the `day` note below), so it
// never reads the profile, the clock or the page.

/* ------------------------------------------------------------------ meal suggestion

   "What should I eat here" rather than "here are 300 items". Built from the menu that
   is actually up, so it stays right as the halls rotate, and shaped like a plate: a
   protein, a starch, fruit, something dairy, then topped up with more protein if the
   meal is still short. Respects the diet filter and leans toward whatever the day is
   behind on.                                                                          */

function jitter(str, seed){          // stable pseudo-random so a plate does not reshuffle on every repaint
  var h = 2166136261 ^ seed;
  for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 1000) / 1000;
}

// A plate is a template with slots, not an optimiser. The owner's hand-built plans read
// well because they said "five eggs, two sausage links, a fruit bowl, a glass of milk" --
// so fill those same slots from whatever is on the menu today. Everyone else gets
// MyPlate's split: a protein, a grain, vegetables, fruit and dairy.
var MIXED = "pizza|lasagna|macaroni|pasta|sandwich|burger|wrap|quesadilla|burrito|bowl|cake|pancakes?|waffles?|muffin|\\w*bread|pie|crisp|cobbler|tart|cookies?|chips|soup|casserole|vinaigrette|dressing|sauce|syrup|jam|jelly|glaze";
var FRUIT_RE = new RegExp("^(?!.*\\b(links?|sausage|chicken|pork|turkey|juice|frozen|gelato|ice cream|tomato(es)?|" + MIXED + ")\\b).*" +
  "\\b(fruit|cantaloupe|watermelon|pineapple|melon|grapes?|banana|apple|orange|kiwi|mango|berr\\w*|smoothie)", "i");
var DAIRY_RE = /^(?!.*\b(frozen|bar|chocolate)\b).*\b(milk|yogurt|yoghurt|cottage|cheese)\b/i;
var MIXED_RE = new RegExp("\\b(" + MIXED + ")\\b", "i");
var PLATE_SLOTS = {
  Breakfast: [
    {n:"protein", re:/\b(egg|eggs|omelet|omelette|bacon|sausage|ham|turkey|tofu|chorizo)\b/i, q:1},
    {n:"grain",   re:/\b(oatmeal|oats|toast|bagel|pancake|waffle|bread|muffin|english muffin|granola|potato|hash brown|tortilla|biscuit)\b/i, q:1},
    {n:"fruit",   re:FRUIT_RE, q:1},
    {n:"dairy",   re:DAIRY_RE, q:1}
  ],
  Main: [
    {n:"protein", re:/\b(chicken|beef|steak|pork|turkey|fish|salmon|cod|tilapia|shrimp|tuna|lamb|tofu|tempeh|egg|eggs|beans?|lentils?|chickpeas?|falafel|meatballs?|burger|patty|carnitas|sausage)\b/i, q:1,
     not:new RegExp("\\b(" + MIXED + ")\\b", "i")},
    {n:"grain",   re:/\b(rice|pasta|noodles?|quinoa|bread|roll|tortilla|couscous|potato(es)?|farro|orzo|pita)\b/i, q:1,
     not:new RegExp("\\b(" + MIXED + "|chicken|beef|pork|shrimp|salmon|tofu|egg)\\b", "i")},
    {n:"veg",     re:/\b(broccoli|carrots?|green beans?|spinach|kale|salad|greens|vegetables?|veggies?|zucchini|squash|cauliflower|asparagus|brussels|cabbage|peas|corn|peppers?|tomato(es)?|cucumber|mushrooms?|eggplant|bok choy)\b/i, q:1,
     not:new RegExp("\\b(" + MIXED + "|chicken|beef|pork|shrimp|salmon)\\b", "i")},
    {n:"fruit",   re:FRUIT_RE, q:1},
    {n:"dairy",   re:DAIRY_RE, q:1}
  ]
};
var SLOTS = {
  Breakfast: [
    {n:"eggs",   re:/\b(fried egg|scrambled egg|hard cooked egg|poached egg|omelet|^egg)/i,
     units:5, cap:5, maxKcal:620,
     avoid:/white|vegan|plant|substitute|beyond/i,
     prefer:/^fried egg|hard cooked|poached egg/i},   // yolks are the point of the egg
    {n:"meat",   re:/\b(bacon|sausage|chorizo|ham|links|steak|carnitas|tri.?tip)\b/i,
     units:3, cap:3, maxKcal:320},
    {n:"fruit",  re:/\b(fruit|cantaloupe|watermelon|pineapple|melon|grape|banana|apple|orange|kiwi|mango|berr)/i, q:2, cap:4, maxKcal:170},
    {n:"dairy",  re:/\b(milk|yogurt|cottage|cheese)\b/i,                                    q:1, cap:2, maxKcal:260}
  ],
  // by weight, because that is how the plan reads: 7 oz of meat, 3 scoops of rice,
  // some fruit, a glass of milk and some yogurt. `grams` is the target; top-up may
  // run a slot to 1.6x it before the plate counts as full.
  Main: [
    {n:"meat",   re:/\b(beef|steak|tri.?tip|sirloin|brisket|burger|patty|lamb|pork|riblet|carnitas|chorizo|ribs|meatball|gyudon|carne|barbacoa|chicken|turkey|salmon|fish|shrimp|tuna|katsu|cod|tilapia|calamari|sausage|cheesesteak)\b/i, grams:198, q:1},
    {n:"starch", re:/\b(rice|sweet potato|yam)\b/i,                                         grams:237, q:3},
    {n:"fruit",  re:/^(?!.*\b(links?|sausage|chicken|pork|turkey|juice|frozen|gelato|ice cream)\b).*\b(fruit|cantaloupe|watermelon|pineapple|melon|grape|banana|apple|orange|kiwi|mango|berr|smoothie)/i, grams:150, q:1},
    {n:"milk",   re:/\bmilk\b(?!.*(chocolate|soy|oat|almond))/i,                             grams:240, q:1},
    {n:"yogurt", re:/^(?!.*\b(frozen|bar)\b).*\b(yogurt|yoghurt|cottage)\b/i,                  grams:170, q:1},
    {n:"greens", re:DIET_BY_KEY.animalfruit.greens,                                            grams:113, q:1}   // cooked greens: vitamin K and fiber
  ],
  Late: [
    {n:"main",   re:/\b(beef|steak|burger|patty|chicken|pork|bacon|sausage|egg|salmon|shrimp)\b/i, q:1, cap:3},
    {n:"starch", re:/\b(rice|sweet potato|yam|potato)\b/i,               q:1, cap:3, maxKcal:340},
    {n:"dairy",  re:/\b(milk|yogurt|cottage|cheese)\b/i,                                     q:1, cap:2}
  ]
};

function slotsFor(meal, owner){
  if (!owner) return /break|brunch/i.test(meal) ? PLATE_SLOTS.Breakfast : PLATE_SLOTS.Main;
  if (/break|brunch/i.test(meal)) return SLOTS.Breakfast;
  if (/late|night/i.test(meal)) return SLOTS.Late;
  return SLOTS.Main;
}

// A plate entry's own panel: the item minus any wrapper the diet leaves on the tray.
function plateVec(rid, it, skip){
  return skip.length ? vecOf({id: rid, q: 1, skip: skip}) : it.v;
}
function plateQ(slot, it){
  if (slot.units) return servingsForUnits(it, slot.units);
  if (slot.grams && it.g) return Math.max(1, Math.round(slot.grams / it.g));
  return slot.q;
}

// A takeout swipe is one entrée and one side, except The Study, where it is an entrée,
// a drink and one piece of fruit. A handcrafted drink is a swipe on its own, so it is
// never part of a plate.
var SIDE_ST = /^sides?$/i;
var SWIPE_DRINK = /\b(milk|juice)\b/i, SWIPE_FRUIT = /\b(fruit|apple|banana|orange|kiwi|pear|grape|berr|melon)/i;
var SWIPE_PARTS = {"the-study-at-hedrick": ["drink", "fruit"]};
var NOT_ENTREE = /side|beverage|drink|coffee|\btea\b|espresso|kombucha|boba|dressing|sauce|topping|condiment|cake|pastr|gelato|cereal|^\W*$/i;
// A counter with a Base station (Rendezvous) sells a bowl: one base and two entrees,
// the same entree twice when it is the only one the diet allows.
function swipeBowl(pool, best, score){
  var base = best(function(p){ return /^base$/i.test(p.station); }, score);
  if (!base) return null;
  var e1 = best(function(p){ return /^entr/i.test(p.station); }, score);
  if (!e1) return null;
  var e2 = best(function(p){ return /^entr/i.test(p.station) && p !== e1; }, score);
  base.q = 1; e1.q = e2 ? 1 : 2;
  return e2 ? (e2.q = 1, [e1, e2, base]) : [e1, base];
}
function swipePlate(pool, gl, seed, tK, vk){
  function best(ok, score){
    var b = null, bs = -Infinity;
    pool.forEach(function(p){
      if (!ok(p)) return;
      var sc = score(p) + jitter(p.id, seed);
      if (sc > bs) { bs = sc; b = p; }
    });
    return b;
  }
  // the entree is most of the meal: a 250 kcal salad loses to one that comes near it,
  // and so does one that blows through the whole meal on its own
  var mainScore = function(p){
    return get(p.v, "protein") + scoreItem(p.it, gl) * 20
         - Math.max(0, tK * 0.6 - p.v[0]) / 10 - Math.max(0, p.v[0] - tK) / 10;
  };
  var bowl = swipeBowl(pool, best, mainScore);
  if (bowl) {
    var bk = bowl.reduce(function(a, p){ return a + p.v[0] * p.q; }, 0);
    var bp = bowl.reduce(function(a, p){ return a + get(p.v, "protein") * p.q; }, 0);
    return {picks: bowl, kcal: bk, prot: bp, target: tK};
  }
  var main = best(function(p){ return !NOT_ENTREE.test(p.station); }, mainScore);
  var sideScore = function(p){ return scoreItem(p.it, gl) * 20 + get(p.v, "protein") / 2; };
  var picks = [main].concat((SWIPE_PARTS[vk] || ["side"]).map(function(part){
    return best(function(p){
      if (!SIDE_ST.test(p.station) || p === main) return false;
      if (part === "drink") return SWIPE_DRINK.test(p.it.n);
      if (part === "fruit") return SWIPE_FRUIT.test(p.it.n) && !SWIPE_DRINK.test(p.it.n);
      return true;
    }, sideScore);
  })).filter(Boolean);
  if (!picks.length) return null;
  picks.forEach(function(p){ p.q = 1; });
  var kcal = picks.reduce(function(a, p){ return a + p.v[0]; }, 0);
  var prot = picks.reduce(function(a, p){ return a + get(p.v, "protein"); }, 0);
  return {picks: picks, kcal: kcal, prot: prot, target: tK};
}

var STACK = 3;                                // portions of one meat before a second one is preferred

// `day` is the person and their day so far:
//   gaps    what today is short on (nutrition gaps())
//   diets   their diet keys (activeDiets())
//   owner   whether the owner's plate template applies
//   target  kcal this one plate should come to
//   eaten   today's absorbed nutrient vector (sumAbsorbed())
//   T       their daily targets (targets())
//   left    meals still to eat today, at least 1
function suggestPlate(rows, seed, meal, v, day){
  var gl = day.gaps;
  var swipe = v.kind === "pickup";
  var pool = [], seen = {};
  function add(rid, station){
    var it = D.items[rid];
    if (!it || !it.v || !it.v[0] || seen[rid] || it.batch || it.bad || blocked(it, day.diets) || offToday(it)) return;
    seen[rid] = 1;
    var skip = leftOnTray(it, day.diets);
    var v = plateVec(rid, it, skip);
    pool.push({id: rid, it: it, v: v, av: absorbed(v, it), skip: skip, station: station});
  }
  // A takeout build-your-own is one entree: from each group, the part the diet allows that
  // does most for today's gaps. A group with nothing allowed (the bread, for the owner) is left off.
  function addBuild(rid, station){
    var it = D.items[rid], comps = {}, n = 0;
    if (seen[rid] || offToday(it)) return;
    it.b.forEach(function(g){
      var b = null, bs = -Infinity;
      g.forEach(function(cid){
        var c = D.items[cid];
        if (!c || !c.v || !c.v[0] || c.batch || c.bad || blocked(c, day.diets)) return;   // a batch-size part is no portion
        var sc = get(c.v, "protein") + scoreItem(c, gl) * 20 + jitter(cid, seed);
        if (sc > bs) { bs = sc; b = cid; }
      });
      if (b) { comps[b] = 1; n++; }
    });
    if (!n) return;
    seen[rid] = 1;
    var v = vecOf({id: rid, q: 1, comps: comps});
    pool.push({id: rid, it: it, v: v, av: absorbed(v, it), skip: [], comps: comps, station: station});
  }
  rows.forEach(function(row){
    var it = D.items[row[1]];
    if (!it || /gelato|ice cream/i.test(row[0])) return;     // dessert counters are not a plate
    // a bar is its parts: the yogurt bar is the yogurt, the fruit and the cottage cheese on it
    if (it.b && !swipe) it.b.forEach(function(g){ g.forEach(function(cid){ add(cid, row[0] + " · " + it.n); }); });
    else if (it.b) addBuild(row[1], row[0]);
    else add(row[1], row[0]);
  });
  if (!pool.length) return null;

  var tK = day.target;
  var ayce = v.kind === "ayce";
  var slots = slotsFor(meal || "", day.owner);
  if (swipe) return swipePlate(pool, gl, seed, tK, v.k);
  var picks = [], kcal = 0, used = {};

  slots.forEach(function(slot){
    var best = null, bs = -Infinity;
    pool.forEach(function(p){
      if (used[p.id] || !slot.re.test(p.it.n) || (slot.not && slot.not.test(p.it.n))) return;
      if (p.v[0] * plateQ(slot, p.it) > tK * 0.8) return;   // every slot gets a turn; the trim below pays for it
      // the slots keep the plate balanced and on its macros; inside a slot, today's gaps
      // pick which meat, which fruit, which dairy -- weighed against protein density
      var sc = get(p.v, "protein") / Math.max(1, p.v[0] / 100)
             + scoreItem(p.it, gl) * 8 + jitter(p.id, seed);
      if (slot.avoid && slot.avoid.test(p.it.n)) sc -= 20;
      if (slot.prefer && slot.prefer.test(p.it.n)) sc += 6;
      if (sc > bs) { bs = sc; best = p; }
    });
    if (!best) return;
    used[best.id] = 1;
    best.q = plateQ(slot, best.it);
    if (slot.maxKcal && !ayce) {              // and never more than the slot is worth
      while (best.q > 1 && best.v[0] * best.q > slot.maxKcal) best.q -= 1;
    }
    best.slot = slot;
    picks.push(best);
    kcal += best.v[0] * best.q;
  });
  if (!picks.length) return null;

  // well over the target: take servings back off the sides, never the meat (a little over is fine)
  for (var trim = 0; trim < 30 && kcal > tK * 1.2; trim++) {
    var big = null;
    picks.forEach(function(p){
      if (p.q > 1 && p.slot.n !== "meat" && (!big || p.v[0] * p.q > big.v[0] * big.q)) big = p;
    });
    if (!big) break;
    big.q -= 1;
    kcal -= big.v[0];
  }

  // Top up toward the calorie target. Each extra serving goes to whatever closes the most
  // of this meal's share of the day's shortfall (protein and the micros) per calorie, so
  // the plate goes lopsided when one food fills a gap the others don't; once the gaps are
  // closed, it spreads evenly over the slots. A hall is all you can eat, so its slots have
  // no ceiling; only a counter's do.
  var dayV = day.eaten, T = day.T, left = day.left;
  var need = {}, plateV = zero();
  CHASE.forEach(function(k){
    var i = NUT.indexOf(k);
    if (i >= 0 && T[k]) need[i] = Math.max(0, T[k] - dayV[i]) / left;
  });
  picks.forEach(function(p){ for (var i = 0; i < plateV.length; i++) plateV[i] += p.av[i] * p.q; });
  // A food's credit shrinks with its share of the plate, by calories and by weight, so it
  // only runs away with the plate when it fills a gap far better than the rest -- and a
  // low-calorie vegetable can't fill the plate with two kilos of itself.
  function grams(){ return picks.reduce(function(a, p){ return a + (p.it.g || 100) * p.q; }, 0); }
  function gain(p){                          // share of the remaining need one serving closes, per kcal
    var g = 0, share = p.v[0] * p.q / Math.max(1, kcal),
        heft = (p.it.g || 100) * p.q / Math.max(1, grams());
    for (var i in need) {
      if (!need[i]) continue;
      var rem = need[i] - plateV[i];
      if (rem > 0) g += Math.min(p.av[i], rem) / need[i];
    }
    // past STACK portions of one meat, each more counts for less, so a second meat
    // gets its turn; the meat still stacks when it is the only one that fills the gap
    var deep = p.slot === slots[0] && p.q >= STACK ? STACK / (p.q + 1) : 1;
    return g / p.v[0] * (1 - share) * (1 - heft) * (1 - heft) * deep;
  }
  var more1 = null;
  for (var guard = 0; guard < 200 && kcal < tK * 0.92; guard++) {
    var pick = null, ps = -Infinity, gainPick = null, gs = 1e-3;
    picks.forEach(function(p){
      var cals = p.v[0], s = p.slot;
      if (cals <= 0 || kcal + cals > tK * 1.06) return;
      if (!ayce && s.grams && p.it.g) {
        if (p.it.g * (p.q + 1) > s.grams * 1.6) return;
      } else if (!ayce) {
        if (p.q >= (s.cap || 3)) return;
        if (s.maxKcal && cals * (p.q + 1) > s.maxKcal) return;
        if (s.units && unitsPerServing(p.it) * (p.q + 1) > s.units * 1.4) return;
      }
      var sc = s.grams && p.it.g ? -p.it.g * p.q / s.grams : -p.q;
      if (sc > ps) { ps = sc; pick = p; }
      var g = gain(p);
      if (g > gs) { gs = g; gainPick = p; }
    });
    pick = gainPick || pick;
    // the same meat 3 portions deep: put a second meat next to it if the hall has one
    var stacked = pick && pick.slot === slots[0] && pick.q >= STACK && more1 == null, more = null;
    if (!pick || stacked) {                   // every slot is full: open another of the first one
      var ms = -Infinity;
      pool.forEach(function(p){
        if (used[p.id] || !slots[0].re.test(p.it.n) || kcal + p.v[0] > tK * 1.06) return;
        if (slots[0].avoid && slots[0].avoid.test(p.it.n)) return;
        if (slots[0].not && slots[0].not.test(p.it.n)) return;
        if (stacked && MIXED_RE.test(p.it.n)) return;  // a lasagna or a soup is not a second meat
        var sc = get(p.v, "protein") / Math.max(1, p.v[0] / 100) + jitter(p.id, seed);
        if (sc > ms) { ms = sc; more = p; }
      });
      if (!more && !pick) break;
    }
    if (more && (!pick || stacked)) {
      if (stacked) more1 = more;              // one second meat, not a buffet of them
      used[more.id] = 1; more.q = 1; more.slot = slots[0];
      picks.push(more); kcal += more.v[0];
      for (var j = 0; j < plateV.length; j++) plateV[j] += more.av[j];
      continue;
    }
    pick.q += 1;
    kcal += pick.v[0];
    for (var j = 0; j < plateV.length; j++) plateV[j] += pick.av[j];
  }

  var prot = picks.reduce(function(a, p){ return a + get(p.v, "protein") * p.q; }, 0);
  return {picks: picks, kcal: kcal, prot: prot, target: tK};
}

/* ------------------------------------------------------------------ where to go */

// Where to send you. A hall swipe is the whole buffet, so an open hall wins; an open
// counter only wins when its one-entrée swipe actually covers the meal, otherwise the
// next hall meal does (a 790 kcal takeout plate is no answer to a 1,900 kcal dinner).
function covers(c){ return c.plate.kcal >= c.plate.target * 0.85; }
function gapPool(cands){
  function hall(c){ return c.v.kind === "ayce"; }
  function open(c){ return c.open; }
  return [cands.filter(hall).filter(open), cands.filter(open).filter(covers),
          cands.filter(hall), cands.filter(open), cands]
    .filter(function(l){ return l.length; })[0] || [];
}
