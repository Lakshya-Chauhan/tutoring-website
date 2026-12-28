/* Lakshya Chauhan Tutoring — shared scripts
   1. Booking + email tracking (Google Analytics / Google Ads)
   2. Price estimate calculator
   3. Top bar (the Enroll pill is always visible; consult and price buttons join it after scrolling)
   Analytics only load on lakshyachauhantutoring.com (see the snippet in each page's <head>),
   so previews and local copies never send data. */

/* 1. Tracking --------------------------------------------------------- */
(function () {
	window.dataLayer = window.dataLayer || [];
	if (typeof window.gtag !== 'function') { window.gtag = function () { window.dataLayer.push(arguments); }; }
	var page = document.body.getAttribute('data-page') || 'home';
	// Every event says which page it came from and which service it is about: 1on1_sat, 1on1_act, 1on1_psat,
	// 1on1_math, group_sat or undecided. Stripe payments carry the same service tag.
	var PAGE_SERVICE = { sat: '1on1_sat', act: '1on1_act', math: '1on1_math', 'class': 'group_sat' };
	function ev(name, params) { params = params || {}; params.page_subject = page; params.service = params.service || window.LCService || PAGE_SERVICE[page] || 'undecided'; gtag('event', name, params); }
	window.LCTrack = ev;

	// Where the visitor came from: the Google Ads click ID and UTM tags from the landing URL, kept for 90 days
	// so a consultation or enrollment days later can still be tied to the ad click.
	var ATTR_KEY = 'lc_attr', attr = null;
	try {
		var q = new URLSearchParams(location.search), got = {};
		['gclid', 'gbraid', 'wbraid', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'].forEach(function (k) { if (q.get(k)) got[k] = q.get(k).slice(0, 200); });
		if (Object.keys(got).length) {
			got.landing = location.pathname; got.referrer = (document.referrer || '').slice(0, 200); got.ts = Date.now();
			localStorage.setItem(ATTR_KEY, JSON.stringify(got));
		}
		attr = JSON.parse(localStorage.getItem(ATTR_KEY) || 'null');
		if (attr && Date.now() - attr.ts > 90 * 864e5) { localStorage.removeItem(ATTR_KEY); attr = null; }
	} catch (e) { attr = null; }
	window.LCAttr = function () { return attr || {}; };
	window.LCId = function (prefix) { return prefix + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase(); };

	// The Calendly consultation calendar: each step, then the booking itself
	var seen = {};
	window.addEventListener('message', function (e) {
		if (e.origin !== 'https://calendly.com' || !e.data || typeof e.data.event !== 'string') return;
		var name = e.data.event;
		if (name === 'calendly.event_type_viewed' && !seen.view) { seen.view = 1; ev('consult_calendar_view'); }
		if (name === 'calendly.date_and_time_selected' && !seen.time) { seen.time = 1; ev('consult_time_selected'); }
		if (name === 'calendly.event_scheduled') {
			var p = e.data.payload || {}, id = window.LCId('C');
			// No dollar value: a booking's worth isn't known until the family signs (recorded later as
			// "Consultation client signed" from the Consultations sheet)
			ev('calendly_booking');
			ev('generate_lead', { lead_source: 'consultation', consult_id: id });
			if (!window.LC_INTERNAL) gtag('event', 'conversion', { send_to: window.Core ? Core.ADS.consult : 'AW-18617309839/IXpSCKWv58sdEI-1tq1F', transaction_id: id });
			// Log it in the consultations sheet with where the visitor came from
			var api = document.body.getAttribute('data-api');
			if (api) {
				var body = JSON.stringify({ action: 'consult', consultId: id, eventUri: (p.event || {}).uri || '', inviteeUri: (p.invitee || {}).uri || '', page: window.LC_INTERNAL ? 'test' : page, attr: attr || {}, tz: (Intl.DateTimeFormat().resolvedOptions() || {}).timeZone || '' });
				try { fetch(api, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: body, keepalive: true }); } catch (err) { /* the booking itself is safe in Calendly */ }
			}
		}
	});

	// Clicks: enroll links, consultation buttons, email and phone links
	document.addEventListener('click', function (e) {
		var a = e.target.closest && e.target.closest('a, button');
		if (!a) return;
		var href = a.getAttribute('href') || '', where = a.closest('#lcnav') ? 'top_bar' : a.closest('#lcc') ? 'calculator' : a.closest('.cta-enroll') ? 'enroll_banner' : a.closest('.hm-pick') ? 'service_card' : a.closest('.subnav') ? 'menu' : a.closest('footer, .site-footer') ? 'footer' : 'page';
		var sub = (/[?&]subject=([a-z-]+)/.exec(href) || [])[1];
		if (/(^|\/)enroll\/?(\?|$)/.test(href)) ev('enroll_click', { link_location: where, service: sub ? (sub === 'group-sat' ? 'group_sat' : '1on1_' + sub) : 'undecided' });
		else if (href.indexOf('#book') >= 0 || a.getAttribute('data-go') === 'book') ev('consult_click', { link_location: where });
		else if (a.getAttribute('data-go') === 'calc') ev('calculator_click', { link_location: where });
		else if (href.indexOf('mailto:') === 0) { ev('email_click', { link_location: where }); ev('contact', { method: 'email' }); }
		else if (href.indexOf('tel:') === 0) ev('contact', { method: 'phone' });
	});

	// How far down each page people read
	var marks = [25, 50, 75, 100], hit = {};
	function depth() {
		var h = document.documentElement, max = h.scrollHeight - h.clientHeight;
		if (max <= 0) return;
		var pct = Math.round(100 * (window.pageYOffset || h.scrollTop) / max);
		marks.forEach(function (m) { if (pct >= m && !hit[m]) { hit[m] = 1; ev('scroll_depth', { percent_scrolled: m }); } });
	}
	var tick = false;
	window.addEventListener('scroll', function () { if (!tick) { tick = true; setTimeout(function () { tick = false; depth(); }, 400); } }, { passive: true });

	// The group class: after registration closes, its buttons and deadlines change by themselves
	if (Date.now() >= Date.parse('2027-01-09T08:00:00Z')) {
		document.querySelectorAll('[data-class-cta]').forEach(function (a) { a.textContent = 'Registration closed'; a.removeAttribute('href'); });
		document.querySelectorAll('[data-class-open]').forEach(function (x) { x.hidden = true; });
	}

	// Old one-page links like lakshyachauhantutoring.com/#privacy
	if (page === 'home' && location.hash === '#privacy') location.replace('privacy/');
})();

