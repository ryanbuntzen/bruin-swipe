"use strict";
// Clock: which eating day and meal a moment belongs to, and whether a place is serving.
// Reads the clock and the loaded menu (D); nothing here touches the page.

// A day rolls over at 05:00 local, not midnight — a 2am plate belongs to the night before.
var DAY_START_HOUR = 5;

// YYYY-MM-DD for the eating day a moment belongs to
function dayKey(d){
  d = new Date(d || Date.now());
  if (d.getHours() < DAY_START_HOUR) d.setDate(d.getDate() - 1);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" +
         String(d.getDate()).padStart(2, "0");
}

// a truck only shows on the nights UCLA's schedule has it out
function outTonight(v){ return v.kind !== "truck" || (v.days || []).indexOf(dayKey()) >= 0; }

var WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function keyDate(k){ var a = k.split("-"); return new Date(+a[0], a[1] - 1, +a[2], 12); }
function addDays(k, n){ var d = keyDate(k); d.setDate(d.getDate() + n); return dayKey(d); }
function weekdayOf(k){ return (keyDate(k).getDay() + 6) % 7; }       // Mon = 0

// Café 1919's undated menu lists every weekday's special ("Tue - Chicken Parmesan");
// only today's is actually on.
var WEEKDAY_ITEM = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s*-\s/;
function offToday(it){
  var m = WEEKDAY_ITEM.exec(it.n);
  return !!m && WEEKDAYS.indexOf(m[1]) !== weekdayOf(dayKey());
}

// Which meal you could walk into right now. Dining halls run breakfast until about
// 10:30, lunch to 4, dinner to 9, and anything later is the late-night counter.
function mealAt(t){
  var d = new Date(t), h = d.getHours() + d.getMinutes() / 60;
  if (h < DAY_START_HOUR) return "Late";
  if (h < 10.5) return "Breakfast";
  if (h < 16) return "Lunch";
  if (h < 21) return "Dinner";
  return "Late";
}
function currentMeal(){ return mealAt(new Date()); }
function mealMatchesNow(meal){
  var now = currentMeal();
  if (now === "Late") return /late|night|all ?day/i.test(meal);
  return new RegExp(now === "Breakfast" ? "break|brunch" : now, "i").test(meal);
}

/* UCLA publishes real service windows, so prefer those over guessing from the clock. */
function nowMins(){ var d = new Date(); return d.getHours() * 60 + d.getMinutes(); }
function clock(m){
  m = ((m % 1440) + 1440) % 1440;
  var h = Math.floor(m / 60), mi = m % 60, ap = h < 12 ? "am" : "pm";
  h = h % 12; if (!h) h = 12;
  return h + (mi ? ":" + String(mi).padStart(2, "0") : "") + ap;
}
function windowsFor(v){
  if (!v || !v.hours) return null;
  var days = Object.keys(v.hours).sort();
  return v.hours[dayKey()] || v.hours[days[days.length - 1]] || null;
}
function mealWindow(v, meal){
  var w = windowsFor(v);
  if (!w) return null;
  var keys = Object.keys(w);
  var key = keys.filter(function(k){ return k.toLowerCase() === String(meal).toLowerCase(); })[0];
  if (!key) key = keys.filter(function(k){
    return new RegExp(k.split(" ")[0], "i").test(meal) || new RegExp(meal.split(" ")[0], "i").test(k);
  })[0];
  if (!key) return null;
  var n = nowMins();
  return {key: key, from: w[key][0], to: w[key][1], open: n >= w[key][0] && n < w[key][1]};
}
// true when this hall is actually serving this meal right now; falls back to the clock
// for the few places UCLA publishes no hours for.
function servingNow(v, meal){
  if (closedToday(v)) return false;
  if (/all ?day/i.test(meal)) {            // a counter's one menu: open whenever any window is
    var w = windowsFor(v), n = nowMins();
    return !w || Object.keys(w).some(function(k){ return n >= w[k][0] && n < w[k][1]; });
  }
  var mw = mealWindow(v, meal);
  return mw ? mw.open : mealMatchesNow(meal);
}
// one line for the hall header: what is open, or what opens next
function venueStatus(v){
  if (closedToday(v)) return "Closed today";
  var w = windowsFor(v);
  if (!w) return "";
  var n = nowMins(), keys = Object.keys(w);
  for (var i = 0; i < keys.length; i++) {
    var a = w[keys[i]][0], b = w[keys[i]][1];
    if (n >= a && n < b) {
      var left = b - n;
      return keys[i] + " now · until " + clock(b) +
             (left <= 45 ? " · closes in " + left + " min" : "");
    }
  }
  var next = null;
  keys.forEach(function(k){
    if (w[k][0] > n && (!next || w[k][0] < w[next][0])) next = k;
  });
  if (next) {
    var wait = w[next][0] - n;
    return "Closed · " + next + " at " + clock(w[next][0]) +
           (wait <= 120 ? " · in " + (wait >= 60 ? Math.floor(wait / 60) + "h " : "") + (wait % 60) + "m" : "");
  }
  return "Closed for the day";
}

