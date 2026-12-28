/* ======================================================================================
   Lakshya Chauhan Tutoring: enrollment back office (Google Apps Script)

   What it does
   - Plans a family's sessions week by week: your limits first (teaching hours, every busy block on
     your calendars, full days off, holidays), then the family's weekly availability. The scheduler
     lives in the Core section above.
   - Records the signed agreement and opens a Stripe Checkout for the exact plan price.
   - After payment: books the classes on your calendar with a Google Meet link, invites the family,
     saves the signed agreement as a PDF, and emails everyone.
   - Every 15 minutes: finishes enrollments whose families closed the tab after paying, releases
     abandoned holds, and plans and books each new month of sessions for monthly plans.

   Settings: edit CONFIG below. Your Stripe secret key goes in Project Settings > Script properties
   as STRIPE_SECRET_KEY (never paste it into this file).
   ====================================================================================== */

var CONFIG = {
	SITE: 'https://lakshyachauhantutoring.com',
	ENROLL_PATH: '/enroll/',
	TZ: 'America/Los_Angeles',
	BOOKING_CALENDAR: 'primary',
	// Calendars checked for conflicts: anything marked Busy blocks that time, and an all-day event
	// marked Busy blocks the whole day. Calendars other than this account's own only count once they
	// share free/busy with this account (run checkSetup to see which ones are connected).
	BUSY_CALENDARS: [
		'primary',                          // tutoring (lakshya@lakshyachauhantutoring.com)
		'lakshyac1106@gmail.com',           // personal
		'lakshy16@cs.washington.edu',       // CS / classes
		'lakshya.c@prepexpert.com'          // Prep Expert
	],
	// Used only while a calendar above isn't shared yet: its known weekly busy times (Pacific).
	FALLBACK_BUSY: {
		'lakshy16@cs.washington.edu': {
			from: '2027-01-04', to: '2027-03-12',   // Winter 2027: CSE 446/447/455 and ENGL 388
			weekly: { 1: [[540, 620], [690, 800], [930, 980]], 2: [[600, 680]], 3: [[540, 620], [690, 800], [930, 980]], 4: [[600, 680], [690, 740]], 5: [[930, 980]] }
		}
	},
	// Teaching hours in Pacific time, as [start, end] minutes after midnight. 0 = Sunday.
	WINDOWS: { 0: [[720, 1200]], 1: [[720, 1200]], 2: [[720, 1200]], 3: [[720, 1200]], 4: [[720, 1200]], 5: [[720, 1200]], 6: [[720, 1200]] },   // 12:00 - 8:00 PM every day
	HOLD_MINUTES: 31,                   // how long a time stays held while the family pays
	NOTIFY: 'lakshya@lakshyachauhantutoring.com',
	STRIPE_VERSION: '2024-06-20'
};

var DAY_MS = 86400000;
var COLS = ['id', 'created', 'status', 'expiresAt', 'parentName', 'parentEmail', 'parentPhone', 'studentName', 'studentEmail',
	'grade', 'subject', 'course', 'testId', 'current', 'target', 'hoursPerWeek', 'payment', 'familyTz', 'schedule', 'firstDate',
	'priceText', 'planInput', 'signedName', 'signedAt', 'agreementHash', 'shareResults', 'signedHtml', 'stripeSession',
	'customer', 'subscription', 'meetLink', 'eventIds', 'scheduledThrough', 'agreementFile', 'flags', 'notes', 'attribution'];

// Apps Script's own date formatting, so times match the website exactly
Core.tzParts = function (ms, tz) {
	var s = Utilities.formatDate(new Date(ms), tz, 'yyyy-MM-dd-HH-mm-u').split('-');
	return { y: +s[0], m: +s[1], d: +s[2], h: +s[3], mi: +s[4], dow: (+s[5]) % 7 };
};
Core.tzAbbr = function (ms, tz) { return Utilities.formatDate(new Date(ms), tz, 'z'); };

/* -------------------------------------------------------------------- web app */
function doGet(e) {
	var p = (e && e.parameter) || {}, out;
	try {
		if (p.action === 'config') out = apiConfig_();
		else if (p.action === 'confirm') out = apiConfirm_(p.session_id);
		else if (p.action === 'class-config') out = apiClassConfig_();
		else if (p.action === 'class-confirm') out = apiClassConfirm_(p.session_id);
		else out = { ok: true, service: 'enroll' };
	} catch (err) { out = fail_(err); }
	return json_(out);
}

function doPost(e) {
	var out;
	try {
		var b = JSON.parse((e && e.postData && e.postData.contents) || '{}');
		if (b.action === 'options') out = apiOptions_(b);
		else if (b.action === 'checkout') out = apiCheckout_(b);
		else if (b.action === 'release') out = apiRelease_(b);
		else if (b.action === 'consult') out = apiConsult_(b);
		else if (b.action === 'class-checkout') out = apiClassCheckout_(b);
		else if (b.action === 'class-release') out = apiClassRelease_(b);
		else out = { ok: false, error: 'Unknown request.' };
	} catch (err) { out = fail_(err); }
	return json_(out);
}

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function fail_(err) {
	console.error(err && err.stack || err);
	var out = { ok: false, error: (err && err.userMessage) || 'Something went wrong on our end. Please try again, or email ' + CONFIG.NOTIFY + '.' };
	if (/^(sk|rk)_test_/.test(stripeKey_())) out.debug = String(err && err.message || err);   // test mode only
	return out;
}
function userError_(msg, code) { var e = new Error(msg); e.userMessage = msg; e.code = code; return e; }

/* -------------------------------------------------------------------- API */
function apiConfig_() {
	var key = stripeKey_(), now = Date.now();
	var today = Core.localDate(now, CONFIG.TZ);
	return {
		ok: true, tz: CONFIG.TZ, windows: CONFIG.WINDOWS, skipDates: Core.SKIP_DATES, today: today, nowMs: now,
		minStartDate: Core.addDays(today, Core.MIN_NOTICE_DAYS),
		tests: Core.upcomingTests(null, today),
		testMode: !key || /^(sk|rk)_test_/.test(key)
	};
}

function apiOptions_(b) {
	var c = Core.clean(b), now = Date.now();
	checkBasics_(c, now);
	if (!Object.keys(c.avail).length) throw userError_('Please mark the times that work for your student.');
	var range = planRange_(c);
	var busy = busy_(range.from, range.to, null);
	var opts = Core.findSchedules({ hoursPerWeek: c.hoursPerWeek, windows: CONFIG.WINDOWS, busy: busy, familyTz: c.familyTz, avail: c.avail,
		startDate: c.startDate, nowMs: now, testId: c.testId, months: c.months, ongoing: c.ongoing, max: 3 });
	return {
		ok: true, nowMs: now,
		options: opts.map(function (o) {
			return { template: o.template, sessions: o.sessions, moved: o.moved, score: o.score };
		})
	};
}

function apiCheckout_(b) {
	var c = Core.clean(b), now = Date.now(), planNow = +b.planNowMs;
	checkBasics_(c, now);
	if (!c.studentName) throw userError_('Please enter the student\'s name.');
	if (!c.parentName) throw userError_('Please enter the parent or guardian\'s name.');
	if (!Core.isEmail(c.parentEmail)) throw userError_('Please enter a valid parent email address.');
	if (c.studentEmail && !Core.isEmail(c.studentEmail)) throw userError_('Please check the student email address.');
	if (!c.isGuardian) throw userError_('Only a parent or legal guardian can sign the agreement.');
	if (!c.agreeTerms) throw userError_('Please check the box to agree to the tutoring agreement.');
	if (norm_(c.signedName) !== norm_(c.parentName)) throw userError_('Please type your full name exactly as entered above to sign.');
	var tplMin = c.template.reduce(function (a, x) { return a + x.dur; }, 0);
	if (!c.template.length || tplMin !== c.hoursPerWeek * 60 || !c.sessions.length) throw userError_('Please pick your session times again.');
	if (!(planNow > now - 3 * 3600000 && planNow <= now + 60000)) throw userError_('This page has been open for a while, so the times may have changed. Please go back and find times again.', 'STALE');

	throttle_('co-' + c.parentEmail, 5, 'Too many attempts. Please wait an hour or email ' + CONFIG.NOTIFY + '.');
	throttle_('co-all', 40, 'Online enrollment is busy right now. Please try again in an hour.');
	var lock = LockService.getScriptLock();
	lock.waitLock(25000);
	try {
		var input = planInput_(c, planNow), range = planRange_(c);
		// every session must still be free, inside your teaching hours and the plan's weeks, and within the weekly hours
		var sessions = Core.checkSessions(input, c.sessions, busy_(range.from, range.to, null), CONFIG.WINDOWS);
		if (!sessions) throw userError_('One of those times was just taken. Please choose your times again.', 'TAKEN');
		input.sessions = sessions;
		var plan = Core.planFromSessions(input, input.template, sessions);
		if (c.payment === 'upfront' && !plan.upfront) throw userError_('Paying upfront needs more than 8 hours of tutoring. Please choose monthly payment.');

		var signedDate = Core.localDate(planNow, c.familyTz);
		var html = Core.agreementHtml(agreementData_(c, plan, signedDate));
		var hash = Core.hash(html);
		if (hash !== c.agreementHash) return { ok: false, code: 'AGREEMENT_CHANGED', agreementHtml: html, error: 'The agreement was updated. Please review it and sign again.' };

		var id = 'E' + Utilities.getUuid().replace(/-/g, '').slice(0, 18);
		var expires = now + CONFIG.HOLD_MINUTES * 60000;
		var session = createCheckout_(id, c, plan, expires);
		var row = {
			id: id, created: new Date(now).toISOString(), status: 'HOLD', expiresAt: expires,
			parentName: c.parentName, parentEmail: c.parentEmail, parentPhone: c.parentPhone,
			studentName: c.studentName, studentEmail: c.studentEmail, grade: c.grade, subject: c.subject, course: c.course,
			testId: plan.testId || '', current: c.current, target: c.target, hoursPerWeek: c.hoursPerWeek, payment: c.payment, familyTz: c.familyTz,
			schedule: Core.templateText(plan.template, plan.startDate, c.familyTz), firstDate: plan.firstDate, priceText: priceText_(plan, c.payment),
			planInput: JSON.stringify(input), signedName: c.signedName, signedAt: new Date(now).toISOString(), agreementHash: hash,
			shareResults: c.shareResults ? 'yes' : 'no', signedHtml: html, stripeSession: session.id, scheduledThrough: '', flags: '', notes: c.notes,
			attribution: JSON.stringify(cleanAttr_(b.attr))
		};
		insertRow_(row);
		return { ok: true, url: session.url, bookingId: id };
	} finally { lock.releaseLock(); }
}

