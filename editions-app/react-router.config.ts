import type { Config } from "@react-router/dev/config";

export default {
  buildDirectory: "build/cloudflare",
  future: {
    v8_viteEnvironmentApi: true,
  },
} satisfies Config;
