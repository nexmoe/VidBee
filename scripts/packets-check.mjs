import { existsSync, statSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";

const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const dated = /^(\d{4}-\d{2}-\d{2})-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
const text = (value) => typeof value === "string" && value.trim().length > 0;
const list = (value) => Array.isArray(value) && value.length > 0 && value.every(text);
const date = (value) => text(value) && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
const fields = {
  Exploration: ["status", "stage", "next"],
  Goal: ["status", "from", "carriedFrom"],
  History: ["date"],
  Research: ["tags"],
  Decision: ["date", "state", "chose", "asked", "options", "recommended", "answer",
    "decides", "confirms", "supersedes", "superseded_by", "reversal", "governs"],
};

let errors = 0;
let documents = 0;
const steps = new Map();
const decisions = new Map();

function fail(file, message) {
  console.error(file + ": " + message);
  errors++;
}

function checkDecision(file, data, body) {
  decisions.set(file.slice(0, -3), data);
  const open = data.state === "open";
  if (!["open", "answered", "superseded"].includes(data.state)) fail(file, "invalid state");
  if (!date(data.date) || !basename(file).startsWith(data.date + "-")) {
    fail(file, "date must match the filename");
  }
  const labels = data.options;
  if (!list(labels) || new Set(labels).size !== labels.length || !labels.includes(data.recommended)) {
    fail(file, "expected distinct options and a recommended label from that list");
  }
  if ([...(Array.isArray(labels) ? labels : []), data.answer].some(v => text(v) && v.endsWith(" (Recommended)"))) {
    fail(file, "remove the dialog suffix from stored labels");
  }
  if (open) {
    for (const key of ["chose", "asked", "answer", "supersedes", "superseded_by", "confirms"]) {
      if (key in data) fail(file, "open decision cannot have " + key);
    }
  } else {
    const human = data.chose === "benjamin" && ["dialog", "chat"].includes(data.asked);
    const delegated = data.chose === "orchestrator" && data.asked === "delegated"
      && list(labels) && labels.includes(data.answer);
    if (!text(data.answer) || !(human || delegated)) fail(file, "invalid chose, asked or answer");
  }
  for (const key of ["supersedes", "superseded_by", "confirms"]) {
    if (key !== "confirms" && text(data[key])) data[key] = [data[key]];
    if (key in data && !list(data[key])) fail(file, key + " must list decision paths");
  }
  if (data.state === "superseded" && !data.superseded_by) fail(file, "missing superseded_by");
  if ("reversal" in data && !text(data.reversal)) fail(file, "invalid reversal");
  const sections = open ? ["Question"] : ["Question", "Answer", "Rationale", "Reverse|Reversal|How to reverse"];
  for (const section of sections) {
    const label = new RegExp("^(?:#+ |[-*] )?(?:\\*\\*)?(?:" + section + ")(?:\\*\\*)?:?(?:\\*\\*)?\\s+\\S", "im");
    if (!label.test(body)) fail(file, "missing decision section " + section.split("|")[0]);
  }
}

function checkPlan(file, body) {
  const ids = new Set();
  steps.set(dirname(file), ids);
  const lines = body.split("\n");
  const cells = line => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(s => s.trim());
  let found = false;
  for (let i = 0; i < lines.length - 1; i++) {
    if (!lines[i].includes("|") || !cells(lines[i + 1]).every(s => /^:?-+:?$/.test(s))) continue;
    const header = cells(lines[i]);
    const column = header.findIndex(s => /^status$/i.test(s));
    if (column < 0) continue;
    const numbered = !found && /^(#|step)$/i.test(header[0]);
    found ||= numbered;
    i += 2;
    for (; i < lines.length && lines[i].includes("|"); i++) {
      const row = cells(lines[i]);
      const status = row[column] ?? "";
      if (!/^(todo|doing|done|dropped)( \[[^\]]+\]\([^\s)]+\))?$/.test(status)) {
        fail(file + ":" + (i + 1), "invalid Status '" + status + "' (todo, doing, done or dropped, optionally one link)");
      }
      if (numbered && /^\d+$/.test(row[0])) {
        if (ids.has(row[0])) fail(file, "duplicate step " + row[0]);
        ids.add(row[0]);
      }
    }
    i--;
  }
  if (!found || !ids.size) fail(file, "expected numbered steps with a Status column");
}

