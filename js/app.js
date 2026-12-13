"use strict";
// The page: state, account sync and rendering. The logic it draws from lives in clock.js,
// nutrition.js, diet.js, swipes.js and plate.js, loaded before this file.

// iOS Safari still pinch-zooms past user-scalable=no; its gesture events are the only stop
document.addEventListener("gesturestart", function(e){ e.preventDefault(); });

/* ------------------------------------------------------------------ constants */

// bump with build.json (and the ?v= in index.html) so open copies reload themselves
var BUILD = "2026-12-12m";

// The allowlist diet and the personal target rules are one person's, not everyone's.
// The diet is not an option anyone ticks -- it applies automatically to this profile
// and is invisible to every other one, which sees the ordinary options and plain FDA
// Daily Values. Change the string to hand it to someone else.
var OWNER = "ryanbuntzen@g.ucla.edu";   // the account the owner diet belongs to
function ownerAccount(){ return !!auth && auth.u === OWNER; }
// a profile on the owner's account with the owner box ticked
function isOwner(name){ return ownerAccount() && !!(people[name] && people[name].owner); }

/* ------------------------------------------------------------------ sheets

   Drag a sheet down from its top to close it.  The card follows the finger 1:1 (the page
   is kept from scrolling under it), ignores the first few px so taps stay taps, and on
   release either slides the rest of the way off or springs back.  */

function swipeToClose(sheet, close, canClose){
  var card = sheet.querySelector(".card2"), y0 = null, dy = 0, live = false, trail = [];
  var SLOP = 10;
  // tall sheets need proportionally more: a fixed cap let a full-screen sheet go at a third of its height
  function seen(){ return Math.min(card.offsetHeight, window.innerHeight); }   // a scrolling sheet: what's on screen
  function need(){ return Math.max(160, seen() * 0.4); }
  card.addEventListener("touchstart", function(e){
    y0 = (e.touches.length === 1 && sheet.scrollTop <= 0) ? e.touches[0].clientY : null;
    dy = 0; live = false; trail = [];
  }, {passive: true});
  card.addEventListener("touchmove", function(e){
    if (y0 == null) return;
    var d = e.touches[0].clientY - y0;
    if (d < 0 && !live) { y0 = null; return; }          // moving up: an ordinary scroll
    if (e.cancelable) e.preventDefault();               // at the top, a pull down only moves the card
    if (!live) {
      if (d < SLOP) return;
      live = true; card.style.transition = "none";
    }
    dy = Math.max(0, d - SLOP);
    card.style.transform = "translateY(" + dy + "px)";
    // the backdrop clears as the card nears its close point: feedback for how far is far enough
    sheet.style.backgroundColor = "rgba(10,16,22," + (0.5 * Math.max(0.15, 1 - dy / need())).toFixed(3) + ")";
    trail.push({y: dy, t: e.timeStamp});
    while (trail.length > 2 && e.timeStamp - trail[0].t > 100) trail.shift();
  }, {passive: false});
  function end(e){
    if (y0 == null) return;
    y0 = null;
    if (!live) return;
    var h = seen();
    // a flick is judged on the last 100ms, so a quick but short swipe doesn't count;
    // ordinary phone swipes run ~1 px/ms, the old 0.6 closed on almost any drag
    var a = trail[0], z = trail[trail.length - 1];
    var v = a && z.t > a.t ? (z.y - a.y) / (z.t - a.t) : 0;
    var flick = dy > Math.max(100, h * 0.2) && v > 1.5;
    var far = dy > need();
    var go = (flick || far) && (!canClose || canClose());
    card.style.transition = "transform .25s ease-out";
    if (!go) {
      card.style.transform = "";
      sheet.style.transition = "background-color .25s"; sheet.style.backgroundColor = "";
      setTimeout(function(){ sheet.style.transition = ""; }, 250);
      return;
    }
    card.style.transform = "translateY(" + (h + 40) + "px)";
    sheet.style.transition = "background-color .25s";
    sheet.style.backgroundColor = "transparent";
    setTimeout(function(){
      close();
      card.style.transition = card.style.transform = "";
      sheet.style.transition = sheet.style.backgroundColor = "";
    }, 250);
  }
  card.addEventListener("touchend", end);
  card.addEventListener("touchcancel", end);
}

/* ------------------------------------------------------------------ state */

var people = {}, who = null;  // profiles
var decks = [[], []];         // venue lists: [ayce, pickup]
var sel = [0, 0];             // selected venue per deck
var day = [null, null];       // selected menu day per deck
var deckIdx = 0;
var recIds = {};              // item ids the recommender is pushing right now
var allMeals = false;         // show every meal period, not just the one you could walk into

// localStorage is the working copy; the account (api/worker.js) is the backup that survives
// iOS wiping site storage.  Known limit: whole-blob last-write-wins by timestamp, so two devices
// edited offline at once keep only the later one; per-day merge if that ever bites.
var API = "https://bswipe-api.floppyfishdashboard.workers.dev";
var auth = null;              // {u, token}
var updated = 0;              // when the local state last changed
var syncErr = "", syncTimer = null;

function load(){
  try {
    var raw = JSON.parse(localStorage.getItem("bruinswipe") || "{}");
    applyState(raw);
    updated = raw.updated || 0;
  } catch (e) { people = {}; who = null; }
  try { auth = JSON.parse(localStorage.getItem("bswipe-auth") || "null"); } catch (e) { auth = null; }
}
function applyState(raw){
  people = raw.people || {};
  who = raw.who || null;
  allMeals = !!raw.allMeals;
  if (who && !people[who]) who = null;
}
function state(){ return {people:people, who:who, allMeals:allMeals}; }
function store(){
  var o = state(); o.updated = updated;
  try { localStorage.setItem("bruinswipe", JSON.stringify(o)); } catch (e) {}
}
function save(){
  updated = Date.now();
  store();
  clearTimeout(syncTimer);
  syncTimer = setTimeout(push, 800);
}

function api(method, path, body){
  var h = {"Content-Type": "application/json"};
  if (auth) h.Authorization = "Bearer " + auth.token;
  return fetch(API + path, {method: method, headers: h, body: body ? JSON.stringify(body) : undefined})
    .then(function(r){
      return r.json().then(function(o){
        if (r.status === 401 && path !== "/login") { loggedOut(); throw new Error("logged out"); }
        if (!r.ok) throw new Error(o.error || ("HTTP " + r.status));
        return o;
      });
    });
}
function setSync(err){
  syncErr = err;
  if (err) console.error("bSwipe sync:", err);
  whoLabel();
}
function push(){
  if (!auth) return;
  api("PUT", "/data", {data: state(), updated: updated})
    .then(function(){ setSync(""); }, function(e){ setSync(e.message); });
}
// newer side wins: take the server's copy, or send ours up
function pull(){
  if (!auth) return;
  api("GET", "/data").then(function(o){
    if (o.data && o.updated > updated) {
      applyState(o.data); updated = o.updated; store();
      if (D) { if (!who) openSetup(); else afterProfile(); }
    } else if (updated > o.updated) push();
    setSync("");
  }, function(e){ setSync(e.message); });
}
function loggedOut(){
  auth = null;
  try { localStorage.removeItem("bswipe-auth"); } catch (e) {}
  people = {}; who = null; updated = 0; store();
  openAccount();
}
window.addEventListener("online", pull);
document.addEventListener("visibilitychange", function(){ if (!document.hidden) pull(); });
function me(){ return people[who] || {goal:2000, diets:[], log:{}, rules:[]}; }
// omega balance is part of the owner diet, not a choice; the rest are per-profile checkboxes
function hasRule(k){ return k === "omega" ? isOwner(who) : (me().rules || []).indexOf(k) >= 0; }
function myDiets(){ return activeDiets(me(), isOwner(who)); }
function myBudget(){ return budget(me(), Date.now()); }

