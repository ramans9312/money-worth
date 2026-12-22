const fs = require("node:fs");
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
if (!config.resolver.assetExts.includes("wasm"))
  config.resolver.assetExts.push("wasm");
const enhance = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const handler = enhance ? enhance(middleware, server) : middleware;
  return (request, response, next) => {
    response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
    handler(request, response, next);
  };
};

// The committed credential module is an empty stub. An owner's private Android
// build must opt in explicitly; a leftover generated file is never bundled.
if (process.env.MONEYWORTH_PRIVATE_BUILD === "1") {
  const stub = path.join(__dirname, "src/features/banking/credential.ts");
  const generated = path.join(__dirname, "credentials/openfeed/embedded.ts");
  if (!fs.existsSync(generated))
    throw new Error(
      "MONEYWORTH_PRIVATE_BUILD=1 needs a generated credential. Run npm run openfeed:prepare first.",
    );
  const resolveRequest = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, name, platform) => {
    const result = (resolveRequest ?? context.resolveRequest)(
      context,
      name,
      platform,
    );
    return platform === "android" &&
      result.type === "sourceFile" &&
      path.resolve(result.filePath) === stub
      ? { ...result, filePath: generated }
      : result;
  };
}
module.exports = config;
