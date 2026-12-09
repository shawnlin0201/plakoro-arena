// Works out what a dice set costs to actually own: which physical parts it needs, what's still
// missing after your existing collection, and the cheapest combination of retail products that
// covers the gap.
//
// The builder lets you assemble any die you like, which quietly assumes you have the parts.
// A player deciding whether to buy another box has the opposite problem — they know what they
// want and need to know what it costs. That's what this answers.
import { FACE_KEYS, CONVEX_TYPES, CONCAVE_TYPES } from './diceParts'
import { buyStep, isReleased, productParts } from '../data/productParts'

export const PART_KINDS = { convex: 'convex', concave: 'concave', single: 'single', dual: 'dual' }

// A dual chip is one physical piece printed with two types, and 火+火 is as real a piece as
// 火+雷 — so the pair is the identity, order-independent.
export function dualKey(a, b) {
  return [a, b].sort().join('+')
}

// Parts needed to build `dice` from nothing. Counts pieces, not faces: two dice that both want
// a 火 convex half need two halves, even though it's "the same" face.
export function requiredParts(dice) {
  const need = emptyParts()
  const bump = (kind, key) => { need[kind][key] = (need[kind][key] || 0) + 1 }
  dice.forEach(die => {
    // Two different things both land in the wildcard counters, and they mean the same thing to
    // a shopper. A dead face can never show a useful type, so which type is printed on it is
    // irrelevant — pinning it to a specific one sends the player shopping for a part they don't
    // need (for three pure-fire dice that was two extra boxes of nothing). A face the player
    // marked "?" hasn't been decided yet, so anything that fits the socket will do.
    if (die.deadFace === 'convex' || die.convexAny) { need.convexAny += 1 }
    else if (die.convexType) bump('convex', die.convexType)
    if (die.deadFace === 'concave' || die.concaveAny) { need.concaveAny += 1 }
    else if (die.concaveType) bump('concave', die.concaveType)
    ;(die.singleSlots || []).forEach(s => {
      if (!s) return
      if (s.any) need.singleAny += 1
      else if (s.type) bump('single', s.type)
    })
    ;(die.dualSlots || []).forEach(s => {
      if (!s) return
      if (s.any) need.dualAny += 1
      else if (s.types && s.types[0] && s.types[1]) bump('dual', dualKey(s.types[0], s.types[1]))
    })
  })
  return need
}

// Sum of every count in a `{convex,concave,single,dual}` shape — the piece count, for headline
// figures like "this set is 24 pieces".
const GROUPS = ['convex', 'concave', 'single', 'dual']

// Each named pool has a wildcard counter beside it: pieces where only the socket is decided.
// Kept as a table rather than spelled out at each site, because the rule is identical for all
// four and the two that existed first were already duplicated three times between them.
const WILDCARD_OF = { convex: 'convexAny', concave: 'concaveAny', single: 'singleAny', dual: 'dualAny' }
const WILDCARDS = GROUPS.map(pool => ({ pool, any: WILDCARD_OF[pool] }))

export const ANY_KEYS = WILDCARDS.map(w => w.any)

function emptyParts() {
  return { convex: {}, concave: {}, single: {}, dual: {}, convexAny: 0, concaveAny: 0, singleAny: 0, dualAny: 0 }
}

export function totalPieces(parts) {
  const specific = GROUPS.reduce(
    (sum, k) => sum + Object.values(parts[k] || {}).reduce((a, b) => a + b, 0), 0)
  return specific + ANY_KEYS.reduce((sum, k) => sum + (parts[k] || 0), 0)
}

