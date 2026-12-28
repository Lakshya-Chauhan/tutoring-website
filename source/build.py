#!/usr/bin/env python3
"""Regenerates every page in ../docs from the content below. Run: python3 build.py
Edit site.css / site.js here, then run this to copy them into docs/assets."""
import hashlib, json, os, shutil

BASE = "https://lakshyachauhantutoring.com"
EMAIL = "lakshya@lakshyachauhantutoring.com"
CAL = "https://calendly.com/lakshya-lakshyachauhantutoring/30min"
OUT = os.path.join(os.path.dirname(__file__), "..", "docs")
TODAY = "2026-12-28"
# The enrollment back office (Google Apps Script web app URL). Set in enroll_api.txt or the ENROLL_API env var.
ENROLL_LIVE = os.environ.get("ENROLL_LIVE", "1") != "0"
ENROLL_API = os.environ.get("ENROLL_API") or (open(os.path.join(os.path.dirname(__file__), "enroll_api.txt")).read().strip() if os.path.exists(os.path.join(os.path.dirname(__file__), "enroll_api.txt")) else "")

def ver(name):
    """Short fingerprint added to css/js addresses, so visitors never mix old and new files after an update."""
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), name), "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()[:10]

ENVELOPE = ('<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M37.5,12.6l-17.5,11.9L2.5,12.6c-.2-.1-.3-.2-.5-.2v-2.7c0-.8.6-1.4,1.4-1.4h33.1c.8,0,1.4.6,1.4,1.4v2.7c-.2,0-.4,0-.5.2ZM19.5,26.3c.2.1.3.2.5.2s.4,0,.5-.2l17.5-11.9v16.9c0,.8-.6,1.4-1.4,1.4H3.4c-.8,0-1.4-.6-1.4-1.4V14.4l17.5,11.9Z"/></svg>')

PAGES_NAV = [("sat", "sat-prep/", "1-on-1 SAT Prep"), ("act", "act-prep/", "1-on-1 ACT Prep"), ("math", "math-tutoring/", "1-on-1 Math Tutoring"), ("class", "sat-class/", "Group SAT Class")]
# Every Enroll button says which service it is for, so /enroll/ opens the right form (see signup.js)
ENROLL_Q = {"sat": "?subject=sat", "act": "?subject=act", "math": "?subject=math", "class": "?subject=group-sat"}

# ---------------------------------------------------------------- shared FAQ answers
FAQ_ONLINE = ("How do online sessions work?",
              "Private sessions are live and one-on-one over Google Meet. The Group SAT Class is a live group class. All your student needs is a computer with a camera and microphone.")
FAQ_CONSULT = ("What happens in the free consultation?",
               "It's a 30-minute call where we talk about your student's goals, current scores or grades, and schedule. There's no obligation to sign up.")
FAQ_COST = ("How much does tutoring cost?",
            "1-on-1 plans start at $71 per hour. The rate depends on how many hours you book each month and whether you pay monthly or upfront. Use the cost calculator above for an estimate.")
def faq_enroll(depth):
    return ("Can I sign up online?",
            f"Yes. <a href=\"{rel(depth)}enroll/\">Enroll online</a> in about five minutes: tell me about your student, choose hours per week, and mark the times that work. I'll plan the best schedule around my calendar. Then you sign the agreement and pay securely through Stripe. If you'd rather talk first, book a free consultation.")


FAQ_LENGTH = ("How long are sessions?",
              "Sessions run 1 to 2 hours. Most students do 1 to 3 hours a week, split into sessions that fit both our schedules.")


def rel(depth):
    return "../" * depth


def esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def head(p, depth):
    url = BASE + "/" + p["path"]
    r = rel(depth)
    ld = [p["schema"]]
    if p.get("faq"):
        ld.append({
            "@context": "https://schema.org", "@type": "FAQPage",
            "mainEntity": [{"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": strip_tags(a)}} for q, a in p["faq"]],
        })
    ld_html = "\n".join('<script type="application/ld+json">' + json.dumps(x, ensure_ascii=False) + "</script>" for x in ld)
    robots = '<meta name="robots" content="noindex">\n' if p.get("noindex") else ""
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only">
<title>{esc(p['title'])}</title>
<meta name="description" content="{esc(p['desc'])}">
{robots}<link rel="canonical" href="{url}">
<meta property="og:site_name" content="Lakshya Chauhan Tutoring">
<meta property="og:title" content="{esc(p['title'])}">
<meta property="og:description" content="{esc(p['desc'])}">
<meta property="og:type" content="website">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{BASE}/assets/card.jpg">
<meta property="og:image:width" content="1280">
<meta property="og:image:height" content="800">
<meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:ital,wght@0,300;0,400;0,700;0,900;1,900&amp;display=swap">
<link rel="stylesheet" href="{r}assets/site.css?v={ver("site.css")}">
<script>
/* Google Analytics + Google Ads. Only runs on the live domain, so previews and local copies send nothing.
   Your own devices: open any page once with ?internal=1 and that browser is marked as yours (?internal=0 undoes it).
   Marked browsers don't load Google's tags at all, so your own visits, test bookings and test enrollments never
   show up in Analytics or count as Google Ads conversions. (Analytics' Internal Traffic filter, which drops
   anything tagged traffic_type=internal, stays on as a backstop.) */
