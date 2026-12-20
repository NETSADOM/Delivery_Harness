// A home per product: a git repository opened by the harness with issues, commits under the harness's own identity, and
// commits that name their issue and the run that made them. Checks live in a SEPARATE repository that the
// builder never receives (the builder is a model call that is only ever given the mold).
//
// Remotes, first that applies:
//  - SIMHOURS_GIT_REMOTE (the Sim Hours sandbox): "{repo}" in it is replaced by the repo name; a URL ending
//    in "/" gets "<repo>.git" appended; any other URL is one repository, and each product goes to its own branch.
//  - GH_OWNER with the GitHub CLI logged in: "gh repo create <owner>/<repo> --private", issues on GitHub.
//    HARNESS_GH_TOKEN makes the harness's own account the creator instead of the signed-in one.
//  - none: local repository only (issues in ISSUES.md), pushed later.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { DATA, env, trace } from "../infra.mjs";

const BOT = { name: env.BOT_NAME ?? "halden-factory-bot", email: env.BOT_EMAIL ?? "halden-factory-bot@users.noreply.github.com" };
const root = fileURLToPath(DATA);
// With HARNESS_GH_TOKEN (a token of the harness's own GitHub account) repositories, issues and pushes are made by that account.
// Without it they are made by whoever is signed in to the GitHub CLI.
const account = () => env.HARNESS_GH_TOKEN ? { ...process.env, GH_TOKEN: env.HARNESS_GH_TOKEN } : process.env;
// Never wait on a sign-in window or a stuck network during a run: a push that fails stays local and goes with the next one.
const git = (cwd, ...args) => execFileSync("git", args, { cwd, timeout: 45000, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...account(), GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" } }).trim();
const gh = (...args) => execFileSync("gh", args, { timeout: 30000, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: account() }).trim();

/** The GitHub account that repositories and issues would be created with now. */
export const creator = () => gh("api", "user", "--jq", ".login");

function remoteFor(name) {
  const r = env.SIMHOURS_GIT_REMOTE;
  if (r) {
    if (r.includes("{repo}")) return { url: r.replace("{repo}", name), branch: "main", kind: "sandbox" };
    if (r.endsWith("/")) return { url: `${r}${name}.git`, branch: "main", kind: "sandbox" };
    return { url: r, branch: name, kind: "sandbox-branch" };
  }
  if (env.GH_OWNER) return { url: `https://github.com/${env.GH_OWNER}/${name}.git`, branch: "main", kind: "github", slug: `${env.GH_OWNER}/${name}` };
  return null;
}

export class Repo {
  constructor(name, { kind = "product" } = {}) {
    this.name = name; this.kind = kind;
    this.dir = join(root, kind === "checks" ? "checks" : "repos", name);
    this.remote = remoteFor(name);
  }
  init({ description = "" } = {}) {
    mkdirSync(this.dir, { recursive: true });
    if (!existsSync(join(this.dir, ".git"))) {
      git(this.dir, "init", "-q", "-b", this.remote?.branch ?? "main");
      git(this.dir, "config", "user.name", BOT.name);
      git(this.dir, "config", "user.email", BOT.email);
      if (this.remote) git(this.dir, "remote", "add", "origin", this.remote.url);
      if (this.remote?.kind === "github") {
        git(this.dir, "config", "credential.helper", ""); git(this.dir, "config", "--add", "credential.helper", "!gh auth git-credential");
        try { gh("repo", "create", this.remote.slug, "--private", "--description", description.slice(0, 300)); trace("repo", "repo.created", { slug: this.remote.slug }); }
        catch (e) { trace("repo", "repo.create_error", { slug: this.remote.slug, error: String(e.stderr ?? e.message).slice(0, 300) }); }
      }
    }
    return this;
  }
  /** An issue for a piece of work. GitHub issue when the remote is GitHub; otherwise a numbered entry in ISSUES.md. */
  issue(title, body = "") {
    if (this.remote?.kind === "github") {
      try { const url = gh("issue", "create", "-R", this.remote.slug, "-t", title, "-b", body || title); return { number: Number(url.split("/").pop()), url }; }
      catch (e) { trace("repo", "issue.error", { error: String(e.stderr ?? e.message).slice(0, 300) }); }
    }
    const f = join(this.dir, "ISSUES.md");
    const prev = existsSync(f) ? readFileSync(f, "utf8") : "# Issues\n\nOpened by the harness; each commit names the issue it closes.\n";
    const number = (prev.match(/^## #\d+/gm) ?? []).length + 1;
    writeFileSync(f, `${prev}\n## #${number} ${title}\n\n${body}\n`);
    return { number, url: `ISSUES.md#${number}` };
  }
  /** Write files and commit. The message names the issue and the run. Returns the commit sha. */
  commit(files, message) {
    for (const [p, content] of Object.entries(files)) {
      const full = join(this.dir, p);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, typeof content === "string" ? content : JSON.stringify(content, null, 2) + "\n");
    }
    git(this.dir, "add", "-A");
    try { git(this.dir, "commit", "-q", "-m", message); } catch (e) { if (!/nothing to commit/.test(String(e.stdout ?? "") + String(e.stderr ?? ""))) throw e; }
    return git(this.dir, "rev-parse", "HEAD");
  }
  /** Push to the remote. Failures are logged; the commit stays local and is pushed on the next try. */
  push() {
    if (!this.remote) return { pushed: false, why: "no remote" };
    try { git(this.dir, "push", "-q", "origin", `HEAD:${this.remote.branch}`); return { pushed: true, url: this.remote.url.replace(/\/\/[^@/]+@/, "//") }; }
    catch (e) { const why = String(e.stderr ?? e.message).replace(/\/\/[^@/\s]+@/g, "//").slice(0, 300); trace("repo", "push.error", { repo: this.name, why }); return { pushed: false, why }; }
  }
  publicUrl() {
    if (this.remote?.kind === "github") return `https://github.com/${this.remote.slug}`;
    if (this.remote) return this.remote.url.replace(/\/\/[^@/]+@/, "//").replace(/\.git$/, "");
    return null;
  }
  read(p) { const f = join(this.dir, p); return existsSync(f) ? readFileSync(f, "utf8") : null; }
}
