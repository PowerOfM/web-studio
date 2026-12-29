// Polyfills WebCrypto globals when running local CLI commands on older Node (<18)
// No-op on Node 18+, Node 20+, Bun, and Cloudflare Workers.
const nodeCrypto = require("crypto");
if (nodeCrypto.webcrypto) {
  if (!nodeCrypto.getRandomValues) {
    nodeCrypto.getRandomValues = nodeCrypto.webcrypto.getRandomValues.bind(
      nodeCrypto.webcrypto
    );
  }
  if (!nodeCrypto.subtle) {
    nodeCrypto.subtle = nodeCrypto.webcrypto.subtle;
  }
  if (!nodeCrypto.randomUUID && nodeCrypto.webcrypto.randomUUID) {
    nodeCrypto.randomUUID = nodeCrypto.webcrypto.randomUUID.bind(
      nodeCrypto.webcrypto
    );
  }
  if (!globalThis.crypto) {
    globalThis.crypto = nodeCrypto.webcrypto;
  }
}
