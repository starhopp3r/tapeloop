# HTML report (full process)

One self-contained HTML file in the temporary directory, so nothing lands in the project. Tailwind and Mermaid come from their CDNs; everything else is inline.

## Scaffold

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>RTL architecture review: {{project title}}</title>
    <script src="https://cdn.tailwindcss.com"></script>
    <script type="module">
      import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";
      mermaid.initialize({ startOnLoad: true, theme: "neutral", securityLevel: "strict" });
    </script>
  </head>
  <body class="bg-stone-50 text-slate-900 font-sans">
    <main class="max-w-5xl mx-auto px-6 py-12 space-y-12">
      <header>...</header>
      <section id="candidates" class="space-y-10">...</section>
      <section id="top-recommendation">...</section>
    </main>
  </body>
</html>
```

## Header

The project's title and top module, the date, the base commit, and a small legend: a solid box is a module, a thick dark box a module with a narrow interface, a red arrow a signal that crosses where it should not. No introduction: straight to the candidates.

## Candidate card

One `<article>` per candidate. The diagrams carry the weight; the words are few and use module-design's terms.

- **Title**: names the change ("Move the frame counter behind the PWM core's interface").
- **Badge**: the strength (`Strong` emerald, `Worth exploring` amber, `Speculative` slate).
- **Files**: monospaced list.
- **Before and after**: two diagrams side by side (patterns below).
- **Problem**: one sentence.
- **Change**: one sentence.
- **Gains**: bullets of six words or fewer, in the skill's terms: "one interface for the tests", "a change stays in one module", "wrapper only maps pins".
- **Tests**: which tests survive unchanged, which move.
- **ADR note**, if it reopens one: one line in an amber box.

If a diagram needs a paragraph to be understood, redraw the diagram.

## Diagram patterns

Mix them; do not draw every candidate the same way.

- **Hierarchy graph** (Mermaid `flowchart`): which module instantiates which, edges labelled with the signals between them. Colour the edges that expose internal registers red; draw the proposed module with a thick border.
- **Port mass**: two rectangles per module, one for the interface (its ports) and one for the implementation. Before: the interface nearly as tall as the implementation (a wide interface). After: a short interface over a tall implementation.
- **Pin path**: the path from an input pin to an output pin as stacked bands, one per module it passes through. Before: many thin bands doing little. After: one band named for what it does.
- **Duplicated logic**: the same counter or synchroniser drawn in each module that has it, then once, behind one interface.

Keep each diagram about 320 px tall so before and after sit side by side. Module labels in `text-xs uppercase tracking-wider`, so they read as a schematic.

## Top recommendation

One larger card: the candidate's title, one sentence on why first, and a link to its card.

## Style

Plain words, few of them. Generous white space, one accent colour plus red and amber. No scripts other than the two CDN imports. Use the spec's names for signals and modules (the glossary's in full process), and module-design's words for structure: module, interface, implementation, narrow, wide, wrapper, core, DUT, flatten test, hierarchy.
