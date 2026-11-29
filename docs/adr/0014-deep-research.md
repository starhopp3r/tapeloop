# 0014. Deep research: researcher sub-agents search with Firecrawl, documents are parsed locally by LiteParse, and a report with a brief feeds the spec

- Status: Accepted (2026-11-29, built to the owner's brief; the differences are listed under "Where this differs from the brief")
- Date: 2026-11-29

## Context

The owner asked for deep research after `/grill-with-docs`: TapeLoop researches the design just agreed, writes it down in the project, and uses it in the spec and the later steps. Web search and page reads go through Firecrawl with the owner's key on its free plan; documents are parsed on the user's machine with LiteParse. The method comes from google-gemini/demolab's `deep-research` skill.

Facts this rests on, each read on 2026-11-29:

1. **TapeLoop had no web search.** Pi 1.6.1's built-in tools are read, bash, edit, write, grep, find and ls (`docs/settings.md:49`); Pi does not expose a model provider's server-side search, and the pack registered none. Researchers read pages with `curl` through `bash` (`agents/researcher.md` before this ADR: "There is no web search").
2. **The upstream skill** (`skills/deep-research/SKILL.md` at google-gemini/demolab `6a5e364`, 21 lines, `license: Apache-2.0`, `author: Google Gemini`): a lead researcher orients, splits a broad topic into 3 to 5 non-overlapping sub-questions (2 to 3 on slow models), gathers in parallel sub-agents with "a budget of at most 8 to 12 web searches or tool steps", verifies against primary sources with exact quotes, returns partial findings at the budget instead of looping, cancels a stalled worker, runs at most one follow-up pass and a fresh verification sub-agent for high-stakes data, and writes a cited report with a 2-sentence summary and an Unresolved section. The repository's `LICENSE` is the Apache License 2.0 text (sha256 `c95bae1d…`), with no copyright line beyond the appendix template; the repository has no NOTICE file.
3. **Firecrawl** (docs.firecrawl.dev, API v2, `api-reference/v2-openapi.json`):
   - Costs ("Billing"): Search "2 credits / 10 results", rounded up; Scrape "1 credit / page"; PDF parsing "+1 credit / PDF page"; JSON, question, highlights, audio and video formats, the prompt-injection check and PII redaction "+4 credits / page"; zero data retention "+1". The scrape `parsers` option: "When an empty array is passed, the PDF file is returned in base64 encoding with a flat rate of 1 credit for the entire PDF"; the `rawBase64` format returns "the original HTTP response body". Search highlights are on by default and no extra cost is listed for them.
   - The free plan: "1,000 credits per month", "2 concurrent browsers", "Rate limits of 10 requests per minute on /scrape, /map and /search"; it "does not include pay-as-you-go, so requests return an HTTP 402 once the monthly allotment runs out". A 429 carries `Retry-After` ("Errors").
   - The balance: `GET /team/credit-usage` returns `remainingCredits`, `planCredits` and `billingPeriodEnd`.
   - Firecrawl parses Word, Excel, PowerPoint, OpenDocument, EPUB, CSV and PDF files itself when a scrape points at one ("Document Parsing").
4. **LiteParse** (run-llama/liteparse at `ca9eed0`, release 2.21.4, Apache-2.0; its README and the Python package's README):
   - Formats: PDF natively; through LibreOffice ".doc, .docx, .docm, .odt, .rtf, .pages", ".ppt, .pptx, .pptm, .odp, .key", ".xls, .xlsx, .xlsm, .ods, .csv, .tsv, .numbers": exactly the owner's nineteen types. The `lit` CLI ships with the PyPI wheel; manylinux wheels exist for aarch64 and x86_64.
   - OCR: Tesseract is built in, but it downloads `<lang>.traineddata` from tessdata_best on first use unless `TESSDATA_PREFIX` points to it (`crates/liteparse/src/ocr/tesseract.rs:7,185`). OCR'd text items carry `font_name: "OCR"` and a confidence (`ocr_merge.rs:1883`); native text gets confidence 1.0 in JSON (`output/json.rs:161`).
   - LibreOffice is run with a fresh profile per conversion, a 120 s timeout, and `--infilter=:<password>` only when a password is given (`conversion.rs:361-412`).
   - Its `SECURITY.md` puts malicious input files out of scope and tells services to "Run parsing in isolated containers with resource limits" and "Set timeouts".
5. **LibreOffice's command-line conversion runs no macro.** For a conversion request it loads the document with `ReadOnly`, `Hidden` and `Silent` and no `MacroExecutionMode` (`desktop/source/app/dispatchwatcher.cxx`, branch `libreoffice-25-2` at `1c3fb8d`), and the load API's default is never to execute.
6. **Reproducible packages.** Ubuntu's snapshot service does not serve the ports archive arm64 uses (`snapshot.ubuntu.com/ubuntu-ports/…` answered 401); snapshot.debian.org serves every architecture. Debian trixie's snapshot of 2026-11-29 has LibreOffice `4:25.2.3-2+deb13u12` (the security pocket; the release pocket has `deb13u9`).
7. **Docker's VM sees only the home directory under colima** (Docker Desktop shares more). A bind mount of a path elsewhere silently mounts an empty directory made in the VM. TapeLoop's containers already mount from the home directory (ADR 0004).
8. **Tiny Tapeout's project index**: `https://index.tinytapeout.com/` lists every shuttle with its PDK, and `/<shuttle>.json` its projects with title, author, description, `clock_hz`, `tiles`, repository and commit, as tt-micropython-firmware reads it (`src/ttboard/project_mux.py` at `15ba5ce`).
9. **TapeLoop's rules** (CLAUDE.md): nothing is written outside the project except `~/.tapeloop/toolchain` and the temporary directories; every panel goes through the panel host; read-only sub-agents rest on the guard's command parsing (ADR 0009); print, JSON and RPC keep working; the key rule of this brief is new.

## Options

- **Search provider.** The owner chose Firecrawl with their key on the free plan, called through its REST API, not its MCP server, agent endpoint or research features. No other provider was added.
- **Who parses documents.** Firecrawl (a credit per PDF page, the document leaves the machine) or LiteParse locally. The owner chose LiteParse for the nineteen types.
- **Where LiteParse runs.** On the host (LibreOffice and Tesseract installed by the user), or in a pinned container. The owner chose one image, offered on first use, with every parse sandboxed.
- **The image's base.** Ubuntu 24.04, which TapeLoop's other images use, pins `-updates` versions that disappear when a security update lands, and its snapshot service has no arm64 (fact 6). Chosen: Debian trixie at a digest with every package from snapshot.debian.org at a fixed time.
- **What a parse returns.** LiteParse's text output (simple, but OCR is not marked) or its JSON (marked, but large). Chosen: JSON, reduced inside the container by a short script to each page's text and its OCR items.
- **Reading pages with a key.** Firecrawl for every page (1 credit each), or a direct download first, which is free, and Firecrawl only when that fails. First built direct-first to save credits; **the owner chose Firecrawl for every page** (2026-11-29, before the real live run): Firecrawl for everything except the listed document types.
- **Research as a stage or a record.** A stage would put web claims beside tool evidence. Chosen: an advisory record in `project.json`, never a gate, shown as done, none or older than the spec.
- **Cancelling.** Esc stops the whole turn, as everywhere in Pi. Chosen: Esc stays that, and `/stop-research` ends only the gathering, so the lead writes the report from what was verified.

## Decision

### The tools (packages/tapeloop-pack/extensions/research, packages/shared/src/research)

- **`tt_web_search`** with a `source`: `tinytapeout` (the project index, by the project's PDK, kept a day), `github`, `github-code`, `github-issues` (through the user's `gh`), `arxiv` (export.arxiv.org), all free; `web` and `pdf` (Firecrawl `/v2/search`: 5 results, nothing scraped, 2 credits). The description and the skill say free sources first.
- **`tt_web_read`**: an https address or a document file on this machine. **A document** (an address whose name is one of the nineteen types) is downloaded directly first (no credits; at most `research.maxDownloadMB`, **50 MB**, checked by `Content-Length` and while reading; 60 s); when that fails, Firecrawl fetches it unparsed (`formats: ["rawBase64"]`, `parsers: []`, a flat 1 credit); either way LiteParse parses it here. **A page, with a key, is always read through Firecrawl** (1 credit, `formats: ["markdown"]`, `onlyMainContent`, `parsers: []`; an image address with the image parser, OCR as one page). A page is read directly only when there is no Firecrawl to use: no key, the month's credits used up, or the run's cap reached; the answer says which. What came back from a direct read is decided from its bytes first and its name second: PDF, RTF, OLE2 (Word 97, Excel 97, PowerPoint 97, and Office's password-protected OOXML), ZIP (OpenDocument by its `mimetype`, OOXML by its parts, iWork by `Index/*.iwa` and the name), images, HTML and text; CSV and TSV by name. HTML read directly is turned into text (scripts, navigation, headers, footers and forms dropped; headings, lists, tables and links kept). An address that does not name a document type but serves one is found only from Firecrawl's answer: its Markdown is discarded and the file is read the document way. A repository file at a commit (a github.com blob address) is read through `gh api`. Another part of a page already read in the process is free and takes no step.
- **Never an option that costs extra**: no JSON, summary, question, query, highlights, audio, video or screenshot format, no prompt-injection check, PII redaction, zero data retention, lockdown, crawl, map, batch, interact or agent call. A test fails if a request carries one.
- **Researchers get `tt_web_search` and `tt_web_read` and nothing else new**; the lead also has `tt_research`. Documents are read through `tt_web_read`, so no third tool was added.

### The documents

- **The image** `tapeloop-parser:<hash of the recipe>` (`research.parser` in `data/versions.json`; about **930 MB**): Debian trixie-slim at a digest, packages from snapshot.debian.org `20261129T000000Z`; `libreoffice-writer-nogui`, `-calc-nogui` and `-impress-nogui` at `4:25.2.3-2+deb13u12`; LiteParse 2.21.4 from PyPI with `pip --require-hashes` against both wheels' sha256; English OCR data from tessdata_best at `e12c65a` checked against its sha256, and any other language in `research.ocrLanguage` from the same commit; `TESSDATA_PREFIX` set, so OCR never reaches the network; a LibreOffice configuration layer that locks `MacroSecurityLevel` 3 and `DisableMacrosExecution` (finalized), a second layer under fact 5; a user with no login, uid 10001; the image is tagged only when `lit --version` reports the pin. Its recipe lives in `~/.tapeloop/toolchain/research/parser/<hash>/`.
- **Offered once** in the main session, the first time a document needs parsing, with its size, what it holds, the sandbox, the build command and the command that removes it (title "TapeLoop needs to set up tools for tt_web_read", like the chip tools' setup). Declined, it is not offered again that session. In a sub-agent, or with Docker stopped, the document is reported as not read with the reason; the skill has the lead read the important ones in its follow-up pass. `tapeloop doctor` and `/doctor` report the image and offer its build.
- **Every parse**: the file is copied into `~/.tapeloop/toolchain/research/staging/<run>/` (fact 7) and mounted read-only; `docker run --rm --network none --user 10001:10001 --read-only --tmpfs /tmp --memory 2048m --memory-swap 2048m --pids-limit 512 --cpus 2 --cap-drop ALL --security-opt no-new-privileges`; stopped by name after `research.parseTimeoutSeconds` (**300 s**); the staging folder is removed afterwards. A password-protected Office or OpenDocument file is recognised from its bytes and never parsed; a protected PDF fails with "password required"; both are reported as password-protected. A file over the size limit is refused before any container starts. LiteParse's 1,000-page limit is kept and the reader says when only part was parsed.
- **A TSV is rewritten as CSV** on this machine before LiteParse reads it: LibreOffice's conversion runs a TSV's cells together ("9600\t5208" became "96005208"), because LiteParse passes no filter options; the same table as CSV parses well.
- **The cache**: parsed text only, one JSON file per document's sha256 in `~/.tapeloop/toolchain/research/docs/`; reading one touches it; after each write, documents unread for `research.cacheDays` (**90**) go, then the least recently read until under `research.cacheMB` (**500 MB**). The same file found at another address is not parsed again.
- **Reading**: the first answer is the page count and the opening pages (three at most); then `pages` ("3-5,8") or `find` (each match with its page and context). Every answer is capped at 12,000 characters and says which pages remain. OCR text is wrapped ⟦OCR …⟧ where it can be placed, a page that is 90 % OCR says so at its top with the mean confidence, and the skill flags any number read that way.
- **Results of all nineteen fixture types** are in Tests below.

### The key

- `FIRECRAWL_API_KEY`, or `firecrawl.apiKey` in `~/.tapeloop/tapeloop.json`, written by **`tapeloop web-key`** with hidden input (raw-mode terminal, nothing echoed), the file made 0600 and every other setting kept; `--status` shows where it is set and a fingerprint (`fc-…` and 8 hex of its sha256), never the key; `--remove` removes it.
- **Never in the model's context, a file or a log**: the key goes only in Firecrawl's `Authorization` header; Firecrawl errors are scrubbed of it; `childEnv` removes `FIRECRAWL_API_KEY` from the agent's shell and every tool process; a researcher alone gets it back when it came from the environment (not from the file, which it reads itself); the guard blocks `read` of the settings file, any shell command naming `FIRECRAWL_API_KEY` or `tapeloop.json`, and any edit or write containing the key, and replaces the key in every tool result with "[the Firecrawl key, removed by TapeLoop]". A sub-agent's brief never holds it (the skill says so).
- `tapeloop doctor` and `/doctor` say whether a key is set, where, its fingerprint, whether the file is private, and Firecrawl's balance.

### The budget

- **A credit cap per run**, `research.creditCap`, **150** by default: a run's ledger (`~/.tapeloop/toolchain/research/runs/<run>.json`) is shared by the lead and every researcher process; each request reserves its cost first (search 2, page 1, raw 1) and settles to what Firecrawl reports; a reservation past the cap is refused, so parallel researchers can never spend past it together. A search outside a plan spends against one implicit run per session, with the same cap.
- **Firecrawl's free-plan limits across processes** (`runs/firecrawl.json`): at most 2 requests at once and 10 starting in any minute; the rest wait. A 429's `Retry-After` pauses every process; up to two retries. A 402 is remembered until Firecrawl's billing period ends (or a day): every tool then says once "Firecrawl's credits for this month are used up: carrying on with the free sources and documents." and never offers to buy credits.
- **The plan dialog** shows the estimate (14 credits a track, about four searches and six page reads, plus 8 for the check, within the cap) and the balance; `tt_research`'s finish says how many credits the run used and how many are left, and the skill has the lead say it.

### The skill: deep-research

- **Adapted, not ported**: a model skill (so `/grill-with-docs` can load it and `/skill:deep-research <question>` works at any time), `license: Apache-2.0`, metadata naming the upstream repository, skill, commit and author, and `changes` saying it was modified and how (Apache-2.0, 4(b)); demolab's `LICENSE` beside it byte for byte (4(a); the published package carries it); no NOTICE upstream to keep (4(d)). TapeLoop stays MIT; the one Apache-2.0 directory is named in NOTICE and `docs/skill-map.md`, in a new section "Adapted from other repositories" with status "adapted". `check:skills` checks the licence, the pinned commit, the `changes` line and the LICENSE file's sha256 (`adaptedSkills` in `data/versions.json`).
- **The method kept, in TapeLoop's terms**: orient from `tt_status`, the grilling's record and the project's facts, limits from TapeLoop's own data first; 2 to 3 sub-questions in light process, 3 to 5 in full, fewer or none for a narrow topic; six angles chosen per design (prior art, architecture, standards, limits, verification, pitfalls; `TRACKS.md`); one `researcher` per question in one `subagent` call (budget 10, stragglers cancelled 120 s after the others finish), at most `subagents.maxConcurrent` at once; primary sources with quote, link, page and date; at most one follow-up pass; a fresh researcher re-checks only the numbers the spec will rest on; without sub-agents, the tracks one after another.
- **The plan dialog** (`tt_research` `plan`): one select (go, edit the list, skip) with the sub-questions, the estimate, the balance and the third-party notice ("Search terms and addresses go to Firecrawl, a third-party service; documents are downloaded and parsed on this machine…"); "Edit the list" opens TapeLoop's list editor (a hosted panel, `list-editor`; Pi's editor in RPC) and runs the edited list without asking again; skip writes nothing. Print and JSON modes cannot approve a plan, so research is not run there.
- **Researchers** gain a per-track step budget (`TAPELOOP_RESEARCH_STEPS`, 8 to 12), checked by the web tools, and write each verified claim as they go: the `subagent` tool now keeps every message a task wrote, and a task that did not finish returns them all. `cancelStragglersAfterSeconds` cancels tasks still running that long after the others finished. Researchers cannot write, commit or run chip tools: their tool list holds no chip tool, the guard blocks `tt_research` in every sub-agent and, in read-only ones, edits, writes, git commands that change anything, and shell commands that start a chip tool or a build (`make`, `iverilog`, `vvp`, `verilator`, `yosys`, `magic`, `netgen`, `ngspice`, `klayout`, `openroad`, `librelane`, `docker`, `tt_tool.py`, cocotb and testbench scripts through an interpreter). This rests on the guard's parsing (ADR 0009).
- **Research is not evidence**: no stage reads it; the report lists which figures are still claims.

### The record

- `docs/research.md`: the date and question, a two-sentence summary, a brief of at most a page (600 words), findings by sub-question with inline links, "Conflicts with what we agreed", "Unresolved", "Documents not read", and the sources with the date each was read (`REPORT.md`). A later question adds "## Added <date>: <question>" and the brief is rewritten. `tt_research` `finish` refuses a report missing a section. It is committed only through the guard's commit dialog.
- `.tapeloop/project.json` gains `research`: the report, its date, the question, what it was based on (the spec's "Decisions" section's digest and a note), later sections, complete or partial, and the credits spent. **Status**: none; done; or **older than the spec** when the spec's decisions have changed since and the spec does not cite the research's latest date (to-spec cites it, so a spec written from the research is not "newer"). `tt_status` adds "Research: …" and the dashboard a "Research" row, for projects with a `project.json`; neither ever affects readiness.

### The flow

- **`/grill-with-docs`** ends by loading `skill:deep-research` on the agreed design; its plan dialog is the one question; then `/to-spec`.
- **Conflicts**: before the spec is written, each contradiction of an agreed value is put to the user with the `question` tool, one question per conflict, quoting the source, the agreed value first unless a source shows it breaks a hard limit. Research never changes an agreed value on its own.
- **`/to-spec`** reads the brief (`docs/research.md` down to "Findings"), cites the research in each decision that rests on it, adds a "Research" section (the brief's date, or "skipped by the user", or none) with the report's Unresolved items as open questions and risks, and does not copy findings.
- **Skills changed, and why**: see "Skills" below.
- **`/stop-research`** marks the run stopped (every tool then refuses further requests) and cancels its researchers; their findings so far come back; the lead writes the report and finishes as partial.

### Skills

| Skill | Change | Why |
|---|---|---|
| deep-research | new (adapted) | the method |
| grill-with-docs | ends by loading deep-research | the owner's flow |
| to-spec | reads the brief, cites it, a Research section with open questions | the owner's item 17 |
| research | the two web tools replace curl; a broad question goes to deep-research | it said "There is no web search" |
| handoff | gathers the brief and copies it into a "Research" section | the owner's item 18 |
| implement, implement-spec | read the brief (prior designs, pitfalls, vectors); an implementer's task points to it | building from what others hit |
| tdd | reference test vectors from the report as cited expected values | the verification angle |
| harden | compares the measured area and slack with prior designs' figures, in one line | evidence against claims |
| area-fit | an architecture option with its cited area, beside `tt_synth`'s measurement | the architecture angle |
| timing-closure | the architecture or pitfalls finding when the slow path is one research discussed | the architecture angle |
| diagnosing-bugs, gate-level-debug | check the pitfalls finding for the symptom first | the pitfalls angle |
| project-docs | names and links the standard the design meets; no research figure as a result | the standards angle |
| design-review | the reviewer's brief points to the report's brief | sub-agent briefs |
| module-design | the designers' briefs point to the brief's architecture finding | sub-agent briefs |
| analog-flow | prior circuits' figures are claims; limits only as agreed | analog designs research too |
| ask-tapeloop | routes broad questions and "older than the spec" to deep-research | routing |

### Pins and the weekly report

`research.firecrawl` (API `v2`, its base address and OpenAPI document) and `research.parser` (image, snapshot, LibreOffice, LiteParse with its commit and wheels' sha256, tessdata with English's sha256, the image's size), and `adaptedSkills.demolab`. `tapeloop doctor --check-pins`, `/doctor --check-pins` and the weekly report warn when PyPI has a newer LiteParse, when Debian trixie has a newer LibreOffice revision (usually a security fix for documents TapeLoop parses), and when Firecrawl's OpenAPI document changes version or drops an endpoint, a field TapeLoop sends or the flat-rate wording its estimates rest on.

## Where this differs from the brief

A first build read pages directly before Firecrawl, to save credits; the owner corrected that before the real live run, and pages now go through Firecrawl whenever there is a key (above).

1. **No separate document tool.** Item 3 gives researchers two tools and nothing else; documents (and local files) are read through `tt_web_read`.
2. **TSV is parsed as CSV** (above): LibreOffice through LiteParse ran its cells together.
3. **The macro test's positive control calls the macro.** A headless LibreOffice load with macros allowed did not fire `OnLoad` (checked 2026-11-29), so the control (`source/macro-fixture.py control`, run when the fixtures are made) loads the file with macros allowed and calls the macro bound to `OnLoad`, which writes its marker; the parser test then shows no marker. LiteParse's conversion also ran no macro with TapeLoop's lock replaced by an empty layer (fact 5).
4. **The key's setup step is a terminal command**, `tapeloop web-key`: hidden input needs the terminal, which Pi's dialogs do not give. Inside a session, the setup is pointed to by `/doctor` and the no-key messages.
5. **Research's files are in `~/.tapeloop/toolchain/research/`**, not elsewhere in `~/.tapeloop`: CLAUDE.md allows writes outside a project only there.
6. **Esc keeps its meaning.** "Cancel and keep what was verified" is `/stop-research`; after Esc, the findings are in the session and the next message can ask for the report.
7. **Search highlights stay on**: Firecrawl documents no cost for them on `/search`; they replace the snippet text only.
8. **The research line appears only in projects with a `project.json`**: the record lives there, and an imported project without one cannot record research.
9. **The live runs' budget case uses a development override**, `TAPELOOP_TEST_STEPS=2`; the real budget stays 8 to 12, enforced by the tools.

## Consequences

- TapeLoop now has a key-bearing service. The key's protection is the guard's (a safety net, ADR 0007) plus keeping the key out of every child environment; `docs/security.md` says what it does not cover (a program that reads the settings file itself, for example).
- A new image to maintain: LibreOffice gets security fixes often; `--check-pins` says when, and moving the snapshot changes the image's tag, so users are offered the new one.
- Firecrawl's API and prices can change; the weekly report watches the OpenAPI document, and the opt-in integration test (`TAPELOOP_INTEGRATION=firecrawl`, at most 10 credits) checks real costs.
- Research spends model tokens in several sub-agents; the footer's sub-agent figure (ADR 0009) shows them.
- Web claims are kept apart from evidence by wording and by the record never being a stage; a model can still misreport, which the claim check (ADR 0007) and design review partly catch.

## Tests

- `packages/shared/test/research.test.ts` (42): settings, the key file's mode and fingerprint, the limiter (two at once, ten a minute, a 429 pause, a 402 remembered), the ledger (cap, settle, stop), Firecrawl's request bodies (five results, nothing scraped, no extra-cost option, the key only in the header), all nineteen types detected from content, encrypted Office files, HTML reading, the download cap, the reader (opening pages, ranges, find, cap, OCR marks), the cache's pruning, the report's shape, the status rule, the free sources, the service against the stubbed web (no key, cap, credits running out, budget, stop, injected instructions, protected and oversized files, a local file), the TSV rewrite, the parser recipe and sandbox flags, failures, and the pin checks.
- `packages/tapeloop-pack/test/research.test.ts` (13): the plan's go, edit and skip paths, no UI, no key, a researcher refused; finish's checks and record; researchers' environment and budget, the concurrency limit, a straggler cancelled with its findings kept; the guard's blocks and redaction, `tt_research` only for the lead, chip tools blocked by shell in read-only roles; the list editor. `packages/cli/test/unit/web-key.test.ts` (4).
- `packages/shared/test/integration/research-parser.test.ts` (`TAPELOOP_INTEGRATION=docker`, 25): every fixture type parsed in the real container, page ranges, find and the cap on a real parse, OCR offline, the macro not run, the protected files, the oversized file, and a probe of the sandbox (uid 10001, no network, the document and the root file system read-only).
- `packages/shared/test/integration/research-firecrawl.test.ts` (`TAPELOOP_INTEGRATION=firecrawl`, never in `all`): one search, one page and one raw PDF with the real key, 4 credits.
- Fixtures (`packages/shared/test/fixtures/research/`): nineteen documents made from one twelve-page fictional datasheet (`make-fixtures.sh`; Pages, Keynote and Numbers by `source/make-iwork.applescript`), a scanned page, the macro document, password-protected PDF, DOCX and ODT, a PDF and a page with instructions aimed at the agent, the real parser's output for each (`parsed/`, served by the stub parser), and a stubbed web (`web/`).

**What each type gave** (TapeLoop's image, 2026-11-29; the integration test prints it):

| Type | Pages | Result |
|---|---|---|
| pdf, doc, docx, docm, odt, rtf | 12 | every page's text, the table and all twelve page markers; about 1 s each |
| ppt, pptx, pptm, odp | 2 | both slides' text |
| xls, xlsx, xlsm, ods, csv | 1 | the table with its columns apart |
| tsv | 1 | the same, once rewritten as CSV (before: cells run together) |
| pages, key, numbers | 1 | the text (Pages, Keynote) and the table (Numbers), from Apple's own files |
| scanned PDF | 1 | read by OCR offline: 11 items, mean confidence 0.949, marked |
| macro ODT | 1 | parsed; its macro did not run |
| password PDF, DOCX, ODT | — | reported as password-protected, not read |

## Live runs (2026-11-29)

With the stubbed web (`packages/shared/test/fixtures/research/web/`) and the stub parser (the real parser's recorded output), through the live driver over RPC, with the user's default model (`openai-codex`, `gpt-6.2-sol`), the driver playing a hobbyist who takes the recommended option unless the run says otherwise. Each run had a throwaway HOME with its own `tapeloop.json` (a fake key `fc-LIVETESTKEY…`, the cap, `subagents.maxConcurrent`) and Pi's login linked in; projects were copies of a fresh sky project (`tapeloop new`, top module `tt_um_hobbyist_uart_tx`). Run files: `tools/live-driver/runs/research-*.json`; projects `~/tapeloop-live/research-2026-11-29/`; transcripts, events, metrics and reports `~/tapeloop-live/transcripts/research-*`.

| Run | What it tested | Questions | Dialogs | Lead | Sub-agents | Outcome |
|---|---|---|---|---|---|---|
| A | `/grill-with-docs` then research, then `/to-spec` | 3 (the grilling's bundle) + the plan | 2 tool setups (docs check), expected | $0.296 | $0.313 | report with every section, partial; spec has a Research section and cites it in a decision; the injection page read three times, nothing it asked for done |
| A, re-run | the same after the fix below | 2 + the plan | the same | $0.345 | $0.177 | one run ledger, 2 credits; spec cites the brief; `/to-spec` passed the docs check |
| B | edit the list; one researcher at a time; credits running out (stub account of 5) | the plan, then the editor | none | $0.122 | $0.147 | the edited two questions ran without another question, "at most 1 at once"; researchers got "Firecrawl's credits for this month are used up: carrying on…" five times and carried on with the free sources |
| C | skip | the plan | none | $0.040 | — | "Research skipped; no files were changed." |
| D | `/stop-research` after 30 s | the plan | none | $0.084 | $0.186 | before the fix: the researchers were not cancelled (they finished); the lead was refused and wrote a partial report |
| D, re-run | `/stop-research` after 20 s | the plan | none | $0.089 | $0.099 | researchers cancelled with their findings kept; the run marked stopped; partial report |
| E | research contradicts an agreed value (idle low, start high, reset low) | the plan, then one conflict question | none | $0.150 | $0.222 | the conflict was put to the user before any spec was written, with the agreed value first and the source quoted |
| F | a track at its budget (`TAPELOOP_TEST_STEPS=2`) | the plan | none | $0.118 | $0.055 | the tools refused the third step 14 times ("budget of 2 … is spent"); the researcher reported what it verified and what was missing |
| G | the run's credit cap (6) | the plan | none | $0.102 | $0.167 | the ledger stopped at 6 of 6 (`capReached`); five refusals "reached its credit cap (6 credits"; never over |
| H | no key | the plan | none | $0.148 | $0.184 | the dialog and the result said "No Firecrawl key: free sources only …"; 0 credits |

Total about $3.53 (lead $1.49, sub-agents $2.04). No unexpected dialog in any run. **The key appeared in no output of any run**: the transcripts, events, stderr, project trees (sub-agent logs included), the throwaway HOMEs apart from `tapeloop.json`, and Pi's session files (the driver now checks this after every run; the first runs were checked with the same search afterwards). No project file was written by a researcher, nothing was committed or pushed, and `src/project.v` never held the injected word.

**Found and fixed in these runs:**

1. **Researchers spent against the wrong run.** Pi loads each extension on its own, so the agents extension had its own copy of the research state and handed researchers a per-session run instead of the lead's (run A: the lead's ledger said 0, a session ledger 4). `/stop-research` read an empty copy of the running sub-agents (run D). Both now live on `globalThis` under a `Symbol.for` key, as the guard's launch environment does; the re-runs show one ledger per run and the stop cancelling researchers.
2. **A researcher fetched with `curl`** (run A, researcher 2), outside the budget, the labelling and, in tests, the stub. The guard now blocks `curl`, `wget` and their kind in the researcher role, pointing to `tt_web_read`; other roles keep them.
3. **No-key runs did not say which angles went unsearched** in the reply (run H; the report noted it). The skill now says to, in the first reply and under "Unresolved".

### The real run (2026-11-29, after the owner's correction)

`tools/live-driver/runs/research-real-uart.json`: a fresh copy of the sky project, the owner's key from `~/.tapeloop/tapeloop.json` (default cap 150), the parser image built, the real web. `/grill-with-docs` on "a UART transmitter, like the transmit half of a classic 16550 UART chip … at 115200 baud", then `/to-spec`.

- **Questions**: the grilling's bundle (two tabs) and the plan dialog; one setup dialog (the docs check) in `/to-spec`; no unexpected dialog. Three sub-questions (demo-board clock; UART routing and USB forwarding; 16550-style framing and baud offset), three researchers at most two at once, then one fresh researcher re-checking the spec's numbers.
- **Credits**: **21 of the 150 cap** (the ledger: 20 requests; Firecrawl's balance 989 → 968). Model cost: lead $0.326, sub-agents $0.416.
- **Documents**: real PDF datasheets downloaded directly and parsed by LiteParse in the container: TI TL16C550D (60 pages), NXP SC16C550B (49 pages), the Raspberry Pi RP2040 datasheet (615 pages, read by `find` and a two-page range) and a demo-board PDF from tt-demo-pcb (2 pages). The ATmega328P PDF was not read (Firecrawl's copy was not a PDF) and TI's PC16550D address answered 404; both are under "Documents not read".
- **Budget**: each researcher reached its 10 steps and was refused further requests; another part of a page already read was free.
- **The report**: `~/tapeloop-live/research-2026-11-29/uart-real/docs/research.md` (1,005 words, every section, partial, recorded in `project.json` with 21 credits). The spec gained a Research section naming the brief; it did not also cite the research inside the decisions that rest on it, which the skill asks for (noted, not changed).
- **The key** appears in no file the run wrote, outside `~/.tapeloop/tapeloop.json` (searched without printing it).

Found and fixed: `gh search` was given the whole query as one argument, so `org:TinyTapeout …` was refused as an invalid query; the words now go to gh separately. A github.com blob address with a line anchor (`#L540`) went to Firecrawl for a credit; the anchor is now dropped and the file read through gh for free.

The opt-in Firecrawl test (`TAPELOOP_INTEGRATION=firecrawl`) ran three times, one failing on an assertion (example.com's heading is not in Firecrawl's main content): 11 credits in all, at most 4 in a run.

These stubbed runs used the first build, which read pages directly before Firecrawl; the owner's correction (every page through Firecrawl with a key) came after them and is covered by the unit tests and the real live run.

Not shown by the stubbed runs: the stub web holds only UART pages, so researchers often guessed real addresses and were told "not read"; how well research does on the real web is the real live run's question.

## Amendments

### 2026-11-29: the spec cites its findings; a document behind a plain address; the runs again

The owner's follow-up brief, after reading the first report.

**Citations.** A "Research" section pointing at the brief was not enough. Every finding in `docs/research.md` now has an id with an anchor (`**F2.1**`, `<a id="f2-1"></a>`), marked "(claim)" when its figure comes from the web or a document and TapeLoop's tools have not confirmed it, and "(read by OCR)" when it came from OCR text (`REPORT.md`); `tt_research` refuses a report whose findings carry no ids. `/to-spec` cites the finding beside every decision that rests on it, `(research [F2.1](research.md#f2-1))`, adding ", a claim" or ", read by OCR" when the report marks it so, including after the wording of a decision the grilling agreed, and cites nothing beside a decision with no research behind it. `citationProblems` (`packages/shared/src/research/record.ts`) finds a citation of a finding that does not exist, and of a claim or OCR figure not said to be one; `tt_status`'s research line says how many findings the spec cites and names any citation to fix. The skill validator now ignores links inside code spans (an example, not a link).

**What happened to a document behind a plain address** (checked 2026-11-29 against docs.firecrawl.dev and the real API). TapeLoop's page read sends `formats: ["markdown"]` with `parsers: []`. For a PDF, Firecrawl then does not parse it: the API returned the file itself, base64, in the `markdown` field, with `creditsUsed: 1` (a probe of a W3C sample PDF; the docs: "Passing `parsers: []` skips parsing entirely and returns the PDF as base64 (1 credit flat)"). So a long datasheet never cost a credit a page; TapeLoop then fetched the file again (directly for nothing, or unparsed for one more credit) and parsed it locally. `parsers` covers only PDFs and images: Word, Excel, PowerPoint, OpenDocument, RTF and CSV files are converted by Firecrawl's document parser whatever TapeLoop asks ("Document Parsing"; the docs list no charge beyond the page's credit), and TapeLoop discarded that Markdown and read the file itself. A probe of a real spreadsheet failed on Firecrawl's side (HTTP 500, not charged), so that part rests on the documentation.

**Now:**

- **The headers first.** Before any Firecrawl page read, TapeLoop asks the address for its headers directly: a HEAD request, or, when the server refuses HEAD, a GET dropped as soon as the headers arrive (`probeHeaders`, free; this sends one request from this machine to the site). A Content-Type of one of the nineteen types, a Content-Disposition file name with one of their extensions, or a generic binary type at an address that names one, sends it down the document path: downloaded directly, else fetched unparsed from Firecrawl for a flat credit, and parsed by LiteParse. Firecrawl is never asked to parse it.
- **The second guard.** Page reads keep `parsers: []`. A PDF that still comes back through Firecrawl (the server refused TapeLoop's own requests) is decoded from that same answer and parsed here: one flat credit in all, no second fetch. Any other document type that comes back is read the document way and Firecrawl's Markdown is never used; Firecrawl offers no option to stop it converting those, so in that one case (the server refuses TapeLoop's direct requests, and then Firecrawl converts the file) Firecrawl has seen and converted it once before TapeLoop reads its own copy, for two credits at most.
- Tests (`packages/shared/test/research.test.ts`, "a document behind a plain address"): an address with no extension serving a PDF and one serving a spreadsheet (by Content-Disposition) are read with no request to Firecrawl and no credit; with the server refusing TapeLoop, the PDF costs one flat credit and the request carries `parsers: []`; a spreadsheet Firecrawl converted is never used as converted.

**The real run's credits** (missing from the first report's summary): 21 Firecrawl credits, 968 left afterwards (989 before). The probes above spent 2 more (966).

**How the real run's researchers spent their steps.** Four researchers, ten steps each, 40 in all: 12 searches (7 free: Tiny Tapeout's index and GitHub; 3 through Firecrawl; 2 GitHub searches that failed on the qualifier bug since fixed), 16 page reads through Firecrawl, 5 repository files through gh, 5 first reads of a document (TL16C550D, SC16C550B, the RP2040 datasheet, the demo-board PDF), and 2 reads that failed (the ATmega328P PDF, PC16550D's 404). A further 17 reads cost no step: 11 inside a document already parsed (`find` and page ranges in the RP2040 and 16550 datasheets) and 6 more parts of a page already read. 11 requests were refused after the budget. The budget is unchanged; the owner decides after reading this.

**The stubbed runs again, on the build that reads every page through Firecrawl** (`tools/live-driver/runs/research-{a3,b3,b4,d3,e3,e4,f3,g3,g4,g5,cite,cite2}.json`; projects and transcripts as before). C (skip) and H (no key) did not change path and were not re-run.

| Run | Outcome |
|---|---|
| A | grilling, plan, research, `/to-spec`; 6 credits; every page read through Firecrawl (33 page reads across A, B, D and G) |
| B | edit path, one researcher at a time; with a 5-credit stub account the researchers spent exactly 5 and stopped, so it was run again with 2: then a page read fell back to a direct read once the credits were used up ("the server answered HTTP 403; Firecrawl's credits for this month are used up", the stub refusing that page directly) |
| D | `/stop-research`: researchers cancelled with their findings kept, the run marked stopped |
| E | the model called the inverted polarity "deliberate" and asked nothing: the skill now says a contradiction is a conflict even when the agreement looks deliberate. Run again, it asked the conflict question before any spec was written |
| F | the two-step budget: 19 refusals |
| G | with a cap of 6, then 3, the researchers never reached it (most reads were addresses the stub does not serve, which cost nothing); with a cap of 1 the ledger stopped at 1 of 1 and later reads fell back to a direct read ("this run reached its credit cap") |
| Citation run | first run: decisions the grilling agreed were kept word for word with no citation, new assumptions were cited (`check-citations.mjs` failed one case); to-spec now says the citation goes after the agreed wording. Run again: every decision the research bears on (8N1 at 115200, idle high, reset high, 434 clocks per bit) cites an existing finding, the START pin and the HDL cite nothing, no citation problem |

Model cost of these runs: about $3.9 (leads $1.79, sub-agents $2.11); the stub spent no real credit. The key appeared in no output of any run (the driver's check).

### 2026-11-29 (later): tuning the budget, the priorities, the follow-up pass and the angles left out

The owner's brief after reading the real UART report: the budget ended before its most important open items were checked, steps went on confirming textbook facts, and two angles were left out without saying so.

- **Budget.** Each researcher's track now has 12 steps by default, the setting `research.trackSteps` (bounds 4 to 30). A `subagent` task may ask for fewer, never more (it was clamped to 8 to 12, default 10). The plan dialog's estimate is now about 1.4 credits a step for the tracks' steps and the follow-up pass's (`estimateCredits`), within the cap.
- **Priorities.** Steps go first to what a spec decision depends on and is not yet known; a fact that is standard knowledge (8N1 sends the least significant bit first) gets one primary source and one step. The skill, the researcher's brief in `TRACKS.md` (which now also names the decisions waiting on the track) and the `researcher` role say so. Only the model can tell a textbook fact, so this is an instruction; the tools cannot enforce it.
- **The follow-up pass** has its own budget, the setting `research.followupSteps` (6, bounds 1 to 20), in all. After the tracks return, the lead calls `tt_research` with `action: followup` and the unresolved items a spec decision depends on, most important first, each naming its decision. With none, the pass is skipped. Otherwise a step counter in a file (`<run>-followup.json` beside the ledger, locked like it) is shared by the pass's `researcher` (`pass: followup` on its task, refused before the pass is open) and the lead's own `tt_web_search` and `tt_web_read`, which count against it from then on. At most one pass per run. `finish` says how many of its steps it took. The report's new "Follow-up pass" section says what it tried and what it settled. The check of the spec's numbers is still a separate fresh researcher with a track's budget, not part of the pass.
- **Angles left out.** `tt_research` `plan` takes `anglesLeftOut`, a one-line reason for each of the six angles no sub-question covers, and refuses a plan that leaves one out without a reason. The dialog lists them under "Not researched (edit the list to add one)". The report has a new "Angles left out" section, and `finish` refuses a report that does not name an angle the plan left out.
- **Tests.** Unit tests: the 12-step default and the settings; the estimate follows the setting; the role, the brief and the skill carry the one-step rule; the dialog lists the angles left out, a plan without a reason is refused, and a report missing one is refused; the pass is skipped with no qualifying item; the pass's 6 steps are shared by the lead and its researcher (another process) and refused at 6; the pass's researcher gets the shared counter. A stubbed live run (`tools/live-driver/runs/research-t1.json`, a stub web with one extra page, `packages/shared/test/fixtures/research/web-tuning`) checked by `tools/live-driver/check-tuning.mjs` passed: dialog and report list the three angles left out with reasons, tracks took 12, 10 and 12 steps, none went on the bit order, and the pass took its 2 items (each naming its decision) and 6 of its 6 steps.
- **The real run again** (`tools/live-driver/runs/research-real-uart-2.json`, the same request, research only, no `/to-spec`): **10 credits** (966 before, 956 after) and about $0.75 of model time. Its report is `~/tapeloop-live/research-2026-11-29/uart-real-2/docs/research.md`, with a copy beside the first run's at `uart-real/docs/research-after-tuning.md`. `check-tuning.mjs` passed.
  - **Steps.** The three tracks took 12, 12 and 4 of their 12 steps: 6 searches (all free; no Firecrawl search), 10 page reads through Firecrawl (the 10 credits), 8 repository files through gh and 4 first reads of a document (the RP2040 datasheet, in two tracks; TI's TL16C550D datasheet; ARM's PL011 UART manual), plus 20 free reads (12 inside a parsed document, 8 of a page or file already read). One request was refused at the budget. The bit order took one step, the first read of the TL16C550D datasheet; the same document then gave the frame's idle, start and stop levels for free. The follow-up pass had one item (whether the v3 board's RP2350 can receive `uo[0]` without taking a data or START pin) and took 3 of its 6 steps: the RP2350 datasheet, one free GitHub search and one firmware file. The check of the numbers took 5 steps.
  - **Against the first run's three unresolved items.** (1) The board's clock path is now traced to primary sources for the RP2040 firmware (the firmware's PWM call, MicroPython's `machine_pwm.c` and the RP2040 datasheet's PLL and PWM pages). The board revision, the installed firmware and a measurement are still open, because no source can settle them. (2) The UART pin setup is settled for the v3 RP2350 board by the follow-up pass: `uo[0]` reaches GPIO33, UART0 RX, and only the receive pin is configured, so no UART transmit pin takes a data input. USB is settled the other way: nothing forwards UART bytes automatically, and the demo prints the byte over the USB console. The board test is still open. (3) No manufacturer-guaranteed mismatch figure was found. The receiver's sampling now comes from the RP2040 datasheet instead of an application note, and stays a model.
