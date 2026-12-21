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
	if (!root) return;

	var TIERS = [{ n: 'Starter', c: 4, r: 85 }, { n: 'Standard', c: 8, r: 80 }, { n: 'Intensive', c: 12, r: 75 }];
	var FLOOR = 70, UPFRONT_OFF = 5;
	var TESTS = [
		{ l: 'February 2027 ACT', y: 2027, m: 1, k: 'act', id: 'act-2027-02' },
		{ l: 'March 2027 SAT', y: 2027, m: 2, k: 'sat', id: 'sat-2027-03' },
		{ l: 'April 2027 ACT', y: 2027, m: 3, k: 'act', id: 'act-2027-04' },
		{ l: 'May 2027 SAT', y: 2027, m: 4, k: 'sat', id: 'sat-2027-05' },
		{ l: 'June 2027 SAT', y: 2027, m: 5, k: 'sat', id: 'sat-2027-06' },
		{ l: 'June 2027 ACT', y: 2027, m: 5, k: 'act', id: 'act-2027-06' }
	];
	var MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

	// Page settings, from data- attributes on #lcc
	var mode = root.getAttribute('data-mode') || 'test';           // 'test' or 'months'
	var testKind = root.getAttribute('data-tests') || 'all';        // 'all', 'sat' or 'act'
	var defTest = root.getAttribute('data-default') || 'March 2027 SAT';
	var defMonths = parseInt(root.getAttribute('data-default-months') || '3', 10);

	var now = new Date(), nowIdx = now.getFullYear() * 12 + now.getMonth();
	function fmt(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
	function mName(i) { return MN[i % 12] + ' ' + Math.floor(i / 12); }

	var sel = root.querySelector('#lcc-test');
	var options = [];
	if (mode === 'months') {
		[1, 2, 3, 4, 5, 6].forEach(function (n) { options.push({ l: n + (n === 1 ? ' month' : ' months'), months: n }); });
	} else {
		TESTS.forEach(function (t) {
			var months = t.y * 12 + t.m - nowIdx;
			if (months > 0 && (testKind === 'all' || t.k === testKind)) options.push({ l: t.l, months: months, id: t.id, k: t.k });
		});
	}
	options.forEach(function (o, i) { var op = document.createElement('option'); op.value = String(i); op.textContent = o.l; sel.appendChild(op); });
	var def = -1;
	options.forEach(function (o, i) { if ((mode === 'months' && o.months === defMonths) || (mode !== 'months' && o.l === defTest)) def = i; });
	sel.selectedIndex = def >= 0 ? def : 0;

	var tier = 1, plan = 'monthly', tracked = false;
	function track() { if (!tracked && typeof gtag === 'function') { tracked = true; gtag('event', 'calculator_used'); } }
	function upfrontPrice(hours, rate) {
		var raw = hours * Math.max(rate - UPFRONT_OFF, FLOOR);
		var p = Math.floor((raw + 1) / 100) * 100 - 1;
		while (p < hours * FLOOR) p += 100;
		return p;
	}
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
	function render() {
		enrollLink();
		var cards = root.querySelector('#lcc-cards'), sum = root.querySelector('#lcc-sum'), upSub = root.querySelector('#lcc-upsub');
		if (!options.length) { cards.innerHTML = ''; sum.textContent = 'Email me for upcoming test dates.'; return; }
		var months = options[+sel.value].months, T = TIERS[tier];
		var hours = T.c * months, monthly = T.c * T.r, total = monthly * months;
		var eligible = hours > 8, up = eligible ? upfrontPrice(hours, T.r) : 0, upHr = eligible ? Math.round(up / hours) : 0, save = total - up;
		if (eligible && save > 0) { upSub.innerHTML = 'Save ' + fmt(save) + '<br>' + fmt(up) + ' total'; upSub.classList.add('save'); }
		else { upSub.textContent = 'Needs more than 8 total hours'; upSub.classList.remove('save'); }
		var range = months === 1 ? mName(nowIdx) : mName(nowIdx) + ' to ' + mName(nowIdx + months - 1);
		sum.textContent = T.n + ': ' + T.c + ' classes a month for ' + months + ' month' + (months > 1 ? 's' : '') + ' (' + range + ') = ' + hours + ' hours of 1-on-1 tutoring.';
		if (plan === 'monthly') {
			cards.innerHTML = card('Monthly cost', fmt(monthly) + '/mo', T.c + ' classes at $' + T.r + '/hr') + card('Hourly rate', '$' + T.r, T.n + ' plan');
		} else if (!eligible) {
			cards.innerHTML = card('Upfront plan', 'Not available', 'Upfront plans start above 8 total hours');
		} else {
			cards.innerHTML = card('Upfront total', fmt(up), 'Paid once for ' + hours + ' hours') + card('Hourly rate', '$' + upHr, 'vs. $' + T.r + '/hr paying monthly');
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
