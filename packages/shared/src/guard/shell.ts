/**
 * A small parser for the shell commands the agent runs, for the guard (docs/security.md). It is
 * not a shell: it splits a script into simple commands, follows the nesting a reader can see
 * (subshells, groups, `$(...)`, backticks, process substitution, here-documents fed to a shell),
 * and expands only what it can know for certain: quotes, escapes, `~`, and variables whose value
 * is known. Anything else is marked `dynamic`, so callers can fail closed.
 *
 * What it does not do: run anything, expand aliases or functions, read script files, or follow
 * code in other languages (python -c, node -e). docs/security.md lists these gaps.
 */

/** One word after quote removal. */
export interface Word {
  /** The text with quotes removed and known variables expanded. */
  text: string;
  /** Contains an expansion whose value is unknown: a variable, `$(...)`, backticks, arithmetic. */
  dynamic: boolean;
  /** Contains an unquoted glob character (`*`, `?`, `[`). */
  glob: boolean;
}

export interface Redirect {
  /** `>`, `>>`, `>|`, `&>`, `&>>`, `<`, `<<`, `<<<`, `>&`, `<&`, `<>`. */
  op: string;
  /** The file descriptor written before the operator, when given. */
  fd?: number;
  target: Word;
}

export interface SimpleCommand {
  kind: "command";
  /** `NAME=value` words before the command name. */
  assigns: { name: string; value: Word }[];
  argv: Word[];
  redirects: Redirect[];
  /** The body of a here-document attached to this command, if any. */
  heredoc?: string;
  /** The command as written, for messages. */
  source: string;
}

/** Commands that run in their own scope: `( ... )`, `$( ... )`, backticks, `<( ... )`. */
export interface Subshell {
  kind: "subshell";
  items: ScriptItem[];
}

/**
 * Words that are not a command: a `for` loop's list, a `case` subject and patterns. They can still
 * name files (a loop over a glob), so the guard's checks on paths read them.
 */
export interface WordList {
  kind: "words";
  words: Word[];
}

export type ScriptItem = SimpleCommand | Subshell | WordList;

/** ANSI-C quoting's escapes, as bash decodes them in `$'...'`. */
export function decodeAnsiC(body: string): string {
  const simple: Record<string, string> = {
    a: "\x07",
    b: "\b",
    e: "\x1b",
    E: "\x1b",
    f: "\f",
    n: "\n",
    r: "\r",
    t: "\t",
    v: "\v",
    "\\": "\\",
    "'": "'",
    '"': '"',
    "?": "?",
  };
  return body.replace(
    /\\(x[0-9A-Fa-f]{1,2}|u[0-9A-Fa-f]{1,4}|U[0-9A-Fa-f]{1,8}|[0-7]{1,3}|c.|.)/g,
    (_m, e: string) => {
      if (/^[xuU]/.test(e)) {
        const cp = Number.parseInt(e.slice(1), 16);
        return cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
      }
      if (/^[0-7]/.test(e)) return String.fromCharCode(Number.parseInt(e, 8) & 0xff);
      if (e.startsWith("c")) return String.fromCharCode((e.charCodeAt(1) ?? 64) & 0x1f);
      return simple[e] ?? `\\${e}`;
    },
  );
}

const KEYWORDS = new Set([
  "if",
  "then",
  "else",
  "elif",
  "fi",
  "do",
  "done",
  "while",
  "until",
  "esac",
  "!",
  "{",
  "}",
  "coproc",
]);

type Token =
  | { t: "word"; raw: string; word: Word; nested: ScriptItem[] }
  | { t: "op"; op: string }
  | { t: "redir"; op: string; fd?: number }
  | { t: "open" }
  | { t: "close" };

class Lexer {
  i = 0;
  readonly s: string;
  readonly vars: Record<string, string>;
  constructor(s: string, vars: Record<string, string>) {
    this.s = s;
    this.vars = vars;
  }