// minutes into the eating day: 12:30am is 1470, still the night before
function dayMins(){ var n = nowMins(); return n < DAY_START_HOUR * 60 ? n + 1440 : n; }
// true once a meal's service is over today: by published hours, else by the clock
function mealOver(v, meal){
  var mw = mealWindow(v, meal);
  if (mw) return dayMins() >= mw.to;
  var res = [/break|brunch/i, /lunch/i, /dinner/i];
  function slot(m){ for (var i = 0; i < res.length; i++) if (res[i].test(m)) return i; return -1; }
  var i = slot(meal), cur = currentMeal();
  return i >= 0 && (cur === "Late" || i < slot(cur));
}
// a service window open now that has no menu of its own: UCLA lists De Neve's Extended
// Dinner in its hours but never posts what it serves
function unlistedWindow(v, keys){
  var w = windowsFor(v), n = nowMins();
  if (!w || closedToday(v) || keys.some(function(m){ return /all ?day/i.test(m); })) return null;
  var open = Object.keys(w).filter(function(k){ return n >= w[k][0] && n < w[k][1]; })[0];
  if (!open) return null;
  return keys.some(function(m){ var mw = mealWindow(v, m); return mw && mw.key === open; }) ? null : open;
}

// the meal you could walk into: the one being served, else the next to open today,
// else null -- a hall that is closed for the night has nothing to walk into
function focusMeal(v, keys){
  var now = keys.filter(function(m){ return servingNow(v, m); })[0];
  if (now) return now;
  if (!windowsFor(v)) {                    // no published hours: go by the clock
    var cur = ["Breakfast", "Lunch", "Dinner"].indexOf(currentMeal());
    return cur < 0 ? null : keys.filter(function(m){
      return [/break|brunch/i, /lunch/i, /dinner/i].some(function(re, i){ return i > cur && re.test(m); });
    })[0] || null;
  }
  var soon = null, bestStart = Infinity, n0 = dayMins();   // past midnight nothing opens before 5am
  var w = windowsFor(v);
  keys.forEach(function(m){
    var mw = mealWindow(v, m);
    var from = mw ? mw.from : /all ?day/i.test(m)   // a counter's one menu opens with its first window
      ? Math.min.apply(null, Object.keys(w).map(function(k){ return w[k][0] > n0 ? w[k][0] : Infinity; }))
      : Infinity;
    if (from > n0 && from < bestStart) { bestStart = from; soon = m; }
  });
  return soon;
}

// UCLA posts a dated menu for every day a place is open (Feast skips weekends, Covel
// Saturdays, finals week thins things out), so a day inside the scraped week with no menu
// for a place means it is closed. Undated menus (the counters, the trucks) can't tell.
// Published hours are too patchy to use for this -- De Neve has none some weekdays.
function closedToday(v){
  var t = dayKey(), ds = D.dates || [];
  return !!v && !v.menu.standing && ds.length > 0 && t >= ds[0] && t <= ds[ds.length - 1] && !v.menu[t];
}
