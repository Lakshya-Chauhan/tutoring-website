/* ======================================================================================
   Lakshya Chauhan Tutoring: enrollment back office (Google Apps Script)

   What it does
   - Tells the website which weekly hours are open (your teaching hours minus your calendar).
   - Picks the best weekly class times for a family (the scheduler lives in the Core section above).
   - Records the signed agreement and opens a Stripe Checkout for the exact plan price.
   - After payment: books the classes on your calendar with a Google Meet link, invites the family,
     saves the signed agreement as a PDF, and emails everyone.
   - Every 15 minutes: finishes enrollments whose families closed the tab after paying, releases
     abandoned holds, and books each new month of classes for monthly plans.

   Settings: edit CONFIG below. Your Stripe secret key goes in Project Settings > Script properties
   as STRIPE_SECRET_KEY (never paste it into this file).
   ====================================================================================== */

var CONFIG = {
	SITE: 'https://lakshyachauhantutoring.com',
	ENROLL_PATH: '/enroll/',
	TZ: 'America/Los_Angeles',
	BOOKING_CALENDAR: 'primary',
	// Calendars checked for conflicts. Others only count if they share free/busy with this account.
	BUSY_CALENDARS: ['primary', 'lakshy16@cs.washington.edu', 'lakshya.c@prepexpert.com'],
	// Weekly teaching hours in Pacific time, as [start, end] minutes after midnight. 0 = Sunday.
	// Winter 2027: built around CSE 446/447/455 and ENGL 388. Update each quarter.
	WINDOWS: {
		0: [[600, 1020]],               // Sun 10:00 AM - 5:00 PM
		1: [[810, 930], [990, 1200]],   // Mon 1:30 - 3:30 PM, 4:30 - 8:00 PM
		2: [[720, 1200]],               // Tue 12:00 - 8:00 PM
		3: [[810, 930], [990, 1200]],   // Wed 1:30 - 3:30 PM, 4:30 - 8:00 PM
		4: [[780, 1200]],               // Thu 1:00 - 8:00 PM
		5: [[720, 930], [990, 1200]],   // Fri 12:00 - 3:30 PM, 4:30 - 8:00 PM
		6: [[540, 1020]]                // Sat 9:00 AM - 5:00 PM
	},
	HOLD_MINUTES: 31,                   // how long a time stays held while the family pays
	NOTIFY: 'lakshya@lakshyachauhantutoring.com',
	STRIPE_VERSION: '2024-06-20'
};