function todayLog(){
  var p = me();
  if (!p.log) p.log = {};
  var k = dayKey();
  if (!p.log[k]) p.log[k] = [];
  // keep a fortnight; anything older is noise on a phone
  Object.keys(p.log).sort().slice(0, -14).forEach(function(old){ delete p.log[old]; });
  return p.log[k];
}

// what one plate should come to: what is left of today's calories over the meals left today
function mealTarget(){
  var eaten = sumVecs(todayLog())[0];
  return Math.max(300, ((me().goal || 2000) - eaten) / Math.max(1, myBudget().today));
}
// the person and their day so far, as suggestPlate wants it
function plateDay(){
  var log = todayLog(), T = targets(me()), owner = isOwner(who);
  return {gaps: gaps(log, T, hasRule("omega")), diets: myDiets(), owner: owner, target: mealTarget(),
          eaten: sumAbsorbed(log), T: T, left: Math.max(1, myBudget().today)};
}

function onTruck(rid){
  return (D.venues || []).some(function(v){
    return v.kind === "truck" && Object.keys(v.menu).some(function(d){
      return Object.keys(v.menu[d]).some(function(m){ return v.menu[d][m].some(function(r){ return r[1] === rid; }); });
    });
  });
}
function nutTable(vec, opts){
  opts = opts || {};
  var T = targets(me());
  var anyEst = false;
  var html = '<table class="ntab">';
  SECTIONS.forEach(function(sec){
    var rows = "";
    sec[1].forEach(function(k){
      if (NUT.indexOf(k) < 0) return;
      var val = get(vec, k);
      if (!val && k !== "kcal" && !MAJOR[k]) return;          // skip empty trace rows
      var dv = T[k];
      var pct = dv ? Math.round(val / dv * 100) : null;
      var est = opts.allEst || isEstimated(k);
      if (est) anyEst = true;
      rows += '<tr' + (MAJOR[k] ? ' class="major"' : '') + '>' +
        '<td>' + LABEL[k] + (est ? '<span class="est" title="estimated from ingredients">est</span>' : '') + '</td>' +
        '<td class="v">' + fmt(val, UNIT[k]) + '</td>' +
        '<td class="dv">' + (pct == null ? "—" : pct + "%") +
          (pct == null ? "" : '<div class="dvbar"><i class="' + (pct > 100 ? "over" : "") +
            '" style="width:' + Math.min(100, pct) + '%"></i></div>') +
        '</td></tr>';
    });
    if (rows) html += '<tr><th colspan="2">' + sec[0] + '</th><th class="dv">%DV</th></tr>' + rows;
  });
  // omega-3 to omega-6 balance: a ratio, so it needs its own row rather than a %DV
  var o3 = get(vec, "omega3_ala") + get(vec, "omega3_epa") + get(vec, "omega3_dha");
  var o6 = get(vec, "omega6");
  if (o3 > 0 || o6 > 0) {
    var r = o3 > 0 ? o6 / o3 : Infinity;
    var band = hasRule("omega");
    var good = r >= 1 && r <= 2;
    var txt = o3 > 0 ? "1 : " + (isFinite(r) ? r.toFixed(1) : "∞") : "no omega-3";
    html += '<tr><th colspan="2">Omega balance</th><th class="dv">' + (band ? "1:1–1:2" : "") + '</th></tr>' +
      '<tr class="major"><td>Omega-3 : Omega-6<span class="est">est</span></td>' +
      '<td class="v" style="color:' + (band ? (good ? "var(--ok)" : "var(--flag)") : "inherit") + '">' +
      txt + '</td><td class="dv">' + (band ? (good ? "in band" : "off") : "—") + '</td></tr>';
    anyEst = true;
  }
  html += "</table>";
  if (anyEst)
    html += '<p class="legend"><b>est</b> — UCLA publishes 19 nutrients per item. ' +
            'The rest are computed from its ingredient list: each ingredient matched to ' +
            'USDA SR Legacy, then the grams solved so the result reproduces UCLA\'s own ' +
            'published panel. Treat them as good estimates, not label data.</p>';
  return html;
}

/* ------------------------------------------------------------------ gap panel

   Once something is logged, work out which nutrients are furthest behind for the day,
   then score every item by how much of that shortfall it closes per calorie.  Places
   are scored by their best few items, so the app can say "go to Bruin Plate" — and if
   you walk into De Neve instead, that hall's own best gap-fillers are still flagged.   */

function renderGaps(){
  var el = document.getElementById("gaps");
  var pd = plateDay(), gl = pd.gaps;
  if (!gl.length) { el.hidden = true; recIds = {}; return; }

  var cands = D.venues.filter(outTonight).map(function(v){
    var meals = v.menu[pickDay(v, day[v.kind === "ayce" ? 0 : 1])] || {};
    var meal = focusMeal(v, Object.keys(meals));
    if (!meal) return null;
    var plate = suggestPlate(meals[meal], 0, meal, v, pd);
    if (!plate) return null;
    return {v: v, meal: meal, plate: plate, open: servingNow(v, meal), score: plateScore(plate, gl)};
  }).filter(Boolean);
  var ranked = gapPool(cands).sort(function(a, b){
    return (covers(b) - covers(a)) || b.score - a.score;     // enough food first, then the gaps
  });

  recIds = {};
  ranked.slice(0, 3).forEach(function(r){ r.plate.picks.forEach(function(p){ recIds[p.id] = 1; }); });

  var top = ranked[0];
  el.innerHTML = '<h3>Still short today</h3><div class="short">' +
    gl.slice(0, 5).map(function(g){
      return "<span>" + LABEL[g.k] + " " + Math.round(g.frac * 100) + "%" +
             (g.ratio ? " (ratio)" : "") + "</span>";
    }).join("") + "</div>" +
    (top
      ? "<p>Best place for that " + (top.open ? "right now" : "next") + ": <b>" + esc(top.v.n) +
        "</b> (" + esc(top.meal) + ") — " +
        top.plate.picks.slice(0, 4).map(function(p){ return esc(p.it.n); }).join(", ") +
        ".</p><button class=\"go\" type=\"button\" id=\"gapGo\">Show me</button>"
      : "<p>Everything is closed for the night.</p>");
  el.hidden = false;
  var go = document.getElementById("gapGo");
  if (go) go.onclick = function(){
    var v = top.v, di = v.kind === "ayce" ? 0 : 1;
    sel[di] = decks[di].indexOf(v);
    setDeck(di); renderDeck(di);
  };
}

