import { spawn } from "node:child_process";

const children = [];

function start(cmd, args, extraEnv = {}) {
  const child = spawn(cmd, args, {
    stdio: "inherit",
    shell: true,
    env: { ...process.env, ...extraEnv }
  });
  children.push(child);
  child.on("exit", (code) => {
    for (const c of children) {
      if (c !== child && !c.killed) c.kill();
    }
    process.exit(code ?? 0);
  });
}

process.on("SIGINT", () => {
  for (const c of children) {
    if (!c.killed) c.kill("SIGINT");
  }
  process.exit(0);
});

start("node", ["server/index.js"], {
  ENABLE_SIMULATED_TICK: process.env.ENABLE_SIMULATED_TICK ?? "true"
});
start("npx", ["vite"]);