window.dataLayer = window.dataLayer || [];
function gtag() {{ dataLayer.push(arguments); }}
window.LC_INTERNAL = false;
(function () {{
	if (!/(^|\\.)lakshyachauhantutoring\\.com$/.test(location.hostname)) return;
	try {{
		var m = /[?&]internal=([01])(&|$)/.exec(location.search);
		if (m) {{
			if (m[1] === '1') localStorage.setItem('lc_internal', '1'); else localStorage.removeItem('lc_internal');
			var q = location.search.replace(/([?&])internal=[01](&|$)/, function (a, p, e) {{ return e ? p : ''; }}).replace(/[?&]$/, '');
			history.replaceState(null, '', location.pathname + q + location.hash);
		}}
		window.LC_INTERNAL = localStorage.getItem('lc_internal') === '1';
	}} catch (e) {{}}
	if (window.LC_INTERNAL) return;
	var s = document.createElement('script');
	s.async = true;
	s.src = 'https://www.googletagmanager.com/gtag/js?id=G-9JPQND9CRB';
	document.head.appendChild(s);
	gtag('js', new Date());
	gtag('config', 'G-9JPQND9CRB');
	gtag('config', 'AW-18617309839');
}})();
</script>
{ld_html}
</head>
"""


def strip_tags(s):
    import re
    return re.sub(r"<[^>]+>", "", s).replace("&amp;", "&")


def subnav(key, depth):
    r = rel(depth)
    parts = []
    home = '<a href="%s">Home</a>' % (r or "./") if key != "home" else '<span aria-current="page">Home</span>'
    parts.append(home)
    for k, path, label in PAGES_NAV:
        if k == key:
            parts.append('<span aria-current="page">%s</span>' % label)
        else:
            parts.append('<a href="%s%s">%s</a>' % (r, path, label))
    return '<nav class="subnav" aria-label="Pages">' + '<span class="sep">·</span>'.join(parts) + "</nav>"


def calc_html(p):
    c = p["calc"]
    attrs = ' data-mode="%s"' % c.get("mode", "test")
    if c.get("mode") == "months":
        attrs += ' data-default-months="%d"' % c.get("default_months", 3)
        label = "Plan length"
    else:
        attrs += ' data-tests="%s" data-default="%s"' % (c.get("tests", "all"), c.get("default", "sat-2027-03"))
        label = "Test date"
    return f"""<div id="lcc"{attrs}>