function apiConfirm_(sessionId) {
	if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId || '')) throw userError_('That link doesn\'t look right. Please check your email for a confirmation.');
	var s = stripe_('get', 'checkout/sessions/' + sessionId, { expand: ['subscription'] });
	var row = findRow_(s.client_reference_id);
	if (!row || row.stripeSession !== s.id) throw userError_('We couldn\'t find that enrollment. Please email ' + CONFIG.NOTIFY + '.');
	if (row.status === 'CONFIRMED' || row.status === 'NEEDS_ATTENTION') return { ok: true, booking: publicBooking_(row) };
	if (s.status !== 'complete') return { ok: false, code: 'NOT_PAID', error: 'Your payment hasn\'t gone through yet. If you just paid, wait a minute and refresh this page.' };
	var lock = LockService.getScriptLock();
	lock.waitLock(25000);
	try {
		row = findRow_(row.id);
		if (row.status === 'HOLD' || row.status === 'EXPIRED') finalize_(row, s);
		return { ok: true, booking: publicBooking_(findRow_(row.id)) };
	} finally { lock.releaseLock(); }
}

function apiRelease_(b) {
	var id = String(b.bookingId || '');
	if (!/^E[a-f0-9]{18}$/.test(id)) return { ok: true };
	var lock = LockService.getScriptLock();
	lock.waitLock(20000);
	try {
		var row = findRow_(id);
		if (!row || row.status !== 'HOLD') return { ok: true };
		var s = stripe_('get', 'checkout/sessions/' + row.stripeSession);
		if (s.status === 'open') stripe_('post', 'checkout/sessions/' + row.stripeSession + '/expire', {});
		if (s.status !== 'complete') updateRow_(id, { status: 'CANCELLED' });
		return { ok: true };
	} finally { lock.releaseLock(); }
}

/* -------------------------------------------------------------------- helpers for the API */
function checkBasics_(c, now) {
	if (!c.subject) throw userError_('Please choose what your student needs help with.');
	var minStart = Core.addDays(Core.localDate(now, CONFIG.TZ), Core.MIN_NOTICE_DAYS);
	if (!c.startDate || c.startDate < minStart) throw userError_('Please choose a start date on or after ' + Core.longDate(minStart) + '.');
	if (c.testId && Core.daysBetween(c.startDate, Core.test(c.testId).date) < 7) throw userError_('That test is less than a week after your start date. Please pick a later test or an earlier start date.');
}
function planInput_(c, nowMs) {
	return { subject: c.subject, testId: c.testId, months: c.months, ongoing: c.ongoing, hoursPerWeek: c.hoursPerWeek, startDate: c.startDate,
		nowMs: nowMs, familyTz: c.familyTz, avail: c.avail, template: c.template, sessions: [] };
}
function planOf_(r) {
	// the plan saved with an enrollment (null for rows from before hours-per-week plans)
	var input = JSON.parse(r.planInput || '{}');
	if (!input.template || !input.sessions) return null;
	var plan = Core.planFromSessions(input, input.template, input.sessions);
	plan.input = input;
	return plan;
}
function planRange_(c) {
	var from = Core.zonedToMs(c.startDate, 0, CONFIG.TZ), t = c.testId ? Core.test(c.testId) : null;
	var to = t ? Core.zonedToMs(t.date, 0, CONFIG.TZ) : Core.zonedToMs(Core.addDays(c.startDate, c.ongoing ? 56 : 31 * c.months + 7), 0, CONFIG.TZ);
	return { from: from, to: to };
}
function agreementData_(c, plan, signedDate) {
	return {
		parentName: c.parentName, parentEmail: c.parentEmail, parentPhone: c.parentPhone, studentName: c.studentName, grade: c.grade,
		subjectLabel: Core.subjectLabel(c), plan: plan, payment: c.payment, familyTz: c.familyTz,
		signedName: c.signedName, signedDate: signedDate, shareResults: c.shareResults
	};
}
function priceText_(plan, payment) {
	var m = plan.monthly;
	if (payment === 'upfront') return Core.money(plan.upfront.total) + ' upfront for ' + Core.hoursText(plan.hours);
	if (!m.recurring) return Core.money(m.total) + ' for ' + Core.hoursText(plan.hours);
	var later = m.months.slice(1).map(function (x) { return Core.money(x.amount) + ' on ' + Core.monthDay(x.chargeDate); });
	return Core.money(m.dueNow) + ' at sign-up for month 1, then ' + (plan.kind === 'ongoing' ? Core.money(m.fee) + ' the day before each new month' : later.join(', ')) + (m.total ? ' (' + Core.money(m.total) + ' total)' : ' (month to month)');
}
function throttle_(key, max, msg) {
	// at most `max` checkouts per hour for this key (stops anyone from tying up your times)
	var cache = CacheService.getScriptCache(), n = +(cache.get(key) || 0);
	if (n >= max) throw userError_(msg);
	cache.put(key, String(n + 1), 3600);
}
function norm_(s) { return String(s || '').toLowerCase().replace(/[^a-z\u00c0-\u024f]+/g, ' ').trim(); }
function overlapsAny_(s, e, busy) { for (var i = 0; i < busy.length; i++) if (busy[i][0] < e && busy[i][1] > s) return true; return false; }

/* -------------------------------------------------------------------- availability */
function busy_(fromMs, toMs, exceptId) {
	var list = [], visible = {};
	var ids = CONFIG.BUSY_CALENDARS.map(function (id) { return id === 'primary' ? CalendarApp.getDefaultCalendar().getId() : id; });
	for (var t = fromMs; t < toMs; t += 56 * DAY_MS) {
		var res = Calendar.Freebusy.query({
			timeMin: new Date(t).toISOString(), timeMax: new Date(Math.min(toMs, t + 56 * DAY_MS)).toISOString(),
			items: ids.map(function (id) { return { id: id }; })
		});
		Object.keys(res.calendars || {}).forEach(function (k) {
			var cal = res.calendars[k];
			if (cal.errors && cal.errors.length) return;   // not shared with this account
			visible[k] = true;
			(cal.busy || []).forEach(function (x) { list.push([Date.parse(x.start), Date.parse(x.end)]); });
		});
	}
	// calendars that aren't shared yet: their known weekly busy times
	Object.keys(CONFIG.FALLBACK_BUSY).forEach(function (id) {
		if (visible[id]) return;
		var f = CONFIG.FALLBACK_BUSY[id];
		for (var d = Core.localDate(fromMs, CONFIG.TZ); Core.zonedToMs(d, 0, CONFIG.TZ) < toMs; d = Core.addDays(d, 1)) {
			if (d < f.from || d > f.to) continue;
			(f.weekly[Core.dowOf(d)] || []).forEach(function (w) { list.push([Core.zonedToMs(d, w[0], CONFIG.TZ), Core.zonedToMs(d, w[1], CONFIG.TZ)]); });
		}
	});
	// times held by families who are paying right now, and the planned future months of monthly plans
	readRows_().forEach(function (r) {
		if (r.id === exceptId) return;
		var live = (r.status === 'HOLD' && +r.expiresAt > Date.now()) || r.status === 'CONFIRMED' || r.status === 'NEEDS_ATTENTION' || r.status === 'PAID';
		if (!live || !r.planInput) return;
		reservedSessions_(r, fromMs, toMs).forEach(function (x) { list.push(x); });
	});
	// the Group SAT Class: no private sessions during its times
	if (Core.CLASS.holdTimes) Core.classSessions().forEach(function (x) { if (x.ms < toMs && x.ms + x.dur * 60000 > fromMs) list.push([x.ms, x.ms + x.dur * 60000]); });
	return list.sort(function (a, b) { return a[0] - b[0]; });
}
function reservedSessions_(r, fromMs, toMs) {
	// Sessions not on the calendar yet: the whole plan while a family is paying, later months after that.
	var plan;
	try { plan = planOf_(r); } catch (e) { plan = null; }
	if (!plan) return [];
	var through = r.status === 'HOLD' ? -1 : (r.scheduledThrough === '' ? -1 : +r.scheduledThrough), out = [];
	plan.sessions.forEach(function (s) {
		if (s.period > through && s.ms < toMs && s.ms + s.dur * 60000 > fromMs) out.push([s.ms, s.ms + s.dur * 60000]);
	});
	if (plan.kind === 'ongoing') {
		// month-to-month plans hold their regular weekly times for the months ahead
		var input = plan.input;
		for (var i = Math.max(1, through + 1); i < 24 && Core.monthStartMs(input.startDate, i) < toMs; i++) {
			Core.weeks(input, i, i + 1).forEach(function (wk) {
				input.template.forEach(function (ts) {
					var d = Core.firstOnOrAfter(wk.start, ts.dow);
					if (d >= wk.end) return;
					var ms = Core.zonedToMs(d, ts.min, CONFIG.TZ);
					if (ms < toMs && ms + ts.dur * 60000 > fromMs) out.push([ms, ms + ts.dur * 60000]);
				});
			});
		}
	}
	return out;
}

