# Template fixtures

Exact copies of the four Tiny Tapeout template repositories at the commits in `manifest.json`, made with `git archive <commit>`. Each copy keeps the template's own Apache-2.0 `LICENSE`. They are listed in the repository's `NOTICE`.

Unit tests read these copies to check the registry against the real templates and to test project creation offline. `manifest.json` must name the same commits as `data/versions.json`; a test enforces this.

To refresh after a pin change, for each template:

```sh
rm -rf packages/shared/test/fixtures/templates/<id>
mkdir packages/shared/test/fixtures/templates/<id>
git -C <clone> archive <pinned-commit> | tar -x -C packages/shared/test/fixtures/templates/<id>
```

Then update `manifest.json`.
