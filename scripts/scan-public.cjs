/* global __dirname */
// Deterministic check of every file Git tracks or would add. Reports the file,
// line and rule only, never the matched text.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const files = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  { cwd: root, encoding: "utf8" },
)
  .split("\0")
  .filter((file) => file && fs.existsSync(path.join(root, file)));

const forbiddenPath =
  /(^|\/)(credentials|android|ios|builds|dist)\/|(^|\/)(credentials\.json|embedded\.ts|google-services\.json|\.env(?!\.example$)[^/]*)$|\.(pem|key|p8|p12|pfx|jks|keystore|db|sqlite3?|apk|aab|log)$/i;
const rules = [
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["JWT", /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/],
  [
    "provider token",
    /\b(?:gh[pousr]_\w{30,}|github_pat_\w{30,}|AKIA[0-9A-Z]{16}|AIza[\w-]{35}|sk-[\w-]{20,}|xox[abprs]-[\w-]{10,})/,
  ],
  ["JWK private member", /"d"\s*:\s*"[\w-]{40,}"/],
  ["EAS project or owner", /"(?:projectId|owner)"\s*:/],
  ["local user path", /(?:[A-Z]:[\\/]+Users|\/Users|\/home)[\\/]+\w+/i],
  ["live bank endpoint", /https:\/\/[\w.-]*openfeed\.au\b/i],
  ["non-example Android package", /\bcom\.(?!example\.)\w+\.moneyworth\b/],
];
const uuid = /\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi;
const syntheticUuid =
  /^(?:0{8}-0000-4000-8000-0{10}\d\d|1{8}-1111-4111-8111-1{10}\d\d|2{8}-2222-4222-8222-2{10}\d\d)$/;
// npm copies this maintainer contact into deprecation notices in the lockfile.
const lockfileNotice = /"deprecated": "Old versions of glob /;
const email = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi;
// Optional private denylist (one literal per line), kept outside the repo.
const terms = process.env.PUBLIC_SCAN_TERMS_FILE
  ? fs
      .readFileSync(process.env.PUBLIC_SCAN_TERMS_FILE, "utf8")
      .split(/\r?\n/)
      .map((term) => term.trim().toLowerCase())
      .filter(Boolean)
  : [];

const findings = [];
for (const file of files) {
  if (forbiddenPath.test(file)) findings.push(`${file}: forbidden path`);
  const text = fs.readFileSync(path.join(root, file)).toString("latin1");
  text.split("\n").forEach((line, index) => {
    const report = (rule) => findings.push(`${file}:${index + 1}: ${rule}`);
    for (const [rule, pattern] of rules) if (pattern.test(line)) report(rule);
    if ((line.match(uuid) ?? []).some((id) => !syntheticUuid.test(id)))
      report("non-synthetic UUID");
    if (
      !file.endsWith(".png") &&
      !(file === "package-lock.json" && lockfileNotice.test(line)) &&
      (line.match(email) ?? []).some(
        (value) =>
          !/\.(png|js|ts|json)$|@(?:[\w-]+\.)*example(?:\.com)?$/i.test(value),
      )
    )
      report("email address");
    const lower = line.toLowerCase();
    terms.forEach((term, i) => {
      if (lower.includes(term)) report(`private term ${i + 1}`);
    });
  });
}
if (findings.length) {
  process.stderr.write(`${findings.join("\n")}\n`);
  process.exit(1);
}
process.stdout.write(
  `Scanned ${files.length} files with ${rules.length + 3} rules and ${terms.length} private terms: no findings.\n`,
);