// What `need` still lacks once `owned` is applied. Both are the same shape; a part you own more
// of than you need simply doesn't appear in the result.
export function shortfall(need, owned) {
  const out = emptyParts()
  GROUPS.forEach(kind => {
    Object.entries(need[kind] || {}).forEach(([key, n]) => {
      const have = (owned && owned[kind] && owned[kind][key]) || 0
      if (n > have) out[kind][key] = n - have
    })
  })
  // Pieces owned beyond what the named requirements used still sit in the box, and a wildcard
  // will take any of them — so they're counted against it before anything is bought.
  WILDCARDS.forEach(({ pool, any }) => {
    const ownedTotal = Object.values((owned && owned[pool]) || {}).reduce((a, b) => a + b, 0)
    const usedByNamed = Object.entries(need[pool] || {}).reduce(
      (sum, [key, n]) => sum + Math.min(n, ((owned && owned[pool] && owned[pool][key]) || 0)), 0)
    out[any] = Math.max(0, (need[any] || 0) - Math.max(0, ownedTotal - usedByNamed))
  })
  return out
}

function partsOf(product) {
  return { convex: product.convex, concave: product.concave, single: product.single, dual: product.dual }
}

// How many of `gap` a single copy of this product covers. Used to rank candidates: a box that
// supplies nothing you're short of is never worth buying, however cheap.
function poolTotal(group) {
  return Object.values(group || {}).reduce((a, b) => a + b, 0)
}

function coverage(gap, product, times = 1) {
  const p = partsOf(product)
  let covered = 0
  GROUPS.forEach(kind => {
    Object.entries(gap[kind] || {}).forEach(([key, n]) => {
      covered += Math.min(n, ((p[kind] && p[kind][key]) || 0) * times)
    })
  })
  // Any piece from the right pool satisfies a wildcard, so the whole pool counts — minus what
  // this box was already credited for against a named requirement.
  WILDCARDS.forEach(({ pool, any }) => {
    const wildcard = gap[any] || 0
    if (wildcard <= 0) return
    const namedUse = Object.entries(gap[pool] || {}).reduce(
      (sum, [key, n]) => sum + Math.min(n, ((p[pool] && p[pool][key]) || 0) * times), 0)
    covered += Math.min(wildcard, Math.max(0, poolTotal(p[pool]) * times - namedUse))
  })
  return covered
}

function subtract(gap, product, times = 1) {
  const p = partsOf(product)
  const out = emptyParts()
  GROUPS.forEach(kind => {
    Object.entries(gap[kind] || {}).forEach(([key, n]) => {
      const left = n - ((p[kind] && p[kind][key]) || 0) * times
      if (left > 0) out[kind][key] = left
    })
  })
  WILDCARDS.forEach(({ pool, any }) => {
    const namedUse = Object.entries(gap[pool] || {}).reduce(
      (sum, [key, n]) => sum + Math.min(n, ((p[pool] && p[pool][key]) || 0) * times), 0)
    const spare = Math.max(0, poolTotal(p[pool]) * times - namedUse)
    out[any] = Math.max(0, (gap[any] || 0) - spare)
  })
  return out
}

// Buys whatever closes the most of the gap per yen, repeatedly. Fast, and always finds an answer
// if one exists, but not necessarily the cheapest — a box that covers more pieces now can leave a
// worse remainder than a box that covers fewer.
function greedyPlan(gap, usable, maxBoxes) {
  const picks = new Map()
  let left = gap
  let count = 0
  let cost = 0

  while (totalPieces(left) > 0 && count < maxBoxes) {
    let best = null
    usable.forEach(p => {
      // Priced and counted a whole purchase unit at a time — an expedition box you can only buy
      // two of is two boxes of parts for two boxes of money, however little of it you needed.
      const step = buyStep(p)
      const cov = coverage(left, p, step)
      if (cov === 0) return
      const spend = p.jpy * step
      const perYen = cov / spend
      if (!best || perYen > best.perYen || (perYen === best.perYen && spend < best.spend)) {
        best = { product: p, perYen, cov, step, spend }
      }
    })
    // Nothing on sale supplies what's left — the remainder is genuinely unobtainable, not
    // merely hard to find, and saying so is more useful than looping until maxBoxes.
    if (!best) break
    picks.set(best.product.key, (picks.get(best.product.key) || 0) + best.step)
    count += best.step
    cost += best.spend
    left = subtract(left, best.product, best.step)
  }
  return { picks, count, cost, left }
}

