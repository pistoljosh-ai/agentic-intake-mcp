import { createDefaultApp } from "./app";
import type { AppEnv } from "./env";

export default {
  async fetch(request: Request, env: AppEnv, ctx: ExecutionContext): Promise<Response> {
    const app = createDefaultApp(env);
    return app.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<AppEnv>;
