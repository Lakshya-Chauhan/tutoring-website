/* Lakshya Chauhan Tutoring: the front door of /enroll/.
   Decides which service this visitor is enrolling in, then opens that service's form:
     1. ?subject= in the link (every Enroll button sets it)
     2. otherwise the page on this site they came from
     3. otherwise it asks
   1-on-1 services open enroll.js; the Group SAT Class opens class.js. */
(function () {
	'use strict';
	var box = document.getElementById('signup');
	if (!box || !window.LCOneOnOne || !window.LCGroupClass) return;
	var SERVICES = {
		sat: { name: '1-on-1 SAT Prep', tag: '1on1_sat', from: /\/sat-prep\// },
		act: { name: '1-on-1 ACT Prep', tag: '1on1_act', from: /\/act-prep\// },
		psat: { name: '1-on-1 PSAT Prep', tag: '1on1_psat' },
		math: { name: '1-on-1 Math Tutoring', tag: '1on1_math', from: /\/math-tutoring\// },
		'group-sat': { name: 'Group SAT Class', tag: 'group_sat', from: /\/sat-class\// }
	};
	var API = box.getAttribute('data-api') || '';
	function closed() { return Date.now() >= Core.classClosesMs(); }
	function fromReferrer() {
		var a = document.createElement('a');
		a.href = document.referrer || '';
		if (!document.referrer || a.host !== window.location.host) return '';
		return Object.keys(SERVICES).filter(function (k) { return SERVICES[k].from && SERVICES[k].from.test(a.pathname); })[0] || '';
	}
	function form(html) { box.innerHTML = html + '<div id="enroll" data-api="' + Core.esc(API) + '" aria-live="polite"></div>'; }
	function open(key, how) {
		window.LCService = SERVICES[key].tag;
		form('<div class="su-bar"><p>Enrolling in <strong>' + SERVICES[key].name + '</strong></p><button type="button" class="su-change">Change</button></div>');
		box.querySelector('.su-change').onclick = function () { history.pushState(null, '', '?'); choose(); if (window.LCTrack) window.LCTrack('service_change', { from_service: SERVICES[key].tag }); };
		if (how && window.LCTrack) window.LCTrack('select_service', { service: SERVICES[key].tag, method: how });
		if (key === 'group-sat') window.LCGroupClass(); else window.LCOneOnOne(key);
	}
	function card(key, line, price) {
		return '<a class="su-card' + (key === 'group-sat' ? ' grp' : '') + '" href="?subject=' + key + '" data-service="' + key + '"><span class="n">' + SERVICES[key].name + '</span><span class="l">' + line + '</span><span class="p">' + price + '</span></a>';
	}
	function choose() {
		window.LCService = '';
		box.innerHTML = '<h2 class="su-h">What would you like to enroll in?</h2><h3 class="su-h3">Private lessons, scheduled around you</h3><div class="su-cards">'
			+ card('sat', 'For the digital SAT', 'From $71/hr') + card('act', 'English, Math, Reading, Science', 'From $71/hr')
			+ card('psat', 'PSAT/NMSQT or PSAT 10', 'From $71/hr') + card('math', 'Pre-Algebra to Precalculus', 'From $71/hr') + '</div>'
			+ (closed() ? '' : '<h3 class="su-h3">A live class with other students</h3><div class="su-cards one">' + card('group-sat', 'Eight Sundays from January 10, for students scoring 1350+. Register by January 8.', '$299 total') + '</div>')
			+ '<p class="su-help">Not sure yet? <a href="../#book">Book a free 30-minute consultation</a> and we\'ll figure it out together.</p>';
		box.querySelectorAll('.su-card').forEach(function (a) {
			a.addEventListener('click', function (ev) { if (ev.metaKey || ev.ctrlKey || ev.shiftKey) return; ev.preventDefault(); var k = a.getAttribute('data-service'); history.pushState(null, '', '?subject=' + k); open(k, 'chooser'); window.scrollTo(0, 0); });
		});
	}
	function route(first) {
		var q = new URLSearchParams(window.location.search), key = q.get('subject') || '';
		if (SERVICES[key]) { open(key, first && !q.get('session_id') && !q.get('canceled') ? 'link' : ''); return; }
		if (q.get('session_id') || q.get('canceled')) { form(''); window.LCOneOnOne(''); return; }   // links made before services had names
		key = first && !q.has('subject') ? fromReferrer() : '';
		if (key) { history.replaceState(null, '', '?subject=' + key); open(key, 'previous_page'); } else choose();
	}
	window.addEventListener('popstate', function () { route(false); });
	route(true);
})();