/* -------------------------------------------------------------------- Stripe */
function stripeKey_() { return PropertiesService.getScriptProperties().getProperty('STRIPE_SECRET_KEY') || ''; }
function stripe_(method, path, params, idempotencyKey) {
	var key = stripeKey_();
	if (!key) throw new Error('STRIPE_SECRET_KEY is not set in Script properties.');
	var opts = { method: method, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + key, 'Stripe-Version': CONFIG.STRIPE_VERSION } };
	if (idempotencyKey) opts.headers['Idempotency-Key'] = idempotencyKey;
	var url = 'https://api.stripe.com/v1/' + path, body = params ? formEncode_(params) : '';
	if (method === 'get') { if (body) url += '?' + body; }
	else { opts.payload = body; opts.contentType = 'application/x-www-form-urlencoded'; }
	var res = UrlFetchApp.fetch(url, opts), data = JSON.parse(res.getContentText());
	if (res.getResponseCode() >= 300) throw new Error('Stripe ' + path + ': ' + (data.error && data.error.message));
	return data;
}
function formEncode_(obj) {
	var out = [];
	(function walk(v, key) {
		if (v === null || v === undefined) return;
		if (Array.isArray(v)) v.forEach(function (x, i) { walk(x, key + '[' + i + ']'); });
		else if (typeof v === 'object') Object.keys(v).forEach(function (k) { walk(v[k], key ? key + '[' + k + ']' : k); });
		else out.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(v)));
	})(obj, '');
	return out.join('&');
}
function createCheckout_(id, c, plan, expiresMs) {
	// One payment at checkout: the upfront total, or month 1. For monthly plans the card is saved and the
	// later months are charged automatically after checkout (see createRecurring_).
	var m = plan.monthly, up = c.payment === 'upfront', first = m.months[0];
	var desc = Core.subjectLabel(c) + ' for ' + c.studentName + ': ' + Core.templateText(plan.template, plan.startDate, c.familyTz);
	var svc = Core.SERVICE[c.subject], meta = { booking_id: id, service: Core.serviceTag(c.subject) };
	var name = up ? svc + ': ' + Core.hoursText(plan.hours) + ', paid upfront'
		: !m.recurring ? svc + ': ' + Core.hoursText(plan.hours) + ' (' + Core.monthDay(plan.firstDate) + (plan.testDate ? ' to test day' : '') + ')'
		: svc + ', ' + Core.monthLabel(plan, first) + ': ' + Core.hoursText(first.hours);
	var p = {
		mode: 'payment', customer_creation: 'always',
		client_reference_id: id, customer_email: c.parentEmail, metadata: { booking_id: id, service: meta.service, student: c.studentName },
		success_url: CONFIG.SITE + CONFIG.ENROLL_PATH + '?subject=' + c.subject + '&session_id={CHECKOUT_SESSION_ID}',
		cancel_url: CONFIG.SITE + CONFIG.ENROLL_PATH + '?subject=' + c.subject + '&canceled=' + id,
		expires_at: Math.floor(expiresMs / 1000),
		line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: Math.round((up ? plan.upfront.total : m.dueNow) * 100), product_data: { name: name, description: desc } } }],
		payment_intent_data: { description: desc, metadata: meta },
		invoice_creation: { enabled: true, invoice_data: { description: desc, metadata: meta } }
	};
	if (!up && m.recurring) {
		p.payment_intent_data.setup_future_usage = 'off_session';
		var later = plan.kind === 'ongoing' ? Core.money(m.fee) + ' the day before each new month (month to month)'
			: m.months.slice(1).map(function (x) { return Core.money(x.amount) + ' on ' + Core.monthDay(x.chargeDate); }).join(', ');
		p.custom_text = { submit: { message: 'Today: month 1. Your card is saved for the rest of the plan: ' + later + '.' } };
	}
	return stripe_('post', 'checkout/sessions', p, 'checkout-' + id);
}
function productId_(subject) {
	// one product per 1-on-1 service and Stripe mode, created on first use, so monthly charges are named for what they are
	var key = 'PRODUCT_' + (/_test_/.test(stripeKey_()) ? 'TEST' : 'LIVE') + '_' + subject, id = prop_(key);
	if (!id) {
		id = stripe_('post', 'products', { name: Core.SERVICE[subject] + ' (monthly plan)', metadata: { service: Core.serviceTag(subject) } }).id;
		PropertiesService.getScriptProperties().setProperty(key, id);
	}
	return id;
}
function createRecurring_(row, plan, session) {
	// Months 2 onward, charged the day before each month starts with the card saved at checkout.
	var m = plan.monthly, pi = stripe_('get', 'payment_intents/' + session.payment_intent), pm = pi.payment_method;
	var desc = Core.subjectLabel(row) + ' for ' + row.studentName + ': ' + row.schedule + ' (' + Core.planName(plan.hoursPerWeek) + ')';
	var item = function (amount) { return { price_data: { currency: 'usd', product: productId_(row.subject), unit_amount: Math.round(amount * 100), recurring: { interval: 'month' } } }; };
	var startSec = Math.floor(Core.chargeMs(plan.startDate, 1) / 1000);
	if (plan.kind === 'ongoing' || plan.kind === 'months') {
		var p = { customer: session.customer, default_payment_method: pm, items: [item(m.fee)], description: desc, metadata: { booking_id: row.id, service: Core.serviceTag(row.subject) },
			billing_cycle_anchor: startSec, proration_behavior: 'none' };
		if (plan.kind === 'months') p.cancel_at = Math.floor(m.endMs / 1000);
		return stripe_('post', 'subscriptions', p, 'subscription-' + row.id).id;
	}
	// Test prep: full months at the monthly fee, then a shorter final month billed for its hours only.
	var rest = m.months.slice(1), phases = [], fullN = rest.filter(function (x) { return x.full; }).length, last = rest[rest.length - 1];
	if (fullN) phases.push({ items: [item(m.fee)], iterations: fullN });
	if (last && !last.full) phases.push({ items: [item(last.amount)], iterations: 1 });
	var sched = stripe_('post', 'subscription_schedules', {
		customer: session.customer, start_date: startSec, end_behavior: 'cancel', phases: phases,
		default_settings: { default_payment_method: pm, description: desc }, metadata: { booking_id: row.id, service: Core.serviceTag(row.subject) }
	}, 'schedule-' + row.id);
	return sched.id;
}
function recurringStatus_(id) {
	// 'active', 'past_due', 'unpaid', 'canceled', ... for a subscription or a subscription schedule
	if (id.indexOf('sub_sched_') === 0) {
		var sc = stripe_('get', 'subscription_schedules/' + id);
		if (sc.status === 'canceled' || sc.status === 'released') return 'canceled';
		if (!sc.subscription) return sc.status === 'completed' ? 'canceled' : 'active';
		id = sc.subscription.id || sc.subscription;
	}
	var sub = stripe_('get', 'subscriptions/' + id);
	return sub.status === 'trialing' ? 'active' : sub.status;
}

/* -------------------------------------------------------------------- after payment */
function finalize_(row, session) {
	var problems = [], plan = planOf_(row), patch = {};
	var sub = '', problems0 = [], monthly = row.payment === 'monthly' && plan.monthly.recurring;
	if (monthly) {
		try { sub = createRecurring_(row, plan, session); }
		catch (e) { problems0.push('Could not set up the later monthly charges in Stripe (month 1 was paid): ' + e.message); }
	}
	patch.customer = session.customer || '';
	patch.subscription = sub || '';
	patch.status = 'PAID';
	updateRow_(row.id, patch);
	for (var k in patch) row[k] = patch[k];

	problems = problems.concat(problems0);
	var through = monthly ? 0 : plan.monthly.months[plan.monthly.months.length - 1].i;
	var toBook = plan.sessions.filter(function (s) { return s.period <= through; });
	try {
		var booked = bookSessions_(row, toBook, plan.input.template, null);
		row.meetLink = booked.meet; row.eventIds = JSON.stringify(booked.ids); row.scheduledThrough = through;
		updateRow_(row.id, { meetLink: booked.meet, eventIds: row.eventIds, scheduledThrough: through });
	} catch (e) { problems.push('Could not create the calendar events: ' + e.message); }
	var pdf = null;
	try {
		pdf = agreementPdf_(row);
		updateRow_(row.id, { agreementFile: pdf.getUrl() });
	} catch (e) { problems.push('Could not save the agreement PDF: ' + e.message); }
	try { emailFamily_(row, plan, pdf); } catch (e) { problems.push('Could not email the family: ' + e.message); }
	try { emailTutor_(row, plan, pdf, problems); } catch (e) { console.error(e); }
	updateRow_(row.id, { status: problems.length ? 'NEEDS_ATTENTION' : 'CONFIRMED', notes: (row.notes ? row.notes + '\n' : '') + problems.join('\n') });
}