/* ------------------------------------------------------------------ plate card */

var plateSeed = {};

function plateCard(v, meal, rows){
  var vkey = v.k, key = vkey + "|" + meal;
  var seed = plateSeed[key] || 0;
  var plate = suggestPlate(rows, seed, meal, v, plateDay());
  if (!plate) return null;
  var sec = document.createElement("section");
  sec.className = "meal plate";
  sec.innerHTML =
    '<header><div><h3>Eat this' +
      (servingNow(v, meal) ? '<span class="nowpill">now</span>' : '') +
      '<small>a ' + Math.round(plate.kcal) + ' kcal plate, ' +
      Math.round(plate.prot) + ' g protein · ' + esc(swipeLine(myBudget())) + '</small></h3></div>' +
    '<div class="mealkcal">' + Math.round(plate.kcal) + '<small>of ' +
      Math.round(plate.target) + '</small></div></header>' +
    '<ul class="items">' + plate.picks.map(function(p){
      var q = p.q || 1;
      return '<li><button class="row" data-id="' + p.id + '">' +
        '<span><span class="nm">' + esc(p.it.n) + '</span>' +
        '<span class="sub2">' + esc(p.comps ? Object.keys(p.comps).map(function(c){ return D.items[c].n; }).join(", ") : portionText(p.it, q)) +
          (p.skip.length ? ' &middot; no ' + esc(p.skip.map(function(k){
            return ((D.removals || {})[k] || {label: k}).label.replace(/^the /, ""); }).join(", ")) : '') +
          ' &middot; ' + esc(p.station) + '</span></span>' +
        '<span class="kc">' + Math.round(p.v[0] * q) + '</span><span class="plus">+</span></button></li>';
    }).join("") + '</ul>' +
    '<div class="plateacts"><button type="button" class="btn ghost" data-shuffle="' + key + '">Different plate</button>' +
    '<button type="button" class="btn gold" data-logplate="' + key + '">Log the plate</button></div>';

  sec.querySelector("[data-shuffle]").onclick = function(){
    plateSeed[key] = seed + 1;
    renderDeck(decks[0].some(function(v){ return v.k === vkey; }) ? 0 : 1);
  };
  sec.querySelector("[data-logplate]").onclick = function(){
    plate.picks.forEach(function(p){
      var e = {id: p.id, q: p.q || 1};
      if (p.skip.length) e.skip = p.skip.slice();
      if (p.comps) e.comps = p.comps;
      todayLog().push(e);
    });
    swipeForMeal();
    save(); tally(); renderDeck(0); renderDeck(1); openLog();
  };
  return sec;
}

/* ------------------------------------------------------------------ render: decks */

function menuDays(v){ return Object.keys(v.menu).sort(); }

function pickDay(v, want){
  var days = menuDays(v);
  if (days.indexOf(want) >= 0) return want;
  var t = dayKey();
  if (closedToday(v)) return t;
  if (days.indexOf(t) >= 0) return t;
  if (days.indexOf("standing") >= 0) return "standing";
  return days[days.length - 1];
}

function renderDeck(di){
  var pane = document.getElementById("pane" + di);
  var tabs = pane.querySelector(".tabs");
  var h2 = pane.querySelector("h2");
  var daySel = pane.querySelector(".daypick");
  var menuEl = pane.querySelector(".menu");
  var list = decks[di];
  if (!list.length) { menuEl.innerHTML = '<p class="empty">Nothing published.</p>'; return; }

  tabs.innerHTML = "";
  list.forEach(function(v, i){
    var b = document.createElement("button");
    b.className = "tab"; b.type = "button"; b.setAttribute("role", "tab");
    b.textContent = v.n;
    b.setAttribute("aria-selected", i === sel[di] ? "true" : "false");
    b.addEventListener("click", function(){ sel[di] = i; day[di] = null; renderDeck(di); });
    tabs.appendChild(b);
  });
  var on = tabs.querySelector('[aria-selected="true"]');
  if (on) tabs.scrollLeft = Math.max(0, on.offsetLeft - 14);   // keep the open place in the chip row's view

  var v = list[sel[di]];
  h2.textContent = v.n;
  var noteEl = pane.querySelector(".vnote");
  if (!noteEl) {
    noteEl = document.createElement("p");
    noteEl.className = "vnote";
    pane.querySelector(".hallhead").insertAdjacentElement("afterend", noteEl);
  }
  var st = venueStatus(v);
  noteEl.innerHTML = (st ? '<span class="vstat' + (/ now ·/.test(st) ? " on" : "") + '">' +
                            esc(st) + "</span>" : "") +
                     (v.note ? (st ? " " : "") + esc(v.note) : "");
  noteEl.hidden = !st && !v.note;
  var d = day[di] = pickDay(v, day[di]);
  var days = menuDays(v);
  if (days.indexOf(d) < 0) days = days.concat(d).sort();   // today, closed: still pickable
  daySel.hidden = days.length < 2;
  daySel.innerHTML = days.map(function(x){
    var lbl = x === "standing" ? "Every day"
      : new Date(x + "T12:00").toLocaleDateString(undefined, {weekday:"short", month:"short", day:"numeric"}) +
        (v.menu[x] ? "" : " · closed");
    return '<option value="' + x + '"' + (x === d ? " selected" : "") + ">" + lbl + "</option>";
  }).join("");
  daySel.onchange = function(){ day[di] = daySel.value; renderDeck(di); };

  var meals = v.menu[d] || {}, diets = myDiets();
  var order = ["Breakfast", "Brunch", "Lunch", "Dinner", "Allday", "All day"];
  var keys = Object.keys(meals).sort(function(a, b){
    var na = servingNow(v, a) ? 0 : 1, nb = servingNow(v, b) ? 0 : 1;
    if (na !== nb) return na - nb;            // whatever is being served now goes first
    var ia = order.indexOf(a), ib = order.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });

  menuEl.innerHTML = "";

  // one suggestion per hall, for the meal you could actually walk into
  var focus = focusMeal(v, keys);
  var unlisted = d === dayKey() ? unlistedWindow(v, keys) : null;
  if (unlisted) {
    noteEl.insertAdjacentHTML("beforeend", " \u00b7 UCLA posts no menu for " + esc(unlisted.toLowerCase()));
    noteEl.hidden = false;
  }
  // today shows the meal you could walk into and the ones already over, so an earlier meal
  // can still be logged; meals later today wait behind "Show all meals today"
  var periods = d === dayKey() && keys.length > 1;
  if (periods && !allMeals) keys = keys.filter(function(m){ return m === focus || mealOver(v, m); });
  // that meal first, then the ones already over, latest first: dinner is the likeliest to log
  if (periods) keys.sort(function(a, b){ return rank(a) - rank(b); });
  function rank(m){
    var i = order.indexOf(m); if (i < 0) i = 99;
    return m === focus ? -1 : mealOver(v, m) ? 200 - i : 300 + i;
  }

  keys.forEach(function(meal){
    var byStation = {};
    meals[meal].forEach(function(row){
      (byStation[row[0]] = byStation[row[0]] || []).push(row[1]);
    });
    var shown = 0, hidden = 0, inner = "";
    Object.keys(byStation).forEach(function(st){
      var rows = "";
      byStation[st].forEach(function(rid){
        var it = D.items[rid];
        if (!it || offToday(it)) return;
        if (blocked(it, diets)) { hidden++; return; }
        shown++;
        rows += '<li><button class="row" data-id="' + rid + '">' +
          '<span><span class="nm">' + esc(it.n) +
            (it.b ? '<span class="bpill">build</span>' : '') +
            (recIds[rid] ? '<span class="badge">fills a gap</span>' : '') + '</span>' +
            '<span class="sub2">' + (it.v ? esc(portionText(it, 1)) : "choose components") +
              ' &middot; ' + esc(st) + '</span></span>' +
          '<span class="kc">' + (it.v ? Math.round(it.v[0]) : "—") +
            '<em>' + (it.v ? "P" + Math.round(get(it.v, "protein")) +
                             " F" + Math.round(get(it.v, "fat")) +
                             " C" + Math.round(get(it.v, "carb")) : "build") + '</em></span>' +
          '<span class="plus">+</span></button></li>';
      });
      if (rows) inner += '<div class="stationrow">' + esc(st) + '</div><ul class="items">' + rows + '</ul>';
    });
    if (!shown) return;
    if (meal === focus) {
      var card = plateCard(v, meal, meals[meal]);
      if (card) menuEl.appendChild(card);
    }
    var sec = document.createElement("section");
    sec.className = "meal";
    sec.innerHTML = '<header><h3>' + esc(meal) +
      (servingNow(v, meal) ? '<span class="nowpill">now</span>' : '') +
      '<small>' + shown + ' items' +
      (hidden ? " · " + hidden + " hidden by diet" : "") + '</small></h3></header>' + inner;
    menuEl.appendChild(sec);
  });
  if (!menuEl.children.length) menuEl.innerHTML = '<p class="empty">' +
    (!v.menu[d] ? "Closed " + (d === dayKey() ? "today" : "this day") + ". UCLA has no menu up for it." :
     periods && !allMeals ? "Closed for the night." : "Nothing on this day\'s menu.") + "</p>";
  if (periods) {
    var tg = document.createElement("button");
    tg.type = "button"; tg.className = "go";
    tg.textContent = allMeals ? "Hide later meals" : "Show all meals today";
    tg.onclick = function(){ allMeals = !allMeals; save(); renderDeck(di); };
    menuEl.appendChild(tg);
  }
}

