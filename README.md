# Sirajganj Strangers

Anonymous, non-persistent chat for matching two people at random.

## Local demo

```powershell
npm run build
npx serve dist
```

Open the site in two browser tabs. The demo uses `BroadcastChannel`, so messages stay in the browser and are never stored.

## Supabase setup

1. Create a Supabase project.
2. Run `supabase/migrations/202612220001_create_stranger_queue.sql` in the Supabase SQL Editor.
3. Enable Realtime for Broadcast under Project Settings / Realtime.
4. Use the project URL and anonymous publishable key.

Set these environment variables locally:

```powershell
$env:SUPABASE_URL="https://your-project.supabase.co"
$env:SUPABASE_ANON_KEY="your-anon-key"
npm run build
npx serve dist
```

## Netlify setup

1. Push this repository to GitHub.
2. Create a Netlify site.
3. Add repository and Netlify secrets:
   - `NETLIFY_AUTH_TOKEN`
   - `NETLIFY_SITE_ID`
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
4. GitHub Actions deploys `dist` to Netlify on every push to `main`.

Netlify's static hosting is for the frontend. Supabase Realtime carries only temporary broadcast events; no chat message is written to a database.