// Cheapest combination that covers `gap`, searched exhaustively, with the shortest list winning
// ties — so two equally-priced answers resolve to the one that's fewer trips to the shop.
//
// Set cover is NP-hard in general, but this instance is tiny — 16 products, answers of a handful
// of boxes — so an exact search is both affordable and worth it. Branch and bound with the greedy
// result as the opening upper bound; products are only ever added in catalogue order, so each
// combination is reached once rather than once per permutation.
// How lopsided a plan is: the most copies of any one product. Buying three of the same box and
// buying one each of three is the same spend and the same trip, but a player collecting figures
// wants the second — so when asked to spread, this is what gets minimised.
function maxCopies(picks) {
  let m = 0
  picks.forEach(n => { if (n > m) m = n })
  return m
}

function exactPlan(gap, usable, { costCeiling, maxBoxes, preferVariety = false }) {
  let bestCost = costCeiling
  let bestBoxes = Infinity
  let bestSpread = Infinity
  // 「分散」要的是種類越多越好，預設要的是越少越好，所以起點不一樣。
  let bestDistinct = preferVariety ? 0 : Infinity
  let bestPicks = null
  let nodes = 0
  const NODE_BUDGET = 200000

  // Cost is never traded away: neither tiebreak below ever picks a dearer answer, so no option
  // can quietly make the trip more expensive.
  //
  // By default, equally-priced answers are settled by the fewest *different* products. Three
  // Charmander sets and two Charmanders plus a Bulbasaur cost the same and fill the same gap,
  // but only one of them reads as an answer to "I'm building fire dice" — and it is also one
  // product to hunt down instead of two, with spare parts in the colour being built rather than
  // a colour that will never be used. Without this the search simply kept whichever it reached
  // first, which is catalogue order, which is nothing to do with the player.
  //
  // Ticking "spread" asks for the opposite — fewest repeats, then most distinct — because a
  // player collecting the figures would rather have three different boxes than three of one.
  const better = (cost, depth, spread, distinct) => {
    if (cost !== bestCost) return cost < bestCost
    if (!preferVariety) {
      if (depth !== bestBoxes) return depth < bestBoxes
      return distinct < bestDistinct
    }
    if (spread !== bestSpread) return spread < bestSpread
    if (distinct !== bestDistinct) return distinct > bestDistinct
    return depth < bestBoxes
  }

  const search = (startIdx, left, picks, cost, depth) => {
    if (nodes++ > NODE_BUDGET) return false
    if (totalPieces(left) === 0) {
      const spread = maxCopies(picks)
      if (better(cost, depth, spread, picks.size)) {
        bestCost = cost; bestBoxes = depth; bestSpread = spread
        bestDistinct = picks.size; bestPicks = new Map(picks)
      }
      return true
    }
    if (depth >= maxBoxes) return true
    for (let i = startIdx; i < usable.length; i++) {
      const p = usable[i]
      const step = buyStep(p)
      const spend = p.jpy * step
      // The cheapest unit left still can't undercut the best answer found. With variety on, an
      // equal-cost answer may still be better, so equal cost has to stay in the search.
      if (cost + spend > bestCost) continue
      if (coverage(left, p, step) === 0) continue
      picks.set(p.key, (picks.get(p.key) || 0) + step)
      const ok = search(i, subtract(left, p, step), picks, cost + spend, depth + step)
      const back = picks.get(p.key) - step
      if (back === 0) picks.delete(p.key); else picks.set(p.key, back)
      if (!ok) return false
    }
    return true
  }

  const finished = search(0, gap, new Map(), 0, 0)
  return { picks: bestPicks, exhausted: finished }
}