var DAY_MS = 86400000;
var COLS = ['id', 'created', 'status', 'expiresAt', 'parentName', 'parentEmail', 'parentPhone', 'studentName', 'studentEmail',
	'grade', 'subject', 'course', 'testId', 'current', 'target', 'perWeek', 'payment', 'familyTz', 'schedule', 'firstDate',
	'priceText', 'planInput', 'signedName', 'signedAt', 'agreementHash', 'shareResults', 'signedHtml', 'stripeSession',
	'customer', 'subscription', 'meetLink', 'eventIds', 'scheduledThrough', 'agreementFile', 'flags', 'notes'];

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
	var opts = Core.findOptions({ k: c.perWeek, windows: CONFIG.WINDOWS, busy: busy, familyTz: c.familyTz, avail: c.avail, startDate: c.startDate, endMs: range.to, nowMs: now, max: 3 });
	return {
		ok: true, nowMs: now,
		options: opts.map(function (o) {
			var plan = Core.buildPlan(planInput_(c, o.slots, now));
			return { slots: o.slots, score: o.score, plan: publicPlan_(plan) };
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
	if (c.slots.length !== c.perWeek) throw userError_('Please pick your class times again.');
	if (!(planNow > now - 3 * 3600000 && planNow <= now + 60000)) throw userError_('This page has been open for a while, so the times may have changed. Please go back and find times again.', 'STALE');
	c.slots.forEach(function (s) {
		var inWindow = (CONFIG.WINDOWS[s.dow] || []).some(function (w) { return s.min >= w[0] && s.min + Core.SESSION_MIN <= w[1]; });
		if (!inWindow) throw userError_('Please pick your class times again.');
	});

	throttle_('co-' + c.parentEmail, 5, 'Too many attempts. Please wait an hour or email ' + CONFIG.NOTIFY + '.');
	throttle_('co-all', 40, 'Online enrollment is busy right now. Please try again in an hour.');
	var lock = LockService.getScriptLock();
	lock.waitLock(25000);
	try {
		var input = planInput_(c, c.slots, planNow), plan = Core.buildPlan(input);
		if (!plan.sessions.length) throw userError_('There are no class dates left before the test. Please pick a later test date.');
		if (c.payment === 'upfront' && !plan.upfront) throw userError_('Paying upfront needs more than 8 hours of classes. Please choose monthly payment.');
		var first = plan.sessions[0].ms, last = plan.sessions[plan.sessions.length - 1].ms + 3600000;
		var busy = busy_(first - 3600000, last, null);
		var clash = plan.sessions.some(function (s) { return overlapsAny_(s.ms, s.ms + Core.SESSION_MIN * 60000, busy); });
		if (clash) throw userError_('One of those times was just taken. Please choose your times again.', 'TAKEN');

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
			testId: plan.testId || '', current: c.current, target: c.target, perWeek: c.perWeek, payment: c.payment, familyTz: c.familyTz,
			schedule: Core.scheduleText(plan.slots, plan.startDate, c.familyTz), firstDate: plan.firstDate, priceText: priceText_(plan, c.payment),
			planInput: JSON.stringify(input), signedName: c.signedName, signedAt: new Date(now).toISOString(), agreementHash: hash,
			shareResults: c.shareResults ? 'yes' : 'no', signedHtml: html, stripeSession: session.id, scheduledThrough: '', flags: '', notes: c.notes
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
function planInput_(c, slots, nowMs) {
	return { subject: c.subject, testId: c.testId, months: c.months, ongoing: c.ongoing, slots: slots, startDate: c.startDate, nowMs: nowMs };
}
function planRange_(c) {
	var from = Core.zonedToMs(c.startDate, 0, CONFIG.TZ), t = c.testId ? Core.test(c.testId) : null;
	var to = t ? Core.zonedToMs(t.date, 0, CONFIG.TZ) : Core.zonedToMs(Core.addDays(c.startDate, c.ongoing ? 56 : 31 * c.months + 7), 0, CONFIG.TZ);
	return { from: from, to: to };
}
function publicPlan_(p) {
	return {
		kind: p.kind, perWeek: p.perWeek, rate: p.rate, hours: p.hours, periods: p.periods, firstDate: p.firstDate, lastDate: p.lastDate,
		monthly: p.monthly, upfront: p.upfront, sessions: p.sessions.map(function (s) { return s.ms; })
	};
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
	if (payment === 'upfront') return Core.money(plan.upfront.total) + ' upfront for ' + plan.hours + ' classes';
	if (!m.recurring) return Core.money(m.total) + ' for ' + plan.hours + ' classes';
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
	var list = [];
	var ids = CONFIG.BUSY_CALENDARS.map(function (id) { return id === 'primary' ? CalendarApp.getDefaultCalendar().getId() : id; });
	for (var t = fromMs; t < toMs; t += 56 * DAY_MS) {
		var res = Calendar.Freebusy.query({
			timeMin: new Date(t).toISOString(), timeMax: new Date(Math.min(toMs, t + 56 * DAY_MS)).toISOString(),
			items: ids.map(function (id) { return { id: id }; })
		});
		Object.keys(res.calendars || {}).forEach(function (k) {
			var cal = res.calendars[k];
			if (cal.errors && cal.errors.length) return;   // not shared with this account
			(cal.busy || []).forEach(function (x) { list.push([Date.parse(x.start), Date.parse(x.end)]); });
		});
	}
	// times held by families who are paying right now, and future months of monthly plans
	readRows_().forEach(function (r) {
		if (r.id === exceptId) return;
		var live = (r.status === 'HOLD' && +r.expiresAt > Date.now()) || r.status === 'CONFIRMED' || r.status === 'NEEDS_ATTENTION';
		if (!live || !r.planInput) return;
		reservedSessions_(r, toMs).forEach(function (ms) {
			if (ms + 3600000 > fromMs && ms < toMs) list.push([ms, ms + Core.SESSION_MIN * 60000]);
		});
	});
	return list.sort(function (a, b) { return a[0] - b[0]; });
}
function reservedSessions_(r, untilMs) {
	var input = JSON.parse(r.planInput), plan = Core.buildPlan(input);
	if (plan.kind !== 'ongoing') return plan.sessions.map(function (s) { return s.ms; });
	var n = 1;
	while (n < 60 && Core.monthStartMs(plan.firstDate, n) < untilMs) n++;
	return Core.sessions({ slots: plan.slots, startDate: plan.startDate, firstDate: plan.firstDate, cutoffMs: null }, n).map(function (s) { return s.ms; });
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
	var desc = Core.subjectLabel(c) + ' for ' + c.studentName + ': ' + Core.scheduleText(plan.slots, plan.startDate, c.familyTz);
	var name = up ? 'Tutoring: ' + plan.hours + ' one-hour classes, paid upfront'
		: !m.recurring ? 'Tutoring: ' + plan.hours + ' one-hour classes (' + Core.monthDay(plan.firstDate) + (plan.testDate ? ' to test day' : '') + ')'
		: 'Tutoring, ' + Core.monthLabel(plan, first) + ': ' + first.classes + ' classes';
	var p = {
		mode: 'payment', customer_creation: 'always',
		client_reference_id: id, customer_email: c.parentEmail, metadata: { booking_id: id, student: c.studentName },
		success_url: CONFIG.SITE + CONFIG.ENROLL_PATH + '?session_id={CHECKOUT_SESSION_ID}',
		cancel_url: CONFIG.SITE + CONFIG.ENROLL_PATH + '?canceled=' + id,
		expires_at: Math.floor(expiresMs / 1000),
		line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: Math.round((up ? plan.upfront.total : m.dueNow) * 100), product_data: { name: name, description: desc } } }],
		payment_intent_data: { description: desc, metadata: { booking_id: id } },
		invoice_creation: { enabled: true, invoice_data: { description: desc, metadata: { booking_id: id } } }
	};
	if (!up && m.recurring) {
		p.payment_intent_data.setup_future_usage = 'off_session';
		var later = plan.kind === 'ongoing' ? Core.money(m.fee) + ' the day before each new month (month to month)'
			: m.months.slice(1).map(function (x) { return Core.money(x.amount) + ' on ' + Core.monthDay(x.chargeDate); }).join(', ');
		p.custom_text = { submit: { message: 'Today: month 1. Your card is saved for the rest of the plan: ' + later + '.' } };
	}
	return stripe_('post', 'checkout/sessions', p, 'checkout-' + id);
}
function planName_(plan) { return 'Tutoring: ' + (4 * plan.perWeek) + ' hours a month (' + plan.perWeek + (plan.perWeek === 1 ? ' class' : ' classes') + ' a week)'; }
function productId_() {
	// one "Tutoring" product per Stripe mode, created on first use
	var key = 'PRODUCT_' + (/_test_/.test(stripeKey_()) ? 'TEST' : 'LIVE'), id = prop_(key);
	if (!id) {
		id = stripe_('post', 'products', { name: 'Tutoring (monthly plan)' }).id;
		PropertiesService.getScriptProperties().setProperty(key, id);
	}
	return id;
}
function createRecurring_(row, plan, session) {
	// Months 2 onward, charged the day before each month starts with the card saved at checkout.
	var m = plan.monthly, pi = stripe_('get', 'payment_intents/' + session.payment_intent), pm = pi.payment_method;
	var desc = Core.subjectLabel(row) + ' for ' + row.studentName + ': ' + row.schedule + ' (' + planName_(plan) + ')';
	var item = function (amount) { return { price_data: { currency: 'usd', product: productId_(), unit_amount: Math.round(amount * 100), recurring: { interval: 'month' } } }; };
	var startSec = Math.floor(Core.chargeMs(plan.firstDate, 1) / 1000);
	if (plan.kind === 'ongoing' || plan.kind === 'months') {
		var p = { customer: session.customer, default_payment_method: pm, items: [item(m.fee)], description: desc, metadata: { booking_id: row.id },
			billing_cycle_anchor: startSec, proration_behavior: 'none' };
		if (plan.kind === 'months') p.cancel_at = Math.floor(m.endMs / 1000);
		return stripe_('post', 'subscriptions', p, 'subscription-' + row.id).id;
	}
	// Test prep: full months at the monthly fee, then a shorter final month billed for its classes only.
	var rest = m.months.slice(1), phases = [], fullN = rest.filter(function (x) { return x.full; }).length, last = rest[rest.length - 1];
	if (fullN) phases.push({ items: [item(m.fee)], iterations: fullN });
	if (last && !last.full) phases.push({ items: [item(last.amount)], iterations: 1 });
	var sched = stripe_('post', 'subscription_schedules', {
		customer: session.customer, start_date: startSec, end_behavior: 'cancel', phases: phases,
		default_settings: { default_payment_method: pm, description: desc }, metadata: { booking_id: row.id }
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
	var problems = [], plan = Core.buildPlan(JSON.parse(row.planInput)), patch = {};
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
	var through = monthly ? 0 : plan.periods - 1;
	var toBook = plan.sessions.filter(function (s) { return s.period <= through; });
	try {
		var booked = bookSessions_(row, toBook, null);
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

function bookSessions_(row, sessions, meet) {
	// one recurring event per run of consecutive weeks, all sharing one Meet link
	var ids = row.eventIds ? JSON.parse(row.eventIds) : [], conf = null;
	if (meet && row.eventIds) {
		try { var prev = Calendar.Events.get(calendarId_(), ids[0]); conf = prev.conferenceData || null; } catch (e) { conf = null; }
	}
	var runs = [];
	var bySlot = {};
	sessions.forEach(function (s) { (bySlot[s.slot] = bySlot[s.slot] || []).push(s); });
	Object.keys(bySlot).forEach(function (k) {
		var list = bySlot[k].sort(function (a, b) { return a.ms - b.ms; }), run = [list[0]];
		for (var i = 1; i < list.length; i++) {
			if (Core.daysBetween(list[i - 1].date, list[i].date) === 7) run.push(list[i]);
			else { runs.push(run); run = [list[i]]; }
		}
		runs.push(run);
	});
	runs.sort(function (a, b) { return a[0].ms - b[0].ms; });
	var subj = Core.subjectLabel(row), attendees = [{ email: row.parentEmail }];
	if (row.studentEmail) attendees.push({ email: row.studentEmail });
	runs.forEach(function (run) {
		var s = run[0];
		var ev = {
			summary: 'Tutoring: ' + row.studentName + ' (' + (Core.SUBJECTS[row.subject] || {}).short + ')',
			description: subj + ' with Lakshya Chauhan.\nRegular time: ' + row.schedule + '\nJoin from a quiet space with your camera on. To cancel or move a class, reply to Lakshya at least 24 hours before it starts.\n\nBooked on lakshyachauhantutoring.com (record ' + row.id + ').',
			start: { dateTime: localIso_(s.ms), timeZone: CONFIG.TZ },
			end: { dateTime: localIso_(s.ms + Core.SESSION_MIN * 60000), timeZone: CONFIG.TZ },
			attendees: attendees, guestsCanModify: false, guestsCanInviteOthers: false,
			extendedProperties: { private: { enrollment: row.id } }
		};
		if (run.length > 1) ev.recurrence = ['RRULE:FREQ=WEEKLY;COUNT=' + run.length];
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
function calendarId_() { return CONFIG.BOOKING_CALENDAR === 'primary' ? CalendarApp.getDefaultCalendar().getId() : CONFIG.BOOKING_CALENDAR; }
function localIso_(ms) { return Utilities.formatDate(new Date(ms), CONFIG.TZ, "yyyy-MM-dd'T'HH:mm:ss"); }

function agreementPdf_(row) {
	var stamp = Utilities.formatDate(new Date(row.signedAt), CONFIG.TZ, "MMMM d, yyyy 'at' h:mm a z");
	var doc = '<html><head><meta charset="utf-8"><style>body{font-family:Georgia,serif;font-size:10.5pt;line-height:1.45;color:#111;margin:0}'
		+ 'h2{font-size:17pt;margin:0 0 8pt}h3{font-size:12.5pt;margin:14pt 0 4pt}ul{margin:0;padding-left:16pt}li{margin:2pt 0}'
		+ 'table{border-collapse:collapse;width:100%;margin:4pt 0}th,td{border:1px solid #bbb;padding:4pt 6pt;text-align:left;vertical-align:top;font-size:9.5pt}'
		+ '.ag-t th{width:30%;background:#f3f3f3;font-weight:normal}.ag-sig th{width:auto}.sig{font-style:italic}</style></head><body>'
		+ row.signedHtml
		+ '<p style="font-size:8.5pt;color:#555;margin-top:14pt">Signed electronically on lakshyachauhantutoring.com by ' + Core.esc(row.signedName)
		+ ' (' + Core.esc(row.parentEmail) + ') on ' + stamp + '. Record ' + row.id + '. Text fingerprint ' + row.agreementHash + '.</p></body></html>';
	var name = 'Tutoring Agreement - ' + row.studentName + ' - ' + Core.localDate(new Date(row.signedAt).getTime(), CONFIG.TZ) + '.pdf';
	var blob = Utilities.newBlob(doc, 'text/html', 'agreement.html').getAs('application/pdf').setName(name);
	return DriveApp.getFolderById(prop_('FOLDER_ID')).createFile(blob);
}

function emailFamily_(row, plan, pdf) {
	var first = (row.parentName || '').split(' ')[0] || 'there', tz = row.familyTz, sub = row.subject;
	var firstLabel = Core.sessionLabel(plan.sessions[0].ms, tz), m = plan.monthly, monthly = !!row.subscription;
	var prep = sub === 'sat' || sub === 'psat'
		? '<li>Before the first class, please have ' + Core.esc(row.studentName) + ' take a full-length practice test in the Bluebook app and send me the score report.</li>'
		: sub === 'act' ? '<li>Before the first class, please have ' + Core.esc(row.studentName) + ' take a full-length official ACT practice test and send me the scores.</li>'
		: '<li>Before the first class, please send me the current unit, the textbook if there is one, and any upcoming test dates.</li>';
	var html = '<div style="font-family:Georgia,serif;font-size:15px;line-height:1.55;color:#1c1c1c">'
		+ '<p>Hi ' + Core.esc(first) + ',</p>'
		+ '<p>Thank you for enrolling ' + Core.esc(row.studentName) + '! Here are the details.</p>'
		+ '<p><b>Schedule:</b> ' + Core.esc(row.schedule) + '<br><b>First class:</b> ' + Core.esc(firstLabel)
		+ (row.meetLink ? '<br><b>Google Meet:</b> <a href="' + row.meetLink + '">' + row.meetLink + '</a> (the same link every week)' : '')
		+ '<br><b>Plan:</b> ' + Core.esc(row.priceText) + '</p>'
		+ '<p>Calendar invites ' + (monthly ? 'for the first month are' : 'for every class are') + ' on their way from this address.'
		+ (monthly ? ' Each new month\'s invites arrive a few days before it starts, after that month\'s payment.' : '') + '</p>'
		+ '<p><b>Next steps</b></p><ul>' + prep
		+ '<li>To cancel or move a class, reply to this email at least 24 hours before it starts.</li></ul>'
		+ '<p>Your signed tutoring agreement is attached for your records. If you have any questions, just reply here.</p>'
		+ '<p>Warmly,<br>Lakshya<br><a href="' + CONFIG.SITE + '">lakshyachauhantutoring.com</a></p></div>';
	var opts = { to: row.parentEmail, subject: 'You\'re enrolled: ' + row.studentName + '\'s tutoring with Lakshya', htmlBody: html, name: 'Lakshya Chauhan Tutoring', replyTo: CONFIG.NOTIFY };
	if (row.studentEmail) opts.cc = row.studentEmail;
	if (pdf) opts.attachments = [pdf.getBlob()];
	MailApp.sendEmail(opts);
}

function emailTutor_(row, plan, pdf, problems) {
	var lines = [
		(problems.length ? 'NEEDS ATTENTION: ' + problems.join(' | ') : 'All set: classes booked and the family emailed.'), '',
		'Student: ' + row.studentName + (row.grade ? ' (grade ' + row.grade + ')' : '') + (row.studentEmail ? ', ' + row.studentEmail : ''),
		'Parent: ' + row.parentName + ', ' + row.parentEmail + (row.parentPhone ? ', ' + row.parentPhone : ''),
		'Focus: ' + Core.subjectLabel(row) + (plan.testLabel ? ' for the ' + plan.testLabel : '') + (row.current ? ', current ' + row.current : '') + (row.target ? ', goal ' + row.target : ''),
		'Schedule (Pacific): ' + Core.scheduleText(plan.slots, plan.startDate, CONFIG.TZ),
		'Schedule (family): ' + row.schedule,
		'First class: ' + Core.sessionLabel(plan.sessions[0].ms, CONFIG.TZ) + ', ' + plan.hours + ' classes in the plan',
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
	} finally { lock.releaseLock(); }
}

function renew_(r) {
	var plan = Core.buildPlan(JSON.parse(r.planInput)), next = (+r.scheduledThrough || 0) + 1;
	if (plan.kind !== 'ongoing' && next >= plan.periods) return;             // every month already booked
	var ps = Core.monthStartMs(plan.firstDate, next);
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
	var all = plan.kind === 'ongoing'
		? Core.sessions({ slots: plan.slots, startDate: plan.startDate, firstDate: plan.firstDate, cutoffMs: null }, next + 1)
		: plan.sessions;
	var month = all.filter(function (s) { return s.period === next; });
	if (month.length) {
		var booked = bookSessions_(r, month, r.meetLink);
		updateRow_(r.id, { eventIds: JSON.stringify(booked.ids), scheduledThrough: next });
	} else updateRow_(r.id, { scheduledThrough: next });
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
	var plan = Core.buildPlan(JSON.parse(r.planInput));
	return {
		studentName: r.studentName, parentEmail: r.parentEmail, schedule: r.schedule, meetLink: r.meetLink,
		firstClass: Core.sessionLabel(plan.sessions[0].ms, r.familyTz), classes: plan.hours, priceText: r.priceText,
		monthly: !!r.subscription, status: r.status, subject: r.subject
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
		console.log('Calendar ' + k + ': ' + (c.errors && c.errors.length ? 'NOT visible (' + c.errors[0].reason + '). Share free/busy with this account to include it.' : 'visible, ' + (c.busy || []).length + ' busy blocks in the next 2 weeks'));
	});
	console.log('Sheet: https://docs.google.com/spreadsheets/d/' + prop_('SHEET_ID'));
	console.log('Triggers: ' + ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); }).join(', '));
}
