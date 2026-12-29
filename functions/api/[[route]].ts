import { handle } from "hono/cloudflare-pages";
import { createApiApp } from "../../src/server/app";

const app = createApiApp();

export const onRequest = handle(app);
