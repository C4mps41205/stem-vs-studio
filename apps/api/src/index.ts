import { createApp } from "./app.js";
import { getLogger } from "./lib/logger.js";

const { app, env } = createApp();

app.listen(env.API_PORT, () => {
  getLogger().info({ apiBaseUrl: env.API_BASE_URL, port: env.API_PORT }, "API server listening");
});