function bookSessions_(row, sessions, template, meet) {
	// Sessions at their regular time become one weekly series per run of consecutive weeks; a session
	// moved to another time that week gets its own event. All share one Meet link.
	var ids = row.eventIds ? JSON.parse(row.eventIds) : [], conf = null;
	if (meet && row.eventIds) {
		try { var prev = Calendar.Events.get(calendarId_(), ids[0]); conf = prev.conferenceData || null; } catch (e) { conf = null; }
	}
	var runs = [], bySlot = {};
	sessions.forEach(function (s) {
		var p = Core.tzParts(s.ms, CONFIG.TZ), min = p.h * 60 + p.mi, ti = -1;
		template.forEach(function (t, i) { if (ti < 0 && t.dow === p.dow && t.min === min && t.dur === s.dur) ti = i; });
		if (ti < 0) runs.push([s]);
		else (bySlot[ti] = bySlot[ti] || []).push(s);
	});
	Object.keys(bySlot).forEach(function (k) {
		var list = bySlot[k].sort(function (a, b) { return a.ms - b.ms; }), run = [list[0]];
		for (var i = 1; i < list.length; i++) {
			if (Core.daysBetween(Core.localDate(list[i - 1].ms, CONFIG.TZ), Core.localDate(list[i].ms, CONFIG.TZ)) === 7) run.push(list[i]);
			else { runs.push(run); run = [list[i]]; }
		}
		runs.push(run);
	});
	runs.sort(function (a, b) { return a[0].ms - b[0].ms; });
	var subj = Core.subjectLabel(row), attendees = [{ email: row.parentEmail }];
	if (row.studentEmail) attendees.push({ email: row.studentEmail });
	runs.forEach(function (run) {
		var s = run[0], single = run.length === 1;
		var ev = {
			summary: 'Tutoring: ' + row.studentName + ' (' + (Core.SUBJECTS[row.subject] || {}).short + ')',
			description: subj + ' with Lakshya Chauhan.\nRegular times: ' + row.schedule + '\nJoin from a quiet space with your camera on. To cancel or move a session, reply to Lakshya at least 24 hours before it starts.\n\nBooked on lakshyachauhantutoring.com (record ' + row.id + ').',
			start: { dateTime: localIso_(s.ms), timeZone: CONFIG.TZ },
			end: { dateTime: localIso_(s.ms + s.dur * 60000), timeZone: CONFIG.TZ },
			attendees: attendees, guestsCanModify: false, guestsCanInviteOthers: false,
			extendedProperties: { private: { enrollment: row.id } }
		};
		if (!single) ev.recurrence = ['RRULE:FREQ=WEEKLY;COUNT=' + run.length];
		ev.conferenceData = conf
			? { conferenceId: conf.conferenceId, conferenceSolution: conf.conferenceSolution, entryPoints: conf.entryPoints }
			: { createRequest: { requestId: Utilities.getUuid(), conferenceSolutionKey: { type: 'hangoutsMeet' } } };
		var created = Calendar.Events.insert(ev, calendarId_(), { conferenceDataVersion: 1, sendUpdates: 'all' });
		ids.push(created.id);
		if (!conf && created.conferenceData) conf = created.conferenceData;
	});
	var link = '';
	if (conf && conf.entryPoints) conf.entryPoints.forEach(function (p) { if (p.entryPointType === 'video') link = p.uri; });
	return { ids: ids, meet: link || meet || '' };
}
function movedText_(sessions, tz) {
	return sessions.filter(function (s) { return s.moved; }).map(function (s) { return Core.sessionLabel(s.ms, tz, s.dur); });
}
function calendarId_() { return CONFIG.BOOKING_CALENDAR === 'primary' ? CalendarApp.getDefaultCalendar().getId() : CONFIG.BOOKING_CALENDAR; }
function localIso_(ms) { return Utilities.formatDate(new Date(ms), CONFIG.TZ, "yyyy-MM-dd'T'HH:mm:ss"); }

function agreementPdf_(row, title) {
	var stamp = Utilities.formatDate(new Date(row.signedAt), CONFIG.TZ, "MMMM d, yyyy 'at' h:mm a z");
	var doc = '<html><head><meta charset="utf-8"><style>body{font-family:Georgia,serif;font-size:10.5pt;line-height:1.45;color:#111;margin:0}'
		+ 'h2{font-size:17pt;margin:0 0 8pt}h3{font-size:12.5pt;margin:14pt 0 4pt}ul{margin:0;padding-left:16pt}li{margin:2pt 0}'
		+ 'table{border-collapse:collapse;width:100%;margin:4pt 0}th,td{border:1px solid #bbb;padding:4pt 6pt;text-align:left;vertical-align:top;font-size:9.5pt}'
		+ '.ag-t th{width:30%;background:#f3f3f3;font-weight:normal}.ag-sig th{width:auto}.sig{font-style:italic}</style></head><body>'
		+ row.signedHtml
		+ '<p style="font-size:8.5pt;color:#555;margin-top:14pt">Signed electronically on lakshyachauhantutoring.com by ' + Core.esc(row.signedName)
		+ ' (' + Core.esc(row.parentEmail) + ') on ' + stamp + '. Record ' + row.id + '. Text fingerprint ' + row.agreementHash + '.</p></body></html>';
	var name = (title || 'Tutoring Agreement') + ' - ' + row.studentName + ' - ' + Core.localDate(new Date(row.signedAt).getTime(), CONFIG.TZ) + '.pdf';
	var blob = Utilities.newBlob(doc, 'text/html', 'agreement.html').getAs('application/pdf').setName(name);
	return DriveApp.getFolderById(prop_('FOLDER_ID')).createFile(blob);
}

function emailFamily_(row, plan, pdf) {
	var first = (row.parentName || '').split(' ')[0] || 'there', tz = row.familyTz, sub = row.subject;
	var firstLabel = Core.sessionLabel(plan.sessions[0].ms, tz, plan.sessions[0].dur), m = plan.monthly, monthly = !!row.subscription;
	var booked = plan.sessions.filter(function (s) { return s.period <= (+row.scheduledThrough || 0); }), moved = movedText_(booked, tz);
	var prep = sub === 'sat' || sub === 'psat'
		? '<li>Before the first session, please have ' + Core.esc(row.studentName) + ' take a full-length practice test in the Bluebook app and send me the score report.</li>'
		: sub === 'act' ? '<li>Before the first session, please have ' + Core.esc(row.studentName) + ' take a full-length official ACT practice test and send me the scores.</li>'
		: '<li>Before the first session, please send me the current unit, the textbook if there is one, and any upcoming test dates.</li>';
	var html = '<div style="font-family:Georgia,serif;font-size:15px;line-height:1.55;color:#1c1c1c">'
		+ '<p>Hi ' + Core.esc(first) + ',</p>'
		+ '<p>Thank you for enrolling ' + Core.esc(row.studentName) + '! Here are the details.</p>'
		+ '<p><b>Schedule:</b> ' + Core.esc(row.schedule) + ' (' + Core.hoursText(plan.hoursPerWeek) + ' a week)<br><b>First session:</b> ' + Core.esc(firstLabel)
		+ (row.meetLink ? '<br><b>Google Meet:</b> <a href="' + row.meetLink + '">' + row.meetLink + '</a> (the same link for every session)' : '')
		+ '<br><b>Plan:</b> ' + Core.esc(row.priceText) + '</p>'
		+ (moved.length ? '<p><b>Weeks at a different time</b> (because of my schedule, a holiday, or test day):<br>' + moved.map(Core.esc).join('<br>') + '</p>' : '')
		+ '<p>Calendar invites ' + (monthly ? 'for the first month are' : 'for every session are') + ' on their way from this address.'
		+ (monthly ? ' Each new month\'s invites arrive a few days before it starts, after that month\'s payment.' : '') + '</p>'
		+ '<p><b>Next steps</b></p><ul>' + prep
		+ '<li>To cancel or move a session, reply to this email at least 24 hours before it starts.</li></ul>'
		+ '<p>Your signed tutoring agreement is attached for your records. If you have any questions, just reply here.</p>'
		+ '<p>Warmly,<br>Lakshya<br><a href="' + CONFIG.SITE + '">lakshyachauhantutoring.com</a></p></div>';
	var opts = { to: row.parentEmail, subject: 'You\'re enrolled: ' + row.studentName + '\'s tutoring with Lakshya', htmlBody: html, name: 'Lakshya Chauhan Tutoring', replyTo: CONFIG.NOTIFY };
	if (row.studentEmail) opts.cc = row.studentEmail;
	if (pdf) opts.attachments = [pdf.getBlob()];
	MailApp.sendEmail(opts);
}

function emailTutor_(row, plan, pdf, problems) {
	var lines = [
		(problems.length ? 'NEEDS ATTENTION: ' + problems.join(' | ') : 'All set: sessions booked and the family emailed.'), '',
		'Student: ' + row.studentName + (row.grade ? ' (grade ' + row.grade + ')' : '') + (row.studentEmail ? ', ' + row.studentEmail : ''),
		'Parent: ' + row.parentName + ', ' + row.parentEmail + (row.parentPhone ? ', ' + row.parentPhone : ''),
		'Focus: ' + Core.subjectLabel(row) + (plan.testLabel ? ' for the ' + plan.testLabel : '') + (row.current ? ', current ' + row.current : '') + (row.target ? ', goal ' + row.target : ''),
		'Schedule (Pacific): ' + Core.templateText(plan.template, plan.startDate, CONFIG.TZ) + ' (' + Core.hoursText(plan.hoursPerWeek) + ' a week)',
		'Schedule (family): ' + row.schedule,
		'First session: ' + Core.sessionLabel(plan.sessions[0].ms, CONFIG.TZ, plan.sessions[0].dur) + ', ' + Core.hoursText(plan.hours) + ' planned' + (plan.kind === 'ongoing' ? ' for month 1' : ''),
		'Moved sessions (Pacific): ' + (movedText_(plan.sessions, CONFIG.TZ).join('; ') || 'none'),
		'Payment: ' + row.priceText,
		'Meet: ' + (row.meetLink || '-'),
		'Agreement: ' + (pdf ? pdf.getUrl() : '-'),
		'Results sharing: ' + row.shareResults,
		'Notes: ' + (row.notes || '-'),
		'', 'Enrollment sheet: https://docs.google.com/spreadsheets/d/' + prop_('SHEET_ID')
	];
	MailApp.sendEmail({ to: CONFIG.NOTIFY, subject: (problems.length ? '[Action needed] ' : '') + 'New enrollment: ' + row.studentName + ' (' + Core.subjectLabel(row) + ')', body: lines.join('\n'), name: 'Website enrollments' });
}

