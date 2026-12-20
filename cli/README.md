# bzr: Bazaar from the terminal

A mock Bazaar to test your app locally, and your apps on a real Bazaar server.

## Mock

Everything the SDK does works on the mock, payments too: anyone can sell, and buying takes no payment.

```bash
npx @bzr/bazaar-cli mock -u http://localhost:5173/     # or: pnpm dlx @bzr/bazaar-cli mock ...
```

This launches a mock Bazaar server on port 3377, with an app with ID "test" (here at `http://localhost:5173/`). Data is in memory, gone on restart. Log in with any email, no code.

```bash
bzr mock [options]
  -i app ID. Default 'test'.
  -u app URL. Default 'http://localhost:8080'.
  -r redirect URI. Can be given several times. Default: the app URL.
  -n app name. Default 'Test App'.
  -o the app owner's email. Log in with it to manage the app. Default 'owner@example.com'.
  -p port. Default 3377.
  -c config file: users and orgs with their limits, products, purchases.
  -h show this help
```

### Payments

- Anyone can create products (`market.canSell()` answers `true`).
- The purchase popup (`purchases.openPopup`) shows Buy, Switch and Cancel buttons. Buying stores the purchase at once, as a paid checkout would, so `$purchases` rules, `purchases.list()` and `sales.list()` see it.
- The same rules as Bazaar: you can't buy your own product, nor a second subscription in a group (switch instead).

### Config file

Test limits, orgs and purchases without clicking through anything: `bzr mock -c bazaar.mock.json`.

```json
{
  "users": {
    "free@example.com": { "storageBytes": 1000000, "email": false },
    "busy@example.com": { "apiCallsPerMonth": 100 },
    "paid@example.com": { "handle": "paid", "name": "Paid Person" },
    "carol@example.com": {},
    "dave@example.com": {}
  },
  "orgs": {
    "acme": {
      "name": "Acme",
      "admins": ["carol@example.com"],
      "members": ["dave@example.com"],
      "storageBytes": 5000000
    }
  },
  "products": [
    {
      "id": "basic",
      "name": "Basic",
      "costInCents": 500,
      "repeatInterval": "month",
      "group": "plan"
    },
    {
      "id": "pro",
      "name": "Pro",
      "costInCents": 1500,
      "repeatInterval": "month",
      "group": "plan"
    }
  ],
  "purchases": [{ "user": "paid@example.com", "product": "pro" }]
}
```

- **`users`**: made at start, keyed by email. `handle` (default: from the email) and `name` are optional. Limits, each optional:
  - `storageBytes`: writes to the user's DBs and files, and to the DBs of apps they own, fail with `NoSpace` past it. The mock counts the bytes written since it started; deleting doesn't give them back.
  - `apiCallsPerMonth`: calls past it are refused ("You reached your monthly API call limit").
  - `email: false`: the email API refuses them.

  Users not in the file, and limits left out, have no limit.

- **`orgs`**: made at start, keyed by handle. `admins` (at least one) and `members` are emails in `users`; `name` defaults to the handle. `storageBytes` limits the org's own DBs and files, as for users. `orgs.list()` shows the org to its admins and members. As on Bazaar, the org's DBs give nobody access until granted, admins neither: an admin grants with `permissions.create` (e.g. `granteeType: "admins"`, or `"org"` with the org's ID for all members).

- **`products`**: sold in the app. `seller` (an email in `users`) defaults to the app owner. `repeatInterval`: `never`, `day`, `week`, `month` or `year`.
- **`purchases`**: bought at start. `canceled: true` for a canceled subscription.

## Your apps on a real Bazaar

Log in once in the browser, then create an app and add the address you publish it at as a redirect URI.

```bash
npm install -g @bzr/bazaar-cli
bzr login                                        # opens the browser to connect
bzr whoami
bzr apps create --name "Retreat RSVP" --url https://rsvp.example
bzr apps update <id> --add-redirect-uri https://rsvp.example/
bzr apps list
bzr logout
bzr help                                         # every command
```

- `login` opens the dashboard's consent page; allow it, and the CLI gets its own access, limited to reading and managing your apps. It can't see your apps' data or change your account. End it under Account → Connected tools, or with `bzr logout`.
- `login` takes the server from `--server`, else `BAZAAR_URL`, else the one the package was built with (`bzr help` shows it); a host alone means https. Your own server: `bzr login --server your-bazaar.example`. That server may hand you to the one your account lives on (its `iss`): the CLI then calls that one, and `login` and `whoami` print it. One login at a time: logging in again replaces it (and ends the old access); every other command uses that server. Tokens are kept in `~/.config/bazaar/credentials.json` (only you can read it) and refreshed on their own; after 90 days, log in again.
- Output is JSON when it isn't a terminal, or with `--json`. Exit codes: 0 done, 1 failed, 2 wrong usage, 4 not logged in.

## Bazaar's tools for Claude and other MCP clients

`bzr mcp` serves Bazaar's tools to an MCP client on your computer, over stdio: your apps, their data, sharing and groups, as you. For Claude Code:

```bash
claude mcp add bazaar -- npx -y @bzr/bazaar-cli mcp
claude mcp add bazaar-dev -- npx -y @bzr/bazaar-cli mcp --dev
```

- The tools use the CLI's login. Ask Claude to connect to Bazaar (its `bazaar_connect` tool): it opens the same consent page as `bzr login`, also asking for your apps' data, and that login is then the CLI's too. `--server` says where to log in when you aren't.
- `--dev` runs the tools on a mock of their own, with test people to log in as, for trying an app on this computer before it goes live.
- A client that speaks MCP over HTTP can use the server's `/mcp` instead (e.g. `claude mcp add --transport http bazaar https://<your Bazaar>/mcp`): it identifies itself (with a client ID metadata document) and logs in by itself.

## License

See `LICENSE` (FSL-1.1-ALv2).
