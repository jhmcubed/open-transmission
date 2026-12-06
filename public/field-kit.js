// the field kit: the site's own cursor and right-click menu (every page).
//
// The cursor is a small pixel ✼ (the site's separator), white with a dark
// rim so it reads over the covers too; over anything you can click it turns
// lime and twinkles. It's a real CSS cursor, so it never lags behind the hand. As it moves
// it leaves echoes: copies of itself on the site's 2 px grid, stepped like
// the rest of the site's motion, each shrinking back into its core, sinking a
// little and thinning out through the ordered dither into the black (pale
// grey, or lime turning teal when it leaves something clickable).
// (11/14/2026) [data-gh-clicky] marks anything else that's clickable (Outside's video frame, which pings): the lime
// star over it, and the pink cross where it's clicked, as over a link.
//
// The right-click menu is styled like the dashboard's site editor: copy the
// selection, a link or the page's address, open a link or a picture, release
// a firefly, call the forest (on the Hear page), take a random path, and turn
// the echoes or the whole cursor off (remembered on that device).
// Shift + right-click, or right-clicking in a text box, still gives the
// browser's own menu. Phones and touch screens get neither; reduced motion
// keeps the cursor without echoes.
//
// A page that isn't the site can borrow the field kit (the release-kit
// dashboard does): window.GHILLIE_FIELD_KIT, set before this script runs,
// says which parts it wants and gives its own menu:
//   { tab: false,           the tab's lines while it's left: not here
//     tips: false,          the tooltips: the host has its own
//     clicky: "selector",   more things the cursor turns lime over
//     plain: "selector",    things it stays plain over (the host's text boxes)
//     menu(e, kit)          the menu's items for this right-click: [name, fn,
//                           what's on its right, true for the one you're on]
//                           (a name can be {lore, plain}: two lines, the lore
//                           name over the plain one),
//                           null for a line, {head: "words"} for a heading;
//                           kit: release(x, y), swarm(), signal(x, y), note(),
//                           copy(text, said), toast(words) }
// (the echoes' and the cursor's switches always close the menu). On the site
// there's none of this, and everything is as it always was.
//
// Also here: the site's own tooltips (styled like the menu; they take over
// the browser's title boxes, and on the Hear page the moon, the stars, the
// clouds and the torches have them too), and the tab reacting when it's
// left: its title drifts through in-universe lines and its icon decays into
// the dither, coming back when the visitor does (every device).
(function () {
	"use strict";
	var HOST = window.GHILLIE_FIELD_KIT || {};

	// ---------------------------------------------------------------- the tab, when it's left
	if (HOST.tab !== false) (function () {
		/* settings: written by the release-kit dashboard (site controls → the lists → the tab, while they're away; change them there, not here) */
		var LEFT = ["✼ signal lost ✼", "⊂λ,ｍ⊙ is still monitoring", "the subject has not moved", "✼ ؏Һꭵʟʟ·ɪ³ ✼ is waiting", "the aether is quiet"];
		/* end settings */
		var BACK = "✼ signal found ✼";
		var title0 = null, icon = document.querySelector("link[rel~='icon']"), icon0 = icon && icon.href, frames = null, timer = 0, k = 0, backT = 0;
		// the icon, decaying into the dither a step at a time (made once, the first time it's needed)
		function makeFrames(done) {
			if (frames || !icon0) return done();
			var img = new Image();
			img.onload = function () {
				try {
					var n = 32, c = document.createElement("canvas"); c.width = c.height = n;
					var x = c.getContext("2d"); x.imageSmoothingEnabled = false;
					var B4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
					frames = [0.3, 0.55, 0.8].map(function (gone) {
						x.clearRect(0, 0, n, n); x.drawImage(img, 0, 0, n, n);
						var d = x.getImageData(0, 0, n, n), a = d.data;
						for (var i = 0; i < n * n; i++) if ((B4[((i / n | 0) & 3) * 4 + (i % n & 3)] + 0.5) / 16 < gone) a[i * 4 + 3] = 0;
						x.putImageData(d, 0, 0);
						return c.toDataURL("image/png");
					});
				} catch (e) { frames = []; }
				done();
			};
			img.onerror = function () { frames = []; done(); };
			img.src = icon0;
		}
		function setIcon(h) { if (icon && h) icon.href = h; }
		function step() {
			document.title = LEFT[k % LEFT.length];
			if (frames && frames.length) setIcon(frames[Math.min(frames.length - 1, k)]);
			k++;
		}
		document.addEventListener("visibilitychange", function () {
			if (document.hidden) {
				clearTimeout(backT);
				if (title0 == null) title0 = document.title;
				k = 0;
				makeFrames(function () { if (document.hidden && !timer) { step(); timer = setInterval(step, 3000); } });
			} else if (title0 != null) {
				clearInterval(timer); timer = 0;
				document.title = BACK; setIcon(icon0);
				var t0 = title0; title0 = null;
				backT = setTimeout(function () { document.title = t0; }, 1600);
			}
		});
	})();

	if (!window.matchMedia || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
	var STILL = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	var LIME = "#b9ff00", TEAL = "#0494aa";
	function load(k, d) { try { var v = localStorage.getItem("gh-" + k); return v == null ? d : v === "1"; } catch (e) { return d; } }
	function save(k, v) { try { localStorage.setItem("gh-" + k, v ? "1" : "0"); } catch (e) {} }
	var opt = { cursor: load("cursor", true), echoes: load("echoes", true) };

	// ---------------------------------------------------------------- the ✼
	// a 9 × 9 star: four arms of three, four diagonals of two, round a core
	function starShape(L1, L2) {
		var S = [[0, 0]];
		for (var a = 1; a <= Math.max(L1, L2); a++) {
			if (a <= L1) S.push([a, 0], [-a, 0], [0, a], [0, -a]);
			if (a <= L2) S.push([a, a], [-a, a], [a, -a], [-a, -a]);
		}
		return S;
	}
	var STAR = starShape(3, 2);
	function svg(fill, SH) {
		var STAR = SH || starShape(3, 2);
		// each pixel of the star 2 px wide, with a 1-pixel dark rim round it
		var on = {}, r = "", rim = "";
		STAR.forEach(function (p) { on[p[0] + "," + p[1]] = 1; });
		STAR.forEach(function (p) {
			for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
				var k = (p[0] + dx) + "," + (p[1] + dy);
				if (!on[k]) { rim += "<rect x='" + (2 * (p[0] + dx) + 9) + "' y='" + (2 * (p[1] + dy) + 9) + "' width='2' height='2'/>"; on[k] = 2; }
			}
		});
		STAR.forEach(function (p) { r += "<rect x='" + (2 * p[0] + 9) + "' y='" + (2 * p[1] + 9) + "' width='2' height='2'/>"; });
		var s = "<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20' shape-rendering='crispEdges'><g fill='#000' fill-opacity='.85'>" + rim + "</g><g fill='" + fill + "'>" + r + "</g></svg>";
		return "url(\"data:image/svg+xml," + encodeURIComponent(s) + "\") 10 10";
	}
	// over anything clickable the star turns lime and twinkles: its arms and
	// its diagonals take turns reaching out, a frame at a time (a CSS cursor
	// can't animate, so the frames are swapped in from here). Each frame is a
	// rule of its own in the stylesheet, picked by the page's data-gh-tw, so a
	// frame's picture is read once and kept (swapping a new value in each
	// time could leave the browser a frame without its picture, and it showed
	// the system's pointing hand meanwhile); and a frame it can't show yet
	// falls back to the plain star, never the hand (the hand is for a browser
	// that can't show a drawn cursor at all)
	var HOT = [[3, 2], [2, 2], [2, 3], [2, 2]].map(function (f) { return svg(LIME, starShape(f[0], f[1])) + ", " + svg("#fff") + ", pointer"; });
	function html_tw(f) { document.documentElement.setAttribute("data-gh-tw", String(f)); }
	html_tw(0);
	var css = document.createElement("style");
	css.textContent =
		"html.gh-cur, html.gh-cur body { cursor: " + svg("#fff") + ", auto; }" +
		"html.gh-cur a:any-link { cursor: " + svg("#fff") + ", auto; }" +     // (Safari's own style for links would show its hand)
		"html.gh-cur button, html.gh-cur input[type=checkbox], html.gh-cur input[type=radio] { cursor: " + svg("#fff") + ", auto; }" +
		// redactions are read by pointing at them, not clicked: the plain star
		// (their stylesheets give them the system's help cursor when the
		// subject's cursor is switched off)
		"html.gh-cur .redacted { cursor: " + svg("#fff") + ", auto; }" +
		HOT.map(function (c, f) { var t = "html.gh-cur[data-gh-tw='" + f + "'] "; return t + "[data-gh-hot], " + t + "[data-gh-hot] * { cursor: " + c + " !important; }"; }).join("") +
		// Webamp sets its own Winamp cursors everywhere: the subject's star there too
		"html.gh-cur #webamp, html.gh-cur #webamp *, html.gh-cur #webamp-context-menu, html.gh-cur #webamp-context-menu * { cursor: " + svg("#fff") + ", auto !important; }" +
		HOT.map(function (c, f) { var t = "html.gh-cur[data-gh-tw='" + f + "'] "; return [t + "#webamp [data-gh-hot]", t + "#webamp [data-gh-hot] *", t + "#webamp-context-menu [data-gh-hot]", t + "#webamp-context-menu [data-gh-hot] *"].join(", ") + " { cursor: " + c + " !important; }"; }).join("") +
		"html.gh-cur #webamp .playlist-top, html.gh-cur #webamp .playlist-top .draggable, html.gh-cur #webamp #playlist-window-shade { cursor: grab !important; }" +
		"html.gh-cur.gh-dragging, html.gh-cur.gh-dragging *, html.gh-cur.gh-dragging #webamp .draggable, html.gh-cur.gh-dragging #webamp .draggable * { cursor: grabbing !important; }" +
		"html.gh-cur :disabled, html.gh-cur .register-send-wrap:has(:disabled), html.gh-cur .register-send-wrap:has(:disabled) *, html.gh-cur [aria-disabled=true], html.gh-cur [aria-disabled=true] * { cursor: " + svg("#777") + ", not-allowed !important; }" +
		".gh-tip { position: fixed; z-index: 2147483001; left: 0; top: 0; max-width: 270px; display: none; pointer-events: none; background: rgba(15,18,12,.97); border: 1px solid #2c3122; border-radius: 6px; padding: 5px 9px 6px; color: #e6ead8; font: 12px/1.35 system-ui, -apple-system, Segoe UI, sans-serif; text-align: left; box-shadow: 0 6px 22px rgba(0,0,0,.7); }" +
		".gh-tip.on { display: block; animation: gh-tip-in .16s steps(4, end); }" +
		".gh-tip .t { color: " + LIME + "; font-weight: 600; }" +
		".gh-tip .s { color: #8a917a; font-size: 11px; margin-top: 1px; }" +
		"@keyframes gh-tip-in { from { opacity: 0; } to { opacity: 1; } }" +
		".gh-menu { position: fixed; z-index: 2147483000; min-width: 210px; max-height: calc(100vh - 12px); overflow-y: auto; scrollbar-width: thin; display: none; background: rgba(15,18,12,.98); border: 1px solid #2c3122; border-radius: 8px; padding: 4px; color: #e6ead8; font: 12.5px/1.3 system-ui, -apple-system, Segoe UI, sans-serif; box-shadow: 0 8px 30px rgba(0,0,0,.7); user-select: none; -webkit-user-select: none; }" +
		".gh-menu .t { padding: 5px 9px 6px; color: " + LIME + "; font-weight: 600; border-bottom: 1px solid #1f2418; margin-bottom: 3px; white-space: nowrap; }" +
		".gh-menu .mi { padding: 5px 9px; border-radius: 5px; display: flex; justify-content: space-between; gap: 14px; white-space: nowrap; }" +
		".gh-menu .mi:hover { background: #1f2a12; color: #fff; }" +
		".gh-menu .mi .k { color: #8a917a; }" +
		".gh-menu .mi .two { display: flex; flex-direction: column; line-height: 1.15; }" +
		".gh-menu .mi .two small { color: #8a917a; font-size: 10.5px; }" +
		".gh-menu .mi.on .two small { color: " + TEAL + "; opacity: .8; }" +
		".gh-menu .sep { height: 1px; background: #1f2418; margin: 3px 4px; }" +
		".gh-menu .ft { padding: 4px 9px 3px; color: #5b6150; font-size: 11px; white-space: nowrap; }" +
		".gh-menu .hd { padding: 6px 9px 2px; color: #8a917a; font-size: 11px; letter-spacing: .5px; white-space: nowrap; }" +
		".gh-menu .mi.on { color: " + TEAL + "; }" +
		".gh-toast { position: fixed; z-index: 2147483000; left: 50%; bottom: 14px; transform: translateX(-50%); pointer-events: none; display: none; background: #12150e; border: 1px solid " + LIME + "; color: #e6ead8; border-radius: 8px; padding: 6px 12px; font: 12.5px system-ui, -apple-system, Segoe UI, sans-serif; }";
	document.head.appendChild(css);
	var html = document.documentElement;
	function applyCursor() { html.classList.toggle("gh-cur", opt.cursor); }
	applyCursor();
	// anything clickable gets the lime star instead: links, buttons and the
	// like by what they are (Safari's own styles don't give links a pointing
	// hand the page can see, only Firefox's do), anything else the page shows
	// a pointing hand over, and in the Hear page's cave, the torches
	var hot = null, sceneHot = false;
	// (and on the site, ⊂λ,ｍ⊙'s mark in the footer: the door to the listening post, since 11/04/2026 shown as one)
	var CLICKY = "a[href], button, [data-route], [data-gh-clicky], summary, label, select, input[type=checkbox], input[type=radio], input[type=range], [role=button], [role=slider], .gh-menu [role=menuitem]" + (HOST.clicky ? ", " + HOST.clicky : "") + (window.GHILLIE_FIELD_KIT ? "" : ", footer .camo");
	function disabled(t) { return !!t.closest(":disabled, [aria-disabled=true], .register-send-wrap:has(:disabled)"); }
	// (x, y given: a part of the page that knows where its own things are, [data-gh-hit] with a _ghHit(x, y, t), says
	// whether the hand is on one: the listening post's room, where a spot's box is bigger than what's drawn in it)
	function hotOf(t, x, y) {
		if (disabled(t) || (HOST.plain && t.matches && t.matches(HOST.plain))) return null;
		var gh = x != null && t.closest ? t.closest("[data-gh-hit]") : null; if (gh && gh._ghHit && !gh._ghHit(x, y, t)) return null;
		if (t.closest("#webamp, #webamp-context-menu")) return t.closest(AMP_HOT);
		return t.closest(CLICKY) || (getComputedStyle(t).cursor === "pointer" ? t : null);
	}
	function setHot(el) {
		if (el === hot) return;
		if (hot) hot.removeAttribute("data-gh-hot");
		hot = el;
		if (el) el.setAttribute("data-gh-hot", "");
		twinkle();
	}
	document.addEventListener("pointerover", function (e) {
		var t = e.target;
		sceneHot = false;
		setHot(opt.cursor && t && t.nodeType === 1 ? hotOf(t, e.clientX, e.clientY) : null);
	}, true);
	// (and as the hand moves over such a part, asked again: once a frame at most)
	var ghPend = null;
	document.addEventListener("pointermove", function (e) {
		if (!opt.cursor || sceneHot || !e.target || !e.target.closest || !e.target.closest("[data-gh-hit]")) return;
		if (!ghPend) requestAnimationFrame(function () { var q = ghPend; ghPend = null; if (q && q.t.isConnected) setHot(hotOf(q.t, q.x, q.y)); });
		ghPend = { t: e.target, x: e.clientX, y: e.clientY };
	}, { passive: true });
	// (a page that draws itself again under a still hand (a list redrawn, a panel arriving under it) gets no
	// pointerover until the hand moves: whatever's under it now is looked at again a frame later, so a new
	// clickable thing there takes the lime star at once, never the plain one or the system's own)
	// (its own names: the echoes below keep a lastX of their own in this same scope)
	var handX = -1, handY = -1, again = 0;
	document.addEventListener("pointermove", function (e) { if (isFinite(e.clientX) && isFinite(e.clientY)) { handX = e.clientX; handY = e.clientY; } }, { passive: true, capture: true });
	if (window.MutationObserver) new MutationObserver(function () {
		if (again || !(handX >= 0 && handY >= 0) || !opt.cursor || (hot && hot.isConnected)) return;
		again = requestAnimationFrame(function () {
			again = 0;
			if (hot && hot.isConnected || !(handX >= 0 && handY >= 0)) return;
			var el = document.elementFromPoint(handX, handY);
			if (el && !sceneHot) setHot(hotOf(el, handX, handY));
		});
	}).observe(document.documentElement, { childList: true, subtree: true });
	// (the torches are drawn on a canvas the pointer goes through, so they're
	// looked for as it moves: whatever it's over takes the lime star)
	document.addEventListener("pointermove", function (e) {
		if (!opt.cursor || (hot && !sceneHot) || !e.target || e.target.nodeType !== 1) return;
		var T = window.ghillieTorches, h = T && T.at ? T.at(e.clientX, e.clientY) : null;
		if (h && h.kind === "torch") { sceneHot = true; setHot(e.target); }
		else if (sceneHot) { sceneHot = false; setHot(null); }
	}, { passive: true, capture: true });
	// the things in Webamp that do something when clicked (it gives them all Winamp's arrow)
	var AMP_HOT = "button, input, select, a, [role=button], [role=slider], .track-cell, .playlist-action-buttons > div, #about, .gen-close, [id^='transmissions-']:not(#transmissions-modes), #playlist-shade-button, #playlist-close-button, #playlist-add-menu, #playlist-remove-menu, #playlist-selection-menu, #playlist-misc-menu, #playlist-list-menu, #playlist-scroll-up-button, #playlist-scroll-down-button, .playlist-scrollbar-handle, .context-menu li, #play, #pause, #stop, #next, #previous, #volume, #position";
	document.addEventListener("pointerdown", function (e) {
		if (e.button === 0 && e.target.closest("#webamp .playlist-top, #webamp #playlist-window-shade") && !hotOf(e.target)) html.classList.add("gh-dragging");
	}, true);
	function endDrag() { html.classList.remove("gh-dragging"); }
	document.addEventListener("pointerup", endDrag, true);
	document.addEventListener("pointercancel", endDrag, true);
	window.addEventListener("blur", endDrag);
	var tw = 0, twF = 0;
	function twinkle() {
		if (hot && !STILL) { if (!tw) { twF = 0; html_tw(0); tw = setInterval(function () { twF = (twF + 1) % HOT.length; html_tw(twF); }, 160); } }
		else if (tw) { clearInterval(tw); tw = 0; html_tw(0); }
	}

	// ---------------------------------------------------------------- echoes
	var P = 2, cv = document.createElement("canvas"), cx = cv.getContext("2d");
	cv.setAttribute("aria-hidden", "true");
	cv.style.cssText = "position:fixed;left:0;top:0;pointer-events:none;z-index:2147482000;image-rendering:pixelated;";
	var B4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
	function bay(x, y) { return (B4[(y & 3) * 4 + (x & 3)] + 0.5) / 16; }
	var W = 0, H = 0, trail = [], flies = [], marks = [], rings = [], mx = -99, my = -99, moved = false, running = false, last = -1, lastHot = false;
	function size() {
		W = Math.ceil(innerWidth / P); H = Math.ceil(innerHeight / P);
		BW = BH = 0;
	}
	// The layer only covers the part of the window the echoes are in this
	// step (BX, BY, BW, BH, in cells), moved there with a transform, rather
	// than the whole window: every time it changed, the browser redrew the
	// whole screen under it (the covers, the torches, everything), now only
	// that patch. It's a little bigger than the echoes need, so it can follow
	// them a while before it has to be made again; the cells land on the same
	// pixels of the window either way.
	var BX = 0, BY = 0, BW = 0, BH = 0, fresh = false;
	function fit(x0, y0, x1, y1) {
		x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(W, x1); y1 = Math.min(H, y1);
		var w = x1 - x0, h = y1 - y0, none = w <= 0 || h <= 0;     // (nothing this step: it stays where it is, empty)
		// made again only when the echoes outgrow it (half again as big, in
		// steps of 64 cells, so a sweep of the hand needs only a few), or
		// fresh for each new movement after it's been hidden (see frame)
		if (none ? !BW : (w > BW || h > BH || fresh)) {
			if (none) w = h = 1;
			var up = function (v) { return Math.ceil(v / 64) * 64; };
			var nw = fresh ? up(w + 24) : Math.max(BW, up(w * 1.5)), nh = fresh ? up(h + 24) : Math.max(BH, up(h * 1.5));
			nw = Math.min(W, nw); nh = Math.min(H, nh); fresh = false;
			if (nw !== BW || nh !== BH) {
				BW = nw; BH = nh;
				cv.width = BW; cv.height = BH; cv.style.width = BW * P + "px"; cv.style.height = BH * P + "px";
				cv.style.transform = "";                     // (placed again below)
			}
		}
		// (moved only once the echoes have left it: each move costs the page a restyle)
		if (!none && (x0 < BX || y0 < BY || x1 > BX + BW || y1 > BY + BH || !cv.style.transform)) {
			BX = Math.max(0, Math.min(W - BW, x0 - ((BW - w) >> 1))); BY = Math.max(0, Math.min(H - BH, y0 - ((BH - h) >> 1)));
			cv.style.transform = "translate(" + BX * P + "px," + BY * P + "px)";
		}
		cx.setTransform(1, 0, 0, 1, 0, 0);
		cx.clearRect(0, 0, BW, BH);
		cx.setTransform(1, 0, 0, 1, -BX, -BY);          // (drawn in the window's cells, as before)
	}
	function kick() { if (!running) { running = true; requestAnimationFrame(frame); } }
	document.addEventListener("pointermove", function (e) {
		if (e.pointerType && e.pointerType !== "mouse") return;
		mx = e.clientX; my = e.clientY; moved = true; lastHot = !!hot;
		if (opt.cursor && opt.echoes && !STILL) kick();
	}, { passive: true });
	document.addEventListener("pointerleave", function () { mx = -99; }, true);
	// The echoes step 30 times a second, twice the site's usual 15, so they
	// keep closer to the hand and the trail reads as one smooth stroke; each
	// one still lasts 0.6 s and sinks the same way as at 15 (set ECHO_HZ back
	// to 15 for the old steps exactly). The fireflies, the signal's ring and
	// the click crosses keep their own steps.
	var ECHO_HZ = 30, LIFE = Math.round(0.6 * ECHO_HZ), SINK = 7.5 / ECHO_HZ;   // (steps an echo lasts; cells it sinks a step)
	// the click crosses, frame for frame after Old School RuneScape's: a small
	// X that opens out to full size, then empties from the middle until only
	// its four tips are left, a tenth of a second each (o: fill, x: dark rim)
	var XFRAMES = [
		["xxx....xxx", "xoox..xoox", "xoooxxooox", ".xoooooox.", "..xoooox..", "..xoooox..", ".xoooooox.", "xoooxxooox", "xoox..xoox", "xxx....xxx"],
		["xxx........xxx", "xoox......xoox", "xooox....xooox", ".xooox..xooox.", "..xoooxxooox..", "...xoooooox...", "....xoooox....", "....xoooox....", "...xoooooox...", "..xoooxxooox..", ".xooox..xooox.", "xooox....xooox", "xoox......xoox", "xxx........xxx"],
		["xxx........xxx", "xoox......xoox", "xooox....xooox", ".xooox..xooox.", "..xox....xox..", "...x......x...", "..............", "..............", "...x......x...", "..xox....xox..", ".xooox..xooox.", "xooox....xooox", "xoox......xoox", "xxx........xxx"],
		["xxx........xxx", "xoox......xoox", "xox........xox", ".x..........x.", "..............", "..............", "..............", "..............", "..............", "..............", ".x..........x.", "xox........xox", "xoox......xoox", "xxx........xxx"]
	], XMS = 100;
	// whether a click lands on something that does something: what the cursor
	// already twinkles over, anything that looks clickable, Webamp's scope,
	// and the things drawn in the Hear page's scenes (a torch in the cave)
	function clickable(t, x, y) {
		if (t && t.closest && disabled(t)) return false;
		var gh = t && t.closest ? t.closest("[data-gh-hit]") : null; if (gh && gh._ghHit && !gh._ghHit(x, y, t)) return false;
		if (t && t.closest && hotOf(t, x, y)) return true;
		if (t && t.closest && t.closest("input, textarea, [contenteditable=''], [contenteditable=true]")) return true;
		if (t && t.nodeType === 1 && getComputedStyle(t).cursor === "pointer") return true;
		var T = window.ghillieTorches, h = T && T.at ? T.at(x, y) : null;
		return !!(h && h.kind === "torch");
	}
	document.addEventListener("pointerdown", function (e) {
		if (!opt.cursor || e.button !== 0 || (e.pointerType && e.pointerType !== "mouse")) return;
		marks.push({ x: Math.round(e.clientX / P), y: Math.round(e.clientY / P), t0: performance.now(), hot: clickable(e.target, e.clientX, e.clientY) });
		if (marks.length > 6) marks.shift();
		kick();
	}, true);
	var lastX = "", lastE = -1, cvHidden = false;
	function frame(ms) {
		var step = Math.floor(ms / (1000 / 15)), es = Math.floor(ms / (1000 / ECHO_HZ));     // stepped, like the rest of the site
		// (the crosses keep their own tenth-of-a-second frames, like the game's)
		marks = marks.filter(function (m) { return ms - m.t0 < XFRAMES.length * XMS; });
		var xk = marks.map(function (m) { return Math.floor(Math.max(0, ms - m.t0) / XMS); }).join();
		if (step !== last || es !== lastE || xk !== lastX) {
			var tick = step !== last, etick = es !== lastE;
			last = step; lastE = es; lastX = xk;
			if (!cv.parentNode) { size(); document.body.appendChild(cv); }
			if (cvHidden) { cv.style.visibility = ""; cvHidden = false; fresh = true; }
			if (etick) {
				trail.forEach(function (p) { p.age++; p.y += SINK; });
				trail = trail.filter(function (p) { return p.age < LIFE; });
			}
			if (etick && moved && opt.echoes && opt.cursor) {
				var gx = Math.round(mx / P), gy = Math.round(my / P), q = trail[trail.length - 1];
				// only where the hand has actually travelled a little
				if (!q || Math.abs(q.x - gx) + Math.abs(q.y - gy) > 3) trail.push({ x: gx, y: gy, age: 0, hot: lastHot });
				moved = false;
			}
			if (tick) flies.forEach(function (f) { f.age++; f.x += f.vx; f.y += f.vy; f.vx += (Math.random() - 0.5) * 0.4; f.vy -= 0.02; });
			flies = flies.filter(function (f) { return f.age < f.life; });
			if (tick) rings.forEach(function (g) { g.age++; });
			rings = rings.filter(function (g) { return g.age < 22; });
			// where this step draws: the layer is fitted round it
			var bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9;
			function box(a, b, c, d) { if (a < bx0) bx0 = a; if (b < by0) by0 = b; if (c > bx1) bx1 = c; if (d > by1) by1 = d; }
			trail.forEach(function (p) { if (p.age) { var py = Math.round(p.y); box(p.x - 4, py - 4, p.x + 5, py + 5); } });
			flies.forEach(function (f) { var X = Math.round(f.x), Y = Math.round(f.y); box(X - 2, Y - 2, X + 3, Y + 3); });
			rings.forEach(function (g) { var R = 3 + g.age * 5; box(Math.floor(g.x - R) - 3, Math.floor(g.y - R) - 3, Math.ceil(g.x + R) + 4, Math.ceil(g.y + R) + 4); });
			marks.forEach(function (m) { box(m.x - 9, m.y - 9, m.x + 10, m.y + 10); });
			fit(bx0, by0, bx1, by1);
			for (var k = 0; k < trail.length; k++) {
				var p = trail[k];
				if (p.age === 0) continue;                // the newest is under the cursor itself
				var left = 1 - p.age / LIFE, py = Math.round(p.y);
				cx.fillStyle = p.age < LIFE / 2 ? (p.hot ? LIME : "#d8dcc8") : (p.hot ? TEAL : "#6f7566");
				for (var s = 0; s < STAR.length; s++) {
					// each echo shrinks back into its core as it goes, the last of it thinning through the dither
					var sx = STAR[s][0], sy = STAR[s][1], X = p.x + sx, Y = py + sy;
					if (Math.max(Math.abs(sx), Math.abs(sy)) <= 3 * left + 0.6 && (left > 0.45 || bay(X, Y) < left * 1.9)) cx.fillRect(X, Y, 1, 1);
				}
			}
			cx.fillStyle = LIME;
			flies.forEach(function (f) {
				var u = f.age / f.life, b = Math.sin(Math.PI * Math.min(1, u * 1.4)) * (0.5 + 0.5 * Math.sin(f.age * 0.5 + f.ph));
				var X = Math.round(f.x), Y = Math.round(f.y);
				if (b < 0.2) return;
				cx.fillRect(X, Y, 1, 1);
				if (b > 0.75) [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) { if (bay(X + d[0], Y + d[1]) < 0.5) cx.fillRect(X + d[0], Y + d[1], 1, 1); });
			});
			// a signal: a ring of small stars spreading out from the click, thinning as it goes
			rings.forEach(function (g) {
				var R = 3 + g.age * 5, left = 1 - g.age / 22, n = Math.max(8, Math.round(R / 3));
				cx.fillStyle = g.age < 8 ? LIME : TEAL;
				for (var k = 0; k < n; k++) {
					var X = Math.round(g.x + R * Math.cos(k / n * 6.283)), Y = Math.round(g.y + R * Math.sin(k / n * 6.283));
					[[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d, j) { if (j === 0 || bay(X + d[0], Y + d[1]) < left * 0.8) cx.fillRect(X + d[0], Y + d[1], 1, 1); });
				}
			});
			// the click crosses: hot pink where the click landed on something that
			// does something (OSRS's red), lime on the bare page (OSRS's yellow,
			// which the site doesn't use)
			marks.forEach(function (m) {
				var F = XFRAMES[Math.min(XFRAMES.length - 1, Math.floor(Math.max(0, ms - m.t0) / XMS))], h = F.length, ox = m.x - (h >> 1), oy = m.y - (h >> 1);
				for (var yy = 0; yy < h; yy++) for (var xx = 0; xx < h; xx++) {
					var ch = F[yy].charAt(xx);
					if (ch === ".") continue;
					cx.fillStyle = ch === "x" ? "#000" : (m.hot ? "#ff5fb4" : LIME);
					cx.fillRect(ox + xx, oy + yy, 1, 1);
				}
			});
		}
		if (trail.length || flies.length || marks.length || rings.length || moved) requestAnimationFrame(frame);
		else { cx.setTransform(1, 0, 0, 1, 0, 0); cx.clearRect(0, 0, BW, BH); cv.style.visibility = "hidden"; cvHidden = true; running = false; }   // (an empty layer is hidden, so the browser stops compositing it every frame)
	}
	addEventListener("resize", function () { if (cv.parentNode) size(); });

	// ---------------------------------------------------------------- tooltips
	// After a moment's rest, a small box by the hand says what something is,
	// in the menu's style: a lime line and a quieter one under it. It takes
	// over the browser's own title boxes (the title is held aside while the
	// pointer is on it, then put back). A few things that aren't elements
	// have them too: on the Hear page the moon, the stars, the clouds and the
	// torches (torches.js says what's under the hand).
	var tip = document.createElement("div");
	tip.className = "gh-tip"; tip.setAttribute("aria-hidden", "true");
	var tipKey = "", tipT = 0, tipUp = false, warmUntil = 0, tipX = 0, tipY = 0, tipOver = null, held = null;
	var NAV = {
		about: ["about", "who keeps watch over the subject"], sightings: ["sightings", "case files and field reports"],
		Hear: ["Hear", "the recovered transmissions"], think: ["think", "notes toward a theory · not yet declassified"],
		grimoire: ["grimoire", "the reading list, and the register"], dossier: ["dossier", "the subject's file, for the press"],
		Outside: ["Outside", "where the subject draws its power"]
	};
	var PHASES = ["new moon", "waxing crescent", "first quarter", "waxing gibbous", "full moon", "waning gibbous", "last quarter", "waning crescent"];
	function days(d) { d = Math.round(d); return d <= 0 ? "tonight" : d === 1 ? "in a day" : "in " + d + " days"; }
	function moonTip(k) {
		if (k.full) return ["the moon", "always full, here"];
		var ph = k.phase, ill = Math.round((1 - Math.cos(2 * Math.PI * ph)) / 2 * 100), name = PHASES[Math.floor(ph * 8 + 0.5) % 8];
		var next = ph < 0.5 ? "full " + days((0.5 - ph) * 29.53) : "new " + days((1 - ph) * 29.53);
		var sub = ill + "% lit · " + next;
		if (k.grow > 0.3) return ["the moon, drawn out to full", "by your looking · " + name + " tonight"];
		if (k.cloudMoon > 0.5) sub += " · behind a cloud";
		return ["the moon · " + name, sub];
	}
	function skyTip(x, y) {
		var T = window.ghillieTorches;
		if (!T || !T.at) return null;
		var h = T.at(x, y);
		if (!h) return null;
		if (h.kind === "moon") return moonTip(T.sky());
		if (h.kind === "star") return ["a star", "its light left it long before the subject arrived"];
		if (h.kind === "cloud") return ["a passing cloud", "the moon dims as it goes over"];
		if (h.kind === "torch") return ["a torch", h.playing ? "it feeds on the low end" : "it burns lower when nobody moves"];
		return null;
	}
	function words(el) {
		for (var n = 0, e = el; e && e.nodeType === 1 && n < 6; e = e.parentNode, n++) {
			if (e.id === "outside-reading" || e.classList.contains("gh-menu")) return null;      // (the Outside page has its own)
			var own = e.getAttribute("data-gh-tip");
			if (own) { var p = own.split("|"); return [p[0], p[1] || ""]; }
			if (e.matches(".register-send:disabled, .register-send-wrap:has(:disabled)")) { var rn = document.getElementById("register-send-note"); return ["leave your mark", (rn && rn.textContent.trim()) || "tick the box above first"]; }
			if (e.id === "ghillie" && e.closest("#landing")) return ["the subject", "step inside"];
			if (e.id === "transmissions-launch") return ["intercepted transmissions", "open the receiver · some arrive whole, others in fragments"];
			if (/^btn-playpause-/.test(e.id)) return [/pause/i.test(e.getAttribute("aria-label") || "") ? "hold the transmission" : "play the transmission", ""];
			if (e.classList.contains("tlog-bar")) { var a = e.parentNode && e.parentNode.getAttribute("aria-label"); return [a || "the log", "drag it anywhere · + to unfold it"]; }
			if (e.tagName === "A") {
				var r = e.getAttribute("data-route");
				if (r && e.querySelector("img")) {
					var N = window.ghillieHoverFx && window.ghillieHoverFx.SETTINGS && window.ghillieHoverFx.SETTINGS.notes && window.ghillieHoverFx.SETTINGS.notes[r];
					if (N) return [N[0][0] + " · " + N[0][1], N[1][0] + " · click to Hear it"];
				}
				var path = r || (e.host === location.host ? (/\/home\.html$/.test(e.pathname) && e.hash ? e.hash.slice(1) : e.pathname.replace(/^\/|\.html$/g, "")) : "");
				if (NAV[path]) return NAV[path];
				if (e.host && e.host !== location.host) return [e.getAttribute("aria-label") || held && held.t || e.textContent.trim().slice(0, 40) || e.host, (e.closest(".stream-links") ? "" : "a path Outside · ") + e.host.replace(/^www\./, "")];   // (the songs' streaming badges: just where it goes)
			}
			if (held && held.el === e) return [held.t, ""];
			if (e.tagName === "IMG" && e.alt && e.closest(".sighting-report, .sighting-photo-placeholder")) return ["evidence", e.alt];
		}
		return null;
	}
	function placeTip() {
		var r = tip.getBoundingClientRect(), x = tipX + 16, y = tipY + 20;
		if (x + r.width > innerWidth - 6) x = tipX - r.width - 10;
		if (y + r.height > innerHeight - 6) y = tipY - r.height - 12;
		tip.style.transform = "translate(" + Math.max(4, x) + "px," + Math.max(4, y) + "px)";
	}
	function hideTip() { clearTimeout(tipT); if (tipUp) { tip.classList.remove("on"); tipUp = false; warmUntil = performance.now() + 600; } tipKey = ""; }
	function showTip(w) {
		tip.innerHTML = "";
		var a = document.createElement("div"); a.className = "t"; a.textContent = w[0]; tip.appendChild(a);
		if (w[1]) { var b = document.createElement("div"); b.className = "s"; b.textContent = w[1]; tip.appendChild(b); }
		if (!tip.parentNode) document.body.appendChild(tip);
		tip.classList.add("on"); tipUp = true; placeTip();
	}
	function lookTip() {
		if (menu.style.display === "block" || !tipOver) return hideTip();
		var w = words(tipOver) || skyTip(tipX, tipY), key = w ? w.join("|") : "";
		if (key === tipKey) { if (tipUp) placeTip(); return; }
		hideTip(); tipKey = key;
		if (!w) return;
		// quick to follow on from another one, a little patient otherwise
		tipT = setTimeout(function () { showTip(w); }, performance.now() < warmUntil ? 60 : 380);
	}
	var tipRaf = 0;
	if (HOST.tips !== false) {
		document.addEventListener("pointermove", function (e) {
			if (e.pointerType && e.pointerType !== "mouse") return;
			tipX = e.clientX; tipY = e.clientY; tipOver = e.target;
			if (!tipRaf) tipRaf = requestAnimationFrame(function () { tipRaf = 0; lookTip(); });
		}, { passive: true, capture: true });
		document.addEventListener("pointerover", function (e) {
			var t = e.target;
			if (held && held.el !== t && !(held.el.contains && held.el.contains(t))) { held.el.setAttribute("title", held.t); held = null; }
			var tt = t && t.closest && t.closest("[title]");
			if (tt && tt.getAttribute("title") && !(tt.closest("#outside-reading"))) { held = { el: tt, t: tt.getAttribute("title") }; tt.removeAttribute("title"); }
		}, true);
		document.addEventListener("pointerdown", hideTip, true);
		document.documentElement.addEventListener("pointerleave", function () { tipOver = null; hideTip(); });   // (leaving the window)
		addEventListener("scroll", hideTip, { passive: true });
		addEventListener("blur", hideTip);
	}

	// ---------------------------------------------------------------- the menu
	var menu = document.createElement("div"), toastEl = document.createElement("div");
	menu.className = "gh-menu"; toastEl.className = "gh-toast";
	menu.setAttribute("role", "menu");
	function toast(t) { toastEl.textContent = t; toastEl.style.display = "block"; clearTimeout(toastEl._t); toastEl._t = setTimeout(function () { toastEl.style.display = "none"; }, 2400); }
	function close() { menu.style.display = "none"; }
	function copy(text, said) {
		function done() { toast(said); }
		if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
		function fallback() {
			var ta = document.createElement("textarea"); ta.value = text; ta.style.cssText = "position:fixed;opacity:0;";
			document.body.appendChild(ta); ta.select();
			try { document.execCommand("copy"); done(); } catch (e) { toast("couldn't copy that"); }
			ta.remove();
		}
	}
	// the field notes and the random paths (and the tab's lines above): Jace's, kept on the dashboard (site controls → the lists)
	/* settings: written by the release-kit dashboard (site controls → the lists → field notes; change them there, not here) */
	var NOTES = [
		"field note: the subject was not where it was.",
		"field note: transmission received at 140 bpm. the ground answered at the same rate.",
		"field note: sightings cluster where the low end is loudest.",
		"field note: the subject does not hide. it agrees with its surroundings.",
		"field note: three witnesses, three descriptions. all of them correct.",
		"field note: the recording contains more than was recorded.",
		"field note: counted the trees twice. different numbers.",
		"field note: some of the archive is written to be felt, not read.",
		"field note: the moon was full while we looked at it. it was not full before.",
		"field note: Outside is not a place. it is a direction.",
		"field note: the signal is strongest in the dark between things.",
		"field note: lowered the volume. the transmission came closer.",
		"field note: the observer is also on file."
	];
	/* end settings */
	/* settings: written by the release-kit dashboard (site controls → the lists → random paths; change them there, not here) */
	var PATHS = ["about", "sightings", "Hear", "think", "grimoire", "deja-vu", "mud", "dossier", "Outside"];
	/* end settings */
	function go(path) {
		// as a real link, so the page breaks up into the dither on the way out like any other
		// (on outside.wiki's copy of the Outside page, 11/14/2026, the site's paths are ghillie.wiki's, not outside.wiki's)
		var site = document.documentElement.hasAttribute("data-outside-wiki") ? "https://ghillie.wiki" : "";
		var l = document.createElement("a"); l.href = site + "/" + path; l.style.display = "none";
		document.body.appendChild(l); l.click(); l.remove();
	}
	function release(x, y) {
		for (var k = 0; k < 3 + Math.floor(Math.random() * 3); k++)
			flies.push({ x: x / P + (Math.random() - 0.5) * 6, y: y / P + (Math.random() - 0.5) * 6, vx: (Math.random() - 0.5) * 1.6, vy: -0.3 - Math.random() * 0.8, age: 0, life: 40 + Math.random() * 50, ph: Math.random() * 6 });
		kick();
	}
	// what the menu lends a host's own items
	var KIT = {
		release: function (x, y) { release(x, y); },
		swarm: function () { for (var k = 0; k < 9; k++) release(Math.random() * innerWidth, innerHeight * (0.15 + 0.8 * Math.random())); },
		signal: function (x, y) { rings.push({ x: x / P, y: y / P, age: 0 }); kick(); },
		note: function () { toast(NOTES[Math.floor(Math.random() * NOTES.length)]); },
		copy: function (text, said) { copy(text, said); },
		toast: function (t) { toast(t); }
	};
	function open(e) {
		hideTip();
		var own = null;
		if (HOST.menu) { try { own = HOST.menu(e, KIT) || []; } catch (err) { own = []; } }      // (a host's menu never falls back to the site's paths)
		var items = own ? own.slice() : siteItems(e);
		// (a site page's own items for what's under the hand, before the site's: window.ghilliePageMenu(e) gives a list
		// in the host's form, or nothing; the listening post's receiver screen, 11/04/2026)
		// (or several, window.ghilliePageMenus: the site's player's and the room's; the first with something to say)
		if (!own) {
			var fns = (window.ghilliePageMenus || []).concat(window.ghilliePageMenu ? [window.ghilliePageMenu] : []), pg = null;
			for (var fi = 0; fi < fns.length && !(pg && pg.length); fi++) { try { pg = fns[fi](e); } catch (err) { pg = null; } }
			if (pg && pg.length) items = pg.concat([null], items);
		}
		items.push(null);
		if (opt.cursor && !STILL) items.push(["echoes", function () { opt.echoes = !opt.echoes; save("echoes", opt.echoes); toast(opt.echoes ? "echoes on" : "echoes off"); }, opt.echoes ? "on" : "off"]);
		items.push(["the subject's cursor", function () { opt.cursor = !opt.cursor; save("cursor", opt.cursor); applyCursor(); sceneHot = false; setHot(null); toast(opt.cursor ? "the subject's cursor" : "your own cursor"); }, opt.cursor ? "on" : "off"]);
		menu.innerHTML = "";
		var ti = document.createElement("div"); ti.className = "t"; ti.textContent = HOST.title || "✼ field kit ✼"; menu.appendChild(ti);
		items.forEach(function (it) {
			var d = document.createElement("div");
			if (!it) { d.className = "sep"; menu.appendChild(d); return; }
			if (it.head) { d.className = "hd"; d.textContent = it.head; menu.appendChild(d); return; }
			d.className = "mi" + (it[3] ? " on" : ""); d.setAttribute("role", "menuitem");
			// (a name can be two: a lore name over a plain one, {lore, plain}, as the dashboard's places are)
			if (it[0] && typeof it[0] === "object") {
				var two = document.createElement("span"); two.className = "two"; two.textContent = it[0].lore || it[0].plain || "";
				if (it[0].lore && it[0].plain) { var sm = document.createElement("small"); sm.textContent = it[0].plain; two.appendChild(sm); }
				d.appendChild(two);
			} else d.textContent = it[0];
			if (it[2]) { var k = document.createElement("span"); k.className = "k"; k.textContent = it[2]; d.appendChild(k); }
			d.addEventListener("click", function (ev) { ev.stopPropagation(); close(); it[1](); });
			menu.appendChild(d);
		});
		var ft = document.createElement("div"); ft.className = "ft"; ft.textContent = "shift + right-click: your browser's menu"; menu.appendChild(ft);
		if (!menu.parentNode) { document.body.appendChild(menu); document.body.appendChild(toastEl); }
		menu.style.display = "block"; menu.style.left = "0px"; menu.style.top = "0px";
		var r = menu.getBoundingClientRect();
		menu.style.left = Math.max(4, Math.min(e.clientX, innerWidth - r.width - 6)) + "px";
		menu.style.top = Math.max(4, Math.min(e.clientY, innerHeight - r.height - 6)) + "px";
	}
	// the site's own items
	function siteItems(e) {
		var t = e.target, link = t.closest && t.closest("a[href]"), img = t.closest && t.closest("img"), sel = String(getSelection() || "").trim();
		var items = [];
		if (sel) items.push(["copy the selection", function () { copy(sel, "copied"); }]);
		if (link) {
			items.push(["open in a new window", function () { window.open(link.href, "_blank", "noopener"); }]);
			items.push(["copy this path", function () { copy(link.href, "path copied"); }]);
		}
		if (img && img.currentSrc) items.push(["view the fragment alone", function () { window.open(img.currentSrc, "_blank", "noopener"); }]);
		items.push(["copy these coordinates", function () { copy(location.href, "coordinates copied"); }]);
		items.push(null);
		items.push(["release a firefly", function () { release(e.clientX, e.clientY); }]);
		items.push(["release the swarm", function () { for (var k = 0; k < 9; k++) release(Math.random() * innerWidth, innerHeight * (0.15 + 0.8 * Math.random())); }]);
		items.push(["send a signal", function () { rings.push({ x: e.clientX / P, y: e.clientY / P, age: 0 }); kick(); }]);
		// (on outside.wiki, only what belongs there: ghillie.wiki's field notes, its sightings and its random paths left out;
		// 11/21/2026, round nine, Jace: "get rid of the options on the general right click menu that are irrelevant to
		// Outside.wiki")
		var OUTSIDE = document.documentElement.hasAttribute("data-outside-wiki") || /(^|\.)outside\.wiki$/.test(location.hostname);
		if (!OUTSIDE) items.push(["read a field note", function () { toast(NOTES[Math.floor(Math.random() * NOTES.length)]); }]);
		if (!OUTSIDE) items.push(["file a field report", function () { go("sightings"); }]);
		var T = window.ghillieTorches, tc = document.querySelector("canvas.torch-wall");
		if (T && T.mix && tc && tc.style.display !== "none" && tc.getBoundingClientRect().width > 0) {
			var inForest = T.get().scene === "forest" || (T.get().scene === "cycle" && T.mix() > 0.5);
			// Hold the visitor's choice for this page only; never save it.
			items.push([inForest ? "back to the passages" : "call the forest", function () { T.set({ scene: inForest ? "cave" : "forest" }); }]);
			// (for anyone who won't wait for the light far down the forest: the listening post)
			if (window.ghillieToPost) items.push(["follow the light in the forest", function () { window.ghillieToPost(); }]);
		}
		if (!OUTSIDE) items.push(["take a random path", function () {
			var here = location.pathname.replace(/^\/|\.html$/g, "") + location.hash.replace("#", "/");
			var p = PATHS.filter(function (x) { return here.indexOf(x) < 0; });
			go(p[Math.floor(Math.random() * p.length)]);
		}]);
		return items;
	}
	document.addEventListener("contextmenu", function (e) {
		if (e.defaultPrevented || e.shiftKey) return;     // (the dashboard's site editor already took it, or they want the browser's)
		var t = e.target;
		if (t && t.closest && t.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], iframe")) return;
		if (menu.contains(t)) { e.preventDefault(); return; }
		e.preventDefault();
		open(e);
	});
	document.addEventListener("pointerdown", function (e) { if (menu.style.display === "block" && !menu.contains(e.target)) close(); }, true);
	addEventListener("keydown", function (e) { if (e.key === "Escape") close(); });
	addEventListener("blur", close);
	addEventListener("scroll", close, { passive: true });

	// ------------------------------------------------ a dragged panel's echo (11/04/2026, Jace)
	// While a panel is dragged (the transmission log, the revision log, the Outside page's table of contents), faint
	// outlines of its edge trail behind it where it just was, in its own border's colour, in the site's 2 px cells,
	// thinning out through the dither as they go (ECHO_MS). The panel's script calls window.ghillieDragEcho(panel) as it
	// moves it. With the echoes switched off (the menu's "echoes") or reduced motion, none.
	// (11/04/2026, Jace still saw none: they were laid every 32 ms, so at a hand's pace, a few px a frame, they all
	// landed within a few px of the panel and hid under it or smeared into a thicker edge. Now one is laid each time
	// the panel has gone ECHO_GAP px from the last, like the cursor's own echoes, so they stand apart at any speed)
	var ECHO_MS = 600, ECHO_GAP = 18, echoes = [], ecv = null, ex = null, eRaf = 0, eLast = 0, eAt = null;
	window.ghillieDragEcho = function (el) {
		if (STILL || !opt.echoes || !el || !el.getBoundingClientRect) return;
		var now = performance.now(), r = el.getBoundingClientRect();
		// (a new drag, or one picked up again after a pause, starts its spacing over from where the panel is)
		if (!eAt || eAt.el !== el || now - eLast > 300) eAt = { el: el, x: r.left, y: r.top };
		eLast = now;
		if (Math.abs(r.left - eAt.x) + Math.abs(r.top - eAt.y) < ECHO_GAP) return;
		// (laid where the panel was a step ago, not where it is now: the newest echo shows at once instead of under it)
		var ox = eAt.x, oy = eAt.y; eAt.x = r.left; eAt.y = r.top;
		var cs = getComputedStyle(el), z = parseInt(cs.zIndex, 10);
		if (!ecv) {
			ecv = document.createElement("canvas"); ecv.className = "gh-echo"; ecv.setAttribute("aria-hidden", "true");
			ecv.style.cssText = "position:fixed;left:0;top:0;pointer-events:none;image-rendering:pixelated;";
			ex = ecv.getContext("2d");
		}
		// (just under the panel: an echo where it is now stays hidden under it)
		ecv.style.zIndex = String(isFinite(z) ? Math.max(0, z - 1) : 0);
		if (!ecv.isConnected) document.body.appendChild(ecv);
		echoes.push({ x: ox, y: oy, w: r.width, h: r.height, c: cs.borderTopColor || "#b9ff00", t: now });
		if (echoes.length > 24) echoes.shift();
		if (!eRaf) eRaf = requestAnimationFrame(drawEchoes);
	};
	function drawEchoes(t) {
		eRaf = 0;
		var W = Math.ceil(innerWidth / P), H = Math.ceil(innerHeight / P);
		if (ecv.width !== W || ecv.height !== H) { ecv.width = W; ecv.height = H; ecv.style.width = W * P + "px"; ecv.style.height = H * P + "px"; }
		ex.clearRect(0, 0, W, H);
		var now = performance.now();
		echoes = echoes.filter(function (e) { return now - e.t < ECHO_MS; });
		echoes.forEach(function (e) {
			// (each a little fainter than the last, all thinning to nothing; a cell of its edge shows while the Bayer
			// order is under what's left of it)
			var left = 1 - (now - e.t) / ECHO_MS, a = 0.9 * Math.pow(left, 1.3);
			var x0 = Math.round(e.x / P), y0 = Math.round(e.y / P), x1 = Math.round((e.x + e.w) / P) - 1, y1 = Math.round((e.y + e.h) / P) - 1;
			ex.fillStyle = e.c;
			for (var X = x0; X <= x1; X++) { if (bay(X, y0) < a) ex.fillRect(X, y0, 1, 1); if (bay(X, y1) < a) ex.fillRect(X, y1, 1, 1); }
			for (var Y = y0 + 1; Y < y1; Y++) { if (bay(x0, Y) < a) ex.fillRect(x0, Y, 1, 1); if (bay(x1, Y) < a) ex.fillRect(x1, Y, 1, 1); }
		});
		if (echoes.length) eRaf = requestAnimationFrame(drawEchoes); else ex.clearRect(0, 0, W, H);
	}
})();

