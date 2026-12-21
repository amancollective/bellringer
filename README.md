<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/bellringer-logo-on-dark.svg">
    <img src="assets/brand/bellringer-logo.svg" alt="Bellringer" width="300">
  </picture>
</p>

<p align="center"><b>Bring sold-out shoppers back when stock returns.</b><br>Bellringer puts a "tell me when it's back" form on sold-out products, watches your product pages for the restock, and emails everyone who asked. For small online stores. You host it.</p>

<p align="center">
  <a href="https://amancollective.github.io/bellringer/app/"><b>Try the demo</b></a> ·
  <a href="#install-it">Install it</a> ·
  <a href="#add-the-form-to-your-store">Add the form to your store</a> ·
  <a href="#how-it-knows-a-product-is-back">How it knows a product is back</a>
</p>

![Bellringer's dashboard for a made-up homeware store: 120 shoppers waiting and the products they want most, with a stoneware mug at the top. Beside it, the store's sold-out product page with the sign-up form: an email box and a Tell me when it's back button.](docs/example.png)

## What it does

A shopper wants something, it's sold out, and they leave. When you restock, they've forgotten you. Bellringer keeps the connection.

1. **Add a product.** Paste its page address. Bellringer checks the page and tells you whether it's in stock.
2. **Add the form.** Two lines of code on your product page template. The form only shows while the product is sold out. If your store can't add code, link a **Notify me** button to the product's sign-up page instead.
3. **Restock.** Bellringer checks each page every 30 minutes (you choose), or your store tells it at once. Everyone waiting gets one email with a link to the product.

Also:

- **The demand list.** Your sold-out products, ranked by how many shoppers are waiting, so you know what to reorder first.
- **One email, then gone.** Each shopper hears from you once. After their alert, Bellringer deletes the address and keeps a masked one (`m•••@gmail.com`) for your counts. Every email has an unsubscribe link, and mail apps show their own Unsubscribe button.
- **Your own mail.** Alerts go out through your mail server, from your address, in your words.

[Try the demo](https://amancollective.github.io/bellringer/app/). It runs in your browser with a made-up homeware store and 120 shoppers waiting. It visits no pages and sends no email.

**What it doesn't do.** Bellringer doesn't send texts, and it doesn't watch other people's stores: it's for products you sell. It doesn't know about stock levels or variants, only whether a page says the product can be bought, so a product with one size left counts as in stock. It's for one store with one password.

## Install it

Shoppers use the sign-up form and the unsubscribe links, so Bellringer needs to run somewhere they can reach, with HTTPS, and it needs a mail server to send through.

**On Render:** fork this repository, then in [Render](https://render.com) choose **New**, then **Blueprint**, and pick your fork. Once it's running, set `BELLRINGER_PUBLIC_URL` to the address Render gave you, such as `https://bellringer-abcd.onrender.com`, and fill in the [mail settings](#sending-email). Products and sign-ups are kept on a disk, which needs one of Render's paid plans. Sign in with the `BELLRINGER_PASSWORD` that Render made for you, under **Environment**.

**With Docker:**

```bash
docker build -t bellringer .
docker run -d -p 8080:8080 -v bellringer-data:/data \
  -e BELLRINGER_PASSWORD='choose-a-long-password' \
  -e BELLRINGER_PUBLIC_URL='https://alerts.your-store.com' \
  -e SMTP_HOST='smtp.your-mail.com' -e SMTP_USER='alerts@your-store.com' -e SMTP_PASS='...' \
  -e MAIL_FROM='alerts@your-store.com' \
  bellringer
```

Put it behind your usual HTTPS proxy, and set `BELLRINGER_TRUST_PROXY=1` if the proxy is on another machine.

**To try it on your own computer:** you need [Node.js](https://nodejs.org) 22 or newer. Bellringer has no other dependencies.

```bash
git clone https://github.com/amancollective/bellringer.git
cd bellringer
npm start
```

Open [http://localhost:8080](http://localhost:8080). You can add products and see what Bellringer reads from their pages. Shoppers can't reach it until it's on a server.

## First steps

1. In **Settings**, add your store's name and address, and the store addresses that can use the form (such as `https://your-store.com` and `https://www.your-store.com`).
2. Press **Send test** to check that email works.
3. In **Products**, add a product that's sold out. Check that Bellringer says **Sold out**.
4. Add the form to your product page, as below.

## Add the form to your store

Each product's page in the dashboard has its code. It looks like this:

```html
<div data-bellringer="PRODUCT_ID"></div>
<script src="https://alerts.your-store.com/widget.js" async></script>
```

Put it in your product page template, near the Add to cart button. While the product is in stock the form stays hidden, and when it sells out the form appears: an email box and a **Tell me when it's back** button. It sits in its own little box, so your theme's styles don't break it. You can add `data-button="Notify me"` for different button words, `data-text="..."` for the line above it, and `data-color="#7A4B12"` for the button colour.

- **Shopify:** in your theme's code, find the product form section (often `main-product.liquid` or `product-template.liquid`), and add the code next to the buy buttons. To show the right form for each product, keep a list of Bellringer ids in a product metafield, such as `{{ product.metafields.custom.bellringer }}`, in place of `PRODUCT_ID`.
- **WooCommerce, Squarespace, Wix and others:** add it in a code block or custom HTML section on the product page.
- **No code allowed?** Copy the product's **sign-up page link** from the dashboard and use it as a link or button. It opens a simple page on your Bellringer with the same form.

Each sign-up is checked: a hidden field catches most bots, each connection can sign up 12 times an hour, and the same email can't join the same list twice.

## How it knows a product is back

Bellringer visits each product's page on your schedule (every 10 minutes at the most, every 30 to start), one page at a time with a pause between visits to your store. It reads, in this order:

1. **The words you gave it.** If you typed what your store shows when it's sold out, such as `Sold out`, those words on the page mean sold out, and no such words mean in stock.
2. **The page's product data.** Most store platforms, Shopify and WooCommerce included, describe each product for search engines with [schema.org](https://schema.org/Offer) data, including whether it's in stock. When there are several variants, one in stock counts as in stock.
3. **The page's product tags**, such as `product:availability`.

If none of those say, Bellringer tells you it **can't tell**, and you can add the words or use the hook. It follows your `robots.txt`, and introduces itself as `Bellringer/1.0` so you can see its visits in your logs. When a product goes from sold out to in stock, the alerts go out about one a second.

**The restock hook.** For alerts the moment you restock, have your store, [Shopify Flow](https://help.shopify.com/en/manual/shopify-flow), Zapier or your own code call your hook address (it's in **Settings**):

```bash
curl -X POST https://alerts.your-store.com/hook/YOUR_SECRET \
  -H "Content-Type: application/json" \
  -d '{"product": "https://your-store.com/products/stoneware-mug"}'
```

Use the product's page address or its Bellringer id. Send `"inStock": false` to mark it sold out. You can also press **Mark back in stock** on the product in the dashboard.

## Sending email

Bellringer sends through your own mail server, or a sending service that gives you SMTP settings, such as your email host, Postmark, Amazon SES or Mailgun.

| Setting | What it does |
| --- | --- |
| `SMTP_HOST` | Your mail server, such as `smtp.your-mail.com`. |
| `SMTP_PORT` | `587` (the default, which encrypts with STARTTLS) or `465`. |
| `SMTP_USER`, `SMTP_PASS` | The user name and password for it. |
| `MAIL_FROM` | The address alerts come from, such as `hello@your-store.com`. It should be on your store's domain, with that domain's SPF and DKIM set up, so alerts don't land in spam. |

The email says the product is back, links to it, and has the unsubscribe link. You can change the subject and the message in **Settings**.

## Settings

| Setting | What it does |
| --- | --- |
| `BELLRINGER_PASSWORD` | Your password. Needed on any server. Without it, the dashboard only answers on the computer it runs on. |
| `BELLRINGER_PUBLIC_URL` | This server's address, such as `https://alerts.your-store.com`, for the form and unsubscribe links. Alerts aren't sent without it. |
| `BELLRINGER_SECRET` | Optional. Signs your sign-in cookie. Set a long random value so sign-ins survive restarts. |
| `BELLRINGER_DATA_DIR` | Where everything is kept. Default `./data`. |
| `BELLRINGER_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

Everything is kept in the data folder: `bellringer.json` (products, sign-ups and what happened) and `config.json` (your settings and hook secret, readable only by the account running Bellringer). Back up that folder.

## Shoppers' privacy

Bellringer keeps a shopper's email address only until their alert is sent, or until they unsubscribe or you remove them. It sends them one email for the product they asked about and nothing else. If you use the addresses for anything more, such as a newsletter, ask the shopper first, as the law in many places requires. Tell shoppers about the alerts in your store's privacy policy.

## Making changes

```bash
npm test        # stock reading, robots.txt, the whole flow with a pretend store and a pretend mail server, and the browser copy
npm run build   # copy src/ into site/shared/engine.js after you change it; the demo uses that copy
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Want help?

Bellringer is made by **Aman Dudeja**. If you'd like it set up on your store, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Bellringer is released under the [MIT licence](LICENSE). You can use it, change it and build it into your store or your clients' stores, free, with no conditions beyond keeping the licence notice. We chose MIT because a small store tool is most useful when anyone can drop it into their own setup.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The store, products and shoppers in the demo are made up. Store platform and mail service names belong to their owners, and Bellringer isn't connected with any of them. The Bellringer name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome, especially a product page that Bellringer reads wrongly (with its address, if it's public). Start with [CONTRIBUTING.md](CONTRIBUTING.md).