function esc(s){
  return String(s).replace(/[&<>"]/g, function(c){
    return {"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;"}[c];
  });
}

/* ------------------------------------------------------------------ item sheet */

var cur = null;   // {id, q, comps}
var itemSheet = document.getElementById("itemSheet");

function openItem(rid){
  var it = D.items[rid];
  if (!it) return;
  cur = {id: rid, q: 1, comps: null, skip: []};
  if (it.b) {
    cur.comps = {};
    // start with nothing selected; the first group is usually the base
    it.b.forEach(function(g){ g.forEach(function(cid){ cur.comps[cid] = 0; }); });
  }
  document.getElementById("itemTitle").textContent = it.n;
  var wh = [];
  (D.venues || []).forEach(function(v){
    Object.keys(v.menu).forEach(function(d){
      Object.keys(v.menu[d]).forEach(function(m){
        v.menu[d][m].forEach(function(row){
          if (row[1] === rid && wh.indexOf(v.n + " · " + row[0]) < 0) wh.push(v.n + " · " + row[0]);
        });
      });
    });
  });
  var whEl = document.getElementById("itemWhere");
  whEl.textContent = wh.slice(0, 3).join("   ");
  if (it.batch) {
    whEl.innerHTML = esc(wh.slice(0, 2).join("   ")) +
      '<span class="warnline">UCLA lists this at ' + esc(it.s || "") +
      ' — that is the batch the kitchen makes, not a plate. Dial the servings down to ' +
      'the fraction you actually take.</span>';
  }
  if (it.note) {
    whEl.innerHTML = esc(wh.slice(0, 2).join("   ")) + '<span class="warnline">' + esc(it.note) + '</span>';
  }
  if (it.src === "reconstructed" && onTruck(rid)) {
    whEl.innerHTML = esc(wh.slice(0, 2).join("   ")) +
      '<span class="warnline">Estimated from the truck\'s menu. They don\'t post nutrition info.</span>';
  }
  document.getElementById("itemServing").textContent =
    it.s ? ("One serving: " + it.s + (it.g ? " (" + it.g + " g)" : "")) : "";
  renderItem();
  itemSheet.hidden = false;
}

function renderItem(){
  var it = D.items[cur.id];
  var bEl = document.getElementById("itemBuild");
  if (cur.comps) {
    var html = "";
    it.b.forEach(function(g, gi){
      html += '<div class="grp">' + (gi === 0 ? "Base" : "Add") + '</div>';
      g.forEach(function(cid){
        var c = D.items[cid];
        if (!c) return;
        var n = cur.comps[cid] || 0;
        html += '<div class="comp">' +
          '<span>' + esc(c.n) + '<span class="n2">' +
            (c.s ? esc(c.s) + " · " : "") + (c.v ? Math.round(c.v[0]) + " kcal" : "no data") +
          '</span></span>' +
          '<span class="qty"><button type="button" data-cm="' + cid + '">−</button>' +
            '<span>' + n + '</span>' +
            '<button type="button" data-cp="' + cid + '">+</button></span>' +
        '</div>';
      });
    });
    bEl.innerHTML = html;
    bEl.querySelectorAll("[data-cp]").forEach(function(b){
      b.onclick = function(){
        var id = b.getAttribute("data-cp");
        cur.comps[id] = Math.min(10, (cur.comps[id] || 0) + 1);
        renderItem();
      };
    });
    bEl.querySelectorAll("[data-cm]").forEach(function(b){
      b.onclick = function(){
        var id = b.getAttribute("data-cm");
        cur.comps[id] = Math.max(0, (cur.comps[id] || 0) - 1);
        renderItem();
      };
    });
  } else {
    bEl.innerHTML = "";
  }
  var g = D.items[cur.id].g;
  var rmEl = document.getElementById("itemRemove");
  if (it.rm && it.rm.length && D.removals) {
    rmEl.innerHTML = '<div class="grp">Leaving anything?</div>' + it.rm.map(function(k){
      var r = D.removals[k];
      if (!r) return "";
      var on = cur.skip.indexOf(k) >= 0;
      return '<button type="button" class="skipbtn' + (on ? " on" : "") + '" data-skip="' + k + '">' +
        (on ? "\u2713 skipping " : "Skip ") + esc(r.label) +
        ' <span>&minus;' + Math.round(r.v[0]) + ' kcal</span></button>';
    }).join("");
    rmEl.querySelectorAll("[data-skip]").forEach(function(b){
      b.onclick = function(){
        var k = b.getAttribute("data-skip"), i = cur.skip.indexOf(k);
        if (i < 0) cur.skip.push(k); else cur.skip.splice(i, 1);
        renderItem();
      };
    });
  } else {
    rmEl.innerHTML = "";
  }
  document.getElementById("qVal").textContent =
    (cur.q === 0.5 ? "½" : cur.q) + (cur.q === 1 ? " serving" : " servings") +
    (g ? "  ·  " + Math.round(g * cur.q) + " g" : "");
  document.getElementById("itemNut").innerHTML = nutTable(vecOf(cur), {allEst: !!it.e});
}