/* 2. Price estimate calculator --------------------------------------- */
(function () {
	var root = document.getElementById('lcc');
	if (!root || !window.Core) return;

	var C = window.Core;
	var TIERS = [{ n: 'Starter', h: 1, r: 85 }, { n: 'Standard', h: 2, r: 80 }, { n: 'Intensive', h: 3, r: 75 }];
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

	var tier = 1, plan = 'monthly', tracked = false, lastValue = 0;
	function track() {
		if (typeof gtag !== 'function') return;
		if (!tracked) { tracked = true; gtag('event', 'calculator_used'); }
		clearTimeout(track.t);
		track.t = setTimeout(function () { if (window.LCTrack) window.LCTrack('calculator_estimate', { plan_tier: TIERS[tier].n, payment: plan, test: mode === 'months' ? 'math-' + (options[+sel.value] || {}).months + 'mo' : ((options[+sel.value] || {}).id || ''), value: lastValue, currency: 'USD' }); }, 1200);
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
		q += '&hours=' + (tier + 1) + (plan === 'up' ? '&pay=upfront' : '');
		a.href = a.getAttribute('href').split('?')[0] + '?' + q;
	}
	// Same plan rules as online enrollment (core.js): monthly bundles of 4 weeks from the start date, and
	// for test prep a shorter final month billed only for the hours before test day.
	function render() {
		enrollLink();
		var cards = root.querySelector('#lcc-cards'), sum = root.querySelector('#lcc-sum'), upSub = root.querySelector('#lcc-upsub');
		if (!options.length) { cards.innerHTML = ''; sum.textContent = 'Email me for upcoming test dates.'; return; }
		var o = options[+sel.value], T = TIERS[tier], k = tier + 1;
		var p = mode === 'months'
			? C.estimatePlan({ subject: 'math', months: o.months, hoursPerWeek: k, startDate: start, nowMs: now.getTime() })
			: C.estimatePlan({ subject: o.k, testId: o.id, hoursPerWeek: k, startDate: start, nowMs: now.getTime() });
		var m = p.monthly, last = m.months[m.months.length - 1], partial = last && !last.full ? last : null;
		var fullN = m.months.filter(function (x) { return x.full; }).length, up = p.upfront;
		lastValue = plan === 'up' && up ? up.total : m.total;
		if (up) { upSub.innerHTML = 'Save ' + fmt(up.saves) + '<br>' + fmt(up.total) + ' total'; upSub.classList.add('save'); }
		else { upSub.textContent = 'For plans over 8 hours'; upSub.classList.remove('save'); }
		if (mode === 'months') {
			sum.textContent = T.n + ': ' + C.hoursText(T.h) + ' a week (' + 4 * T.h + ' a month) for ' + o.months + ' month' + (o.months > 1 ? 's' : '') + ', starting ' + C.monthDay(p.startDate) + ' = ' + C.hoursText(p.hours) + ' of 1-on-1 tutoring.';
		} else {
			var parts = [];
			if (fullN) parts.push(fullN + (fullN === 1 ? ' month' : ' months'));
			if (partial) parts.push(C.hoursText(partial.hours) + ' before test day');
			sum.textContent = T.n + ': ' + C.hoursText(T.h) + ' a week (' + 4 * T.h + ' a month) from ' + C.monthDay(p.startDate) + ' until test day: ' + parts.join(' plus ') + ' = about ' + C.hoursText(p.hours) + ' of 1-on-1 tutoring.';
		}
		if (plan === 'monthly') {
			cards.innerHTML = card('Monthly cost', fmt(m.fee) + '/mo', 4 * T.h + ' hours at $' + T.r + '/hr')
				+ (partial ? card('Final month', fmt(partial.amount), C.hoursText(partial.hours) + ' before test day') : card('Hourly rate', '$' + T.r, T.n + ' plan'));
		} else if (!up) {
			cards.innerHTML = card('Upfront plan', 'Not available', 'Upfront plans start above 8 total hours');
		} else {
			cards.innerHTML = card('Upfront total', fmt(up.total), 'Paid once for ' + C.hoursText(p.hours)) + card('Hourly rate', '$' + up.perHour, 'vs. $' + T.r + '/hr paying monthly');
		}
	}
	render();
})();

