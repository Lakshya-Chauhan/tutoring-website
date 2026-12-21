/* Lakshya Chauhan Tutoring — shared scripts
   1. Booking + email tracking (Google Analytics / Google Ads)
   2. Price estimate calculator
   3. Sticky quick-links bar
   Analytics only load on lakshyachauhantutoring.com (see the snippet in each page's <head>),
   so previews and local copies never send data. */

/* 1. Tracking --------------------------------------------------------- */
(function () {
	window.dataLayer = window.dataLayer || [];
	if (typeof window.gtag !== 'function') { window.gtag = function () { window.dataLayer.push(arguments); }; }
	var page = document.body.getAttribute('data-page') || 'home';

	// A consultation booked in the Calendly calendar
	window.addEventListener('message', function (e) {
		if (e.origin !== 'https://calendly.com') return;
		if (e.data && e.data.event === 'calendly.event_scheduled') {
			gtag('event', 'calendly_booking', { page_subject: page });
			gtag('event', 'conversion_event_book_appointment_1');
			gtag('event', 'conversion', { 'send_to': 'AW-18617309839/IXpSCKWv58sdEI-1tq1F' });
		}
	});

	// Email link clicks
	document.addEventListener('click', function (e) {
		var a = e.target.closest && e.target.closest('a');
		if (!a) return;
		var href = a.getAttribute('href') || '';
		if (href.indexOf('mailto:') === 0) gtag('event', 'email_click', { page_subject: page });
	});

	// Old one-page links like lakshyachauhantutoring.com/#privacy
	if (page === 'home' && location.hash === '#privacy') location.replace('privacy/');
})();

/* 2. Price estimate calculator --------------------------------------- */
(function () {
	var root = document.getElementById('lcc');
	if (!root || !window.Core) return;

	var C = window.Core;
	var TIERS = [{ n: 'Starter', c: 4, r: 85 }, { n: 'Standard', c: 8, r: 80 }, { n: 'Intensive', c: 12, r: 75 }];
	var MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

	// Page settings, from data- attributes on #lcc
	var mode = root.getAttribute('data-mode') || 'test';           // 'test' or 'months'
	var testKind = root.getAttribute('data-tests') || 'all';        // 'all', 'sat' or 'act'
	var defTest = root.getAttribute('data-default') || 'sat-2027-03';
	var defMonths = parseInt(root.getAttribute('data-default-months') || '3', 10);

	var now = new Date(), nowIdx = now.getFullYear() * 12 + now.getMonth();
	var today = C.localDate(now.getTime(), C.TUTOR_TZ), start = C.addDays(today, C.MIN_NOTICE_DAYS);
	function fmt(n) { return C.money(n); }
	function mName(i) { return MN[i % 12] + ' ' + Math.floor(i / 12); }

	var sel = root.querySelector('#lcc-test');
	var options = [];
	if (mode === 'months') {
		[1, 2, 3, 4, 5, 6].forEach(function (n) { options.push({ l: n + (n === 1 ? ' month' : ' months'), months: n }); });
	} else {
		C.upcomingTests(testKind === 'all' ? null : testKind, today).forEach(function (t) { options.push({ l: t.label, id: t.id, k: t.kind }); });
	}
	options.forEach(function (o, i) { var op = document.createElement('option'); op.value = String(i); op.textContent = o.l; sel.appendChild(op); });
	var def = -1;
	options.forEach(function (o, i) { if ((mode === 'months' && o.months === defMonths) || (mode !== 'months' && o.id === defTest)) def = i; });
	sel.selectedIndex = def >= 0 ? def : 0;

	var tier = 1, plan = 'monthly', tracked = false;
	function track() { if (!tracked && typeof gtag === 'function') { tracked = true; gtag('event', 'calculator_used'); } }
	function pick(cls, el) {
		root.querySelectorAll(cls).forEach(function (x) { var on = x === el; x.classList.toggle('on', on); x.setAttribute('aria-checked', on ? 'true' : 'false'); });
	}
	function bind(el, fn) {
		el.addEventListener('click', fn);
		el.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
	}
	root.querySelectorAll('.lcc-tier').forEach(function (el) { bind(el, function () { tier = +el.getAttribute('data-i'); pick('.lcc-tier', el); track(); render(); }); });
	root.querySelectorAll('.lcc-payopt').forEach(function (el) { bind(el, function () { plan = el.getAttribute('data-p'); pick('.lcc-payopt', el); track(); render(); }); });
	sel.addEventListener('change', function () { track(); render(); });

	function card(k, v, s) {
		return '<div class="lcc-card"><p class="lcc-k">' + k + '</p><p class="lcc-v">' + v + '</p>' + (s ? '<p class="lcc-s">' + s + '</p>' : '') + '</div>';
	}
	function enrollLink() {
		// "Enroll in this plan" carries the calculator's choices to the enroll page
		var a = root.querySelector('#lcc-enroll');
		if (!a || !options.length) return;
		var o = options[+sel.value], q = mode === 'months' ? 'subject=math&months=' + o.months : 'subject=' + o.k + '&test=' + o.id;
		q += '&perWeek=' + (tier + 1) + (plan === 'up' ? '&pay=upfront' : '');
		a.href = a.getAttribute('href').split('?')[0] + '?' + q;
	}
	// Same plan rules as online enrollment (core.js): monthly bundles from the first class, and for test
	// prep a shorter final month billed only for the classes before test day.
	function render() {
		enrollLink();
		var cards = root.querySelector('#lcc-cards'), sum = root.querySelector('#lcc-sum'), upSub = root.querySelector('#lcc-upsub');
		if (!options.length) { cards.innerHTML = ''; sum.textContent = 'Email me for upcoming test dates.'; return; }
		var o = options[+sel.value], T = TIERS[tier], k = tier + 1;
		var p = mode === 'months'
			? C.buildPlan({ subject: 'math', months: o.months, slots: C.repSlots(k, start), startDate: start, nowMs: now.getTime() })
			: C.buildPlan({ subject: o.k, testId: o.id, slots: C.repSlots(k, start), startDate: start, nowMs: now.getTime() });
		var m = p.monthly, last = m.months[m.months.length - 1], partial = last && !last.full ? last : null;
		var fullN = m.months.filter(function (x) { return x.full; }).length, up = p.upfront;
		if (up) { upSub.innerHTML = 'Save ' + fmt(up.saves) + '<br>' + fmt(up.total) + ' total'; upSub.classList.add('save'); }
		else { upSub.textContent = 'For plans over 8 hours'; upSub.classList.remove('save'); }
		if (mode === 'months') {
			sum.textContent = T.n + ': ' + T.c + ' classes a month for ' + o.months + ' month' + (o.months > 1 ? 's' : '') + ', starting ' + C.monthDay(p.firstDate) + ' = ' + p.hours + ' hours of 1-on-1 tutoring.';
		} else {
			var parts = [];
			if (fullN) parts.push(fullN + (fullN === 1 ? ' month' : ' months'));
			if (partial) parts.push(partial.classes + (partial.classes === 1 ? ' class' : ' classes') + ' before test day');
			sum.textContent = T.n + ': ' + T.c + ' classes a month from ' + C.monthDay(p.firstDate) + ' until test day: ' + parts.join(' plus ') + ' = about ' + p.hours + ' hours of 1-on-1 tutoring.';
		}
		if (plan === 'monthly') {
			cards.innerHTML = card('Monthly cost', fmt(m.fee) + '/mo', T.c + ' classes at $' + T.r + '/hr')
				+ (partial ? card('Final month', fmt(partial.amount), partial.classes + (partial.classes === 1 ? ' class' : ' classes') + ' before test day') : card('Hourly rate', '$' + T.r, T.n + ' plan'));
		} else if (!up) {
			cards.innerHTML = card('Upfront plan', 'Not available', 'Upfront plans start above 8 total hours');
		} else {
			cards.innerHTML = card('Upfront total', fmt(up.total), 'Paid once for ' + p.hours + ' hours') + card('Hourly rate', '$' + up.perHour, 'vs. $' + T.r + '/hr paying monthly');
		}
	}
	render();
})();