/* -------------------------------------------------------------------- every 15 minutes */
function reconcile() {
	var lock = LockService.getScriptLock();
	if (!lock.tryLock(10000)) return;
	try {
		readRows_().forEach(function (r) {
			try {
				if (r.status === 'HOLD') {
					var s = stripe_('get', 'checkout/sessions/' + r.stripeSession, { expand: ['subscription'] });
					if (s.status === 'complete') finalize_(r, s);
					else if (s.status === 'expired' || Date.now() > +r.expiresAt + 10 * 60000) updateRow_(r.id, { status: 'EXPIRED' });
				} else if (r.status === 'CONFIRMED' && r.subscription) renew_(r);
			} catch (e) { console.error('reconcile ' + r.id + ': ' + (e.stack || e)); }
		});
		try { reconcileClass_(); } catch (e) { console.error('class: ' + (e.stack || e)); }
		try { syncConsultations_(); } catch (e) { console.error('consultations: ' + (e.stack || e)); }
	} finally { lock.releaseLock(); }
}

function renew_(r) {
	var plan = planOf_(r), next = (+r.scheduledThrough || 0) + 1;
	if (!plan) return;
	var input = plan.input, months = plan.monthly.months, billed = null;
	if (plan.kind === 'ongoing') billed = 4 * plan.hoursPerWeek * 60;
	else months.forEach(function (x) { if (x.i === next) billed = Math.round(x.hours * 60); });
	if (billed === null) return;                                              // every month already booked
	var ps = Core.monthStartMs(input.startDate, next);
	if (Date.now() < ps - 3 * DAY_MS) return;                                // book each month 3 days ahead
	var status = recurringStatus_(r.subscription), flags = r.flags || '';
	if (status === 'canceled' || status === 'incomplete_expired') {
		updateRow_(r.id, { status: 'ENDED' });
		MailApp.sendEmail(CONFIG.NOTIFY, 'Tutoring plan ended: ' + r.studentName, 'The monthly plan for ' + r.studentName + ' was cancelled in Stripe, so no more months will be booked.\n\nRecord ' + r.id);
		return;
	}
	if (status === 'past_due' || status === 'unpaid') {
		if (flags.indexOf('unpaid-' + next) < 0) {
			updateRow_(r.id, { flags: flags + ' unpaid-' + next });
			MailApp.sendEmail(CONFIG.NOTIFY, '[Action needed] Payment problem: ' + r.studentName, 'Stripe shows the monthly plan for ' + r.studentName + ' as ' + status + '. Month ' + (next + 1) + ' has not been booked yet. Under the agreement, sessions pause until payment is made.\n\nParent: ' + r.parentName + ', ' + r.parentEmail + '\nRecord ' + r.id);
		}
		return;
	}
	// Plan this month again against your calendar as it is now: regular times first, and any session that
	// clashes moves to another time that week within the family's availability.
	var weeks = Core.weeks(input, next, next + 1), target = {};
	target[next] = billed;
	var from = Core.zonedToMs(weeks.length ? weeks[0].start : Core.monthStart(input.startDate, next), 0, CONFIG.TZ);
	var to = Core.zonedToMs(weeks.length ? weeks[weeks.length - 1].end : Core.monthStart(input.startDate, next + 1), 0, CONFIG.TZ);
	var ctx = Core.makeCtx({ windows: CONFIG.WINDOWS, busy: busy_(from, to, r.id), familyTz: input.familyTz, avail: input.avail, nowMs: Date.now() - 2 * DAY_MS, testId: input.testId });
	var res = Core.planWeeks(ctx, input.template, weeks, target);
	if (res.sessions.length) {
		var booked = bookSessions_(r, res.sessions, input.template, r.meetLink);
		updateRow_(r.id, { eventIds: JSON.stringify(booked.ids), scheduledThrough: next });
	} else updateRow_(r.id, { scheduledThrough: next });
	if (res.unfilled) {
		MailApp.sendEmail(CONFIG.NOTIFY, '[Action needed] Schedule ' + r.studentName + ' by hand',
			'Month ' + (next + 1) + ' of ' + r.studentName + '\'s plan is paid for ' + Core.hoursText(billed / 60) + ', but ' + Core.hoursText(res.unfilled / 60)
			+ ' didn\'t fit your calendar and the family\'s times. Please set those sessions up with ' + r.parentName + ' (' + r.parentEmail + ') or credit them.\n\nRecord ' + r.id);
	}
	if (res.moved) {
		var list = movedText_(res.sessions, r.familyTz);
		MailApp.sendEmail({ to: r.parentEmail, replyTo: CONFIG.NOTIFY, name: 'Lakshya Chauhan Tutoring',
			subject: r.studentName + '\'s sessions for month ' + (next + 1),
			body: 'Hi ' + ((r.parentName || '').split(' ')[0] || 'there') + ',\n\nInvites for month ' + (next + 1) + ' of ' + r.studentName + '\'s tutoring are on their way. Most sessions are at the regular times (' + r.schedule + '). '
				+ (list.length === 1 ? 'One session is' : 'These sessions are') + ' at a different time that week because of my schedule or a holiday:\n\n' + list.join('\n')
				+ '\n\nIf a new time doesn\'t work, just reply and we\'ll find another.\n\nLakshya' });
	}
}

/* -------------------------------------------------------------------- consultations and their value
   Every consultation booked on the website is logged in the "Consultations" tab with where the visitor
   came from (Google Ads click ID, campaign, keyword). When you know how it turned out, set Outcome, and
   Value for a signed client. Every 15 minutes this fills in the parent's details from the Calendly event
   and rewrites a separate spreadsheet, "Google Ads import: signed consultations (automatic)", which
   Google Ads reads daily: each signed client who came from an ad becomes a "Consultation client signed"
   conversion worth what you entered. */
var CONSULT_TAB = 'Consultations';
var CONSULT_COLS = ['Consultation ID', 'Booked (Pacific)', 'Consultation time (Pacific)', 'Parent', 'Emails', 'Source', 'Campaign', 'Keyword',
	'Google click ID', 'Page', 'Calendly event', 'Outcome', 'Value ($)', 'Outcome recorded', 'Google Ads', 'Notes'];