document.getElementById("qPlus").onclick = function(){
  cur.q = cur.q < 1 ? 1 : cur.q + 1; renderItem();
};
document.getElementById("qMinus").onclick = function(){
  var steps = [0.05, 0.1, 0.25, 0.5, 1];      // batch-sized items need small fractions
  if (cur.q > 1) { cur.q -= 1; }
  else {
    var i = steps.indexOf(cur.q);
    cur.q = i > 0 ? steps[i - 1] : (cur.q > 0.5 ? 0.5 : steps[0]);
  }
  renderItem();
};
document.getElementById("itemClose").onclick = function(){ itemSheet.hidden = true; };
document.getElementById("itemAdd").onclick = function(){
  var e = {id: cur.id, q: cur.q};
  if (cur.skip && cur.skip.length) e.skip = cur.skip.slice();
  if (cur.comps) {
    var picked = {};
    Object.keys(cur.comps).forEach(function(k){ if (cur.comps[k]) picked[k] = cur.comps[k]; });
    if (!Object.keys(picked).length) return;       // nothing chosen yet
    e.comps = picked;
  }
  todayLog().push(e);
  swipeForMeal();
  save(); tally(); renderDeck(0); renderDeck(1);
  itemSheet.hidden = true;
};
itemSheet.onclick = function(ev){ if (ev.target === itemSheet) itemSheet.hidden = true; };
swipeToClose(itemSheet, function(){ itemSheet.hidden = true; });

/* ------------------------------------------------------------------ today sheet */

var logSheet = document.getElementById("logSheet");

function openLog(){
  var log = todayLog();
  var d = new Date();
  document.getElementById("logSub").textContent =
    new Date(dayKey() + "T12:00").toLocaleDateString(undefined,
      {weekday:"long", month:"long", day:"numeric"}) +
    " · rolls over at 5am" + (d.getHours() < DAY_START_HOUR ? " (still last night)" : "");
  var el = document.getElementById("logList");
  if (!log.length) {
    el.innerHTML = '<p class="empty">Nothing logged yet. Tap any item to add it.</p>';
  } else {
    el.innerHTML = log.map(function(e, i){
      var it = D.items[e.id] || {n:"(gone)"};
      var v = vecOf(e);
      var extra = e.comps ? Object.keys(e.comps).map(function(c){
        return (D.items[c] || {n:"?"}).n + (e.comps[c] > 1 ? " ×" + e.comps[c] : "");
      }).join(", ") : "";
      if (e.skip && e.skip.length) {
        extra += (extra ? " \u00b7 " : "") + "no " + e.skip.map(function(k){
          return ((D.removals || {})[k] || {label: k}).label.replace(/^the /, "");
        }).join(", no ");
      }
      return '<div class="logrow"><span>' + esc(it.n) +
        (e.q !== 1 ? " ×" + e.q : "") +
        (extra ? '<span class="n2" style="display:block;font-size:11px;color:var(--ink-3)">' +
                 esc(extra) + "</span>" : "") +
        '</span><span style="font-variant-numeric:tabular-nums">' + Math.round(v[0]) + '</span>' +
        '<button class="x" type="button" data-rm="' + i + '" aria-label="Remove">×</button></div>';
    }).join("");
    el.querySelectorAll("[data-rm]").forEach(function(b){
      b.onclick = function(){
        todayLog().splice(+b.getAttribute("data-rm"), 1);
        save(); tally(); renderDeck(0); renderDeck(1); openLog();
      };
    });
  }
  var sr = document.getElementById("swipeRow");
  sr.innerHTML = '<span>' + esc(swipeLine(myBudget())) + '</span>' +
    '<button class="btn ghost" type="button" id="swipeLess" aria-label="Take back a swipe">−</button>' +
    '<button class="btn ghost" type="button" id="swipeMore" aria-label="Used a swipe">+ swipe</button>';
  document.getElementById("swipeMore").onclick = function(){ useSwipe(me(), Date.now()); save(); tally(); renderDeck(0); renderDeck(1); openLog(); };
  document.getElementById("swipeLess").onclick = function(){
    (me().swipes || []).pop(); save(); tally(); renderDeck(0); renderDeck(1); openLog();
  };
  document.getElementById("logNut").innerHTML = nutTable(sumVecs(log));
  logSheet.hidden = false;
}
document.getElementById("logClose").onclick = function(){ disarmClear(); logSheet.hidden = true; };
swipeToClose(logSheet, function(){ disarmClear(); logSheet.hidden = true; });
// clearing wipes the whole day, so the first tap only asks
var clearArm = null, clearBtn = document.getElementById("logClear");
function disarmClear(){
  clearTimeout(clearArm); clearArm = null;
  clearBtn.textContent = "Clear day"; clearBtn.className = "btn ghost";
}
clearBtn.onclick = function(){
  var n = todayLog().length;
  if (!n) { logSheet.hidden = true; return; }
  if (!clearArm) {
    clearBtn.textContent = "Sure? Clear all " + n + " item" + (n === 1 ? "" : "s");
    clearBtn.className = "btn danger";
    clearArm = setTimeout(disarmClear, 4000);
    return;
  }
  disarmClear();
  me().log[dayKey()] = [];
  save(); tally(); openLog();
};
logSheet.onclick = function(ev){ if (ev.target === logSheet) { disarmClear(); logSheet.hidden = true; } };
document.getElementById("total").onclick = openLog;
// logging food spends the meal's swipe; a Premier plan's second swipe is asked about
var askTimer = null;
function swipeForMeal(){
  var now = Date.now();
  if (logMealSwipe(me(), now) !== "ask") return;
  var m = mealAt(now);
  document.getElementById("swipeAskTxt").textContent =
    "You already swiped for " + (m === "Late" ? "late night" : m.toLowerCase()) + ". Was this a second swipe?";
  var el = document.getElementById("swipeAsk");
  el.hidden = false;
  clearTimeout(askTimer);
  askTimer = setTimeout(function(){ el.hidden = true; }, 15000);
}
document.getElementById("askSame").onclick = function(){ document.getElementById("swipeAsk").hidden = true; };
document.getElementById("askNew").onclick = function(){
  useSwipe(me(), Date.now()); save(); tally(); renderDeck(0); renderDeck(1);
  document.getElementById("swipeAsk").hidden = true;
};

/* ------------------------------------------------------------------ tally bar */

function tally(){
  var v = sumVecs(todayLog()), goal = me().goal || 2000;
  document.getElementById("tKcal").textContent = Math.round(v[0]).toLocaleString();
  document.getElementById("tGoal").textContent = goal.toLocaleString();
  document.getElementById("tP").textContent = Math.round(get(v, "protein")) + "g";
  document.getElementById("tF").textContent = Math.round(get(v, "fat")) + "g";
  document.getElementById("tC").textContent = Math.round(get(v, "carb")) + "g";
  var arc = 2 * Math.PI * 19;
  document.getElementById("ringFill").setAttribute("stroke-dasharray",
    (Math.min(1, v[0] / goal) * arc).toFixed(1) + " " + arc.toFixed(1));
  renderGaps();
  var n = todayLog().length;
  document.getElementById("tallyLbl").textContent =
    (n ? n + " item" + (n > 1 ? "s" : "") + " today" : "Today") + " · " + swipeLine(myBudget()).replace(" this week", "").replace(" this quarter", "");
}