/* 3. Top bar ------------------------------------------------------------ */
(function () {
	var nav = document.getElementById('lcnav');
	if (!nav) return;
	var calc = document.getElementById('lcc'), cal = document.querySelector('.calendly-inline-widget');
	var bookBtn = nav.querySelector('[data-go="book"]'), calcBtn = nav.querySelector('[data-go="calc"]');
	var enroll = nav.querySelector('.lcn-enroll');
	if (!bookBtn) return;   // pages without the calendar: just the brand and the Enroll pill
	var phase = -1, TRIGGER = 0.25;
	function past(el) { if (!el) return false; var r = el.getBoundingClientRect(); return r.top + r.height * TRIGGER < 0; }
	function update() {
		var p = past(calc) ? 2 : (past(cal) ? 1 : 0);
		if (p === phase) return;
		phase = p;
		nav.classList.toggle('p1', p === 1);
		nav.classList.toggle('p2', p === 2);
		bookBtn.tabIndex = p > 0 ? 0 : -1;
		calcBtn.tabIndex = p === 2 ? 0 : -1;
	}
	var ticking = false;
	window.addEventListener('scroll', function () { if (!ticking) { ticking = true; requestAnimationFrame(function () { ticking = false; update(); }); } }, { passive: true });
	window.addEventListener('resize', update);
	function go(el) { if (!el) return; var y = el.getBoundingClientRect().top + window.pageYOffset - nav.offsetHeight - 12; window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' }); }
	function track() { /* clicks are recorded by the site-wide click tracking */ }
	bookBtn.addEventListener('click', function () { go(cal); track('book'); });
	calcBtn.addEventListener('click', function () { go(calc); track('calculator'); });
	update();
})();