var OUTCOMES = ['Pending', 'Signed', 'Not signed', 'No-show or spam'];
var SIGNED_CONVERSION = 'Consultation client signed';
function cleanAttr_(a) {
	var out = {};
	if (!a || typeof a !== 'object') return out;
	['gclid', 'gbraid', 'wbraid', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'landing', 'referrer'].forEach(function (k) {
		if (a[k]) out[k] = String(a[k]).replace(/[\u0000-\u001f<>]/g, '').slice(0, 200);
	});
	if (+a.ts) out.ts = +a.ts;
	return out;
}
function consultSheet_() {
	var ss = SpreadsheetApp.openById(prop_('SHEET_ID')), sh = ss.getSheetByName(CONSULT_TAB);
	if (sh) return sh;
	sh = ss.insertSheet(CONSULT_TAB, 0);
	sh.getRange(1, 1, 1, CONSULT_COLS.length).setValues([CONSULT_COLS]).setFontWeight('bold').setBackground('#E9F6F5');
	sh.setFrozenRows(1);
	sh.getRange('L2:L1000').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(OUTCOMES, true).setAllowInvalid(false).build());
	sh.getRange('M2:M1000').setNumberFormat('$#,##0.00');
	sh.getRange('B2:C1000').setNumberFormat('ddd mmm d, yyyy h:mm am/pm');
	sh.getRange('N2:N1000').setNumberFormat('ddd mmm d, yyyy h:mm am/pm');
	[120, 160, 170, 150, 220, 110, 160, 140, 140, 80, 110, 130, 90, 160, 140, 220].forEach(function (w, i) { sh.setColumnWidth(i + 1, w); });
	sh.getRange('L1').setNote('Set when you know the outcome. For Signed, also enter the client\'s value in Value ($).');
	sh.getRange('M1').setNote('For a signed client: what they\'re paying you, such as the full plan price. Enter the final number: Google Ads takes the value once, the day after you mark Signed.');
	return sh;
}
function apiConsult_(b) {
	throttle_('consult', 40, 'Too many requests.');
	var id = String(b.consultId || '');
	if (!/^C[A-Z0-9]{8,14}$/.test(id)) throw userError_('Bad request.');
	var uuid = (String(b.eventUri || '').match(/scheduled_events\/([0-9a-f-]{36})/) || [])[1] || '';
	var a = cleanAttr_(b.attr), sh = consultSheet_();
	var lock = LockService.getScriptLock();
	lock.waitLock(10000);
	try {
		var last = sh.getLastRow();
		if (last > 1 && sh.getRange(2, 1, last - 1, 1).getValues().some(function (r) { return r[0] === id; })) return { ok: true };
		var source = a.gclid || a.gbraid || a.wbraid ? 'Google Ads' : (a.utm_source || (a.referrer ? hostOf_(a.referrer) : 'Direct or unknown'));
		sh.appendRow([id, new Date(), '', '', '', source, a.utm_campaign || '', a.utm_term || '', a.gclid || a.gbraid || a.wbraid || '',
			String(b.page || '').slice(0, 30), uuid, 'Pending', '', '', '', '']);
		var r = sh.getLastRow();
		sh.getRange(r, 2, 1, 2).setNumberFormat('ddd mmm d, yyyy h:mm am/pm');
		sh.getRange(r, 14).setNumberFormat('ddd mmm d, yyyy h:mm am/pm');
	} finally { lock.releaseLock(); }
	return { ok: true };
}
function deleteTestConsultations() {
	// removes rows logged by test bookings (Page = "test")
	var sh = consultSheet_();
	for (var i = sh.getLastRow(); i >= 2; i--) if (sh.getRange(i, 10).getValue() === 'test') sh.deleteRow(i);
	syncConsultations_();
}
function hostOf_(u) { return (String(u).match(/^https?:\/\/([^\/]+)/) || [])[1] || 'Referral'; }
function calendlyEvent_(item) {
	// details of a consultation from the event Calendly put on your calendar
	var me = Core.TUTOR.email;
	var emails = (item.attendees || []).filter(function (x) { return !x.self && x.email !== me; }).map(function (x) { return x.email; });
	var start = item.start && (item.start.dateTime || item.start.date);
	return { name: String(item.summary || '').replace(/ and Lakshya Chauhan$/, ''), emails: emails.join(', '), start: start ? new Date(start) : '' };
}
function adsImportSheet_() {
	var props = PropertiesService.getScriptProperties(), id = props.getProperty('ADS_IMPORT_ID'), ss = null;
	if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
	if (!ss) {
		ss = SpreadsheetApp.create('Google Ads import: signed consultations (automatic)');
		ss.getSheets()[0].setName('Conversions');
		props.setProperty('ADS_IMPORT_ID', ss.getId());
	}
	return ss.getSheets()[0];
}
function syncConsultations_() {
	var sh = consultSheet_(), last = sh.getLastRow(), now = Date.now();
	sh.getRange(1, 1, 1, CONSULT_COLS.length).setValues([CONSULT_COLS]);
	sh.getRange('L1').setNote('Set when you know the outcome. For Signed, also enter the client\'s value in Value ($).');
	sh.getRange('M1').setNote('For a signed client: what they\'re paying you, such as the full plan price. Enter the final number: Google Ads takes the value once, the day after you mark Signed.');
	var rows = last > 1 ? sh.getRange(2, 1, last - 1, CONSULT_COLS.length).getValues() : [];
	var byUuid = {};
	rows.forEach(function (r) { if (r[10]) byUuid[r[10]] = true; });
	// Calendly events on your calendar (last 60 days to 120 days ahead)
	var found = [], token = null;
	do {
		var res = Calendar.Events.list(calendarId_(), { q: 'calendly.com/events', singleEvents: true, maxResults: 250, pageToken: token,
			timeMin: new Date(now - 60 * DAY_MS).toISOString(), timeMax: new Date(now + 120 * DAY_MS).toISOString() });
		(res.items || []).forEach(function (it) {
			var m = String(it.description || '').match(/calendly\.com\/events\/([0-9a-f-]{36})/);
			if (m && it.status !== 'cancelled') found.push({ uuid: m[1], item: it });
		});
		token = res.nextPageToken;
	} while (token);
	var events = {};
	found.forEach(function (f) { events[f.uuid] = f.item; });
	rows.forEach(function (r) {
		// 1. fill in the parent's details
		var ev = r[10] && events[r[10]];
		if (ev && (!r[3] || !r[2])) { var d = calendlyEvent_(ev); r[2] = d.start; r[3] = d.name; r[4] = d.emails; }
		// 2. when the outcome was first recorded (the conversion time Google Ads gets; it stays fixed)
		var done = r[11] && r[11] !== 'Pending';
		if (done && !r[13]) r[13] = new Date(now);
		if (!done) r[13] = '';
		// 3. what Google Ads gets
		r[14] = r[11] !== 'Signed' ? '' : !(+r[12] > 0) ? 'Enter the value to send it' : r[8] ? 'Sent daily as ' + Core.money(+r[12]) : 'No ad click on record';
	});
	// 4. consultations booked straight through Calendly (not on the website) still get a row
	Object.keys(events).forEach(function (uuid) {
		if (byUuid[uuid]) return;
		var it = events[uuid], d = calendlyEvent_(it);
		rows.push(['', new Date(it.created), d.start, d.name, d.emails, 'Calendly (not tracked on the website)', '', '', '', '', uuid, 'Pending', '', '', '', 'Booked outside website tracking, so there is no ad click to credit.']);
	});
	if (rows.length) sh.getRange(2, 1, rows.length, CONSULT_COLS.length).setValues(rows);
	// 5. the spreadsheet Google Ads imports: signed clients who came from an ad
	var out = [['Google Click ID', 'Conversion Name', 'Conversion Time', 'Conversion Value', 'Conversion Currency', 'Order ID']];
	rows.forEach(function (r) {
		if (r[11] !== 'Signed' || !(+r[12] > 0) || !r[8] || !r[13]) return;
		var t = Utilities.formatDate(r[13] instanceof Date ? r[13] : new Date(r[13]), CONFIG.TZ, 'yyyy-MM-dd HH:mm:ssZ');
		out.push([String(r[8]), SIGNED_CONVERSION, t, String(+r[12]), 'USD', String(r[0] || '')]);
	});
	var imp = adsImportSheet_();
	imp.clearContents();
	imp.getRange(1, 1, Math.max(out.length, 50), 6).setNumberFormat('@');
	imp.getRange(1, 1, out.length, 6).setValues(out);
	var old = sh.getParent().getSheetByName('Google Ads value updates');
	if (old) sh.getParent().deleteSheet(old);
}

/* -------------------------------------------------------------------- the Group SAT Class
   A group class with its own sign-up on /enroll/, kept apart from 1-on-1 enrollments: its own tab
   ("Group SAT Class") in the enrollments sheet, one $299 payment, a seat limit and a closing date.
   Dates, price, limits and agreement text are in Core.CLASS (core.js).
   - After payment: saves the signed agreement as a PDF, and emails the family and you.
   - After registration closes: emails you a summary (reconcile does this on its own).
   - To send the meeting information: run sendClassInfo from the editor. It puts the class on your calendar
     with a Google Meet link and emails every family separately. Safe to run twice: nobody is emailed twice.
   - If fewer than Core.CLASS.min signed up: refund each payment in Stripe and email the families. Nothing is
     refunded automatically. Then set holdTimes to false in Core.CLASS so those Sunday times open up again. */
var CLASS_TAB = 'Group SAT Class';
var CLASS_COLS = ['id', 'created', 'status', 'expiresAt', 'parentName', 'parentEmail', 'parentPhone', 'studentName', 'studentEmail', 'grade', 'score',
	'shareResults', 'signedName', 'signedAt', 'agreementHash', 'signedHtml', 'stripeSession', 'customer', 'paidAt', 'agreementFile', 'infoSent', 'notes', 'attribution'];
function classSheet_() {
	var ss = SpreadsheetApp.openById(prop_('SHEET_ID')), sh = ss.getSheetByName(CLASS_TAB);
	if (!sh) { sh = ss.insertSheet(CLASS_TAB); sh.appendRow(CLASS_COLS); sh.setFrozenRows(1); }
	return sh;
}
// text that starts like a formula is stored as plain text
function cell_(v) { return v === undefined || v === null ? '' : typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v; }
function classRows_() {
	var sh = classSheet_(), last = sh.getLastRow();
	if (last < 2) return [];
	return sh.getRange(2, 1, last - 1, CLASS_COLS.length).getValues().map(function (v) {
		var o = {}; CLASS_COLS.forEach(function (c, i) { o[c] = v[i]; }); o.expiresAt = +o.expiresAt || 0; return o;
	});
}
function classRow_(id) { return classRows_().filter(function (r) { return r.id === id; })[0] || null; }
function updateClassRow_(id, patch) {
	var sh = classSheet_(), rows = classRows_();
	for (var i = 0; i < rows.length; i++) {
		if (rows[i].id !== id) continue;
		Object.keys(patch).forEach(function (k) { var col = CLASS_COLS.indexOf(k); if (col >= 0) sh.getRange(i + 2, col + 1).setValue(cell_(patch[k])); });
		return;
	}
}
function classPaid_(r) { return r.status === 'CONFIRMED' || r.status === 'NEEDS_ATTENTION' || r.status === 'PAID'; }
function classTaken_(rows, now) { return rows.filter(function (r) { return classPaid_(r) || (r.status === 'HOLD' && r.expiresAt > now); }).length; }
function classDate_(ms) { return Core.localDate(ms, CONFIG.TZ); }

