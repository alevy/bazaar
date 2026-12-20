// A parent process that starts the test copy's mock and idles, to show the mock dies with it.
import { MockProcess } from "../src/dev/mock-process.ts";
import { workspaceMock } from "./mock-bazaar.ts";

const m = await MockProcess.start({
  mock: workspaceMock(),
  appId: "p",
  appUrl: "http://localhost:5173/",
  redirectUris: [],
  ownerEmail: "o@example.com",
  cwd: process.argv[2]!,
});
console.log(JSON.stringify({ pid: m.pid }));
setInterval(() => {}, 1000);
