# Setup: deploy the Worker and add your keys

Your keys go only into the Cloudflare dashboard. They are never committed to this repo or pasted into chat.

## 1. Deploy the Worker from GitHub (about 5 min)

1. In the Cloudflare dashboard, open **Workers & Pages → Create → Import a repository**.
2. Connect GitHub and pick **btrowlinson/Home-Tablet**.
3. Fill in the settings:
   - **Project name:** `home-tablet`. It must match `wrangler.jsonc`.
   - **Production branch:** `claude/house-dashboard-tablet-s1ud1p`. The repo has no `main` yet; change this once the branch is merged.
   - **Build command:** leave empty.
   - **Deploy command:** `npx wrangler deploy` (the default).
4. Click **Deploy**. When it finishes, note the address, e.g. `https://home-tablet.<your-subdomain>.workers.dev`.

From now on every push to that branch redeploys automatically.

## 2. Add the secrets

Go to **Workers & Pages → home-tablet → Settings → Variables and Secrets → Add**. Set **Type** to **Secret** for each of these (plain-text variables get wiped on the next deploy):

| Name | Value |
| --- | --- |
| `ACCESS_KEY` | A long password you make up, e.g. four random words. It locks the dashboard and API. |
| `FOX_API_KEY` | FoxCloud app → Profile → API Management |
| `AMBER_TOKEN` | app.amber.com.au/developers |
| `GOOGLE_CLIENT_ID` | From step 3 |
| `GOOGLE_CLIENT_SECRET` | From step 3 |

Optional: `FOX_SN` and `AMBER_SITE_ID`. Both are found automatically (first inverter, first active Amber site).

Then open `https://home-tablet.<your-subdomain>.workers.dev/setup?key=<ACCESS_KEY>`. This signs the browser in and shows a tick or an error message for each connection. Reload it after adding each secret.

## 3. Google (Calendar + Tasks), about 10 min

1. Create a calendar named exactly **Home** in Google Calendar. Share it with Felicity: Settings → Home → Share with specific people → "Make changes to events".
2. Go to console.cloud.google.com and create a project, e.g. "Home Tablet".
3. Open **APIs & Services → Library** and enable **Google Calendar API** and **Google Tasks API**.
4. Open **Google Auth Platform** (OAuth consent screen):
   - Choose **External**, name it "Home Tablet", and use your email for both contact fields.
   - Under **Audience**, click **Publish app** so it is "In production". In "Testing" mode the sign-in expires every 7 days.
5. Open **Clients → Create client**:
   - Type: **Web application**.
   - Authorised redirect URI: the one shown on the `/setup` page (`https://home-tablet.<your-subdomain>.workers.dev/setup/google/callback`).
   - Copy the client ID and secret into the two secrets from step 2.
6. On `/setup`, click **Connect Google** and sign in as Ben. Google will warn the app is unverified: choose **Advanced → Go to Home Tablet**. This is expected for a private app.
7. Back on `/setup`, check that "Home calendar" and "Brain task list" show ticks.

## 4. Open the dashboard

On any device: `https://home-tablet.<your-subdomain>.workers.dev/?key=<ACCESS_KEY>`. The key is remembered on that device afterwards, so later visits only need the plain address.

Add `?demo` to the address to see demo data instead.

## If something shows a red cross

The `/setup` page shows the error message from FoxESS, Amber or Google. These messages never contain your keys, so they are safe to paste into a chat.
