/* Site configuration. edgeUrl: the Cloudflare Worker that holds the Groq key and proxies
   Yahoo price history for hand-added tickers. Leave empty to run without them. */
window.UNDERLYING_LAB_CONFIG = {
  mode: "static",
  edgeUrl: "https://underlying-lab-edge.salhi-reda47.workers.dev",
};
