/* Lakshya Chauhan Tutoring: sign-up for the Advanced SAT Class (/sat-class/).
   One form: student, parent, agreement, then Stripe. Dates, price, rules and the agreement text come from
   Core.CLASS (core.js); the back office checks everything again before it opens a checkout. */
(function () {
	'use strict';
	var root = document.getElementById('enroll');
	if (!root || !window.Core) return;
	var C = window.Core, API = root.getAttribute('data-api') || '', KEY = 'lc_class_v1', e = C.esc;
	var MAIL = '<a href="mailto:' + C.TUTOR.email + '">' + C.TUTOR.email + '</a>';
	var EMPTY = { studentName: '', grade: '', score: '', studentEmail: '', parentName: '', parentEmail: '', parentPhone: '', notes: '', shareResults: '', signedName: '', agree: false };
	var S = load(), nowMs = Date.now(), busy = false;

	function load() { var x = {}; try { x = JSON.parse(sessionStorage.getItem(KEY) || '{}') || {}; } catch (err) { } var o = {}; for (var k in EMPTY) o[k] = x[k] === undefined ? EMPTY[k] : x[k]; o.signupId = x.signupId || ''; return o; }
	function save() { try { sessionStorage.setItem(KEY, JSON.stringify(S)); } catch (err) { } }
	function api(body, query) {
		var opts = body ? { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) } : {};
		return fetch(API + (query ? '?' + query : ''), opts).then(function (r) { return r.json(); });
	}
	var ITEM = [{ item_id: C.CLASS.id, item_name: C.CLASS.name, price: C.CLASS.price, quantity: 1 }];
	function track(name, params) { if (window.LCTrack) window.LCTrack(name, params || {}); }

	function agreement() {
		var c = C.cleanClass(S);
		return C.classAgreementHtml({ parentName: c.parentName, parentEmail: c.parentEmail, parentPhone: c.parentPhone, studentName: c.studentName, grade: c.grade,
			signedName: c.signedName, signedDate: C.localDate(nowMs, C.TUTOR_TZ), shareResults: c.shareResults });
	}
	function input(name, label, type, extra) {
		return '<div class="en-field"><label class="en-lbl" for="cl-' + name + '">' + label + '</label><input id="cl-' + name + '" name="' + name + '" type="' + type + '" value="' + e(S[name]) + '"' + (extra || '') + '></div>';
	}
	var OPT = ' <span class="en-opt-l">(optional)</span>';

	/* -------------------------------------------------------------- the form */
	function form(cfg, message) {
		var grades = ['8', '9', '10', '11', '12'];
		root.innerHTML = (cfg.testMode ? '<p class="en-banner">Test mode: no real payments are taken.</p>' : '')
			+ '<form id="cl-form" novalidate>'
			+ '<h3 class="en-h3 cl-first">Student</h3><div class="en-row">'
			+ input('studentName', 'Student\'s name', 'text', ' autocomplete="off"')
			+ '<div class="en-field"><label class="en-lbl" for="cl-grade">Grade</label><select id="cl-grade" name="grade"><option value="">Choose a grade</option>'
			+ grades.map(function (g) { return '<option value="' + g + '"' + (S.grade === g ? ' selected' : '') + '>Grade ' + g + '</option>'; }).join('') + '</select></div>'
			+ input('score', 'Latest SAT or practice score' + OPT, 'text', ' inputmode="numeric" autocomplete="off"')
			+ input('studentEmail', 'Student\'s email, to copy them on class emails' + OPT, 'email', ' autocomplete="off"') + '</div>'
			+ '<h3 class="en-h3">Parent or guardian</h3><div class="en-row">'
			+ input('parentName', 'Full name', 'text', ' autocomplete="name"') + input('parentEmail', 'Email', 'email', ' autocomplete="email"')
			+ input('parentPhone', 'Phone' + OPT, 'tel', ' autocomplete="tel"') + '</div>'
			+ '<div class="en-field"><label class="en-lbl" for="cl-notes">Anything I should know?' + OPT + '</label><textarea id="cl-notes" name="notes" rows="2">' + e(S.notes) + '</textarea></div>'
			+ '<h3 class="en-h3" id="cl-ag-h">Class agreement</h3><div class="cl-key"><p><strong>Please read these three before you sign</strong></p><ul>'
			+ '<li>All payments are final. The only refund is if fewer than ' + C.CLASS.min + ' students register and the class doesn\'t run.</li>'
			+ '<li>Every class is recorded and shared with enrolled families.</li><li>No score is guaranteed.</li></ul></div>'
			+ '<div class="en-agree" id="cl-agree" tabindex="0" role="region" aria-labelledby="cl-ag-h">' + agreement() + '</div>'
			+ '<fieldset class="cl-set"><legend class="en-lbl">May I share your student\'s first name and results publicly, such as on my website?</legend>'
			+ [['yes', 'Yes, you may'], ['no', 'No, please don\'t']].map(function (x) { return '<label class="en-check"><input type="radio" name="shareResults" value="' + x[0] + '"' + (S.shareResults === x[0] ? ' checked' : '') + '><span>' + x[1] + '</span></label>'; }).join('') + '</fieldset>'
			+ '<label class="en-check"><input type="checkbox" name="agree"' + (S.agree ? ' checked' : '') + '><span>' + e(C.CLASS_CONSENT) + '</span></label>'
			+ '<div class="en-field cl-sign"><label class="en-lbl" for="cl-signedName">Parent or guardian: type your full name to sign</label><input id="cl-signedName" class="en-sig" name="signedName" type="text" autocomplete="off" value="' + e(S.signedName) + '"></div>'
			+ '<div class="en-due"><strong>$299 today, one payment.</strong><br>Eight Sundays, 12:00 to 1:00 PM Pacific, January 10 to February 28.</div>'
			+ '<p class="en-err" id="cl-err" role="alert">' + e(message || '') + '</p>'
			+ '<div class="en-nav cl-nav"><button type="submit" class="en-btn" id="cl-go">Save a seat for $299</button></div>'
			+ '<p class="en-note">You\'ll pay on Stripe\'s secure page. I never see your card number.</p></form>';
		var f = document.getElementById('cl-form');
		f.addEventListener('input', change);
		f.addEventListener('change', change);
		f.addEventListener('submit', function (ev) { ev.preventDefault(); checkout(cfg); });
	}
	function change(ev) {
		var t = ev.target;
		if (!(t.name in EMPTY)) return;
		S[t.name] = t.type === 'checkbox' ? t.checked : t.value;
		save();
		document.getElementById('cl-err').textContent = '';
		var box = document.getElementById('cl-agree'), top = box.scrollTop;
		if (t.name !== 'agree' && t.name !== 'notes') { box.innerHTML = agreement(); box.scrollTop = top; }
	}
	function fail(msg) { var p = document.getElementById('cl-err'); if (p) { p.textContent = msg; p.scrollIntoView({ block: 'center' }); } }
	function working(on) { busy = on; var b = document.getElementById('cl-go'); if (b) { b.disabled = on; b.textContent = on ? 'Opening secure checkout…' : 'Save a seat for $299'; } }
	function checkout(cfg) {
		if (busy) return;
		var c = C.cleanClass(S), problem = C.classProblem(c);
		if (problem) { fail(problem); return; }
		fail(''); working(true);
		track('begin_checkout', { currency: 'USD', value: C.CLASS.price, items: ITEM });
		c.action = 'class-checkout'; c.agreementHash = C.hash(agreement()); c.attr = window.LCAttr ? window.LCAttr() : {};
		api(c).then(function (r) {
			if (r.ok && r.url) { S.signupId = r.signupId; save(); window.location.href = r.url; return; }
			working(false);
			track('checkout_error', { code: r.code || 'ERROR' });
			if (r.code === 'FULL') { ended('full'); return; }
			if (r.code === 'AGREEMENT_CHANGED' && C.localDate(r.nowMs, C.TUTOR_TZ) !== C.localDate(nowMs, C.TUTOR_TZ)) {
				// the page was open past midnight: show the agreement with today's date to sign again
				nowMs = r.nowMs; S.agree = false; save(); form(cfg); fail('The date on the agreement changed because it\'s past midnight Pacific. Please check the box again.'); return;
			}
			fail((r.error || 'Something went wrong.') + (r.debug ? ' (Test mode detail: ' + r.debug + ')' : ''));
		}).catch(function () { working(false); fail('Couldn\'t reach the server. Check your connection and try again.'); });
	}

	/* -------------------------------------------------------------- closed, full, paid, canceled */
	function view(title, inner) { root.innerHTML = '<h3 class="en-h">' + title + '</h3>' + inner; }
	function ended(why) {
		document.querySelectorAll('.cl-cta').forEach(function (a) { a.textContent = why === 'full' ? 'Class is full' : 'Registration closed'; });
		document.querySelectorAll('.cl-open').forEach(function (x) { x.hidden = true; });
		view(why === 'full' ? 'The class is full' : 'Registration has closed', '<p class="en-sub">' + (why === 'full' ? 'Every seat is taken. Email me at ' + MAIL + ' and I\'ll let you know if one opens up before January 8.' : 'Sign-ups for this class ended January 8.')
			+ ' You can still get help for the March SAT with <a href="../sat-prep/">1-on-1 SAT prep</a>.</p>');
	}
	function confirmView(id) {
		view('Finishing your sign-up…', '<p class="en-sub">This takes a few seconds.</p><div class="en-spin" aria-hidden="true"></div>');
		scrollTo();
		api(null, 'action=class-confirm&session_id=' + encodeURIComponent(id)).then(function (r) {
			if (!r.ok) {
				view('Almost there', '<p class="en-sub">' + e(r.error || 'Something went wrong.') + '</p><button type="button" class="en-btn" id="cl-retry">Check again</button>');
				document.getElementById('cl-retry').onclick = function () { confirmView(id); };
				return;
			}
			var b = r.signup, first = e((b.studentName || '').split(' ')[0]);
			document.querySelectorAll('#signup > .cl-h2, #signup > .cl-open').forEach(function (x) { x.hidden = true; });
			view('You\'re in!', '<p class="en-sub">' + first + '\'s seat in the Advanced SAT Class is saved.</p>'
				+ '<div class="en-due"><strong>Sundays, 12:00 to 1:00 PM Pacific</strong><br>January 10 to February 28, on Google Meet</div><h3 class="en-h3">What happens next</h3><div class="list"><ul>'
				+ '<li><span>A confirmation and your signed agreement are on their way to <strong>' + e(b.parentEmail) + '</strong>.</span></li>'
				+ '<li><span>I\'ll email the meeting link by the end of Saturday, January 9.</span></li>'
				+ '<li><span>Register for the March 6 SAT on the College Board\'s website if you haven\'t yet.</span></li></ul></div><p class="en-sub en-gap">Questions? Email ' + MAIL + '.</p>');
			var done = 'lc_class_done_' + b.id, isNew = true;
			try { isNew = !localStorage.getItem(done); localStorage.setItem(done, '1'); sessionStorage.removeItem(KEY); } catch (err) { }
			if (isNew) {
				track('purchase', { transaction_id: b.id, currency: 'USD', value: b.value, items: ITEM });
				if (typeof gtag === 'function' && !window.LC_INTERNAL) gtag('event', 'conversion', { send_to: C.ADS.enroll, value: b.value, currency: 'USD', transaction_id: b.id });
			}
		}).catch(function () {
			view('Almost there', '<p class="en-sub">This page couldn\'t confirm your sign-up. If you paid, it finishes on its own within 15 minutes and you\'ll get an email. Questions? Email ' + MAIL + '.</p>');
		});
	}
	function scrollTo() { var x = document.getElementById('signup'); if (x) x.scrollIntoView(); }
	function start(message) {
		if (Date.now() >= C.classClosesMs()) { ended('closed'); return; }
		root.innerHTML = '<div class="en-spin" aria-hidden="true"></div>';
		api(null, 'action=class-config').then(function (r) {
			if (!r.ok) throw new Error(r.error);
			nowMs = r.nowMs;
			if (r.closed) ended('closed'); else if (r.full) ended('full'); else form(r, message);
			if (message) scrollTo();
		}).catch(function () { root.innerHTML = '<p class="en-sub">Online sign-up isn\'t available right now. Please email me at ' + MAIL + ' and I\'ll help you sign up.</p>'; });
	}
	var q = new URLSearchParams(window.location.search);
	if (q.get('session_id')) confirmView(q.get('session_id'));
	else if (q.get('canceled')) {
		S.agree = false; save();
		var again = function () { start('Payment canceled. Nothing was charged. You can pick up where you left off.'); };
		track('checkout_canceled');
		if (window.history.replaceState) window.history.replaceState(null, '', window.location.pathname);
		api({ action: 'class-release', signupId: q.get('canceled') }).then(again, again);
	} else start();
})();
