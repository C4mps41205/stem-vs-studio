import { createApp } from "./app.js";

const { app, env } = createApp();

app.listen(env.API_PORT, () => {
  console.log(`[api] listening on ${env.API_BASE_URL} (port ${env.API_PORT})`);
});