  /** Reads `$(...)`, `<(...)` or backticks starting after the opener; returns the inner text. */
  private balanced(close: ")" | "`"): string {
    const start = this.i;
    if (close === "`") {
      while (this.i < this.s.length && this.s[this.i] !== "`") {
        if (this.s[this.i] === "\\") this.i++;
        this.i++;
      }
      const inner = this.s.slice(start, this.i);
      this.i++;
      return inner;
    }
    let depth = 1;
    while (this.i < this.s.length) {
      const c = this.s[this.i];
      if (c === "\\") {
        this.i += 2;
        continue;
      }
      if (c === "'") {
        const end = this.s.indexOf("'", this.i + 1);
        this.i = end < 0 ? this.s.length : end + 1;
        continue;
      }
      if (c === '"') {
        this.i++;
        while (this.i < this.s.length && this.s[this.i] !== '"') {
          if (this.s[this.i] === "\\") this.i++;
          this.i++;
        }
        this.i++;
        continue;
      }
      if (c === "(") depth++;
      if (c === ")") {
        depth--;
        if (depth === 0) {
          const inner = this.s.slice(start, this.i);
          this.i++;
          return inner;
        }
      }
      this.i++;
    }
    return this.s.slice(start);
  }

  /** Reads `$((...))` after the opening `((`, tracking nested parentheses until matching `))`. */
  private balancedArith(): string {
    const start = this.i;
    let depth = 2;
    while (this.i < this.s.length) {
      const c = this.s[this.i];
      if (c === "\\") {
        this.i += 2;
        continue;
      }
      if (c === "'") {
        const end = this.s.indexOf("'", this.i + 1);
        this.i = end < 0 ? this.s.length : end + 1;
        continue;
      }
      if (c === '"') {
        this.i++;
        while (this.i < this.s.length && this.s[this.i] !== '"') {
          if (this.s[this.i] === "\\") this.i++;
          this.i++;
        }
        this.i++;
        continue;
      }
      if (c === "(") depth++;
      else if (c === ")") {
        depth--;
        if (depth === 0) {
          const inner = this.s.slice(start, Math.max(start, this.i - 1));
          this.i++;
          return inner;
        }
      }
      this.i++;
    }
    return this.s.slice(start);
  }

  /** Reads `${...}` after the opening `{`, balancing nested braces, quotes, and substitutions. */
  private balancedBrace(): string {
    const start = this.i;
    let depth = 1;
    while (this.i < this.s.length) {
      const c = this.s[this.i];
      if (c === "\\") {
        this.i += 2;
        continue;
      }
      if (c === "'") {
        const end = this.s.indexOf("'", this.i + 1);
        this.i = end < 0 ? this.s.length : end + 1;
        continue;
      }
      if (c === '"') {
        this.i++;
        while (this.i < this.s.length && this.s[this.i] !== '"') {
          if (this.s[this.i] === "\\") this.i++;
          this.i++;
        }
        this.i++;
        continue;
      }
      if (c === "`") {
        this.i++;
        this.balanced("`");
        continue;
      }
      if (c === "$" && this.s[this.i + 1] === "(") {
        this.i += 2;
        this.balanced(")");
        continue;
      }
      if (c === "{") depth++;
      else if (c === "}") {
        depth--;
        if (depth === 0) {
          const inner = this.s.slice(start, this.i);
          this.i++;
          return inner;
        }
      }
      this.i++;
    }
    return this.s.slice(start);
  }

  /** Extracts nested `$(...)` and backtick command substitutions from an unquoted expansion body. */
  private extractSubstitutions(body: string, nested: ScriptItem[]): void {
    const sub = new Lexer(body, this.vars);
    while (sub.i < body.length) {
      const ch = body[sub.i];
      if (ch === "\\") {
        sub.i += 2;
        continue;
      }
      if (ch === "$" && body[sub.i + 1] === "(" && body[sub.i + 2] !== "(") {
        sub.i += 2;
        const inner = sub.balanced(")");
        nested.push({ kind: "subshell", items: parseItems(inner, this.vars) });
        continue;
      }
      if (ch === "`") {
        sub.i++;
        const inner = sub.balanced("`");
        nested.push({ kind: "subshell", items: parseItems(inner, this.vars) });
        continue;
      }
      sub.i++;
    }
  }

