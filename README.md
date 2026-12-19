# tutoring-website

Website for Lakshya Chauhan Tutoring — [lakshyachauhantutoring.com](https://lakshyachauhantutoring.com).

- **docs/** — the live site, served by GitHub Pages (plain HTML, no build step).
- **source/** — `build.py` regenerates every page in `docs/` from the content inside it. Edit `source/site.css` / `source/site.js`, then run `python3 source/build.py`.

Pages: `/` (home), `/sat-prep/`, `/act-prep/`, `/math-tutoring/`, `/privacy/`.

Google Analytics and Google Ads tracking only load on lakshyachauhantutoring.com, so previews and local copies send nothing.

Calculator test dates live in the `TESTS` list in `source/site.js` (and `docs/assets/site.js`).
