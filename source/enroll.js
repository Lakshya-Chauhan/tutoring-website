/* Lakshya Chauhan Tutoring: online enrollment.
   Steps: student, hours per week, available times, best schedule (planned by the back office around
   Lakshya's calendar first, then the family's times),
   agreement + Stripe payment, then confirmation. Uses Core (core.js) for prices and the agreement. */
(function () {
	'use strict';
	var root = document.getElementById('enroll');
	if (!root || !window.Core) return;
	var C = window.Core, API = root.getAttribute('data-api') || '', KEY = 'lc_enroll_v2';
	var STEPS = ['Student', 'Plan', 'Times', 'Schedule', 'Sign & pay'];
	var cfg = null, busy = false, err = '';

	var US_TZ = [['America/New_York', 'Eastern'], ['America/Chicago', 'Central'], ['America/Denver', 'Mountain'], ['America/Phoenix', 'Arizona'], ['America/Los_Angeles', 'Pacific'], ['America/Anchorage', 'Alaska'], ['Pacific/Honolulu', 'Hawaii']];
	function guessTz() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York'; } catch (e) { return 'America/New_York'; } }
	var S = load() || fresh();
	function fresh() {
		return { step: 1, subject: null, testId: '', months: 3, ongoing: false, course: '', need: 'keepup', grade: '', current: '', target: '', studentName: '',
			hours: 0, startDate: '', familyTz: guessTz(), avail: {}, options: null, optionIdx: 0, payment: 'monthly', planNowMs: 0,
			parentName: '', parentEmail: '', parentPhone: '', studentEmail: '', notes: '', signedName: '', isGuardian: false, agreeTerms: false, shareResults: false, agreementOverride: '' };
	}
	function save() { try { sessionStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { } }
	function load() { try { var x = JSON.parse(sessionStorage.getItem(KEY) || 'null'); return x && x.step ? x : null; } catch (e) { return null; } }
	function track(name, params) {
		params = params || {};
		if (S && S.subject && !params.subject) params.subject = S.subject;
		if (window.LCTrack) window.LCTrack(name, params); else if (typeof gtag === 'function') gtag('event', name, params);
	}
	function items(p, payment) {
		return [{ item_id: (S.subject || 'tutoring') + '-' + p.hoursPerWeek + 'h', item_name: C.subjectLabel({ subject: S.subject, course: S.course }), item_category: p.kind, item_variant: payment, price: C.planValue(p, payment), quantity: 1 }];
	}
	var e = C.esc;

	/* -------------------------------------------------------------- API */
	function api(body, query) {
		var opts = body ? { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) } : {};
		return fetch(API + (query ? (API.indexOf('?') < 0 ? '?' : '&') + query : ''), opts).then(function (r) { return r.json(); });
	}
	function payload(extra) {
		var b = { subject: S.subject, testId: S.testId || null, months: S.months, ongoing: S.ongoing, course: S.course, need: S.need, grade: S.grade,
			current: S.current, target: S.target, studentName: S.studentName, hoursPerWeek: S.hours, startDate: S.startDate, familyTz: S.familyTz, avail: S.avail };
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
		return planOf(o);
	}
	function planOf(o) {
		return C.planFromSessions({ subject: S.subject, testId: S.testId || null, months: S.months, ongoing: S.ongoing, hoursPerWeek: S.hours, startDate: S.startDate, nowMs: S.planNowMs }, o.template, o.sessions);
	}
	function lengthsText(tpl) {
		var lens = tpl.map(function (x) { return x.dur; });
		if (lens.every(function (x) { return x === lens[0]; })) return lens.length + (lens.length === 1 ? ' session' : ' sessions') + ' of ' + C.hoursText(lens[0] / 60);
		return lens.length + ' sessions (' + lens.map(function (x) { return C.hoursText(x / 60); }).join(' and ') + ')';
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
		if (p.kind === 'test') return C.hoursText(p.hours) + ', ' + C.shortDate(p.firstDate) + ' to ' + C.shortDate(p.lastDate) + ' (test day ' + C.monthDay(p.testDate) + ')';
		if (p.kind === 'months') return C.hoursText(p.hours) + ' over ' + p.periods + (p.periods === 1 ? ' month' : ' months') + ', starting ' + C.shortDate(p.firstDate);
		return (4 * p.hoursPerWeek) + ' hours a month, starting ' + C.shortDate(p.firstDate) + ', month to month';
	}
	function laterCharges(p) {
		var m = p.monthly;
		if (p.kind === 'ongoing') return C.money(m.fee) + ' the day before each new month';
		return m.months.slice(1).map(function (x) {
			return C.money(x.amount) + ' on ' + C.monthDay(x.chargeDate) + (x.full ? '' : ' (' + C.hoursText(x.hours) + (p.kind === 'test' ? ' before test day)' : ')'));
		}).join(', ');
	}
	function monthlyText(p) {
		var m = p.monthly;
		if (!m.recurring) return C.money(m.total) + ' today for all ' + C.hoursText(p.hours);
		return C.money(m.dueNow) + ' today for month 1, then ' + laterCharges(p) + (m.total ? '. Total ' + C.money(m.total) : '. Cancel with 14 days\' notice');
	}
	// Pay option cards: a big headline price like the price calculator, with the details underneath.
	function priceBlock(big, per, lines, save) {
		return '<span class="en-big">' + big + (per ? '<span class="per">' + per + '</span>' : '') + '</span>'
			+ lines.map(function (l) { return '<span class="en-ln">' + l + '</span>'; }).join('')
			+ (save ? '<span class="en-sp"></span><span class="en-tot en-save">' + save + '</span>' : '');
	}
	function monthlyCard(p) {
		var m = p.monthly, before = p.kind === 'test' ? ' before test day' : '';
		if (!m.recurring) return priceBlock(C.money(m.total), '', ['for all ' + C.hoursText(p.hours) + before]);
		// group back-to-back months that cost the same: e.g. $640 for 2 months, then $160 for month 3
		var runs = [];
		m.months.forEach(function (x, k) {
			var r = runs[runs.length - 1];
			if (r && r.amount === x.amount) r.n++;
			else runs.push({ amount: x.amount, first: k + 1, n: 1, hours: x.hours, full: x.full });
		});
		var head = runs.filter(function (r) { return r.amount === m.fee; })[0] || runs[0];
		function span(r) { return r.n === 1 ? 'month ' + r.first : 'months ' + r.first + '–' + (r.first + r.n - 1); }
		var lines = [];
		if (p.kind === 'ongoing') {
			lines.push('month to month');
			if (runs[0] !== head) lines.push('first month ' + C.money(runs[0].amount));
			return priceBlock(C.money(head.amount), '/mo', lines);
		}
		lines.push(head.first === 1 ? 'for ' + head.n + (head.n === 1 ? ' month' : ' months') : 'for ' + span(head));
		runs.forEach(function (r) {
			if (r === head) return;
			lines.push((r.first > head.first ? 'then ' : 'plus ') + C.money(r.amount) + (r.n === 1 ? ' for ' : '/mo for ') + span(r));
		});
		return priceBlock(C.money(head.amount), '/mo', lines);
	}
	function upfrontCard(p) {
		return priceBlock(C.money(p.upfront.total), '', ['once'], 'You save ' + C.money(p.upfront.saves));
	}
	function dueToday(p) {
		var m = p.monthly, first = m.months[0];
		if (S.payment === 'upfront') return { now: p.upfront.total, text: C.money(p.upfront.total) + ' today, paid in full for all ' + C.hoursText(p.hours) + '.' };
		if (!m.recurring) return { now: m.total, text: C.money(m.total) + ' today for all ' + C.hoursText(p.hours) + (p.testDate ? ' before test day' : '') + '.' };
		var text = C.money(m.dueNow) + ' today for month 1 (' + C.hoursText(first.hours) + ', ' + C.monthDay(first.start) + ' to ' + C.monthDay(first.end) + '). Then ' + laterCharges(p) + ', charged automatically.';
		if (p.kind === 'test') text += ' Charges stop at test day. Total: ' + C.money(m.total) + '.';
		else if (p.kind === 'months') text += ' Total: ' + C.money(m.total) + ' over ' + p.periods + ' months.';
		else text += ' Month to month; cancel with 14 days\' notice.';
		return { now: m.dueNow, text: text };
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
		if (!started) { started = true; track('enroll_start', { entry: location.search ? 'link_with_plan' : 'direct' }); }
		if (err) h.push('<p class="en-err" role="alert">' + e(err) + '</p>');
		root.innerHTML = h.join('');
		root.setAttribute('aria-busy', busy ? 'true' : 'false');
	}
	var started = false;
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

	/* step 2: hours per week */
	function step2() {
		if (!S.startDate) S.startDate = cfg.minStartDate;
		var rec = recommendation(), hw = S.hours || rec.hoursPerWeek;
		var h = ['<h2 class="en-h">How many hours a week?</h2><p class="en-sub">One-on-one over Google Meet. Sessions run 1 to 2 hours, and I\'ll split your weekly hours into sessions that fit both our schedules.</p>'];
		h.push('<div class="en-rec"><span class="en-lbl">My recommendation</span><p><strong>' + C.hoursText(rec.hoursPerWeek) + ' a week.</strong> ' + e(rec.reason) + '</p></div>');
		h.push('<div class="en-cards c3" role="radiogroup" aria-label="Hours per week">' + [1, 2, 3].map(function (n) {
			var split = n === 1 ? 'One 1-hour session' : n === 2 ? 'Two 1-hour sessions or one 2-hour' : 'Two 90-minute sessions, or three shorter';
			return opt('data-hours="' + n + '" role="radio" aria-checked="' + (hw === n ? 'true' : 'false') + '"',
				(rec.hoursPerWeek === n ? '<span class="en-badge">Recommended</span>' : '') + '<span class="t1">' + C.TIERS[n] + '</span><span class="t2">' + C.hoursText(n) + ' a week</span><span class="t3">$' + C.RATES[n] + '/hr</span><span class="t2">' + C.money(C.monthlyFee(n)) + ' a month</span><span class="t2 en-split">' + split + '</span>', hw === n);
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
			+ '<p class="en-sub">Tap every hour that works. Tap again to mark a top choice (★). Mark more than you need: when my calendar is busy one week, I move that session to another time you marked.</p>'];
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
		var nd = Object.keys(days).length, needDays = S.hours === 3 ? 2 : 1, ready = nd >= needDays && hours >= S.hours;
		h.push('<p class="en-legend"><span class="sw ok"></span>Works <span class="sw best"></span>Top choice <span class="sw off"></span>I\'m not teaching then</p>');
		h.push('<p class="en-count">' + hours + (hours === 1 ? ' hour' : ' hours') + ' marked on ' + nd + (nd === 1 ? ' day' : ' days') + '. '
			+ (ready ? (hours < 2 * S.hours ? 'Marking a few more times gives me room to work around my calendar.' : 'Looks good.') : 'Mark at least ' + C.hoursText(S.hours) + (needDays > 1 ? ' on ' + needDays + ' different days' : '') + '.') + '</p>');
		h.push(nav('Back', 'Find my schedule', !ready));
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
		if (busy) return '<h2 class="en-h">Finding the best times…</h2><p class="en-sub">Checking every week against my calendar first, then fitting sessions into your times.</p><div class="en-spin" aria-hidden="true"></div>';
		var opts = S.options || [];
		if (!opts.length) return '<h2 class="en-h">No matching times yet</h2><p class="en-sub">I couldn\'t fit ' + C.hoursText(S.hours) + ' a week into both our schedules. Try marking more hours or days, choosing fewer hours a week, or a later start date.</p><p class="en-sub">Or <a href="../#book">book a free consultation</a> and we\'ll sort it out together.</p>' + nav('Change my times', 'Try again');
		var h = ['<h2 class="en-h">Your weekly schedule</h2><p class="en-sub">I planned these around my calendar first, then your times, keeping sessions spread across the week at the same time each day where possible.</p>'];
		opts.forEach(function (o, i) {
			var p = planOf(o), moved = p.moved;
			h.push('<button type="button" class="en-sched' + (S.optionIdx === i ? ' on' : '') + '" data-option="' + i + '" aria-pressed="' + (S.optionIdx === i ? 'true' : 'false') + '">'
				+ '<span class="en-tag' + (i ? ' alt' : '') + '">' + (i ? 'Also works' : 'Best fit') + '</span>'
				+ '<span class="when">' + e(C.templateText(o.template, S.startDate, S.familyTz)) + '</span>'
				+ '<span class="meta">' + e(lengthsText(o.template)) + ' a week. First session ' + e(C.sessionLabel(p.sessions[0].ms, S.familyTz, p.sessions[0].dur)) + '<br>' + e(planSummary(p))
				+ (moved ? '<br>' + moved + (moved === 1 ? ' session moves' : ' sessions move') + ' to another time in its week (holidays, test day, or my calendar)' : '')
				+ (p.shortWeeks ? '<br><b>' + p.shortWeeks + (p.shortWeeks === 1 ? ' week has' : ' weeks have') + ' fewer than ' + C.hoursText(S.hours) + '</b> because none of your times were free. You\'re only charged for the hours scheduled.' : '') + '</span></button>');
		});
		var p = chosenPlan();
		if (S.payment === 'upfront' && !p.upfront) S.payment = 'monthly';
		h.push('<span class="en-lbl en-gap">How would you like to pay?</span><div class="en-cards c2" role="radiogroup" aria-label="Payment">'
			+ opt('data-pay="monthly" role="radio" aria-checked="' + (S.payment === 'monthly') + '" aria-label="' + e((p.monthly.recurring ? 'Pay monthly: ' : 'Pay now: ') + monthlyText(p)) + '"', '<span class="t1">' + (p.monthly.recurring ? 'Pay monthly' : 'Pay now') + '</span>' + monthlyCard(p), S.payment === 'monthly')
			+ (p.upfront
				? opt('data-pay="upfront" role="radio" aria-checked="' + (S.payment === 'upfront') + '" aria-label="' + e('Pay upfront: ' + C.money(p.upfront.total) + ' once for all ' + C.hoursText(p.hours) + ', save ' + C.money(p.upfront.saves)) + '"', '<span class="t1">Pay upfront</span>' + upfrontCard(p), S.payment === 'upfront')
				: opt('data-pay="upfront" disabled', '<span class="t1">Pay upfront</span><span class="t2">' + (p.monthly.recurring ? 'Available for plans over 8 hours' : 'This plan is a single payment already') + '</span>', false))
			+ '</div>');
		h.push('<details class="en-dates"><summary>See all ' + p.sessions.length + ' session dates</summary><ul>' + p.sessions.map(function (x) {
			return '<li>' + e(C.sessionLabel(x.ms, S.familyTz, x.dur)) + (x.moved ? ' <span class="en-moved">moved this week</span>' : '') + '</li>';
		}).join('') + '</ul>'
			+ (p.kind === 'ongoing' ? '<p class="en-note">Shown: the first month. Each later month is planned the same way a few days before it starts.</p>'
				: p.monthly.recurring && S.payment !== 'upfront' ? '<p class="en-note">Each month\'s times are checked against my calendar again a few days before it starts. If a session clashes, it moves to another time you marked that week.</p>' : '') + '</details>');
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
			var marked = Object.keys(S.avail).length;
			track(r.options.length ? 'enroll_options' : 'enroll_no_options', { count: r.options.length, hours_per_week: S.hours, hours_marked: marked, moved: r.options.length ? r.options[0].moved : 0 });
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
			+ field('Student email <span class="en-opt-l">(optional, for session invites)</span>', '<input id="en-semail" type="email" data-bind="studentEmail" value="' + e(S.studentEmail) + '">', 'en-semail') + '</div>');
		h.push(field('Anything I should know? <span class="en-opt-l">(optional)</span>', '<textarea id="en-notes" rows="2" data-bind="notes">' + e(S.notes) + '</textarea>', 'en-notes'));
		h.push('<span class="en-lbl">Tutoring Services Agreement</span><div class="en-agree" id="en-agree" tabindex="0">' + (S.agreementOverride || C.agreementHtml(agreementData())) + '</div>');
		h.push(field('Type your full name to sign', '<input id="en-sign" class="en-sig" type="text" autocomplete="off" data-bind="signedName" value="' + e(S.signedName) + '" placeholder="' + e(S.parentName || 'Full name') + '">', 'en-sign'));
		h.push('<label class="en-check"><input type="checkbox" data-check="isGuardian"' + (S.isGuardian ? ' checked' : '') + '><span>I\'m the student\'s parent or legal guardian.</span></label>');
		h.push('<label class="en-check"><input type="checkbox" data-check="agreeTerms"' + (S.agreeTerms ? ' checked' : '') + '><span>I\'ve read the Tutoring Services Agreement above and agree to it, including the payment terms.</span></label>');
		h.push('<label class="en-check"><input type="checkbox" data-check="shareResults"' + (S.shareResults ? ' checked' : '') + '><span>Optional: Lakshya may share my student\'s results publicly, for example on his website.</span></label>');
		h.push('<div class="en-due"><strong>' + e(C.templateText(p.template, S.startDate, S.familyTz)) + '</strong> (' + e(lengthsText(p.template)) + ' a week)<br>' + e(due.text) + '</div>');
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
		var value = C.planValue(p, S.payment);
		track('begin_checkout', { currency: 'USD', value: value, payment_type: S.payment, due_today: due.now, items: items(p, S.payment) });
		var o = chosen();
		api(payload({ action: 'checkout', template: o.template, sessions: o.sessions.map(function (x) { return { ms: x.ms, dur: x.dur, moved: !!x.moved }; }), payment: S.payment, planNowMs: S.planNowMs, parentName: S.parentName, parentEmail: S.parentEmail, parentPhone: S.parentPhone,
			studentEmail: S.studentEmail, notes: S.notes, signedName: S.signedName, isGuardian: S.isGuardian, agreeTerms: S.agreeTerms, shareResults: S.shareResults, agreementHash: C.hash(html),
			attr: window.LCAttr ? window.LCAttr() : {} }))
			.then(function (r) {
				if (r.ok && r.url) { S.bookingId = r.bookingId; S.lastDue = due.now; save(); window.location.href = r.url; return; }
				busy = false;
				track('checkout_error', { code: r.code || 'ERROR' });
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
			if (S.subject !== sub) { S.subject = sub; S.current = S.target = ''; S.hours = 0; var tests = C.upcomingTests(sub === 'math' || sub === 'psat' ? 'none' : sub, today()); S.testId = tests.length ? tests[0].id : ''; S.ongoing = false; }
			render(); track('enroll_select_subject', { subject: sub }); return;
		}
		if (t.hasAttribute('data-hours')) { S.hours = +t.getAttribute('data-hours'); S.options = null; render(); track('enroll_select_hours', { hours_per_week: S.hours }); return; }
		if (t.hasAttribute('data-cell')) {
			var k = t.getAttribute('data-cell'), v = S.avail[k] || 0;
			v = (v + 1) % 3; if (v) S.avail[k] = v; else delete S.avail[k];
			S.options = null; render();
			var again = root.querySelector('[data-cell="' + k + '"]'); if (again) again.focus();
			return;
		}
		if (t.hasAttribute('data-fill')) { quickFill(t.getAttribute('data-fill')); S.options = null; render(); return; }
		if (t.hasAttribute('data-option')) { S.optionIdx = +t.getAttribute('data-option'); S.agreementOverride = ''; render(); track('enroll_select_schedule', { option: S.optionIdx + 1 }); return; }
		if (t.hasAttribute('data-pay')) { S.payment = t.getAttribute('data-pay'); S.agreementOverride = ''; render(); track('enroll_select_payment', { payment_type: S.payment }); return; }
		var act = t.getAttribute('data-act');
		if (act === 'back') { go(S.step - 1); return; }
		if (act === 'next') {
			if (S.step === 1) { err = valid1(); if (err) { render(); return; } go(2); return; }
			if (S.step === 2) { if (!S.hours) S.hours = recommendation().hoursPerWeek; go(3); return; }
			if (S.step === 3) {
				var days = {}; Object.keys(S.avail).forEach(function (k) { days[k.split('-')[0]] = 1; });
				track('enroll_availability', { hours_marked: Object.keys(S.avail).length, days_marked: Object.keys(days).length, top_choices: Object.keys(S.avail).filter(function (k) { return S.avail[k] === 2; }).length });
				go(4); findOptions(); return;
			}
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
		if (due) { var p = chosenPlan(); due.innerHTML = '<strong>' + e(C.templateText(p.template, S.startDate, S.familyTz)) + '</strong> (' + e(lengthsText(p.template)) + ' a week)<br>' + e(dueToday(p).text); }
		save();
	}

	/* -------------------------------------------------------------- return from Stripe */
	function confirmView(sessionId) {
		root.innerHTML = '<h2 class="en-h">Finishing your enrollment…</h2><p class="en-sub">Booking your sessions and sending the calendar invites. This takes a few seconds.</p><div class="en-spin" aria-hidden="true"></div>';
		api(null, 'action=confirm&session_id=' + encodeURIComponent(sessionId)).then(function (r) {
			if (!r.ok) {
				root.innerHTML = '<h2 class="en-h">Almost there</h2><p class="en-sub">' + e(r.error || 'Something went wrong.') + '</p><div class="en-nav"><span></span><button type="button" class="en-btn" id="en-retry">Check again</button></div>';
				document.getElementById('en-retry').onclick = function () { confirmView(sessionId); };
				return;
			}
			var b = r.booking, first = (b.studentName || '').split(' ')[0];
			var prep = b.subject === 'math' ? 'Send me the current unit, the textbook if there is one, and any upcoming test dates.'
				: 'Before the first session, have ' + e(first) + ' take a full-length practice test' + (b.subject === 'act' ? ' (an official ACT practice test)' : ' in the Bluebook app') + ' and send me the score report.';
			root.innerHTML = '<h2 class="en-h">You\'re enrolled!</h2>'
				+ '<p class="en-sub">Thank you. ' + e(first) + '\'s sessions are booked' + (b.status === 'NEEDS_ATTENTION' ? ', and I\'ll follow up personally to finish a couple of details' : '') + '.</p>'
				+ '<div class="en-due"><strong>' + e(b.schedule) + '</strong><br>First session: ' + e(b.firstClass) + '<br>Plan: ' + e(b.priceText)
				+ (b.meetLink ? '<br>Google Meet: <a href="' + e(b.meetLink) + '">' + e(b.meetLink.replace('https://', '')) + '</a> (same link for every session)' : '') + '</div>'
				+ '<h3 class="en-h3">What happens next</h3><div class="list"><ul>'
				+ '<li><span>Calendar invites and your signed agreement were emailed to <strong>' + e(b.parentEmail) + '</strong>.' + (b.monthly ? ' Each new month\'s invites arrive a few days before it starts.' : '') + '</span></li>'
				+ '<li><span>' + prep + '</span></li>'
				+ '<li><span>To cancel or move a session, email me at least 24 hours before it starts.</span></li></ul></div>'
				+ '<p class="en-sub en-gap">Questions? Email <a href="mailto:lakshya@lakshyachauhantutoring.com">lakshya@lakshyachauhantutoring.com</a>.</p>';
			var done = 'lc_enrolled_' + (b.bookingId || sessionId), first = true;
			try { first = !localStorage.getItem(done); localStorage.setItem(done, '1'); sessionStorage.removeItem(KEY); } catch (x) { }
			if (first) {
				var tid = b.bookingId || sessionId;
				track('purchase', { transaction_id: tid, currency: 'USD', value: b.value, payment_type: b.payment, first_payment: b.paidToday, subject: b.subject,
					items: [{ item_id: b.subject + '-' + b.hoursPerWeek + 'h', item_name: b.subjectLabel, item_category: b.kind, item_variant: b.payment, price: b.value, quantity: 1 }] });
				if (typeof gtag === 'function' && !window.LC_INTERNAL) gtag('event', 'conversion', { send_to: C.ADS.enroll, value: b.value, currency: 'USD', transaction_id: tid });
			}
		}).catch(function () {
			root.innerHTML = '<h2 class="en-h">Almost there</h2><p class="en-sub">Your payment went through, but this page couldn\'t confirm the booking. It will finish on its own within 15 minutes and you\'ll get an email. Questions? Email lakshya@lakshyachauhantutoring.com.</p>';
		});
	}
	function canceledView(id) {
		if (/^E[a-f0-9]{18}$/.test(id)) api({ action: 'release', bookingId: id }).catch(function () { });
		track('checkout_canceled');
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
			var hq = q.get('hours') || q.get('perWeek');
			if (hq) S.hours = Math.min(3, Math.max(1, +hq || 0));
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
