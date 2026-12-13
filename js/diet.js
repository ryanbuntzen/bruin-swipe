"use strict";
// Diets: what a person can eat, and what they leave on the tray. Pure: every function
// takes the person's diet keys, so nothing here reads the profile or the account.

var OWNER_DIETS = ["animalfruit"];

var DIETS = [
  {k:"vegetarian", n:"Vegetarian", bad:/\b(beef|steak|pork|bacon|ham|sausage|chicken|turkey|lamb|fish|salmon|tuna|shrimp|anchov|gelatin|carnitas|katsu|gyudon|riblet|brisket|pastrami|prosciutto|pepperoni|meatball)\b/i},
  {k:"nopork",     n:"No pork", bad:/\b(pork|bacon|ham|prosciutto|pancetta|carnitas|chorizo|pepperoni|sausage|riblet|al pastor|lard)\b/i},
  {k:"noredmeat",  n:"No red meat", bad:/\b(beef|steak|lamb|pork|bacon|ham|brisket|tri.?tip|sirloin|veal|carnitas|gyudon|riblet|pastrami|meatball)\b/i},
  {k:"nodairy",    n:"No dairy", tags:["dairy"], bad:/\b(milk|cheese|butter|cream|yogurt|yoghurt|queso|ghee|custard|gelato)\b/i},
  // UCLA tags every item with its allergens and with vegan/halal, so these read the tags;
  // `need` is a tag an item must carry, `unless` a tag that lets a `bad` name through
  {k:"vegan",      n:"Vegan", need:"vegan"},
  {k:"pescatarian",n:"Pescatarian", bad:/\b(beef|steak|pork|bacon|ham|sausage|chicken|turkey|lamb|carnitas|katsu|gyudon|riblet|brisket|pastrami|prosciutto|pepperoni|meatball|chorizo|burger|tri.?tip|carne|barbacoa|pastor|gelatin)\b/i},
  {k:"halal",      n:"Halal", tags:["alcohol"], unless:"halal",
   bad:/\b(beef|steak|pork|bacon|ham|sausage|chicken|turkey|lamb|carnitas|katsu|gyudon|riblet|brisket|pastrami|prosciutto|pepperoni|meatball|chorizo|burger|tri.?tip|carne|barbacoa|pastor|gelatin|lard)\b/i},
  {k:"nobeef",     n:"No beef", bad:/\b(beef|steak|brisket|tri.?tip|sirloin|burger|pastrami|carne asada|barbacoa|gyudon|meatball)\b/i},
  {k:"glutenfree", n:"Gluten-free", tags:["gluten","wheat"]},
  {k:"nonuts",     n:"No nuts", tags:["tree-nuts","peanut"]},
  {k:"noshellfish",n:"No shellfish", tags:["crustacean-shellfish"], bad:/\b(shrimp|prawn|crab|lobster|crawfish|scallop|clam|mussel|oyster)\b/i},
  {k:"nofish",     n:"No fish", tags:["fish"], bad:/\b(fish|salmon|tuna|cod|tilapia|halibut|anchov|sardine|bonito|pollock)\b/i},
  {k:"noegg",      n:"No eggs", tags:["eggs"], bad:/\b(eggs?|omelet|omelette|frittata|quiche)\b/i},
  {k:"nosoy",      n:"No soy", tags:["soy"]},
  {k:"nosesame",   n:"No sesame", tags:["sesame"]},
  // Defined by what is in rather than what is out, so this one is an allowlist: meat,
  // eggs, dairy, fruit, carrots, rice and potatoes, and nothing else. `deny` wins
  // over `allow`, which is how a vegetable dish that happens to name a meat -- chicken
  // tortilla soup -- still gets filtered out. A dish that names a meat skips `deny`
  // and answers only to `fused`: the broccoli, the bun and the sauce come off the tray,
  // the pasta, the soup and the pizza crust do not.
  {k:"animalfruit", n:"Meat, eggs, dairy, fruit",
   meat:/\b(egg|eggs|omelet|omelette|beef|steak|tri.?tip|sirloin|brisket|burger|cheeseburger|hamburger|patty|meatball|lamb|pork|bacon|ham|sausage|carnitas|chorizo|riblet|pastrami|prosciutto|gyudon|carne|barbacoa|pastor|chicken|turkey|fish|salmon|tuna|shrimp|cod|tilapia|halibut|katsu|calamari|squid|cheesesteak)\b/i,
   fused:/(pasta|noodle|ramen|spaghetti|penne|lasagna|macaroni|mac (and|&)|fettuccine|linguine|rigatoni|ravioli|gnocchi|orzo|udon|soba|ziti|lo mein|chow mein|pizza|calzone|flatbread|stromboli|soup|chowder|bisque|stew|chili\b|gumbo|pot pie|casserole|dumpling|potsticker|gyoza|wonton|empanada|egg ?roll|spring roll|lumpia|samosa|nachos|chilaquiles|enchilada|tamale|pho\b|sinigang|quiche|frittata|vegan|vegetarian|meatless|plant|beyond|impossible|unreal|veggie|tofu|seitan|tempeh|\bbeans?\b|lentil|chickpea|")/i,   // "Salmon" in quotes is the imitation
   allow:/\b(egg|eggs|omelet|omelette|beef|steak|tri.?tip|sirloin|brisket|burger|cheeseburger|hamburger|patty|meatball|lamb|pork|bacon|ham|sausage|carnitas|chorizo|riblet|pastrami|prosciutto|gyudon|carne|barbacoa|pastor|chicken|turkey|fish|salmon|tuna|shrimp|cod|tilapia|halibut|katsu|milk|cheese|yogurt|yoghurt|cottage|butter|cream|fruit|apple|banana|orange|grape|melon|cantaloupe|watermelon|pineapple|mango|kiwi|berry|berries|strawberr\w*|blueberr\w*|raspberr\w*|blackberr\w*|peach|pear|plum|cherry|papaya|guava|carrot|rice|sweet potato|yam|honey|sourdough|coconut|smoothie|calamari|squid|potato|potatoes|hash ?browns?|tater tots?|fries)\b/i,
   // one exception to "no veg": cooked greens, for vitamin K and fiber -- plain, not a salad,
   // a pesto or a pasta, and not the salad bar's raw spinach
   greens:/^(?=.*\b(roasted|sauteed|sautéed|steamed|wilted|braised|garlicky|stir.?fried|charred|blanched)\b)(?!.*\b(salad|pesto|dip|pasta|spaghetti|quinoa|pilaf|tofu|cheese|cream|gratin|bake|tortellini|rotini)\b).*\b(brussels|broccoli|broccolini|kale|collards?|chard|spinach|bok choy|mustard greens)\b/i,
   owner:true,
   deny:/(broccoli|kale|spinach|cauliflower|brussels|asparagus|zucchini|eggplant|mushroom|arugula|chard|collard|cabbage|celery|cucumber|lettuce|tomato|avocado|olive|quinoa|lentil|chickpea|garbanzo|hummus|tofu|seitan|tempeh|\bbeans?\b|\bpeas?\b|\bcorn\b|pasta|noodle|ramen|spaghetti|penne|lasagna|macaroni|fettuccine|linguine|rigatoni|ravioli|gnocchi|orzo|udon|soba|bread|bagel|\bbun\b|toast|muffin|cookie|cake|pie\b|brownie|blondie|donut|doughnut|pastry|croissant|danish|fritter|scone|tart|cobbler|crisp\b|pudding|eclair|waffle|pancake|crepe|\boat|granola|cereal|pizza|calzone|stromboli|sandwich|panini|\bsub\b|wrap|burrito|quesadilla|soup|chowder|bisque|stew|curry|chili|pilaf|couscous|farro|barley|bulgur|dressing|vinaigrette|boba|vegan|vegetarian|beyond|impossible|chips|cupcake|frosting|churro|flan|turnover|fudge|veggie|plant|strudel|parfait|compote|jam|syrup|sorbet|gelato|mousse|almond|peanut|cashew|walnut|pecan|pistachio|hazelnut|macadamia|tahini|sesame|nutella|gianduja|praline|marzipan|granola|seed|sunflower|pumpkin seed|chia|flax|hemp|dressing|aioli|pesto|salsa|chutney|relish|marinade|glaze|gravy|broth|stock|puree|sauce|mochi|cacao|dulce|caramel|ice cream|soft serve|pearl|popping|crouton|cracker|pretzel|ziti|dumpling|nachos|pita|pho\b|sinigang|spanakopita|chilaquiles|cream of wheat|wheat berr|special k|speical k|boba|spritzer|horchata|latte|mocha|frappe|shake|soy)/i}];
var DIET_BY_KEY = {};
DIETS.forEach(function(d){ DIET_BY_KEY[d.k] = d; });

/* ------------------------------------------------------------------ diet filter

   A person's diets are a list of keys. The owner diets are never ticked: they apply to the
   owner's profile on their own and stay invisible to everyone else.                     */

function activeDiets(p, owner){
  var keys = (p.diets || []).filter(function(k){
    return !DIET_BY_KEY[k] || !DIET_BY_KEY[k].owner;
  });
  return owner ? keys.concat(OWNER_DIETS) : keys;
}

// sourdough is the one bread the allowlist diet takes
var SOURDOUGH = /sourdough( bread| toast| roll)?/ig;

function blocked(it, keys){
  if (!keys.length) return false;
  var hay = it.n + " " + (it.a || []).join(" ");
  for (var i = 0; i < DIETS.length; i++) {
    var diet = DIETS[i];
    if (keys.indexOf(diet.k) < 0) continue;
    if (diet.allow) {
      var n = it.n.replace(SOURDOUGH, "sourdough")
                  .replace(/\begg.?free\b/ig, "");                              // "egg-free mayo" is no egg
      if (diet.meat.test(n)) { if (diet.fused.test(n)) return true; continue; }
      if (diet.greens && diet.greens.test(n)) continue;
      if (diet.deny.test(n)) return true;               // deny beats allow
      if (!diet.allow.test(n)) return true;             // anything unnamed is out
      continue;
    }
    var t = it.t || [];
    if (diet.k === "vegetarian" && (t.indexOf("vegan") >= 0 || t.indexOf("vegetarian") >= 0)) continue;
    if (diet.tags && diet.tags.some(function(x){ return t.indexOf(x) >= 0; })) return true;
    // a build is checked part by part; the hand-added fruit carries no UCLA tags
    if (diet.need && !it.b && t.indexOf(diet.need) < 0 && !/^(banana|apple)$/i.test(it.n)) return true;
    if (diet.unless && t.indexOf(diet.unless) >= 0) continue;
    if (diet.bad && diet.bad.test(hay)) return true;
  }
  return false;
}

// What stays on the tray: the allowlist diet takes the bun, the bread and the veg off a
// meat dish (UCLA's `rm` list for the item), unless the bread is sourdough.
function leftOnTray(it, keys){
  if (keys.indexOf("animalfruit") < 0 || /sourdough/i.test(it.n)) return [];
  return (it.rm || []).slice();
}