function apiClassConfig_() {
	var key = stripeKey_(), now = Date.now();
	return { ok: true, nowMs: now, closed: now >= Core.classClosesMs(), full: classTaken_(classRows_(), now) >= Core.CLASS.seats, testMode: !key || /^(sk|rk)_test_/.test(key) };
}
function apiClassCheckout_(b) {
	var c = Core.cleanClass(b), now = Date.now();
	if (now >= Core.classClosesMs()) throw userError_('Registration for this class has closed.');
	var problem = Core.classProblem(c);
	if (problem) throw userError_(problem);
	var html = Core.classAgreementHtml({ parentName: c.parentName, parentEmail: c.parentEmail, parentPhone: c.parentPhone, studentName: c.studentName, grade: c.grade,
		signedName: c.signedName, signedDate: classDate_(now), shareResults: c.shareResults });
	if (Core.hash(html) !== c.agreementHash) return { ok: false, code: 'AGREEMENT_CHANGED', nowMs: now, error: 'The agreement was updated. Please refresh this page, review it, and sign again.' };
	throttle_('class-' + c.parentEmail, 5, 'Too many attempts. Please wait an hour or email ' + CONFIG.NOTIFY + '.');
	throttle_('class-all', 60, 'Sign-up is busy right now. Please try again in an hour.');
	var lock = LockService.getScriptLock();
	lock.waitLock(25000);
	try {
		var rows = classRows_();
		rows.forEach(function (r) {
			if (r.parentEmail !== c.parentEmail || norm_(r.studentName) !== norm_(c.studentName)) return;
			if (classPaid_(r)) throw userError_(c.studentName + ' is already signed up for this class. Check your email for the confirmation, or email ' + CONFIG.NOTIFY + '.');
			if (r.status !== 'HOLD') return;
			// they came back and started again: close the earlier checkout so only one can be paid
			var old = stripe_('get', 'checkout/sessions/' + r.stripeSession);
			if (old.status === 'complete') throw userError_('Your payment is already being processed. You\'ll get a confirmation email within 15 minutes.');
			if (old.status === 'open') stripe_('post', 'checkout/sessions/' + r.stripeSession + '/expire', {});
			updateClassRow_(r.id, { status: 'CANCELLED' }); r.status = 'CANCELLED';
		});
		if (classTaken_(rows, now) >= Core.CLASS.seats) return { ok: false, code: 'FULL', error: 'The class just filled up. Email ' + CONFIG.NOTIFY + ' to ask about an open seat.' };
		var id = 'K' + Utilities.getUuid().replace(/-/g, '').slice(0, 18), expires = now + CONFIG.HOLD_MINUTES * 60000;
		var desc = 'Eight live online classes for ' + c.studentName + ': Sundays, 12:00 to 1:00 PM Pacific, January 10 to February 28, 2027';
		var session = stripe_('post', 'checkout/sessions', {
			mode: 'payment', customer_creation: 'always', client_reference_id: id, customer_email: c.parentEmail, metadata: { class_signup: id, service: 'group_sat', student: c.studentName },
			success_url: CONFIG.SITE + CONFIG.ENROLL_PATH + '?subject=group-sat&session_id={CHECKOUT_SESSION_ID}', cancel_url: CONFIG.SITE + CONFIG.ENROLL_PATH + '?subject=group-sat&canceled=' + id,
			expires_at: Math.floor(expires / 1000),
			line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: Core.CLASS.price * 100, product_data: { name: Core.CLASS.name, description: desc } } }],
			payment_intent_data: { description: Core.CLASS.name + ': ' + c.studentName, metadata: { class_signup: id, service: 'group_sat' } },
			custom_text: { submit: { message: 'One payment of $299. All payments are final, unless fewer than ' + Core.CLASS.min + ' students register and the class does not run.' } },
			invoice_creation: { enabled: true, invoice_data: { description: desc, metadata: { class_signup: id, service: 'group_sat' } } }
		}, 'class-' + id);
		var row = { id: id, created: new Date(now).toISOString(), status: 'HOLD', expiresAt: expires, parentName: c.parentName, parentEmail: c.parentEmail, parentPhone: c.parentPhone,
			studentName: c.studentName, studentEmail: c.studentEmail, grade: c.grade, score: c.score, shareResults: c.shareResults, signedName: c.signedName, signedAt: new Date(now).toISOString(),
			agreementHash: c.agreementHash, signedHtml: html, stripeSession: session.id, notes: c.notes, attribution: JSON.stringify(cleanAttr_(b.attr)) };
		classSheet_().appendRow(CLASS_COLS.map(function (k) { return cell_(row[k]); }));
		return { ok: true, url: session.url, signupId: id };
	} finally { lock.releaseLock(); }
}
function apiClassConfirm_(sessionId) {
	if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId || '')) throw userError_('That link doesn\'t look right. Please check your email for a confirmation.');
	var s = stripe_('get', 'checkout/sessions/' + sessionId), row = classRow_(s.client_reference_id);
	if (!row || row.stripeSession !== s.id) throw userError_('We couldn\'t find that sign-up. Please email ' + CONFIG.NOTIFY + '.');
	if (row.status !== 'CONFIRMED' && row.status !== 'NEEDS_ATTENTION') {
		if (s.status !== 'complete' || s.payment_status !== 'paid') return { ok: false, code: 'NOT_PAID', error: 'Your payment hasn\'t gone through yet. If you just paid, wait a minute and check again.' };
		var lock = LockService.getScriptLock();
		lock.waitLock(25000);
		try {
			row = classRow_(row.id);
			if (row.status === 'HOLD' || row.status === 'EXPIRED' || row.status === 'CANCELLED') finalizeClass_(row, s);
		} finally { lock.releaseLock(); }
	}
	return { ok: true, signup: { id: row.id, studentName: row.studentName, parentEmail: row.parentEmail, value: Core.CLASS.price } };
}
function apiClassRelease_(b) {
	var id = String(b.signupId || '');
	if (!/^K[a-f0-9]{18}$/.test(id)) return { ok: true };
	var lock = LockService.getScriptLock();
	lock.waitLock(20000);
	try {
		var row = classRow_(id);
		if (!row || row.status !== 'HOLD') return { ok: true };
		var s = stripe_('get', 'checkout/sessions/' + row.stripeSession);
		if (s.status === 'open') stripe_('post', 'checkout/sessions/' + row.stripeSession + '/expire', {});
		if (s.status !== 'complete') updateClassRow_(id, { status: 'CANCELLED' });
		return { ok: true };
	} finally { lock.releaseLock(); }
}
function finalizeClass_(row, session) {
	var problems = [], pdf = null;
	updateClassRow_(row.id, { status: 'PAID', customer: session.customer || '', paidAt: new Date().toISOString() });
	try { pdf = agreementPdf_(row, 'Group SAT Class Agreement'); updateClassRow_(row.id, { agreementFile: pdf.getUrl() }); }
	catch (e) { problems.push('Could not save the agreement PDF: ' + e.message); }
	try {
		var opts = { to: row.parentEmail, subject: 'You\'re in: ' + row.studentName + '\'s seat in the Group SAT Class', name: 'Lakshya Chauhan Tutoring', replyTo: CONFIG.NOTIFY,
			htmlBody: classEmail_(row, '<p>Thank you for signing up ' + Core.esc(row.studentName) + ' for the Group SAT Class. The seat is reserved and your payment of $299 went through.</p>'
				+ '<p><b>When:</b> Sundays, 12:00 to 1:00 PM Pacific (3:00 to 4:00 PM Eastern)<br><b>Dates:</b> January 10 to February 28, 2027</p>'
				+ '<p><b>What happens next</b></p><ul><li>I\'ll email the Google Meet link by the end of Saturday, January 9.</li>'
				+ '<li>If you haven\'t yet, register for the March 6 SAT on the College Board\'s website. Regular registration closes February 19, but nearby test centers can fill up sooner.</li>'
				+ '<li>If fewer than ' + Core.CLASS.min + ' students register by January 8, the class won\'t run. I\'d let you know by the end of January 9 and refund you in full.</li></ul>'
				+ '<p>Classes are recorded, so please let ' + Core.esc(row.studentName) + ' know. Your signed agreement is attached. If you have any questions, just reply here.</p>') };
		if (row.studentEmail) opts.cc = row.studentEmail;
		if (pdf) opts.attachments = [pdf.getBlob()];
		MailApp.sendEmail(opts);
	} catch (e) { problems.push('Could not email the family: ' + e.message); }
	updateClassRow_(row.id, { status: problems.length ? 'NEEDS_ATTENTION' : 'CONFIRMED', notes: (row.notes ? row.notes + '\n' : '') + problems.join('\n') });
	try {
		var n = classRows_().filter(classPaid_).length;
		MailApp.sendEmail({ to: CONFIG.NOTIFY, name: 'Website enrollments', subject: (problems.length ? '[Action needed] ' : '') + 'SAT class sign-up ' + n + ' of ' + Core.CLASS.seats + ': ' + row.studentName,
			body: [(problems.length ? 'NEEDS ATTENTION: ' + problems.join(' | ') : 'All set: $299 paid and the family emailed.'), '',
				'Student: ' + row.studentName + ' (grade ' + row.grade + ')' + (row.studentEmail ? ', ' + row.studentEmail : ''), 'Latest score: ' + (row.score || '-'),
				'Parent: ' + row.parentName + ', ' + row.parentEmail + (row.parentPhone ? ', ' + row.parentPhone : ''), 'Results sharing: ' + row.shareResults, 'Agreement: ' + (pdf ? pdf.getUrl() : '-'), 'Notes: ' + (row.notes || '-'), '',
				'Signed up so far: ' + n + ' (the class needs ' + Core.CLASS.min + ')'].join('\n') });
	} catch (e) { console.error(e); }
}
function classEmail_(row, inner) {
	return '<div style="font-family:Georgia,serif;font-size:15px;line-height:1.55;color:#1c1c1c"><p>Hi ' + Core.esc((row.parentName || '').split(' ')[0] || 'there') + ',</p>' + inner
		+ '<p>Warmly,<br>Lakshya<br><a href="' + CONFIG.SITE + '">lakshyachauhantutoring.com</a></p></div>';
}
function reconcileClass_() {
	// finishes sign-ups whose families closed the tab after paying, and lets go of abandoned seats
	var now = Date.now(), closes = Core.classClosesMs();
	if (now > closes + 60 * DAY_MS) return;
	classRows_().forEach(function (r) {
		if (r.status !== 'HOLD') return;
		try {
			var s = stripe_('get', 'checkout/sessions/' + r.stripeSession);
			if (s.status === 'complete' && s.payment_status === 'paid') finalizeClass_(r, s);
			else if (s.status === 'expired') updateClassRow_(r.id, { status: 'EXPIRED' });
		} catch (e) { console.error('class ' + r.id + ': ' + (e.stack || e)); }
	});
	// once checkouts started before the deadline have finished: tell you where the class stands
	if (now < closes + (CONFIG.HOLD_MINUTES + 10) * 60000 || prop_('CLASS_SUMMARY') === Core.CLASS.id) return;
	var paid = classRows_().filter(classPaid_), runs = paid.length >= Core.CLASS.min;
	MailApp.sendEmail({ to: CONFIG.NOTIFY, name: 'Website enrollments', subject: '[Action needed today] SAT class: ' + paid.length + ' signed up, ' + (runs ? 'it\'s running' : 'not enough to run'),
		body: 'Registration is closed. ' + paid.length + ' signed up; the class needs ' + Core.CLASS.min + '.\n\n'
			+ (runs ? 'Send the meeting information by the end of January 9: open the Apps Script project, choose sendClassInfo, and press Run.'
				: 'The class doesn\'t run. By the end of January 9, email each family below, and refund each $299 payment in Stripe within 14 days. Nothing has been refunded automatically.')
			+ '\n\n' + (paid.map(function (r) { return r.studentName + ' - ' + r.parentName + ', ' + r.parentEmail; }).join('\n') || '(no one)') });
	PropertiesService.getScriptProperties().setProperty('CLASS_SUMMARY', Core.CLASS.id);
}
function sendClassInfo() {
	// run from the editor once registration has closed
	if (Date.now() < Core.classClosesMs()) throw new Error('Registration is still open. Run this after it closes.');
	var paid = classRows_().filter(classPaid_), props = PropertiesService.getScriptProperties();
	if (paid.length < Core.CLASS.min) throw new Error('Only ' + paid.length + ' signed up. The class needs ' + Core.CLASS.min + '.');
	var link = props.getProperty('CLASS_MEET');
	if (!link) {
		var first = Core.classSessions()[0];
		var ev = Calendar.Events.insert({
			summary: Core.CLASS.name, start: { dateTime: localIso_(first.ms), timeZone: CONFIG.TZ }, end: { dateTime: localIso_(first.ms + first.dur * 60000), timeZone: CONFIG.TZ },
			recurrence: ['RRULE:FREQ=WEEKLY;COUNT=' + Core.CLASS.dates.length],
			conferenceData: { createRequest: { requestId: Utilities.getUuid(), conferenceSolutionKey: { type: 'hangoutsMeet' } } }
		}, calendarId_(), { conferenceDataVersion: 1, sendUpdates: 'none' });
		((ev.conferenceData || {}).entryPoints || []).forEach(function (p) { if (p.entryPointType === 'video') link = p.uri; });
		if (!link) throw new Error('The class is on your calendar, but Google hasn\'t made its Meet link yet. Copy the link from the calendar event into Script properties as CLASS_MEET, then run this again.');
		props.setProperty('CLASS_MEET', link);
	}
	var sent = 0;
	paid.forEach(function (r) {
		if (r.infoSent) return;
		var opts = { to: r.parentEmail, subject: 'Meeting link for the Group SAT Class', name: 'Lakshya Chauhan Tutoring', replyTo: CONFIG.NOTIFY,
			htmlBody: classEmail_(r, '<p>The Group SAT Class is on, and I\'m looking forward to working with ' + Core.esc(r.studentName) + '. Here\'s how to join.</p>'
				+ '<p><b>Google Meet:</b> <a href="' + Core.esc(link) + '">' + Core.esc(link) + '</a> (the same link every week)<br><b>When:</b> Sundays, 12:00 to 1:00 PM Pacific (3:00 to 4:00 PM Eastern)<br><b>First class:</b> January 10. <b>Last class:</b> February 28.</p>'
				+ '<ul><li>Join from a computer if you can, a few minutes early.</li><li>Classes are recorded. Students can use just a first name and keep their camera and microphone off.</li><li>Please don\'t share the link outside your family.</li></ul>') };
		if (r.studentEmail) opts.cc = r.studentEmail;
		MailApp.sendEmail(opts);
		updateClassRow_(r.id, { infoSent: new Date().toISOString() });
		sent++;
	});
	console.log('Emailed ' + sent + ' of ' + paid.length + ' families. Meet link: ' + link);
}
function deleteTestClassSignups() {
	// frees the seat of every class sign-up whose notes mention "test enrollment" (refund live payments in Stripe yourself)
	classRows_().forEach(function (r) { if (/test enrollment/i.test(r.notes || '') && r.status !== 'TEST_DELETED') { updateClassRow_(r.id, { status: 'TEST_DELETED' }); console.log('Removed ' + r.id + ' (' + r.studentName + ')'); } });
}