<p class="lcc-h">1-on-1 Price Estimate</p>
<div class="lcc-block"><label class="lcc-lbl" for="lcc-test">{label}</label><select id="lcc-test"></select></div>
<span class="lcc-lbl">Plan</span>
<div class="lcc-tiers" role="radiogroup" aria-label="Tutoring plan">
<div class="lcc-opt lcc-tier" role="radio" tabindex="0" aria-checked="false" data-i="0"><p class="lcc-tn">Starter</p><p class="lcc-tc">1 hour a week</p><p class="lcc-tp">$85/hr</p></div>
<div class="lcc-opt lcc-tier on" role="radio" tabindex="0" aria-checked="true" data-i="1"><span class="lcc-badge">Most popular</span><p class="lcc-tn">Standard</p><p class="lcc-tc">2 hours a week</p><p class="lcc-tp">$80/hr</p></div>
<div class="lcc-opt lcc-tier" role="radio" tabindex="0" aria-checked="false" data-i="2"><p class="lcc-tn">Intensive</p><p class="lcc-tc">3 hours a week</p><p class="lcc-tp">$75/hr</p></div>
</div>
<div class="lcc-block"><span class="lcc-lbl">How to pay</span>
<div class="lcc-pay" role="radiogroup" aria-label="Payment plan">
<div class="lcc-opt lcc-payopt on" role="radio" tabindex="0" aria-checked="true" data-p="monthly"><p class="lcc-pl">Pay monthly</p><p class="lcc-ps">Billed each month</p></div>
<div class="lcc-opt lcc-payopt" role="radio" tabindex="0" aria-checked="false" data-p="up"><p class="lcc-pl">Pay upfront</p><p class="lcc-ps" id="lcc-upsub">Save $5 an hour</p></div>
</div></div>
<p class="lcc-sum" id="lcc-sum"></p>
<div class="lcc-cards" id="lcc-cards"></div>
{'<p class="lcc-go"><a id="lcc-enroll" href="' + rel(p["path"].count("/")) + 'enroll/">Enroll in this plan</a></p>' if ENROLL_LIVE else ''}
</div>"""


def email_btn():
    return f'<ul class="btns"><li><a class="btn" href="mailto:{EMAIL}"><span class="label">Email Me</span>{ENVELOPE}</a></li></ul>'


def blocks(title, items):
    """Bold heading + paragraph blocks, spaced like the original FAQ/subjects text."""
    out = ['<div class="t">']
    if title:
        out.append(f'<div class="p"><h2><strong>{title}</strong></h2></div>')
    for h, body in items:
        tag = "h3" if title else "h2"
        out.append(f'<div class="p"><{tag}><strong>{h}</strong></{tag}><p>{body}</p></div>')
    out.append("</div>")
    return "\n".join(out)


def page_html(p):
    depth = p["path"].count("/")
    r = rel(depth)
    key = p["key"]
    cal_url = CAL + "?utm_source=website&utm_content=" + key
    parts = [head(p, depth), f'<body data-page="{key}" data-api="{ENROLL_API}">', '<div class="site-wrapper"><main class="site-main"><div class="inner">']
    # Top bar on every page: the Enroll pill is always visible; consult and price buttons join it after
    # the visitor scrolls past the calendar and the calculator on pages that have them.
    here = key == "enroll"
    pill = (f'<a class="lcn-enroll{" here" if here else ""}" href="{r}enroll/{ENROLL_Q.get(key, "")}"' + (' aria-current="page"' if here else '') + '><span class="l">Enroll now</span><span class="s">Enroll</span></a>') if ENROLL_LIVE else ''
    extra = '' if p.get("simple") else '<button type="button" class="lcn-sec" data-go="calc" tabindex="-1"><span class="l">Estimate your cost</span><span class="s">Prices</span></button><button type="button" class="lcn-pri" data-go="book" tabindex="-1"><span class="l">Book a free consultation</span><span class="s">Free consult</span></button>'
    parts.insert(2, f"""<div id="lcnav" class="show{' simple' if p.get('simple') else ''}" role="navigation" aria-label="Quick links"><div class="lcn-in"><a class="lcn-brand" href="{r or './'}">Lakshya Chauhan Tutoring</a>{extra}{pill}</div></div>""")
    parts.append(subnav(key, depth))
    if p.get("simple"):
        parts.append(p["body"])
    elif key == "home":
        parts.append(p["body"].replace("@@CAL@@", f'<div class="embed" id="book"><div class="calendly-inline-widget" data-url="{cal_url}" data-resize="true"></div></div>').replace("@@CALC@@", calc_html(p)))
        parts.append('<h2 class="cl-h2">Frequently asked questions</h2>' + blocks(None, p["faq"]).replace("<h2>", "<h3>").replace("</h2>", "</h3>"))
        parts.append(f'<p class="t">{p["signoff"]}</p>')
        parts.append('<p class="t">Warmly,<br>Lakshya</p>')
        parts.append(email_btn())
    else:
        parts.append(f'<h1 class="t headline"><strong>{p["h1"]}</strong></h1>')
        parts.append(f'<div class="cols price"><div><p class="t">{p["lead"]}</p></div><div><p class="t big"><em><strong>$71 per hour</strong></em></p></div></div>')
        parts.append(f'<p class="t">{p["now"]}</p>')
        if key == "sat":
            parts.append(f'<p class="t"><span data-class-open><strong>Prefer a class?</strong> High achiever, stuck below 1500? The Group SAT Class runs Sundays from January 10 and costs $299 total. <a href="{r}sat-class/">See the class</a></span></p>')
        parts.append(f'<div class="embed" id="book"><div class="calendly-inline-widget" data-url="{cal_url}" data-resize="true"></div>\n{calc_html(p)}</div>')
        svc = dict((k, l) for k, _, l in PAGES_NAV).get(key, "")
        if ENROLL_LIVE: parts.append(f'<div class="cta-enroll"><p><strong>Ready to start {svc}?</strong> Enroll online in about five minutes. I\'ll plan the best weekly times around both our schedules.</p><a class="btn" href="{r}enroll/{ENROLL_Q.get(key, "")}">Enroll online</a></div>')
        parts.append(f'<div class="cols me"><div><span class="photo"><img src="{r}assets/lakshya.jpg" width="381" height="381" alt="Lakshya Chauhan"></span></div><div>{email_btn()}</div></div>')
        parts.append(p["body"])
        parts.append(blocks("Frequently asked questions", p["faq"]))
        parts.append(f'<p class="t">{p["signoff"]}</p>')
        parts.append('<p class="t">Warmly,<br>Lakshya</p>')
        parts.append(email_btn())
    # footer
    links = [f'<a href="{r}{path}">{label}</a>' for k, path, label in PAGES_NAV if k != key]
    if key != "home":
        links.insert(0, f'<a href="{r or "./"}">Home</a>')
    if key != "enroll" and ENROLL_LIVE:
        links.append(f'<a href="{r}enroll/">Enroll</a>')
    if key != "privacy":
        links.append(f'<a href="{r}privacy/">Privacy Policy</a>')
    parts.append('<footer class="t foot">' + '<span class="sep">·</span>'.join(links) + "</footer>")
    parts.append("</div></main></div>")
    if not p.get("simple"):
        parts.append('<script src="https://assets.calendly.com/assets/external/widget.js" async></script>')
    if not p.get("simple"):
        parts.append(f'<script src="{r}assets/core.js?v={ver("core.js")}" defer></script>')
    parts.append(f'<script src="{r}assets/site.js?v={ver("site.js")}" defer></script>')
    for js in p.get("scripts", []):
        parts.append(f'<script src="{r}assets/{js}?v={ver(js)}" defer></script>')
    parts.append("</body>\n</html>\n")
    return "\n".join(parts)


def service_schema(name, desc, url, service_type):
    return {
        "@context": "https://schema.org", "@type": "Service",
        "name": name, "serviceType": service_type, "description": desc, "url": url,
        "areaServed": {"@type": "Country", "name": "United States"},
        "availableChannel": {"@type": "ServiceChannel", "serviceUrl": url, "name": "Live online sessions over Google Meet"},
        "provider": {"@type": "Person", "name": "Lakshya Chauhan", "email": EMAIL, "url": BASE + "/",
                     "affiliation": {"@type": "CollegeOrUniversity", "name": "University of Washington"}},
        "offers": {"@type": "Offer", "priceCurrency": "USD", "price": "71",
                   "description": "Plans from $71 per hour. Free 30-minute consultation."},
    }


INTRO_BASE = ("I study Computer Science at the University of Washington, and I scored in the 99th percentile on both "
              "the SAT and the ACT.")
ROSTER = ("Every private lesson is one-on-one and built around your student: their scores, where they get stuck, and how they "
          "learn best. I keep my roster small on purpose, so I can follow each student's progress closely and assign "
          "practice between sessions.")

# ================================================================ HOME
home_faq = [
    ("Should we choose 1-on-1 or the group class?", "Choose 1-on-1 if your student wants a plan built around their own scores, flexible times, or help with the ACT or math. Choose the group class if they already score about 1350 or higher on the SAT and want regular practice on the hardest questions at a lower cost. If you're not sure, book a free consultation and I'll tell you honestly which one fits."),
    ("How do online sessions work?", "Everything is live on Google Meet. All your student needs is a computer with a camera and microphone. Private sessions are one-on-one, and the Group SAT Class has up to 20 students."),
    ("How much does it cost?", "1-on-1 plans start at $71 per hour, depending on how many hours you book and whether you pay monthly or upfront. The Group SAT Class is $299 total for eight classes."),
    ("What happens in the free consultation?", "It's a 30-minute call where we talk about your student's goals, current scores or grades, and schedule. There's no obligation to sign up."),
    ("Can I enroll without a consultation?", "Yes. <a href=\"enroll/\">Enroll online</a> in about five minutes. For 1-on-1, you choose your hours and times and I'll plan the best schedule. For the group class, the times are set. Either way, you sign the agreement and pay securely through Stripe."),
    ("When should we start?", "For the SAT or ACT, ideally two to three months before test day. For math, any time during the school year works."),
]
def pick(path, q, name, line):
    return f'<li><div><strong>{name}</strong><span>{line}</span></div><p><a href="{path}">Details</a><a class="go" href="enroll/{q}">Enroll<span class="vh"> in {name}</span></a></p></li>'
home = dict(
    key="home", path="",
    title="Online SAT Prep, ACT Prep & Math Tutoring | Lakshya Chauhan Tutoring",
    desc="1-on-1 online SAT prep, ACT prep, and math tutoring, plus a live Group SAT Class, from a 99th-percentile SAT & ACT scorer. Book a free 30-minute consultation.",
    calc=dict(mode="test", tests="all", default="sat-2027-03"),
    faq=home_faq,
    signoff="If you have any questions, book a free consultation or email me. I'd love to hear from you.",
    schema=service_schema("Online SAT prep, ACT prep and math tutoring",
                          "One-on-one online tutoring for the SAT, ACT, PSAT and middle and high school math, plus a live group SAT class.",
                          BASE + "/", "Tutoring"),
    body=f"""<div class="hm-top"><div><h1 class="hm-h1">Online SAT Prep, ACT Prep &amp; Math Tutoring</h1>
