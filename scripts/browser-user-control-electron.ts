import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import type { AgentEvent, BrowserAnnotateMarker, BrowserTab } from "@openbot/contracts/ipc";
import { redactText } from "@openbot/logging";
import { Effect, Exit } from "effect";
import { app, BrowserWindow, type WebContents, webContents } from "electron";
import { z } from "zod";
import { browserUserControlResult } from "../src/backend/agent/prompts";
import { BrowserHost, type BrowserUserControlHolder } from "../src/backend/browser-host";
import { runCauseEffect } from "../src/backend/effect-boundary";
import type { DynamicToolCallParams, DynamicToolResult } from "../src/backend/protocol";
import type { UserBrowsingStep } from "../src/backend/user-browsing-log";
import { RemoteEventRefresh } from "../src/main/remote-server-event-refresh";

const argument = (name: string) => {
  const value = process.argv.find((item) => item.startsWith(`--${name}=`))?.slice(name.length + 3);
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
};
const fixtureRoot = argument("fixture-root");
const reportPath = argument("report-path");
const runId = argument("run-id");

const cases: string[] = [];
const resultSchema = z.object({ status: z.literal("user-control-ended"), note: z.string(), next: z.string() });
const tabListSchema = z.object({
  tabs: z.array(z.object({ id: z.string(), chat: z.string(), otherChatWorking: z.literal(true).optional() })),
});
const fixtureChats = new Map([
  ["fixture-thread", { agentId: "fixture-agent", sideThread: null }],
  ["fixture-side", { agentId: "fixture-agent", sideThread: { taskId: "fixture-task", title: "Side work" } }],
]);

const capturePage = `<!doctype html><meta charset="utf-8"><title>Capture</title>
<style>body{margin:0}button,input,p{position:absolute;left:10px;width:200px;height:30px;margin:0}</style>
<button style="top:10px">Proceed to checkout</button>
<input style="top:60px" type="password" aria-label="Password" value="hunter2-fixture">
<label style="position:absolute;top:110px;left:10px">Email <input style="position:static" value="typed-fixture@example.com"></label>
<p style="top:160px">Plain page text</p>
<section aria-label="Summary" style="position:absolute;top:190px;left:0;width:300px;height:80px"><button style="top:20px">Marker</button></section>
<label style="position:absolute;top:260px;left:10px">Remember me <input style="position:static" type="checkbox" value="checkbox-value-fixture"></label>
<script>window.presses = 0; addEventListener("mousedown", () => { window.presses += 1; }, true);</script>`;

const annotatePage = `<!doctype html><meta charset="utf-8"><title>Capture</title>
<style>body{margin:0}button,input,p{position:absolute;left:10px;width:200px;height:30px;margin:0}</style>
<button style="top:10px">Proceed to checkout</button>
<input style="top:60px" type="password" aria-label="Password" value="hunter2-fixture">
<label style="position:absolute;top:110px;left:10px">Email <input style="position:static" value="typed-fixture@example.com"></label>
<p style="top:160px">Plain page text</p>
<section aria-label="Summary" style="position:absolute;top:190px;left:0;width:300px;height:80px"><button style="top:20px">Marker</button></section>
<label style="position:absolute;top:260px;left:10px">Remember me <input style="position:static" type="checkbox" value="checkbox-value-fixture"></label>
<input style="top:310px" autocomplete="one-time-code" aria-label="Code" value="code-value-fixture">
<input style="top:360px" autocomplete="cc-number" aria-label="Card number" value="card-value-fixture">
<button id="long" style="top:410px">Long label</button>
<section style="position:absolute;top:10px;left:250px;width:300px;height:100px">
<h2 style="position:absolute;top:0;left:10px;margin:0;font-size:16px">Contents</h2>
<button style="top:30px">Heading target</button>
</section>
<div style="position:absolute;top:1200px;left:10px">Bottom text</div>
<script>document.getElementById("long").setAttribute("aria-label", "Long label ".repeat(20));</script>
<script>window.presses = 0; window.contextMenus = 0; addEventListener("mousedown", () => { window.presses += 1; }, true); addEventListener("contextmenu", () => { window.contextMenus += 1; }, true);</script>`;

const elementsPage = `<!doctype html><meta charset="utf-8"><title>Elements</title>
<style>body{margin:0;min-height:1600px}h1,div,button,iframe{position:absolute;left:20px;margin:0;padding:0;border:0}</style>
<h1 style="top:20px;width:300px;height:40px">Page heading</h1>
<div style="top:100px;width:300px;height:40px">Plain text block</div>
<button style="top:180px;width:200px;height:40px"><span>Button span</span></button>
<iframe id="frame" style="top:260px;width:300px;height:120px"></iframe>
<script>
const frame = document.getElementById("frame");
frame.contentDocument.body.innerHTML = '<style>body{margin:0;min-height:400px}div{position:absolute;left:10px;top:30px;width:200px;height:40px}</style><div>Frame element</div>';
window.presses = 0;
addEventListener("mousedown", () => { window.presses += 1; }, true);
</script>`;

const framesPage = (frameOrigin: string) => `<!doctype html><meta charset="utf-8"><title>Frames</title>
<style>body{margin:0}</style>
<div id="host" style="position:absolute;top:10px;left:10px;width:200px;height:30px"></div>
<iframe src="${frameOrigin}/frame-content" style="position:absolute;top:100px;left:0;width:300px;height:100px;border:0"></iframe>
<script>document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = '<button style="width:200px;height:30px;margin:0">Shadow import</button>';</script>`;
const frameContentPage = `<!doctype html><meta charset="utf-8"><style>body{margin:0}</style>
<button style="position:absolute;top:10px;left:10px;width:200px;height:30px;margin:0">Import in frame</button>
<script>window.downs = 0; addEventListener("mousedown", () => { window.downs += 1; }, true);</script>`;

const server = createServer((request, response) => {
  if (request.url === "/slow") return;
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  if (request.url?.startsWith("/capture")) return response.end(capturePage);
  if (request.url?.startsWith("/annotate-other")) return response.end(annotatePage);
  if (request.url?.startsWith("/annotate")) return response.end(annotatePage);
  if (request.url?.startsWith("/elements")) return response.end(elementsPage);
  const address = server.address();
  if (request.url === "/frames" && address && typeof address === "object")
    return response.end(framesPage(`http://localhost:${address.port}`));
  if (request.url === "/frame-content") return response.end(frameContentPage);
  response.end('<!doctype html><meta charset="utf-8"><title>Fixture</title><button>Fixture button</button>');
});

let browser: BrowserHost | undefined;
let window: BrowserWindow | undefined;
let sequence = 0;
let currentPhase = "entry";

void main().catch((error) => {
  process.stderr.write(`${redactText(String(error))}\n`);
  app.exit(1);
});

