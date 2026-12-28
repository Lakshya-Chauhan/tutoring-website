# tutoring-website

Website for Lakshya Chauhan Tutoring — [lakshyachauhantutoring.com](https://lakshyachauhantutoring.com).

- **docs/** — the live site, served by GitHub Pages (plain HTML, no build step).
- **source/** — `build.py` regenerates every page in `docs/` from the content inside it. Edit `source/site.css` / `source/site.js`, then run `python3 source/build.py`.

Pages: `/` (home), `/sat-prep/`, `/act-prep/`, `/math-tutoring/`, `/sat-class/` (Group SAT Class), `/enroll/`, `/privacy/`.

Enrolling: every Enroll button links to `/enroll/?subject=` with `sat`, `act`, `psat`, `math` or `group-sat`. `signup.js` opens that service's form, falls back to the page the visitor came from, and otherwise asks. 1-on-1 runs in `enroll.js`, the group class in `class.js`.

Google Analytics and Google Ads tracking only load on lakshyachauhantutoring.com, so previews and local copies send nothing.

Calculator test dates live in the `TESTS` list in `source/site.js` (and `docs/assets/site.js`).
