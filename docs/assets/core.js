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
	C.RATES = { 1: 85, 2: 80, 3: 75 };            // hourly rate by hours per week
	C.TIERS = { 1: 'Starter', 2: 'Standard', 3: 'Intensive' };
	C.BASE_RATE = 85;                              // extra sessions and anything outside a plan
	C.FLOOR = 70;                                  // no plan pays less than this per hour
	C.UPFRONT_OFF = 5;                             // paying upfront takes $5 an hour off
	C.UPFRONT_MIN_HOURS = 9;                       // upfront plans need more than 8 hours
	C.SESSION_MIN = 60;
	C.MIN_NOTICE_DAYS = 2;
	C.CHARGE_HOUR = 9;                             // monthly charges run at 9 AM Pacific, the day before the first class
	// No sessions on these days (Pacific dates): that week's session moves to another day.
	C.SKIP_DATES = ['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01', '2027-05-31', '2027-07-05'];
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
	C.money = function (n) {
		var c = Math.round(n * 100), whole = String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
		return '$' + whole + (c % 100 ? '.' + ('0' + (c % 100)).slice(-2) : '');
	};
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
	// small caches: the scheduler converts the same times many times
	var partsCache = {}, partsN = 0, zonedCache = {}, zonedN = 0;
	C.partsCached = function (ms, tz) {
		var k = tz + ms, v = partsCache[k];
		if (v) return v;
		if (++partsN > 60000) { partsCache = {}; partsN = 0; }
		return (partsCache[k] = C.tzParts(ms, tz));
	};
	C.zonedToMs = function (dateStr, minutes, tz) {
		var key = tz + dateStr + ':' + minutes, hit = zonedCache[key];
		if (hit !== undefined) return hit;
		if (++zonedN > 60000) { zonedCache = {}; zonedN = 0; }
		return (zonedCache[key] = zonedToMs(dateStr, minutes, tz));
	};
	function zonedToMs(dateStr, minutes, tz) {
		var a = dateStr.split('-'), y = +a[0], m = +a[1], d = +a[2];
		var target = Date.UTC(y, m - 1, d, 0, minutes), guess = target;
		for (var i = 0; i < 4; i++) {
			var p = C.partsCached(guess, tz);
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
	C.monthlyFee = function (hoursPerWeek) { return 4 * hoursPerWeek * C.RATES[hoursPerWeek]; };

	/* ------------------------------------------------------------ how many hours a week */
	C.recommend = function (o) {
		// o: { subject, testDate, startDate, current, target, need }
		var sub = C.SUBJECTS[o.subject] || {};
		if (o.subject === 'math') {
			if (o.need === 'catchup') return { hoursPerWeek: 2, reason: 'Two hours a week gives enough time to fill gaps from earlier topics and keep up with new material.' };
			return { hoursPerWeek: 1, reason: 'One hour a week is usually enough to keep up with class and get ahead of tests.' };
		}
		if (!o.testDate) return { hoursPerWeek: 1, reason: 'Without a test date yet, one hour a week builds skills steadily. You can add hours once you pick a date.' };
		var weeks = Math.max(1, Math.floor(C.daysBetween(o.startDate, o.testDate) / 7));
		var cur = +o.current, tgt = +o.target, hours = null, gapText = '';
		if (cur && tgt && tgt > cur) {
			if (sub.hoursPerPoint) { hours = (tgt - cur) * sub.hoursPerPoint; gapText = 'a ' + (tgt - cur) + '-point gain'; }
			else if (sub.hoursPer100) { hours = (tgt - cur) / 100 * sub.hoursPer100; gapText = 'a ' + (tgt - cur) + '-point gain'; }
		}
		var h, why;
		if (hours) {
			h = clamp(Math.ceil(hours / Math.max(1, weeks - 1)), 1, 3);
			why = 'About ' + weeks + ' weeks until the test. ' + gapText.charAt(0).toUpperCase() + gapText.slice(1) + ' usually takes about ' + Math.round(hours) + ' hours of tutoring plus practice in between, so ' + h + (h === 1 ? ' hour' : ' hours') + ' a week fits.';
		} else {
			h = weeks <= 6 ? 3 : weeks <= 12 ? 2 : 1;
			why = 'About ' + weeks + ' weeks until the test. ' + (h === 3 ? 'With little time left, three hours a week covers the most ground.' : h === 2 ? 'Two hours a week leaves time for a full review and practice tests before test day.' : 'With plenty of time, one hour a week builds skills steadily without burnout.');
		}
		if (weeks < 3) why += ' Time is short, so we will focus on the highest-value topics.';
		return { hoursPerWeek: h, reason: why, weeks: weeks };
	};

	/* ------------------------------------------------------------ plans and billing
	   Pricing matches the price calculator. A plan is a number of hours a week (1, 2 or 3) at $85, $80
	   or $75 an hour, billed as monthly bundles of 4 weeks (4, 8 or 12 hours a month).
	   - Months are counted from the start date. Month 1 is paid at sign-up; each later month is charged
	     the day before it starts. A month holds 4 weeks of sessions; any days past the 4th week are not
	     held (the agreement's "extra week" rule).
	   - Test prep runs until test day. A shorter final month is billed only for its hours before test day.
	   - Paying upfront covers every hour in the plan: $5 an hour off, never below $70, for plans over 8 hours. */
	C.DURATIONS = [60, 90, 120];                                       // sessions are 1 to 2 hours
	C.SPLITS = { 1: [[60]], 2: [[60, 60], [120]], 3: [[90, 90], [120, 60], [60, 60, 60]] };
	C.chargeDate = function (anchor, i) {
		// month 2 is charged the day before it starts, then the same day each month (Stripe's cadence)
		var d1 = C.addDays(C.addMonths(anchor, 1, +anchor.slice(8)), -1);
		return C.addMonths(d1, i - 1, +d1.slice(8));
	};
	C.monthStart = function (anchor, i) { return i === 0 ? anchor : C.addDays(C.chargeDate(anchor, i), 1); };
	C.monthStartMs = function (anchor, i) { return C.zonedToMs(C.monthStart(anchor, i), 0, C.TUTOR_TZ); };
	C.chargeMs = function (anchor, i) { return C.zonedToMs(C.chargeDate(anchor, i), C.CHARGE_HOUR * 60, C.TUTOR_TZ); };
	C.planKind = function (o) { return o.testId && C.test(o.testId) ? 'test' : (o.ongoing ? 'ongoing' : 'months'); };
	C.weeks = function (o, from, to) {
		// The weeks sessions can go in: 4 per month from the start date, stopping at test day.
		// o: { testId, months, ongoing, startDate }. Months [from, to); defaults to the whole plan.
		var kind = C.planKind(o), t = kind === 'test' ? C.test(o.testId) : null, out = [];
		var nMonths = kind === 'test' ? 12 : kind === 'ongoing' ? 1 : clamp(+o.months || 3, 1, 6);
		from = from || 0; to = to === undefined ? nMonths : to;
		for (var i = from; i < to; i++) {
			var ms0 = C.monthStart(o.startDate, i), next = C.monthStart(o.startDate, i + 1);
			if (t && ms0 >= t.date) break;
			for (var w = 0; w < 4; w++) {
				var ws = C.addDays(ms0, 7 * w), we = C.addDays(ws, 7);
				if (we > next) we = next;
				if (t && we > t.date) we = t.date;
				if (ws >= we) break;
				out.push({ month: i, week: w, start: ws, end: we });
			}
		}
		return out;
	};
	C.planFromSessions = function (o, template, sessions) {
		// o: { subject, testId, months, ongoing, hoursPerWeek, startDate, nowMs }. sessions: [{ms, dur, date, period, moved}]
		var H = clamp(+o.hoursPerWeek || 1, 1, 3), rate = C.RATES[H], fee = C.monthlyFee(H), perMonth = 4 * H * 60, TZ = C.TUTOR_TZ;
		var kind = C.planKind(o), t = kind === 'test' ? C.test(o.testId) : null;
		var list = sessions.slice().sort(function (a, b) { return a.ms - b.ms; });
		var byMonth = {};
		list.forEach(function (x) { byMonth[x.period] = (byMonth[x.period] || 0) + x.dur; });
		var idx = Object.keys(byMonth).map(Number).sort(function (a, b) { return a - b; }), months = [], total = 0;
		idx.forEach(function (i) {
			var min = byMonth[i], full = min >= perMonth, cms = i === 0 ? o.nowMs : C.chargeMs(o.startDate, i);
			var amount = full ? fee : Math.round(min / 60 * rate * 100) / 100;
			total += amount;
			months.push({ i: i, start: C.monthStart(o.startDate, i), end: C.addDays(C.monthStart(o.startDate, i + 1), -1), hours: min / 60, full: full, amount: amount, chargeMs: cms, chargeDate: C.localDate(cms, TZ) });
		});
		var hours = 0; list.forEach(function (x) { hours += x.dur / 60; });
		var m = {
			fee: fee, months: months, dueNow: months.length ? months[0].amount : 0,
			recurring: kind === 'ongoing' || months.length > 1,
			total: kind === 'ongoing' ? null : Math.round(total * 100) / 100,
			endMs: kind === 'months' ? C.chargeMs(o.startDate, clamp(+o.months || 3, 1, 6)) : null
		};
		var plan = {
			kind: kind, hoursPerWeek: H, rate: rate, tier: C.TIERS[H], monthlyFee: fee, periods: months.length,
			template: template, startDate: o.startDate, cutoffMs: t ? C.zonedToMs(t.date, 0, TZ) : null,
			testId: t ? t.id : null, testDate: t ? t.date : null, testLabel: t ? t.label : null,
			sessions: list, hours: hours, moved: list.filter(function (x) { return x.moved; }).length,
			firstDate: list.length ? list[0].date : o.startDate, lastDate: list.length ? list[list.length - 1].date : null, monthly: m
		};
		// weeks with fewer hours than chosen because no shared time was free (not counting a week cut short by test day)
		var perWeek = {};
		list.forEach(function (x) { var k = x.period + ':' + x.week; perWeek[k] = (perWeek[k] || 0) + x.dur; });
		plan.shortWeeks = C.weeks(o, 0, kind === 'ongoing' ? 1 : undefined).filter(function (w) {
			return C.daysBetween(w.start, w.end) === 7 && (kind !== 'ongoing' || w.month === 0) && (perWeek[w.month + ':' + w.week] || 0) < H * 60;
		}).length;
		var up = kind !== 'ongoing' && hours >= C.UPFRONT_MIN_HOURS && m.recurring ? C.upfrontPrice(hours, rate) : 0;
		plan.upfront = up && m.total - up > 0 ? { total: up, perHour: Math.round(up / hours), saves: Math.round((m.total - up) * 100) / 100 } : null;
		return plan;
	};
	// Google Ads conversion actions (account 993-258-3062)
	C.ADS = {
		consult: 'AW-18617309839/IXpSCKWv58sdEI-1tq1F',     // "Calendly booking (Ads tag)": a booked consultation (no value)
		consultName: 'Calendly booking (Ads tag)',
		enroll: 'AW-18617309839/422gCIWq59EdEI-1tq1F',      // "Online enrollment": a paid 1-on-1 enrollment
		group: ''                                           // "Group class enrollment": paste its label here once it exists in Google Ads (until then, class sales count under "Online enrollment")
	};
	// The value of an enrollment for analytics and Google Ads: what the family pays over the plan.
	// Month-to-month plans count their first 3 months.
	C.ESTIMATED_ONGOING_MONTHS = 3;
	C.planValue = function (plan, payment) {
		var m = plan.monthly;
		if (payment === 'upfront' && plan.upfront) return plan.upfront.total;
		if (plan.kind === 'ongoing') return Math.round((m.dueNow + (C.ESTIMATED_ONGOING_MONTHS - 1) * m.fee) * 100) / 100;
		return m.total;
	};
	C.planName = function (H) { return 'Tutoring: ' + (4 * H) + ' hours a month (' + C.hoursText(H) + ' a week)'; };
	C.monthLabel = function (plan, x) {
		var last = x === plan.monthly.months[plan.monthly.months.length - 1];
		var to = plan.kind === 'test' && last && !x.full ? 'test day' : C.monthDay(x.end);
		return (plan.kind === 'test' && last && !x.full && x.i > 0 ? 'Final month' : 'Month ' + (x.i + 1)) + ' (' + C.monthDay(x.start) + ' to ' + to + ')';
	};

	/* ------------------------------------------------------------ the scheduler
	   1. Your limits come first: teaching hours (12 to 8 PM Pacific), every busy block on your calendars,
	      full days off, holidays, and times other families hold.
	   2. Then the family's weekly availability: it picks a regular weekly pattern (which days, what time,
	      how the hours split into 1 to 2 hour sessions), favoring their top-choice times, sessions spread
	      across the week at the same time each day, sitting right next to your other commitments.
	   3. Then it plans every week on its own: when a week's regular time clashes with your calendar, that
	      session moves to the best other time that week within the family's availability. */
	function mergeBusy(list) {
		var b = (list || []).slice().sort(function (x, y) { return x[0] - y[0]; }), out = [];
		b.forEach(function (x) { var l = out[out.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else out.push([x[0], x[1]]); });
		return out;
	}
	function busyAt(s, e, busy) {
		var lo = 0, hi = busy.length;
		while (lo < hi) { var mid = (lo + hi) >> 1; if (busy[mid][1] <= s) lo = mid + 1; else hi = mid; }
		return lo < busy.length && busy[lo][0] < e;
	}
	function touches(s, e, busy) {
		// +1 right next to another commitment, -0.6 if it leaves a gap under an hour, 0 otherwise
		var touch = false, gap = false;
		for (var i = 0; i < busy.length; i++) {
			var b = busy[i];
			if (b[0] > e + 3600000) break;
			if (b[1] < s - 3600000) continue;
			if (b[1] === s || b[0] === e) touch = true;
			else if ((b[1] < s && s - b[1] < 3600000) || (b[0] > e && b[0] - e < 3600000)) gap = true;
		}
		return touch ? (gap ? 0.4 : 1) : (gap ? -0.6 : 0);
	}
	C.famLevel = function (ms, dur, tz, avail) {
		var p = C.partsCached(ms, tz), t = p.h * 60 + p.mi;
		if (t + dur > 24 * 60) return 0;
		var lvl = 2;
		for (var h = Math.floor(t / 60); h * 60 < t + dur; h++) { var v = avail[p.dow + '-' + h] || 0; if (!v) return 0; lvl = Math.min(lvl, v); }
		return lvl;
	};
	C.makeCtx = function (o) {
		// o: { windows, busy, familyTz, avail, nowMs, testId }
		var t = o.testId ? C.test(o.testId) : null;
		return { windows: o.windows, busy: mergeBusy(o.busy), tz: o.familyTz, avail: o.avail || {},
			minStart: o.nowMs + C.MIN_NOTICE_DAYS * DAY - 6 * 3600000, cutoff: t ? C.zonedToMs(t.date, 0, C.TUTOR_TZ) : Infinity };
	};
	function slotOk(ctx, date, start, dur, extra) {
		// 0 if the slot can't be used, else the family's level (1 works, 2 top choice)
		if (skipped(date)) return 0;
		var dow = C.dowOf(date);
		if (!(ctx.windows[dow] || []).some(function (w) { return start >= w[0] && start + dur <= w[1]; })) return 0;
		var s = C.zonedToMs(date, start, C.TUTOR_TZ), e = s + dur * 60000;
		if (s < ctx.minStart || e > ctx.cutoff) return 0;
		if (busyAt(s, e, ctx.busy) || (extra && busyAt(s, e, extra))) return 0;
		return ctx.avail === null ? 2 : C.famLevel(s, dur, ctx.tz, ctx.avail);
	}
	function dateInWeek(wk, dow) { var d = C.firstOnOrAfter(wk.start, dow); return d < wk.end ? d : null; }
	C.planWeeks = function (ctx, template, weeks, targetByMonth) {
		// Places the template's sessions in each week: first at their regular times, then any that clash
		// move to the best other time that week. Returns the sessions and how many hours couldn't fit.
		var out = [], placed = [], unfilled = 0, usedByMonth = {};
		weeks.forEach(function (wk) {
			var dates = [], mine = [], pending = [];
			for (var d = wk.start; d < wk.end; d = C.addDays(d, 1)) dates.push(d);
			function fits(ts) {
				var limit = targetByMonth ? (targetByMonth[wk.month] || 0) : Infinity;
				return (usedByMonth[wk.month] || 0) + ts.dur <= limit;
			}
			function put(ts, ti, date, min, moved) {
				var ms = C.zonedToMs(date, min, C.TUTOR_TZ);
				var x = { ms: ms, dur: ts.dur, date: date, period: wk.month, week: wk.week, slot: ti, moved: moved };
				out.push(x); mine.push(x); placed.push([ms, ms + ts.dur * 60000]);
				usedByMonth[wk.month] = (usedByMonth[wk.month] || 0) + ts.dur;
			}
			var partial = C.daysBetween(wk.start, wk.end) < 7;
			template.forEach(function (ts, ti) {
				if (!fits(ts)) return;
				var date = dateInWeek(wk, ts.dow);
				if (partial && !date) return;   // a week cut short by test day only keeps the sessions that fall in it
				if (date && slotOk(ctx, date, ts.min, ts.dur, mergeBusy(placed))) put(ts, ti, date, ts.min, false);
				else pending.push(ti);
			});
			pending.forEach(function (ti) {
				var ts = template[ti];
				if (!fits(ts)) return;
				var extra = mergeBusy(placed), date = dateInWeek(wk, ts.dow), best = null, bestScore = -Infinity;
				dates.forEach(function (d) {
					var dow = C.dowOf(d), dayTaken = mine.some(function (x) { return x.date === d; });
					var nextTo = mine.some(function (x) { return Math.abs(C.daysBetween(x.date, d)) === 1; });
					(ctx.windows[dow] || []).forEach(function (w) {
						for (var m = w[0]; m + ts.dur <= w[1]; m += 30) {
							var lvl = slotOk(ctx, d, m, ts.dur, extra);
							if (!lvl) continue;
							var s = C.zonedToMs(d, m, C.TUTOR_TZ);
							var sc = 2 * lvl + (d === date ? 3 : 0) + (m === ts.min ? 1.5 : 0) - (dayTaken ? 4 : 0) - (nextTo ? 0.8 : 0)
								- 0.3 * Math.abs(C.daysBetween(date || wk.start, d)) - Math.abs(m - ts.min) / 240 + touches(s, s + ts.dur * 60000, ctx.busy);
							if (sc > bestScore) { bestScore = sc; best = { date: d, min: m }; }
						}
					});
				});
				if (best) put(ts, ti, best.date, best.min, true);
				else unfilled += ts.dur;
			});
		});
		return { sessions: out.sort(function (a, b) { return a.ms - b.ms; }), unfilled: unfilled, moved: out.filter(function (x) { return x.moved; }).length };
	};
	C.findSchedules = function (o) {
		// o: { hoursPerWeek, windows, busy, familyTz, avail, startDate, nowMs, testId, months, ongoing, max }
		var H = clamp(+o.hoursPerWeek || 1, 1, 3), ctx = C.makeCtx(o), weeks = C.weeks(o);
		if (!weeks.length) return [];
		var startMs = C.zonedToMs(o.startDate, 0, C.TUTOR_TZ), durs = {};
		C.SPLITS[H].forEach(function (sp) { sp.forEach(function (d) { durs[d] = 1; }); });
		// 1. score every possible session (day, start, length) across all the plan's weeks
		var cands = {};
		for (var dow = 0; dow < 7; dow++) Object.keys(durs).map(Number).forEach(function (dur) {
			var list = [];
			(ctx.windows[dow] || []).forEach(function (w) {
				for (var m = w[0]; m + dur <= w[1]; m += 30) {
					var ok = 0, bad = 0, lvl = 0, adj = 0, adjN = 0, first = null, famMin = null;
					weeks.forEach(function (wk) {
						var d = dateInWeek(wk, dow);
						if (!d) return;
						var l = slotOk(ctx, d, m, dur);
						if (!l) { if (d >= o.startDate) bad++; return; }
						var s = C.zonedToMs(d, m, C.TUTOR_TZ);
						if (first === null) { first = s; var fp = C.tzParts(s, ctx.tz); famMin = fp.h * 60 + fp.mi; }
						var t = touches(s, s + dur * 60000, ctx.busy);
						if (t || adjN < 4) { adj += t; adjN++; }
						ok++; lvl += l;
					});
					if (!ok) continue;
					// the family's top-choice times count most, then sitting next to your other commitments
					var avg = lvl / ok, sc = (avg >= 1.999 ? 4 : avg > 1 ? 2.5 : 1) * dur / 60 + 1.5 * adj / Math.max(1, adjN) - 0.5 * bad;
					if (famMin + dur > 21 * 60) sc -= 3; else if (famMin + dur > 20 * 60 + 30) sc -= 1;
					list.push({ dow: dow, min: m, dur: dur, score: sc, first: first, famMin: famMin, bad: bad });
				}
			});
			list.sort(function (a, b) { return b.score - a.score || a.first - b.first; });
			cands[dow + ':' + dur] = list.slice(0, 4);
		});
		// 2. combine them into weekly patterns
		var combos = [];
		var prefBySplit = { '60': 0, '60,60': 1.5, '120': 0, '90,90': 1.5, '120,60': 1, '60,60,60': 0.5 };
		C.SPLITS[H].forEach(function (sp) {
			var n = sp.length;
			(function chooseDays(start, days) {
				if (days.length === n) {
					// every distinct way to give these days the split's lengths
					var perms = {};
					(function perm(arr, rest) {
						if (!rest.length) { perms[arr.join(',')] = arr.slice(); return; }
						rest.forEach(function (d, i) { perm(arr.concat([d]), rest.slice(0, i).concat(rest.slice(i + 1))); });
					})([], sp);
					Object.keys(perms).forEach(function (key) {
						var lens = perms[key];
						(function pick(i, chosen) {
							if (i === n) { combos.push({ sessions: chosen.slice(), split: sp.join(',') }); return; }
							(cands[days[i] + ':' + lens[i]] || []).forEach(function (c) { chosen.push(c); pick(i + 1, chosen); chosen.pop(); });
						})(0, []);
					});
					return;
				}
				for (var d = start; d < 7; d++) chooseDays(d + 1, days.concat([d]));
			})(0, []);
		});
		combos.forEach(function (cb) {
			var s = prefBySplit[cb.split] || 0, ss = cb.sessions;
			ss.forEach(function (x) { s += x.score; });
			if (ss.length >= 2) {
				var ds = ss.map(function (x) { return x.dow; }).sort(function (a, b) { return a - b; }), gaps = [];
				for (var i = 1; i < ds.length; i++) gaps.push(ds[i] - ds[i - 1]);
				gaps.push(7 - (ds[ds.length - 1] - ds[0]));
				var g = Math.min.apply(null, gaps), ones = gaps.filter(function (x) { return x === 1; }).length;
				if (ss.length === 2) s += g >= 3 ? 4 : g === 2 ? 3.5 : -3; else s += g >= 2 ? 4 : -2 * ones;
				var fm = ss.map(function (x) { return x.famMin; }), spread = Math.max.apply(null, fm) - Math.min.apply(null, fm);
				s += spread === 0 ? 1.5 : spread <= 60 ? 0.5 : 0;
			}
			var first = Math.min.apply(null, ss.map(function (x) { return x.first; }));
			s -= Math.min(1, 0.05 * Math.max(0, (first - startMs) / DAY));
			cb.score = s;
		});
		combos.sort(function (a, b) { return b.score - a.score; });
		// 3. plan every week for the best patterns, then rank by how well the weeks actually worked out
		var tried = [], seen = {};
		for (var i = 0; i < combos.length && tried.length < 16; i++) {
			var tpl = combos[i].sessions.map(function (x) { return { dow: x.dow, min: x.min, dur: x.dur }; }).sort(function (a, b) { return a.dow - b.dow || a.min - b.min; });
			var key = tpl.map(function (x) { return x.dow + ':' + x.min + ':' + x.dur; }).join(',');
			if (seen[key]) continue;
			seen[key] = 1;
			var res = C.planWeeks(ctx, tpl, weeks);
			if (!res.sessions.length) continue;
			tried.push({ template: tpl, sessions: res.sessions, unfilled: res.unfilled, moved: res.moved, score: combos[i].score - 3 * res.unfilled / 60 - 0.4 * res.moved });
		}
		tried.sort(function (a, b) { return b.score - a.score; });
		var out = [], max = o.max || 3;
		function similar(a, b) {
			if (a.length !== b.length) return false;
			for (var i = 0; i < a.length; i++) if (a[i].dow !== b[i].dow || a[i].dur !== b[i].dur || Math.abs(a[i].min - b[i].min) > 30) return false;
			return true;
		}
		// offer different days first, then other times or session lengths on the same days
		function days(t) { return t.map(function (x) { return x.dow; }).sort().join(','); }
		tried.forEach(function (x) { if (out.length < max && !out.some(function (y) { return days(x.template) === days(y.template); })) out.push(x); });
		tried.forEach(function (x) { if (out.length < max && out.indexOf(x) < 0 && !out.some(function (y) { return similar(x.template, y.template); })) out.push(x); });
		out.sort(function (a, b) { return b.score - a.score; });
		out.forEach(function (x) { x.score = Math.round(x.score * 100) / 100; });
		return out;
	};
	C.checkSessions = function (o, sessions, busy, windows) {
		// Validates sessions sent back by the website before payment: each must still be free, in the
		// teaching hours, inside the plan's weeks, and no more than the paid hours per week and month.
		var H = clamp(+o.hoursPerWeek || 1, 1, 3), ctx = C.makeCtx({ windows: windows, busy: busy, familyTz: o.familyTz, avail: null, nowMs: o.nowMs, testId: o.testId });
		ctx.avail = null;
		var weeks = C.weeks(o), byWeek = {}, byMonth = {}, out = [], taken = [];
		for (var i = 0; i < sessions.length; i++) {
			var ms = +sessions[i].ms, dur = +sessions[i].dur;
			if (C.DURATIONS.indexOf(dur) < 0 || ms % 1800000) return null;
			var date = C.localDate(ms, C.TUTOR_TZ), p = C.tzParts(ms, C.TUTOR_TZ), min = p.h * 60 + p.mi;
			var wk = null; weeks.forEach(function (w) { if (date >= w.start && date < w.end) wk = w; });
			if (!wk || !slotOk(ctx, date, min, dur, mergeBusy(taken))) return null;
			var k = wk.month + ':' + wk.week;
			byWeek[k] = (byWeek[k] || 0) + dur; byMonth[wk.month] = (byMonth[wk.month] || 0) + dur;
			if (byWeek[k] > H * 60 || byMonth[wk.month] > 4 * H * 60) return null;
			taken.push([ms, ms + dur * 60000]);
			out.push({ ms: ms, dur: dur, date: date, period: wk.month, week: wk.week, moved: !!sessions[i].moved });
		}
		return out.sort(function (a, b) { return a.ms - b.ms; });
	};
	C.estimatePlan = function (o) {
		// For the price calculator: a typical schedule with no conflicts.
		var H = clamp(+o.hoursPerWeek || 1, 1, 3), d = C.dowOf(o.startDate);
		var tpl = { 1: [[0, 60]], 2: [[0, 60], [3, 60]], 3: [[0, 90], [3, 90]] }[H].map(function (x) { return { dow: (d + x[0]) % 7, min: 16 * 60, dur: x[1] }; });
		var ctx = C.makeCtx({ windows: { 0: [[0, 1440]], 1: [[0, 1440]], 2: [[0, 1440]], 3: [[0, 1440]], 4: [[0, 1440]], 5: [[0, 1440]], 6: [[0, 1440]] }, busy: [], familyTz: C.TUTOR_TZ, avail: null, nowMs: o.nowMs - 7 * DAY, testId: o.testId });
		ctx.avail = null;
		var res = C.planWeeks(ctx, tpl, C.weeks(o));
		return C.planFromSessions(o, tpl, res.sessions);
	};
	C.sessionsKey = function (sessions) { return sessions.map(function (x) { return x.ms + '+' + x.dur; }).join(','); };

	/* ------------------------------------------------------------ labels in the family's time zone */
	C.templateText = function (template, startDate, tz, longZone) {
		var L = template.map(function (s) {
			var ms = C.zonedToMs(C.firstOnOrAfter(startDate, s.dow), s.min, C.TUTOR_TZ), p = C.tzParts(ms, tz);
			return { day: C.DOW[p.dow], time: C.clockRange(p.h * 60 + p.mi, s.dur), abbr: longZone ? '(' + C.tzName(tz) + ')' : C.tzAbbr(ms, tz) };
		});
		var same = L.every(function (x) { return x.time === L[0].time; }), days = L.map(function (x) { return x.day + 's'; });
		var dayText = days.length === 1 ? days[0] : days.length === 2 ? days.join(' and ') : days.slice(0, -1).join(', ') + ', and ' + days[days.length - 1];
		if (same) return dayText + ', ' + L[0].time + ' ' + L[0].abbr;
		var parts = L.map(function (x) { return x.day + 's ' + x.time; });
		return (parts.length === 2 ? parts.join(' and ') : parts.slice(0, -1).join(', ') + ', and ' + parts[parts.length - 1]) + ' ' + L[0].abbr;
	};
	C.sessionLabel = function (ms, tz, dur) {
		var p = C.tzParts(ms, tz), d = p.y + '-' + pad(p.m) + '-' + pad(p.d);
		return C.shortDate(d) + ', ' + C.clockRange(p.h * 60 + p.mi, dur || C.SESSION_MIN) + ' ' + C.tzAbbr(ms, tz);
	};
	C.hoursText = function (h) { return (h === Math.round(h) ? String(h) : h.toFixed(1)) + (h === 1 ? ' hour' : ' hours'); };

	/* ------------------------------------------------------------ the agreement
	   Adapted from "Tutoring Services Agreement & Policies (Template)". Keep the two in sync. */
	C.agreementHtml = function (d) {
		// d: { parentName, parentEmail, parentPhone, studentName, grade, subjectLabel, plan, payment, familyTz,
		//      signedName, signedDate, shareResults }
		var e = C.esc, p = d.plan, up = d.payment === 'upfront', m = p.monthly, tz = d.familyTz || C.TUTOR_TZ, once = up || !m.recurring;
		var sched = C.templateText(p.template, p.startDate, tz, true), H = p.hoursPerWeek;
		var lens = p.template.map(function (x) { return x.dur; }), lenText = lens.every(function (x) { return x === lens[0]; }) ? C.hoursText(lens[0] / 60) + ' each' : lens.map(function (x) { return C.hoursText(x / 60); }).join(' and ');
		var rateText = '$' + p.rate.toFixed(2);
		var rows = [
			['Tutor', C.TUTOR.name],
			['Tutor email', C.TUTOR.email],
			['Parent/Guardian', d.parentName || '[Parent/guardian name]'],
			['Parent email and phone', (d.parentEmail || '[email]') + (d.parentPhone ? ', ' + d.parentPhone : '')],
			['Student', (d.studentName || '[Student name]') + (d.grade ? ', Grade ' + d.grade : '')],
			['Focus', d.subjectLabel + (p.testLabel ? ' for the ' + p.testLabel : '')],
			['Weekly hours', C.hoursText(H) + ' a week'],
			['Regular sessions', sched + ' (' + lenText + '), starting ' + C.longDate(p.firstDate)]
		];
		if (p.moved) rows.push(['Weeks at a different time', p.moved + (p.moved === 1 ? ' session is' : ' sessions are') + ' at another time in its week, because of Tutor\'s schedule, a holiday, or test day. Every session date is listed in the confirmation email and calendar invites.']);
		if (up) {
			rows.push(['Plan', C.hoursText(p.hours) + ', paid upfront']);
			rows.push(['Upfront price', C.money(p.upfront.total) + ' (about $' + p.upfront.perHour + ' per hour)']);
			rows.push(['Sessions covered', p.sessions.length + ' sessions (' + C.hoursText(p.hours) + ') from ' + C.longDate(p.firstDate) + ' to ' + C.longDate(p.lastDate)]);
		} else {
			rows.push(['Monthly hours', (4 * H) + ' hours per month']);
			rows.push(['Monthly fee', C.money(m.fee) + ' per month (' + rateText + ' per hour)']);
			m.months.forEach(function (x, j) {
				rows.push([C.monthLabel(p, x), C.money(x.amount) + (x.full ? '' : ' for ' + C.hoursText(x.hours) + (p.kind === 'test' ? ' before test day' : '')) + ', ' + (j === 0 ? 'charged at sign-up' : 'charged ' + C.longDate(x.chargeDate))]);
			});
			if (p.kind === 'ongoing') rows.push(['Later months', C.money(m.fee) + ' each, charged automatically the day before each month starts']);
			if (p.kind === 'test') rows.push(['Plan ends', C.longDate(p.testDate) + ', test day']);
			if (p.kind === 'months') rows.push(['Plan ends', 'After ' + p.periods + (p.periods === 1 ? ' month' : ' months') + ', on ' + C.longDate(m.months[m.months.length - 1].end)]);
		}
		rows.push(['Effective date', d.signedDate ? C.longDate(d.signedDate) : 'The date Parent signs']);
		var table = '<table class="ag-t">' + rows.map(function (r) { return '<tr><th>' + e(r[0]) + '</th><td>' + e(r[1]) + '</td></tr>'; }).join('') + '</table>';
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
		var fees = ['<b>Rate.</b> Tutoring under this plan costs ' + rateText + ' per hour' + (up ? ', reduced to the upfront price shown in Agreement Details' : '') + '. Sessions last 1 to 2 hours, and each is billed for its length.'];
		if (up) {
			fees.push('<b>Upfront payment through Stripe.</b> Parent pays the upfront price in full at sign-up through Stripe\'s secure checkout. It covers the sessions in the plan shown in Agreement Details.');
			fees.push('<b>Additional sessions.</b> Parent may request sessions beyond the plan, subject to Tutor\'s availability. Additional sessions are billed at $' + C.BASE_RATE.toFixed(2) + ' per hour on a separate invoice, due before the session.');
			fees.push('<b>Unused hours.</b> Prepaid sessions that are missed or cancelled late count as used. Sessions cancelled with notice become account credits as described under Scheduling, Cancellations, and Credits.');
		} else {
			fees.push('<b>Fixed monthly hours.</b> Parent signs up for the number of hours per month shown in Agreement Details. The monthly fee stays the same every month, no matter how many weeks the month has. Tutor schedules that many hours each month at the regular session times, or at another time in the same week when a regular time conflicts with Tutor\'s schedule or a holiday. In a month with an extra week, the extra slot is not held unless Parent asks for an additional session.');
			fees.push('<b>Additional sessions.</b> Parent may request sessions beyond the monthly hours, subject to Tutor\'s availability. Additional sessions are billed at $' + C.BASE_RATE.toFixed(2) + ' per hour on a separate invoice, due before the session.');
			fees.push('<b>Unused hours.</b> Prepaid hours that are not used do not carry over to the next month, except as account credits described under Scheduling, Cancellations, and Credits.');
			if (m.recurring) fees.push('<b>Advance payment through Stripe.</b> Each month is paid in advance. Month 1 is paid at sign-up through Stripe\'s secure checkout, which also saves Parent\'s payment method. Each following month is charged automatically the day before it starts, as shown in Agreement Details' + (p.kind === 'ongoing' ? ', until the agreement ends' : '') + '.');
			else fees.push('<b>Payment through Stripe.</b> Parent pays for the plan in full at sign-up through Stripe\'s secure checkout.');
			if (p.kind === 'test') fees.push('<b>Final month.</b> The plan ends on test day. If test day falls before the end of a month, that month is billed only for the hours scheduled before test day, at the hourly rate above.');
			if (p.kind === 'months' && m.recurring) fees.push('<b>End of the plan.</b> Monthly charges stop after the number of months shown in Agreement Details. Parent and Tutor may agree in writing to continue month to month.');
			if (m.recurring) {
				fees.push('<b>Renewal reminders.</b> Parent will receive an email at least 1 day before each monthly charge. The email includes a link to update the payment method or cancel future payments.');
				fees.push('<b>Missed payments.</b> If a monthly charge fails, Tutor will let Parent know, and sessions will pause until payment is made. Sessions missed during a pause are treated as late cancellations, although Tutor will try to reschedule them when possible.');
			}
		}
		fees.push('<b>Fees.</b> Tutor does not add card or processing fees. Any fees charged by Parent\'s own bank or card issuer are Parent\'s responsibility.');
		if (!once) fees.push('<b>Rate changes.</b> Tutor may change the hourly rate by giving at least 30 days\' written notice before the start of a new billing month. Parent may end the agreement before the new rate takes effect.');
		h.push(sec(once ? 'Fees and Payment' : 'Fees and Monthly Billing', fees));
		h.push(sec('Scheduling, Cancellations, and Credits', [
			'<b>Regular schedule.</b> Sessions take place at the regular session times shown in Agreement Details. If a regular time conflicts with Tutor\'s schedule or a holiday, that week\'s session is moved to another time in the same week within the availability Parent gave, and the calendar invite shows the new time. The regular times can be changed if Parent and Tutor agree.',
			'<b>Rescheduling.</b> If Parent and Tutor agree to move a session to another date, the session takes place on the new date and no credit is issued. Rescheduled sessions should be held within 30 days of the original date.',
			'<b>Cancellations with at least 24 hours\' notice.</b> Parent may cancel a session without penalty by notifying Tutor at least 24 hours before it starts. If the session is not rescheduled, its full amount is added to Parent\'s account as a credit.',
			'<b>Late cancellations and no-shows.</b> A session cancelled less than 24 hours before it starts, or missed without notice, counts as used, and no credit is issued. The only exception is the waiver described under Illness and Emergencies.',
			'<b>Late arrival.</b> If Student joins late, the session still ends at its scheduled time, and the full session counts as used.',
			'<b>Cancellations by Tutor.</b> If Tutor needs to cancel, Tutor will give as much notice as possible. Parent may choose either a make-up session or a credit for the full session amount.',
			'<b>Technical problems.</b> If a session is cut short by a problem with Tutor\'s internet or equipment, Tutor will make up the lost time. If it cannot be made up within 30 days, Parent receives a credit for the lost time, rounded up to the nearest half hour. If a problem on Student\'s side cuts a session short, the session counts as held, but Tutor will try to make up the remaining time when possible.',
			once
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
		var ending = ['<b>Ending with notice.</b> Either Parent or Tutor may end this agreement at any time by giving at least 14 days\' written notice. Email is sufficient.' + (once ? '' : ' Cancelling future payments through the Stripe link in a renewal email also counts as written notice.')];
		if (once) ending.push('<b>Sessions during the notice period.</b> Sessions scheduled during the 14-day notice period continue as normal, and the usual cancellation rules apply.');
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
			: !m.recurring ? 'a one-time payment of ' + C.money(m.total)
			: 'a payment of ' + C.money(m.dueNow) + ' at sign-up for month 1 and automatic monthly charges as shown in Agreement Details' + (p.kind === 'ongoing' ? ' until the agreement ends' : '');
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
			hoursPerWeek: clamp(parseInt(b.hoursPerWeek || b.perWeek, 10) || 1, 1, 3),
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
		out.template = Array.isArray(b.template) ? b.template.slice(0, 3).map(function (x) {
			return { dow: clamp(parseInt(x.dow, 10) || 0, 0, 6), min: clamp(parseInt(x.min, 10) || 0, 0, 1410), dur: C.DURATIONS.indexOf(+x.dur) >= 0 ? +x.dur : 60 };
		}) : [];
		out.sessions = Array.isArray(b.sessions) ? b.sessions.slice(0, 160).map(function (x) { return { ms: Math.round(+x.ms) || 0, dur: +x.dur || 0, moved: !!x.moved }; }) : [];
		return out;
	};
	C.subjectLabel = function (b) {
		if (b.subject === 'math') return 'Math tutoring' + (b.course ? ' (' + b.course + ')' : '');
		return (C.SUBJECTS[b.subject] || {}).label || 'Tutoring';
	};
	/* ------------------------------------------------------------ the Group SAT Class (a group class)
	   One place for its dates, price and rules: the page, the agreement and the back office all read these.
	   Agreement text: keep in sync with the doc "Group SAT Class: website copy and agreement". */
	C.CLASS = {
		id: 'sat-class-2027-03', name: 'Group SAT Class', price: 299, seats: 20, min: 3,
		dates: ['2027-01-10', '2027-01-17', '2027-01-24', '2027-01-31', '2027-02-07', '2027-02-14', '2027-02-21', '2027-02-28'],
		start: 720, dur: 60,                       // 12:00 to 1:00 PM Pacific
		closes: '2027-01-08',                      // registration closes at the end of this day (Pacific)
		infoBy: '2027-01-09',                      // meeting information goes out by the end of this day
		holdTimes: true                            // keeps private sessions off the class times; set to false if the class doesn't run
	};
	C.classClosesMs = function () { return C.zonedToMs(C.addDays(C.CLASS.closes, 1), 0, C.TUTOR_TZ); };
	C.classSessions = function () { return C.CLASS.dates.map(function (d) { return { ms: C.zonedToMs(d, C.CLASS.start, C.TUTOR_TZ), dur: C.CLASS.dur }; }); };
	C.SERVICE = { sat: '1-on-1 SAT Prep', act: '1-on-1 ACT Prep', psat: '1-on-1 PSAT Prep', math: '1-on-1 Math Tutoring', 'group-sat': 'Group SAT Class' };
	C.serviceTag = function (k) { return k === 'group-sat' ? 'group_sat' : '1on1_' + k; };   // the same tag in Analytics, Google Ads and Stripe
	C.CLASS_CONSENT = 'I am the student\'s parent or legal guardian. I have read and agree to the Group SAT Class Agreement & Policies, including the one-time payment of $299.00, the no-refund policy, and the recording of classes that Student attends.';
	C.classAgreementHtml = function (d) {
		// d: { parentName, parentEmail, parentPhone, studentName, grade, signedName, signedDate, shareResults ('yes' | 'no' | '') }
		var e = C.esc, day = d.signedDate ? C.monthDay(d.signedDate) + ', ' + d.signedDate.slice(0, 4) : '';
		function sec(title, list) { return '<h3>' + title + '</h3><ul>' + list.map(function (x) { return '<li><b>' + x[0] + '</b> ' + x[1] + '</li>'; }).join('') + '</ul>'; }
		var rows = [
			['Tutor', C.TUTOR.name + ', ' + C.TUTOR.email],
			['Parent/Guardian', d.parentName || '[Parent/guardian name]'],
			['Parent email and phone', (d.parentEmail || '[email]') + (d.parentPhone ? ', ' + d.parentPhone : '')],
			['Student', (d.studentName || '[Student name]') + (d.grade ? ', Grade ' + d.grade : '')],
			['Schedule', 'Sundays, 12:00 to 1:00 PM Pacific'],
			['Class dates', 'January 10, 17, 24, and 31; February 7, 14, 21, and 28, 2027'],
			['Format', 'Live online group class on Google Meet, up to ' + C.CLASS.seats + ' students'],
			['Price', '$299.00 for all eight classes. All payments are final.']
		];
		var h = ['<h2>Group SAT Class Agreement &amp; Policies</h2>',
			'<p>This agreement is between Lakshya Chauhan ("Tutor") and the parent or guardian named below ("Parent") for the enrollment of the student named below ("Student") in the Group SAT Class ("Class"). It starts when Parent signs and pays, and ends after the last class. It covers the Class only. Private tutoring needs a separate agreement.</p>',
			'<h3>Class Details</h3><table class="ag-t"><tbody>' + rows.map(function (r) { return '<tr><th>' + e(r[0]) + '</th><td>' + e(r[1]) + '</td></tr>'; }).join('') + '</tbody></table>',
			sec('The Class', [
				['What\'s included.', 'The price covers the eight live classes, the class recordings, all written class materials, and the practice problems and answer keys described below. It does not include private tutoring, SAT registration, or College Board fees.'],
				['Class structure.', 'Each one-hour class has about 35 minutes of work on 5 to 7 problems on that day\'s topic, then about 25 minutes of discussion of the practice problems from the previous class. In the first class, those 25 minutes are used for additional problems.'],
				['Optional practice problems.', 'After every class except the last, Tutor will provide practice problems on the topics covered in that class, along with an answer key. Completing them is recommended but not required.'],
				['Recordings and materials.', 'After each class, Tutor will provide enrolled families with the recording and all class materials, including anything written during class.'],
				['Who it\'s for.', 'The Class moves quickly and is designed for students scoring about 1350 or higher. Parent is responsible for deciding whether it is a good fit and may ask Tutor for advice before enrolling.'],
				['Topics.', 'Tutor may change the order or mix of topics to suit the group.'],
				['No guaranteed outcomes.', 'Tutor does not guarantee any test score, score increase, or admissions result.']]),
			sec('Payment', [
				['One payment.', 'Parent pays the full price at sign-up through Stripe\'s secure checkout. There are no automatic or recurring charges.'],
				['Holding a seat.', 'Student\'s seat is reserved once this agreement is signed and payment is received. Registration closes at 11:59 PM Pacific on January 8, 2027. Students cannot join after that.'],
				['Fees.', 'Tutor does not add card or processing fees. Any fees charged by Parent\'s own bank or card issuer are Parent\'s responsibility.']]),
			sec('Cancellations and Refunds', [
				['All payments are final.', 'Parent may withdraw Student at any time, but Tutor does not give full or partial refunds or credits for any reason. This includes missed classes, schedule conflicts, illness, dissatisfaction, test scores, and removal from the Class.'],
				['Only exception: minimum enrollment.', 'The Class needs at least 3 registered students when registration closes at 11:59 PM Pacific on January 8, 2027. If fewer than 3 have registered by then, the Class will not run. Tutor will notify Parent by 11:59 PM Pacific on January 9, 2027, and refund Parent\'s full payment.'],
				['Refund timing.', 'If the Class does not run, Tutor will send the refund to the original payment method through Stripe within 14 days. The card issuer decides when it appears on Parent\'s statement.'],
				['Legal rights.', 'This section applies to the full extent the law allows. It does not take away any right that the law does not let Parent give up.']]),
			sec('Attendance and Schedule Changes', [
				['Missed classes.', 'Classes missed by Student are not refunded, credited, or made up. Student can use the recording and class materials to catch up.'],
				['If Tutor cancels a class.', 'Tutor will give as much notice as possible and hold a make-up class before March 6, 2027. The make-up will be recorded, and no refund is owed if Student cannot attend it.'],
				['Technical problems.', 'If a problem with Tutor\'s internet or equipment cuts a class short by 15 minutes or more, Tutor will make up the lost time before March 6, 2027, either live or with a recorded lesson. If the problem is on Student\'s side, the class counts as held.'],
				['Changes to the SAT.', 'Tutor does not control the SAT schedule. If the College Board moves or cancels a test, the Class continues as planned.']]),
			sec('Student Conduct', [
				['Respect.', 'Student agrees to be respectful, stay on topic, and not disrupt the class.'],
				['Class materials.', 'The recordings, written materials, practice problems, answer keys, and meeting link are for Student\'s use only and may not be shared, posted, or sold.'],
				['Removal.', 'Tutor may remove a student from a class for disruptive or unsafe behavior. For repeated or serious behavior, Tutor may end Student\'s enrollment after notifying Parent. No refund is owed.']]),
			sec('Student Safety and Privacy', [
				['Group setting.', 'Parent understands that other students in the Class can see and hear Student and can see the name Student uses. Student may use a first name only and may keep the camera and microphone off.'],
				['Adult at home.', 'A parent, guardian, or another adult chosen by Parent should be at home during classes.'],
				['Communication.', 'Tutor arranges enrollment and billing with Parent. If the Class runs, Tutor will email the meeting information to all registered families by 11:59 PM Pacific on January 9, 2027. When Tutor sends a written message to Student, Tutor will copy Parent. Tutor will not contact Student through private social media messaging.'],
				['Email privacy.', 'Tutor will not show families\' email addresses to one another in group emails.'],
				['Classes are recorded.', 'Tutor records every class, including video, audio, chat, and shared screens. By signing, Parent consents to Tutor recording Student and agrees to tell Student that classes are recorded. Tutor will share recordings only with enrolled families and will not post them publicly or use them for marketing without Parent\'s written permission. Parent and Student may not make their own recordings.'],
				['Confidentiality.', 'Tutor will keep Student\'s scores, learning needs, and contact details confidential and use them only to provide and bill for the Class. The only exceptions are disclosures required by law or needed to protect someone\'s safety.'],
				['Sharing results.', 'Tutor will not share Student\'s name, scores, or results publicly without Parent\'s written permission. Parent can give or withhold permission at sign-up and can change that choice at any time by email.']]),
			sec('Legal Terms', [
				['Independent contractor.', 'Tutor provides services independently and is not an employee, agent, or legal guardian of Student or Parent.'],
				['Limitation of liability.', 'To the extent the law allows, Tutor\'s total liability for any claim relating to the Class will not exceed the amount Parent paid for it. Neither side is liable for indirect, incidental, or consequential damages.'],
				['Events outside either side\'s control.', 'Neither side is in breach because of delays or cancellations caused by events outside its reasonable control, such as severe weather or internet or power outages. Cancellations and Refunds and Attendance and Schedule Changes explain what happens to any affected class.'],
				['Notices.', 'Written notices may be sent by email to the addresses in Class Details.'],
				['Changes.', 'This document is the full agreement between Parent and Tutor about the Class. Any change must be agreed to by both in writing, and email is sufficient.'],
				['Governing law.', 'This agreement is governed by the laws of Washington State, without regard to conflict-of-law rules.'],
				['Severability.', 'If any part of this agreement is found unenforceable, the rest remains in effect.'],
				['Electronic signature.', 'Parent and Tutor agree that typing a name and checking the agreement box on Tutor\'s website is a valid electronic signature, with the same effect as signing by hand.']]),
			'<h3>Acceptance and Signature</h3><p>' + e(C.CLASS_CONSENT) + '</p>',
			'<p>Tutor <b>' + (d.shareResults === 'yes' ? 'may' : d.shareResults === 'no' ? 'may not' : '[may / may not]') + '</b> share Student\'s first name and results publicly, such as on Tutor\'s website.</p>',
			'<table class="ag-t ag-sig"><thead><tr><th>Role</th><th>Printed name</th><th>Signature</th><th>Date</th></tr></thead><tbody>'
				+ '<tr><td>Parent/Guardian</td><td>' + e(d.parentName || '') + '</td><td class="sig">' + e(d.signedName || '') + '</td><td>' + e(d.signedName ? day : '') + '</td></tr>'
				+ '<tr><td>Tutor</td><td>Lakshya Chauhan</td><td class="sig">Lakshya Chauhan</td><td>' + e(day) + '</td></tr></tbody></table>'];
		return h.join('');
	};
	C.cleanClass = function (b) {
		function s(x, n) { return String(x == null ? '' : x).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n); }
		b = b || {};
		return {
			studentName: s(b.studentName, 80), studentEmail: s(b.studentEmail, 120).toLowerCase(), grade: s(b.grade, 20), score: s(b.score, 20),
			parentName: s(b.parentName, 80), parentEmail: s(b.parentEmail, 120).toLowerCase(), parentPhone: s(b.parentPhone, 40),
			signedName: s(b.signedName, 80), agree: b.agree === true, shareResults: b.shareResults === 'yes' ? 'yes' : b.shareResults === 'no' ? 'no' : '',
			agreementHash: s(b.agreementHash, 40), notes: s(b.notes, 600)
		};
	};
	C.classProblem = function (c) {
		// the first thing missing from a sign-up, or '' (same rules on the page and in the back office)
		function n(x) { return x.toLowerCase().replace(/[^a-z\u00c0-\u024f]+/g, ' ').trim(); }
		if (!c.studentName) return 'Please enter the student\'s name.';
		if (!c.grade) return 'Please choose the student\'s grade.';
		if (c.studentEmail && !C.isEmail(c.studentEmail)) return 'Please check the student email address.';
		if (!c.parentName) return 'Please enter the parent or guardian\'s name.';
		if (!C.isEmail(c.parentEmail)) return 'Please enter a valid parent email address.';
		if (!c.shareResults) return 'Please choose whether I may share your student\'s results.';
		if (!c.agree) return 'Please check the box to agree to the class agreement.';
		if (!n(c.signedName) || n(c.signedName) !== n(c.parentName)) return 'Please type your full name exactly as entered above to sign.';
		return '';
	};

	C.isEmail = function (x) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(x || ''); };

	if (typeof module !== 'undefined' && module.exports) module.exports = C;
	else root.Core = C;
})(this);