async function main(): Promise<void> {
  app.setPath("userData", join(fixtureRoot, "profile"));
  app.setPath("sessionData", join(fixtureRoot, "session"));
  if (process.platform === "darwin") app.setActivationPolicy("accessory");
  const savedMarkers = new Map<string, BrowserAnnotateMarker[]>();
  phase("entry-start");
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    assert(address && typeof address === "object", "Fixture server address missing.");
    const origin = `http://127.0.0.1:${address.port}`;
    await app.whenReady();
    phase("electron-ready");
    window = new BrowserWindow({
      show: false,
      width: 1024,
      height: 768,
      focusable: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    const captured: { agentId: string; step: Omit<UserBrowsingStep, "at"> }[] = [];
    const captureState = { enabled: true, onRecord: () => {} };
    browser = new BrowserHost(window, join(fixtureRoot, "downloads"), join(fixtureRoot, "tabs.json"), {
      agentChat: (threadId) => fixtureChats.get(threadId) ?? null,
      annotateMarkers: (_agentId, page) => savedMarkers.get(page) ?? [],
      userBrowsing: {
        enabled: () => captureState.enabled,
        record: (agentId, step) => {
          captured.push({ agentId, step });
          captureState.onRecord();
        },
      },
    });
    const host = browser;
    const params = (tool: string, args: DynamicToolCallParams["arguments"]): DynamicToolCallParams => ({
      namespace: "openbot_browser",
      tool,
      arguments: args,
      ownerAgentId: "fixture-agent",
      threadId: "fixture-thread",
      turnId: "fixture-turn",
      callId: `user-control-${++sequence}`,
    });
    const routed = (
      call: DynamicToolCallParams,
      signal: AbortSignal,
    ): Promise<Exit.Exit<DynamicToolResult, unknown>> => {
      const userControl = (tabId: string) =>
        host.awaitUserControlRelease(tabId).pipe(Effect.as(browserUserControlResult()));
      const operation = Effect.suspend(() => {
        const heldTabId = host.userControlTabFor(call);
        return heldTabId ? userControl(heldTabId) : host.handleDynamicTool(call, { onUserControl: userControl });
      });
      const cancelled = Effect.callback<never>((resume) => {
        const abort = () => resume(Effect.interrupt);
        if (signal.aborted) abort();
        else signal.addEventListener("abort", abort, { once: true });
        return Effect.sync(() => signal.removeEventListener("abort", abort));
      });
      return Effect.runPromiseExit(operation.pipe(Effect.raceFirst(cancelled)));
    };
    const settled = <A>(promise: Promise<A>) => {
      const state = { done: false };
      void promise.finally(() => {
        state.done = true;
      });
      return state;
    };
    const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
    const reachPage = async (contents: WebContents) => {
      const presses = async () => Number(await contents.executeJavaScript("window.presses"));
      for (let attempt = 0; attempt < 50 && (await presses()) === 0; attempt += 1) {
        contents.sendInputEvent({ type: "mouseMove", x: 50, y: 25 });
        contents.sendInputEvent({ type: "mouseDown", x: 50, y: 25, button: "left", clickCount: 1 });
        contents.sendInputEvent({ type: "mouseUp", x: 50, y: 25, button: "left", clickCount: 1 });
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return presses();
    };
    const open = async () => {
      const tab = await runCauseEffect(host.open(`${origin}/page-${++sequence}`, "fixture-thread", "fixture-agent"));
      const contents = webContents.getAllWebContents().find((item) => item.getURL() === tab.url);
      assert(contents, "Missing fixture contents.");
      return { tab, contents };
    };
    const listed = (tabId: string): BrowserTab | undefined => host.listTabs().find((tab) => tab.id === tabId);
    const success = (exit: Exit.Exit<DynamicToolResult, unknown>) => {
      assert(Exit.isSuccess(exit), "Tool call failed.");
      return exit.value;
    };
    const userControlEnded = (result: DynamicToolResult) => {
      assert.equal(result.success, true);
      const text = result.contentItems.find((item) => item.type === "inputText");
      assert(text?.type === "inputText", "Missing user control result text.");
      resultSchema.parse(JSON.parse(text.text));
    };
    const startBlockingEvaluate = async (tabId: string, contents: WebContents, signal: AbortSignal) => {
      const call = params("evaluate", {
        tabId,
        expression: "new Promise((resolve) => { window.fixtureFinish = resolve; })",
        awaitPromise: true,
        timeoutMs: 30_000,
      });
      const started = controlStarted(host, call.callId);
      const running = routed(call, signal);
      await started;
      await contents.executeJavaScript(
        "new Promise((resolve) => { const ready = () => (window.fixtureFinish ? resolve() : requestAnimationFrame(ready)); ready(); })",
      );
      return {
        running,
        finish: () => contents.executeJavaScript("window.fixtureFinish('finished')"),
      };
    };

    phase("cases");
    const never = new AbortController().signal;

    {
      const { tab } = await open();
      const changes: boolean[] = [];
      const unsubscribe = host.onChanged((tabs) => {
        changes.push(tabs.find((item) => item.id === tab.id)?.userControl === true);
      });
      await runCauseEffect(host.takeUserControl(tab.id, { kind: "local" }));
      assert.equal(listed(tab.id)?.userControl, true);
      assert(changes.includes(true), "The take did not report the held tab.");
      await runCauseEffect(host.takeUserControl(tab.id, { kind: "local" }));
      recordCases("take-marks-tab", "take-is-idempotent");

      const waiting = routed(params("snapshot", { tabId: tab.id, image: "never" }), never);
      const state = settled(waiting);
      await turn();
      assert.equal(state.done, false, "A call on a held tab did not wait.");
      host.releaseUserControl(tab.id);
      userControlEnded(success(await waiting));
      assert.equal(listed(tab.id)?.userControl, undefined);
      assert.equal(changes.at(-1), false, "The release did not report the tab.");
      host.releaseUserControl(tab.id);
      unsubscribe();
      const after = success(await routed(params("snapshot", { tabId: tab.id, image: "never" }), never));
      assert.equal(after.success, true, "A call after the release did not run.");
      recordCases(
        "held-call-waits",
        "release-returns-user-control-result",
        "release-is-idempotent",
        "call-runs-after-release",
      );
    }

    {
      const { tab } = await open();
      await runCauseEffect(host.takeUserControl(tab.id, { kind: "local" }));
      const listing = routed(params("list_tabs", {}), never);
      const listingState = settled(listing);
      await turn();
      assert.equal(listingState.done, false, "A tab list ran while a tab was held.");
      host.releaseUserControl(tab.id);
      userControlEnded(success(await listing));
      const afterRelease = success(await routed(params("list_tabs", {}), never));
      assert.equal(afterRelease.success, true, "A tab list after the release did not run.");
      recordCases("tab-list-waits-for-held-tab", "tab-list-runs-after-release");
    }

    {
      const { tab: mainTab } = await open();
      const channelTab = await runCauseEffect(
        host.open(`${origin}/page-${++sequence}`, "fixture-channel", "fixture-agent"),
      );
      const inThread = (threadId: string, tool: string, args: DynamicToolCallParams["arguments"]) => ({
        ...params(tool, args),
        threadId,
        turnId: `${threadId}-turn`,
      });
      const tabList = (result: DynamicToolResult) => {
        const text = result.contentItems.find((item) => item.type === "inputText");
        assert(text?.type === "inputText", "Missing tab list text.");
        return tabListSchema.parse(JSON.parse(text.text)).tabs;
      };
      const sideTabs = tabList(success(await routed(inThread("fixture-side", "list_tabs", {}), never)));
      assert.equal(sideTabs.find((tab) => tab.id === mainTab.id)?.chat, "main chat");
      assert(!sideTabs.some((tab) => tab.id === channelTab.id), "A side thread listed a channel tab.");
      const sideRead = success(
        await routed(inThread("fixture-side", "snapshot", { tabId: mainTab.id, image: "never" }), never),
      );
      assert.equal(sideRead.success, true, "A side thread could not read a tab of the main chat.");
      const sideChannelRead = await routed(
        inThread("fixture-side", "snapshot", { tabId: channelTab.id, image: "never" }),
        never,
      );
      assert(
        Exit.isFailure(sideChannelRead) || !sideChannelRead.value.success,
        "A side thread could read a channel tab.",
      );
      const mainTabs = tabList(success(await routed(params("list_tabs", {}), never)));
      const mainView = mainTabs.find((tab) => tab.id === mainTab.id);
      assert.equal(mainView?.chat, "this chat");
      assert.equal(mainView?.otherChatWorking, true, "The main chat did not see the side thread work in its tab.");
      const channelTabs = tabList(success(await routed(inThread("fixture-channel", "list_tabs", {}), never)));
      assert(!channelTabs.some((tab) => tab.id === mainTab.id), "A channel listed a tab of the main chat.");
      assert.equal(channelTabs.find((tab) => tab.id === channelTab.id)?.chat, "this chat");
      recordCases(
        "side-thread-lists-main-chat-tab",
        "side-thread-uses-main-chat-tab",
        "side-thread-skips-channel-tab",
        "owner-sees-other-chat-working",
        "channel-skips-main-chat-tab",
      );
    }

    {
      const { tab, contents } = await open();
      const action = await startBlockingEvaluate(tab.id, contents, never);
      const queued = routed(params("snapshot", { tabId: tab.id, image: "never" }), never);
      await turn();
      const take = runCauseEffect(host.takeUserControl(tab.id, { kind: "local" }));
      const takeState = settled(take);
      await turn();
      assert.equal(takeState.done, false, "The take did not wait for the running action.");
      assert.equal(listed(tab.id)?.userControl, true, "The take did not mark the tab at once.");
      await action.finish();
      const finished = success(await action.running);
      assert.equal(finished.success, true, "The running action did not end normally.");
      await take;
      const queuedState = settled(queued);
      await turn();
      assert.equal(queuedState.done, false, "A queued call ran on a held tab.");
      host.releaseUserControl(tab.id);
      userControlEnded(success(await queued));
      recordCases(
        "running-action-ends-normally",
        "take-resolves-after-running-action",
        "queued-call-waits-through-hook",
      );
    }

    {
      const { tab } = await open();
      await runCauseEffect(host.takeUserControl(tab.id, { kind: "local" }));
      const controller = new AbortController();
      const waiting = routed(params("snapshot", { tabId: tab.id, image: "never" }), controller.signal);
      await turn();
      controller.abort();
      const exit = await waiting;
      assert(Exit.isFailure(exit) && Exit.hasInterrupts(exit), "Cancellation did not end the wait.");
      assert.equal(listed(tab.id)?.userControl, true, "Cancellation released the tab.");
      host.releaseUserControl(tab.id);
      recordCases("cancellation-ends-wait");

      await runCauseEffect(host.takeUserControl(tab.id, { kind: "local" }));
      const closing = routed(params("snapshot", { tabId: tab.id, image: "never" }), never);
      await turn();
      await runCauseEffect(host.close(tab.id));
      userControlEnded(success(await closing));
      assert.equal(listed(tab.id), undefined);
      recordCases("close-ends-wait");
    }

    {
      const local = await open();
      const member = await open();
      const other = await open();
      await runCauseEffect(host.takeUserControl(local.tab.id, { kind: "local" }));
      await runCauseEffect(host.takeUserControl(member.tab.id, { kind: "member", memberId: "m1", sessionId: "s1" }));
      await runCauseEffect(host.takeUserControl(other.tab.id, { kind: "member", memberId: "m2", sessionId: "s2" }));
      host.releaseUserControlHeldBy({ kind: "local" });
      assert.equal(listed(local.tab.id)?.userControl, undefined, "Window close kept the local hold.");
      assert.equal(listed(member.tab.id)?.userControl, true, "Window close released a member hold.");
      host.releaseUserControlHeldBy({ kind: "session", sessionId: "s1" });
      assert.equal(listed(member.tab.id)?.userControl, undefined, "Session end kept its hold.");
      assert.equal(listed(other.tab.id)?.userControl, true, "Session end released another session's hold.");
      host.releaseUserControlHeldBy({ kind: "member", memberId: "m2" });
      assert.equal(listed(other.tab.id)?.userControl, undefined, "Member removal kept the member's hold.");
      recordCases(
        "window-close-releases-local-holds",
        "session-end-releases-its-holds",
        "member-end-releases-its-holds",
      );
    }

    {
      const missing = await runCauseEffect(host.takeUserControl("missing-tab", { kind: "local" })).then(
        () => null,
        (error: unknown) => error,
      );
      assert(missing instanceof Error, "A take of a missing tab did not fail.");
      recordCases("take-refuses-missing-tab");
    }

    {
      const { tab } = await open();
      assert.equal(listed(tab.id)?.canGoBack, false, "A new tab reported a page to go back to.");
      assert.equal(listed(tab.id)?.canGoForward, false, "A new tab reported a page to go forward to.");
      await runCauseEffect(host.loadUrl(tab.id, `${origin}/page-${++sequence}`));
      assert.equal(listed(tab.id)?.canGoBack, true, "A second page did not allow Back.");
      assert.equal(listed(tab.id)?.canGoForward, false);
      await runCauseEffect(host.navigate(tab.id, "back"));
      assert.equal(listed(tab.id)?.canGoBack, false, "The first page allowed Back.");
      assert.equal(listed(tab.id)?.canGoForward, true, "Back did not allow Forward.");
      recordCases("history-state-follows-navigation");

      const started = new Promise<void>((resolve) => {
        const unsubscribe = host.onChanged((tabs) => {
          if (!tabs.some((item) => item.id === tab.id && item.loading)) return;
          unsubscribe();
          resolve();
        });
      });
      const loading = runCauseEffect(host.loadUrl(tab.id, `${origin}/slow`));
      await started;
      await runCauseEffect(host.stop(tab.id));
      await loading;
      assert.equal(listed(tab.id)?.loading, false, "The stopped tab still loads.");
      await runCauseEffect(host.stop(tab.id));
      const after = success(await routed(params("snapshot", { tabId: tab.id, image: "never" }), never));
      assert.equal(after.success, true, "The tab did not work after a stop.");
      recordCases("stop-ends-load-as-done", "stop-of-idle-tab-is-noop", "tab-works-after-stop");
    }

    {
      const emitted: AgentEvent[] = [];
      const refresh = new RemoteEventRefresh({
        request: () => Effect.die(new Error("This fixture makes no request.")),
        hasServer: () => true,
        emit: (_serverId, event) => emitted.push(event),
      });
      const tab = {
        id: "remote-tab",
        title: "Remote",
        url: "https://remote.test",
        loading: false,
        ownerThreadId: null,
        ownerAgentId: null,
      };
      await Effect.runPromise(
        refresh.forward("server-1", { type: "browser-changed", tabs: [tab], activeTabId: tab.id }),
      );
      await Effect.runPromise(refresh.forward("server-1", { type: "browser-user-control-changed", tabIds: [tab.id] }));
      const merged = emitted.at(-1);
      assert(merged?.type === "browser-changed" && merged.tabs[0]?.userControl === true, "Remote hold was not merged.");
      await Effect.runPromise(
        refresh.forward("server-1", { type: "browser-changed", tabs: [tab], activeTabId: tab.id }),
      );
      const kept = emitted.at(-1);
      assert(
        kept?.type === "browser-changed" && kept.tabs[0]?.userControl === true,
        "A tab change lost the remote hold.",
      );
      await Effect.runPromise(refresh.forward("server-1", { type: "browser-user-control-changed", tabIds: [] }));
      const released = emitted.at(-1);
      assert(
        released?.type === "browser-changed" && released.tabs[0]?.userControl === undefined,
        "Remote release was not merged.",
      );
      await Effect.runPromise(
        refresh.forward("server-1", {
          type: "browser-page-state-changed",
          tabs: [{ tabId: tab.id, canGoBack: true, canGoForward: false }],
        }),
      );
      const paged = emitted.at(-1);
      assert(
        paged?.type === "browser-changed" && paged.tabs[0]?.canGoBack === true && paged.tabs[0].canGoForward === false,
        "Remote page state was not merged.",
      );
      await Effect.runPromise(
        refresh.forward("server-1", { type: "browser-changed", tabs: [tab], activeTabId: tab.id }),
      );
      const pageKept = emitted.at(-1);
      assert(
        pageKept?.type === "browser-changed" && pageKept.tabs[0]?.canGoBack === true,
        "A tab change lost the remote page state.",
      );
      refresh.forget("server-1");
      await Effect.runPromise(refresh.forward("server-1", { type: "browser-user-control-changed", tabIds: [tab.id] }));
      assert.equal(emitted.at(-1)?.type, "browser-user-control-changed", "A forgotten server kept its tab list.");
      recordCases(
        "remote-event-merges-hold",
        "remote-tab-change-keeps-hold",
        "remote-release-clears-hold",
        "remote-event-merges-page-state",
        "remote-tab-change-keeps-page-state",
        "remote-forget-clears-state",
      );
    }

    {
      const { tab, contents } = await open();
      const clicks = captured.filter((item) => item.step.kind === "click");
      const nextClick = () =>
        new Promise<Omit<UserBrowsingStep, "at">>((resolve) => {
          const seen = captured.length;
          captureState.onRecord = () => {
            const item = captured.slice(seen).find((entry) => entry.step.kind === "click");
            if (!item) return;
            captureState.onRecord = () => {};
            resolve(item.step);
          };
        });
      const press = async (y: number, x = 50) => {
        const before = Number(await contents.executeJavaScript("window.presses"));
        contents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
        contents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
        await contents.executeJavaScript(
          `new Promise((resolve) => { const seen = () => (window.presses > ${before} ? resolve() : requestAnimationFrame(seen)); seen(); })`,
        );
      };

      await runCauseEffect(host.activate(tab.id));
      await runCauseEffect(host.setVisible({ visible: true, bounds: { x: 0, y: 0, width: 800, height: 600 } }));
      await runCauseEffect(host.loadUrl(tab.id, `${origin}/capture?token=QUERY-SECRET#part`));
      await press(25);
      assert.equal(captured.length, 0, "A tab that no person holds was recorded.");
      recordCases("capture-skips-agent-tab");

      await runCauseEffect(host.takeUserControl(tab.id, { kind: "local" }));
      captureState.enabled = false;
      await press(25);
      assert.equal(captured.length, 0, "A held tab was recorded with the setting off.");
      recordCases("capture-skips-setting-off");

      captureState.enabled = true;
      await runCauseEffect(host.loadUrl(tab.id, `${origin}/capture?token=QUERY-SECRET#part`));
      const page = captured.find((item) => item.step.kind === "page");
      assert.deepEqual(
        page && { agentId: page.agentId, ...page.step },
        { agentId: "fixture-agent", kind: "page", host: "127.0.0.1", path: "/capture", title: "Capture" },
        "The held page was not recorded without its query.",
      );
      recordCases("capture-records-page-without-query");

      const button = nextClick();
      await press(25);
      assert.deepEqual(await button, {
        kind: "click",
        host: "127.0.0.1",
        path: "/capture",
        role: "button",
        name: "Proceed to checkout",
      });
      recordCases("capture-records-control-click");

      const field = nextClick();
      await press(75);
      await press(175);
      await press(125, 150);
      assert.deepEqual(await field, {
        kind: "click",
        host: "127.0.0.1",
        path: "/capture",
        role: "textbox",
        name: "Email",
      });
      const marker = nextClick();
      await press(225);
      assert.equal((await marker).name, "Marker");
      const checkbox = nextClick();
      await press(275, 150);
      assert.deepEqual(await checkbox, {
        kind: "click",
        host: "127.0.0.1",
        path: "/capture",
        role: "checkbox",
        name: "Remember me",
      });
      assert.deepEqual(
        captured.filter((item) => item.step.kind === "click").map((item) => item.step.name),
        [...clicks.map((item) => item.step.name), "Proceed to checkout", "Email", "Marker", "Remember me"],
        "A password field or page text was recorded.",
      );
      const stored = JSON.stringify(captured);
      for (const secret of [
        "QUERY-SECRET",
        "hunter2-fixture",
        "typed-fixture",
        "checkbox-value-fixture",
        "Plain page text",
        "#part",
      ])
        assert(!stored.includes(secret), `A step kept ${secret}.`);
      recordCases("capture-skips-password-and-text", "capture-keeps-field-label-not-value");

      const frameLoaded = new Promise<void>((resolve) => {
        const loaded = (_event: unknown, isMainFrame: boolean) => {
          if (isMainFrame) return;
          contents.off("did-frame-finish-load", loaded);
          resolve();
        };
        contents.on("did-frame-finish-load", loaded);
      });
      await runCauseEffect(host.loadUrl(tab.id, `${origin}/frames`));
      await frameLoaded;
      const [childFrame] = contents.mainFrame.frames;
      assert(
        childFrame && childFrame.osProcessId !== contents.mainFrame.osProcessId,
        "The frame shares the page's process.",
      );
      const framesClick = (name: string) => ({
        kind: "click",
        host: "127.0.0.1",
        path: "/frames",
        role: "button",
        name,
      });
      const sendPress = (y: number) => {
        for (const type of ["mouseMove", "mouseDown", "mouseUp"] as const)
          contents.sendInputEvent({ type, x: 50, y, button: "left", clickCount: 1 });
      };
      const shadowButton = nextClick();
      sendPress(25);
      assert.deepEqual(await shadowButton, framesClick("Shadow import"));
      recordCases("capture-records-shadow-root-click");
      const frameButton = nextClick();
      sendPress(125);
      assert.deepEqual(await frameButton, framesClick("Import in frame"));
      contents.sendInputEvent({ type: "mouseMove", x: 50, y: 25 });
      await contents.executeJavaScript(
        `new Promise((resolve) => { const hovered = () => (document.getElementById("host").matches(":hover") ? resolve() : requestAnimationFrame(hovered)); hovered(); })`,
      );
      const viewButton = nextClick();
      for (const action of ["move", "down", "up"] as const)
        await runCauseEffect(
          host.dispatchViewInput(tab.id, {
            type: "pointer",
            action,
            x: 60,
            y: 130,
            button: "left",
            clickCount: 1,
            deltaX: 0,
            deltaY: 0,
            modifiers: 0,
          }),
        );
      assert.deepEqual(await viewButton, framesClick("Import in frame"));
      recordCases("capture-records-frame-click", "capture-records-frame-click-from-view");
      await runCauseEffect(host.loadUrl(tab.id, `${origin}/capture`));

      host.releaseUserControl(tab.id);
      const count = captured.length;
      await press(25);
      assert.equal(captured.length, count, "A released tab was recorded.");
      recordCases("capture-stops-after-release");

      const settled = async () => {
        await turn();
        while (contents.debugger.isAttached()) await turn();
      };
      const held = () => host.listTabs().find((item) => item.id === tab.id)?.userControl === true;
      const pageStep = { kind: "page", host: "127.0.0.1", path: "/capture", title: "Capture" };
      const clickStep = {
        kind: "click",
        host: "127.0.0.1",
        path: "/capture",
        role: "button",
        name: "Proceed to checkout",
      };
      await runCauseEffect(host.startTeach(tab.id, { kind: "local" }));
      assert(held(), "The recording did not give the tab to the person.");
      await press(25);
      await settled();
      assert.equal(captured.length, count, "A step of a shown task went to the log of the agent.");
      const saved = host.stopTeach(tab.id, { kind: "local" }, true);
      assert.deepEqual(saved, [pageStep, clickStep], "The saved recording did not have the page and the click.");
      assert(!JSON.stringify(saved).includes("QUERY-SECRET"), "A saved step kept the query.");
      assert(!held(), "The saved recording did not give the tab back.");
      recordCases("teach-records-page-and-click", "teach-keeps-steps-from-agent-log", "teach-save-releases-tab");

      captureState.enabled = false;
      await runCauseEffect(host.startTeach(tab.id, { kind: "local" }));
      await press(25);
      await settled();
      assert.deepEqual(
        host.stopTeach(tab.id, { kind: "local" }, true),
        [pageStep, clickStep],
        "A shown task was not recorded with the setting off.",
      );
      captureState.enabled = true;
      recordCases("teach-records-with-setting-off");

      await runCauseEffect(host.startTeach(tab.id, { kind: "local" }));
      await press(25);
      await settled();
      assert.deepEqual(host.stopTeach(tab.id, { kind: "local" }, false), [], "A discarded recording gave steps.");
      assert(!held(), "The discarded recording did not give the tab back.");
      recordCases("teach-discard-gives-no-step");

      await runCauseEffect(host.startTeach(tab.id, { kind: "local" }));
      host.releaseUserControl(tab.id);
      assert.deepEqual(
        host.stopTeach(tab.id, { kind: "local" }, true),
        [],
        "A recording stayed after the control of its tab ended.",
      );
      recordCases("teach-ends-with-control");

      await runCauseEffect(host.startTeach(tab.id, { kind: "local" }));
      assert.deepEqual(
        host.stopTeach(tab.id, { kind: "member", memberId: "other-member", sessionId: "other-session" }, true),
        [],
        "A person who did not start the recording got its steps.",
      );
      assert(held(), "A person who did not start the recording ended it.");
      assert.deepEqual(host.stopTeach(tab.id, { kind: "local" }, true), [pageStep], "The recording lost its steps.");
      assert.equal(captured.length, count, "A teach recording added to the log of the agent.");
      recordCases("teach-other-holder-gets-no-step");
    }

    {
      const { tab, contents } = await open();
      const local = {
        kind: "member" as const,
        memberId: "legacy-annotate-member",
        sessionId: "legacy-annotate-session",
      };
      const other = { kind: "member" as const, memberId: "annotate-member", sessionId: "annotate-session" };
      const page = async (expression: string) => contents.executeJavaScript(expression);
      const presses = async () => Number(await page("window.presses"));
      const pinsNow = (holder: BrowserUserControlHolder = local) => host.annotatePins(tab.id, holder);
      const waitPins = async (count: number, holder: BrowserUserControlHolder = local) => {
        for (let attempt = 0; attempt < 400; attempt += 1) {
          const pins = pinsNow(holder);
          if (pins.length >= count) return pins;
          if (attempt % 20 === 19) await new Promise((resolve) => setTimeout(resolve, 5));
          else await turn();
        }
        return pinsNow(holder);
      };
      const press = async (x: number, y: number, count: number, holder: BrowserUserControlHolder = local) => {
        contents.sendInputEvent({ type: "mouseMove", x, y });
        contents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
        contents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
        return waitPins(count, holder);
      };
      const viewPress = async (x: number, y: number, count: number, holder: BrowserUserControlHolder = local) => {
        for (const action of ["move", "down", "up"] as const)
          await runCauseEffect(
            host.dispatchViewInput(tab.id, {
              type: "pointer",
              action,
              x,
              y,
              button: "left",
              clickCount: 1,
              deltaX: 0,
              deltaY: 0,
              modifiers: 0,
            }),
          );
        return waitPins(count, holder);
      };
      const markerStateSchema = z.union([
        z.null(),
        z.object({ shadow: z.boolean(), text: z.string(), global: z.string() }),
      ]);
      const markerState = async () =>
        markerStateSchema.parse(
          await page(`(() => {
            const element = document.querySelector('[aria-hidden="true"]');
            return element
              ? { shadow: element.shadowRoot === null, text: element.innerText, global: typeof globalThis.__openbotAnnotateMarkers }
              : null;
          })()`),
        );
      const waitMarkerGone = async () => {
        for (let attempt = 0; attempt < 400; attempt += 1) {
          if ((await markerState()) === null) return true;
          await turn();
        }
        return false;
      };
      const markersSchema = z.union([
        z.null(),
        z.object({
          labels: z.string(),
          tips: z.array(z.object({ x: z.number(), y: z.number() })),
          dots: z.array(z.number()),
          styles: z.array(
            z.object({ background: z.string(), color: z.string(), radius: z.string(), shadow: z.string() }),
          ),
        }),
      ]);
      const waitMarkers = async (count: number) => {
        for (let attempt = 0; attempt < 400; attempt += 1) {
          const owned = !contents.debugger.isAttached();
          try {
            if (owned) contents.debugger.attach("1.3");
            const tree = z
              .object({ frameTree: z.object({ frame: z.object({ id: z.string() }) }) })
              .parse(await contents.debugger.sendCommand("Page.getFrameTree"));
            const world = z.object({ executionContextId: z.number() }).parse(
              await contents.debugger.sendCommand("Page.createIsolatedWorld", {
                frameId: tree.frameTree.frame.id,
                worldName: "openbot-browser-automation",
                grantUniveralAccess: false,
              }),
            );
            const read = z.object({ result: z.object({ value: z.unknown() }) }).parse(
              await contents.debugger.sendCommand("Runtime.evaluate", {
                expression: `(() => {
                  const marker = globalThis.__openbotAnnotateMarkers;
                  if (!marker || !marker.root) return null;
                  const items = Array.from(marker.root.children);
                  return {
                    labels: items.map((item) => item.textContent).join(","),
                    tips: items.map((item) => {
                      const box = item.getBoundingClientRect();
                      return { x: box.left, y: box.bottom };
                    }),
                    dots: items.map((item) => item.querySelectorAll("span").length),
                    styles: items.map((item) => {
                      const style = getComputedStyle(item);
                      return {
                        background: style.backgroundColor,
                        color: style.color,
                        radius: style.borderRadius,
                        shadow: style.boxShadow,
                      };
                    }),
                  };
                })()`,
                contextId: world.executionContextId,
                returnByValue: true,
              }),
            );
            const markers = markersSchema.parse(read.result.value);
            if (markers === null ? count === 0 : markers.tips.length === count) return markers;
          } catch {
          } finally {
            if (owned && contents.debugger.isAttached()) contents.debugger.detach();
          }
          await turn();
        }
        return null;
      };

      await runCauseEffect(host.activate(tab.id));
      await runCauseEffect(host.setVisible({ visible: true, bounds: { x: 0, y: 0, width: 800, height: 600 } }));
      await runCauseEffect(host.loadUrl(tab.id, `${origin}/annotate?token=QUERY-SECRET#part`));
      const plain = await reachPage(contents);
      assert(plain > 0, "A page press without comments did not reach the page.");
      recordCases("annotate-press-reaches-page-without-comments");

      await runCauseEffect(host.startAnnotate(tab.id, local));
      assert.equal(listed(tab.id)?.userControl, true, "Comments did not take control of the tab.");
      recordCases("annotate-takes-control");

      const first = await press(50, 25, 1);
      assert.equal(await presses(), plain, "The commented page got the press.");
      assert.deepEqual(
        first[0] && { x: first[0].x, y: first[0].y, role: first[0].role, name: first[0].name },
        { x: 50, y: 25, role: "button", name: "Proceed to checkout" },
        "The first comment did not have the press point and the button.",
      );
      recordCases("annotate-pin-from-press", "annotate-press-does-not-reach-page", "annotate-pin-has-role-and-name");

      await runCauseEffect(host.startAnnotate(tab.id, local));
      assert.equal(pinsNow().length, 1, "A second start cleared the comments.");
      recordCases("annotate-start-is-idempotent");

      const pressPin = async (
        x: number,
        y: number,
        expectedX = x,
        expectedY = y,
        holder: BrowserUserControlHolder = local,
      ) => {
        await press(x, y, 1, holder);
        for (let attempt = 0; attempt < 400; attempt += 1) {
          const pin = pinsNow(holder)[0];
          if (pin && pin.x === expectedX && pin.y === expectedY) return pin;
          await turn();
        }
        return pinsNow(holder)[0];
      };
      const passwordPin = await pressPin(50, 75);
      const emailPin = await pressPin(150, 125);
      const textPin = await pressPin(50, 175);
      const codePin = await pressPin(50, 325);
      const cardPin = await pressPin(50, 375);
      for (const pin of [passwordPin, codePin, cardPin]) {
        assert(pin, "A press on a secret field added no comment.");
        assert.equal(pin.role, undefined, "A secret field gave a role.");
        assert.equal(pin.name, undefined, "A secret field gave a name.");
      }
      assert.deepEqual(
        textPin && { role: textPin.role, name: textPin.name },
        { role: "paragraph", name: "Plain page text" },
        "The page text did not give its role and name.",
      );
      assert.deepEqual(
        emailPin && { role: emailPin.role, name: emailPin.name },
        { role: "textbox", name: "Email" },
        "The email field did not give its label.",
      );
      const commented = JSON.stringify([passwordPin, emailPin, textPin, codePin, cardPin].filter(Boolean));
      for (const secret of [
        "hunter2-fixture",
        "code-value-fixture",
        "card-value-fixture",
        "typed-fixture",
        "checkbox-value-fixture",
        "QUERY-SECRET",
        "#part",
      ])
        assert(!commented.includes(secret), `A comment kept ${secret}.`);
      recordCases(
        "annotate-pin-skips-password-and-code",
        "annotate-pin-names-plain-text",
        "annotate-pin-keeps-field-label-not-value",
      );

      await page("window.scrollTo(0, 200)");
      const scrolled = await pressPin(50, 25, 50, 225);
      assert.deepEqual(
        scrolled && {
          x: scrolled.x,
          y: scrolled.y,
          role: scrolled.role,
          name: scrolled.name,
        },
        { x: 50, y: 225, role: "button", name: "Marker" },
        "A scrolled press did not give document points.",
      );
      let lastTip: { x: number; y: number } | undefined;
      for (let attempt = 0; attempt < 400; attempt += 1) {
        lastTip = (await waitMarkers(1))?.tips.at(-1);
        if (lastTip && Math.abs(lastTip.x - 50) <= 1 && Math.abs(lastTip.y - 25) <= 1) break;
        await turn();
      }
      assert(
        lastTip && Math.abs(lastTip.x - 50) <= 1 && Math.abs(lastTip.y - 25) <= 1,
        "The comment marker tip is not at the pressed place after a scroll.",
      );
      recordCases("annotate-scroll-gives-document-points", "annotate-marker-follows-scroll");

      const frameLoaded = new Promise<void>((resolve) => {
        const loaded = (_event: unknown, isMainFrame: boolean) => {
          if (isMainFrame) return;
          contents.off("did-frame-finish-load", loaded);
          resolve();
        };
        contents.on("did-frame-finish-load", loaded);
      });
      await runCauseEffect(host.loadUrl(tab.id, `${origin}/frames`));
      await frameLoaded;
      assert.deepEqual(pinsNow(), [], "A navigation kept the comments of the old page.");
      assert.equal(listed(tab.id)?.userControl, true, "A navigation ended the comments.");
      recordCases("annotate-navigation-clears");
      const [childFrame] = contents.mainFrame.frames;
      assert(
        childFrame && childFrame.osProcessId !== contents.mainFrame.osProcessId,
        "The frame shares the page's process.",
      );
      const framePin = await pressPin(50, 125);
      assert.deepEqual(
        framePin && { x: framePin.x, y: framePin.y, role: framePin.role, name: framePin.name },
        { x: 50, y: 125, role: "button", name: "Import in frame" },
        "A comment in another process did not get the page point.",
      );
      recordCases("annotate-pin-in-other-process-frame");

      for (let attempt = 0; attempt < 200; attempt += 1) {
        if (await page("document.querySelector('iframe').matches(':hover') === true")) break;
        await turn();
      }
      const hoveredFramePin = await pressPin(150, 135);
      assert.deepEqual(
        hoveredFramePin && {
          x: hoveredFramePin.x,
          y: hoveredFramePin.y,
          role: hoveredFramePin.role,
          name: hoveredFramePin.name,
        },
        { x: 150, y: 135, role: "button", name: "Import in frame" },
        "A comment after a hovered other-process frame did not get the page point.",
      );
      recordCases("annotate-pin-in-frame-after-hover");

      await viewPress(180, 135, 1);
      let frameViewPin = pinsNow()[0];
      for (let attempt = 0; attempt < 400; attempt += 1) {
        if (frameViewPin?.x === 180 && frameViewPin.y === 135) break;
        await turn();
        frameViewPin = pinsNow()[0];
      }
      assert.deepEqual(
        frameViewPin && { x: frameViewPin.x, y: frameViewPin.y, role: frameViewPin.role, name: frameViewPin.name },
        { x: 180, y: 135, role: "button", name: "Import in frame" },
        "A comment from a live view did not have the press point.",
      );
      assert.equal(
        childFrame ? await childFrame.executeJavaScript("window.downs") : -1,
        0,
        "A commented frame got a press from a live view.",
      );
      recordCases("annotate-pin-from-view-press", "annotate-view-press-does-not-reach-frame");

      await runCauseEffect(host.loadUrl(tab.id, `${origin}/annotate?token=QUERY-SECRET#part`));
      assert.deepEqual(pinsNow(), [], "The annotate page kept comments.");
      for (let attempt = 0; attempt < 20 && pinsNow().length === 0; attempt += 1) await press(50, 25, 1);
      assert.equal((await waitMarkers(1))?.labels, "1", "The comment was not drawn.");
      const marker = await markerState();
      if (!marker) throw new Error("The commented page has no marker host.");
      assert.equal(marker.global, "undefined", "The page world has the comment global.");
      assert(marker.shadow && marker.text.length === 0, "The page world can read the comment markers.");
      recordCases("annotate-markers-hidden-from-page-world");
      const solePin = await pressPin(120, 25);
      assert(solePin, "The commented page has no pin.");
      if (!solePin) throw new Error("The commented page has no pin.");
      assert.equal((await waitMarkers(1))?.labels, "1", "The comment did not draw its number.");
      host.removeAnnotatePin(tab.id, "no-such-comment", local);
      assert.equal(pinsNow().length, 1, "An unknown comment id removed a comment.");
      recordCases("annotate-remove-unknown-keeps");

      assert.deepEqual(host.annotatePins(tab.id, other), [], "A person who did not start the comments read them.");
      assert.deepEqual(host.removeAnnotatePin(tab.id, solePin.id, other), [], "A stranger removed a comment.");
      assert.equal(pinsNow().length, 1, "A stranger removed a comment.");
      assert.deepEqual(
        await runCauseEffect(host.stopAnnotate(tab.id, other, true)),
        { page: null, pins: [], image: null },
        "A stranger stopped the comments.",
      );
      assert.equal(listed(tab.id)?.userControl, true, "A stranger ended the comments.");
      recordCases(
        "annotate-other-holder-cannot-read",
        "annotate-other-holder-cannot-remove",
        "annotate-other-holder-cannot-stop",
      );

      const saved = await runCauseEffect(host.stopAnnotate(tab.id, local, true));
      assert.deepEqual(
        saved.pins.map((pin) => pin.id),
        [solePin.id],
        "The saved comment changed.",
      );
      assert.equal(saved.page, `${origin}/annotate`, "The saved page kept the query or the hash.");
      assert(saved.image?.startsWith("data:image/png;base64,"), "The saved comments have no PNG picture.");
      assert((saved.image?.length ?? 0) <= 1_400_000, "The saved picture is too large.");
      assert.equal(listed(tab.id)?.userControl, undefined, "The saved comments kept the tab.");
      assert.deepEqual(pinsNow(), [], "The saved comments stayed.");
      assert(await waitMarkerGone(), "The saved comments kept their markers.");
      assert.equal(await waitMarkers(0), null, "The saved comments kept the marker host.");
      recordCases(
        "annotate-stop-saves-page",
        "annotate-stop-saves-keeps-pins",
        "annotate-stop-saves-png",
        "annotate-stop-removes-markers",
        "annotate-stop-releases-control",
      );

      await runCauseEffect(host.startAnnotate(tab.id, local));
      await press(50, 25, 1);
      assert.deepEqual(
        await runCauseEffect(host.stopAnnotate(tab.id, local, false)),
        { page: null, pins: [], image: null },
        "A discarded comment gave a result.",
      );
      assert.equal(listed(tab.id)?.userControl, undefined, "A discarded comment kept the tab.");
      assert(await waitMarkerGone(), "A discarded comment kept its markers.");
      recordCases("annotate-discard-gives-nothing", "annotate-discard-removes-markers");

      await runCauseEffect(host.startAnnotate(tab.id, local));
      await press(50, 25, 1);
      const captured = await runCauseEffect(host.captureAnnotate(tab.id, local));
      assert(captured?.startsWith("data:image/png;base64,"), "The comment capture has no PNG picture.");
      assert((captured?.length ?? 0) <= 1_400_000, "The comment capture is too large.");
      assert.equal(listed(tab.id)?.userControl, true, "The comment capture ended the comments.");
      assert.equal((await waitMarkers(1))?.labels, "1", "The comment capture removed the markers.");
      recordCases("annotate-capture-gives-png", "annotate-capture-keeps-session", "annotate-capture-keeps-markers");

      await runCauseEffect(host.stopAnnotate(tab.id, local, false));
      const localHolder = { kind: "local" as const };
      await runCauseEffect(host.startAnnotate(tab.id, localHolder));
      await press(50, 25, 1, localHolder);
      const nextPause = () =>
        new Promise<boolean>((resolve) => {
          const stop = host.onAnnotatePaused((pausedTabId, paused) => {
            if (pausedTabId !== tab.id) return;
            stop();
            resolve(paused);
          });
        });
      const paused = nextPause();
      const yielded = Effect.runPromise(host.awaitUserControlRelease(tab.id));
      assert.equal(await paused, true, "The comments did not pause for the agent.");
      assert.equal(listed(tab.id)?.userControl, undefined, "A paused comment kept the tab.");
      assert(await waitMarkerGone(), "A paused comment kept its markers.");
      assert.deepEqual(pinsNow(localHolder), await waitPins(1, localHolder), "A pause lost the unsaved pin.");
      assert.equal(await yielded, true, "A pause did not let the tool call run.");
      recordCases(
        "annotate-pause-runs-call",
        "annotate-pauses-for-agent",
        "annotate-pause-keeps-pin",
        "annotate-pause-removes-markers",
      );

      const resumed = nextPause();
      assert.equal(await resumed, false, "The comments did not resume.");
      assert.equal(listed(tab.id)?.userControl, true, "The resumed comments did not take the tab.");
      assert.equal((await waitMarkers(1))?.labels, "1", "The resumed comments did not draw the marker.");
      recordCases("annotate-resumes", "annotate-resume-draws-marker");

      const pin = pinsNow(localHolder)[0];
      assert(pin, "The resumed comments lost their pin.");
      if (!pin) throw new Error("The resumed comments lost their pin.");
      assert(host.annotateCard(tab.id, pin.id, localHolder), "The comment card did not open.");
      const delayed = nextPause();
      Effect.runFork(host.awaitUserControlRelease(tab.id));
      Effect.runFork(host.awaitUserControlRelease(tab.id));
      await turn();
      assert.equal(listed(tab.id)?.userControl, true, "A comment with a card open paused.");
      host.closeAnnotateCard(tab.id);
      assert.equal(await delayed, true, "The comments did not pause when the card closed.");
      assert(await waitMarkerGone(), "The paused comments kept their markers.");
      recordCases("annotate-pause-waits-for-card", "annotate-pause-second-wait");
      const resumedAgain = nextPause();
      assert.equal(await resumedAgain, false, "The comments did not resume after the card closed.");
      assert.equal((await waitMarkers(1))?.labels, "1", "The resumed comments did not draw the marker again.");
      recordCases("annotate-resume-after-card");

      const pausedAgain = nextPause();
      Effect.runFork(host.awaitUserControlRelease(tab.id));
      assert.equal(await pausedAgain, true, "The comments did not pause again.");
      await runCauseEffect(host.loadUrl(tab.id, `${origin}/annotate?token=QUERY-SECRET#part`));
      const resumedAfterNavigation = nextPause();
      assert.equal(await resumedAfterNavigation, false, "The comments did not resume on the same page.");
      assert.equal(listed(tab.id)?.userControl, true, "A pause and navigation ended the comments.");
      recordCases("annotate-pause-survives-navigation", "annotate-resume-same-page");

      await runCauseEffect(host.stopAnnotate(tab.id, localHolder, false));
      assert.deepEqual(pinsNow(localHolder), [], "A released tab kept its comments.");
      assert(await waitMarkerGone(), "A released tab kept its markers.");
      recordCases("annotate-ends-with-control");

      await runCauseEffect(host.startAnnotate(tab.id, local));
      const teachRefused = await runCauseEffect(host.startTeach(tab.id, local)).then(
        () => null,
        (error: unknown) => error,
      );
      assert(teachRefused instanceof Error, "A task recording started on a commented tab.");
      await runCauseEffect(host.stopAnnotate(tab.id, local, false));
      await runCauseEffect(host.startTeach(tab.id, local));
      const annotateRefused = await runCauseEffect(host.startAnnotate(tab.id, local)).then(
        () => null,
        (error: unknown) => error,
      );
      assert(annotateRefused instanceof Error, "Comments started on a recorded tab.");
      host.stopTeach(tab.id, local, false);
      recordCases("annotate-refuses-recorded-tab", "record-refuses-commented-tab");

      await runCauseEffect(host.startAnnotate(tab.id, local));
      await press(60, 45, 1);
      await press(180, 95, 2);
      assert.equal(pinsNow().length, 1, "A local comment session kept more than one pin.");
      assert.deepEqual(
        pinsNow().map((pin) => [pin.x, pin.y]),
        [[180, 95]],
        "A second press did not move the one unsaved pin.",
      );
      recordCases("annotate-local-one-pin-moves", "annotate-remote-holder-one-pin");

      const lastSaved = await runCauseEffect(host.stopAnnotate(tab.id, local, true));
      assert.equal(lastSaved.pins.length, 1, "The one unsaved pin was not saved.");
      assert.equal(listed(tab.id)?.userControl, undefined);
      assert(await waitMarkerGone(), "The saved comment kept its marker.");
      recordCases("annotate-stop-saves-one-pin");

      await runCauseEffect(host.startAnnotate(tab.id, local));
      await viewPress(50, 25, 1);
      const stopping = runCauseEffect(host.stopAnnotate(tab.id, local, true));
      host.releaseUserControl(tab.id);
      await runCauseEffect(host.startAnnotate(tab.id, other));
      const handed = await viewPress(50, 25, 1, other);
      const stale = await stopping;
      assert.deepEqual(
        stale,
        { page: null, pins: [], image: null },
        "A stop returned a result after another person took the tab.",
      );
      assert.equal(listed(tab.id)?.userControl, true, "A stop released the new holder's tab.");
      assert.deepEqual(
        handed.map((pin) => pin.id),
        host.annotatePins(tab.id, other).map((pin) => pin.id),
        "A stop changed the new holder's comments.",
      );
      assert.equal(host.annotatePins(tab.id, other).length, 1, "A stop deleted the new holder's comments.");
      await runCauseEffect(host.stopAnnotate(tab.id, other, false));
      recordCases("annotate-stop-after-control-handed-over");
    }

    {
      const tab = await runCauseEffect(
        host.open(`${origin}/annotate?annotate-cases=1`, "fixture-thread", "fixture-agent"),
      );
      const contents = webContents.getAllWebContents().find((item) => item.getURL() === tab.url);
      assert(contents, "Missing fixture contents.");
      const local = {
        kind: "member" as const,
        memberId: "legacy-annotate-member",
        sessionId: "legacy-annotate-session",
      };
      const page = async (expression: string) => contents.executeJavaScript(expression);
      const presses = async () => Number(await page("window.presses"));
      const pinCount = (holder: BrowserUserControlHolder = local) => host.annotatePins(tab.id, holder).length;
      const waitPins = async (count: number, holder: BrowserUserControlHolder = local) => {
        for (let attempt = 0; attempt < 400 && pinCount(holder) < count; attempt += 1) {
          if (attempt % 20 === 19) await new Promise((resolve) => setTimeout(resolve, 5));
          else await turn();
        }
        return host.annotatePins(tab.id, holder);
      };
      const press = async (x: number, y: number, count: number, holder: BrowserUserControlHolder = local) => {
        contents.sendInputEvent({ type: "mouseMove", x, y });
        contents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
        contents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
        return waitPins(count, holder);
      };
      const refused = async (tabId: string) =>
        runCauseEffect(host.startAnnotate(tabId, local)).then(
          () => null,
          (error: unknown) => error,
        );

      await page('(() => { window.open("about:blank"); return true; })()');
      let popupTab = host.listTabs().find((item) => item.openerTabId === tab.id);
      for (let attempt = 0; attempt < 400 && !popupTab; attempt += 1) {
        await turn();
        popupTab = host.listTabs().find((item) => item.openerTabId === tab.id);
      }
      if (!popupTab) throw new Error("The page opened no popup tab.");
      assert((await refused(popupTab.id)) instanceof Error, "Comments started on a page that is not http(s).");
      recordCases("annotate-refuses-page-that-is-not-http");
      await runCauseEffect(host.close(popupTab.id));

      const privateTab = await runCauseEffect(host.openPrivate(`${origin}/page-private`));
      assert((await refused(privateTab.id)) instanceof Error, "Comments started on a private tab.");
      recordCases("annotate-refuses-private-tab");
      const orphanTab = await runCauseEffect(host.open(`${origin}/page-orphan`, null, null));
      assert((await refused(orphanTab.id)) instanceof Error, "Comments started on a tab without an agent.");
      recordCases("annotate-refuses-tab-without-agent");

      await runCauseEffect(host.activate(tab.id));
      const pagePresses = await reachPage(contents);
      assert(pagePresses > 0, "The page with comment cases got no press.");
      await runCauseEffect(host.startAnnotate(tab.id, local));
      const menus = Number(await page("window.contextMenus"));
      contents.sendInputEvent({ type: "contextMenu", x: 50, y: 25 });
      contents.sendInputEvent({ type: "mouseDown", x: 50, y: 25, button: "right", clickCount: 1 });
      contents.sendInputEvent({ type: "mouseUp", x: 50, y: 25, button: "right", clickCount: 1 });
      await turn();
      await turn();
      assert.equal(pinCount(), 0, "A right press added a comment.");
      assert.equal(await presses(), pagePresses, "The commented page got a right press.");
      assert.equal(Number(await page("window.contextMenus")), menus, "The commented page got the context menu.");
      recordCases("annotate-right-press-gives-no-pin");

      const [firstPin] = await press(50, 25, 1);
      if (!firstPin) throw new Error("The first comment was not added.");

      contents.sendInputEvent({ type: "mouseMove", x: 50, y: 25 });
      contents.sendInputEvent({ type: "mouseDown", x: 50, y: 25, button: "left", clickCount: 1 });
      contents.sendInputEvent({ type: "mouseUp", x: 50, y: 25, button: "left", clickCount: 1 });
      await turn();
      await turn();
      assert.equal(pinCount(), 1, "A press on a marker added a pin.");
      assert.equal(await presses(), pagePresses, "A press on a marker reached the page.");
      recordCases("annotate-press-on-marker-adds-no-pin");

      await press(50, 425, 1);
      let longPin = host.annotatePins(tab.id, local)[0];
      for (let attempt = 0; attempt < 400; attempt += 1) {
        if (longPin?.y === 425 && longPin.name?.length === 120) break;
        await turn();
        longPin = host.annotatePins(tab.id, local)[0];
      }
      assert.equal(longPin?.name?.length, 120, "The comment name is not cut at 120 characters.");
      assert(longPin.name.endsWith("…"), "The cut name has no mark at its end.");
      assert(longPin.name.startsWith("Long label Long label"), "The cut name lost its text.");
      recordCases("annotate-name-cut-at-120");

      await page('history.pushState({}, "", "/annotate?tab=2#top")');
      for (let attempt = 0; attempt < 200 && !contents.getURL().includes("?tab=2"); attempt += 1) await turn();
      assert.equal(pinCount(), 1, "A change of only the query and the hash dropped the comment.");
      recordCases("annotate-query-only-keeps-pins");

      await page('history.pushState({}, "", "/annotate/cart")');
      for (let attempt = 0; attempt < 200 && !contents.getURL().endsWith("/annotate/cart"); attempt += 1) await turn();
      assert.deepEqual(host.annotatePins(tab.id, local), [], "A new path of the same document kept the comments.");
      recordCases("annotate-path-change-clears-pins");

      await runCauseEffect(host.stopAnnotate(tab.id, local, false));
    }

    {
      const { tab, contents } = await open();
      const local = { kind: "local" as const };
      const page = async (expression: string) => contents.executeJavaScript(expression);
      const pinsNow = () => host.annotatePins(tab.id, local);
      const waitPins = async (count: number) => {
        for (let attempt = 0; attempt < 400 && pinsNow().length < count; attempt += 1) await turn();
        return pinsNow();
      };
      const pressAt = async (x: number, y: number, _count: number) => {
        for (const pin of pinsNow()) host.removeAnnotatePin(tab.id, pin.id, local);
        contents.sendInputEvent({ type: "mouseMove", x, y });
        contents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
        contents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
        return waitPins(1);
      };
      const outlineSchema = z.union([
        z.null(),
        z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number(), text: z.string() }),
      ]);
      const outlineState = async () => {
        const owned = !contents.debugger.isAttached();
        try {
          if (owned) contents.debugger.attach("1.3");
          const tree = z
            .object({ frameTree: z.object({ frame: z.object({ id: z.string() }) }) })
            .parse(await contents.debugger.sendCommand("Page.getFrameTree"));
          const world = z.object({ executionContextId: z.number() }).parse(
            await contents.debugger.sendCommand("Page.createIsolatedWorld", {
              frameId: tree.frameTree.frame.id,
              worldName: "openbot-browser-automation",
              grantUniveralAccess: false,
            }),
          );
          const read = z.object({ result: z.object({ value: z.unknown() }) }).parse(
            await contents.debugger.sendCommand("Runtime.evaluate", {
              expression: `(() => {
                const marker = globalThis.__openbotAnnotateMarkers;
                if (!marker || !marker.root) return null;
                const outline = Array.from(marker.root.children).find((item) => !item.textContent);
                if (!outline) return null;
                const box = outline.getBoundingClientRect();
                return { x: box.left, y: box.top, width: box.width, height: box.height, text: outline.innerText };
              })()`,
              contextId: world.executionContextId,
              returnByValue: true,
            }),
          );
          return outlineSchema.parse(read.result.value);
        } catch {
          return null;
        } finally {
          if (owned && contents.debugger.isAttached()) contents.debugger.detach();
        }
      };
      const near = (actual: number, expected: number) => Math.abs(actual - expected) <= 1;
      const waitOutline = async (expected: { x: number; y: number; width: number; height: number }) => {
        for (let attempt = 0; attempt < 100; attempt += 1) {
          const state = await outlineState();
          if (
            state &&
            near(state.x, expected.x) &&
            near(state.y, expected.y) &&
            near(state.width, expected.width) &&
            near(state.height, expected.height)
          )
            return state;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return null;
      };

      await runCauseEffect(host.activate(tab.id));
      await runCauseEffect(host.setVisible({ visible: true, bounds: { x: 0, y: 0, width: 800, height: 600 } }));
      await runCauseEffect(host.loadUrl(tab.id, `${origin}/elements`));
      let frameScrolled = false;
      for (let attempt = 0; attempt < 200 && !frameScrolled; attempt += 1) {
        frameScrolled = Boolean(
          await page(`(() => {
            const frame = document.getElementById("frame");
            if (!frame?.contentDocument?.body) return false;
            if (frame.contentWindow.scrollY === 0) frame.contentWindow.scrollTo(0, 20);
            return frame.contentWindow.scrollY === 20;
          })()`),
        );
        if (!frameScrolled) await turn();
      }
      assert(frameScrolled, "The fixture frame did not scroll.");
      await runCauseEffect(host.startAnnotate(tab.id, local));

      contents.sendInputEvent({ type: "mouseMove", x: 60, y: 40 });
      const headingOutline = await waitOutline({ x: 20, y: 20, width: 300, height: 40 });
      assert(
        headingOutline &&
          headingOutline.text.length === 0 &&
          near(headingOutline.x, 20) &&
          near(headingOutline.y, 20) &&
          near(headingOutline.width, 300) &&
          near(headingOutline.height, 40),
        "The heading outline is not the heading box.",
      );
      const headingPin = (await pressAt(60, 40, 1))[0];
      assert.deepEqual(
        headingPin && { role: headingPin.role, name: headingPin.name },
        { role: "heading", name: "Page heading" },
        "The heading did not give its role and name.",
      );
      recordCases("annotate-heading-role-name-outline");

      contents.sendInputEvent({ type: "mouseMove", x: 60, y: 110 });
      const divOutline = await waitOutline({ x: 20, y: 100, width: 300, height: 40 });
      assert(
        divOutline &&
          divOutline.text.length === 0 &&
          near(divOutline.x, 20) &&
          near(divOutline.y, 100) &&
          near(divOutline.width, 300) &&
          near(divOutline.height, 40),
        "The plain div outline is not the div box.",
      );
      const divPin = (await pressAt(60, 110, 2))[0];
      assert.deepEqual(
        divPin && { role: divPin.role, name: divPin.name },
        { role: "text", name: "Plain text block" },
        "The plain div did not give its role and name.",
      );
      recordCases("annotate-div-role-name-outline");

      contents.sendInputEvent({ type: "mouseMove", x: 60, y: 200 });
      const buttonOutline = await waitOutline({ x: 20, y: 180, width: 200, height: 40 });
      assert(
        buttonOutline &&
          near(buttonOutline.x, 20) &&
          near(buttonOutline.y, 180) &&
          near(buttonOutline.width, 200) &&
          near(buttonOutline.height, 40),
        "The span outline is not the button box.",
      );
      const buttonPin = (await pressAt(60, 200, 3))[0];
      assert.deepEqual(
        buttonPin && { role: buttonPin.role, name: buttonPin.name },
        { role: "button", name: "Button span" },
        "The span in a button did not give the button.",
      );
      recordCases("annotate-span-in-button-uses-button");

      await page("window.scrollTo(0, 120)");
      contents.sendInputEvent({ type: "mouseMove", x: 40, y: 160 });
      const frameOutline = await waitOutline({ x: 30, y: 150, width: 200, height: 40 });
      assert(
        frameOutline &&
          near(frameOutline.x, 30) &&
          near(frameOutline.y, 150) &&
          near(frameOutline.width, 200) &&
          near(frameOutline.height, 40),
        "The frame outline did not add the top page scroll once.",
      );
      const framePin = (await pressAt(40, 160, 4))[0];
      assert.deepEqual(
        framePin && { role: framePin.role, name: framePin.name },
        { role: "text", name: "Frame element" },
        "The frame element did not give its role and name.",
      );
      recordCases("annotate-frame-outline-uses-top-scroll");

      await runCauseEffect(host.stopAnnotate(tab.id, local, false));
    }

    {
      const { tab, contents } = await open();
      const local = { kind: "local" as const };
      const pagePath = `${origin}/annotate`;
      const page = async (expression: string) => contents.executeJavaScript(expression);
      const pinsNow = () => host.annotatePins(tab.id, local);
      const stateNow = () => host.annotateState(tab.id, local);
      const waitPins = async (count: number) => {
        for (let attempt = 0; attempt < 400 && pinsNow().length !== count; attempt += 1) await turn();
        return pinsNow();
      };
      const press = async (x: number, y: number) => {
        contents.sendInputEvent({ type: "mouseMove", x, y });
        contents.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
        contents.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
        return turn();
      };
      const markersSchema = z.union([
        z.null(),
        z.object({
          labels: z.string(),
          tips: z.array(z.object({ x: z.number(), y: z.number() })),
          dots: z.array(z.number()),
          styles: z.array(
            z.object({ background: z.string(), color: z.string(), radius: z.string(), shadow: z.string() }),
          ),
        }),
      ]);
      const markers = async () => {
        const owned = !contents.debugger.isAttached();
        try {
          if (owned) contents.debugger.attach("1.3");
          const tree = z
            .object({ frameTree: z.object({ frame: z.object({ id: z.string() }) }) })
            .parse(await contents.debugger.sendCommand("Page.getFrameTree"));
          const world = z.object({ executionContextId: z.number() }).parse(
            await contents.debugger.sendCommand("Page.createIsolatedWorld", {
              frameId: tree.frameTree.frame.id,
              worldName: "openbot-browser-automation",
              grantUniveralAccess: false,
            }),
          );
          const read = z.object({ result: z.object({ value: z.unknown() }) }).parse(
            await contents.debugger.sendCommand("Runtime.evaluate", {
              expression: `(() => {
                const marker = globalThis.__openbotAnnotateMarkers;
                if (!marker || !marker.root) return null;
                const items = Array.from(marker.root.children);
                return {
                  labels: items.map((item) => item.textContent).join(","),
                  tips: items.map((item) => {
                    const box = item.getBoundingClientRect();
                    return { x: box.left, y: box.bottom };
                  }),
                  dots: items.map((item) => item.querySelectorAll("span").length),
                  styles: items.map((item) => {
                    const style = getComputedStyle(item);
                    return {
                      background: style.backgroundColor,
                      color: style.color,
                      radius: style.borderRadius,
                      shadow: style.boxShadow,
                    };
                  }),
                };
              })()`,
              contextId: world.executionContextId,
              returnByValue: true,
            }),
          );
          return markersSchema.parse(read.result.value);
        } catch {
          return null;
        } finally {
          if (owned && contents.debugger.isAttached()) contents.debugger.detach();
        }
      };
      const waitMarkers = async (count: number) => {
        for (let attempt = 0; attempt < 400; attempt += 1) {
          const read = await markers();
          if (read === null ? count === 0 : read.tips.length === count)
            return read ?? { labels: "", tips: [], dots: [], styles: [] };
          if (attempt % 10 === 9) await new Promise((resolve) => setTimeout(resolve, 20));
          else await turn();
        }
        return null;
      };

      await runCauseEffect(host.activate(tab.id));
      await runCauseEffect(host.setVisible({ visible: true, bounds: { x: 0, y: 0, width: 800, height: 600 } }));
      await runCauseEffect(host.loadUrl(tab.id, pagePath));
      savedMarkers.delete(pagePath);
      await runCauseEffect(host.startAnnotate(tab.id, local));

      await press(300, 55);
      assert.equal((await waitPins(1))[0]?.context, "Contents", "The live pin did not take the heading before it.");
      await press(50, 225);
      let contextPin = pinsNow()[0];
      for (let attempt = 0; attempt < 400 && contextPin?.context !== "Summary"; attempt += 1) {
        await turn();
        contextPin = pinsNow()[0];
      }
      assert.equal(contextPin?.context, "Summary", "The live pin did not take the landmark label.");
      recordCases("annotate-context-heading", "annotate-context-landmark");

      await press(50, 25);
      const [firstPin] = await waitPins(1);
      if (!firstPin) throw new Error("The local session added no pin.");
      await press(120, 25);
      let movedPin = pinsNow()[0];
      for (let attempt = 0; attempt < 400 && movedPin?.x !== 120; attempt += 1) {
        if (attempt % 20 === 19) await new Promise((resolve) => setTimeout(resolve, 5));
        else await turn();
        movedPin = pinsNow()[0];
      }
      assert.equal(movedPin?.id, firstPin.id, "A second press made a second unsaved pin.");
      assert.equal(movedPin?.x, 120, "The unsaved pin did not move.");
      recordCases("annotate-local-one-unsaved-pin-moves");
      contents.sendInputEvent({ type: "mouseMove", x: 50, y: 75 });
      await new Promise((resolve) => setTimeout(resolve, 150));
      const pageWorld = z.object({ shadow: z.boolean(), text: z.string() }).parse(
        await page(`(() => {
            const element = document.querySelector('[aria-hidden="true"]');
            return {
              shadow: element ? element.shadowRoot === null : false,
              text: element ? element.innerText : "",
            };
          })()`),
      );
      assert(pageWorld.shadow && pageWorld.text.length === 0, "The page world can read the comment outline.");
      recordCases("annotate-page-world-sees-no-outline");

      await runCauseEffect(host.stopAnnotate(tab.id, local, false));
      assert(await waitMarkers(0), "The mode off kept its markers.");
      await runCauseEffect(host.startAnnotate(tab.id, local));
      assert(await waitMarkers(0), "The empty page kept markers.");
      savedMarkers.set(pagePath, [
        { id: "comment-1", x: 50, y: 25, label: "1" },
        { id: "comment-2", x: 120, y: 25, label: "2" },
      ]);
      host.refreshAnnotateMarkers("fixture-agent", pagePath);
      assert.equal((await waitMarkers(2))?.labels, "1,2", "The saved markers were not drawn.");
      assert.deepEqual(
        stateNow().comments.map((comment) => comment.id),
        ["comment-1", "comment-2"],
        "The local state did not report the comments on the page.",
      );
      recordCases("annotate-local-saved-markers-drawn");

      const otherPagePath = `${origin}/annotate-other`;
      await runCauseEffect(host.loadUrl(tab.id, otherPagePath));
      savedMarkers.set(otherPagePath, [{ id: "comment-other", x: 60, y: 25, label: "1" }]);
      host.refreshAnnotateMarkers("fixture-agent", otherPagePath);
      assert.equal((await waitMarkers(1))?.labels, "1", "Another page did not draw its own comment.");
      recordCases("annotate-local-other-page-navigation");
      await runCauseEffect(host.loadUrl(tab.id, pagePath));
      assert.equal((await waitMarkers(2))?.labels, "1,2", "The first page did not draw its comments again.");
      host.setAnnotateAccent(tab.id, "#112233");
      let accented = await waitMarkers(2);
      for (let attempt = 0; attempt < 100 && accented?.styles[0]?.background !== "rgb(17, 34, 51)"; attempt += 1) {
        await turn();
        accented = await waitMarkers(2);
      }
      assert.equal(accented?.styles[0]?.background, "rgb(17, 34, 51)", "The agent colour did not reach the marker.");
      assert.equal(accented?.styles[0]?.radius, "50% 50% 50% 0px", "The marker is not a speech pin.");
      host.setAnnotateAccent(tab.id, "not-a-colour");
      for (let attempt = 0; attempt < 100 && accented?.styles[0]?.background !== "rgb(37, 99, 235)"; attempt += 1) {
        await turn();
        accented = await waitMarkers(2);
      }
      assert.equal(accented?.styles[0]?.background, "rgb(37, 99, 235)", "An invalid colour did not give the blue.");
      recordCases("annotate-accent-colour", "annotate-accent-invalid-refused");

      host.markAnnotateReply("fixture-agent", pagePath, "comment-1");
      let dotted = await waitMarkers(2);
      for (let attempt = 0; attempt < 200 && dotted?.dots.join(",") !== "1,0"; attempt += 1) {
        await turn();
        dotted = await waitMarkers(2);
      }
      assert.equal(dotted?.dots.join(","), "1,0", "A new agent reply drew no dot on its marker.");
      host.clearAnnotateReplyDots(tab.id, ["comment-1"]);
      dotted = await waitMarkers(2);
      for (let attempt = 0; attempt < 200 && dotted?.dots.join(",") !== "0,0"; attempt += 1) {
        await turn();
        dotted = await waitMarkers(2);
      }
      assert.equal(dotted?.dots.join(","), "0,0", "An opened agent reply kept its dot.");
      recordCases("annotate-local-reply-dot", "annotate-local-reply-dot-clears");

      let hoveredComment: string | null = null;
      const stopPreviewHover = host.onAnnotateHover((hover) => {
        if (hover.tabId === tab.id) hoveredComment = hover.commentId;
      });
      contents.sendInputEvent({ type: "mouseMove", x: 50, y: 25 });
      for (let attempt = 0; attempt < 200 && hoveredComment !== "comment-1"; attempt += 1) await turn();
      assert.equal(hoveredComment, "comment-1", "The marker did not report its hover.");
      const preview = host.annotatePreview(tab.id, "comment-1", local);
      assert(preview, "The preview did not find the marker.");
      assert.equal(hoveredComment, "comment-1", "The preview cleared the hover.");
      contents.sendInputEvent({ type: "mouseMove", x: 300, y: 300 });
      for (let attempt = 0; attempt < 100 && hoveredComment !== null; attempt += 1)
        await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(hoveredComment, null, "The hover did not end.");
      host.closeAnnotatePreview(tab.id);
      stopPreviewHover();
      recordCases("annotate-local-preview-keeps-hover");

      const markerPress = new Promise<string | null>((resolve) => {
        const stop = host.onAnnotateChanged((tabId, _pins, pinId) => {
          if (tabId !== tab.id || pinId === null) return;
          stop();
          resolve(pinId);
        });
      });
      await press(50, 25);
      const pressedComment = await Promise.race([
        markerPress,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_000)),
      ]);
      assert.equal(pressedComment, "comment-1", "A marker press did not report the comment.");
      assert.equal(stateNow().pins.length, 0, "A marker press added an unsaved pin.");
      assert(
        stateNow().comments.some((comment) => comment.id === "comment-1"),
        "A marker press lost the comment on the page.",
      );
      recordCases("annotate-local-marker-press-reports-comment");

      const tipPress = new Promise<string | null>((resolve) => {
        const stop = host.onAnnotateChanged((tabId, _pins, pinId) => {
          if (tabId !== tab.id || pinId === null) return;
          stop();
          resolve(pinId);
        });
      });
      await press(54, 21);
      const focusedComment = await Promise.race([
        tipPress,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_000)),
      ]);
      assert.equal(focusedComment, "comment-1", "A press at the saved marker tip did not report the comment.");
      assert.equal(stateNow().pins.length, 0, "A press at the saved marker tip added an unsaved pin.");
      recordCases("annotate-saved-marker-tip-press-opens-comment");

      savedMarkers.set(pagePath, [{ id: "comment-1", x: 50, y: 25, label: "1" }]);
      host.refreshAnnotateMarkers("fixture-agent", pagePath);
      assert.equal((await waitMarkers(1))?.labels, "1", "A resolved comment kept its marker.");
      recordCases("annotate-local-resolved-marker-not-drawn");

      const anchorPage = `${origin}/annotate`;
      savedMarkers.set(anchorPage, [
        {
          id: "comment-anchor",
          x: 110,
          y: 425,
          label: "1",
          anchor: JSON.stringify({ selector: "body > button:nth-of-type(2)", fx: 0.5, fy: 0.5 }),
        },
      ]);
      host.refreshAnnotateMarkers("fixture-agent", anchorPage);
      let anchoredCenter: { x: number; y: number } | undefined;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        anchoredCenter = (await markers())?.tips[0];
        if (anchoredCenter && Math.abs(anchoredCenter.x - 110) <= 2 && Math.abs(anchoredCenter.y - 425) <= 2) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert(
        anchoredCenter && Math.abs(anchoredCenter.x - 110) <= 2 && Math.abs(anchoredCenter.y - 425) <= 2,
        "The anchor did not put the marker on the element.",
      );
      let flickered = false;
      for (let attempt = 0; attempt < 8; attempt += 1) {
        host.refreshAnnotateMarkers("fixture-agent", anchorPage);
        const read = await markers();
        if (read?.tips.length !== 1) flickered = true;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert(!flickered, "A marker refresh made the marker flicker.");
      recordCases("annotate-local-marker-refresh-keeps-live");
      await page('document.getElementById("long").style.top = "500px"');
      let movedCenter = anchoredCenter;
      for (let attempt = 0; attempt < 200; attempt += 1) {
        const read = await waitMarkers(1);
        movedCenter = read?.tips[0] ?? movedCenter;
        if (movedCenter && Math.abs(movedCenter.y - 515) <= 3) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert(movedCenter && Math.abs(movedCenter.y - 515) <= 3, "The marker did not follow the layout change.");
      recordCases("annotate-local-anchor-follows-layout");

      savedMarkers.set(pagePath, [
        {
          id: "comment-missing",
          x: 50,
          y: 25,
          label: "1",
          anchor: JSON.stringify({ selector: "#missing", fx: 0.5, fy: 0.5 }),
        },
      ]);
      host.refreshAnnotateMarkers("fixture-agent", pagePath);
      assert(await waitMarkers(0), "A missing anchor drew a marker.");
      assert.equal(pinsNow().length, 0, "A missing anchor stayed in the pins.");
      assert.equal(host.annotatePoint(tab.id, "comment-missing", local), null, "A missing comment had a point.");
      assert.equal(host.annotateCard(tab.id, "comment-missing", local), null, "A missing comment opened a card.");
      recordCases("annotate-local-missing-anchor-no-marker", "annotate-local-missing-comment-floating");

      savedMarkers.set(pagePath, [
        {
          id: "comment-evil",
          x: 50,
          y: 25,
          label: "1",
          anchor: JSON.stringify({
            selector: 'body > button") || (globalThis.__evil = 1) || document.querySelector("body',
            fx: 0.5,
            fy: 0.5,
          }),
        },
      ]);
      host.refreshAnnotateMarkers("fixture-agent", pagePath);
      assert(await waitMarkers(0), "An evil anchor drew a marker.");
      assert.equal(await page("globalThis.__evil"), undefined, "An evil anchor ran code.");
      recordCases("annotate-local-evil-anchor-safe");

      savedMarkers.set(pagePath, [{ id: "comment-scroll", x: 50, y: 1200, label: "1" }]);
      host.refreshAnnotateMarkers("fixture-agent", pagePath);
      host.scrollToComment(tab.id, "comment-scroll");
      let scrolled = false;
      for (let attempt = 0; attempt < 200 && !scrolled; attempt += 1) {
        scrolled = Number(await page("window.scrollY")) > 0;
        if (!scrolled) await turn();
      }
      assert(scrolled, "Scroll to the comment did not move the page.");
      recordCases("annotate-local-scroll-to-comment");

      await runCauseEffect(host.stopAnnotate(tab.id, local, false));
      assert(await waitMarkers(0), "The stopped mode kept its markers.");
      recordCases("annotate-local-mode-off-no-markers");

      const cartPage = `${origin}/annotate/cart`;
      savedMarkers.set(cartPage, [{ id: "comment-cart", x: 60, y: 30, label: "1" }]);
      await runCauseEffect(host.startAnnotate(tab.id, local));
      await runCauseEffect(host.loadUrl(tab.id, cartPage));
      assert.equal((await waitMarkers(1))?.labels, "1", "A navigation did not load the markers of the new page.");
      recordCases("annotate-local-navigation-loads-markers");
      const ended = new Promise<string | null>((resolve) => {
        const stop = host.onAnnotateEnded((endedTabId) => {
          stop();
          resolve(endedTabId);
        });
      });
      host.releaseUserControl(tab.id);
      const endedTabId = await Promise.race([
        ended,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2_000)),
      ]);
      assert.equal(endedTabId, tab.id, "The end of the session did not report its tab.");
      recordCases("annotate-local-ended-event");
    }

    {
      const { tab, contents } = await open();
      const member = { kind: "member" as const, memberId: "remote-member", sessionId: "remote-session" };
      await runCauseEffect(host.activate(tab.id));
      await runCauseEffect(host.setVisible({ visible: true, bounds: { x: 0, y: 0, width: 800, height: 600 } }));
      await runCauseEffect(host.loadUrl(tab.id, `${origin}/page-remote`));
      await runCauseEffect(host.startAnnotate(tab.id, member));
      const changes: string[] = [];
      const otherEvents: string[] = [];
      const stop = host.onAnnotateChanged((tabId) => {
        if (tabId === tab.id) changes.push(tabId);
      });
      const stopPaused = host.onAnnotatePaused((tabId) => {
        if (tabId === tab.id) otherEvents.push("paused");
      });
      const stopEnded = host.onAnnotateEnded((tabId) => {
        if (tabId === tab.id) otherEvents.push("ended");
      });
      const stopHover = host.onAnnotateHover((hover) => {
        if (hover.tabId === tab.id) otherEvents.push("hover");
      });
      const stopList = host.onAnnotateListClosed((tabId) => {
        if (tabId === tab.id) otherEvents.push("list");
      });
      contents.sendInputEvent({ type: "mouseMove", x: 50, y: 25 });
      contents.sendInputEvent({ type: "mouseDown", x: 50, y: 25, button: "left", clickCount: 1 });
      contents.sendInputEvent({ type: "mouseUp", x: 50, y: 25, button: "left", clickCount: 1 });
      for (let attempt = 0; attempt < 200 && host.annotatePins(tab.id, member).length === 0; attempt += 1) await turn();
      assert.equal(host.annotatePins(tab.id, member).length, 1, "The remote session did not add a pin.");
      assert.equal(changes.length, 0, "A remote holder emitted a change event.");
      const remoteState = await runCauseEffect(host.pageCommentState(tab.id, member));
      assert.equal(remoteState.active, true, "The remote session was not active.");
      assert.equal(remoteState.paused, false, "The remote session started paused.");
      assert.deepEqual(remoteState.pin, host.annotatePins(tab.id, member)[0], "The state lost the remote pin.");
      assert.equal(remoteState.comments.length, 0, "The remote session invented saved markers.");
      assert.equal(remoteState.page, `${origin}/page-remote`, "The remote state lost the page.");
      recordCases("annotate-remote-state-one-pin");
      host.markPageCommentsSeen(tab.id, member, []);
      recordCases("annotate-remote-seen");
      assert.equal(await runCauseEffect(host.hoverPageComment(tab.id, member, null, null)), null);
      host.closeAnnotateList(tab.id);
      const firstCapture = await runCauseEffect(host.captureAnnotate(tab.id, member));
      const secondCapture = await runCauseEffect(host.captureAnnotate(tab.id, member));
      assert(firstCapture?.startsWith("data:image/png;base64,"), "The remote capture gave no PNG.");
      assert.equal(secondCapture, null, "A second capture in the same second was not refused.");
      recordCases("annotate-remote-hover-leave", "annotate-remote-capture-rate");
      contents.sendInputEvent({ type: "mouseMove", x: 50, y: 75 });
      await new Promise((resolve) => setTimeout(resolve, 150));
      const remoteOutline = z.object({ outlines: z.number() }).parse(
        await (async () => {
          const owned = !contents.debugger.isAttached();
          try {
            if (owned) contents.debugger.attach("1.3");
            const tree = z
              .object({ frameTree: z.object({ frame: z.object({ id: z.string() }) }) })
              .parse(await contents.debugger.sendCommand("Page.getFrameTree"));
            const world = z.object({ executionContextId: z.number() }).parse(
              await contents.debugger.sendCommand("Page.createIsolatedWorld", {
                frameId: tree.frameTree.frame.id,
                worldName: "openbot-browser-automation",
                grantUniveralAccess: false,
              }),
            );
            const read = z.object({ result: z.object({ value: z.unknown() }) }).parse(
              await contents.debugger.sendCommand("Runtime.evaluate", {
                expression: `(() => {
                  const marker = globalThis.__openbotAnnotateMarkers;
                  if (!marker || !marker.root) return { outlines: 0 };
                  return { outlines: Array.from(marker.root.children).filter((item) => !item.textContent).length };
                })()`,
                contextId: world.executionContextId,
                returnByValue: true,
              }),
            );
            return z.object({ outlines: z.number() }).parse(read.result.value);
          } finally {
            if (owned && contents.debugger.isAttached()) contents.debugger.detach();
          }
        })(),
      );
      assert.equal(remoteOutline.outlines, 0, "A remote holder got an outline.");
      stop();
      stopPaused();
      stopHover();
      stopList();
      await runCauseEffect(host.stopAnnotate(tab.id, member, false));
      stopEnded();
      assert.deepEqual(otherEvents, [], "A remote holder emitted a local pause, end, hover or list event.");
      recordCases("annotate-remote-holder-emits-no-change", "annotate-remote-holder-no-outline");
    }

    const report = {
      status: "passed",
      runId,
      sourceSha: argument("source-sha"),
      harnessRuntime: argument("harness-runtime"),
      bunVersion: argument("bun-version"),
      electron: process.versions.electron,
      cases,
      scope:
        "Owned hidden native process, temporary profile, and a loopback page. BrowserHost with the tool router's composition, the history state and Stop, the capture of a held tab for learning from browsing, the recording of a shown task, the comments that a person pins on a page, and the remote event merge. No provider calls, no Team API transport, no secret request.",
    };
    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  } catch (error) {
    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(
      reportPath,
      `${JSON.stringify({ status: "failed", runId, sourceSha: argument("source-sha"), phase: currentPhase, cases, reason: redactText(String(error)) }, null, 2)}\n`,
    );
    process.exitCode = 1;
  } finally {
    phase("native-cleanup");
    if (browser) await runCauseEffect(browser.destroy());
    if (window && !window.isDestroyed()) window.destroy();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    app.exit(Number(process.exitCode ?? 0));
  }
}

function phase(name: string): void {
  currentPhase = name;
  process.stdout.write(`${JSON.stringify({ runId, phase: name, status: "running" })}\n`);
}

function recordCases(...names: string[]): void {
  for (const name of names) {
    cases.push(name);
    process.stdout.write(`${JSON.stringify({ runId, case: name, status: "passed" })}\n`);
  }
}

function controlStarted(host: BrowserHost, callId: string): Promise<void> {
  return new Promise((resolve) => {
    const unsubscribe = host.onControlChanged((state) => {
      if (!state.sessions.some((session) => session.callId === callId && session.phase === "acting")) return;
      unsubscribe();
      resolve();
    });
  });
}