/* 3. Sticky quick-links bar ------------------------------------------- */
(function () {
	var nav = document.getElementById('lcnav');
	if (!nav) return;
	var calc = document.getElementById('lcc'), cal = document.querySelector('.calendly-inline-widget');
	var bookBtn = nav.querySelector('[data-go="book"]'), calcBtn = nav.querySelector('[data-go="calc"]');
	var phase = -1, TRIGGER = 0.25;
	function past(el) { if (!el) return false; var r = el.getBoundingClientRect(); return r.top + r.height * TRIGGER < 0; }
	function update() {
		var p = past(calc) ? 2 : (past(cal) ? 1 : 0);
		if (p === phase) return;
		phase = p;
		nav.classList.toggle('show', p > 0);
		nav.classList.toggle('p2', p === 2);
		nav.setAttribute('aria-hidden', p > 0 ? 'false' : 'true');
		bookBtn.tabIndex = p > 0 ? 0 : -1;
		calcBtn.tabIndex = p === 2 ? 0 : -1;
		var brand = nav.querySelector('.lcn-brand'); if (brand) brand.tabIndex = p > 0 ? 0 : -1;
	}
	var ticking = false;
	window.addEventListener('scroll', function () { if (!ticking) { ticking = true; requestAnimationFrame(function () { ticking = false; update(); }); } }, { passive: true });
	window.addEventListener('resize', update);
	function go(el) { if (!el) return; var y = el.getBoundingClientRect().top + window.pageYOffset - 16; window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' }); }
	function track(t) { if (typeof gtag === 'function') gtag('event', 'sticky_nav_click', { nav_target: t }); }
	bookBtn.addEventListener('click', function () { go(cal); track('book'); });
	calcBtn.addEventListener('click', function () { go(calc); track('calculator'); });
	update();
})();
