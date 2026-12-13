"use strict";
// Swipes: the meal plan ledger. Every function takes the profile and the moment, so the
// count for any profile at any time is one call, with no clock or page behind it.

/* ------------------------------------------------------------------ meal plan

   Regular plans give n swipes a week and lose what is left when the week ends; Premier
   plans and the off-campus Bruin Meal Plan are one pot for the quarter. Counts are UCLA's
   Fall 2026 numbers (ask.housing.ucla.edu); other quarters differ, so "swipes left" is
   typed in at setup and counted down from there.                                       */

var PLANS = [
  {k:"none", n:"No meal plan"},
  {k:"19P", n:"19 Premier", quarter:215}, {k:"19R", n:"19 Regular", week:19},
  {k:"14P", n:"14 Premier", quarter:158}, {k:"14R", n:"14 Regular", week:14},
  {k:"11P", n:"11 Premier", quarter:128}, {k:"11R", n:"11 Regular", week:11},
  {k:"BMP", n:"Bruin Meal Plan (off campus)", quarter:84}
];
var PLAN_END = "2026-12-11";   // Fall 2026's last contracted meal; editable per profile

function planOf(p){
  var k = p.plan || "none";
  return PLANS.filter(function(x){ return x.k === k; })[0] || PLANS[0];
}
function mealsOn(p, k){
  var m = p.meals;
  return m && m[weekdayOf(k)] != null ? m[weekdayOf(k)] : 3;
}
function swipesOn(p, k){
  return (p.swipes || []).filter(function(t){ return dayKey(t) === k; }).length;
}
// Swipes left in the current week (Regular) or quarter (Premier), and how many of them
// today can have. If the plan's meals-a-day would overspend what is left, today gets its
// fair share of the remainder instead -- 4 left over two 3-meal days is 2 a day.
// Known limit: the weekly reset is assumed to be Monday 5am; UCLA does not publish the day.
function budget(p, now){
  var plan = planOf(p), today = dayKey(now);
  var used = swipesOn(p, today), L = Math.max(0, mealsOn(p, today) - used);
  var out = {plan: plan, used: used, planned: mealsOn(p, today), today: L, left: null};
  if (!plan.week && !plan.quarter) return out;
  var start = plan.week ? addDays(today, -weekdayOf(today)) : null;
  var end = plan.week ? addDays(start, 6) : (p.planEnd || PLAN_END);
  var s = p.swipes || [], a = p.left, left;
  if (a && (!start || dayKey(a.at) >= start))
    left = a.n - s.filter(function(t){ return t > a.at; }).length;
  else
    left = (plan.week || plan.quarter) - s.filter(function(t){ return !start || dayKey(t) >= start; }).length;
  left = Math.max(0, left);
  var F = 0;
  for (var k = addDays(today, 1); k <= end; k = addDays(k, 1)) F += mealsOn(p, k);
  out.left = left;
  out.today = left >= L + F ? L : Math.min(L, Math.round(left * L / Math.max(1, L + F)));
  return out;
}
function useSwipe(p, now){
  p.swipes = (p.swipes || []).filter(function(t){ return now - t < 130 * 864e5; });
  p.swipes.push(now);
}
// Logging food is a swipe used, once per meal period: "new" when it took a swipe. Regular
// plans allow one entry a period, so that is the end of it ("same"); a Premier plan can
// swipe twice, so food well after the last log of an already-swiped meal is "ask".
function logMealSwipe(p, now){
  var k = dayKey(now), m = mealAt(now);
  var had = (p.swipes || []).some(function(t){ return dayKey(t) === k && mealAt(t) === m; });
  var last = p.lastLog || 0;
  p.lastLog = now;
  if (!had) { useSwipe(p, now); return "new"; }
  if (!planOf(p).quarter || now - last < 20 * 60000) return "same";   // same sitting
  return "ask";
}
function swipeLine(b){
  if (b.left == null) return b.today + " meal" + (b.today === 1 ? "" : "s") + " left today";
  return b.left + " swipe" + (b.left === 1 ? "" : "s") + " left this " +
         (b.plan.week ? "week" : "quarter") + " · " + b.today + " for today";
}