// Restricts the catalogue to chosen product lines. `null` means no restriction — and so does a
// list covering everything, so callers never have to special-case "all of them are ticked".
//
// This is a hard filter, not a preference. A soft one would have to be cost-neutral to be safe,
// and at ¥350 against ¥900 two lines almost never tie — so "prefer expedition boxes" would tick
// a box and change nothing. Restricting is predictable; `planWithUpcoming` reports what the
// unrestricted answer would have been so it can't become a dead end.
function inCategories(product, categories) {
  return !categories || categories.includes(product.category)
}

// `asOf` gates the catalogue by release date. Recommending a box that isn't in shops yet is
// worse than recommending nothing — the player goes looking and can't buy it — so the default
// plan only ever contains what's on sale today. Pass `includeUnreleased` to see what an upcoming
// product would change; `planWithUpcoming` below pairs the two.
function usableProducts(products, { asOf, includeUnreleased, categories }) {
  return products
    .filter(p => p.status === 'confirmed' && (includeUnreleased || isReleased(p, asOf)) && inCategories(p, categories))
    .sort((a, b) => a.jpy - b.jpy)
}

export function planPurchase(gap, { products = productParts, maxBoxes = 40, asOf = new Date(), includeUnreleased = false, preferVariety = false, categories = null } = {}) {
  const usable = usableProducts(products, { asOf, includeUnreleased, categories })
  const greedy = greedyPlan(gap, usable, maxBoxes)
  const reachable = totalPieces(greedy.left) === 0

  // The exact search needs a finite ceiling and a depth limit; the greedy answer supplies both.
  // With no reachable greedy result there's nothing to improve on, so don't bother searching.
  let picks = greedy.picks
  let optimal = false
  if (reachable) {
    const exact = exactPlan(gap, usable, {
      costCeiling: greedy.cost,
      // Spreading trades repeats for distinct products, which can need one more box than the
      // tightest packing — so the depth limit has to leave room for that.
      maxBoxes: preferVariety ? Math.min(maxBoxes, greedy.count + 2) : greedy.count,
      preferVariety
    })
    if (exact.picks) picks = exact.picks
    optimal = exact.exhausted
  }

  return {
    boxes: [...picks.entries()]
      .map(([key, qty]) => ({ product: usable.find(p => p.key === key), qty }))
      .sort((a, b) => b.qty - a.qty || a.product.jpy - b.product.jpy),
    totalBoxes: [...picks.values()].reduce((a, b) => a + b, 0),
    // The most copies of any one product — what the spread option minimises, and what the UI
    // needs to say whether ticking it actually changed anything.
    maxCopies: maxCopies(picks),
    // Not shown anywhere — the UI is a parts list, not a price list — but planWithUpcoming needs
    // it to decide whether an unreleased product is actually worth waiting for.
    totalJpy: [...picks.entries()].reduce((sum, [key, qty]) => {
      const p = usable.find(x => x.key === key)
      return sum + (p ? p.jpy * qty : 0)
    }, 0),
    unobtainable: greedy.left,
    complete: reachable,
    // False only when the search hit its node budget, i.e. the answer is the best found rather
    // than the best there is. The UI should say so rather than imply a guarantee it doesn't have.
    optimal
  }
}