/* -------------------------------------------------------------------- storage (a Google Sheet) */
function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k); }
function sheet_() { return SpreadsheetApp.openById(prop_('SHEET_ID')).getSheetByName('Bookings'); }
function readRows_() {
	var sh = sheet_(), last = sh.getLastRow();
	if (last < 2) return [];
	var vals = sh.getRange(2, 1, last - 1, COLS.length).getValues();
	return vals.map(function (v) { var o = {}; COLS.forEach(function (c, i) { o[c] = v[i] === '' ? '' : v[i]; }); o.expiresAt = +o.expiresAt || 0; return o; });
}
function findRow_(id) { var all = readRows_(); for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i]; return null; }
function insertRow_(o) { sheet_().appendRow(COLS.map(function (c) { return o[c] === undefined ? '' : o[c]; })); }
function updateRow_(id, patch) {
	var sh = sheet_(), last = sh.getLastRow();
	if (last < 2) return;
	var ids = sh.getRange(2, 1, last - 1, 1).getValues();
	for (var i = 0; i < ids.length; i++) {
		if (ids[i][0] !== id) continue;
		Object.keys(patch).forEach(function (k) {
			var col = COLS.indexOf(k);
			if (col >= 0) sh.getRange(i + 2, col + 1).setValue(patch[k]);
		});
		return;
	}
}
function publicBooking_(r) {
	var plan = planOf_(r), up = r.payment === 'upfront' && plan.upfront;
	return {
		bookingId: r.id, studentName: r.studentName, parentEmail: r.parentEmail, schedule: r.schedule, meetLink: r.meetLink,
		firstClass: Core.sessionLabel(plan.sessions[0].ms, r.familyTz, plan.sessions[0].dur), hours: plan.hours, priceText: r.priceText,
		monthly: !!r.subscription, status: r.status, subject: r.subject, subjectLabel: Core.subjectLabel(r),
		// for analytics and Google Ads
		payment: r.payment, kind: plan.kind, hoursPerWeek: plan.hoursPerWeek,
		value: Core.planValue(plan, r.payment), paidToday: up ? plan.upfront.total : plan.monthly.dueNow
	};
}

/* -------------------------------------------------------------------- clean up test enrollments (run from the editor) */
function deleteTestEnrollments() {
	// Removes every enrollment whose notes mention "test enrollment": its calendar events, its Stripe
	// subscription, and its hold on your times. The sheet row stays, marked TEST_DELETED.
	readRows_().forEach(function (r) {
		if (!/test enrollment/i.test(r.notes || '') || r.status === 'TEST_DELETED') return;
		var cal = calendarId_(), removed = 0;
		var res = Calendar.Events.list(cal, { privateExtendedProperty: 'enrollment=' + r.id, maxResults: 250 });
		(res.items || []).forEach(function (ev) { Calendar.Events.remove(cal, ev.id, { sendUpdates: 'none' }); removed++; });
		if (r.subscription) {
			try {
				if (r.subscription.indexOf('sub_sched_') === 0) stripe_('post', 'subscription_schedules/' + r.subscription + '/cancel', {});
				else stripe_('delete', 'subscriptions/' + r.subscription);
			} catch (e) { console.log('Stripe: ' + e.message); }
		}
		updateRow_(r.id, { status: 'TEST_DELETED' });
		console.log('Deleted test enrollment ' + r.id + ' (' + r.studentName + '): ' + removed + ' event series' + (r.subscription ? ', subscription ' + r.subscription + ' cancelled' : ''));
	});
}

/* -------------------------------------------------------------------- one-time setup (run from the editor) */
function setup() {
	var props = PropertiesService.getScriptProperties();
	if (!props.getProperty('SHEET_ID')) {
		var ss = SpreadsheetApp.create('Website enrollments');
		var sh = ss.getSheets()[0];
		sh.setName('Bookings');
		sh.appendRow(COLS);
		sh.setFrozenRows(1);
		props.setProperty('SHEET_ID', ss.getId());
	}
	if (!props.getProperty('FOLDER_ID')) props.setProperty('FOLDER_ID', DriveApp.createFolder('Signed tutoring agreements').getId());
	ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'reconcile') ScriptApp.deleteTrigger(t); });
	ScriptApp.newTrigger('reconcile').timeBased().everyMinutes(15).create();
	checkSetup();
}

function checkSetup() {
	var key = stripeKey_();
	console.log('Stripe key: ' + (key ? (/_test_/.test(key) ? 'TEST mode' : 'LIVE mode') : 'MISSING (add STRIPE_SECRET_KEY in Script properties)'));
	if (key) { try { var acct = stripe_('get', 'account'); console.log('Stripe account: ' + (acct.settings && acct.settings.dashboard && acct.settings.dashboard.display_name || acct.id)); } catch (e) { console.log('Stripe check failed: ' + e.message); } }
	var now = Date.now();
	var ids = CONFIG.BUSY_CALENDARS.map(function (id) { return id === 'primary' ? CalendarApp.getDefaultCalendar().getId() : id; });
	var res = Calendar.Freebusy.query({ timeMin: new Date(now).toISOString(), timeMax: new Date(now + 14 * DAY_MS).toISOString(), items: ids.map(function (id) { return { id: id }; }) });
	Object.keys(res.calendars).forEach(function (k) {
		var c = res.calendars[k];
		console.log('Calendar ' + k + ': ' + (c.errors && c.errors.length ? 'NOT visible (' + c.errors[0].reason + '). Share free/busy with this account to include it.' + (CONFIG.FALLBACK_BUSY[k] ? ' Using its saved weekly class times meanwhile.' : '') : 'visible, ' + (c.busy || []).length + ' busy blocks in the next 2 weeks'));
	});
	sheet_().getRange(1, 1, 1, COLS.length).setValues([COLS]);
	try {
		syncConsultations_();
		console.log('Consultations tab: ' + consultSheet_().getParent().getUrl() + '#gid=' + consultSheet_().getSheetId() + ' (' + (consultSheet_().getLastRow() - 1) + ' rows)');
		console.log('Google Ads import sheet: ' + adsImportSheet_().getParent().getUrl());
	} catch (e) { console.log('Consultations tab: ' + (e.message || e)); }
	console.log('Sheet: https://docs.google.com/spreadsheets/d/' + prop_('SHEET_ID'));
	console.log('Triggers: ' + ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); }).join(', '));
}
