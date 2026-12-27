export interface ListeningPort {
  port: number;
  address: string;
  pid: number;
  /** Process name when the listing command provides it (macOS/Linux). */
  processName?: string;
  protocol: "TCP" | "UDP";
}

export interface ProjectPort {
  port: number;
  source: string;
}

/** Parse Windows `netstat -ano` output. */
export function parseNetstatWindows(output: string): ListeningPort[] {
  const out: ListeningPort[] = [];
  for (const line of output.split(/\r?\n/)) {
    const tcp = /^\s*TCP\s+(\S+)\s+\S+\s+LISTENING\s+(\d+)\s*$/i.exec(line);
    const udp = tcp ? null : /^\s*UDP\s+(\S+)\s+\S+\s+(\d+)\s*$/i.exec(line);
    const m = tcp ?? udp;
    if (!m) continue;
    const protocol: "TCP" | "UDP" = tcp ? "TCP" : "UDP";
    const local = m[1];
    const portMatch = /:(\d+)$/.exec(local);
    if (!portMatch) continue;
    const port = Number(portMatch[1]);
    const address = local.slice(0, local.length - portMatch[0].length) || "*";
    const pid = Number(m[2]);
    if (port > 0) out.push({ port, address, pid, protocol });
  }
  return dedupe(out);
}

/** Parse macOS `lsof -nP -iTCP -sTCP:LISTEN` output. */
export function parseLsof(output: string): ListeningPort[] {
  const out: ListeningPort[] = [];
  const lines = output.split(/\r?\n/);
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const cols = line.trim().split(/\s+/);
    if (cols.length < 9) continue;
    const processName = cols[0];
    const pid = Number(cols[1]);
    const name = cols[8];
    const portMatch = /:(\d+)(\s|$)/.exec(name);
    if (!portMatch || !Number.isFinite(pid)) continue;
    const port = Number(portMatch[1]);
    const address = name.slice(0, name.indexOf(":"));
    out.push({ port, address: address || "*", pid, processName, protocol: "TCP" });
  }
  return dedupe(out);
}

/** Parse Linux `ss -tlnp` output (TCP listeners; no protocol column). */
export function parseSs(output: string): ListeningPort[] {
  const out: ListeningPort[] = [];
  for (const line of output.split(/\r?\n/)) {
    const m = /(\S+):(\d+)\s+\S+\s+users:\(\("([^"]+)",pid=(\d+)/.exec(line);
    if (!m) continue;
    out.push({
      port: Number(m[2]),
      address: m[1],
      pid: Number(m[4]),
      processName: m[3],
      protocol: "TCP",
    });
  }
  return dedupe(out);
}

function dedupe(ports: ListeningPort[]): ListeningPort[] {
  const seen = new Set<string>();
  const out: ListeningPort[] = [];
  for (const p of ports) {
    const key = `${p.protocol}:${p.address}:${p.port}:${p.pid}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out.sort((a, b) => a.port - b.port || a.pid - b.pid);
}

/** Parse `tasklist /FI "PID eq N" /FO CSV /NH` output -> process name. */
export function parseTasklist(output: string): string | undefined {
  const first = output.split(/\r?\n/).map((l) => l.trim()).find(Boolean);
  if (!first) return undefined;
  const m = /^"([^"]+)"/.exec(first);
  return m ? m[1] : undefined;
}

const FRAMEWORK_DEFAULT_PORTS: { dep: string; port: number }[] = [
  { dep: "vite", port: 5173 },
  { dep: "vue-cli-service", port: 8080 },
  { dep: "@angular/cli", port: 4200 },
  { dep: "next", port: 3000 },
  { dep: "astro", port: 4321 },
  { dep: "gatsby", port: 8000 },
  { dep: "webpack-dev-server", port: 8080 },
  { dep: "remix", port: 3000 },
  { dep: "@storybook/react", port: 6006 },
];

function collectPortsFromScripts(scripts: Record<string, string>): ProjectPort[] {
  const out: ProjectPort[] = [];
  const patterns = [
    /--port[= ](\d{2,5})/g,
    /-p\s+(\d{2,5})/g,
    /PORT=(\d{2,5})/g,
    /:(\d{2,5})(\s|$)/g,
  ];
  for (const [name, cmd] of Object.entries(scripts)) {
    for (const re of patterns) {
      for (const m of cmd.matchAll(re)) {
        const port = Number(m[1]);
        if (port >= 1 && port <= 65535) {
          out.push({ port, source: `package.json script "${name}"` });
        }
      }
    }
  }
  return out;
}

/**
 * Detect ports a project likely uses, from package.json content and
 * .env-style texts. Pure function over strings/objects for testability.
 */
export function detectProjectPorts(
  packageJsonText: string | undefined,
  envTexts: string[]
): ProjectPort[] {
  const found = new Map<number, string>();
  const add = (port: number, source: string) => {
    if (port >= 1 && port <= 65535 && !found.has(port)) found.set(port, source);
  };

  if (packageJsonText) {
    try {
      const pkg = JSON.parse(packageJsonText) as {
        scripts?: Record<string, string>;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      if (pkg.scripts) {
        for (const p of collectPortsFromScripts(pkg.scripts)) add(p.port, p.source);
      }
      const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
      for (const fw of FRAMEWORK_DEFAULT_PORTS) {
        if (deps[fw.dep]) add(fw.port, `framework default (${fw.dep})`);
      }
    } catch {
      // Invalid JSON: fall through to env scanning only.
    }
  }

  for (const text of envTexts) {
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Za-z0-9_]*PORT[A-Za-z0-9_]*)\s*=\s*"?(\d{2,5})"?/.exec(line);
      if (m) add(Number(m[2]), `.env ${m[1]}`);
    }
  }

  return [...found.entries()]
    .map(([port, source]) => ({ port, source }))
    .sort((a, b) => a.port - b.port);
}
