/* global __dirname */
// Owner-only build input for a private APK. Reads a local JSON file named by
// MONEYWORTH_OPENFEED_CONFIG and never prints its contents.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}
const source = process.env.MONEYWORTH_OPENFEED_CONFIG;
if (!source)
  fail(
    "Set MONEYWORTH_OPENFEED_CONFIG to the path of your local connection JSON. Public builds do not need this step.",
  );
const root = path.resolve(__dirname, "..");
const configPath = path.resolve(source);
const inside = path.relative(root, configPath);
if (!inside.startsWith("..") && !path.isAbsolute(inside))
  fail("Keep the connection JSON and private key outside this repository.");

let payload;
try {
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  for (const key of [
    "issuer",
    "resource",
    "clientId",
    "appId",
    "kid",
    "privateKeyFile",
  ])
    if (typeof config[key] !== "string" || !config[key])
      fail(`Connection JSON is missing "${key}".`);
  for (const key of ["issuer", "resource"])
    if (new URL(config[key]).protocol !== "https:")
      fail(`"${key}" must be an HTTPS address.`);
  const privatePem = fs.readFileSync(
    path.resolve(path.dirname(configPath), config.privateKeyFile),
    "utf8",
  );
  if (crypto.createPrivateKey(privatePem).asymmetricKeyType !== "rsa")
    fail("The signing key must be an RSA private key.");
  const { issuer, resource, clientId, appId, kid } = config;
  payload = { issuer, resource, clientId, appId, kid, privatePem };
} catch {
  // Parser and OpenSSL messages can quote their input, so do not echo them.
  fail("Could not read the connection JSON or its RSA private key.");
}
const output = path.join(root, "credentials", "openfeed");
fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(
  path.join(output, "embedded.ts"),
  `// Generated private Android build input. Never commit or share.\nexport const openfeedCredential = ${JSON.stringify(payload)};\n`,
  { mode: 0o600 },
);
process.stdout.write("Prepared private Openfeed Android build input.\n");