  /** `$NAME`, `${NAME}`, `${NAME:-x}`, `$(...)`, `$((...))`, `$?` and friends, after the `$`. */
  private dollar(nested: ScriptItem[]): { text: string; dynamic: boolean } {
    const s = this.s;
    if (s.startsWith("((", this.i)) {
      this.i += 2;
      const body = this.balancedArith();
      this.extractSubstitutions(body, nested);
      return { text: "$((…))", dynamic: true };
    }
    if (s[this.i] === "(") {
      this.i++;
      const inner = this.balanced(")");
      nested.push({ kind: "subshell", items: parseItems(inner, this.vars) });
      return { text: `$(${inner})`, dynamic: true };
    }
    if (s[this.i] === "{") {
      this.i++;
      const body = this.balancedBrace();
      const name = /^[A-Za-z_][A-Za-z0-9_]*$/.test(body) ? body : undefined;
      if (name && this.vars[name] !== undefined) return { text: this.vars[name], dynamic: false };
      this.extractSubstitutions(body, nested);
      return { text: `\${${body}}`, dynamic: true };
    }
    const m = /^([A-Za-z_][A-Za-z0-9_]*|[0-9?$!#@*-])/.exec(s.slice(this.i));
    if (!m) return { text: "$", dynamic: false };
    this.i += m[0].length;
    const name = m[0];
    if (this.vars[name] !== undefined) return { text: this.vars[name], dynamic: false };
    return { text: `$${name}`, dynamic: true };
  }

  next(): Token | undefined {
    const s = this.s;
    // Blanks, line continuations and comments.
    while (this.i < s.length) {
      const c = s[this.i];
      if (c === " " || c === "\t" || c === "\r") this.i++;
      else if (c === "\\" && s[this.i + 1] === "\n") this.i += 2;
      else if (c === "#") {
        while (this.i < s.length && s[this.i] !== "\n") this.i++;
      } else break;
    }
    if (this.i >= s.length) return undefined;
    const c = s[this.i] as string;
    const rest = s.slice(this.i);

    if (c === "\n") {
      this.i++;
      return { t: "op", op: "\n" };
    }
    const ops = ["&&", "||", ";;", "|&", ";", "|", "&"];
    // Redirections, with an optional file descriptor number before them.
    const redir = /^(\d*)(&>>|&>|>>|>\||>&|<<<|<<-|<<|<>|<&|>|<)/.exec(rest);
    if (redir && !(redir[2] === "<" && rest.startsWith("<("))) {
      if (!(redir[2] === ">" && rest.startsWith(">("))) {
        this.i += redir[0].length;
        const fd = redir[1] ? Number(redir[1]) : undefined;
        return { t: "redir", op: redir[2] as string, ...(fd === undefined ? {} : { fd }) };
      }
    }
    for (const op of ops) {
      if (rest.startsWith(op)) {
        this.i += op.length;
        return { t: "op", op };
      }
    }
    if (c === "(") {
      this.i++;
      return { t: "open" };
    }
    if (c === ")") {
      this.i++;
      return { t: "close" };
    }

    // A word.
    const nested: ScriptItem[] = [];
    let text = "";
    let dynamic = false;
    let glob = false;
    const start = this.i;
    const winPathWord = /^[A-Za-z]:\\|^\\\\/.test(s.slice(this.i));
    while (this.i < s.length) {
      const ch = s[this.i] as string;
      if (" \t\r\n;&|()".includes(ch)) {
        // `<(`/`>(` inside a word is process substitution; plain < and > end the word.
        break;
      }
      if (ch === "<" || ch === ">") {
        if (s[this.i + 1] === "(") {
          this.i += 2;
          const inner = this.balanced(")");
          nested.push({ kind: "subshell", items: parseItems(inner, this.vars) });
          text += "/dev/fd/N";
          dynamic = true;
          continue;
        }
        break;
      }
      if (ch === "\\") {
        if (winPathWord) {
          text += "\\";
          this.i++;
          continue;
        }
        text += s[this.i + 1] ?? "";
        this.i += 2;
        continue;
      }
      if (ch === "'") {
        const end = s.indexOf("'", this.i + 1);
        text += s.slice(this.i + 1, end < 0 ? s.length : end);
        this.i = end < 0 ? s.length : end + 1;
        continue;
      }
      if (ch === "$" && s[this.i + 1] === "'") {
        // ANSI-C quoting: escapes decoded as bash does (\x2e is a dot). A quote after a backslash
        // does not end it.
        let end = this.i + 2;
        while (end < s.length && s[end] !== "'") end += s[end] === "\\" ? 2 : 1;
        text += decodeAnsiC(s.slice(this.i + 2, Math.min(end, s.length)));
        this.i = end >= s.length ? s.length : end + 1;
        continue;
      }
      if (ch === "$" && s[this.i + 1] === '"') {
        // Locale double-quoting ($"..."): behaves like double quotes for word text and expansions.
        this.i++;
        continue;
      }
      if (ch === '"') {
        this.i++;
        while (this.i < s.length && s[this.i] !== '"') {
          const q = s[this.i] as string;
          if (q === "\\" && '"\\$`\n'.includes(s[this.i + 1] ?? "")) {
            text += s[this.i + 1] === "\n" ? "" : s[this.i + 1];
            this.i += 2;
          } else if (q === "$") {
            this.i++;
            const d = this.dollar(nested);
            text += d.text;
            dynamic ||= d.dynamic;
          } else if (q === "`") {
            this.i++;
            const inner = this.balanced("`");
            nested.push({ kind: "subshell", items: parseItems(inner, this.vars) });
            text += `\`${inner}\``;
            dynamic = true;
          } else {
            text += q;
            this.i++;
          }
        }
        this.i++;
        continue;
      }
      if (ch === "$") {
        this.i++;
        const d = this.dollar(nested);
        text += d.text;
        dynamic ||= d.dynamic;
        continue;
      }
      if (ch === "`") {
        this.i++;
        const inner = this.balanced("`");
        nested.push({ kind: "subshell", items: parseItems(inner, this.vars) });
        text += `\`${inner}\``;
        dynamic = true;
        continue;
      }
      if (ch === "~" && this.i === start) {
        const m = /^~([A-Za-z0-9_.-]*)/.exec(s.slice(this.i));
        const user = m?.[1] ?? "";
        this.i += 1 + user.length;
        if (user === "" && this.vars.HOME !== undefined) text += this.vars.HOME;
        else {
          text += `~${user}`;
          dynamic = true;
        }
        continue;
      }
      if (ch === "*" || ch === "?" || ch === "[") glob = true;
      text += ch;
      this.i++;
    }
    return { t: "word", raw: s.slice(start, this.i), word: { text, dynamic, glob }, nested };
  }

  /** Reads here-document bodies queued on the line just finished. */
  readHeredoc(delim: string, stripTabs: boolean): string {
    const lines: string[] = [];
    while (this.i < this.s.length) {
      const nl = this.s.indexOf("\n", this.i);
      const line = this.s.slice(this.i, nl < 0 ? this.s.length : nl);
      this.i = nl < 0 ? this.s.length : nl + 1;
      const cmp = stripTabs ? line.replace(/^\t+/, "") : line;
      if (cmp === delim) break;
      lines.push(cmp);
    }
    return lines.join("\n");
  }
  /** Scans an unquoted here-document body for `$(...)` and backtick command substitutions. */
  extractHeredocSubstitutions(body: string, nested: ScriptItem[]): void {
    this.extractSubstitutions(body, nested);
  }
}

const ASSIGN = /^([A-Za-z_][A-Za-z0-9_]*)\+?=/;

/** Parses a script into its commands and subshells, in order. */
export function parseItems(script: string, vars: Record<string, string> = {}): ScriptItem[] {
  const scope = { ...vars };
  const lexer = new Lexer(script, scope);
  const items: ScriptItem[] = [];
  let cmd: SimpleCommand | undefined;
  let cmdStart = 0;
  const pendingHeredocs: { cmd: SimpleCommand; delim: string; strip: boolean; quoted: boolean }[] =
    [];
  /** `for x in ...` and `case x in` take words that are not commands until `;`, newline or `in`. */
  let skipping: "for" | "case" | undefined;
  /** Inside a case branch's commands, where `;;` starts the next pattern. */
  let inCase = false;

  const finish = () => {
    if (!cmd) return;
    cmd.source = script.slice(cmdStart, lexer.i).trim();
    // A bare assignment sets a variable for the commands after it, when its value is known.
    if (cmd.argv.length === 0) {
      for (const a of cmd.assigns) {
        if (a.value.dynamic) delete scope[a.name];
        else scope[a.name] = a.value.text;
      }
    } else if (cmd.argv[0]?.text === "export" || cmd.argv[0]?.text === "declare") {
      for (const w of cmd.argv.slice(1)) {
        const m = ASSIGN.exec(w.text);
        if (m?.[1]) {
          if (w.dynamic) delete scope[m[1]];
          else scope[m[1]] = w.text.slice(m[0].length);
        }
      }
    }
    if (cmd.argv.length > 0 || cmd.assigns.length > 0 || cmd.redirects.length > 0) items.push(cmd);
    cmd = undefined;
  };

  for (;;) {
    const before = lexer.i;
    const tok = lexer.next();
    if (!tok) break;
    if (tok.t === "op") {
      finish();
      if (inCase && tok.op === ";;") skipping = "case";
      else if (skipping === "for") skipping = undefined;
      if (tok.op === "\n") {
        for (const h of pendingHeredocs.splice(0)) {
          const body = lexer.readHeredoc(h.delim, h.strip);
          h.cmd.heredoc = body;
          if (!h.quoted) lexer.extractHeredocSubstitutions(body, items);
        }
      }
      continue;
    }
    if (tok.t === "open") {
      finish();
      // `name() {` defines a function: its body still runs when called, so parse it too.
      const start = lexer.i;
      let depth = 1;
      let j = start;
      for (; j < script.length && depth > 0; j++) {
        const ch = script[j];
        if (ch === "\\") {
          j++;
        } else if (ch === "(") depth++;
        else if (ch === ")") depth--;
        else if (ch === "'") {
          const end = script.indexOf("'", j + 1);
          j = end < 0 ? script.length : end;
        } else if (ch === '"') {
          j++;
          while (j < script.length && script[j] !== '"') {
            if (script[j] === "\\") j++;
            j++;
          }
        }
      }
      const inner = script.slice(start, Math.max(start, j - 1));
      lexer.i = j;
      items.push({ kind: "subshell", items: parseItems(inner, scope) });
      continue;
    }
    if (tok.t === "close") {
      finish();
      if (skipping === "case") {
        skipping = undefined;
        inCase = true;
      }
      continue;
    }
    if (!cmd) {
      cmd = { kind: "command", assigns: [], argv: [], redirects: [], source: "" };
      cmdStart = before;
    }
    if (tok.t === "redir") {
      const target = lexer.next();
      if (target?.t === "word") {
        for (const n of target.nested) items.push(n);
        if (tok.op === "<<" || tok.op === "<<-") {
          const quoted = /['"\\]/.test(target.raw);
          pendingHeredocs.push({ cmd, delim: target.word.text, strip: tok.op === "<<-", quoted });
        }
        cmd.redirects.push({
          op: tok.op,
          ...(tok.fd === undefined ? {} : { fd: tok.fd }),
          target: target.word,
        });
      }
      continue;
    }
    // A word.
    for (const n of tok.nested) items.push(n);
    if (skipping) {
      items.push({ kind: "words", words: [tok.word] });
      if (skipping === "case" && tok.raw === "esac") {
        skipping = undefined;
        inCase = false;
      }
      cmd = undefined;
      continue;
    }
    if (cmd.argv.length === 0) {
      if (cmd.assigns.length === 0 && tok.raw === "esac") inCase = false;
      if (cmd.assigns.length === 0 && KEYWORDS.has(tok.raw)) continue;
      if (cmd.assigns.length === 0 && (tok.raw === "for" || tok.raw === "select")) {
        skipping = "for";
        continue;
      }
      if (cmd.assigns.length === 0 && tok.raw === "case") {
        skipping = "case";
        continue;
      }
      if (cmd.assigns.length === 0 && tok.raw === "function") {
        lexer.next();
        continue;
      }
      const m = ASSIGN.exec(tok.raw);
      if (m?.[1]) {
        const valueText = tok.word.text.slice(tok.word.text.indexOf("=") + 1);
        cmd.assigns.push({ name: m[1], value: { ...tok.word, text: valueText } });
        continue;
      }
    }
    cmd.argv.push(tok.word);
  }
  finish();
  return items;
}

/** Every simple command in a script, depth first, with nested commands before the outer one. */
export function flattenCommands(items: readonly ScriptItem[]): SimpleCommand[] {
  const out: SimpleCommand[] = [];
  for (const item of items) {
    if (item.kind === "command") out.push(item);
    else if (item.kind === "subshell") out.push(...flattenCommands(item.items));
  }
  return out;
}