<p class="t hm-lead">I'm Lakshya. I study Computer Science at the University of Washington, and I scored in the 99th percentile on both the SAT and the ACT. Work with me 1-on-1, or join a live SAT class.</p></div>
<img class="hm-photo" src="assets/lakshya.jpg" width="381" height="381" alt="Lakshya Chauhan"></div>
<p class="hm-btns"><a class="btn hm-main" href="enroll/">Enroll now</a><a class="btn hm-alt" href="#book">Book a free consultation</a></p>

<section class="hm-pick" aria-label="Services">
<div class="hm-one"><h2>1-on-1 tutoring</h2><p class="hm-price"><em>$71</em> per hour and up</p>
<p class="d">Private lessons planned around your student's scores and schedule.</p>
<ul>{pick("sat-prep/", "?subject=sat", "1-on-1 SAT Prep", "Digital SAT and PSAT")}{pick("act-prep/", "?subject=act", "1-on-1 ACT Prep", "Every section, with a focus on timing")}{pick("math-tutoring/", "?subject=math", "1-on-1 Math Tutoring", "Pre-Algebra to Precalculus")}</ul></div>
<div class="hm-grp"><h2>Group SAT Class</h2><p class="hm-price"><em>$299</em> for all eight classes</p>
<p class="d">High achiever, stuck below 1500? A live class on the hardest questions, for students scoring about 1350 or higher.</p>
<p class="d"><strong>Sundays, 12&ndash;1 PM Pacific</strong><br>January 10 to February 28, before the March 6 SAT</p>
<p class="d" data-class-open>Register by January 8</p>
<p class="hm-gb"><a class="btn" data-class-cta href="enroll/?subject=group-sat">Enroll in the class</a><a class="more" href="sat-class/">Details</a></p></div>
</section>

<h2 class="cl-h2">Which one fits your student?</h2>
<table class="cl-table hm-table"><thead><tr><td></td><th scope="col">1-on-1 tutoring</th><th scope="col">Group SAT Class</th></tr></thead><tbody>
<tr><th scope="row">Best for</th><td>Any starting score, or a specific weak spot</td><td>SAT scores of about 1350 or higher</td></tr>
<tr><th scope="row">Subjects</th><td>SAT, PSAT, ACT, and math</td><td>The SAT's hardest questions</td></tr>
<tr><th scope="row">Schedule</th><td>1 to 3 hours a week, at times that work for you</td><td>Sundays, 12 to 1 PM Pacific</td></tr>
<tr><th scope="row">Price</th><td>$71 to $85 per hour</td><td>$299 total</td></tr>
<tr><th scope="row">Start</th><td>Any time</td><td>January 10</td></tr>
</tbody></table>

<h2 class="cl-h2">Not sure? Let's talk first.</h2>
<p class="t">Pick a time for a free 30-minute consultation. We'll go over your student's goals and scores, and I'll tell you which option fits. There's no obligation.</p>
@@CAL@@
@@CALC@@
<h2 class="cl-h2">How I teach</h2>
<p class="t">I help students learn the material and stay calm and focused under time pressure. {ROSTER}</p>""",
)

# ================================================================ SAT
sat_faq = [
    ("When should my student start SAT prep?", "Ideally two to three months before test day. That leaves time to take a practice test, work on the weak spots, and take another practice test before the real one."),
    ("How many sessions will we need?", "It depends on the starting score, the goal, and how much time is left before the test. Most students do 1 to 3 hours a week. We'll set a plan together in the free consultation."),
    ("Can you guarantee a score?", "No honest tutor can promise a specific score. What I can promise is a plan built around your student's own practice-test results, focused practice between sessions, and an honest read on progress along the way."),
    ("Do you also prep for the ACT?", "Yes. If your student hasn't picked a test yet, we can talk through the SAT and ACT in the consultation. <a href=\"../act-prep/\">More about ACT prep</a>"),
    FAQ_ONLINE, FAQ_COST,
] + ([faq_enroll(1)] if ENROLL_LIVE else [])
sat = dict(
    key="sat", path="sat-prep/",
    title="Online SAT Prep & SAT Tutoring, 1-on-1 | Lakshya Chauhan Tutoring",
    desc="Private, 1-on-1 online SAT tutoring for the digital SAT and PSAT from a 99th-percentile SAT scorer. Plans from $71 per hour. Book a free 30-minute consultation.",
    h1="1-on-1 SAT Prep &amp; SAT Tutoring (Online)",
    lead="Book a FREE 30-minute SAT consultation with a 99th-percentile SAT scorer. Plans from",
    now="Now preparing students for the March SAT.",
    calc=dict(mode="test", tests="sat", default="sat-2027-03"),
    faq=sat_faq,
    signoff="Pick a time at the top of the page for a free 30-minute SAT consultation, or email me with any questions. I'd love to hear from you.",
    schema=service_schema("1-on-1 online SAT prep and SAT tutoring",
                          "Private, one-on-one online tutoring for the digital SAT and PSAT, built around each student's practice-test results.",
                          BASE + "/sat-prep/", "SAT tutoring"),
    body=f"""<h2 class="t"><strong>Hi, I'm Lakshya.</strong></h2>