/* ------------------------------------------------------------------ search */

var qEl = document.getElementById("q"), resEl = document.getElementById("results");
qEl.addEventListener("input", function(){
  var q = qEl.value.trim().toLowerCase();
  if (q.length < 2) { resEl.innerHTML = ""; return; }
  var hits = [], diets = myDiets();
  for (var rid in D.items) {
    var it = D.items[rid];
    if (it.n.toLowerCase().indexOf(q) < 0) continue;
    hits.push([rid, it, blocked(it, diets)]);
    if (hits.length > 60) break;
  }
  hits.sort(function(a, b){ return a[1].n.length - b[1].n.length; });
  resEl.innerHTML = hits.slice(0, 30).map(function(h){
    return '<li><button class="row" data-id="' + h[0] + '">' +
      '<span><span class="nm">' + esc(h[1].n) + (h[1].b ? '<span class="bpill">build</span>' : '') +
      (h[2] ? '<span class="offdiet">off diet</span>' : '') +
      '</span><span class="sub2">' + (h[1].s ? esc(h[1].s) : "choose components") + '</span></span>' +
      '<span class="kc">' + (h[1].v ? Math.round(h[1].v[0]) : "—") + '</span>' +
      '<span class="plus">+</span></button></li>';
  }).join("");
});

/* ------------------------------------------------------------------ profiles */

var setupEl = document.getElementById("setup");
var fName = document.getElementById("fName"), fGoal = document.getElementById("fGoal");
var fDiets = document.getElementById("fDiets"), peopleEl = document.getElementById("people");
var fPlan = document.getElementById("fPlan"), fLeft = document.getElementById("fLeft");
var fEnd = document.getElementById("fEnd"), fMeals = document.getElementById("fMeals");
fPlan.innerHTML = PLANS.map(function(p){ return '<option value="' + p.k + '">' + esc(p.n) + '</option>'; }).join("");
fMeals.innerHTML = WEEKDAYS.map(function(d, i){
  return '<label>' + d + '<input type="number" inputmode="numeric" min="0" max="5" step="1" data-day="' + i + '"></label>';
}).join("");
function paintPlanFields(){
  var plan = PLANS.filter(function(p){ return p.k === fPlan.value; })[0] || PLANS[0];
  document.getElementById("fLeftWrap").hidden = !plan.week && !plan.quarter;
  document.getElementById("fEndWrap").hidden = !plan.quarter;
  document.getElementById("fLeftLbl").textContent =
    plan.week ? "Swipes left this week" : "Swipes left this quarter";
  fLeft.placeholder = plan.week || plan.quarter || "";
}
fPlan.onchange = function(){ fLeft.value = ""; paintPlanFields(); };
function fillPlan(p){
  fPlan.value = (p && p.plan) || "none";
  fEnd.value = (p && p.planEnd) || PLAN_END;
  var m = (p && p.meals) || [3, 3, 3, 3, 3, 3, 3];
  fMeals.querySelectorAll("input").forEach(function(i){ i.value = m[+i.getAttribute("data-day")]; });
  fLeft.value = "";
  if (p && p.plan && p.plan !== "none") {        // what the counter says now, under the profile's own plan
    fLeft.value = budget(p, Date.now()).left;
  }
  paintPlanFields();
}
var editing = null;

function paintDietOptions(name){
  fDiets.innerHTML = "";
  DIETS.forEach(function(d){
    if (d.owner) return;        // applies automatically to its owner, never a checkbox
    var l = document.createElement("label");
    l.innerHTML = '<input type="checkbox" value="' + d.k + '"> ' + d.n;
    fDiets.appendChild(l);
  });
}
var RULES = [
  {k:"scale", n:"Scale nutrient targets to my calories"}
];
var fRules = document.getElementById("fRules");
function paintRuleOptions(name){
  fRules.innerHTML = "";
  RULES.forEach(function(r){
    var l = document.createElement("label");
    l.innerHTML = '<input type="checkbox" value="' + r.k + '"> ' + r.n;
    fRules.appendChild(l);
  });
}

function openSetup(name){
  editing = name || null;
  peopleEl.innerHTML = "";
  Object.keys(people).forEach(function(n){
    var b = document.createElement("button");
    b.type = "button"; b.textContent = n;
    if (n === who) b.className = "on";
    b.onclick = function(){ who = n; save(); afterProfile(); setupEl.hidden = true; };
    peopleEl.appendChild(b);
  });
  var add = document.createElement("button");
  add.type = "button"; add.textContent = "+ new";
  add.onclick = function(){ editing = null; fName.value = ""; fGoal.value = ""; setDiets([]); fillPlan(null); document.getElementById("fOwner").checked = false; };
  peopleEl.appendChild(add);

  var p = editing ? people[editing] : null;
  paintDietOptions(editing);
  paintRuleOptions(editing);
  fName.value = editing || "";
  fGoal.value = p ? p.goal : "";
  setDiets(p ? (p.diets || []) : []);
  setRules(p ? (p.rules || []) : []);
  document.getElementById("fAllMeals").checked = allMeals;
  document.getElementById("fOwnerWrap").hidden = !ownerAccount();   // only on the owner's account
  document.getElementById("fOwner").checked = !!(p && p.owner);
  fillPlan(p);
  disarmDel();
  document.getElementById("setupDel").hidden = !editing;
  document.getElementById("acctLine").textContent = auth ? "Logged in as " + auth.u + ". Saved to your account." : "";
  setupEl.hidden = false;
}
function setDiets(list){
  fDiets.querySelectorAll("input").forEach(function(i){ i.checked = list.indexOf(i.value) >= 0; });
}
function setRules(list){
  fRules.querySelectorAll("input").forEach(function(i){ i.checked = list.indexOf(i.value) >= 0; });
}
fName.addEventListener("input", function(){
  var keepD = [], keepR = [];
  fDiets.querySelectorAll("input").forEach(function(i){ if (i.checked) keepD.push(i.value); });
  fRules.querySelectorAll("input").forEach(function(i){ if (i.checked) keepR.push(i.value); });
  paintDietOptions(fName.value);
  paintRuleOptions(fName.value);
  setDiets(keepD); setRules(keepR);
});

