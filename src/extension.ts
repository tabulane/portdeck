import { execFile } from "node:child_process";
import * as vscode from "vscode";
import { LicenseManager } from "./license";
import {
  detectProjectPorts,
  parseLsof,
  parseNetstatWindows,
  parseSs,
  parseTasklist,
  type ListeningPort,
} from "./ports";

function execText(file: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });
}

async function listListeningPorts(): Promise<ListeningPort[]> {
  if (process.platform === "win32") {
    return parseNetstatWindows(await execText("netstat", ["-ano"]));
  }
  if (process.platform === "darwin") {
    return parseLsof(await execText("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN"]));
  }
  try {
    return parseSs(await execText("ss", ["-tlnp"]));
  } catch {
    return parseLsof(await execText("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN"]));
  }
}

async function processNameFor(pid: number, known?: string): Promise<string> {
  if (known) return known;
  if (process.platform === "win32") {
    try {
      const out = await execText("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"]);
      return parseTasklist(out) ?? `PID ${pid}`;
    } catch {
      return `PID ${pid}`;
    }
  }
  try {
    const out = await execText("ps", ["-p", String(pid), "-o", "comm="]);
    return out.trim() || `PID ${pid}`;
  } catch {
    return `PID ${pid}`;
  }
}

async function killPid(pid: number): Promise<void> {
  if (process.platform === "win32") {
    await execText("taskkill", ["/PID", String(pid), "/F"]);
  } else {
    await execText("kill", [String(pid)]);
  }
}

interface Profile {
  name: string;
  ports: number[];
}