// The plan you can act on today, plus — only when it would genuinely be better — the plan that
// becomes possible once an announced product ships, and which products those are.
//
// "Better" means strictly cheaper, not merely different: an upcoming box that costs more is not
// worth waiting for, and offering it as an option would be noise.
export function planWithUpcoming(gap, { products = productParts, asOf = new Date(), preferVariety = false, categories = null } = {}) {
  const now = planPurchase(gap, { products, asOf, preferVariety, categories })
  const upcoming = planPurchase(gap, { products, asOf, preferVariety, categories, includeUnreleased: true })
  const unreleasedUsed = upcoming.boxes
    .map(b => b.product)
    .filter(p => !isReleased(p, asOf))

  const worthWaiting = unreleasedUsed.length > 0 &&
    (!now.complete || upcoming.totalJpy < now.totalJpy)

  // What dropping the product-line restriction would buy you. Only computed when a restriction
  // is actually in force, and only reported when it genuinely does better — a restricted plan
  // that already matches the open one has nothing to say.
  let unrestricted = null
  if (categories) {
    const open = planPurchase(gap, { products, asOf, preferVariety })
    if ((!now.complete && open.complete) || (now.complete && open.totalJpy < now.totalJpy)) {
      unrestricted = open
    }
  }

  return {
    now,
    later: worthWaiting ? upcoming : null,
    waitingFor: worthWaiting ? unreleasedUsed : [],
    unrestricted
  }
}

// Every reasonably-priced way to cover the gap, not just the cheapest one.
//
// The cheapest answer is one answer, and a shop that has sold out of it makes it worthless.
// What a player actually wants here is a spread: several combinations that lean on different
// products, so at least one of them matches what is on the shelf in front of them. So this
// enumerates complete plans up to a price ceiling and then picks a deliberately varied subset,
// rather than ranking everything by yen and handing back the top few — which would be the same
// answer four times with one box swapped.
const ALT_NODE_BUDGET = 400000

function signature(picks) {
  return [...picks.entries()].map(([k, n]) => k + '*' + n).sort().join(',')
}

function planSignature(plan) {
  return plan.boxes.map(b => b.product.key + '*' + b.qty).sort().join(',')
}

// Complete plans whose cost is at or below `ceiling`, keyed by signature so the same basket
// reached by a different route is only kept once. Nothing is appended after a plan completes,
// so no result carries a box it didn't need.
function collectPlans(gap, usable, { ceiling, maxBoxes }) {
  const found = new Map()
  let nodes = 0

  const search = (startIdx, left, picks, cost, depth) => {
    if (nodes++ > ALT_NODE_BUDGET) return false
    if (totalPieces(left) === 0) {
      const sig = signature(picks)
      if (!found.has(sig)) found.set(sig, { picks: new Map(picks), cost, boxes: depth })
      return true
    }
    if (depth >= maxBoxes) return true
    for (let i = startIdx; i < usable.length; i++) {
      const p = usable[i]
      const step = buyStep(p)
      const spend = p.jpy * step
      // `usable` is sorted by unit price, so a two-box unit can break the ceiling while a later,
      // dearer single box still fits — hence `continue` rather than the `break` a plain price
      // ordering would allow.
      if (cost + spend > ceiling) continue
      if (coverage(left, p, step) === 0) continue
      picks.set(p.key, (picks.get(p.key) || 0) + step)
      const ok = search(i, subtract(left, p, step), picks, cost + spend, depth + step)
      const back = picks.get(p.key) - step
      if (back === 0) picks.delete(p.key); else picks.set(p.key, back)
      if (!ok) return false
    }
    return true
  }

  search(0, gap, new Map(), 0, 0)
  return [...found.values()]
}

// True when `a` contains everything in `b` and then some — a plan that only differs by carrying
// extra boxes is not another way to do it, it's the same way with waste on top.
function covers(a, b) {
  for (const [key, n] of b) if ((a.get(key) || 0) < n) return false
  return true
}

function dropSupersets(plans) {
  return plans.filter(x => !plans.some(y => y !== x && y.cost <= x.cost && covers(x.picks, y.picks)))
}

// Picks the subset that spreads widest: each step takes whichever remaining plan brings the most
// products the list hasn't shown yet, breaking ties on price. Sorting by price alone would fill
// the list with near-identical baskets; this makes every extra row worth reading.
function spreadPick(plans, limit, seeded) {
  const seen = new Set(seeded)
  const out = []
  const pool = [...plans]
  while (out.length < limit && pool.length) {
    let bestIdx = 0
    let bestNew = -1
    pool.forEach((cand, i) => {
      const fresh = [...cand.picks.keys()].filter(k => !seen.has(k)).length
      if (fresh > bestNew || (fresh === bestNew && cand.cost < pool[bestIdx].cost)) {
        bestNew = fresh
        bestIdx = i
      }
    })
    const [chosen] = pool.splice(bestIdx, 1)
    chosen.picks.forEach((_, k) => seen.add(k))
    out.push(chosen)
  }
  return out
}

