/* Lakshya Chauhan Tutoring: enrollment core.
   Shared by the website's enroll page and the Google Apps Script back office, so prices, schedules
   and the agreement text are always computed the same way on both sides.
   Plain JavaScript with no dependencies. */
(function (root) {
	'use strict';
	var C = {};

	/* ------------------------------------------------------------ settings */
	C.TUTOR_TZ = 'America/Los_Angeles';
	C.TUTOR = { name: 'Lakshya Chauhan', email: 'lakshya@lakshyachauhantutoring.com', business: 'Lakshya Chauhan Tutoring' };
	C.RATES = { 1: 85, 2: 80, 3: 75 };            // hourly rate by classes per week
	C.TIERS = { 1: 'Starter', 2: 'Standard', 3: 'Intensive' };
	C.BASE_RATE = 85;                              // extra sessions and anything outside a plan
	C.FLOOR = 70;                                  // no plan pays less than this per hour
	C.UPFRONT_OFF = 5;                             // paying upfront takes $5 an hour off
	C.UPFRONT_MIN_HOURS = 9;                       // upfront plans need more than 8 hours
	C.PER_SLOT_PER_PERIOD = 4;                     // 4 classes per weekly slot per billing month
	C.SESSION_MIN = 60;
	C.MIN_NOTICE_DAYS = 2;
	C.CHARGE_HOUR = 9;                             // monthly charges run at 9 AM Pacific, the day before the first class
	C.SKIP_DATES = [];                             // no classes on these days (Pacific dates); set by the back office
	function skipped(date) { return C.SKIP_DATES.indexOf(date) >= 0; }

	// Official 2027 dates (College Board and ACT). Remove past ones as they go by.
	C.TESTS = [
		{ id: 'act-2027-02', kind: 'act', label: 'February 27, 2027 ACT', date: '2027-02-27' },
		{ id: 'sat-2027-03', kind: 'sat', label: 'March 6, 2027 SAT', date: '2027-03-06' },
		{ id: 'act-2027-04', kind: 'act', label: 'April 10, 2027 ACT', date: '2027-04-10' },
		{ id: 'sat-2027-05', kind: 'sat', label: 'May 1, 2027 SAT', date: '2027-05-01' },
		{ id: 'sat-2027-06', kind: 'sat', label: 'June 5, 2027 SAT', date: '2027-06-05' },
		{ id: 'act-2027-06', kind: 'act', label: 'June 12, 2027 ACT', date: '2027-06-12' },
		{ id: 'act-2027-07', kind: 'act', label: 'July 10, 2027 ACT', date: '2027-07-10' }
	];
	C.SUBJECTS = {
		sat: { label: 'SAT prep', short: 'SAT', scale: [400, 1600], hoursPer100: 15 },
		act: { label: 'ACT prep', short: 'ACT', scale: [1, 36], hoursPerPoint: 4 },
		psat: { label: 'PSAT prep', short: 'PSAT', scale: [320, 1520], hoursPer100: 15 },
		math: { label: 'Math tutoring', short: 'Math' }
	};
	C.COURSES = ['Pre-Algebra', 'Algebra I', 'Geometry', 'Algebra II', 'Precalculus'];

	/* ------------------------------------------------------------ small helpers */
	var DAY = 86400000;
	C.DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
	C.DOW3 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
	var MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
	function pad(n) { return (n < 10 ? '0' : '') + n; }
	function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
	C.money = function (n) { return '$' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
	C.esc = function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
	C.hash = function (s) { // FNV-1a, enough to check that the signed text is the stored text
		var h = 0x811c9dc5;
		for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0; }
		return ('0000000' + h.toString(16)).slice(-8) + '-' + s.length;
	};

	/* ------------------------------------------------------------ time zones
	   tzParts may be replaced by the back office (Apps Script) with a Utilities-based version. */
	var fmtCache = {};
	C.tzParts = function (ms, tz) {
		var f = fmtCache[tz] || (fmtCache[tz] = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }));
		var p = {};
		f.formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; });
		var h = +p.hour; if (h === 24) h = 0;
		return { y: +p.year, m: +p.month, d: +p.day, h: h, mi: +p.minute, dow: C.DOW3.indexOf(p.weekday) };
	};
	C.tzAbbr = function (ms, tz) {
		try {
			var s = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).format(new Date(ms));
			return s.split(' ').pop();
		} catch (e) { return ''; }
	};
	var TZ_NAMES = { 'America/New_York': 'Eastern Time', 'America/Detroit': 'Eastern Time', 'America/Indiana/Indianapolis': 'Eastern Time', 'America/Kentucky/Louisville': 'Eastern Time',
		'America/Chicago': 'Central Time', 'America/Denver': 'Mountain Time', 'America/Boise': 'Mountain Time', 'America/Phoenix': 'Arizona Time',
		'America/Los_Angeles': 'Pacific Time', 'America/Anchorage': 'Alaska Time', 'Pacific/Honolulu': 'Hawaii Time', 'America/Puerto_Rico': 'Atlantic Time' };
	C.tzName = function (tz) { return TZ_NAMES[tz] || String(tz).replace(/_/g, ' ') + ' time'; };
	C.zonedToMs = function (dateStr, minutes, tz) {
		var a = dateStr.split('-'), y = +a[0], m = +a[1], d = +a[2];
		var target = Date.UTC(y, m - 1, d, 0, minutes), guess = target;
		for (var i = 0; i < 4; i++) {
			var p = C.tzParts(guess, tz);
			var diff = target - Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi);
			if (!diff) break;
			guess += diff;
		}
		return guess;
	};
	C.localDate = function (ms, tz) { var p = C.tzParts(ms, tz); return p.y + '-' + pad(p.m) + '-' + pad(p.d); };
	C.addDays = function (dateStr, n) {
		var a = dateStr.split('-'), t = Date.UTC(+a[0], +a[1] - 1, +a[2]) + n * DAY, x = new Date(t);
		return x.getUTCFullYear() + '-' + pad(x.getUTCMonth() + 1) + '-' + pad(x.getUTCDate());
	};
	C.dowOf = function (dateStr) { var a = dateStr.split('-'); return new Date(Date.UTC(+a[0], +a[1] - 1, +a[2])).getUTCDay(); };
	C.daysBetween = function (a, b) {
		var x = a.split('-'), y = b.split('-');
		return Math.round((Date.UTC(+y[0], +y[1] - 1, +y[2]) - Date.UTC(+x[0], +x[1] - 1, +x[2])) / DAY);
	};
	C.addMonths = function (dateStr, n, anchorDay) {
		var a = dateStr.split('-'), y = +a[0], m = +a[1] - 1 + n, d = anchorDay || +a[2];
		y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
		var dim = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
		return y + '-' + pad(m + 1) + '-' + pad(Math.min(d, dim));
	};
	C.firstOnOrAfter = function (dateStr, dow) { return C.addDays(dateStr, (dow - C.dowOf(dateStr) + 7) % 7); };
	C.longDate = function (dateStr) {
		var a = dateStr.split('-');
		return C.DOW[C.dowOf(dateStr)] + ', ' + MON[+a[1] - 1] + ' ' + (+a[2]) + ', ' + a[0];
	};
	C.shortDate = function (dateStr) { var a = dateStr.split('-'); return C.DOW3[C.dowOf(dateStr)] + ', ' + MON[+a[1] - 1].slice(0, 3) + ' ' + (+a[2]); };
	C.monthDay = function (dateStr) { var a = dateStr.split('-'); return MON[+a[1] - 1] + ' ' + (+a[2]); };
	C.clock = function (minutes) {
		var h = Math.floor(minutes / 60) % 24, m = minutes % 60, ap = h >= 12 ? 'PM' : 'AM', h12 = h % 12 || 12;
		return h12 + ':' + pad(m) + ' ' + ap;
	};
	C.clockRange = function (minutes, len) {
		var a = C.clock(minutes), b = C.clock(minutes + len);
		if (a.slice(-2) === b.slice(-2)) a = a.slice(0, -3);
		return a + '–' + b;
	};
	C.test = function (id) { for (var i = 0; i < C.TESTS.length; i++) if (C.TESTS[i].id === id) return C.TESTS[i]; return null; };
	C.upcomingTests = function (kind, todayStr) {
		return C.TESTS.filter(function (t) { return (!kind || t.kind === kind) && C.daysBetween(todayStr, t.date) >= 14; });
	};

	/* ------------------------------------------------------------ pricing */
	C.upfrontPrice = function (hours, rate) {
		var raw = hours * Math.max(rate - C.UPFRONT_OFF, C.FLOOR);
		var p = Math.floor((raw + 1) / 100) * 100 - 1;
		while (p < hours * C.FLOOR) p += 100;
		return p;
	};
	C.monthlyFee = function (perWeek) { return C.PER_SLOT_PER_PERIOD * perWeek * C.RATES[perWeek]; };

	/* ------------------------------------------------------------ how many classes a week */
	C.recommend = function (o) {
		// o: { subject, testDate, startDate, current, target, need }
		var sub = C.SUBJECTS[o.subject] || {};
		if (o.subject === 'math') {
			if (o.need === 'catchup') return { perWeek: 2, reason: 'Two classes a week gives enough time to fill gaps from earlier topics and keep up with new material.' };
			return { perWeek: 1, reason: 'One class a week is usually enough to keep up with class and get ahead of tests.' };
		}
		if (!o.testDate) return { perWeek: 1, reason: 'Without a test date yet, one class a week builds skills steadily. You can add classes once you pick a date.' };
		var weeks = Math.max(1, Math.floor(C.daysBetween(o.startDate, o.testDate) / 7));
		var cur = +o.current, tgt = +o.target, hours = null, gapText = '';
		if (cur && tgt && tgt > cur) {
			if (sub.hoursPerPoint) { hours = (tgt - cur) * sub.hoursPerPoint; gapText = 'a ' + (tgt - cur) + '-point gain'; }
			else if (sub.hoursPer100) { hours = (tgt - cur) / 100 * sub.hoursPer100; gapText = 'a ' + (tgt - cur) + '-point gain'; }
		}
		var pw, why;
		if (hours) {
			pw = clamp(Math.ceil(hours / Math.max(1, weeks - 1)), 1, 3);
			why = 'About ' + weeks + ' weeks until the test. ' + gapText.charAt(0).toUpperCase() + gapText.slice(1) + ' usually takes about ' + Math.round(hours) + ' hours of tutoring plus practice in between, so ' + pw + (pw === 1 ? ' class' : ' classes') + ' a week fits.';
		} else {
			pw = weeks <= 6 ? 3 : weeks <= 12 ? 2 : 1;
			why = 'About ' + weeks + ' weeks until the test. ' + (pw === 3 ? 'With little time left, three classes a week covers the most ground.' : pw === 2 ? 'Two classes a week leaves time for a full review and practice tests before test day.' : 'With plenty of time, one class a week builds skills steadily without burnout.');
		}
		if (weeks < 3) why += ' Time is short, so we will focus on the highest-value topics.';
		return { perWeek: pw, reason: why, weeks: weeks };
	};

	/* ------------------------------------------------------------ plans
	   A plan is weekly slots (day + start minute, Pacific) plus billing months. Each billing month holds
	   4 classes per weekly slot. In a month with an extra week, the extra slot is skipped, matching the
	   agreement ("the extra slot is not held"). */
	C.planBase = function (o) {
		// o: { slots, startDate, nowMs }. Returns where billing month 1 starts.
		var firsts = o.slots.map(function (s) {
			var d = C.firstOnOrAfter(o.startDate, s.dow), g = 0;
			while (skipped(d) && g++ < 10) d = C.addDays(d, 7);
			return d;
		}).sort();
		var firstDate = firsts[0];
		var anchorMs = C.zonedToMs(C.addDays(firstDate, -1), C.CHARGE_HOUR * 60, C.TUTOR_TZ);
		var deferred = anchorMs - o.nowMs >= 6 * 3600000;
		return { firstDate: firstDate, baseMs: deferred ? anchorMs : o.nowMs, deferred: deferred };
	};
	C.periodStartMs = function (baseMs, i) {
		var d = C.localDate(baseMs, C.TUTOR_TZ), p = C.tzParts(baseMs, C.TUTOR_TZ);
		return C.zonedToMs(C.addMonths(d, i, p.d), p.h * 60 + p.mi, C.TUTOR_TZ);
	};
	C.sessions = function (o, nPeriods) {
		// o: { slots, startDate, baseMs, cutoffMs, lead }. Returns [{ms, date, slot, period}] sorted by time.
		// With lead, classes between the start date and baseMs form a short "period -1" before month 1.
		var startMs = C.zonedToMs(o.startDate, 0, C.TUTOR_TZ), cutoff = o.cutoffMs || Infinity, out = [];
		o.slots.forEach(function (s, si) {
			var date = C.firstOnOrAfter(o.startDate, s.dow), last = -Infinity, guard = 0;
			for (var i = o.lead ? -1 : 0; i < nPeriods; i++) {
				var ps = i < 0 ? startMs : C.periodStartMs(o.baseMs, i), taken = 0;
				while (taken < C.PER_SLOT_PER_PERIOD && guard++ < 400) {
					var ms = C.zonedToMs(date, s.min, C.TUTOR_TZ);
					if (ms >= cutoff || (i < 0 && ms >= o.baseMs)) break;
					if (skipped(date)) { date = C.addDays(date, 7); continue; }
					if (ms >= ps && ms >= startMs && ms > last) {
						out.push({ ms: ms, date: date, slot: si, period: i });
						last = ms; taken++;
					}
					date = C.addDays(date, 7);
				}
				// skip the extra week: move to the first occurrence in the next month
				var next = C.periodStartMs(o.baseMs, i + 1);
				while (C.zonedToMs(date, s.min, C.TUTOR_TZ) < next && guard++ < 400) date = C.addDays(date, 7);
			}
		});
		return out.sort(function (a, b) { return a.ms - b.ms; });
	};
	C.buildPlan = function (o) {
		// o: { subject, testId, months, ongoing, slots, startDate, nowMs }
		// Test prep: billing months are lined up to end on test day (month 1 starts the same day of the
		// month as the test). Classes before month 1 are charged at sign-up at the plan's hourly rate.
		// Math: month 1 starts the day before the first class.
		var k = o.slots.length, rate = C.RATES[k], fee = C.monthlyFee(k), TZ = C.TUTOR_TZ;
		var base = C.planBase(o), t = o.testId ? C.test(o.testId) : null;
		var kind = t ? 'test' : (o.ongoing ? 'ongoing' : 'months');
		var cutoffMs = t ? C.zonedToMs(t.date, 0, TZ) : null, n, baseMs = base.baseMs, deferred = base.deferred;
		if (kind === 'test') {
			var startMs = C.zonedToMs(o.startDate, 0, TZ);
			n = 0;
			while (n < 12 && C.zonedToMs(C.addMonths(t.date, -(n + 1)), C.CHARGE_HOUR * 60, TZ) >= startMs) n++;
			baseMs = C.zonedToMs(C.addMonths(t.date, -n), C.CHARGE_HOUR * 60, TZ);
			deferred = baseMs - o.nowMs >= 6 * 3600000;
		} else n = kind === 'ongoing' ? 1 : clamp(+o.months || 3, 1, 6);
		var p = { slots: o.slots, startDate: o.startDate, baseMs: baseMs, cutoffMs: cutoffMs, lead: kind === 'test' };
		var list = C.sessions(p, n);
		var hours = list.length * C.SESSION_MIN / 60;
		var lead = list.filter(function (s) { return s.period < 0; }).length;
		var plan = {
			kind: kind, perWeek: k, rate: rate, tier: C.TIERS[k], monthlyFee: fee, periods: n,
			slots: o.slots, startDate: o.startDate, baseMs: baseMs, deferred: deferred, cutoffMs: cutoffMs, lead: kind === 'test',
			testId: t ? t.id : null, testDate: t ? t.date : null, testLabel: t ? t.label : null,
			sessions: list, hours: hours, leadSessions: lead,
			firstDate: list.length ? list[0].date : base.firstDate, lastDate: list.length ? list[list.length - 1].date : null
		};
		// Pay monthly
		var m = { fee: fee, mode: 'subscription', firstChargeMs: baseMs, firstChargeDate: C.localDate(baseMs, TZ), chargeNow: !deferred, leadAmount: 0, leadSessions: 0 };
		if (kind === 'ongoing') { m.payments = null; m.total = null; m.cancelAtMs = null; }
		else if (kind === 'months') { m.payments = n; m.total = fee * n; m.cancelAtMs = C.periodStartMs(baseMs, n); }
		else if (n === 0) { m.mode = 'payment'; m.payments = 1; m.fee = m.total = hours * rate; m.cancelAtMs = null; m.chargeNow = true; }
		else {
			m.payments = n; m.leadSessions = lead; m.leadAmount = lead * rate;
			m.total = m.leadAmount + fee * n; m.cancelAtMs = C.periodStartMs(baseMs, n);
			m.chargeDates = []; for (var i = 0; i < n; i++) m.chargeDates.push(C.localDate(C.periodStartMs(baseMs, i), TZ));
		}
		if (m.mode === 'payment') { m.firstChargeMs = o.nowMs; m.firstChargeDate = C.localDate(o.nowMs, TZ); }
		plan.monthly = m;
		// Pay upfront
		var eligible = kind !== 'ongoing' && hours >= C.UPFRONT_MIN_HOURS;
		plan.upfront = eligible ? { total: C.upfrontPrice(hours, rate), perHour: Math.round(C.upfrontPrice(hours, rate) / hours) } : null;
		if (plan.upfront && m.total) plan.upfront.saves = Math.max(0, m.total - plan.upfront.total);
		return plan;
	};

	/* ------------------------------------------------------------ the scheduler
	   Picks weekly class times that fit the family's availability and the tutor's open hours and calendar,
	   then ranks combinations: preferred times first, classes spread across the week, the same time each
	   day, back-to-back with the tutor's other sessions (no awkward gaps), and starting soon. */
	C.familyLevel = function (ms, tz, avail) {
		var p = C.tzParts(ms, tz), t = p.h * 60 + p.mi;
		if (t + C.SESSION_MIN > 24 * 60) return 0;
		var lvl = 2;
		for (var h = Math.floor(t / 60); h * 60 < t + C.SESSION_MIN; h++) {
			var v = avail[p.dow + '-' + h] || 0;
			if (!v) return 0;
			lvl = Math.min(lvl, v);
		}
		return lvl;
	};
	C.findOptions = function (o) {
		// o: { k, windows, busy:[[s,e]], familyTz, avail, startDate, endMs, nowMs, max }
		var tz = o.familyTz, busy = (o.busy || []).slice().sort(function (a, b) { return a[0] - b[0]; });
		var minStart = o.nowMs + C.MIN_NOTICE_DAYS * DAY - 6 * 3600000;
		var horizon = Math.min(o.endMs || Infinity, C.zonedToMs(C.addDays(o.startDate, 7 * 26), 0, C.TUTOR_TZ));
		var cands = [];
		function overlaps(s, e) { for (var i = 0; i < busy.length; i++) { if (busy[i][0] >= e) break; if (busy[i][1] > s) return true; } return false; }
		function adjacency(s, e) {
			// +1 if the class sits right next to another commitment, -0.6 if it leaves a gap under an hour
			var touch = false, gap = false;
			for (var i = 0; i < busy.length; i++) {
				var b = busy[i];
				if (b[0] > e + 3600000) break;
				var before = s - b[1], after = b[0] - e;
				if (before === 0 || after === 0) touch = true;
				else if ((before > 0 && before < 3600000) || (after > 0 && after < 3600000)) gap = true;
			}
			return touch ? (gap ? 0.4 : 1) : (gap ? -0.6 : 0);
		}
		for (var dow = 0; dow < 7; dow++) {
			(o.windows[dow] || []).forEach(function (w) {
				for (var min = w[0]; min + C.SESSION_MIN <= w[1]; min += 30) {
					var date = C.firstOnOrAfter(o.startDate, dow), occ = [], ok = true, lvlSum = 0, adj = 0, famMin = null, famDow = null;
					for (var g = 0; g < 30; g++) {
						var s = C.zonedToMs(date, min, C.TUTOR_TZ), e = s + C.SESSION_MIN * 60000;
						if (s >= horizon) break;
						if (s < minStart || skipped(date)) { date = C.addDays(date, 7); continue; }
						var lvl = C.familyLevel(s, tz, o.avail);
						if (!lvl || overlaps(s, e)) { ok = false; break; }
						if (famMin === null) { var fp = C.tzParts(s, tz); famMin = fp.h * 60 + fp.mi; famDow = fp.dow; }
						if (occ.length < 4) adj += adjacency(s, e);
						lvlSum += lvl; occ.push(s);
						date = C.addDays(date, 7);
					}
					if (!ok || !occ.length) continue;
					var avgLvl = lvlSum / occ.length;
					var score = (avgLvl >= 1.999 ? 3 : avgLvl > 1 ? 2 : 1) + 2 * (adj / Math.min(4, occ.length));
					if (famMin >= 21 * 60) score -= 4; else if (famMin >= 20 * 60 + 30) score -= 2;
					if ((famDow === 0 || famDow === 6) && famMin < 9 * 60) score -= 1;
					cands.push({ dow: dow, min: min, first: occ[0], famMin: famMin, famDow: famDow, score: score, pref: avgLvl });
				}
			});
		}
		// keep the best few per day, then try every combination of k different days
		var byDay = {};
		cands.forEach(function (c) { (byDay[c.dow] = byDay[c.dow] || []).push(c); });
		var days = Object.keys(byDay).map(Number).sort();
		days.forEach(function (d) { byDay[d].sort(function (a, b) { return b.score - a.score || a.first - b.first; }); byDay[d] = byDay[d].slice(0, 8); });
		var combos = [], k = o.k;
		var startMs = C.zonedToMs(o.startDate, 0, C.TUTOR_TZ);
		function scoreCombo(pick) {
			var s = 0, ds = pick.map(function (c) { return c.dow; }).sort(function (a, b) { return a - b; });
			pick.forEach(function (c) { s += c.score; });
			if (k >= 2) {
				var gaps = [];
				for (var i = 1; i < ds.length; i++) gaps.push(ds[i] - ds[i - 1]);
				gaps.push(7 - (ds[ds.length - 1] - ds[0]));
				var g = Math.min.apply(null, gaps), ones = gaps.filter(function (x) { return x === 1; }).length;
				if (k === 2) s += g >= 3 ? 4 : g === 2 ? 2.5 : -3;
				else s += g >= 2 ? 4 : -2 * ones;
				var fm = pick.map(function (c) { return c.famMin; });
				var spread = Math.max.apply(null, fm) - Math.min.apply(null, fm);
				s += spread === 0 ? 2 : spread <= 60 ? 1 : 0;
			}
			var first = Math.min.apply(null, pick.map(function (c) { return c.first; }));
			s -= 0.2 * Math.max(0, (first - startMs) / DAY);
			return s;
		}
		(function rec(i, pick) {
			if (pick.length === k) { combos.push({ pick: pick.slice(), score: scoreCombo(pick) }); return; }
			for (var j = i; j < days.length; j++) {
				var list = byDay[days[j]];
				for (var x = 0; x < list.length; x++) { pick.push(list[x]); rec(j + 1, pick); pick.pop(); }
				if (combos.length > 60000) return;
			}
		})(0, []);
		combos.sort(function (a, b) { return b.score - a.score; });
		// return the best few, each meaningfully different (other days, or a time more than 30 minutes away)
		var out = [], max = o.max || 3;
		function similar(a, b) {
			if (a.length !== b.length) return false;
			for (var i = 0; i < a.length; i++) if (a[i].dow !== b[i].dow || Math.abs(a[i].min - b[i].min) > 30) return false;
			return true;
		}
		for (var i = 0; i < combos.length && out.length < max; i++) {
			var slots = combos[i].pick.map(function (c) { return { dow: c.dow, min: c.min }; }).sort(function (a, b) { return a.dow - b.dow || a.min - b.min; });
			if (out.some(function (x) { return similar(x.slots, slots); })) continue;
			out.push({ score: Math.round(combos[i].score * 100) / 100, slots: slots });
		}
		return out;
	};

	/* ------------------------------------------------------------ labels in the family's time zone */
	C.slotLabels = function (slots, startDate, tz) {
		return slots.map(function (s) {
			var ms = C.zonedToMs(C.firstOnOrAfter(startDate, s.dow), s.min, C.TUTOR_TZ), p = C.tzParts(ms, tz);
			return { day: C.DOW[p.dow], day3: C.DOW3[p.dow], time: C.clockRange(p.h * 60 + p.mi, C.SESSION_MIN), abbr: C.tzAbbr(ms, tz), famMin: p.h * 60 + p.mi };
		});
	};
	C.scheduleText = function (slots, startDate, tz, longZone) {
		var L = C.slotLabels(slots, startDate, tz), sameTime = L.every(function (x) { return x.time === L[0].time; });
		if (longZone) L.forEach(function (x) { x.abbr = '(' + C.tzName(tz) + ')'; });
		var days = L.map(function (x) { return x.day + 's'; });
		var dayText = days.length === 1 ? days[0] : days.length === 2 ? days.join(' and ') : days.slice(0, -1).join(', ') + ', and ' + days[days.length - 1];
		if (sameTime) return dayText + ', ' + L[0].time + ' ' + L[0].abbr;
		return L.map(function (x) { return x.day + 's ' + x.time; }).join('; ') + ' ' + L[0].abbr;
	};
	C.sessionLabel = function (ms, tz) {
		var p = C.tzParts(ms, tz), d = p.y + '-' + pad(p.m) + '-' + pad(p.d);
		return C.shortDate(d) + ', ' + C.clockRange(p.h * 60 + p.mi, C.SESSION_MIN) + ' ' + C.tzAbbr(ms, tz);
	};

	/* ------------------------------------------------------------ the agreement
	   Adapted from "Tutoring Services Agreement & Policies (Template)". Keep the two in sync. */
	C.agreementHtml = function (d) {
		// d: { parentName, parentEmail, parentPhone, studentName, grade, subjectLabel, plan, payment, familyTz,
		//      signedName, signedDate, shareResults }
		var e = C.esc, p = d.plan, up = d.payment === 'upfront', m = p.monthly, tz = d.familyTz || C.TUTOR_TZ;
		var sched = C.scheduleText(p.slots, p.startDate, tz, true);
		var rateText = '$' + p.rate.toFixed(2);
		var rows = [
			['Tutor', C.TUTOR.name],
			['Tutor email', C.TUTOR.email],
			['Parent/Guardian', d.parentName || '[Parent/guardian name]'],
			['Parent email and phone', (d.parentEmail || '[email]') + (d.parentPhone ? ', ' + d.parentPhone : '')],
			['Student', (d.studentName || '[Student name]') + (d.grade ? ', Grade ' + d.grade : '')],
			['Focus', d.subjectLabel + (p.testLabel ? ' for the ' + p.testLabel : '')],
			['Regular sessions', sched + ', one hour each, starting ' + C.longDate(p.firstDate)]
		];
		if (up) {
			rows.push(['Plan', p.hours + ' hours, paid upfront']);
			rows.push(['Upfront price', C.money(p.upfront.total) + ' (about $' + p.upfront.perHour + ' per hour)']);
			rows.push(['Sessions covered', p.hours + ' sessions from ' + C.longDate(p.firstDate) + ' to ' + C.longDate(p.lastDate)]);
		} else if (m.mode === 'payment') {
			rows.push(['Plan', p.hours + ' hours at ' + rateText + ' per hour, paid at sign-up']);
			rows.push(['Price', C.money(m.total)]);
		} else {
			rows.push(['Monthly hours', (4 * p.perWeek) + ' hours per month']);
			rows.push(['Monthly fee', C.money(m.fee) + ' per month (' + rateText + ' per hour)']);
			if (m.leadSessions) rows.push(['Classes before month 1', m.leadSessions + (m.leadSessions === 1 ? ' class' : ' classes') + ' before ' + C.longDate(m.firstChargeDate) + ', ' + C.money(m.leadAmount) + ' charged at sign-up']);
			rows.push(['First monthly charge', C.longDate(m.firstChargeDate) + (m.chargeNow ? ' (at sign-up)' : '')]);
			if (p.kind === 'test') rows.push(['Monthly charges', m.payments + ' in total, on ' + listDates(m.chargeDates)]);
			if (p.kind === 'test') rows.push(['Plan ends', C.longDate(p.testDate) + ', test day']);
			if (p.kind === 'months') rows.push(['Plan ends', 'After ' + p.periods + (p.periods === 1 ? ' month' : ' months') + ', on ' + C.longDate(C.localDate(m.cancelAtMs, C.TUTOR_TZ))]);
		}
		rows.push(['Effective date', d.signedDate ? C.longDate(d.signedDate) : 'The date Parent signs']);
		var table = '<table class="ag-t">' + rows.map(function (r) { return '<tr><th>' + e(r[0]) + '</th><td>' + e(r[1]) + '</td></tr>'; }).join('') + '</table>';
		function listDates(ds) {
			var x = ds.map(C.monthDay);
			var t = x.length <= 2 ? x.join(' and ') : x.slice(0, -1).join(', ') + ', and ' + x[x.length - 1];
			return t + ', ' + ds[ds.length - 1].slice(0, 4);
		}
		function sec(title, items) { return '<h3>' + title + '</h3><ul>' + items.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>'; }
		var h = [];
		h.push('<h2>Tutoring Services Agreement &amp; Policies</h2>');
		h.push('<p>This agreement is between Lakshya Chauhan ("Tutor") and the parent or guardian named below ("Parent") for private tutoring of the student named below ("Student"). It starts on the Effective Date and ' + (up ? 'covers the sessions in the upfront plan shown in Agreement Details' : p.kind === 'ongoing' ? 'continues month to month until either side ends it as described under Ending the Agreement' : 'continues until the plan end shown in Agreement Details, unless either side ends it sooner as described under Ending the Agreement') + '.</p>');
		h.push('<h3>Agreement Details</h3>' + table);
		h.push(sec('Services', [
			'<b>Format.</b> Tutor provides private, one-on-one tutoring online through Google Meet.',
			'<b>Eligible subjects.</b> Parent and Student may choose any of the following: test prep for the SAT, ACT, and PSAT; and math, including Pre-Algebra, Algebra I, Algebra II, Geometry, and Precalculus.',
			'<b>Changing priorities.</b> Student\'s focus may shift between these subjects over time. Parent and Student agree to give Tutor reasonable notice when it does, so Tutor can prepare the right materials.',
			'<b>No guaranteed outcomes.</b> Tutoring supports learning, study habits, and skill development. Tutor does not guarantee any grade, test score, or admissions result.'
		]));
		var fees = ['<b>Rate.</b> Tutoring under this plan costs ' + rateText + ' per hour' + (up ? ', reduced to the upfront price shown in Agreement Details' : '') + '. Sessions are booked and billed in whole hours.'];
		if (up) {
			fees.push('<b>Upfront payment through Stripe.</b> Parent pays the upfront price in full at sign-up through Stripe\'s secure checkout. It covers the sessions listed in Agreement Details at the regular session time.');
			fees.push('<b>Additional sessions.</b> Parent may request sessions beyond the plan, subject to Tutor\'s availability. Additional sessions are billed at $' + C.BASE_RATE.toFixed(2) + ' per hour on a separate invoice, due before the session.');
			fees.push('<b>Unused hours.</b> Prepaid sessions that are missed or cancelled late count as used. Sessions cancelled with notice become account credits as described under Scheduling, Cancellations, and Credits.');
		} else if (m.mode === 'payment') {
			fees.push('<b>Payment through Stripe.</b> Parent pays the price shown in Agreement Details in full at sign-up through Stripe\'s secure checkout.');
			fees.push('<b>Additional sessions.</b> Parent may request sessions beyond the plan, subject to Tutor\'s availability. Additional sessions are billed at $' + C.BASE_RATE.toFixed(2) + ' per hour on a separate invoice, due before the session.');
		} else {
			fees.push('<b>Fixed monthly hours.</b> Parent signs up for the number of hours per month shown in Agreement Details. The monthly fee stays the same every month, no matter how many weeks the month has. Tutor schedules that many hours at the regular session time each month. In a month with an extra week, the extra slot is not held unless Parent asks for an additional session.');
			fees.push('<b>Additional sessions.</b> Parent may request sessions beyond the monthly hours, subject to Tutor\'s availability. Additional sessions are billed at $' + C.BASE_RATE.toFixed(2) + ' per hour on a separate invoice, due before the session.');
			fees.push('<b>Unused hours.</b> Prepaid hours that are not used do not carry over to the next month, except as account credits described under Scheduling, Cancellations, and Credits.');
			fees.push('<b>Advance payment through Stripe.</b> Each month is paid in advance. Parent saves a payment method through Stripe\'s secure checkout at sign-up. The first monthly fee is charged on the first monthly charge date in Agreement Details, before the first session, and each following month\'s fee is then charged automatically on the same date every month until the agreement ends.');
			if (p.kind === 'test') fees.push('<b>End of the plan.</b> Billing months are lined up to end on test day, so monthly charges stop on test day and there is no partial final month. Any classes before the first billing month are charged at sign-up at the hourly rate above.');
			if (p.kind === 'months') fees.push('<b>End of the plan.</b> Monthly charges stop after the number of months shown in Agreement Details. Parent and Tutor may agree in writing to continue month to month.');
			fees.push('<b>Renewal reminders.</b> Parent will receive an email at least 1 day before each monthly charge. The email includes a link to update the payment method or cancel future payments.');
			fees.push('<b>Missed payments.</b> If a monthly charge fails, Tutor will let Parent know, and sessions will pause until payment is made. Sessions missed during a pause are treated as late cancellations, although Tutor will try to reschedule them when possible.');
		}
		fees.push('<b>Fees.</b> Tutor does not add card or processing fees. Any fees charged by Parent\'s own bank or card issuer are Parent\'s responsibility.');
		if (!up && m.mode !== 'payment') fees.push('<b>Rate changes.</b> Tutor may change the hourly rate by giving at least 30 days\' written notice before the start of a new billing month. Parent may end the agreement before the new rate takes effect.');
		h.push(sec(up || m.mode === 'payment' ? 'Fees and Payment' : 'Fees and Monthly Billing', fees));
		h.push(sec('Scheduling, Cancellations, and Credits', [
			'<b>Regular schedule.</b> Sessions take place at the regular session time shown in Agreement Details. The regular time can be changed if Parent and Tutor agree.',
			'<b>Rescheduling.</b> If Parent and Tutor agree to move a session to another date, the session takes place on the new date and no credit is issued. Rescheduled sessions should be held within 30 days of the original date.',
			'<b>Cancellations with at least 24 hours\' notice.</b> Parent may cancel a session without penalty by notifying Tutor at least 24 hours before it starts. If the session is not rescheduled, its full amount is added to Parent\'s account as a credit.',
			'<b>Late cancellations and no-shows.</b> A session cancelled less than 24 hours before it starts, or missed without notice, counts as used, and no credit is issued. The only exception is the waiver described under Illness and Emergencies.',
			'<b>Late arrival.</b> If Student joins late, the session still ends at its scheduled time, and the full hour counts as used.',
			'<b>Cancellations by Tutor.</b> If Tutor needs to cancel, Tutor will give as much notice as possible. Parent may choose either a make-up session or a credit for the full session amount.',
			'<b>Technical problems.</b> If a session is cut short by a problem with Tutor\'s internet or equipment, Tutor will make up the lost time. If it cannot be made up within 30 days, Parent receives a credit for the lost time, rounded up to the nearest half hour. If a problem on Student\'s side cuts a session short, the session counts as held, but Tutor will try to make up the remaining time when possible.',
			up || m.mode === 'payment'
				? '<b>How credits work.</b> Credits can be used for make-up or additional sessions. Any credit left when the plan ends is refunded as described under Ending the Agreement.'
				: '<b>How credits work.</b> Credits are applied automatically to Parent\'s next monthly charge and reduce the amount charged. While tutoring continues, credits are applied to future charges rather than paid out. When the agreement ends, any remaining credit is refunded as described under Ending the Agreement.'
		]));
		h.push(sec('Illness and Emergencies', [
			'<b>Notice.</b> If a sudden illness, medical emergency, family crisis, or severe weather or power outage prevents a session, Parent should notify Tutor as soon as reasonably possible.',
			'<b>One waiver per month.</b> Once per calendar month, Tutor will waive the late-cancellation rule for a sudden illness or true emergency. Tutor will work in good faith to reschedule the session. If it is not rescheduled, its full amount is credited to Parent\'s account.',
			'<b>Repeated absences.</b> Further last-minute cancellations in the same month, even for valid reasons, follow the normal late-cancellation rule. If absences keep happening, Parent and Tutor will discuss changing the regular session time.'
		]));
		h.push(sec('Student Safety and Privacy', [
			'<b>Session setting.</b> Student should join from a quiet space at home, with camera on when possible. A parent, guardian, or another adult chosen by Parent should be at home during sessions.',
			'<b>Communication.</b> Tutor arranges scheduling and billing with Parent. When Tutor sends a written message to Student, such as an email or text, Tutor will copy Parent. Tutor will not contact Student through private social media messaging.',
			'<b>No recordings.</b> To protect Student\'s privacy, no one (Tutor, Parent, or Student) may record the video or audio of any session, including through screen recordings. Tutor may share written notes and practice materials after sessions instead.',
			'<b>Confidentiality.</b> Information about Student\'s academics, scores, learning needs, and family contact details will be kept confidential and used only to provide and bill for tutoring. The only exceptions are disclosures required by law or needed to protect someone\'s safety.',
			'<b>Sharing results.</b> Tutor will not share Student\'s name, scores, or results publicly, such as on Tutor\'s website, without Parent\'s written permission. Parent can give or withhold permission in the Acceptance and Signatures section and can change that choice at any time by email.'
		]));
		var ending = ['<b>Ending with notice.</b> Either Parent or Tutor may end this agreement at any time by giving at least 14 days\' written notice. Email is sufficient.' + (up || m.mode === 'payment' ? '' : ' Cancelling future payments through the Stripe link in a renewal email also counts as written notice.')];
		if (up || m.mode === 'payment') ending.push('<b>Sessions during the notice period.</b> Sessions scheduled during the 14-day notice period continue as normal, and the usual cancellation rules apply.');
		else ending.push('<b>Sessions during the notice period.</b> Sessions scheduled during the 14-day notice period continue as normal, and the usual cancellation rules apply. If any of those sessions fall in a month that has not been paid, Tutor will invoice them at ' + rateText + ' per hour.');
		ending.push('<b>Ending immediately.</b> Tutor may end this agreement right away, by written notice, if a payment is more than 14 days overdue or if there is a serious conduct or safety concern.');
		ending.push('<b>Final accounting.</b> Within 14 days after the agreement ends, Tutor will refund any prepaid sessions scheduled after the end date' + (up ? ', valued at the upfront plan\'s per-hour price,' : '') + ' plus any remaining credit, to the original payment method through Stripe. Parent remains responsible for sessions already held and for late cancellations. If Tutor ends the agreement for any reason other than missed payment or a conduct or safety concern, Tutor will refund all prepaid sessions not yet held. Refunds appear on Parent\'s statement according to the card issuer\'s processing times.');
		h.push(sec('Ending the Agreement', ending));
		h.push(sec('Legal Terms', [
			'<b>Independent contractor.</b> Tutor provides services independently and is not an employee, agent, or legal guardian of Student or Parent.',
			'<b>Limitation of liability.</b> To the extent the law allows, Tutor\'s total liability for any claim relating to tutoring will not exceed the fees Parent paid during the 3 months before the event that led to the claim. Neither side is liable for indirect, incidental, or consequential damages.',
			'<b>Events outside either side\'s control.</b> Neither side is in breach of this agreement because of delays or cancellations caused by events outside its reasonable control, such as severe weather or internet or power outages. Payment and credit for any session affected by such an event, or by illness, are handled under Scheduling, Cancellations, and Credits and Illness and Emergencies.',
			'<b>Notices.</b> Written notices under this agreement may be sent by email to the addresses in Agreement Details.',
			'<b>Changes.</b> This document is the full agreement between Parent and Tutor. Any change must be agreed to by both in writing, and email is sufficient.',
			'<b>Governing law.</b> This agreement is governed by the laws of Washington State, without regard to conflict-of-law rules.',
			'<b>Severability.</b> If any part of this agreement is found unenforceable, the rest remains in effect.',
			'<b>Electronic signature.</b> Parent and Tutor agree that typing a name and checking the agreement box on Tutor\'s website is a valid electronic signature, with the same effect as signing by hand.'
		]));
		var pay = up ? 'a one-time payment of ' + C.money(p.upfront.total)
			: m.mode === 'payment' ? 'a one-time payment of ' + C.money(m.total)
			: 'automatic monthly charges of ' + C.money(m.fee) + ' starting ' + C.longDate(m.firstChargeDate) + (p.kind === 'ongoing' ? ' until the agreement ends' : p.kind === 'test' ? ' until test day' : ' for ' + p.periods + (p.periods === 1 ? ' month' : ' months')) + (m.leadAmount ? ', plus ' + C.money(m.leadAmount) + ' at sign-up for the classes before the first billing month' : '');
		h.push('<h3>Acceptance and Signatures</h3><p>By typing their full name and checking the agreement box on Tutor\'s website, Parent signs this agreement electronically and agrees to these terms, including ' + pay + '.</p>');
		h.push('<p>Permission to share Student\'s results publicly: <b>' + (d.shareResults ? 'Given' : 'Not given') + '</b></p>');
		h.push('<table class="ag-t ag-sig"><tr><th>Role</th><th>Printed name</th><th>Signature</th><th>Date</th></tr>'
			+ '<tr><td>Parent/Guardian</td><td>' + e(d.parentName || '') + '</td><td class="sig">' + e(d.signedName || '') + '</td><td>' + (d.signedDate ? e(C.monthDay(d.signedDate) + ', ' + d.signedDate.slice(0, 4)) : '') + '</td></tr>'
			+ '<tr><td>Tutor</td><td>Lakshya Chauhan</td><td class="sig">Lakshya Chauhan</td><td>' + (d.signedDate ? e(C.monthDay(d.signedDate) + ', ' + d.signedDate.slice(0, 4)) : '') + '</td></tr></table>');
		return h.join('\n');
	};

	/* ------------------------------------------------------------ input checks (used by the back office) */
	C.clean = function (b) {
		var s = function (x, n) { return String(x == null ? '' : x).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n || 120); };
		var out = {
			subject: C.SUBJECTS[b.subject] ? b.subject : null,
			testId: b.testId && C.test(b.testId) ? b.testId : null,
			months: clamp(parseInt(b.months, 10) || 3, 1, 6),
			ongoing: !!b.ongoing,
			course: C.COURSES.indexOf(b.course) >= 0 ? b.course : '',
			need: b.need === 'catchup' ? 'catchup' : 'keepup',
			grade: s(b.grade, 12), current: s(b.current, 8), target: s(b.target, 8),
			studentName: s(b.studentName, 80), studentEmail: s(b.studentEmail, 120).toLowerCase(),
			parentName: s(b.parentName, 80), parentEmail: s(b.parentEmail, 120).toLowerCase(), parentPhone: s(b.parentPhone, 30),
			familyTz: s(b.familyTz, 60) || 'America/New_York',
			startDate: /^\d{4}-\d{2}-\d{2}$/.test(b.startDate || '') ? b.startDate : null,
			perWeek: clamp(parseInt(b.perWeek, 10) || 1, 1, 3),
			payment: b.payment === 'upfront' ? 'upfront' : 'monthly',
			signedName: s(b.signedName, 80), agreeTerms: b.agreeTerms === true, isGuardian: b.isGuardian === true, shareResults: b.shareResults === true,
			agreementHash: s(b.agreementHash, 40), notes: s(b.notes, 600)
		};
		if (out.subject === 'math') out.testId = null;
		if (out.testId) out.ongoing = false;
		out.avail = {};
		if (b.avail && typeof b.avail === 'object') Object.keys(b.avail).slice(0, 200).forEach(function (key) {
			if (/^[0-6]-([0-9]|1[0-9]|2[0-3])$/.test(key) && b.avail[key]) out.avail[key] = b.avail[key] === 2 ? 2 : 1;
		});
		out.slots = Array.isArray(b.slots) ? b.slots.slice(0, 3).map(function (x) { return { dow: clamp(parseInt(x.dow, 10) || 0, 0, 6), min: clamp(parseInt(x.min, 10) || 0, 0, 1410) }; }) : [];
		return out;
	};
	C.subjectLabel = function (b) {
		if (b.subject === 'math') return 'Math tutoring' + (b.course ? ' (' + b.course + ')' : '');
		return (C.SUBJECTS[b.subject] || {}).label || 'Tutoring';
	};
	C.isEmail = function (x) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(x || ''); };

	if (typeof module !== 'undefined' && module.exports) module.exports = C;
	else root.Core = C;
})(this);
