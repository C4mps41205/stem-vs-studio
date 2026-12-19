import { createApp } from "vue";
import "@fortawesome/fontawesome-free/css/fontawesome.css";
import "@fortawesome/fontawesome-free/css/solid.css";
import "./style.css";
import App from "./App.vue";
import router from "./router";
import { installLogging } from "./services/logger";

const app = createApp(App);
installLogging(app);
app.use(router).mount("#app");
