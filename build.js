const fs = require("fs");
const path = require("path");

const root = __dirname;
const out = path.join(root, "dist");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

for (const file of ["index.html", "styles.css", "app.js"]) {
  const source = path.join(root, file);
  if (fs.existsSync(source)) fs.copyFileSync(source, path.join(out, file));
}

const supabaseUrl = process.env.SUPABASE_URL || "";
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || "";
const demoMode = !(supabaseUrl && supabaseAnonKey);

fs.writeFileSync(
  path.join(out, "config.js"),
  `window.SIRAJGANJ_CONFIG=${JSON.stringify({
    SUPABASE_URL: supabaseUrl,
    SUPABASE_ANON_KEY: supabaseAnonKey,
    DEMO_MODE: demoMode
  })};`
);
