# Setting up the 1-click connectors (v7.7)

Spark Studio's **Connect** buttons (Settings → Connectors) sign people in with GitHub, Google,
Notion, Discord and Linear in their own browser. For that, Spark needs one OAuth app per service,
registered once by you. Until a service's app is set up, its Connect button says so and people can
still paste a token under **Advanced / Custom token**.

The client secrets live only in the Vercel project's environment variables. The desktop app
never sees them: it sends the sign-in code to `https://sparkstudioai.vercel.app/api/oauth/exchange`,
which adds the secret and returns the tokens. The app keeps them encrypted (Electron safeStorage)
and renews them on its own.

## Redirect addresses

Register **all** of these with each service that lets you (Discord, Notion and Linear match them
exactly; they don't accept random ports):

```
http://127.0.0.1:42813/oauth/callback
http://127.0.0.1:42814/oauth/callback
http://127.0.0.1:42815/oauth/callback
sparkstudio://oauth/callback
```

Spark uses the first port that's free, then the next two, then the `sparkstudio://` address.

## Per service

| Service | Where to create the app | Notes |
| --- | --- | --- |
| GitHub | github.com → Settings → Developer settings → OAuth Apps → New | An OAuth app takes one callback URL: use `http://127.0.0.1/oauth/callback`. GitHub lets a loopback redirect use any port. Scopes asked for: `repo read:user`. |
| Google | console.cloud.google.com → APIs & Services → Credentials → OAuth client ID, type **Desktop app** | Enable the Gmail API and Google Drive API. Desktop clients accept any loopback port. Default scopes `drive.file` and `gmail.send` need no CASA review. The full Gmail/Drive scopes (the "Full Gmail and Drive access" switch) work while the consent screen is in **Testing**, for up to 100 test users you add. |
| Notion | notion.so/my-integrations → New integration → type **Public** | Add the four redirect addresses. Notion asks the user which pages to share. |
| Discord | discord.com/developers/applications → New Application → OAuth2 | Add the four redirect addresses. Scopes: `identify webhook.incoming` (the user picks the channel Spark may post to). |
| Linear | linear.app → Settings → API → OAuth applications → New | Add the four redirect addresses. Scopes: `read,write`. |

## Environment variables (Vercel → Project → Settings → Environment Variables, Production)

```
OAUTH_GITHUB_CLIENT_ID      OAUTH_GITHUB_CLIENT_SECRET
OAUTH_GOOGLE_CLIENT_ID      OAUTH_GOOGLE_CLIENT_SECRET
OAUTH_NOTION_CLIENT_ID      OAUTH_NOTION_CLIENT_SECRET
OAUTH_DISCORD_CLIENT_ID     OAUTH_DISCORD_CLIENT_SECRET
OAUTH_LINEAR_CLIENT_ID      OAUTH_LINEAR_CLIENT_SECRET
```

A service turns on as soon as both of its variables are set and the site is redeployed. Check with
`GET https://sparkstudioai.vercel.app/api/oauth/exchange`: it lists the services that are ready
(client ids only).