document.getElementById("setupSave").onclick = function(){
  var name = fName.value.trim() || "Me";
  var goal = Math.max(800, Math.min(8000, parseInt(fGoal.value, 10) || 2000));
  var diets = [];
  fDiets.querySelectorAll("input").forEach(function(i){ if (i.checked) diets.push(i.value); });
  var rules = [];
  fRules.querySelectorAll("input").forEach(function(i){ if (i.checked) rules.push(i.value); });
  allMeals = document.getElementById("fAllMeals").checked;
  var old = (editing && people[editing]) || {};
  var meals = [];
  fMeals.querySelectorAll("input").forEach(function(i){
    var n = parseInt(i.value, 10);
    meals[+i.getAttribute("data-day")] = isNaN(n) ? 3 : Math.max(0, Math.min(5, n));
  });
  var rec = {goal: goal, diets: diets, rules: rules, log: old.log || {}, swipes: old.swipes || [], weights: old.weights || {},
             plan: fPlan.value, meals: meals, planEnd: fEnd.value || PLAN_END,
             owner: ownerAccount() ? document.getElementById("fOwner").checked : !!old.owner};
  // the typed count is the truth as of now; blank means count from the plan's full allowance
  var left = parseInt(fLeft.value, 10);
  if (!isNaN(left)) rec.left = {n: Math.max(0, left), at: Date.now()};
  else if (old.plan === rec.plan && old.left) rec.left = old.left;
  if (editing && editing !== name) delete people[editing];
  people[name] = rec;
  who = name;
  save(); afterProfile(); setupEl.hidden = true;
};
// deleting a profile takes its whole history with it, so the first tap only asks
var delArm = null, delBtn = document.getElementById("setupDel");
function disarmDel(){
  clearTimeout(delArm); delArm = null;
  delBtn.textContent = "Delete"; delBtn.className = "btn ghost";
}
delBtn.onclick = function(){
  if (!delArm) {
    delBtn.textContent = "Sure? Delete " + (editing || "this profile");
    delBtn.className = "btn danger";
    delArm = setTimeout(disarmDel, 4000);
    return;
  }
  disarmDel();
  if (editing) delete people[editing];
  who = Object.keys(people)[0] || null;
  save();
  if (!who) openSetup(); else { afterProfile(); setupEl.hidden = true; }
};
document.getElementById("who").onclick = function(){ openSetup(who); };
setupEl.onclick = function(ev){ if (ev.target === setupEl && who) setupEl.hidden = true; };
swipeToClose(setupEl, function(){ setupEl.hidden = true; }, function(){ return !!who; });

function afterProfile(){
  whoLabel();
  renderDeck(0); renderDeck(1); tally();
}
function whoLabel(){
  var b = document.getElementById("who");
  b.textContent = (who ? who + " · " + (me().goal || 3100) : "set up") + (syncErr ? " · not saved" : "");
  b.title = syncErr ? "Not saved to your account: " + syncErr : "";
}

/* ------------------------------------------------------------------ account */

var acctEl = document.getElementById("acct"), aErr = document.getElementById("aErr");
function openAccount(){
  aErr.textContent = "";
  document.getElementById("aPass").value = "";
  setupEl.hidden = true;
  acctEl.hidden = false;
}
function signedIn(o){
  auth = {u: o.u, token: o.token};
  try { localStorage.setItem("bswipe-auth", JSON.stringify(auth)); } catch (e) {}
  acctEl.hidden = true;
}
function afterSignIn(){ if (!who) openSetup(); else afterProfile(); }
document.getElementById("aSignup").onclick = function(){
  var u = document.getElementById("aUser").value, p = document.getElementById("aPass").value;
  aErr.textContent = "";
  // whatever is already on this device becomes the new account's data
  api("POST", "/signup", {u: u, p: p, data: Object.keys(people).length ? state() : null})
    .then(function(o){ signedIn(o); afterSignIn(); }, function(e){ aErr.textContent = e.message; });
};
document.getElementById("aLogin").onclick = function(){
  var u = document.getElementById("aUser").value, p = document.getElementById("aPass").value;
  aErr.textContent = "";
  api("POST", "/login", {u: u, p: p}).then(function(o){
    signedIn(o);
    // the account wins, but profiles only this device has are kept, not thrown away
    var local = people, localWho = who, added = false;
    if (o.data) {
      applyState(o.data); updated = o.updated;
      Object.keys(local).forEach(function(n){ if (!people[n]) { people[n] = local[n]; added = true; } });
      if (!who && localWho && people[localWho]) who = localWho;
    }
    if (added || !o.data) save(); else store();
    afterSignIn();
  }, function(e){ aErr.textContent = e.message; });
};
document.getElementById("aPass").addEventListener("keydown", function(ev){
  if (ev.key === "Enter") document.getElementById("aLogin").click();
});
document.getElementById("setupOut").onclick = function(){
  clearTimeout(syncTimer);
  // send anything unsaved first; logging out clears this device
  var done = function(){ api("POST", "/logout").catch(function(){}).then(loggedOut); };
  api("PUT", "/data", {data: state(), updated: updated}).then(done, function(e){
    setSync(e.message);
    document.getElementById("acctLine").textContent = "Can't reach your account (" + e.message + "), so logging out now would lose unsaved changes.";
  });
};

/* ------------------------------------------------------------------ weight

   One number a day, kept for good (unlike the food log's fortnight), drawn as a line.  */