export function planAlternatives(gap, {
  products = productParts, asOf = new Date(), preferVariety = false, categories = null,
  limit = 6, tolerance = 0.6
} = {}) {
  const base = planPurchase(gap, { products, asOf, preferVariety, categories })
  if (!base.complete || base.boxes.length === 0) return []

  const usable = usableProducts(products, { asOf, includeUnreleased: false, categories })
  const ceiling = Math.round(base.totalJpy * (1 + tolerance))
  const collected = collectPlans(gap, usable, { ceiling, maxBoxes: base.totalBoxes + 2 })

  const baseSig = planSignature(base)
  const candidates = dropSupersets(collected).filter(x => signature(x.picks) !== baseSig)
  const byKey = new Map(usable.map(p => [p.key, p]))

  return spreadPick(candidates, limit, base.boxes.map(b => b.product.key))
    .map(x => ({
      boxes: [...x.picks.entries()]
        .map(([key, qty]) => ({ product: byKey.get(key), qty }))
        .sort((a, b) => b.qty - a.qty || a.product.jpy - b.product.jpy),
      totalBoxes: x.boxes,
      totalJpy: x.cost,
      // Same spend as the recommendation — worth saying, because then the only reason to prefer
      // the headline is habit.
      samePrice: x.cost === base.totalJpy
    }))
    .sort((a, b) => a.totalJpy - b.totalJpy || a.totalBoxes - b.totalBoxes)
}


// Which parts no confirmed product sells at all. A player staring at "you still need 3 of these"
// deserves to know when the answer is "you can't buy that yet" rather than "buy more boxes".
export function unbuyableParts(gap, products = productParts, asOf = new Date(), categories = null) {
  const usable = products.filter(p => p.status === 'confirmed' && isReleased(p, asOf) && inCategories(p, categories))
  const out = emptyParts()
  GROUPS.forEach(kind => {
    Object.entries(gap[kind] || {}).forEach(([key, n]) => {
      const anywhere = usable.some(p => (partsOf(p)[kind] || {})[key] > 0)
      if (!anywhere) out[kind][key] = n
    })
  })
  // A wildcard is only unbuyable when the whole socket is: nothing on sale holds any piece of
  // that kind. Rare, but it is exactly what happens to a fixed face when the only ticked
  // product line ships chips and no half-dice.
  WILDCARDS.forEach(({ pool, any }) => {
    if (!(gap[any] > 0)) return
    if (!usable.some(p => poolTotal(partsOf(p)[pool]) > 0)) out[any] = gap[any]
  })
  return out
}


// The all-one-type die the odds tables reward: every face that can be that type, is.
//
// Only five of the nine types can sit on a convex face and four on a concave one, so one of the
// two fixed faces is always the wrong pool — that face is dead weight no purchase can fix, and
// the planner should say so rather than silently pick a filler.
export function pureTypeDie(type) {
  const isConvex = CONVEX_TYPES.includes(type)
  return {
    // The filler is only here so the die renders; `deadFace` is what the planner reads, and it
    // tells it any half from that pool will do.
    convexType: isConvex ? type : CONVEX_TYPES[0],
    concaveType: isConvex ? CONCAVE_TYPES[0] : type,
    singleSlots: [{ kind: 'single', type }, { kind: 'single', type }],
    dualSlots: [{ kind: 'dual', types: [type, type] }, { kind: 'dual', types: [type, type] }],
    deadFace: isConvex ? 'concave' : 'convex'
  }
}

export { FACE_KEYS }