<p class="t">{INTRO_BASE} I tutor the digital SAT one-on-one, and I help students learn the material and stay calm and focused under time pressure.</p>
<p class="t">SAT prep covers both sections of the test:</p>
<div class="list"><ul>
<li><span><strong>Math:</strong> algebra, advanced math, problem-solving and data analysis, and geometry and trigonometry</span></li>
<li><span><strong>Reading &amp; Writing:</strong> reading short passages for meaning and structure, grammar and punctuation, and revising writing</span></li>
<li><span><strong>Strategy:</strong> pacing, when to skip and come back, using the built-in Desmos calculator, and a plan for test day</span></li>
</ul></div>
<p class="t">{ROSTER}</p>
{blocks(None, [
    ("Start with a practice test", "We begin with an official full-length practice test in Bluebook, the College Board's testing app, so we know exactly where your student's points are being lost."),
    ("A plan built around the results", "Sessions go after the question types that cost the most points, in both Math and Reading &amp; Writing, instead of re-teaching what your student already knows."),
    ("Practice between sessions", "I assign targeted practice between sessions and we review it together, so progress carries over from week to week."),
    ("Pacing for the adaptive test", "Each section of the digital SAT has two modules, and the second one adapts to how the first went. We practice pacing across both modules so your student isn't rushing at the end."),
    ("<span id=\"psat\">PSAT prep</span>", "Younger students can prep for the PSAT/NMSQT or PSAT 10 the same way. It uses the same format as the SAT, so the work carries straight over."),
    ("About the digital SAT", "The SAT is taken on a laptop or tablet in the Bluebook app. It has two sections, Reading &amp; Writing and Math, takes about 2 hours and 14 minutes, and is scored from 400 to 1600."),
])}""",
)

# ================================================================ ACT
act_faq = [
    ("Should my student take the ACT or the SAT?", "Many colleges accept either. A practice test of each usually makes the better fit clear, and we can talk it through in the free consultation. <a href=\"../sat-prep/\">More about SAT prep</a>"),
    ("Should my student take the Science section?", "It depends on the colleges on your student's list. Science is optional now and doesn't count toward the composite, so we'll decide together early on."),
    ("When should my student start ACT prep?", "Ideally two to three months before test day. That leaves time for a practice test, focused work on weak spots, and another practice test before the real one."),
    ("Can you guarantee a score?", "No honest tutor can promise a specific score. What I can promise is a plan built around your student's own practice-test results, focused practice between sessions, and an honest read on progress along the way."),
    FAQ_ONLINE, FAQ_COST,
] + ([faq_enroll(1)] if ENROLL_LIVE else [])
act = dict(
    key="act", path="act-prep/",
    title="Online ACT Prep & ACT Tutoring, 1-on-1 | Lakshya Chauhan Tutoring",
    desc="Private, 1-on-1 online ACT tutoring for English, Math, Reading and Science from a 99th-percentile ACT scorer. Plans from $71 per hour. Book a free 30-minute consultation.",
    h1="1-on-1 ACT Prep &amp; ACT Tutoring (Online)",
    lead="Book a FREE 30-minute ACT consultation with a 99th-percentile ACT scorer. Plans from",
    now="Now preparing students for the February ACT.",
    calc=dict(mode="test", tests="act", default="act-2027-02"),
    faq=act_faq,
    signoff="Pick a time at the top of the page for a free 30-minute ACT consultation, or email me with any questions. I'd love to hear from you.",
    schema=service_schema("1-on-1 online ACT prep and ACT tutoring",
                          "Private, one-on-one online tutoring for the ACT: English, Math, Reading, and the optional Science section.",
                          BASE + "/act-prep/", "ACT tutoring"),
    body=f"""<h2 class="t"><strong>Hi, I'm Lakshya.</strong></h2>
<p class="t">{INTRO_BASE} I tutor the ACT one-on-one, and I help students learn the material and stay calm and focused under time pressure.</p>
<p class="t">ACT prep covers every section of the test:</p>
<div class="list"><ul>
<li><span><strong>English:</strong> grammar, punctuation, and how to improve a passage</span></li>
<li><span><strong>Math:</strong> pre-algebra through trigonometry, at the ACT's pace</span></li>
<li><span><strong>Reading:</strong> finding answers in the passage quickly and accurately</span></li>
<li><span><strong>Science (optional):</strong> reading charts, graphs, and experiments</span></li>
</ul></div>
<p class="t">{ROSTER}</p>
{blocks(None, [
    ("Start with a practice test", "We begin with a full-length practice test so we know exactly which sections and question types are costing your student points."),
    ("Timing comes first", "The ACT gives more time per question than it used to, but timing is still where most students lose points. We practice pacing section by section until it feels steady."),
    ("Go after the costly question types", "Sessions focus on the question types that cost your student the most points, instead of re-teaching what they already know."),
    ("Practice between sessions", "I assign targeted practice between sessions and we review it together, so progress carries over from week to week."),
    ("About the ACT", "The ACT has three required sections, English, Math, and Reading, plus optional Science and Writing. The composite score, from 1 to 36, is the average of English, Math, and Reading."),
])}""",
)

# ================================================================ MATH
math_faq = [
    ("What grades do you work with?", "Middle and high school, from Pre-Algebra through Precalculus."),
    ("Do you help with homework?", "Yes. We often work from your student's own homework and upcoming tests, but the goal is for them to understand the steps well enough to do the next problem on their own."),
    ("Do you tutor Calculus?", "Right now I tutor through Precalculus."),
    ("When should we start?", "Any time during the school year works. Starting a few weeks before a big test or the end of a grading period gives the most room to help."),
    FAQ_ONLINE, FAQ_COST,
] + ([faq_enroll(1)] if ENROLL_LIVE else [])
math_ = dict(
    key="math", path="math-tutoring/",
    title="Online Math Tutor: Pre-Algebra to Precalculus, 1-on-1 | Lakshya Chauhan Tutoring",
    desc="1-on-1 online math tutoring for grades 6 to 12: Pre-Algebra, Algebra I, Geometry, Algebra II, and Precalculus. Plans from $71 per hour. Book a free 30-minute consultation.",
    h1="1-on-1 Math Tutoring: Pre-Algebra to Precalculus (Online)",
    lead="Book a FREE 30-minute math consultation with a UW Computer Science student and 99th-percentile SAT &amp; ACT scorer. Plans from",
    now="Help for middle and high school math, grades 6 to 12.",
    calc=dict(mode="months", default_months=3),
    faq=math_faq,
    signoff="Pick a time at the top of the page for a free 30-minute consultation, or email me with any questions. I'd love to hear from you.",
    schema=service_schema("1-on-1 online math tutoring, Pre-Algebra to Precalculus",
                          "One-on-one online math tutoring for middle and high school students: Pre-Algebra, Algebra I, Geometry, Algebra II, and Precalculus.",
                          BASE + "/math-tutoring/", "Math tutoring"),
    body=f"""<h2 class="t"><strong>Hi, I'm Lakshya.</strong></h2>
