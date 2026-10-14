# Inside Tuta's HMR

Open `index.html` directly in a browser, or serve this directory from the repository root:

```bash
python3 -m http.server 5190 --bind 127.0.0.1 \
  --directory buildSrc/hmr/walkthrough
```

Then visit http://127.0.0.1:5190.

The page is self-contained: no dependencies, external resources, account access,
or persistent browser storage. Its runnable examples are teaching models, not the
Tuta client. Chapter 8 records the actual prototype's test evidence and limits.

Checked in the in-app Chromium browser: all eight chapters, the draft and closure
experiments, pipeline and code switches, ten compatibility cases, DOM comparison,
integration examples, source disclosures, light/dark themes, and narrow/desktop
layouts. No console warnings or errors were observed during those checks.