function checkFile(file, type) {
  if (!existsSync(file) || !statSync(file).isFile()) return fail(file, "missing required file");
  documents++;
  const source = readFileSync(file, "utf8").replaceAll("\r\n", "\n");
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(source);
  if (!match) return fail(file, "missing YAML frontmatter");
  let data;
  try {
    data = Bun.YAML.parse(match[1]);
  } catch (error) {
    return fail(file, error.message);
  }
  if (!data || data.type !== type) return fail(file, "expected type: " + type);
  const required = ["type", "title"];
  if (type !== "Decision") required.push("description");
  if (type === "Exploration") required.push("next");
  const allowed = [...required, "terms", ...(fields[type] ?? [])];
  for (const key of required) if (!text(data[key])) fail(file, "missing or invalid " + key);
  for (const key of Object.keys(data)) {
    if (!allowed.includes(key)) fail(file, "unexpected field " + key);
    if (["terms", "tags", "governs"].includes(key) && !list(data[key])) fail(file, "invalid " + key);
  }
  const body = source.slice(match[0].length);
  // Blank examples and metadata without shifting reported line numbers.
  const blank = value => value.replace(/[^\n]/g, " ");
  const prose = blank(match[0]) + body.replace(/^ {0,3}(`{3,}|~{3,}).*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm, blank);
  if (!body.trim()) fail(file, "empty document");
  Bun.markdown.render(body, {
    link(label, { href }) {
      const path = href.split(/[?#]/)[0];
      if (path && !/^(?:[a-z][\w+.-]*:|\/\/)/i.test(path) && !existsSync(resolve(dirname(file), path))) {
        fail(file, "broken link " + href);
      }
      return label;
    },
  });
  if (type === "Brief") {
    for (const section of ["Problem", "Appetite", "Sketch", "Rabbit holes", "No-gos", "Map"]) {
      if (!new RegExp("^## " + section + "[ \t]*$", "im").test(prose)) fail(file, "missing " + section);
    }
  }
  if (type === "Decision") checkDecision(file, data, prose);
  if (type === "Plan") checkPlan(file, prose);
  if (type === "History" && "date" in data && !date(data.date)) fail(file, "invalid date");
  if (type === "Exploration") {
    if (!["active", "parked", "graduated", "dropped"].includes(data.status)) fail(file, "invalid status");
    if (!["capture", "research", "shape", "graduated"].includes(data.stage)) fail(file, "invalid stage");
    if ((data.status === "graduated") !== (data.stage === "graduated")) fail(file, "graduation status and stage disagree");
    if (data.status === "graduated" && !existsSync(dirname(file) + "/BRIEF.md")) fail(file, "missing BRIEF.md");
  }
  if (type === "Goal") {
    if (!["active", "done", "dropped"].includes(data.status)) fail(file, "invalid status");
    if (!packet(data.from, "explorations")) fail(file, "from must name an existing exploration");
    if ("carriedFrom" in data && !packet(data.carriedFrom, "goals")) fail(file, "invalid carriedFrom");
  }
}

function packet(id, root) {
  if (!text(id)) return false;
  const [folder, name, ...extra] = id.split("/");
  return folder === root && !!name && slug.test(name) && !extra.length
    && existsSync(id + (root === "goals" ? "/SPEC.md" : "/README.md"));
}

function scan(root, required, optional, folders) {
  if (!existsSync(root) || !statSync(root).isDirectory()) return fail(root, "missing packet root");
  checkFile(root + "/README.md", "Index");
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.name === "README.md") continue;
    const dir = root + "/" + entry.name;
    if (!entry.isDirectory() || !slug.test(entry.name)) {
      fail(dir, "expected a packet directory with a lowercase slug");
      continue;
    }
    for (const [name, type] of Object.entries(required)) checkFile(dir + "/" + name, type);
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const path = dir + "/" + item.name;
      if (Object.hasOwn(required, item.name)) continue;
      if (item.isFile() && Object.hasOwn(optional, item.name)) {
        checkFile(path, optional[item.name]);
      } else if (item.isDirectory() && Object.hasOwn(folders, item.name)) {
        for (const child of readdirSync(path, { withFileTypes: true })) {
          const file = path + "/" + child.name;
          const valid = item.name === "research" ? /^\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/.test(child.name)
            : date(dated.exec(child.name)?.[1]);
          if (!valid || !child.isFile()) fail(file, "invalid " + item.name + " filename");
          else checkFile(file, folders[item.name]);
        }
      } else fail(path, "unexpected packet entry");
    }
  }
}

scan("explorations", { "README.md": "Exploration" }, { "CAPTURE.md": "Capture", "BRIEF.md": "Brief" },
  { research: "Research", decisions: "Decision" });
scan("goals", { "SPEC.md": "Goal", "PLAN.md": "Plan" }, {}, { history: "History" });

for (const [id, data] of decisions) {
  const file = id + ".md";
  if ("decides" in data) {
    const [target, step, ...rest] = String(data.decides).split("#");
    const valid = step === undefined ? packet(target, "explorations") || packet(target, "goals") : steps.get(target)?.has(step);
    if (!text(data.decides) || rest.length || !valid) fail(file, "invalid decides target");
  }
  for (const key of ["confirms", "supersedes", "superseded_by"]) {
    if (!list(data[key])) continue;
    for (const ref of data[key]) {
      const [target, part] = ref.split("#");
      const other = decisions.get(target);
      if (!other || target === id || other.state === "open") fail(file, "invalid " + key + " reference " + ref);
      if (key === "confirms" && (part !== undefined || data.chose !== "benjamin" || other?.chose !== "orchestrator"
        || data.confirms.indexOf(ref) !== data.confirms.lastIndexOf(ref))) fail(file, "invalid confirmation " + ref);
    }
  }
}
if (errors) process.exitCode = 1;
else console.log("Packets OK (" + documents + " documents)");