<p class="t">{INTRO_BASE} I help middle and high school students understand their math class, so homework and tests stop feeling like guesswork.</p>
<p class="t">I tutor these courses:</p>
<div class="list"><ul>
<li><span><strong>Pre-Algebra:</strong> fractions, ratios, negative numbers, and first equations</span></li>
<li><span><strong>Algebra I:</strong> linear equations, graphing, systems, and quadratics</span></li>
<li><span><strong>Geometry:</strong> proofs, triangles, circles, area, and volume</span></li>
<li><span><strong>Algebra II:</strong> functions, polynomials, exponents and logarithms</span></li>
<li><span><strong>Precalculus:</strong> trigonometry, function behavior, and the groundwork for Calculus</span></li>
</ul></div>
<p class="t">{ROSTER}</p>
{blocks(None, [
    ("Work from what's happening in class", "Sessions follow your student's own class: homework, upcoming quizzes and tests, and the topics that didn't click the first time."),
    ("Understanding, not just answers", "We focus on the ideas behind each problem, so your student can handle the next one on their own instead of memorizing steps."),
    ("Fill the gaps underneath", "When a struggle comes from an earlier topic, we go back and fix that first. A shaky foundation is often the real reason a new unit feels hard."),
    ("Practice between sessions", "I assign short practice between sessions and we review it together, so progress carries over from week to week."),
])}""",
)

# ================================================================ PRIVACY
privacy = dict(
    key="privacy", path="privacy/", simple=True,
    title="Privacy Policy | Lakshya Chauhan Tutoring",
    desc="How Lakshya Chauhan Tutoring collects and uses information when you visit the site or book a session.",
    schema={"@context": "https://schema.org", "@type": "WebPage", "name": "Privacy Policy", "url": BASE + "/privacy/"},
    body=f"""<h1 class="t"><strong>Privacy Policy</strong></h1>
<p class="t">Last updated: December 28, 2026</p>
<div class="t">
<div class="p"><p>This website is run by Lakshya Chauhan (Lakshya Chauhan Tutoring). This policy explains what information is collected when you visit the site or book a session, and how it is used.</p></div>
<div class="p"><h2><strong>Information you give me</strong></h2><p>When you book a consultation through Calendly or email me, I receive the details you provide, such as your name, email address, phone number, and notes about your student's goals. Payments are processed by Stripe. I don't see or store your full card details.</p></div>
<div class="p"><h2><strong>Online enrollment</strong></h2><p>When you enroll online, I collect the student's name, grade, goals, and scores you enter; the parent or guardian's name, email, and phone; your student's email if you add it; the times that work for you; and your typed signature on the tutoring agreement. This is stored in my Google account to schedule classes and keep a record of the agreement. Payments are handled by Stripe, and I never see your full card number.</p></div>
<div class="p"><h2><strong>Group classes</strong></h2><p>When you sign up for the Group SAT Class, I collect the same kinds of details and your signed class agreement. Classes are recorded, including video, audio, chat, and shared screens. Recordings are stored in my Google account and shared only with enrolled families.</p></div>
<div class="p"><h2><strong>Information collected automatically</strong></h2><p>This site uses Google Analytics and Google Ads. They use cookies to measure visits and ad performance, such as which pages are viewed and whether a consultation was booked. To measure ads, contact details from bookings may be shared with Google in a hashed (scrambled) form. You can opt out of Google Analytics with the <a href="https://tools.google.com/dlpage/gaoptout">Google Analytics opt-out add-on</a> and manage ad personalization in <a href="https://adssettings.google.com">Google's ad settings</a>.</p></div>
<div class="p"><h2><strong>How information is used</strong></h2><p>To schedule and run sessions, communicate with you about tutoring, send invoices, and improve this site and its ads. I don't sell your personal information.</p></div>
<div class="p"><h2><strong>Sharing</strong></h2><p>Information is shared only with the services that run this business: my website host, Calendly (scheduling), Google (analytics, ads, email, and Google Meet), and Stripe (payments), or when required by law.</p></div>
<div class="p"><h2><strong>Students under 13</strong></h2><p>This site is meant for parents, guardians, and students 13 and older. Bookings for younger students should be made by a parent or guardian.</p></div>
<div class="p"><h2><strong>Your choices</strong></h2><p>You can ask me to see, correct, or delete your information at any time by emailing me.</p></div>
<div class="p"><h2><strong>Contact</strong></h2><p><a href="mailto:{EMAIL}">{EMAIL}</a></p></div>
</div>""",
)

# ================================================================ ENROLL
enroll = dict(
    key="enroll", path="enroll/", simple=True, scripts=["core.js", "enroll.js", "class.js", "signup.js"], noindex=not ENROLL_LIVE,
    title="Enroll Online: 1-on-1 Tutoring & Group SAT Class | Lakshya Chauhan Tutoring",
    desc="Enroll in 1-on-1 SAT prep, ACT prep, or math tutoring, or the Group SAT Class. Choose your plan, sign the agreement, and pay securely online.",
    schema={"@context": "https://schema.org", "@type": "WebPage", "name": "Enroll online", "url": BASE + "/enroll/"},
    body=f"""<h1 class="cl-h2 su-top">Enroll online</h1>