// ---------------------------------------------------------------- the door to the listening post (11/02/2026)
// ⊂λ,ｍ⊙'s mark in the footer ("2024 — 2026 ⊂λ,ｍ⊙", every page) is the organisation's, and the organisation's post is
// behind it: a click on a computer, or a press and hold (0.7 s, the finger kept still) on a touch screen, and the page
// breaks up into the listening post (listen.html, ghillie.wiki/listen: the researcher's room; dashboard-layout.md, section 10).
// The cursor shows it can be clicked (the lime star, twinkling, as over any link: Jace, 11/04/2026); the tooltips say
// nothing. Not on the dashboard (it has the room).
if (!window.GHILLIE_FIELD_KIT) (function () {
	var HOLD_MS = 700;
	function mark(t) { return t && t.closest && t.closest("footer .camo"); }
	function enter() {
		if (/\/listen(\.html)?$/.test(location.pathname)) return;
		// (on the one page, its own section since 11/04/2026: the sections' dissolve, nothing reloaded)
		if (document.getElementById("section-listen")) { if (location.hash !== "#listen") location.hash = "listen"; return; }
		var a = document.createElement("a");
		a.href = document.documentElement.hasAttribute("data-outside-wiki") ? "https://ghillie.wiki/listen" : "listen";   // (outside.wiki's copy of Outside)
		a.style.display = "none";
		document.body.appendChild(a); a.click(); a.remove();     // (through a link: the page breaks up as it leaves, dissolve.js)
	}
	// (a hand on the mark: the room's scripts start coming, listening-post.js, so it's sooner there)
	document.addEventListener("pointerover", function (e) { if (mark(e.target) && window.ghilliePostWarm) window.ghilliePostWarm(); }, { passive: true });
	document.addEventListener("click", function (e) {
		if (e.button !== 0 || e.defaultPrevented || !mark(e.target)) return;
		if (e.pointerType === "touch" || e.pointerType === "pen") return;            // (touch: the hold, below)
		enter();
	});
	var hold = 0, x0 = 0, y0 = 0;
	document.addEventListener("pointerdown", function (e) {
		if (e.pointerType === "mouse" || !mark(e.target)) return;
		x0 = e.clientX; y0 = e.clientY;
		clearTimeout(hold); hold = setTimeout(enter, HOLD_MS);
	}, { passive: true });
	document.addEventListener("pointermove", function (e) { if (hold && Math.abs(e.clientX - x0) + Math.abs(e.clientY - y0) > 10) { clearTimeout(hold); hold = 0; } }, { passive: true });
	["pointerup", "pointercancel"].forEach(function (ev) { document.addEventListener(ev, function () { clearTimeout(hold); hold = 0; }, { passive: true }); });
	// (a long press would also select the mark's text or open the phone's own menu over it: neither, on the mark)
	var st = document.createElement("style");
	// (hot pink while a hand is over it, and only then, 11/04/2026: a device that really hovers; a tap's hover can stick)
	st.textContent = "footer .camo{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}html:not(.gh-cur) footer .camo{cursor:pointer}" +
		"@media (hover:hover) and (pointer:fine){footer .camo:hover{color:hotpink}}";
	document.head.appendChild(st);
	window.ghillieToPost = enter;                                      // (the right-click menu's way in, on Hear)

	// ------------------------------------------------ the light in the forest (the Hear page, a computer), and a beacon
	// (11/04/2026, Jace: on every tab of the navbar, in the same spot as in the forest: there it's no longer a light among
	// the trees but a light floating in the black, "a beacon". The spot is the forest's, remembered as a share of the
	// window (in the visitor's browser) once it's been worked out; on a tab where something of the page is under it, no
	// light there)
	// As a visitor's stillness lets the page decay (dissolve.js's idle) while the forest is showing, a lit window
	// surfaces far down the right-hand passage, cell by cell out of the black, over the decay as the stillness line
	// is: someone is up. Once lit it lingers a while after the visitor moves (LINGER_S, then fades over FADE_S), so
	// they can reach it, and holds while it's pointed at; a click goes in. Reduced motion has no decay, so no light.
	var LINGER_S = 9, FADE_S = 3, CELL = 2, CW = 12, CH = 16;
	var sec = document.getElementById("section-Hear");
	if (!sec || !window.matchMedia || matchMedia("(prefers-reduced-motion: reduce)").matches || !matchMedia("(hover: hover) and (pointer: fine)").matches) return;
	var B8 = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
		3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21];
	var cv = document.createElement("canvas"), x = null, lit = 0, held = 0, over = false, last = 0, raf = 0;
	cv.width = CW; cv.height = CH;
	var TIPS = { forest: ["a light in the forest", "someone is up"], void: ["a beacon", "someone is up"] }, shownAs = "";
	function tipFor(m) { if (m === shownAs || !TIPS[m]) return; shownAs = m; cv.setAttribute("data-gh-tip", TIPS[m].join("|")); cv.setAttribute("aria-label", TIPS[m][0]); }
	tipFor("forest");
	cv.style.cssText = "position:fixed;z-index:901;width:" + CW * CELL + "px;height:" + CH * CELL + "px;image-rendering:pixelated;display:none;cursor:pointer;";
	// (it's in its place, unseen, whenever the forest shows: a hand finding its spot draws it out of the dark at once,
	// before any stillness has, Jace 11/04/2026)
	cv.addEventListener("pointerenter", function () { over = true; if (!raf) raf = requestAnimationFrame(tick); if (window.ghilliePostWarm) window.ghilliePostWarm(); });
	cv.addEventListener("pointerleave", function () { over = false; });
	// (clicked: it breaks up with the page as the page goes, on the dissolve's own clock, gone by the time "tuning in"
	// comes up; and never over the listening post: Jace, 11/04/2026)
	var leaving = 0, leaveFrom = 0;
	cv.addEventListener("click", function () { if (lit > 0.4) { leaving = performance.now(); leaveFrom = lit; over = false; held = 0; enter(); } });
	// where it can be: in the forest on the Hear page ("forest"), on another tab of the navbar in the black ("void")
	var NAV = ["about", "sightings", "Hear", "think", "grimoire"];
	function mode() {
		var r = document.documentElement.getAttribute("data-section");
		if (r === "Hear") return forest() ? "forest" : null;
		var el = NAV.indexOf(r) >= 0 ? document.getElementById("section-" + r) : null;
		return el && el.offsetParent ? "void" : null;
	}
	function forest() {
		var T = window.ghillieTorches, wall = document.querySelector("canvas.torch-wall");
		if (!sec.offsetParent || !T || !T.get || !wall || wall.style.display === "none") return false;
		var sc = T.get().scene;
		return sc === "forest" || (sc === "cycle" && T.mix && T.mix() > 0.5);
	}
	// far down the right-hand passage: a little way out from the covers' right edge, a little under the middle, and
	// never on a tree (Jace, 11/04/2026: at 1440p it sat on a trunk once the trees came back): from there it looks
	// outward, a cell either way at a time and then a little up or down, for the nearest spot with no tree showing in
	// it or within PAD of it (as far as a fifth of the window up or down: the right-hand trees stand close) (torches.js's treeIn). Nowhere clear, or the forest not built yet: no light. Worked out
	// again only when the window, the covers or the forest change
	var PAD = 4, spot = { key: "", x: 0, y: 0, ok: false, at: 0 };
	function place() {
		var r = null, T = window.ghillieTorches;
		Array.prototype.forEach.call(sec.querySelectorAll("a img"), function (im) {
			var b = im.getBoundingClientRect();
			if (b.width && (!r || b.right > r.right)) r = b;
		});
		if (!r || !T || !T.treeIn) return false;
		var vw = document.documentElement.clientWidth, vh = innerHeight, key = vw + "x" + vh + "@" + Math.round(r.right) + "," + Math.round(r.top);
		var now = performance.now();
		if (key !== spot.key || (!spot.ok && now - spot.at > 1500)) {
			spot.key = key; spot.at = now; spot.ok = false;
			var w = CW * CELL, h = CH * CELL, lo = r.right + 24, hi = vw - w - 24, bx = r.right + (vw - r.right) * 0.24, by = vh * 0.52, known = true;
			var ys = [0, -0.04, 0.04, -0.08, 0.08, -0.12, 0.12, 0.16, -0.16, 0.2, -0.2];
			search: for (var q = 0; q < ys.length; q++) {
				var y = Math.round((by + ys[q] * vh) / CELL) * CELL;
				for (var d = 0; d <= Math.max(bx - lo, hi - bx); d += CELL) {
					for (var sg = 0; sg < (d ? 2 : 1); sg++) {
						var xx = Math.round((bx + (sg ? -d : d)) / CELL) * CELL;
						if (xx < lo || xx > hi) continue;
						var t = T.treeIn(xx - PAD, y - PAD, xx + w + PAD, y + h + PAD);
						if (t === null) { known = false; break search; }
						if (!t) { spot.x = xx; spot.y = y; spot.ok = true; break search; }
					}
				}
			}
			if (!known) spot.key = "";                       // (the forest not built yet: asked again next time)
		}
		if (!spot.ok) return false;
		cv.style.left = spot.x + "px"; cv.style.top = spot.y + "px";
		if (spot.x !== saved.x || spot.y !== saved.y) { saved = { x: spot.x, y: spot.y }; try { localStorage.setItem("gh-beacon-at", JSON.stringify({ fx: spot.x / vw, fy: spot.y / vh })); } catch (e) {} }
		return true;
	}
	// on another tab: the forest's spot (this visit's, else the last one remembered, else where the forest's would
	// begin at this window's width, the covers' right edge being about seven eighths across), if nothing of the page
	// is under it or close by
	var saved = { x: -1, y: -1 }, vspot = { key: "", ok: false, x: 0, y: 0 };
	function placeVoid() {
		var vw = document.documentElement.clientWidth, vh = innerHeight, w = CW * CELL, h = CH * CELL, key = vw + "x" + vh + "@" + Math.round(scrollY / 40) + ":" + document.documentElement.getAttribute("data-section");
		if (key === vspot.key) { if (vspot.ok) { cv.style.left = vspot.x + "px"; cv.style.top = vspot.y + "px"; } return vspot.ok; }
		var at = null; try { at = JSON.parse(localStorage.getItem("gh-beacon-at") || "null"); } catch (e) {}
		var xx, yy;
		if (spot.ok && spot.key.indexOf(vw + "x" + vh + "@") === 0) { xx = spot.x; yy = spot.y; }
		else if (at && isFinite(at.fx)) { xx = at.fx * vw; yy = at.fy * vh; }
		else { xx = vw * 0.875 + vw * 0.125 * 0.24; yy = vh * 0.52; }
		xx = Math.round(Math.min(vw - w - 24, Math.max(24, xx)) / CELL) * CELL; yy = Math.round(Math.min(vh - h - 24, Math.max(24, yy)) / CELL) * CELL;
		vspot = { key: key, ok: clearAt(xx, yy, w, h), x: xx, y: yy };
		if (vspot.ok) { cv.style.left = xx + "px"; cv.style.top = yy + "px"; }
		return vspot.ok;
	}
	// (nothing of the page under the box or within 8 px of it: only the page's own background, the section, the body)
	function clearAt(x0, y0, w, h) {
		var was = cv.style.display; cv.style.display = "none";
		try {
			for (var i = 0; i <= 3; i++) for (var j = 0; j <= 3; j++) {
				var px = x0 - 8 + (w + 16) * i / 3, py = y0 - 8 + (h + 16) * j / 3, el = document.elementFromPoint(px, py);
				if (el && !(el === document.documentElement || el === document.body || (el.matches && el.matches("main, section.page, .fade-in, canvas.torch-wall, canvas.torch-gap")))) return false;
			}
			return true;
		} finally { cv.style.display = was; }
	}
	// the window: four warm panes in a dark frame, a faint glow round it; each cell shows once lit passes its place in
	// the Bayer order, so it assembles out of the black and breaks back into it
	// (11/04/2026, Jace: "a tiny bit" of life, not a static orange: firelight. A lamp low in the room inside, so the
	// panes are warmest and brightest at their foot; it flickers softly, a few slow waves that never line up (stepped at
	// the site's 15 a second), and the glow round the window swells and ebbs with it, its cells coming and going
	// through the dither. (With reduced motion there's no window at all)
	function flame(t) {
		var s = Math.floor(t / 66) * 66 / 1000;
		return 0.5 + 0.22 * Math.sin(s * 1.3) + 0.14 * Math.sin(s * 3.7 + 1.1) + 0.09 * Math.sin(s * 7.9 + 2.3) + 0.05 * Math.sin(s * 13.1 + 0.4);
	}
	function paint(t) {
		if (!x) x = cv.getContext("2d");
		x.clearRect(0, 0, CW, CH);
		var f = flame(t);
		for (var j = 0; j < CH; j++) for (var i = 0; i < CW; i++) {
			// (the panes: columns 3-4 and 7-8, rows 3-6 and 9-12; the bars between them left dark)
			var pane = i >= 3 && i <= 8 && j >= 3 && j <= 12 && i !== 5 && i !== 6 && j !== 7 && j !== 8;
			var dx = (i - 5.5) / 6, dy = (j - 7.5) / 8, glow = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy)) * (0.27 + 0.16 * f);
			var a = pane ? lit : glow * lit;
			if (a * 64 <= B8[(j & 7) * 8 + (i & 7)]) continue;
			// (down the panes, 0 at their top to 1 at their foot: nearer the lamp)
			var low = (j - 3) / 9;
			x.fillStyle = pane ? "hsl(" + Math.round(22 + 7 * low + 3 * f) + "," + Math.round(56 + 6 * f) + "%," + Math.round(40 + 7 * low + 9 * f) + "%)" : "hsl(24,40%," + Math.round(16 + 4 * f) + "%)";
			x.fillRect(i, j, 1, 1);
		}
	}
	function tick(t) {
		raf = 0;
		var dt = last ? Math.min(0.1, (t - last) / 1000) : 1 / 60; last = t;      // (a first frame counts as one)
		var m = mode(), idle = window.ghillieIdle ? window.ghillieIdle() : 0, on = m === "forest" ? place() : m === "void" ? placeVoid() : false;
		var D = window.ghillieDissolve, OUT = (D && D.settings && +D.settings.out_ms) || 380, inPost = document.documentElement.getAttribute("data-section") === "listen";
		if (leaving || inPost) {
			// (the page's break-up curve, 1 - (1 - p)^1.2 covered: what's left of the light, (1 - p)^1.2)
			on = false; over = false; held = 0;
			if (leaving) { var pL = Math.min(1, (performance.now() - leaving) / OUT); lit = leaveFrom * Math.pow(1 - pL, 1.2); if (pL >= 1) { lit = 0; leaving = 0; } }
			else lit = Math.max(0, lit - dt * 1000 / OUT);
			cv.style.pointerEvents = "none";
			if (lit > 0) { paint(t); raf = requestAnimationFrame(tick); }
			else { cv.style.display = "none"; last = 0; setTimeout(function () { if (!raf) raf = requestAnimationFrame(tick); }, 700); }
			return;
		}
		if (on) tipFor(m);
		var want = on && idle > 0.6 ? Math.min(1, (idle - 0.6) / 0.4) : 0, found = on && over;
		if (found) want = 1;
		if (want >= lit) { lit = Math.min(want, lit + dt / (found ? 0.9 : 2.5)); held = lit > 0.9 ? LINGER_S : held; }
		else if (on && (over || held > 0)) { held = over ? LINGER_S : held - dt; }
		else lit = Math.max(0, lit - dt / FADE_S);
		if (lit > 0 || on) {
			// (unlit, it's there to be found: nothing drawn, the hand's arrival the only thing it waits for)
			if (!cv.isConnected) document.body.appendChild(cv);
			cv.style.display = ""; cv.style.pointerEvents = "auto";
			paint(t);
			if (lit > 0 || over) raf = requestAnimationFrame(tick);
			else { last = 0; setTimeout(function () { if (!raf) raf = requestAnimationFrame(tick); }, 700); }
		} else {
			cv.style.display = "none"; last = 0;
			setTimeout(function () { if (!raf) raf = requestAnimationFrame(tick); }, 700);
		}
	}
	raf = requestAnimationFrame(tick);
})();