var weightSheet = document.getElementById("weightSheet"), wVal = document.getElementById("wVal");
function weights(){ var p = me(); if (!p.weights) p.weights = {}; return p.weights; }
function weightChart(pts){
  var W = 320, H = 150, L = 40, R = 10, T = 10, B = 22;
  var ys = pts.map(function(p){ return p[1]; });
  var lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys);
  var pad = Math.max(1, (hi - lo) * 0.15); lo -= pad; hi += pad;
  var t0 = keyDate(pts[0][0]).getTime(), t1 = keyDate(pts[pts.length - 1][0]).getTime();
  function x(k){ return t1 === t0 ? (L + W - R) / 2 : L + (keyDate(k).getTime() - t0) / (t1 - t0) * (W - L - R); }
  function y(v){ return T + (hi - v) / (hi - lo) * (H - T - B); }
  var line = pts.map(function(p){ return x(p[0]).toFixed(1) + "," + y(p[1]).toFixed(1); }).join(" ");
  var g = "";
  [hi - pad, (hi + lo) / 2, lo + pad].forEach(function(v){
    g += '<line class="grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v) + '" y2="' + y(v) + '"/>' +
         '<text x="' + (L - 5) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + (hi - lo < 8 ? v.toFixed(1) : Math.round(v)) + '</text>';
  });
  function md(k){ return keyDate(k).toLocaleDateString(undefined, {month: "short", day: "numeric"}); }
  return '<svg class="wchart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Weight over time">' + g +
    (pts.length > 1 ? '<polygon class="ar" points="' + x(pts[0][0]) + ',' + (H - B) + ' ' + line + ' ' +
      x(pts[pts.length - 1][0]) + ',' + (H - B) + '"/><polyline class="ln" points="' + line + '"/>' : '') +
    pts.map(function(p, i){
      return '<circle class="dt' + (i === pts.length - 1 ? ' last' : '') + '" r="' + (i === pts.length - 1 ? 4.5 : 3) +
             '" cx="' + x(p[0]) + '" cy="' + y(p[1]) + '"><title>' + md(p[0]) + ': ' + p[1] + ' lb</title></circle>';
    }).join("") +
    '<text x="' + L + '" y="' + (H - 5) + '">' + md(pts[0][0]) + '</text>' +
    '<text x="' + (W - R) + '" y="' + (H - 5) + '" text-anchor="end">' + md(pts[pts.length - 1][0]) + '</text></svg>';
}
function renderWeight(){
  var w = weights(), keys = Object.keys(w).sort(), out = document.getElementById("wOut");
  wVal.value = w[dayKey()] || "";
  if (!keys.length) { out.innerHTML = '<p class="empty">No weigh-ins yet. Log one and the graph starts.</p>'; return; }
  var pts = keys.map(function(k){ return [k, w[k]]; });
  var last = pts[pts.length - 1][1], first = pts[0][1];
  var wk = pts.filter(function(p){ return p[0] >= addDays(dayKey(), -7); });
  function diff(a){ var d = Math.round((last - a) * 10) / 10; return (d > 0 ? "+" : "") + d + " lb"; }
  out.innerHTML = '<div class="wstat"><div><b>' + last + '</b>latest</div>' +
    (wk.length > 1 ? '<div><b>' + diff(wk[0][1]) + '</b>this week</div>' : '') +
    (pts.length > 1 ? '<div><b>' + diff(first) + '</b>since ' +
      keyDate(pts[0][0]).toLocaleDateString(undefined, {month: "short", day: "numeric"}) + '</div>' : '') + '</div>' +
    weightChart(pts) +
    pts.slice(-5).reverse().map(function(p){
      return '<div class="logrow"><span>' + keyDate(p[0]).toLocaleDateString(undefined,
        {weekday: "short", month: "short", day: "numeric"}) + '</span><span style="font-variant-numeric:tabular-nums">' +
        p[1] + ' lb</span><button class="x" type="button" data-wrm="' + p[0] + '" aria-label="Remove">×</button></div>';
    }).join("");
  out.querySelectorAll("[data-wrm]").forEach(function(b){
    b.onclick = function(){ delete weights()[b.getAttribute("data-wrm")]; save(); renderWeight(); };
  });
}
document.getElementById("weightBtn").onclick = function(){
  if (!who) { openSetup(); return; }
  renderWeight(); weightSheet.hidden = false;
};
document.getElementById("wSave").onclick = function(){
  var v = parseFloat(wVal.value);
  if (!(v >= 50 && v <= 700)) { wVal.focus(); return; }
  weights()[dayKey()] = Math.round(v * 10) / 10;
  save(); renderWeight();
};
document.getElementById("wClose").onclick = function(){ weightSheet.hidden = true; };
swipeToClose(weightSheet, function(){ weightSheet.hidden = true; });
weightSheet.onclick = function(ev){ if (ev.target === weightSheet) weightSheet.hidden = true; };

/* ------------------------------------------------------------------ add to home screen

   Only in a browser tab on a phone: once it is on the home screen it opens standalone and
   this never shows. Dismissing it is remembered on the device.                          */

var installEvt = null;
window.addEventListener("beforeinstallprompt", function(e){ e.preventDefault(); installEvt = e; renderA2hs(); });
function renderA2hs(){
  var el = document.getElementById("a2hs");
  var standalone = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  var dismissed = false;
  try { dismissed = localStorage.getItem("bruinswipe-a2hs") === "no"; } catch (e) {}
  var ua = navigator.userAgent, ios = /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  if (standalone || dismissed || !(ios || /android/i.test(ua))) { el.hidden = true; return; }
  var share = '<svg viewBox="0 0 24 24"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';
  var plus = '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';
  var steps = ios
    ? '<li>Tap Share ' + share + ' (bottom bar in Safari, or next to the address bar)</li>' +
      '<li>Scroll down, tap <b>Add to Home Screen</b> ' + plus + '</li><li>Tap <b>Add</b></li>'
    : installEvt ? '<li>Tap <b>Install</b> below</li>'
    : '<li>Tap the <b>&#8942;</b> menu (top right)</li><li>Tap <b>Add to Home screen</b> or <b>Install app</b></li>';
  el.innerHTML = '<h3>Put it on your home screen</h3><ol>' + steps + '</ol>' +
    '<div class="acts"><button class="btn ghost" type="button" id="a2hsNo">Got it</button>' +
    (installEvt ? '<button class="btn" type="button" id="a2hsGo">Install</button>' : '') + '</div>';
  el.hidden = false;
  document.getElementById("a2hsNo").onclick = function(){
    try { localStorage.setItem("bruinswipe-a2hs", "no"); } catch (e) {}
    el.hidden = true;
  };
  var go = document.getElementById("a2hsGo");
  if (go) go.onclick = function(){ installEvt.prompt(); installEvt = null; el.hidden = true; };
}
renderA2hs();

/* ------------------------------------------------------------------ deck swipe */

function setDeck(i){ deckIdx = i; syncDeckBar(); window.scrollTo({top: 0}); }
function syncDeckBar(){
  document.getElementById("deck0").setAttribute("aria-selected", deckIdx === 0 ? "true" : "false");
  document.getElementById("deck1").setAttribute("aria-selected", deckIdx === 1 ? "true" : "false");
  document.getElementById("pane0").classList.toggle("off", deckIdx !== 0);
  document.getElementById("pane1").classList.toggle("off", deckIdx !== 1);
}
document.getElementById("deck0").onclick = function(){ setDeck(0); };
document.getElementById("deck1").onclick = function(){ setDeck(1); };

/* clicks on any item row, wherever it is */
document.addEventListener("click", function(ev){
  var b = ev.target.closest && ev.target.closest(".row[data-id]");
  if (b) openItem(b.getAttribute("data-id"));
});

/* the log is day-scoped, so a tab left open overnight has to notice the rollover */
var lastDay = dayKey();
setInterval(function(){
  if (dayKey() !== lastDay) { lastDay = dayKey(); tally(); }
}, 60000);

/* ------------------------------------------------------------------ boot */

fetch("build.json", {cache: "no-store"})
  .then(function(r){ return r.ok ? r.json() : null; })
  .then(function(b){
    if (b && b.build && b.build !== BUILD && !sessionStorage.getItem("reloaded-" + b.build)) {
      try { sessionStorage.setItem("reloaded-" + b.build, "1"); } catch (e) {}
      location.reload();
      throw new Error("reloading for " + b.build);
    }
  })
  .catch(function(){})
  .then(function(){ return fetch("data/foods.json", {cache: "no-cache"}); }).then(function(r){   // revalidate: the nightly job replaces it
  if (!r.ok) throw new Error("foods.json " + r.status);
  return r.json();
}).then(function(db){
  D = db;
  NUT = D.nutrients;
  MEASURED = D.measured;
  decks[0] = D.venues.filter(function(v){ return v.kind === "ayce"; });
  decks[1] = D.venues.filter(function(v){ return v.kind !== "ayce" && outTonight(v); });
  load();
  syncDeckBar();
  if (!auth) openAccount();
  else { if (!who) openSetup(); else afterProfile(); pull(); }
  renderDeck(0); renderDeck(1); tally();
}).catch(function(e){
  document.querySelector(".deck").innerHTML =
    '<p class="empty">Could not load the food data (' + esc(e.message) +
    '). If you opened this file directly, serve the folder instead: ' +
    '<code>python3 -m http.server</code></p>';
});