<div id="signup" data-api="{ENROLL_API}"><noscript><p>Online enrollment needs JavaScript. Please <a href="mailto:{EMAIL}">email me</a> instead.</p></noscript></div>""",
)

# ================================================================ SAT CLASS (group class; dates, price and agreement live in core.js)
class_faq = [
    ("Do you guarantee a 1500?", "No honest teacher can promise a specific score. This class gives your student focused practice on the questions that separate a good score from a great one."),
    ("What does the $299 include?", "All eight live classes, the recordings, all written class materials, and seven sets of practice problems with answer keys. There are no other fees from me. SAT registration is separate, through the College Board."),
    ("Is homework required?", "No. The practice problems are optional, but I recommend them because we spend 25 minutes of the next class going over them."),
    ("Can we join late?", "No. Registration closes at 11:59 PM Pacific on Friday, January 8."),
    ("Can we get a refund?", "No. All payments are final, so please make sure the dates and level work for your student before you pay. The only exception is if too few students register for the class to run."),
    ("What if too few students register?", "I need at least 3 registered students by the time registration closes on January 8. If we don't get there, the class won't run. I'll let you know by the end of January 9 and refund your full payment."),
    ("Are classes recorded?", "Yes. Recordings go only to enrolled families. Your student can keep their camera and microphone off and use just a first name."),
    ("Do we need to register for the SAT ourselves?", "Yes. Regular registration for the March 6 test closes February 19, but nearby test centers can fill up, so register soon."),
    ("Can my student get 1-on-1 help too?", "Yes. Private sessions are separate, and you can <a href=\"../sat-prep/\">see plans here</a>."),
]
CLASS_TOPICS = [("January 10", "Hard algebra: systems and equations with unknown constants"), ("January 17", "Reading: inference and choosing the best evidence"),
                ("January 24", "Advanced math: quadratics, exponentials, and polynomials"), ("January 31", "Writing: punctuation, sentence structure, and transitions"),
                ("February 7", "Geometry and trigonometry"), ("February 14", "Reading and writing: paired passages and rhetorical synthesis"),
                ("February 21", "Data analysis and faster solving with Desmos"), ("February 28", "Pacing, mixed hard questions, and a test-day plan")]
sat_class = dict(
    key="class", path="sat-class/", simple=True, faq=class_faq,
    title="Group SAT Class for High Achievers Stuck Below 1500 | Lakshya Chauhan Tutoring",
    desc="You know the material, but the hardest questions keep costing you points. Live online SAT class, eight Sundays from January 10. $299 total.",
    schema={"@context": "https://schema.org", "@type": "Course", "name": "Group SAT Class", "url": BASE + "/sat-class/",
            "description": "A live online class on the hardest SAT questions for students scoring about 1350 or higher. Eight Sundays before the March 6, 2027 SAT.",
            "provider": {"@type": "Person", "name": "Lakshya Chauhan", "url": BASE + "/"},
            "offers": {"@type": "Offer", "category": "Paid", "priceCurrency": "USD", "price": "299", "validThrough": "2027-01-08T23:59:00-08:00"},
            "hasCourseInstance": {"@type": "CourseInstance", "courseMode": "Online", "startDate": "2027-01-10", "endDate": "2027-02-28",
                                  "courseSchedule": {"@type": "Schedule", "repeatFrequency": "Weekly", "repeatCount": 8, "duration": "PT1H"}}},
    body=f"""<h1 class="cl-h1"><span>High achiever,</span><span>stuck below</span><span class="n">1500?</span></h1>
<p class="t cl-lead">You know the material, but the hardest questions keep costing you points. This live online class for the March 6 SAT is all about those questions.</p>
<p class="t">We skip the basics. Every Sunday, you'll work through 5 to 7 hard problems with a 99th-percentile scorer, then go over the practice problems from the week before.</p>
<div class="t cl-facts">
<div><strong>Sundays, 12&ndash;1 PM Pacific</strong>3&ndash;4 PM Eastern, on Google Meet</div>
<div><strong>January 10 &ndash; February 28</strong>Eight one-hour classes</div>
<div><strong>Best for scores of 1350+</strong>On the SAT or a practice test</div>
<div><strong>March 6, 2027 SAT</strong>The last class is six days before the test</div>
</div>
<div class="cl-price"><div><span class="amt">$299</span>for all eight classes<br><span data-class-open>Register by January 8</span></div><a class="btn" data-class-cta href="../enroll/?subject=group-sat">Enroll now</a></div>

<h2 class="cl-h2">Sound like you?</h2>
<p class="t">This class is a good fit if you:</p>
<div class="list"><ul>
<li><span>Score about 1350 or higher on the SAT or a full Bluebook practice test, but can't reach 1500</span></li>
<li><span>Know most of the material but lose points on the hardest questions</span></li>
<li><span>Want regular practice with challenging problems</span></li>
</ul></div>
<p class="t">Scoring below 1350, or need help with specific topics? <a href="../sat-prep/">1-on-1 SAT prep</a> will help you more. Not sure? <a href="mailto:{EMAIL}">Email me</a> your latest score and I'll tell you honestly which one fits.</p>

