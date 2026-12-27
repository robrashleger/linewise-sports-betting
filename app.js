/* LineWise mockup — vanilla JS, no modules, works from file:// and HTTP. */
(function () {
  "use strict";

  var BOOKS = window.LW_BOOKS || [];
  var SNAP = window.LW_SNAPSHOT || { nfl: [], nba: [], nbaPrev: [], mlb: [] };
  var PICKS = window.LW_PICKS || [];
  var PROPS = window.LW_PROPS || [];
  var FUTURES = window.LW_FUTURES;
  var SPORT_NAMES = { nfl: "NFL", nba: "NBA", mlb: "MLB" };
  var PROP_CATS = { nfl: ["Passing", "Rushing", "Receiving"], nba: ["Points", "Rebounds", "Assists"], mlb: ["Strikeouts", "Total Bases", "Home Runs"] };
  var ESPN = {
    nfl: "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard",
    nba: "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard",
    mlb: "https://site.api.espn.com/apis/site/v2/sports/baseball/mlb/scoreboard"
  };

  var state = {
    games: { nfl: clone(SNAP.nfl), nba: clone(SNAP.nba), mlb: clone(SNAP.mlb) },
    nbaPrev: clone(SNAP.nbaPrev),
    source: { nfl: "sample", nba: "sample", mlb: "sample" },
    mlbOffseason: true,
    loading: false,
    lastUpdated: null,
    route: { view: "home", sport: "all" },
    filters: { picksSport: "all", picksMarket: "all", oddsSport: "nfl", oddsMarket: "all", propsSport: "nfl", propsCat: "all", hubSport: "nfl" },
    slip: [],
    slipMode: "parlay",
    stake: 10
  };

  function clone(x) { return JSON.parse(JSON.stringify(x || [])); }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  /* ---------------- Odds math ---------------- */
  function toDecimal(a) { a = Number(a); return a > 0 ? 1 + a / 100 : 1 + 100 / Math.abs(a); }
  function toAmerican(d) { if (d >= 2) return Math.round((d - 1) * 100); return Math.round(-100 / (d - 1)); }
  function fmtOdds(a) { if (a == null || isNaN(a)) return "—"; a = Math.round(a); return a > 0 ? "+" + a : String(a); }
  function fmtLine(n, plus) { if (n == null || isNaN(n)) return "—"; var s = (Math.round(n * 10) / 10).toString(); if (n === 0) return "PK"; return plus && n > 0 ? "+" + s : s; }
  function implied(a) { return 1 / toDecimal(a); }
  function money(n) { return "$" + (Math.round(n * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

  function hash(str) { var h = 2166136261; for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rnd(seed) { var x = Math.sin(seed) * 10000; return x - Math.floor(x); }

  // Build simulated prices for the five books around a base (DraftKings) line.
  function buildBooks(game) {
    var b = game.base;
    if (!b || b.mlAway == null || b.mlHome == null) { game.books = null; return; }
    var books = {};
    BOOKS.forEach(function (bk, i) {
      var seed = hash(game.id + bk.id);
      var r1 = rnd(seed), r2 = rnd(seed + 1), r3 = rnd(seed + 2), r4 = rnd(seed + 3);
      var juiceStep = game.sport === "nfl" ? 0.5 : (game.sport === "nba" ? 0.5 : 0);
      var entry = {};
      if (i === 0) {
        entry = {
          spreadAway: b.spreadAway, spreadAwayOdds: b.spreadAwayOdds, spreadHomeOdds: b.spreadHomeOdds,
          mlAway: b.mlAway, mlHome: b.mlHome, total: b.total, overOdds: b.overOdds, underOdds: b.underOdds
        };
      } else {
        var spShift = 0;
        if (juiceStep && r1 > 0.78) spShift = juiceStep; else if (juiceStep && r1 < 0.12) spShift = -juiceStep;
        var totShift = 0;
        if (r2 > 0.8) totShift = 0.5; else if (r2 < 0.1) totShift = -0.5;
        var j = function (base, r) { var d = Math.round((r - 0.5) * 12); return adjustJuice(base, d); };
        var mlShift = function (ml, r) { var d = toDecimal(ml); var nd = d * (1 + (r - 0.5) * 0.05); return toAmerican(Math.max(1.01, nd)); };
        entry = {
          spreadAway: b.spreadAway == null ? null : b.spreadAway + spShift,
          spreadAwayOdds: j(b.spreadAwayOdds, r3),
          spreadHomeOdds: j(b.spreadHomeOdds, 1 - r3),
          mlAway: mlShift(b.mlAway, r4),
          mlHome: mlShift(b.mlHome, 1 - r4),
          total: b.total == null ? null : b.total + totShift,
          overOdds: j(b.overOdds, r2),
          underOdds: j(b.underOdds, 1 - r2)
        };
      }
      books[bk.id] = entry;
    });
    game.books = books;
  }
  function adjustJuice(base, d) {
    var v = Number(base || -110) + d;
    if (v > -100 && v < 100) v = v >= 0 ? 100 : -100;
    return Math.round(v);
  }

  function allGames(sport) {
    if (sport && sport !== "all") return state.games[sport] || [];
    return [].concat(state.games.nfl, state.games.nba, state.games.mlb);
  }
  function findGame(id) { return allGames("all").concat(state.nbaPrev).filter(function (g) { return g.id === id; })[0]; }

  /* ---------------- Formatting ---------------- */
  function fmtTime(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return "";
    try {
      return d.toLocaleString("en-US", { weekday: "short", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) + " ET";
    } catch (e) { return d.toLocaleString(); }
  }
  function fmtDay(iso) {
    var d = new Date(iso);
    try { return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/New_York" }); } catch (e) { return ""; }
  }
  function statusLabel(g) {
    if (g.state === "in") return '<span class="badge badge-live">LIVE' + (g.clock ? " · " + esc(g.clock) : "") + "</span>";
    if (g.state === "post") return '<span class="badge badge-final">Final</span>';
    return esc(fmtTime(g.date));
  }
  function logo(t) {
    var color = t.color || "#334155";
    return '<span class="logo-wrap">' +
      (t.logo ? '<img class="logo" src="' + esc(t.logo) + '" alt="" loading="lazy" />' : "") +
      '<span class="logo-fallback"' + (t.logo ? " hidden" : "") + ' style="background:' + esc(color) + '">' + esc(t.abbr.slice(0, 3)) + "</span></span>";
  }
  function teamRow(t, g, right) {
    var score = (g.state === "post" || g.state === "in") ? '<span class="tscore">' + esc(t.score) + "</span>" : "";
    return '<div class="team-row">' + logo(t) + '<span class="tname">' + esc(t.short || t.name) + (t.record ? ' <span class="trec">' + esc(t.record) + "</span>" : "") + "</span>" + (right || "") + score + "</div>";
  }
  function spreadFor(g, side) {
    if (!g.base || g.base.spreadAway == null) return "";
    var v = side === "away" ? g.base.spreadAway : -g.base.spreadAway;
    return '<span class="tline">' + fmtLine(v, true) + "</span>";
  }

  /* ---------------- ESPN live data ---------------- */
  function ymd(d) {
    var parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
    return parts.replace(/-/g, "");
  }
  function num(v) { if (v === undefined || v === null || v === "OFF" || v === "") return null; var n = Number(String(v).replace(/[ou+]/g, "")); return isNaN(n) ? null : n; }
  function closeOf(obj, k) { return obj && obj[k] && obj[k].close ? obj[k].close : null; }

  function parseEspn(data, sport) {
    var week = data.week && data.week.number;
    return (data.events || []).map(function (e) {
      var c = e.competitions[0];
      var h = c.competitors.filter(function (t) { return t.homeAway === "home"; })[0];
      var a = c.competitors.filter(function (t) { return t.homeAway === "away"; })[0];
      function side(t) {
        var rec = (t.records || []).filter(function (r) { return r.type === "total" || r.name === "overall"; })[0] || (t.records || [])[0];
        return {
          abbr: t.team.abbreviation, name: t.team.displayName, short: t.team.shortDisplayName || t.team.name,
          record: rec ? rec.summary : "", color: t.team.color ? "#" + t.team.color : "#334155",
          logo: t.team.logo || ("https://a.espncdn.com/i/teamlogos/" + sport + "/500/scoreboard/" + t.team.abbreviation.toLowerCase() + ".png"),
          score: t.score
        };
      }
      var o = (c.odds || [])[0];
      var base = null;
      if (o) {
        var ml = o.moneyline || {}, ps = o.pointSpread || {}, tt = o.total || {};
        var mlH = closeOf(ml, "home"), mlA = closeOf(ml, "away"), spA = closeOf(ps, "away"), spH = closeOf(ps, "home"), ov = closeOf(tt, "over"), un = closeOf(tt, "under");
        var mlHome = mlH ? num(mlH.odds) : (o.homeTeamOdds && o.homeTeamOdds.moneyLine != null ? num(o.homeTeamOdds.moneyLine) : null);
        var mlAway = mlA ? num(mlA.odds) : (o.awayTeamOdds && o.awayTeamOdds.moneyLine != null ? num(o.awayTeamOdds.moneyLine) : null);
        var spreadAway = spA ? num(spA.line) : null;
        if (spreadAway == null && o.spread != null) {
          var fav = o.awayTeamOdds && o.awayTeamOdds.favorite;
          spreadAway = fav ? -Math.abs(Number(o.spread)) : Math.abs(Number(o.spread));
        }
        if (mlHome != null && mlAway != null) {
          base = {
            spreadAway: spreadAway, spreadAwayOdds: spA ? num(spA.odds) : -110, spreadHomeOdds: spH ? num(spH.odds) : -110,
            mlAway: mlAway, mlHome: mlHome, total: num(o.overUnder),
            overOdds: ov ? num(ov.odds) : -110, underOdds: un ? num(un.odds) : -110
          };
        }
      }
      return {
        id: sport + "-" + e.id, espnId: e.id, sport: sport, date: e.date, state: e.status.type.state,
        detail: e.status.type.shortDetail, clock: e.status.type.state === "in" ? e.status.type.shortDetail : "",
        week: week, seasonType: e.season && e.season.slug,
        away: side(a), home: side(h), venue: (c.venue && c.venue.fullName) || "",
        tv: (c.broadcasts || []).map(function (b) { return (b.names || []).join(", "); }).slice(0, 1).join(""),
        base: base, source: "espn-live"
      };
    });
  }

  function fetchJson(url) {
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 9000) : null;
    return fetch(url, ctrl ? { signal: ctrl.signal } : {}).then(function (r) {
      if (timer) clearTimeout(timer);
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  function loadLive(manual) {
    state.loading = true;
    updateStatus();
    var today = ymd(new Date());
    var jobs = [
      fetchJson(ESPN.nfl).then(function (d) { return { sport: "nfl", games: parseEspn(d, "nfl") }; }),
      fetchJson(ESPN.nba + "?dates=" + today).then(function (d) {
        var games = parseEspn(d, "nba");
        if (!games.length) return fetchJson(ESPN.nba).then(function (d2) { return { sport: "nba", games: parseEspn(d2, "nba") }; });
        return { sport: "nba", games: games };
      }),
      fetchJson(ESPN.mlb + "?dates=" + today).then(function (d) { return { sport: "mlb", games: parseEspn(d, "mlb") }; })
    ];
    return Promise.all(jobs.map(function (p) { return p.then(function (v) { return { ok: true, v: v }; }, function (err) { return { ok: false, err: err }; }); })).then(function (results) {
      results.forEach(function (r, i) {
        var sport = ["nfl", "nba", "mlb"][i];
        if (!r.ok) { state.source[sport] = "sample"; return; }
        var games = r.v.games;
        if (sport === "mlb") {
          if (games.length) {
            // Live MLB games: use ESPN lines when posted, otherwise keep sample lines for the same matchup.
            games.forEach(function (g) {
              if (!g.base) {
                var match = SNAP.mlb.filter(function (s) { return s.away.abbr === g.away.abbr && s.home.abbr === g.home.abbr; })[0];
                if (match) { g.base = match.base; g.sample = true; }
              }
            });
            state.games.mlb = games; state.source.mlb = "live"; state.mlbOffseason = false;
          } else {
            state.games.mlb = clone(SNAP.mlb); state.source.mlb = "sample"; state.mlbOffseason = true;
          }
          return;
        }
        if (games.length) { state.games[sport] = games; state.source[sport] = "live"; }
        else { state.source[sport] = "sample"; }
      });
      ["nfl", "nba", "mlb"].forEach(function (s) { state.games[s].forEach(buildBooks); });
      state.nbaPrev.forEach(buildBooks);
      state.loading = false;
      state.lastUpdated = new Date();
      updateStatus();
      render();
      if (manual) toast("Data refreshed");
    });
  }

  function updateStatus() {
    var pill = $("#statusPill"), txt = $("#statusText");
    if (state.loading) { pill.setAttribute("data-state", "loading"); txt.textContent = "Loading data…"; return; }
    var live = ["nfl", "nba", "mlb"].filter(function (s) { return state.source[s] === "live"; });
    if (live.length) {
      pill.setAttribute("data-state", "live");
      txt.textContent = "Live ESPN data · " + live.map(function (s) { return SPORT_NAMES[s]; }).join(", ") + (state.mlbOffseason ? " · MLB sample" : "");
      pill.title = "Scores and schedules from ESPN's public scoreboard. Other sportsbooks' prices are simulated around the posted line." + (state.lastUpdated ? " Updated " + state.lastUpdated.toLocaleTimeString() : "");
    } else {
      pill.setAttribute("data-state", "sample");
      txt.textContent = "Sample data (ESPN snapshot)";
      pill.title = "Live ESPN data unavailable — showing the built-in snapshot captured Dec 27, 2026.";
    }
  }

  /* ---------------- Routing ---------------- */
  function parseRoute() {
    var h = (location.hash || "#/").replace(/^#\/?/, "");
    var parts = h.split("/").filter(Boolean);
    var v = parts[0] || "home";
    if (["nfl", "nba", "mlb"].indexOf(v) >= 0) return { view: "sport", sport: v };
    if (["picks", "odds", "props", "sportsbooks"].indexOf(v) >= 0) {
      var sp = parts[1] && ["nfl", "nba", "mlb", "all"].indexOf(parts[1]) >= 0 ? parts[1] : null;
      return { view: v, sport: sp || "all" };
    }
    return { view: "home", sport: "all" };
  }

  function onRoute() {
    state.route = parseRoute();
    var r = state.route;
    if (r.view === "sport") state.filters.hubSport = r.sport;
    if (r.sport !== "all") {
      if (r.view === "picks") state.filters.picksSport = r.sport;
      if (r.view === "odds") state.filters.oddsSport = r.sport;
      if (r.view === "props") { if (state.filters.propsSport !== r.sport) state.filters.propsCat = "all"; state.filters.propsSport = r.sport; }
    } else if (r.view === "picks" && location.hash.indexOf("/all") >= 0) {
      state.filters.picksSport = "all";
    }
    render();
    closeMenu();
    window.scrollTo(0, 0);
  }

  function setActiveNav() {
    var r = state.route;
    var key = r.view === "sport" ? r.sport : r.view;
    $all(".main-nav a").forEach(function (a) { a.classList.toggle("active", a.getAttribute("data-nav") === key); });
  }

  /* ---------------- Components ---------------- */
  function segmented(name, options, current) {
    return '<div class="segmented" role="tablist">' + options.map(function (o) {
      return '<button type="button" role="tab" data-filter="' + name + '" data-value="' + o[0] + '" class="' + (o[0] === current ? "active" : "") + '" aria-selected="' + (o[0] === current) + '">' + esc(o[1]) + "</button>";
    }).join("") + "</div>";
  }
  var SPORT_OPTS = [["all", "All Sports"], ["nfl", "NFL"], ["nba", "NBA"], ["mlb", "MLB"]];
  var SPORT_OPTS_REQ = [["nfl", "NFL"], ["nba", "NBA"], ["mlb", "MLB"]];

  function ctaButton(book, label, cls) {
    return '<button type="button" class="btn ' + (cls || "btn-primary") + ' btn-sm" data-cta="' + esc(book) + '" data-cta-label="' + esc(label) + '">' + esc(label) + "</button>";
  }

  function confidenceDots(n) {
    var s = "";
    for (var i = 1; i <= 5; i++) s += '<i class="' + (i <= n ? "on" : "") + '"></i>';
    return '<span class="confidence">Confidence <span class="dots">' + s + "</span> " + n + "/5</span>";
  }

  function pickCard(p) {
    var slipId = "pick-" + p.id;
    return '<article class="card pick-card">' +
      '<div class="pick-top"><span><span class="sport-tag ' + p.sport + '">' + SPORT_NAMES[p.sport] + '</span> <span class="sport-tag">' + esc(p.market) + "</span></span><span>" + esc(p.time) + "</span></div>" +
      '<div><div class="pick-matchup">' + esc(p.matchup) + '</div><div class="pick-title">' + esc(p.pick) + "</div></div>" +
      '<div class="pick-meta"><div><div class="pick-odds">' + fmtOdds(p.odds) + '</div><div class="pick-book">Best odds · ' + esc(p.book) + "</div></div>" + confidenceDots(p.confidence) + "</div>" +
      '<p class="pick-analysis">' + esc(p.analysis) + "</p>" +
      '<div class="pick-actions"><button type="button" class="btn btn-ghost btn-sm" data-add-pick="' + p.id + '">' + (inSlip(slipId) ? "In Bet Slip ✓" : "+ Bet Slip") + "</button>" +
      ctaButton(p.book, "Bet at " + p.book) + "</div></article>";
  }

  function scoreCard(g) {
    var bottom = g.state === "pre" && g.base && g.base.spreadAway != null
      ? "<span>" + esc(g.base.spreadAway < 0 ? g.away.abbr + " " + fmtLine(g.base.spreadAway, true) : g.home.abbr + " " + fmtLine(-g.base.spreadAway, true)) + "</span><span>O/U " + esc(g.base.total) + "</span>"
      : "<span>" + esc(g.tv || g.venue || "") + "</span><span>" + (g.sample ? "Sample" : "") + "</span>";
    return '<div class="card score-card"><div class="sc-top"><span class="sport-tag ' + g.sport + '">' + SPORT_NAMES[g.sport] + "</span>" + statusLabel(g) + "</div>" +
      teamRow(g.away, g) + teamRow(g.home, g) + '<div class="sc-bottom">' + bottom + "</div></div>";
  }

  function gameCard(g) {
    var lines = "";
    if (g.base && g.state === "pre") {
      var sp = g.base.spreadAway;
      lines = '<div class="gc-lines">' +
        (sp != null ? '<span class="chip">' + esc(sp <= 0 ? g.away.abbr + " " + fmtLine(sp, true) : g.home.abbr + " " + fmtLine(-sp, true)) + "</span>" : "") +
        '<span class="chip">ML ' + esc(g.away.abbr) + " " + fmtOdds(g.base.mlAway) + " · " + esc(g.home.abbr) + " " + fmtOdds(g.base.mlHome) + "</span>" +
        (g.base.total != null ? '<span class="chip">O/U ' + esc(g.base.total) + "</span>" : "") + "</div>";
    }
    return '<div class="card game-card"><div class="gc-time">' + statusLabel(g) + (g.tv ? " · " + esc(g.tv) : "") + (g.sample ? ' <span class="badge badge-sample">Sample lines</span>' : "") + "</div>" +
      teamRow(g.away, g, g.state === "pre" ? spreadFor(g, "away") : "") + teamRow(g.home, g, g.state === "pre" ? spreadFor(g, "home") : "") + lines +
      (g.venue ? '<div class="note" style="margin-top:6px">' + esc(g.venue) + "</div>" : "") + "</div>";
  }

  /* Odds grid */
  function bestBooks(g, market, side) {
    var best = null, ids = [];
    BOOKS.forEach(function (bk) {
      var e = g.books[bk.id];
      var score;
      if (market === "spread") {
        var line = side === "away" ? e.spreadAway : -e.spreadAway;
        var price = side === "away" ? e.spreadAwayOdds : e.spreadHomeOdds;
        if (line == null) return;
        score = line * 1000 + toDecimal(price) * 10;
      } else if (market === "ml") {
        score = toDecimal(side === "away" ? e.mlAway : e.mlHome);
      } else {
        if (e.total == null) return;
        score = (side === "over" ? -e.total : e.total) * 1000 + toDecimal(side === "over" ? e.overOdds : e.underOdds) * 10;
      }
      if (best == null || score > best + 1e-9) { best = score; ids = [bk.id]; }
      else if (Math.abs(score - best) < 1e-9) ids.push(bk.id);
    });
    return ids;
  }

  function oddsCell(g, bk, market, side) {
    var e = g.books[bk.id];
    var line = "", price, label;
    if (market === "spread") {
      var l = side === "away" ? e.spreadAway : -e.spreadAway;
      if (l == null) return '<td><span class="odds-na">—</span></td>';
      line = fmtLine(l, true); price = side === "away" ? e.spreadAwayOdds : e.spreadHomeOdds;
      label = (side === "away" ? g.away.abbr : g.home.abbr) + " " + line;
    } else if (market === "ml") {
      price = side === "away" ? e.mlAway : e.mlHome;
      label = (side === "away" ? g.away.abbr : g.home.abbr) + " ML";
    } else {
      if (e.total == null) return '<td><span class="odds-na">—</span></td>';
      line = (side === "over" ? "o" : "u") + e.total; price = side === "over" ? e.overOdds : e.underOdds;
      label = (side === "over" ? "Over " : "Under ") + e.total;
    }
    var id = [g.id, bk.id, market, side].join("|");
    var best = bestBooks(g, market, side).indexOf(bk.id) >= 0;
    var cls = "odds-btn" + (best ? " best" : "") + (inSlip(id) ? " selected" : "");
    return '<td><button type="button" class="' + cls + '" data-odds="' + esc(id) + '" title="' + esc(bk.name + " · " + label + " " + fmtOdds(price) + (best ? " · Best line" : "")) + '" aria-pressed="' + inSlip(id) + '">' +
      (line ? '<span class="ol">' + esc(line) + '</span><span class="op">' + fmtOdds(price) + "</span>" : '<span class="ol">' + fmtOdds(price) + "</span>") + "</button></td>";
  }

  function oddsTable(games, marketFilter) {
    var withOdds = games.filter(function (g) { return g.books; });
    if (!withOdds.length) return '<div class="card empty">No odds available for this selection.</div>';
    var markets = marketFilter === "all" ? ["spread", "ml", "total"] : [marketFilter];
    var head = '<thead><tr><th class="game-cell">Game</th>' + BOOKS.map(function (b) {
      return '<th><span class="book-head"><span class="book-dot" style="background:' + b.accent + '"></span>' + esc(b.name) + "</span></th>";
    }).join("") + "</tr></thead>";
    var body = withOdds.map(function (g) {
      var rows = [];
      var sides = [];
      markets.forEach(function (m) {
        if (m === "total") sides.push(["total", "over"], ["total", "under"]);
        else sides.push([m, "away"], [m, "home"]);
      });
      sides.forEach(function (s, idx) {
        var market = s[0], side = s[1];
        var team = side === "away" ? g.away : side === "home" ? g.home : null;
        var who = team ? logo(team) + '<span style="font-weight:600;color:#0f172a">' + esc(team.short) + "</span>" : '<span style="font-weight:600;color:#0f172a">' + (side === "over" ? "Over" : "Under") + "</span>";
        var mLabel = market === "spread" ? (g.sport === "mlb" ? "Run line" : "Spread") : market === "ml" ? "Moneyline" : "Total";
        var first = idx === 0;
        rows.push('<tr class="odds-game' + (first ? " group-start" : "") + '"><td class="game-cell">' +
          (first ? '<div class="gc-time"><span class="sport-tag ' + g.sport + '">' + SPORT_NAMES[g.sport] + "</span>" + statusLabel(g) + (g.sample ? ' <span class="badge badge-sample">Sample</span>' : "") + "</div>" : "") +
          '<div class="team-row">' + who + '<span class="market-label" style="margin-left:auto">' + mLabel + "</span></div></td>" +
          BOOKS.map(function (bk) { return oddsCell(g, bk, market, side); }).join("") + "</tr>");
      });
      return rows.join("");
    }).join("");
    return '<div class="table-wrap"><table class="odds-table">' + head + "<tbody>" + body + "</tbody></table></div>" +
      '<div class="legend"><span><i class="best"></i> Best available line</span><span><i class="sel"></i> In your bet slip</span><span>Tap any price to add it to the mock bet slip. Scroll sideways to see all sportsbooks.</span></div>';
  }

  function snapshotCard(g) {
    function best(market, side) {
      var ids = bestBooks(g, market, side);
      var e = g.books[ids[0]];
      var bk = BOOKS.filter(function (b) { return b.id === ids[0]; })[0];
      var line = "", price, label;
      if (market === "spread") { var l = side === "away" ? e.spreadAway : -e.spreadAway; line = fmtLine(l, true); price = side === "away" ? e.spreadAwayOdds : e.spreadHomeOdds; label = (side === "away" ? g.away.abbr : g.home.abbr) + " " + line; }
      else if (market === "ml") { price = side === "away" ? e.mlAway : e.mlHome; label = (side === "away" ? g.away.abbr : g.home.abbr) + " ML"; }
      else { line = (side === "over" ? "o" : "u") + e.total; price = side === "over" ? e.overOdds : e.underOdds; label = (side === "over" ? "Over " : "Under ") + e.total; }
      var id = [g.id, bk.id, market, side].join("|");
      return '<button type="button" class="mini-odds' + (inSlip(id) ? " selected" : "") + '" data-odds="' + esc(id) + '" title="Best at ' + esc(bk.name) + '">' + (line ? esc(line) + " " : "") + fmtOdds(price) + "<small>" + esc(bk.short) + "</small></button>";
    }
    if (!g.books) return "";
    return '<div class="card snap-card"><div class="sc-top"><span>' + esc(g.away.abbr) + " @ " + esc(g.home.abbr) + "</span><span>" + statusLabel(g) + "</span></div>" +
      '<div class="snap-lines"><span></span><span class="h">' + (g.sport === "mlb" ? "Run" : "Spread") + '</span><span class="h">ML</span><span class="h">Total</span>' +
      '<span class="team-row" style="padding:0">' + logo(g.away) + '<span class="tname">' + esc(g.away.abbr) + "</span></span>" + best("spread", "away") + best("ml", "away") + best("total", "over") +
      '<span class="team-row" style="padding:0">' + logo(g.home) + '<span class="tname">' + esc(g.home.abbr) + "</span></span>" + best("spread", "home") + best("ml", "home") + best("total", "under") +
      "</div></div>";
  }

  function propCard(p, idx) {
    var hits = p.hit.filter(Boolean).length;
    var id = "prop-" + idx;
    return '<article class="card prop-card">' +
      '<div class="prop-head"><span class="avatar">' + esc(p.player.split(" ").map(function (w) { return w[0]; }).join("").slice(0, 2)) + '</span><div><div class="prop-player">' + esc(p.player) + '</div><div class="prop-sub">' + esc(p.team) + " · " + esc(p.pos) + " · " + esc(p.matchup) + '</div></div><span class="sport-tag ' + p.sport + '" style="margin-left:auto">' + esc(p.cat) + "</span></div>" +
      '<div class="prop-line"><span class="stat">' + esc(p.cat === "Home Runs" || p.sport === "mlb" ? "Season line" : "Line") + '</span><span class="val">' + esc(p.line) + "</span></div>" +
      '<div class="prop-ou"><button type="button" class="odds-btn' + (inSlip(id + "-o") ? " selected" : "") + '" data-prop="' + idx + '" data-side="over"><span class="ol">Over ' + esc(p.line) + '</span><span class="op">' + fmtOdds(p.over) + "</span></button>" +
      '<button type="button" class="odds-btn' + (inSlip(id + "-u") ? " selected" : "") + '" data-prop="' + idx + '" data-side="under"><span class="ol">Under ' + esc(p.line) + '</span><span class="op">' + fmtOdds(p.under) + "</span></button></div>" +
      '<div class="hitrate">Over hit in ' + hits + " of last " + p.hit.length + ' games<div class="hitbar" aria-hidden="true">' + p.hit.map(function (h) { return '<i class="' + (h ? "hit" : "miss") + '"></i>'; }).join("") + "</div></div>" +
      ctaButton(p.book, "Bet at " + p.book, "btn-dark") + "</article>";
  }

  function stars(r) {
    var full = Math.round(r), s = "";
    for (var i = 1; i <= 5; i++) s += i <= full ? "★" : "☆";
    return '<span class="stars" aria-label="' + r + ' out of 5">' + s + '</span><span class="rating-num">' + r.toFixed(1) + "</span>";
  }

  function bookCard(b) {
    var labels = ["Claim Offer", "Bet Now", "Visit Sportsbook"];
    return '<article class="card book-card' + (b.rank === 1 ? " top" : "") + '"><span class="rank-badge">#' + b.rank + (b.rank === 1 ? " · Editor's Choice" : "") + "</span>" +
      '<div class="book-title"><span class="book-logo" style="background:' + b.color + '">' + esc(b.short) + '</span><div><div class="book-name">' + esc(b.name) + "</div><div>" + stars(b.rating) + "</div></div></div>" +
      '<div class="offer">' + esc(b.offer) + "<small>Placeholder welcome offer · 21+ · T&amp;Cs apply</small></div>" +
      '<div class="kv"><span>Payout speed</span><strong>' + esc(b.payout) + '</strong></div><div class="kv"><span>Availability</span><strong>' + esc(b.states) + "</strong></div>" +
      '<ul class="pros">' + b.pros.map(function (p) { return "<li>" + esc(p) + "</li>"; }).join("") + "</ul>" +
      ctaButton(b.name, labels[(b.rank - 1) % 3]) + "</article>";
  }

  function compareTable() {
    var bestRating = Math.max.apply(null, BOOKS.map(function (b) { return b.rating; }));
    var rows = [
      ["Editor rating", function (b) { return b.rating.toFixed(1) + " / 5"; }, function (b) { return b.rating === bestRating; }],
      ["Welcome offer (placeholder)", function (b) { return esc(b.offer); }],
      ["Payout speed", function (b) { return esc(b.payout); }, function (b) { return b.rank === 1; }],
      ["App rating", function (b) { return b.app.toFixed(1) + " / 5"; }, function (b) { return b.app === Math.max.apply(null, BOOKS.map(function (x) { return x.app; })); }],
      ["Availability", function (b) { return esc(b.states); }],
      ["Standout", function (b) { return esc(b.pros[0]); }],
      ["", function (b) { return ctaButton(b.name, "Visit Sportsbook", "btn-ghost"); }]
    ];
    return '<div class="table-wrap"><table class="compare"><thead><tr><th>Compare</th>' + BOOKS.map(function (b) { return "<th>" + esc(b.name) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      rows.map(function (r) { return "<tr><td>" + r[0] + "</td>" + BOOKS.map(function (b) { return '<td class="' + (r[2] && r[2](b) ? "best-cell" : "") + '">' + r[1](b) + "</td>"; }).join("") + "</tr>"; }).join("") +
      "</tbody></table></div>";
  }

  function futuresTable() {
    if (!FUTURES) return "";
    var keys = ["dk", "fd", "mgm", "czr", "bn"];
    return '<div class="section-head"><div><h2>' + esc(FUTURES.title) + '</h2><p>' + esc(FUTURES.note) + '</p></div><span class="badge badge-sample">Sample data</span></div>' +
      '<div class="table-wrap"><table class="futures"><thead><tr><th>Team</th>' + BOOKS.map(function (b) { return "<th>" + esc(b.name) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      FUTURES.rows.map(function (r) {
        var best = Math.max.apply(null, keys.map(function (k) { return r.odds[k]; }));
        return "<tr><td>" + esc(r.team) + "</td>" + keys.map(function (k, i) {
          var id = "fut|" + r.abbr + "|" + BOOKS[i].id;
          return '<td><button type="button" class="odds-btn' + (r.odds[k] === best ? " best" : "") + (inSlip(id) ? " selected" : "") + '" data-future="' + esc(id) + '"><span class="ol">' + fmtOdds(r.odds[k]) + "</span></button></td>";
        }).join("") + "</tr>";
      }).join("") + "</tbody></table></div>";
  }

  function mlbBanner() {
    if (!state.mlbOffseason) return "";
    return '<div class="sample-banner"><span class="badge badge-sample">MLB offseason</span><span>MLB has no games today. Showing ESPN\'s upcoming 2027 spring-training schedule (from Feb 19, 2027) with <strong>sample lines</strong>, plus sample World Series futures. Picks and props are illustrative.</span></div>';
  }

  /* ---------------- Views ---------------- */
  function upcoming(sport) {
    return allGames(sport).filter(function (g) { return g.state !== "post"; }).sort(function (a, b) { return new Date(a.date) - new Date(b.date); });
  }

  function viewHome() {
    var nfl = state.games.nfl;
    var week = (nfl[0] && nfl[0].week) || SNAP.nflWeek || 16;
    var sunday = nfl.filter(function (g) { return g.state !== "post" && fmtDay(g.date).indexOf("Sun") === 0; });
    var feature = nfl.filter(function (g) { return g.away.abbr === "SF" || g.home.abbr === "SF"; })[0] || sunday[0] || nfl[0];
    var sideGames = sunday.filter(function (g) { return g !== feature; }).slice(0, 3);
    var strip = [].concat(
      nfl.filter(function (g) { return g.state === "post"; }).slice(-4),
      sunday,
      nfl.filter(function (g) { return g.state !== "post" && fmtDay(g.date).indexOf("Sun") !== 0; }),
      upcoming("nba"),
      state.games.mlb.slice(0, 4)
    );
    var featuredPicks = PICKS.filter(function (p) { return p.sport === "nfl"; }).slice(0, 3);
    var snap = sunday.filter(function (g) { return g.books; }).slice(0, 3);
    if (snap.length < 3) snap = upcoming("nfl").filter(function (g) { return g.books; }).slice(0, 3);

    return '<section class="hero">' +
      '<div class="hero-main"><div class="hero-kicker"><span class="live-dot"></span> Featured · NFL Week ' + week + ' · Sunday</div>' +
      "<h1>NFL Week " + week + " Sunday: picks, best lines and sportsbook comparison</h1>" +
      "<p>" + sunday.length + " Sunday games headline the Week " + week + " slate" + (feature ? ", led by " + esc(feature.away.short) + " at " + esc(feature.home.short) + (feature.base ? " (" + esc(feature.base.spreadAway < 0 ? feature.away.abbr + " " + fmtLine(feature.base.spreadAway, true) : feature.home.abbr + " " + fmtLine(-feature.base.spreadAway, true)) + ")" : "") : "") + ". Compare prices across five sportsbooks and find the best available line before kickoff.</p>" +
      '<div class="hero-actions"><a class="btn btn-primary" href="#/picks/nfl">Today\'s NFL Picks</a><a class="btn btn-outline-light" href="#/odds/nfl">Compare NFL Odds</a></div>' +
      '<div class="hero-stats"><div><strong>' + sunday.length + '</strong><span>Sunday games</span></div><div><strong>' + upcoming("nba").length + '</strong><span>NBA games today</span></div><div><strong>5</strong><span>Sportsbooks compared</span></div></div></div>' +
      '<div class="hero-side">' + (feature ? '<a class="card feature-game" href="#/odds/nfl"><div class="fg-top"><span>Game of the day</span>' + statusLabel(feature) + "</div>" + teamRow(feature.away, feature, spreadFor(feature, "away")) + teamRow(feature.home, feature, spreadFor(feature, "home")) + '<div class="fg-top" style="margin:6px 0 0"><span>' + esc(feature.tv || "") + "</span><span>" + esc(feature.venue || "") + "</span></div></a>" : "") +
      sideGames.map(function (g) { return '<a class="card feature-game" href="#/odds/nfl"><div class="fg-top"><span>' + esc(g.away.abbr) + " @ " + esc(g.home.abbr) + "</span>" + statusLabel(g) + "</div>" + teamRow(g.away, g, spreadFor(g, "away")) + teamRow(g.home, g, spreadFor(g, "home")) + "</a>"; }).join("") + "</div></section>" +

      '<section class="section"><div class="section-head"><div><h2>Scoreboard</h2><p>Recent results and upcoming games across NFL, NBA and MLB.</p></div><a class="link-more" href="#/nfl">All NFL games →</a></div>' +
      '<div class="score-strip">' + strip.map(scoreCard).join("") + "</div></section>" +

      '<section class="section"><div class="section-head"><div><h2>Today\'s Picks</h2><p>Editor picks for the NFL Sunday slate. Sample analysis for demonstration.</p></div><a class="link-more" href="#/picks">All picks →</a></div>' +
      '<div class="picks-grid">' + featuredPicks.map(pickCard).join("") + "</div></section>" +

      '<section class="section"><div class="section-head"><div><h2>Odds Snapshot</h2><p>Best available price for each side across five sportsbooks.</p></div><a class="link-more" href="#/odds">Full odds grid →</a></div>' +
      '<div class="snapshot-grid">' + snap.map(snapshotCard).join("") + "</div></section>" +

      '<section class="section"><div class="section-head"><div><h2>Top Sportsbooks</h2><p>Ranked reviews with placeholder welcome offers.</p></div><a class="link-more" href="#/sportsbooks">Compare all →</a></div>' +
      '<div class="book-grid">' + BOOKS.slice(0, 3).map(bookCard).join("") + "</div></section>";
  }

  function viewSport(sport) {
    var games = state.games[sport].slice().sort(function (a, b) { return new Date(a.date) - new Date(b.date); });
    var picks = PICKS.filter(function (p) { return p.sport === sport; });
    var props = PROPS.map(function (p, i) { return [p, i]; }).filter(function (x) { return x[0].sport === sport; }).slice(0, 3);
    var sub = sport === "nfl" ? "Week " + ((games[0] && games[0].week) || 16) + " · games, picks, odds and props" : sport === "nba" ? "Today's slate · games, picks, odds and props" : "Offseason futures and spring-training preview · sample data";
    var extra = "";
    if (sport === "nba" && state.nbaPrev.length) {
      extra = '<section class="section"><div class="section-head"><div><h2>Recent NBA Results</h2><p>Final scores from the previous slate.</p></div></div><div class="score-strip">' + state.nbaPrev.map(scoreCard).join("") + "</div></section>";
    }
    if (sport === "mlb") extra = '<section class="section">' + futuresTable() + "</section>";
    return '<div class="hub-hero"><div><div class="eyebrow" style="color:#6ee7b7">' + SPORT_NAMES[sport] + ' Hub</div><h1>' + SPORT_NAMES[sport] + " Betting</h1><p>" + esc(sub) + '</p></div>' +
      '<div class="hero-actions" style="margin:0"><a class="btn btn-primary" href="#/picks/' + sport + '">' + SPORT_NAMES[sport] + ' Picks</a><a class="btn btn-outline-light" href="#/odds/' + sport + '">' + SPORT_NAMES[sport] + ' Odds</a><a class="btn btn-outline-light" href="#/props/' + sport + '">' + SPORT_NAMES[sport] + " Props</a></div></div>" +
      (sport === "mlb" ? mlbBanner() : "") +
      '<section><div class="section-head"><div><h2>' + (sport === "mlb" ? "Spring Training Schedule" : "Games") + "</h2></div>" + segmented("hubSport", SPORT_OPTS_REQ, sport) + "</div>" +
      '<div class="games-grid">' + games.map(gameCard).join("") + "</div></section>" +
      '<section class="section"><div class="section-head"><div><h2>' + SPORT_NAMES[sport] + ' Picks</h2></div><a class="link-more" href="#/picks/' + sport + '">More picks →</a></div><div class="picks-grid">' + picks.slice(0, 3).map(pickCard).join("") + "</div></section>" +
      '<section class="section"><div class="section-head"><div><h2>' + SPORT_NAMES[sport] + ' Odds</h2><p>Spread, moneyline and total across five sportsbooks.</p></div><a class="link-more" href="#/odds/' + sport + '">Open odds grid →</a></div>' +
      oddsTable(games.filter(function (g) { return g.state !== "post"; }).slice(0, 4), "all") + "</section>" +
      '<section class="section"><div class="section-head"><div><h2>' + SPORT_NAMES[sport] + ' Player Props</h2><p>Sample prop lines.</p></div><a class="link-more" href="#/props/' + sport + '">All props →</a></div><div class="props-grid">' + props.map(function (x) { return propCard(x[0], x[1]); }).join("") + "</div></section>" +
      extra;
  }

  function viewPicks() {
    var f = state.filters;
    var list = PICKS.filter(function (p) { return (f.picksSport === "all" || p.sport === f.picksSport) && (f.picksMarket === "all" || p.market === f.picksMarket); });
    return '<div class="page-head"><div class="eyebrow">Editor picks</div><h1>Today\'s Picks</h1><p>Filter by sport and market. Each pick shows the best available odds, a confidence rating and a short analysis. Picks are sample content for this prototype.</p></div>' +
      (f.picksSport === "mlb" ? mlbBanner() : "") +
      '<div class="filters"><div class="filter-group"><span class="filter-label">Sport</span>' + segmented("picksSport", SPORT_OPTS, f.picksSport) + '</div>' +
      '<div class="filter-group"><span class="filter-label">Market</span>' + segmented("picksMarket", [["all", "All"], ["Spread", "Spread"], ["Moneyline", "Moneyline"], ["Total", "Total"], ["Prop", "Prop"]], f.picksMarket) + "</div></div>" +
      (list.length ? '<div class="picks-grid">' + list.map(pickCard).join("") + "</div>" : '<div class="card empty">No picks match these filters.</div>');
  }

  function viewOdds() {
    var f = state.filters;
    var games = state.games[f.oddsSport].filter(function (g) { return g.state !== "post"; }).sort(function (a, b) { return new Date(a.date) - new Date(b.date); });
    return '<div class="page-head"><div class="eyebrow">Line shopping</div><h1>Odds Comparison</h1><p>Compare spread, moneyline and total prices at DraftKings, FanDuel, BetMGM, Caesars and BetNow. The best available line for each side is highlighted. Click any price to add it to the mock bet slip.</p></div>' +
      (f.oddsSport === "mlb" ? mlbBanner() : "") +
      '<div class="filters"><div class="filter-group"><span class="filter-label">Sport</span>' + segmented("oddsSport", SPORT_OPTS_REQ, f.oddsSport) + '</div>' +
      '<div class="filter-group"><span class="filter-label">Market</span>' + segmented("oddsMarket", [["all", "All Markets"], ["spread", f.oddsSport === "mlb" ? "Run Line" : "Spread"], ["ml", "Moneyline"], ["total", "Total"]], f.oddsMarket) + "</div></div>" +
      oddsTable(games, f.oddsMarket) +
      '<p class="note" style="margin-top:10px">DraftKings prices reflect the line posted on ESPN where available; other sportsbooks\' prices are simulated variations for this demo.</p>' +
      (f.oddsSport === "mlb" ? '<section class="section">' + futuresTable() + "</section>" : "");
  }

  function viewProps() {
    var f = state.filters;
    var cats = PROP_CATS[f.propsSport] || [];
    if (f.propsCat !== "all" && cats.indexOf(f.propsCat) < 0) f.propsCat = "all";
    var list = PROPS.map(function (p, i) { return [p, i]; }).filter(function (x) { return x[0].sport === f.propsSport && (f.propsCat === "all" || x[0].cat === f.propsCat); });
    return '<div class="page-head"><div class="eyebrow">Player props</div><h1>Player Props</h1><p>Over/Under lines by stat category with recent hit rates. Prop lines and hit rates are sample data for this prototype.</p></div>' +
      (f.propsSport === "mlb" ? mlbBanner() : "") +
      '<div class="filters"><div class="filter-group"><span class="filter-label">Sport</span>' + segmented("propsSport", SPORT_OPTS_REQ, f.propsSport) + '</div>' +
      '<div class="filter-group"><span class="filter-label">Stat</span>' + segmented("propsCat", [["all", "All"]].concat(cats.map(function (c) { return [c, c]; })), f.propsCat) + "</div></div>" +
      (list.length ? '<div class="props-grid">' + list.map(function (x) { return propCard(x[0], x[1]); }).join("") + "</div>" : '<div class="card empty">No props match these filters.</div>');
  }

  function viewBooks() {
    return '<div class="page-head"><div class="eyebrow">Sportsbook reviews</div><h1>Sportsbook Comparison</h1><p>Ranked reviews and a side-by-side comparison of DraftKings, FanDuel, BetMGM, Caesars and BetNow. Offers and ratings are placeholders for this prototype.</p></div>' +
      '<div class="book-grid">' + BOOKS.map(bookCard).join("") + "</div>" +
      '<section class="section"><div class="section-head"><div><h2>Side-by-Side Comparison</h2></div></div>' + compareTable() + "</section>";
  }

  function render() {
    var app = $("#app");
    var r = state.route;
    var html;
    if (r.view === "sport") html = viewSport(r.sport);
    else if (r.view === "picks") html = viewPicks();
    else if (r.view === "odds") html = viewOdds();
    else if (r.view === "props") html = viewProps();
    else if (r.view === "sportsbooks") html = viewBooks();
    else html = viewHome();
    app.innerHTML = html;
    setActiveNav();
    renderSlip();
  }

  /* ---------------- Bet slip ---------------- */
  function inSlip(id) { return state.slip.some(function (s) { return s.id === id; }); }

  function toggleSlipItem(item) {
    var i = state.slip.map(function (s) { return s.id; }).indexOf(item.id);
    if (i >= 0) state.slip.splice(i, 1);
    else {
      state.slip.push(item);
      if (window.innerWidth > 900 || state.slip.length === 1) openSlip();
      else toast("Added to bet slip");
    }
    render();
  }

  function oddsFromButton(id) {
    var parts = id.split("|");
    var g = findGame(parts[0]); if (!g || !g.books) return null;
    var bk = BOOKS.filter(function (b) { return b.id === parts[1]; })[0];
    var e = g.books[parts[1]], market = parts[2], side = parts[3];
    var label, price;
    if (market === "spread") { var l = side === "away" ? e.spreadAway : -e.spreadAway; label = (side === "away" ? g.away.short : g.home.short) + " " + fmtLine(l, true); price = side === "away" ? e.spreadAwayOdds : e.spreadHomeOdds; }
    else if (market === "ml") { label = (side === "away" ? g.away.short : g.home.short) + " ML"; price = side === "away" ? e.mlAway : e.mlHome; }
    else { label = (side === "over" ? "Over " : "Under ") + e.total; price = side === "over" ? e.overOdds : e.underOdds; }
    return { id: id, label: label, sub: g.away.abbr + " @ " + g.home.abbr + " · " + bk.name, odds: price, group: g.id };
  }

  function renderSlip() {
    var body = $("#slipBody");
    $("#slipCount").textContent = state.slip.length;
    if (!state.slip.length) {
      body.innerHTML = '<div class="slip-empty"><p><strong>Your slip is empty.</strong></p><p>Click any odds cell on the Odds page, a prop price, or "+ Bet Slip" on a pick to add a selection.</p><a class="btn btn-ghost btn-sm" href="#/odds">Browse odds</a></div>';
      return;
    }
    var n = state.slip.length;
    var mode = n === 1 ? "single" : state.slipMode;
    var stake = Math.max(0, Number(state.stake) || 0);
    var html = state.slip.map(function (s) {
      return '<div class="slip-item"><button type="button" class="si-remove" data-remove="' + esc(s.id) + '" aria-label="Remove selection">&times;</button><div class="si-pick">' + esc(s.label) + ' <span class="si-odds">' + fmtOdds(s.odds) + '</span></div><div class="si-sub">' + esc(s.sub) + "</div>" +
        (mode === "single" && n > 1 ? '<div class="si-sub">Implied ' + (implied(s.odds) * 100).toFixed(1) + "% · Returns " + money(stake * toDecimal(s.odds)) + "</div>" : "") + "</div>";
    }).join("");
    if (n > 1) html += '<div class="slip-modes">' + segmented("slipMode", [["parlay", "Parlay (" + n + " legs)"], ["single", "Singles"]], mode) + "</div>";
    html += '<div class="field"><label for="stakeInput">' + (mode === "single" && n > 1 ? "Stake per bet" : "Stake") + '</label><div class="stake-wrap"><span>$</span><input id="stakeInput" type="number" min="0" step="1" inputmode="decimal" value="' + esc(state.stake) + '" /></div>' +
      '<div class="quick-stakes">' + [5, 10, 25, 50, 100].map(function (v) { return '<button type="button" data-stake="' + v + '">$' + v + "</button>"; }).join("") + "</div></div>";

    var calc = "";
    if (mode === "parlay" && n > 1) {
      var dec = state.slip.reduce(function (acc, s) { return acc * toDecimal(s.odds); }, 1);
      var prob = state.slip.reduce(function (acc, s) { return acc * implied(s.odds); }, 1);
      var payout = stake * dec;
      var dup = {};
      state.slip.forEach(function (s) { if (s.group) dup[s.group] = (dup[s.group] || 0) + 1; });
      var correlated = Object.keys(dup).some(function (k) { return dup[k] > 1; });
      calc = row("Parlay odds", fmtOdds(toAmerican(dec))) + row("Decimal odds", dec.toFixed(2)) + row("Implied probability", (prob * 100).toFixed(1) + "%") +
        row("Total stake", money(stake)) + row("Potential profit", money(payout - stake)) + total("Total payout", money(payout)) +
        (correlated ? '<p class="slip-note">Note: selections from the same game are correlated; real sportsbooks price these as same-game parlays.</p>' : "");
    } else if (n === 1) {
      var s0 = state.slip[0], d0 = toDecimal(s0.odds);
      calc = row("Odds", fmtOdds(s0.odds)) + row("Decimal odds", d0.toFixed(2)) + row("Implied probability", (implied(s0.odds) * 100).toFixed(1) + "%") +
        row("Stake", money(stake)) + row("Potential profit", money(stake * d0 - stake)) + total("Total payout", money(stake * d0));
    } else {
      var totStake = stake * n, totPay = state.slip.reduce(function (acc, s) { return acc + stake * toDecimal(s.odds); }, 0);
      calc = row("Bets", String(n)) + row("Total stake", money(totStake)) + row("Potential profit", money(totPay - totStake)) + total("Total payout (if all win)", money(totPay));
    }
    html += '<div class="calc">' + calc + "</div>" +
      '<button type="button" class="btn btn-primary btn-block" style="margin-top:12px" data-cta="your selected sportsbook" data-cta-label="Place Bet">Place Mock Bet</button>' +
      '<button type="button" class="btn btn-ghost btn-block slip-clear" data-clear-slip>Clear Slip</button>' +
      '<p class="slip-note">Mock calculator only — no real bets are placed. Implied probability includes the sportsbook\'s margin.</p>';
    body.innerHTML = html;
  }
  function row(k, v) { return '<div class="calc-row"><span>' + k + "</span><strong>" + v + "</strong></div>"; }
  function total(k, v) { return '<div class="calc-row total"><span>' + k + "</span><strong>" + v + "</strong></div>"; }

  function openSlip() { $("#betSlip").classList.add("open"); $("#betSlip").setAttribute("aria-hidden", "false"); $("#slipToggle").setAttribute("aria-expanded", "true"); if (window.innerWidth <= 900) $("#slipBackdrop").hidden = false; }
  function closeSlip() { $("#betSlip").classList.remove("open"); $("#betSlip").setAttribute("aria-hidden", "true"); $("#slipToggle").setAttribute("aria-expanded", "false"); $("#slipBackdrop").hidden = true; }

  /* ---------------- Modal, toast, menu ---------------- */
  var lastFocus = null;
  function openModal(book, label) {
    lastFocus = document.activeElement;
    $("#modalText").innerHTML = "<strong>" + esc(label) + "</strong> for <strong>" + esc(book) + "</strong> is a placeholder affiliate-style button in this prototype. No real sportsbook or affiliate link is connected.";
    $("#modalBackdrop").hidden = false;
    $("#modalOk").focus();
  }
  function closeModal() { $("#modalBackdrop").hidden = true; if (lastFocus && lastFocus.focus) lastFocus.focus(); }
  var toastTimer;
  function toast(msg) { var t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, 2200); }
  function closeMenu() { $("#mainNav").classList.remove("open"); $("#menuBtn").setAttribute("aria-expanded", "false"); }

  /* ---------------- Events ---------------- */
  document.addEventListener("error", function (ev) {
    var img = ev.target;
    if (img && img.tagName === "IMG" && img.classList.contains("logo")) { img.hidden = true; if (img.nextElementSibling) img.nextElementSibling.hidden = false; }
  }, true);

  document.addEventListener("click", function (ev) {
    var t = ev.target.closest ? ev.target.closest("button, a") : null;
    if (!t) return;
    if (t.hasAttribute("data-filter")) {
      var name = t.getAttribute("data-filter"), val = t.getAttribute("data-value");
      if (name === "slipMode") { state.slipMode = val; renderSlip(); return; }
      if (name === "hubSport") { location.hash = "#/" + val; return; }
      state.filters[name] = val;
      if (name === "propsSport") state.filters.propsCat = "all";
      render();
      return;
    }
    if (t.hasAttribute("data-odds")) { var item = oddsFromButton(t.getAttribute("data-odds")); if (item) toggleSlipItem(item); return; }
    if (t.hasAttribute("data-future")) {
      var fp = t.getAttribute("data-future").split("|");
      var fr = FUTURES.rows.filter(function (r) { return r.abbr === fp[1]; })[0];
      var fb = BOOKS.filter(function (b) { return b.id === fp[2]; })[0];
      toggleSlipItem({ id: t.getAttribute("data-future"), label: fr.team + " to win World Series", sub: "2027 futures (sample) · " + fb.name, odds: fr.odds[fp[2]], group: "fut-" + fr.abbr });
      return;
    }
    if (t.hasAttribute("data-prop")) {
      var idx = Number(t.getAttribute("data-prop")), p = PROPS[idx], side = t.getAttribute("data-side");
      toggleSlipItem({ id: "prop-" + idx + (side === "over" ? "-o" : "-u"), label: p.player + " " + (side === "over" ? "Over " : "Under ") + p.line + " " + p.cat, sub: p.team + " " + p.matchup + " · " + p.book, odds: side === "over" ? p.over : p.under, group: "prop-" + idx });
      return;
    }
    if (t.hasAttribute("data-add-pick")) {
      var pk = PICKS.filter(function (p) { return p.id === t.getAttribute("data-add-pick"); })[0];
      toggleSlipItem({ id: "pick-" + pk.id, label: pk.pick, sub: pk.matchup + " · " + pk.book, odds: pk.odds, group: pk.game || pk.id });
      return;
    }
    if (t.hasAttribute("data-remove")) { var rid = t.getAttribute("data-remove"); state.slip = state.slip.filter(function (s) { return s.id !== rid; }); render(); return; }
    if (t.hasAttribute("data-clear-slip")) { state.slip = []; render(); return; }
    if (t.hasAttribute("data-stake")) { state.stake = Number(t.getAttribute("data-stake")); renderSlip(); return; }
    if (t.hasAttribute("data-cta")) { openModal(t.getAttribute("data-cta"), t.getAttribute("data-cta-label")); return; }
  });

  document.addEventListener("input", function (ev) {
    if (ev.target && ev.target.id === "stakeInput") {
      state.stake = ev.target.value;
      var pos = ev.target.selectionStart;
      renderSlip();
      var inp = $("#stakeInput"); if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch (e) {} }
    }
  });

  $("#slipToggle").addEventListener("click", function () { if ($("#betSlip").classList.contains("open")) closeSlip(); else openSlip(); });
  $("#slipClose").addEventListener("click", closeSlip);
  $("#slipBackdrop").addEventListener("click", closeSlip);
  $("#modalClose").addEventListener("click", closeModal);
  $("#modalOk").addEventListener("click", closeModal);
  $("#modalBackdrop").addEventListener("click", function (e) { if (e.target === $("#modalBackdrop")) closeModal(); });
  $("#menuBtn").addEventListener("click", function () { var open = $("#mainNav").classList.toggle("open"); $("#menuBtn").setAttribute("aria-expanded", String(open)); });
  $("#refreshBtn").addEventListener("click", function () { loadLive(true); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") { closeModal(); closeSlip(); closeMenu(); } });
  window.addEventListener("hashchange", onRoute);

  /* ---------------- Init ---------------- */
  ["nfl", "nba", "mlb"].forEach(function (s) { state.games[s].forEach(buildBooks); });
  state.nbaPrev.forEach(buildBooks);
  state.route = parseRoute();
  if (state.route.view === "sport") state.filters.hubSport = state.route.sport;
  if (state.route.sport !== "all") {
    if (state.route.view === "picks") state.filters.picksSport = state.route.sport;
    if (state.route.view === "odds") state.filters.oddsSport = state.route.sport;
    if (state.route.view === "props") state.filters.propsSport = state.route.sport;
  }
  render();
  loadLive(false);

  window.LineWise = { state: state, reload: loadLive };
})();
