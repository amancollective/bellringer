# Contributing to Bellringer

Thanks for helping. Bellringer sends email to a store's shoppers and visits its pages. Changes that keep it polite to both (one email per sign-up, an unsubscribe link in every one, gentle checks) are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install from npm: Bellringer uses only what comes with Node.

```bash
npm run dev     # the dashboard at http://localhost:8080
npm test        # run the tests (they use a pretend store and a pretend mail server)
npm run build   # after changing src/, copy it into the demo's engine
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the dashboard, its API, the sign-up form shoppers use, and unsubscribe links. |
| `src/stock.js` | Reads a product page and works out whether it's in stock, and reads robots.txt. |
| `src/watcher.js` | Checks each product on a schedule and sends the alerts when stock comes back. |
| `src/store.js` | Products, sign-ups and settings, kept in the data folder. |
| `src/mail.js` | Sends email through your own mail server (SMTP). |
| `src/api.js` | The dashboard's JSON API, shared by the server and the demo. |
| `site/widget.js` | The sign-up form that goes on your store's sold-out pages. |
| `site/app/` | The dashboard. Also the demo. |
| `test/` | Tests using Node's built-in test runner, a pretend store and a pretend mail server. |

## Guidelines

- **One alert per sign-up.** A shopper hears from Bellringer once, when the product is back, and every email has an unsubscribe link.
- **Polite checks.** Bellringer visits only the pages the store owner adds, no more than once every 10 minutes, and follows robots.txt.
- **No dependencies.** The server uses only Node; the pages use only the browser.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [MIT licence](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
