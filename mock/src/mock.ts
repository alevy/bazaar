/** The public mock: core, a market without payments, limits from a config file */
import pkg from "../package.json" with { type: "json" };
import { setLimits } from "@bzr/bazaar-server/limits/hooks.ts";
import { setMarket } from "@bzr/bazaar-server/market/hooks.ts";
import { runMock } from "./run.ts";
import { mockMarket, mockMarketExtensions } from "./market.ts";
import { fileLimits, readMockFile, seed } from "./config.ts";

setMarket(mockMarket);

await runMock({
  version: pkg.version,
  help: [
    "bzr mock [options]",
    " -i app ID. Default 'test'.",
    " -u app URL. Default 'http://localhost:8080'.",
    " -r redirect URI. Can be given several times. Default: the app URL.",
    " -n app name. Default 'Test App'.",
    " -o the app owner's email. Log in with it to manage the app. Default 'owner@example.com'.",
    " -p port. Default 3377.",
    " -c config file: users and their limits, products, purchases (see README).",
    " -h show this help",
    "Example: bzr mock -i my_app -u http://localhost:8080 -c bazaar.mock.json",
  ],
  configure: async (config, stores, args) => {
    config.extensions = mockMarketExtensions(config);
    if (args.config != null) {
      setLimits(
        fileLimits(await seed(stores, readMockFile(args.config), args)),
      );
    }
  },
});