<h2 class="cl-h2">The topics that cost you points</h2>
<table class="cl-table"><thead><tr><th scope="col">Date</th><th scope="col">Focus</th></tr></thead><tbody>
{"".join(f'<tr><th scope="row">{d}</th><td>{t}</td></tr>' for d, t in CLASS_TOPICS)}
</tbody></table>
<p class="t">Topics may shift based on what the class finds hardest.</p>

<h2 class="cl-h2">What each week looks like</h2>
<ol class="cl-steps">
<li><span><strong>Work through new problems (35 minutes).</strong> Each class starts with 5 to 7 hard problems on that day's topic.</span></li>
<li><span><strong>Go over the practice problems (25 minutes).</strong> We finish by discussing the practice problems from the previous class. In the first class, we use this time for more new problems.</span></li>
<li><span><strong>Practice between classes (optional).</strong> After every class except the last, I send practice problems on the topic we just covered, with an answer key.</span></li>
<li><span><strong>Review anytime.</strong> Every class is recorded. Afterward, you get the recording and all class materials, including everything I write out during class.</span></li>
</ol>

<h2 class="cl-h2">Your teacher</h2>
<div class="cl-teacher"><span class="photo"><img src="../assets/lakshya.jpg" width="381" height="381" alt="Lakshya Chauhan"></span>
<p class="t">Hi, I'm Lakshya. I study Computer Science at the University of Washington, and I scored in the 99th percentile on both the SAT and the ACT. I'll show you how to break down the hardest questions and stay calm and focused under time pressure.</p></div>

<h2 class="cl-h2">Questions from parents</h2>
{blocks(None, class_faq).replace("<h2>", "<h3>").replace("</h2>", "</h3>")}

<h2 class="cl-h2">Ready to take on the hard questions?</h2>
<p class="t" data-class-open>Sign the class agreement, pay securely through Stripe, and I'll email you the meeting information by 11:59 PM Pacific on Saturday, January 9. Registration closes at 11:59 PM Pacific on Friday, January 8, and all payments are final.</p>
<p><a class="btn hm-main" data-class-cta href="../enroll/?subject=group-sat">Enroll for $299</a></p>
<p class="t">Questions? Email me at <a href="mailto:{EMAIL}">{EMAIL}</a>.</p>
<p class="t cl-fine">SAT is a trademark registered by the College Board, which is not affiliated with, and does not endorse, this class.</p>""",
)

PAGES = [home, sat, sat_class, act, math_, enroll, privacy]


def build():
    os.makedirs(os.path.join(OUT, "assets"), exist_ok=True)  # keeps lakshya.jpg and card.jpg in docs/assets
    here = os.path.dirname(__file__)
    shutil.copy(os.path.join(here, "site.css"), os.path.join(OUT, "assets", "site.css"))
    shutil.copy(os.path.join(here, "site.js"), os.path.join(OUT, "assets", "site.js"))
    for js in ("core.js", "enroll.js", "class.js", "signup.js"):
        shutil.copy(os.path.join(here, js), os.path.join(OUT, "assets", js))
    build_backend(here)
    for p in PAGES:
        d = os.path.join(OUT, p["path"])
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, "index.html"), "w") as f:
            f.write(page_html(p))
    # 404 page (root-relative links, since it can be shown at any URL)
    nf = dict(key="404", path="", simple=True, noindex=True,
              title="Page not found | Lakshya Chauhan Tutoring", desc="This page doesn't exist.",
              schema={"@context": "https://schema.org", "@type": "WebPage", "name": "Page not found"},
              body='<h1 class="t"><strong>Page not found</strong></h1><p class="t">That page doesn\'t exist. Try one of these instead:</p>')
    html = page_html(nf)
    for k, path, label in [("x", "", "Home")] + PAGES_NAV:
        html = html.replace(f'href="{path}"', f'href="/{path}"') if path else html
    html = html.replace('href="./"', 'href="/"').replace('href="assets/', 'href="/assets/').replace('src="assets/', 'src="/assets/').replace('href="privacy/"', 'href="/privacy/"').replace('href="enroll/"', 'href="/enroll/"')
    with open(os.path.join(OUT, "404.html"), "w") as f:
        f.write(html)
    with open(os.path.join(OUT, "robots.txt"), "w") as f:
        f.write(f"User-agent: *\nAllow: /\n\nSitemap: {BASE}/sitemap.xml\n")
    urls = "".join(f"  <url><loc>{BASE}/{p['path']}</loc><lastmod>{TODAY}</lastmod></url>\n" for p in PAGES if not p.get("noindex"))
    with open(os.path.join(OUT, "sitemap.xml"), "w") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls + "</urlset>\n")
    print("built", OUT)


def build_backend(here):
    """Writes the Google Apps Script project (Code.gs + manifest) to ../backend."""
    out = os.path.join(here, "..", "backend")
    os.makedirs(out, exist_ok=True)
    core = open(os.path.join(here, "core.js")).read()
    server = open(os.path.join(here, "server.js")).read()
    with open(os.path.join(out, "Code.gs"), "w") as f:
        f.write("/* Generated by source/build.py from core.js + server.js. Edit those, not this file. */\n\n" + core + "\n\n" + server)
    manifest = {
        "timeZone": "America/Los_Angeles",
        "dependencies": {"enabledAdvancedServices": [{"userSymbol": "Calendar", "serviceId": "calendar", "version": "v3"}]},
        "exceptionLogging": "STACKDRIVER",
        "runtimeVersion": "V8",
        "webapp": {"executeAs": "USER_DEPLOYING", "access": "ANYONE_ANONYMOUS"},
        "oauthScopes": [
            "https://www.googleapis.com/auth/calendar",
            "https://www.googleapis.com/auth/spreadsheets",
            "https://www.googleapis.com/auth/drive",
            "https://www.googleapis.com/auth/script.external_request",
            "https://www.googleapis.com/auth/script.send_mail",
            "https://www.googleapis.com/auth/script.scriptapp",
        ],
    }
    with open(os.path.join(out, "appsscript.json"), "w") as f:
        json.dump(manifest, f, indent=2)


if __name__ == "__main__":
    build()