export function activate(context: vscode.ExtensionContext): void {
  const license = new LicenseManager(
    {
      get: (key) => context.secrets.get(key),
      store: (key, value) => context.secrets.store(key, value),
      delete: (key) => context.secrets.delete(key),
    },
    () => vscode.workspace.getConfiguration("portdeck").get<string>("gumroadProductId", ""),
    fetch,
    () => vscode.workspace.getConfiguration("portdeck").get<string>("allAccessProductId", "")
  );

  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.command = "portdeck.showLicenseStatus";
  context.subscriptions.push(statusBar);

  const refreshStatusBar = async (): Promise<void> => {
    statusBar.text = (await license.isPro()) ? "$(key) PortDeck Pro" : "$(key) PortDeck Free";
    statusBar.tooltip = "PortDeck license status";
    statusBar.show();
  };
  void refreshStatusBar();
  void license.recheckStored().then(refreshStatusBar, refreshStatusBar);

  const promptUpgrade = async (reason: string): Promise<void> => {
    const purchase = await vscode.window.showWarningMessage(reason, "Buy Pro", "Enter License Key");
    if (purchase === "Buy Pro") {
      await vscode.commands.executeCommand("portdeck.openPurchasePage");
    } else if (purchase === "Enter License Key") {
      await vscode.commands.executeCommand("portdeck.activateLicense");
    }
  };

  const requirePro = async (feature: string): Promise<boolean> => {
    if (await license.isPro()) return true;
    await promptUpgrade(`${feature} is a Pro feature.`);
    return false;
  };

  const loadPorts = async (): Promise<ListeningPort[]> => {
    return vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: "PortDeck: scanning listening ports...", cancellable: false },
      async () => {
        const ports = await listListeningPorts();
        await Promise.all(
          ports.map(async (p) => {
            p.processName = await processNameFor(p.pid, p.processName);
          })
        );
        return ports;
      }
    );
  };

  const confirmKill = async (entry: ListeningPort): Promise<boolean> => {
    if (!entry.pid || entry.pid <= 4) {
      void vscode.window.showErrorMessage(`Refusing to kill PID ${entry.pid} (system process).`);
      return false;
    }
    const choice = await vscode.window.showWarningMessage(
      `Kill ${entry.processName ?? "process"} (PID ${entry.pid}) listening on port ${entry.port}?`,
      { modal: true },
      "Kill"
    );
    return choice === "Kill";
  };

  const killEntries = async (entries: ListeningPort[]): Promise<number> => {
    let killed = 0;
    for (const entry of entries) {
      if (!(await confirmKill(entry))) continue;
      try {
        await killPid(entry.pid);
        killed++;
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Failed to kill PID ${entry.pid}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
    return killed;
  };

  const readWorkspaceTexts = async (): Promise<{ pkg?: string; envs: string[] }> => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) return { envs: [] };
    const read = async (rel: string): Promise<string | undefined> => {
      try {
        const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(folder.uri, rel));
        return new TextDecoder().decode(bytes);
      } catch {
        return undefined;
      }
    };
    const pkg = await read("package.json");
    const envNames = [".env", ".env.local", ".env.development", ".env.example"];
    const envs = (await Promise.all(envNames.map(read))).filter((t): t is string => !!t);
    return { pkg, envs };
  };

  context.subscriptions.push(
    vscode.commands.registerCommand("portdeck.showPorts", async () => {
      let ports: ListeningPort[];
      try {
        ports = await loadPorts();
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Could not list ports: ${err instanceof Error ? err.message : String(err)}`
        );
        return;
      }
      if (ports.length === 0) {
        void vscode.window.showInformationMessage("No listening TCP/UDP ports found.");
        return;
      }
      const picked = await vscode.window.showQuickPick(
        ports.map((p) => ({
          label: `$(plug) :${p.port}  ${p.processName ?? ""}`,
          description: `PID ${p.pid} · ${p.protocol} ${p.address}`,
          entry: p,
        })),
        { placeHolder: "Listening ports — pick one to kill it", matchOnDescription: true }
      );
      if (!picked) return;
      const killed = await killEntries([picked.entry]);
      if (killed) void vscode.window.showInformationMessage(`Port ${picked.entry.port} freed.`);
    }),
    vscode.commands.registerCommand("portdeck.killPort", async () => {
      const value = await vscode.window.showInputBox({
        title: "PortDeck",
        prompt: "Port number to free (e.g. 3000)",
        validateInput: (v) => {
          const n = Number(v);
          return Number.isInteger(n) && n >= 1 && n <= 65535 ? undefined : "Enter a port between 1 and 65535.";
        },
      });
      if (value === undefined) return;
      const port = Number(value);
      let ports: ListeningPort[];
      try {
        ports = await loadPorts();
      } catch (err) {
        void vscode.window.showErrorMessage(
          `Could not list ports: ${err instanceof Error ? err.message : String(err)}`
        );
        return;
      }
      const matches = ports.filter((p) => p.port === port);
      if (matches.length === 0) {
        void vscode.window.showInformationMessage(`Port ${port} is not listening (already free).`);
        return;
      }
      const killed = await killEntries(matches);
      if (killed) void vscode.window.showInformationMessage(`Port ${port} freed.`);
    }),
    vscode.commands.registerCommand("portdeck.scanProject", async () => {
      if (!(await requirePro("Project port scan"))) return;
      const { pkg, envs } = await readWorkspaceTexts();
      const detected = detectProjectPorts(pkg, envs);
      if (detected.length === 0) {
        void vscode.window.showInformationMessage(
          "No project ports detected. Add --port to a dev script or a PORT= entry in .env."
        );
        return;
      }
      let ports: ListeningPort[] = [];
      try {
        ports = await loadPorts();
      } catch {
        ports = [];
      }
      const byPort = new Map(ports.map((p) => [p.port, p]));
      const items = detected.map((d) => {
        const hit = byPort.get(d.port);
        return {
          label: hit ? `$(check) :${d.port}  ${hit.processName ?? ""}` : `$(circle-outline) :${d.port}`,
          description: hit ? `IN USE · PID ${hit.pid} · ${d.source}` : `free · ${d.source}`,
          entry: hit,
          port: d.port,
        };
      });
      const picked = await vscode.window.showQuickPick(items, {
        placeHolder: "Project ports — pick an in-use port to kill it",
        canPickMany: true,
      });
      if (!picked) return;
      const targets = picked.flatMap((p) => (p.entry ? [p.entry] : []));
      const killed = await killEntries(targets);
      if (killed) void vscode.window.showInformationMessage(`Stopped ${killed} process(es).`);
    }),
    vscode.commands.registerCommand("portdeck.saveProfile", async () => {
      if (!(await requirePro("Port profiles"))) return;
      const { pkg, envs } = await readWorkspaceTexts();
      const detected = detectProjectPorts(pkg, envs);
      if (detected.length === 0) {
        void vscode.window.showInformationMessage("No project ports detected to save.");
        return;
      }
      const name = await vscode.window.showInputBox({
        title: "PortDeck",
        prompt: "Profile name",
        value: "default",
        validateInput: (v) => (v.trim() ? undefined : "Name is required."),
      });
      if (!name) return;
      const profiles = context.globalState.get<Profile[]>("portdeck.profiles", []);
      const next = [
        ...profiles.filter((p) => p.name !== name.trim()),
        { name: name.trim(), ports: detected.map((d) => d.port) },
      ];
      await context.globalState.update("portdeck.profiles", next);
      void vscode.window.showInformationMessage(
        `Profile "${name.trim()}" saved with port(s): ${detected.map((d) => d.port).join(", ")}`
      );
    }),
    vscode.commands.registerCommand("portdeck.openPurchasePage", async () => {
      const url = vscode.workspace.getConfiguration("portdeck").get<string>("purchaseUrl", "").trim();
      if (!url) {
        void vscode.window.showWarningMessage(
          "The purchase URL is not configured yet. Set portdeck.purchaseUrl (see LAUNCH_CHECKLIST.md)."
        );
        return;
      }
      await vscode.env.openExternal(vscode.Uri.parse(url));
    }),
    vscode.commands.registerCommand("portdeck.activateLicense", async () => {
      const key = await vscode.window.showInputBox({
        title: "PortDeck Pro",
        prompt: "Paste the license key from your Gumroad receipt",
        password: true,
        ignoreFocusOut: true,
        validateInput: (value) => (value.trim() ? undefined : "License key is required."),
      });
      if (!key) return;
      const outcome = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: "Verifying license on Gumroad...", cancellable: false },
        () => license.verify(key, true)
      );
      if (outcome.ok) {
        void vscode.window.showInformationMessage("PortDeck Pro is activated. Thank you!");
      } else {
        void vscode.window.showErrorMessage(`Activation failed: ${outcome.reason}`);
      }
      await refreshStatusBar();
    }),
    vscode.commands.registerCommand("portdeck.deactivateLicense", async () => {
      await license.deactivate();
      await refreshStatusBar();
      void vscode.window.showInformationMessage("License key removed from this installation.");
    }),
    vscode.commands.registerCommand("portdeck.showLicenseStatus", async () => {
      if (await license.isPro()) {
        const state = await license.getState();
        void vscode.window.showInformationMessage(
          `PortDeck Pro is active.${state ? ` Verified at ${state.verifiedAt}.` : ""}`
        );
      } else {
        await promptUpgrade("PortDeck is running in Free mode.");
      }
    })
  );
}

export function deactivate(): void {
  // Nothing to dispose manually; SecretStorage persists the license.
}
