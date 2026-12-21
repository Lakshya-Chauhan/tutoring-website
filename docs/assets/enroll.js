/* Lakshya Chauhan Tutoring: online enrollment.
   Steps: student, classes per week, available times, best schedule (picked by the back office),
   agreement + Stripe payment, then confirmation. Uses Core (core.js) for prices and the agreement. */
(function () {
	'use strict';
	var root = document.getElementById('enroll');
	if (!root || !window.Core) return;
	var C = window.Core, API = root.getAttribute('data-api') || '', KEY = 'lc_enroll_v1';
	var STEPS = ['Student', 'Plan', 'Times', 'Schedule', 'Sign & pay'];
	var cfg = null, busy = false, err = '';

	var US_TZ = [['America/New_York', 'Eastern'], ['America/Chicago', 'Central'], ['America/Denver', 'Mountain'], ['America/Phoenix', 'Arizona'], ['America/Los_Angeles', 'Pacific'], ['America/Anchorage', 'Alaska'], ['Pacific/Honolulu', 'Hawaii']];
	function guessTz() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York'; } catch (e) { return 'America/New_York'; } }
	var S = load() || fresh();
	function fresh() {
		return { step: 1, subject: null, testId: '', months: 3, ongoing: false, course: '', need: 'keepup', grade: '', current: '', target: '', studentName: '',
			perWeek: 0, startDate: '', familyTz: guessTz(), avail: {}, options: null, optionIdx: 0, payment: 'monthly', planNowMs: 0,
			parentName: '', parentEmail: '', parentPhone: '', studentEmail: '', notes: '', signedName: '', isGuardian: false, agreeTerms: false, shareResults: false, agreementOverride: '' };
	}
	function save() { try { sessionStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { } }
	function load() { try { var x = JSON.parse(sessionStorage.getItem(KEY) || 'null'); return x && x.step ? x : null; } catch (e) { return null; } }
	function track(name, params) { if (typeof gtag === 'function') gtag('event', name, params || {}); }
	var e = C.esc;

	/* -------------------------------------------------------------- API */
	function api(body, query) {
		var opts = body ? { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) } : {};
		return fetch(API + (query ? (API.indexOf('?') < 0 ? '?' : '&') + query : ''), opts).then(function (r) { return r.json(); });
	}
	function payload(extra) {
		var b = { subject: S.subject, testId: S.testId || null, months: S.months, ongoing: S.ongoing, course: S.course, need: S.need, grade: S.grade,
			current: S.current, target: S.target, studentName: S.studentName, perWeek: S.perWeek, startDate: S.startDate, familyTz: S.familyTz, avail: S.avail };
		for (var k in extra) b[k] = extra[k];
		return b;
	}

	/* -------------------------------------------------------------- helpers */
	function subjectKind() { return S.subject === 'math' ? 'math' : (S.subject === 'sat' || S.subject === 'act') ? 'test' : 'psat'; }
	function today() { return cfg ? cfg.today : C.localDate(Date.now(), C.TUTOR_TZ); }
	function chosen() { return S.options && S.options[S.optionIdx]; }
	function chosenPlan() {
		var o = chosen();
		if (!o) return null;
		return C.buildPlan({ subject: S.subject, testId: S.testId || null, months: S.months, ongoing: S.ongoing, slots: o.slots, startDate: S.startDate, nowMs: S.planNowMs });
	}
	function recommendation() {
		var t = S.testId ? C.test(S.testId) : null;
		return C.recommend({ subject: S.subject, testDate: t ? t.date : null, startDate: S.startDate || (cfg && cfg.minStartDate) || today(), current: S.current, target: S.target, need: S.need });
	}
	function el(html) { var d = document.createElement('div'); d.innerHTML = html; return d; }
	function opt(attrs, inner, on, extraClass) { return '<button type="button" class="en-opt' + (on ? ' on' : '') + (extraClass ? ' ' + extraClass : '') + '" ' + attrs + ' aria-pressed="' + (on ? 'true' : 'false') + '">' + inner + '</button>'; }
	function field(label, html, id) { return '<div class="en-field"><label class="en-lbl"' + (id ? ' for="' + id + '"' : '') + '>' + label + '</label>' + html + '</div>'; }
	function nav(backLabel, nextLabel, nextDisabled) {
		return '<div class="en-nav">' + (backLabel ? '<button type="button" class="en-btn sec" data-act="back">' + backLabel + '</button>' : '<span></span>')
			+ '<button type="button" class="en-btn" data-act="next"' + (nextDisabled ? ' disabled' : '') + '>' + nextLabel + '</button></div>';
	}
	function planSummary(p) {
		if (p.kind === 'test') return p.hours + ' classes, ' + C.shortDate(p.firstDate) + ' to ' + C.shortDate(p.lastDate) + ' (test day ' + C.monthDay(p.testDate) + ')';
		if (p.kind === 'months') return p.hours + ' classes over ' + p.periods + (p.periods === 1 ? ' month' : ' months') + ', starting ' + C.shortDate(p.firstDate);
		return (4 * p.perWeek) + ' classes a month, starting ' + C.shortDate(p.firstDate) + ', month to month';
	}
	function monthlyText(p) {
		var m = p.monthly;
		if (m.mode === 'payment') return C.money(m.total) + ' once, today';
		var t = C.money(m.fee) + ' a month';
		if (p.kind === 'test') t += ', charged ' + m.chargeDates.map(C.monthDay).join(', ') + (m.leadAmount ? ', plus ' + C.money(m.leadAmount) + ' today for ' + (m.leadSessions === 1 ? 'the first class' : 'the first ' + m.leadSessions + ' classes') : '');
		else t += ', first charged ' + (m.chargeNow ? 'today' : C.monthDay(m.firstChargeDate)) + (p.kind === 'months' ? ' for ' + p.periods + ' months' : ', cancel with 14 days\' notice');
		return t;
	}
	function dueToday(p) {
		var m = p.monthly;
		if (S.payment === 'upfront') return { now: p.upfront.total, text: C.money(p.upfront.total) + ' today, paid in full for ' + p.hours + ' classes.' };
		if (m.mode === 'payment') return { now: m.total, text: C.money(m.total) + ' today for ' + p.hours + ' classes.' };
		var now = (m.chargeNow ? m.fee : 0) + (m.leadAmount || 0);
		var text = (now ? C.money(now) : '$0') + ' today' + (m.leadAmount ? ' for ' + (m.leadSessions === 1 ? 'the first class' : 'the first ' + m.leadSessions + ' classes') : '') + '. ';
		if (p.kind === 'test') text += 'Then ' + C.money(m.fee) + ' on ' + m.chargeDates.map(C.monthDay).join(' and ').replace(/ and (?=.* and )/g, ', ') + '. Charges stop on test day. Total: ' + C.money(m.total) + '.';
		else if (!m.chargeNow) text += 'Then ' + C.money(m.fee) + ' a month, first charged ' + C.longDate(m.firstChargeDate) + ', the day before classes start.';
		else text += 'Then ' + C.money(m.fee) + ' on the same date each month.';
		if (p.kind === 'test') { /* total already shown */ }
		else if (p.kind === 'months') text += ' Total: ' + C.money(m.total) + ' over ' + p.periods + ' months.';
		return { now: now, text: text };
	}

	/* -------------------------------------------------------------- render */
	function render() {
		save();
		var h = [];
		if (cfg && cfg.testMode) h.push('<p class="en-banner">Test mode: no real charges. Use Stripe\'s test card 4242 4242 4242 4242.</p>');
		h.push('<ol class="en-prog" aria-label="Steps">' + STEPS.map(function (s, i) {
			var n = i + 1, cls = n === S.step ? 'on' : n < S.step ? 'done' : '';
			return '<li class="' + cls + '"' + (n === S.step ? ' aria-current="step"' : '') + '><span class="bar"></span>' + s + '</li>';
		}).join('') + '</ol>');
		h.push('<div class="en-body">' + [null, step1, step2, step3, step4, step5][S.step]() + '</div>');
		if (err) h.push('<p class="en-err" role="alert">' + e(err) + '</p>');
		root.innerHTML = h.join('');
		root.setAttribute('aria-busy', busy ? 'true' : 'false');
	}
	function go(step) {
		err = ''; S.step = step; render();
		track('enroll_step', { step: step, step_name: STEPS[step - 1] });
		var top = root.getBoundingClientRect().top + window.pageYOffset - 24;
		if (window.pageYOffset > top) window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
	}

	/* step 1: about the student */
	function step1() {
		var h = ['<h2 class="en-h">About your student</h2><p class="en-sub">This helps me recommend a plan. It takes about a minute.</p>'];
		h.push('<span class="en-lbl">What do they need help with?</span><div class="en-cards" role="group" aria-label="Subject">'
			+ [['sat', 'SAT', 'Digital SAT'], ['act', 'ACT', 'English, Math, Reading'], ['psat', 'PSAT', 'PSAT/NMSQT or PSAT 10'], ['math', 'School math', 'Pre-Algebra to Precalc']].map(function (x) {
				return opt('data-subject="' + x[0] + '"', '<span class="t1">' + x[1] + '</span><span class="t2">' + x[2] + '</span>', S.subject === x[0]);
			}).join('') + '</div>');
		if (S.subject) {
			h.push('<div class="en-gap"></div>');
			var kind = subjectKind();
			if (kind === 'test') {
				var tests = C.upcomingTests(S.subject, today());
				h.push(field('Test date', '<select id="en-test" data-bind="testId">' + tests.map(function (t) { return '<option value="' + t.id + '"' + (S.testId === t.id ? ' selected' : '') + '>' + e(t.label) + '</option>'; }).join('')
					+ '<option value=""' + (!S.testId ? ' selected' : '') + '>Not sure yet</option></select>', 'en-test'));
			}
			if (kind === 'math') {
				h.push('<div class="en-row">' + field('Course', '<select id="en-course" data-bind="course"><option value="">Choose a course</option>' + C.COURSES.map(function (c) { return '<option' + (S.course === c ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select>', 'en-course')
					+ field('Main goal', '<select id="en-need" data-bind="need"><option value="keepup"' + (S.need === 'keepup' ? ' selected' : '') + '>Keep up and get ahead</option><option value="catchup"' + (S.need === 'catchup' ? ' selected' : '') + '>Catch up on gaps</option></select>', 'en-need') + '</div>');
			}
			if (!S.testId) {
				var lens = [1, 2, 3, 4, 5, 6].map(function (n) { return '<option value="' + n + '"' + (!S.ongoing && S.months === n ? ' selected' : '') + '>' + n + (n === 1 ? ' month' : ' months') + '</option>'; }).join('');
				if (kind === 'math') lens += '<option value="ongoing"' + (S.ongoing ? ' selected' : '') + '>Month to month</option>';
				h.push(field('How long?', '<select id="en-len" data-bind="len">' + lens + '</select>', 'en-len'));
			}
			if (kind !== 'math') {
				var sc = C.SUBJECTS[S.subject].scale;
				h.push('<div class="en-row">' + field('Most recent score <span class="en-opt-l">(optional)</span>', '<input id="en-cur" type="text" inputmode="numeric" data-bind="current" value="' + e(S.current) + '" placeholder="' + sc[0] + ' to ' + sc[1] + '">', 'en-cur')
					+ field('Goal score <span class="en-opt-l">(optional)</span>', '<input id="en-tgt" type="text" inputmode="numeric" data-bind="target" value="' + e(S.target) + '" placeholder="' + sc[0] + ' to ' + sc[1] + '">', 'en-tgt') + '</div>');
			}
			h.push('<div class="en-row">' + field('Student\'s name', '<input id="en-sname" type="text" autocomplete="off" data-bind="studentName" value="' + e(S.studentName) + '" placeholder="First and last name">', 'en-sname')
				+ field('Grade', '<select id="en-grade" data-bind="grade"><option value="">Choose</option>' + ['6', '7', '8', '9', '10', '11', '12', 'Other'].map(function (g) { return '<option' + (S.grade === g ? ' selected' : '') + '>' + g + '</option>'; }).join('') + '</select>', 'en-grade') + '</div>');
		}
		h.push(nav(null, 'Continue', !S.subject));
		return h.join('');
	}
	function valid1() {
		if (!S.subject) return 'Please choose a subject.';
		if (S.subject === 'math' && !S.course) return 'Please choose a course.';
		if (!S.studentName.trim()) return 'Please enter your student\'s name.';
		if (!S.grade) return 'Please choose a grade.';
		var sc = S.subject !== 'math' && C.SUBJECTS[S.subject].scale;
		if (sc && S.current && (+S.current < sc[0] || +S.current > sc[1])) return 'Scores for this test run from ' + sc[0] + ' to ' + sc[1] + '.';
		if (sc && S.target && (+S.target < sc[0] || +S.target > sc[1])) return 'Scores for this test run from ' + sc[0] + ' to ' + sc[1] + '.';
		return '';
	}

	/* step 2: classes per week */
	function step2() {
		if (!S.startDate) S.startDate = cfg.minStartDate;
		var rec = recommendation(), pw = S.perWeek || rec.perWeek;
		var h = ['<h2 class="en-h">How many classes a week?</h2><p class="en-sub">Each class is one hour, one-on-one over Google Meet.</p>'];
		h.push('<div class="en-rec"><span class="en-lbl">My recommendation</span><p><strong>' + rec.perWeek + (rec.perWeek === 1 ? ' class' : ' classes') + ' a week.</strong> ' + e(rec.reason) + '</p></div>');
		h.push('<div class="en-cards c3" role="radiogroup" aria-label="Classes per week">' + [1, 2, 3].map(function (n) {
			return opt('data-perweek="' + n + '" role="radio" aria-checked="' + (pw === n ? 'true' : 'false') + '"',
				(rec.perWeek === n ? '<span class="en-badge">Recommended</span>' : '') + '<span class="t1">' + C.TIERS[n] + '</span><span class="t2">' + n + (n === 1 ? ' class' : ' classes') + ' a week</span><span class="t3">$' + C.RATES[n] + '/hr</span><span class="t2">' + C.money(C.monthlyFee(n)) + ' a month</span>', pw === n);
		}).join('') + '</div>');
		h.push('<p class="en-note">Paying upfront saves $5 an hour on plans over 8 hours. You\'ll see your exact dates and price after we find your times.</p>');
		h.push(nav('Back', 'Continue'));
		return h.join('');
	}

	/* step 3: available times (grid in the family's time zone) */
	var DAYS_ORDER = [1, 2, 3, 4, 5, 6, 0];
	function gridInfo() {
		// which hours (family time) overlap the tutor's teaching hours
		var enabled = {}, minH = 24, maxH = 0;
		DAYS_ORDER.forEach(function (fd) {
			var date = C.firstOnOrAfter(S.startDate, fd);
			for (var hr = 6; hr < 23; hr++) {
				var ms = C.zonedToMs(date, hr * 60, S.familyTz), p = C.tzParts(ms, C.TUTOR_TZ), t = p.h * 60 + p.mi;
				var on = (cfg.windows[p.dow] || []).some(function (w) { return w[1] - w[0] >= 60 && Math.min(w[1], t + 60) - Math.max(w[0], t) >= 30; });
				if (on) { enabled[fd + '-' + hr] = true; minH = Math.min(minH, hr); maxH = Math.max(maxH, hr); }
			}
		});
		return { enabled: enabled, minH: Math.max(minH, 7), maxH: Math.min(maxH, 21) };
	}
	function step3() {
		var g = gridInfo(), h = ['<h2 class="en-h">When can ' + e(S.studentName.split(' ')[0] || 'your student') + ' meet?</h2>'
			+ '<p class="en-sub">Tap every hour that works. Tap again to mark a top choice (★). The more times you mark, the better the schedule I can find.</p>'];
		var tzs = US_TZ.slice();
		if (!tzs.some(function (x) { return x[0] === S.familyTz; })) tzs.push([S.familyTz, S.familyTz.replace(/_/g, ' ')]);
		h.push('<div class="en-row">' + field('Your time zone', '<select id="en-tz" data-bind="familyTz">' + tzs.map(function (x) { return '<option value="' + x[0] + '"' + (S.familyTz === x[0] ? ' selected' : '') + '>' + e(x[1]) + (x[0].indexOf('/') > 0 && x[1].indexOf('/') < 0 ? ' time' : '') + '</option>'; }).join('') + '</select>', 'en-tz')
			+ field('Earliest start date', '<input id="en-start" type="date" data-bind="startDate" min="' + cfg.minStartDate + '"' + (S.testId ? ' max="' + C.addDays(C.test(S.testId).date, -7) + '"' : '') + ' value="' + e(S.startDate) + '">', 'en-start') + '</div>');
		h.push('<div class="en-quick"><button type="button" class="en-chip" data-fill="aft">Weekday afternoons</button><button type="button" class="en-chip" data-fill="eve">Weekday evenings</button><button type="button" class="en-chip" data-fill="wkd">Weekends</button><button type="button" class="en-chip" data-fill="clear">Clear</button></div>');
		var grid = ['<div class="en-grid" role="grid" aria-label="Weekly availability"><span></span>'];
		DAYS_ORDER.forEach(function (d) { grid.push('<span class="hd">' + C.DOW3[d] + '</span>'); });
		for (var hr = g.minH; hr <= g.maxH; hr++) {
			grid.push('<span class="hr">' + (hr % 12 || 12) + (hr < 12 ? 'a' : 'p') + '</span>');
			DAYS_ORDER.forEach(function (d) {
				var key = d + '-' + hr, v = S.avail[key] || 0, on = g.enabled[key];
				var label = C.DOW[d] + ' ' + C.clock(hr * 60) + (on ? (v === 2 ? ', top choice' : v ? ', works' : ', not marked') : ', not available');
				grid.push('<button type="button" class="en-cell' + (v === 2 ? ' best' : v ? ' ok' : '') + '" data-cell="' + key + '"' + (on ? '' : ' disabled') + ' aria-label="' + label + '" aria-pressed="' + (v ? 'true' : 'false') + '"></button>');
			});
		}
		grid.push('</div>');
		h.push(grid.join(''));
		var days = {}, hours = 0;
		Object.keys(S.avail).forEach(function (k) { if (S.avail[k] && g.enabled[k]) { days[k.split('-')[0]] = 1; hours++; } });
		var nd = Object.keys(days).length, need = S.perWeek;
		h.push('<p class="en-legend"><span class="sw ok"></span>Works <span class="sw best"></span>Top choice <span class="sw off"></span>I\'m not teaching then</p>');
		h.push('<p class="en-count">' + hours + (hours === 1 ? ' hour' : ' hours') + ' marked on ' + nd + (nd === 1 ? ' day' : ' days') + '. ' + (nd < need ? 'Mark times on at least ' + need + ' different days.' : 'Looks good.') + '</p>');
		h.push(nav('Back', 'Find my schedule', nd < need));
		return h.join('');
	}
	function quickFill(kind) {
		var g = gridInfo();
		if (kind === 'clear') { S.avail = {}; return; }
		Object.keys(g.enabled).forEach(function (k) {
			var d = +k.split('-')[0], hr = +k.split('-')[1], wk = d >= 1 && d <= 5;
			if ((kind === 'aft' && wk && hr >= 15 && hr < 18) || (kind === 'eve' && wk && hr >= 18 && hr < 21) || (kind === 'wkd' && !wk && hr >= 9 && hr < 17)) S.avail[k] = S.avail[k] || 1;
		});
	}

	/* step 4: the schedule found by the back office */
	function step4() {
		if (busy) return '<h2 class="en-h">Finding the best times…</h2><p class="en-sub">Checking your times against my calendar and lining up classes so they\'re spread across the week.</p><div class="en-spin" aria-hidden="true"></div>';
		var opts = S.options || [];
		if (!opts.length) return '<h2 class="en-h">No matching times yet</h2><p class="en-sub">I couldn\'t find ' + S.perWeek + ' weekly ' + (S.perWeek === 1 ? 'time' : 'times') + ' that fit both our schedules. Try marking more hours or days, choosing fewer classes a week, or a later start date.</p><p class="en-sub">Or <a href="../#book">book a free consultation</a> and we\'ll sort it out together.</p>' + nav('Change my times', 'Try again');
		var h = ['<h2 class="en-h">Your weekly schedule</h2><p class="en-sub">I picked these from your times, my calendar, and what works best for learning: classes spread across the week, at the same time each day where possible.</p>'];
		opts.forEach(function (o, i) {
			var p = C.buildPlan({ subject: S.subject, testId: S.testId || null, months: S.months, ongoing: S.ongoing, slots: o.slots, startDate: S.startDate, nowMs: S.planNowMs });
			h.push('<button type="button" class="en-sched' + (S.optionIdx === i ? ' on' : '') + '" data-option="' + i + '" aria-pressed="' + (S.optionIdx === i ? 'true' : 'false') + '">'
				+ '<span class="en-tag' + (i ? ' alt' : '') + '">' + (i ? 'Also works' : 'Best fit') + '</span>'
				+ '<span class="when">' + e(C.scheduleText(o.slots, S.startDate, S.familyTz)) + '</span>'
				+ '<span class="meta">First class ' + e(C.sessionLabel(p.sessions[0].ms, S.familyTz)) + '<br>' + e(planSummary(p)) + '</span></button>');
		});
		var p = chosenPlan();
		if (S.payment === 'upfront' && !p.upfront) S.payment = 'monthly';
		h.push('<span class="en-lbl en-gap">How would you like to pay?</span><div class="en-cards c2" role="radiogroup" aria-label="Payment">'
			+ opt('data-pay="monthly" role="radio" aria-checked="' + (S.payment === 'monthly') + '"', '<span class="t1">' + (p.monthly.mode === 'payment' ? 'Pay as you go' : 'Pay monthly') + '</span><span class="t2">' + e(monthlyText(p)) + '</span>', S.payment === 'monthly')
			+ (p.upfront
				? opt('data-pay="upfront" role="radio" aria-checked="' + (S.payment === 'upfront') + '"', '<span class="t1">Pay upfront</span><span class="t2">' + C.money(p.upfront.total) + ' once, about $' + p.upfront.perHour + '/hr' + (p.upfront.saves ? '. Save ' + C.money(p.upfront.saves) : '') + '</span>', S.payment === 'upfront')
				: opt('data-pay="upfront" disabled', '<span class="t1">Pay upfront</span><span class="t2">Available for plans over 8 hours</span>', false))
			+ '</div>');
		h.push('<details class="en-dates"><summary>See all ' + p.sessions.length + ' class dates</summary><ul>' + p.sessions.map(function (s) { return '<li>' + e(C.sessionLabel(s.ms, S.familyTz)) + '</li>'; }).join('') + '</ul>'
			+ (p.kind === 'ongoing' ? '<p class="en-note">Shown: the first month. Classes continue at the same times each month.</p>' : '') + '</details>');
		h.push(nav('Change my times', 'Continue'));
		return h.join('');
	}
	function findOptions() {
		busy = true; S.options = null; render();
		api(payload({ action: 'options' })).then(function (r) {
			busy = false;
			if (!r.ok) { err = r.error || 'Something went wrong.'; S.step = 3; render(); return; }
			S.options = r.options; S.optionIdx = 0; S.planNowMs = r.nowMs; S.agreementOverride = '';
			render();
			track('enroll_options', { count: r.options.length });
		}).catch(function () { busy = false; err = 'Couldn\'t reach the scheduler. Check your connection and try again.'; S.step = 3; render(); });
	}

	/* step 5: agreement + payment */
	function agreementData() {
		var p = chosenPlan();
		return { parentName: S.parentName.trim(), parentEmail: S.parentEmail.trim().toLowerCase(), parentPhone: S.parentPhone.trim(), studentName: S.studentName.trim(), grade: S.grade,
			subjectLabel: C.subjectLabel({ subject: S.subject, course: S.course }), plan: p, payment: S.payment, familyTz: S.familyTz,
			signedName: S.signedName.trim(), signedDate: C.localDate(S.planNowMs, S.familyTz), shareResults: S.shareResults };
	}
	function step5() {
		var p = chosenPlan(), due = dueToday(p);
		var h = ['<h2 class="en-h">Sign the agreement</h2><p class="en-sub">A parent or guardian signs the tutoring agreement, then pays securely through Stripe. I never see your card details.</p>'];
		h.push('<div class="en-row">' + field('Parent or guardian name', '<input id="en-pname" type="text" autocomplete="name" data-bind="parentName" value="' + e(S.parentName) + '">', 'en-pname')
			+ field('Parent email', '<input id="en-pemail" type="email" autocomplete="email" data-bind="parentEmail" value="' + e(S.parentEmail) + '">', 'en-pemail') + '</div>');
		h.push('<div class="en-row">' + field('Parent phone <span class="en-opt-l">(optional)</span>', '<input id="en-pphone" type="tel" autocomplete="tel" data-bind="parentPhone" value="' + e(S.parentPhone) + '">', 'en-pphone')
			+ field('Student email <span class="en-opt-l">(optional, for class invites)</span>', '<input id="en-semail" type="email" data-bind="studentEmail" value="' + e(S.studentEmail) + '">', 'en-semail') + '</div>');
		h.push(field('Anything I should know? <span class="en-opt-l">(optional)</span>', '<textarea id="en-notes" rows="2" data-bind="notes">' + e(S.notes) + '</textarea>', 'en-notes'));
		h.push('<span class="en-lbl">Tutoring Services Agreement</span><div class="en-agree" id="en-agree" tabindex="0">' + (S.agreementOverride || C.agreementHtml(agreementData())) + '</div>');
		h.push(field('Type your full name to sign', '<input id="en-sign" class="en-sig" type="text" autocomplete="off" data-bind="signedName" value="' + e(S.signedName) + '" placeholder="' + e(S.parentName || 'Full name') + '">', 'en-sign'));
		h.push('<label class="en-check"><input type="checkbox" data-check="isGuardian"' + (S.isGuardian ? ' checked' : '') + '><span>I\'m the student\'s parent or legal guardian.</span></label>');
		h.push('<label class="en-check"><input type="checkbox" data-check="agreeTerms"' + (S.agreeTerms ? ' checked' : '') + '><span>I\'ve read the Tutoring Services Agreement above and agree to it, including the payment terms.</span></label>');
		h.push('<label class="en-check"><input type="checkbox" data-check="shareResults"' + (S.shareResults ? ' checked' : '') + '><span>Optional: Lakshya may share my student\'s results publicly, for example on his website.</span></label>');
		h.push('<div class="en-due"><strong>' + e(C.scheduleText(p.slots, S.startDate, S.familyTz)) + '</strong><br>' + e(due.text) + '</div>');
		h.push(nav('Back', busy ? 'Opening secure checkout…' : 'Continue to secure payment', busy));
		return h.join('');
	}
	function valid5() {
		if (!S.parentName.trim()) return 'Please enter the parent or guardian\'s name.';
		if (!C.isEmail(S.parentEmail.trim())) return 'Please enter a valid parent email address.';
		if (S.studentEmail.trim() && !C.isEmail(S.studentEmail.trim())) return 'Please check the student email address.';
		if (!S.signedName.trim()) return 'Please type your full name to sign.';
		var n = function (x) { return x.toLowerCase().replace(/[^a-z\u00c0-\u024f]+/g, ' ').trim(); };
		if (n(S.signedName) !== n(S.parentName)) return 'Please type your name exactly as entered above to sign.';
		if (!S.isGuardian) return 'Only a parent or legal guardian can sign the agreement.';
		if (!S.agreeTerms) return 'Please check the box to agree to the tutoring agreement.';
		return '';
	}
	function checkout() {
		var html = S.agreementOverride || C.agreementHtml(agreementData());
		busy = true; render();
		var p = chosenPlan(), due = dueToday(p);
		track('begin_checkout', { currency: 'USD', value: due.now || p.monthly.fee, items: [{ item_name: C.subjectLabel({ subject: S.subject, course: S.course }), quantity: p.hours }] });
		api(payload({ action: 'checkout', slots: chosen().slots, payment: S.payment, planNowMs: S.planNowMs, parentName: S.parentName, parentEmail: S.parentEmail, parentPhone: S.parentPhone,
			studentEmail: S.studentEmail, notes: S.notes, signedName: S.signedName, isGuardian: S.isGuardian, agreeTerms: S.agreeTerms, shareResults: S.shareResults, agreementHash: C.hash(html) }))
			.then(function (r) {
				if (r.ok && r.url) { S.bookingId = r.bookingId; S.lastDue = due.now || p.monthly.fee; save(); window.location.href = r.url; return; }
				busy = false;
				if (r.code === 'AGREEMENT_CHANGED') { S.agreementOverride = r.agreementHtml; S.agreeTerms = false; err = r.error; render(); return; }
				if (r.code === 'TAKEN' || r.code === 'STALE') { err = r.error; S.step = 4; findOptions(); return; }
				err = (r.error || 'Something went wrong.') + (r.debug ? ' (Test mode detail: ' + r.debug + ')' : ''); render();
			}).catch(function () { busy = false; err = 'Couldn\'t reach the server. Check your connection and try again.'; render(); });
	}

	/* -------------------------------------------------------------- events */
	root.addEventListener('click', function (ev) {
		var t = ev.target.closest('button');
		if (!t || t.disabled || busy) return;
		if (t.hasAttribute('data-subject')) {
			var sub = t.getAttribute('data-subject');
			if (S.subject !== sub) { S.subject = sub; S.current = S.target = ''; S.perWeek = 0; var tests = C.upcomingTests(sub === 'math' || sub === 'psat' ? 'none' : sub, today()); S.testId = tests.length ? tests[0].id : ''; S.ongoing = false; }
			render(); return;
		}
		if (t.hasAttribute('data-perweek')) { S.perWeek = +t.getAttribute('data-perweek'); S.options = null; render(); return; }
		if (t.hasAttribute('data-cell')) {
			var k = t.getAttribute('data-cell'), v = S.avail[k] || 0;
			v = (v + 1) % 3; if (v) S.avail[k] = v; else delete S.avail[k];
			S.options = null; render();
			var again = root.querySelector('[data-cell="' + k + '"]'); if (again) again.focus();
			return;
		}
		if (t.hasAttribute('data-fill')) { quickFill(t.getAttribute('data-fill')); S.options = null; render(); return; }
		if (t.hasAttribute('data-option')) { S.optionIdx = +t.getAttribute('data-option'); S.agreementOverride = ''; render(); return; }
		if (t.hasAttribute('data-pay')) { S.payment = t.getAttribute('data-pay'); S.agreementOverride = ''; render(); return; }
		var act = t.getAttribute('data-act');
		if (act === 'back') { go(S.step - 1); return; }
		if (act === 'next') {
			if (S.step === 1) { err = valid1(); if (err) { render(); return; } if (!S.perWeek) S.perWeek = 0; go(2); return; }
			if (S.step === 2) { if (!S.perWeek) S.perWeek = recommendation().perWeek; go(3); return; }
			if (S.step === 3) { go(4); findOptions(); return; }
			if (S.step === 4) { if (!S.options || !S.options.length) { findOptions(); return; } go(5); return; }
			if (S.step === 5) { err = valid5(); if (err) { render(); return; } checkout(); return; }
		}
	});
	root.addEventListener('change', function (ev) {
		var t = ev.target;
		if (t.hasAttribute('data-check')) { S[t.getAttribute('data-check')] = t.checked; if (t.getAttribute('data-check') === 'shareResults') refreshAgreement(); return; }
		var b = t.getAttribute('data-bind');
		if (!b) return;
		if (b === 'len') { S.ongoing = t.value === 'ongoing'; S.months = S.ongoing ? 3 : +t.value; }
		else S[b] = t.value;
		if (b === 'testId' || b === 'familyTz' || b === 'startDate') { S.options = null; if (b === 'startDate' && (!t.value || t.value < cfg.minStartDate)) S.startDate = cfg.minStartDate; }
		if (b === 'familyTz') S.avail = {};
		if (['testId', 'len', 'familyTz', 'startDate', 'need'].indexOf(b) >= 0) render();
	});
	root.addEventListener('input', function (ev) {
		var t = ev.target, b = t.getAttribute('data-bind');
		if (!b || t.tagName === 'SELECT' || t.type === 'date') return;
		S[b] = t.value; save();
		if (S.step === 5 && ['parentName', 'parentEmail', 'parentPhone', 'signedName'].indexOf(b) >= 0) refreshAgreement();
	});
	function refreshAgreement() {
		if (S.step !== 5) return;
		S.agreementOverride = '';
		var box = document.getElementById('en-agree'), scroll = box ? box.scrollTop : 0;
		if (box) { box.innerHTML = C.agreementHtml(agreementData()); box.scrollTop = scroll; }
		var due = root.querySelector('.en-due');
		if (due) { var p = chosenPlan(); due.innerHTML = '<strong>' + e(C.scheduleText(p.slots, S.startDate, S.familyTz)) + '</strong><br>' + e(dueToday(p).text); }
		save();
	}

	/* -------------------------------------------------------------- return from Stripe */
	function confirmView(sessionId) {
		root.innerHTML = '<h2 class="en-h">Finishing your enrollment…</h2><p class="en-sub">Booking your classes and sending the calendar invites. This takes a few seconds.</p><div class="en-spin" aria-hidden="true"></div>';
		api(null, 'action=confirm&session_id=' + encodeURIComponent(sessionId)).then(function (r) {
			if (!r.ok) {
				root.innerHTML = '<h2 class="en-h">Almost there</h2><p class="en-sub">' + e(r.error || 'Something went wrong.') + '</p><div class="en-nav"><span></span><button type="button" class="en-btn" id="en-retry">Check again</button></div>';
				document.getElementById('en-retry').onclick = function () { confirmView(sessionId); };
				return;
			}
			var b = r.booking, first = (b.studentName || '').split(' ')[0];
			var prep = b.subject === 'math' ? 'Send me the current unit, the textbook if there is one, and any upcoming test dates.'
				: 'Before the first class, have ' + e(first) + ' take a full-length practice test' + (b.subject === 'act' ? ' (an official ACT practice test)' : ' in the Bluebook app') + ' and send me the score report.';
			root.innerHTML = '<h2 class="en-h">You\'re enrolled!</h2>'
				+ '<p class="en-sub">Thank you. ' + e(first) + '\'s classes are booked' + (b.status === 'NEEDS_ATTENTION' ? ', and I\'ll follow up personally to finish a couple of details' : '') + '.</p>'
				+ '<div class="en-due"><strong>' + e(b.schedule) + '</strong><br>First class: ' + e(b.firstClass) + '<br>Plan: ' + e(b.priceText)
				+ (b.meetLink ? '<br>Google Meet: <a href="' + e(b.meetLink) + '">' + e(b.meetLink.replace('https://', '')) + '</a> (same link every week)' : '') + '</div>'
				+ '<h3 class="en-h3">What happens next</h3><div class="list"><ul>'
				+ '<li><span>Calendar invites and your signed agreement were emailed to <strong>' + e(b.parentEmail) + '</strong>.' + (b.monthly ? ' Each new month\'s invites arrive a few days before it starts.' : '') + '</span></li>'
				+ '<li><span>' + prep + '</span></li>'
				+ '<li><span>To cancel or move a class, email me at least 24 hours before it starts.</span></li></ul></div>'
				+ '<p class="en-sub en-gap">Questions? Email <a href="mailto:lakshya@lakshyachauhantutoring.com">lakshya@lakshyachauhantutoring.com</a>.</p>';
			var done = 'lc_enrolled_' + sessionId;
			try { if (!sessionStorage.getItem(done)) { sessionStorage.setItem(done, '1'); track('purchase', { transaction_id: sessionId, currency: 'USD', value: (S && S.lastDue) || 0 }); } sessionStorage.removeItem(KEY); } catch (x) { }
		}).catch(function () {
			root.innerHTML = '<h2 class="en-h">Almost there</h2><p class="en-sub">Your payment went through, but this page couldn\'t confirm the booking. It will finish on its own within 15 minutes and you\'ll get an email. Questions? Email lakshya@lakshyachauhantutoring.com.</p>';
		});
	}
	function canceledView(id) {
		if (/^E[a-f0-9]{18}$/.test(id)) api({ action: 'release', bookingId: id }).catch(function () { });
		S.agreeTerms = false; save();
		err = '';
		root.innerHTML = '<h2 class="en-h">Payment canceled</h2><p class="en-sub">Nothing was charged, and the times you picked were released.</p><div class="en-nav"><a class="en-btn sec" href="../">Back to home</a><button type="button" class="en-btn" id="en-resume">Pick up where I left off</button></div>';
		document.getElementById('en-resume').onclick = function () { history.replaceState(null, '', location.pathname); start(true); };
	}

	/* -------------------------------------------------------------- start */
	function prefill() {
		var q = new URLSearchParams(location.search);
		if (q.get('subject') && C.SUBJECTS[q.get('subject')] && S.step === 1 && !S.subject) {
			S.subject = q.get('subject');
			var tests = C.upcomingTests(S.subject === 'math' || S.subject === 'psat' ? 'none' : S.subject, today());
			S.testId = q.get('test') && C.test(q.get('test')) ? q.get('test') : (tests.length ? tests[0].id : '');
			if (q.get('months')) S.months = Math.min(6, Math.max(1, +q.get('months') || 3));
			if (q.get('perWeek')) S.perWeek = Math.min(3, Math.max(1, +q.get('perWeek') || 0));
			if (q.get('pay') === 'upfront') S.payment = 'upfront';
		}
	}
	function start(resume) {
		root.innerHTML = '<div class="en-spin" aria-hidden="true"></div>';
		api(null, 'action=config').then(function (r) {
			if (!r.ok) throw new Error(r.error);
			cfg = r;
			C.SKIP_DATES = r.skipDates || [];
			if (!resume) prefill();
			if (S.startDate && S.startDate < cfg.minStartDate) { S.startDate = cfg.minStartDate; S.options = null; }
			if (S.step >= 4 && !S.options) S.step = 3;
			if (S.step === 5 && S.planNowMs && Date.now() - S.planNowMs > 2 * 3600000) { S.step = 4; render(); findOptions(); return; }
			render();
		}).catch(function () {
			root.innerHTML = '<p class="en-sub">Online enrollment isn\'t available right now. Please <a href="../#book">book a free consultation</a> or email <a href="mailto:lakshya@lakshyachauhantutoring.com">lakshya@lakshyachauhantutoring.com</a>.</p>';
		});
	}
	var q = new URLSearchParams(location.search);
	if (q.get('session_id')) confirmView(q.get('session_id'));
	else if (q.get('canceled')) canceledView(q.get('canceled'));
	else start(false);
})();
