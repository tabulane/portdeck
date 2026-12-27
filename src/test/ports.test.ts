import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  detectProjectPorts,
  parseLsof,
  parseNetstatWindows,
  parseSs,
  parseTasklist,
} from "../ports";

test("parses Windows netstat output", () => {
  const output = [
    "  Proto  Local Address          Foreign Address        State           PID",
    "  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       1234",
    "  TCP    [::]:5173             [::]:0                 LISTENING       5678",
    "  TCP    127.0.0.1:8080        127.0.0.1:50000         ESTABLISHED     1234",
    "  UDP    0.0.0.0:5353          *:*                                     999",
  ].join("\n");
  const ports = parseNetstatWindows(output);
  assert.deepEqual(
    ports.map((p) => [p.port, p.pid]),
    [
      [3000, 1234],
      [5173, 5678],
      [5353, 999],
    ]
  );
});

test("parses lsof output", () => {
  const output = [
    "COMMAND   PID USER   FD   TYPE             DEVICE SIZE/OFF NODE NAME",
    "node      777 user   20u  IPv4 0x1234      0t0  TCP *:3000 (LISTEN)",
    "python3   888 user   12u  IPv6 0x5678      0t0  TCP [::1]:8000 (LISTEN)",
  ].join("\n");
  const ports = parseLsof(output);
  assert.equal(ports.length, 2);
  assert.equal(ports[0].port, 3000);
  assert.equal(ports[0].processName, "node");
  assert.equal(ports[1].port, 8000);
});

test("parses ss output", () => {
  const output = [
    "State Recv-Q Send-Q Local Address:Port Peer Address:Port Process",
    'LISTEN 0 4096 0.0.0.0:3000 0.0.0.0:* users:(("node",pid=4321,fd=18))',
  ].join("\n");
  const ports = parseSs(output);
  assert.equal(ports.length, 1);
  assert.equal(ports[0].port, 3000);
  assert.equal(ports[0].pid, 4321);
  assert.equal(ports[0].processName, "node");
});

test("parses tasklist process names", () => {
  assert.equal(parseTasklist('"node.exe","1234","Console",1,"12,000 K"'), "node.exe");
  assert.equal(parseTasklist(""), undefined);
});

test("detects project ports from scripts, frameworks and .env", () => {
  const pkg = JSON.stringify({
    scripts: { dev: "vite --port 5174", serve: "node server.js -p 8080" },
    devDependencies: { next: "^14.0.0", vite: "^5.0.0" },
  });
  const ports = detectProjectPorts(pkg, ["PORT=9000\nAPI_PORT=\"4000\"\nOTHER=1"]);
  const byPort = new Map(ports.map((p) => [p.port, p.source]));
  assert.equal(byPort.get(5174), 'package.json script "dev"');
  assert.equal(byPort.get(8080), 'package.json script "serve"');
  assert.equal(byPort.get(3000), "framework default (next)");
  assert.equal(byPort.get(9000), ".env PORT");
  assert.equal(byPort.get(4000), ".env API_PORT");
  assert.equal(byPort.has(1), false);
});

test("ignores invalid package.json and bad ports", () => {
  const ports = detectProjectPorts("{invalid json", ["PORT=99999\nPORT=22"]);
  assert.deepEqual(
    ports.map((p) => p.port),
    [22]
  );
});
