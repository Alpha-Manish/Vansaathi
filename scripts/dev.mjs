import { spawn } from "node:child_process";

const children = [];

function start(cmd, args) {
  const child = spawn(cmd, args, { stdio: "inherit", shell: true });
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

start("node", ["server/index.js"]);
start("npx", ["vite"]);
