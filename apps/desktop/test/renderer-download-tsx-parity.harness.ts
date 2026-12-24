import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import * as TanStackRouter from "@tanstack/react-router";
import * as esbuild from "esbuild";
import { Window } from "happy-dom";
import { createStore, Provider } from "jotai";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";

const root = process.cwd();
const base = "f28d553c";
let currentClock = 1700000000000;
class ParityDate extends Date {
  constructor(value?: string | number) {
    super(value === undefined ? currentClock : value);
  }
  static override now(): number {
    return currentClock;
  }
}

const parityDomShim = new Window({ url: "https://vidbee.local/" });
Object.assign(globalThis, {
  Event: parityDomShim.Event,
  KeyboardEvent: parityDomShim.KeyboardEvent,
  MouseEvent: parityDomShim.MouseEvent,
  Node: parityDomShim.Node,
  Element: parityDomShim.Element,
});

export const gitText = (relativePath: string): string =>
  execFileSync("git", ["show", `${base}:${relativePath}`], { cwd: root, encoding: "utf8" });

let gitTreeAtBase: Set<string> | null = null;

const gitTreePaths = (): Set<string> => {
  if (gitTreeAtBase === null) {
    const listing = execFileSync("git", ["ls-tree", "-r", "--name-only", base], {
      cwd: root,
      encoding: "utf8",
    });
    gitTreeAtBase = new Set(listing.split("\n").filter((line) => line.length > 0));
  }
  return gitTreeAtBase;
};

const repoRelativePath = (absolute: string): string =>
  absolute.replaceAll(path.sep, "/").startsWith(`${root}/`)
    ? absolute.replaceAll(path.sep, "/").slice(root.length + 1)
    : absolute.replaceAll(path.sep, "/");

/** Resolve a repo-relative module path to the git object at `f28d553c`, or throw. */
export const resolveGitObjectPath = (repoRelative: string): string => {
  const normalized = repoRelative.replaceAll(path.sep, "/");
  const tree = gitTreePaths();
  if (tree.has(normalized)) {
    return normalized;
  }
  const stem = normalized.replace(/\.(tsx|ts|js)$/, "");
  const candidates = [`${stem}.tsx`, `${stem}.ts`, `${stem}.js`, `${stem}/index.tsx`, `${stem}/index.ts`];
  for (const candidate of candidates) {
    if (tree.has(candidate)) {
      return candidate;
    }
  }
  throw new Error(`legacy git missing at ${base}: ${normalized} (tried ${candidates.join(", ")})`);
};

const vidbeePackageEntry = (packageName: string, subpath: string, era: "legacy" | "port"): string => {
  const pkgJsonRel = `packages/${packageName}/package.json`;
  const pkgJsonSource = era === "legacy" ? gitText(pkgJsonRel) : readFileSync(path.join(root, pkgJsonRel), "utf8");
  const pkg = JSON.parse(pkgJsonSource) as { exports?: Record<string, string> };
  const exportsMap = pkg.exports ?? {};
  const exportKey = subpath.length === 0 ? "." : `./${subpath}`;
  const mapped = exportsMap[exportKey];
  if (typeof mapped === "string") {
    return `packages/${packageName}/${mapped.replace(/^\.\//, "")}`;
  }
  const direct = `packages/${packageName}/src/${subpath}`;
  const tree = gitTreePaths();
  const directTs = `${direct}.ts`;
  if (era === "legacy" && (tree.has(directTs) || tree.has(`${direct}.tsx`))) {
    return tree.has(directTs) ? directTs : `${direct}.tsx`;
  }
  if (era === "port") {
    if (existsSync(path.join(root, `${direct}.ts`))) return `${direct}.ts`;
    if (existsSync(path.join(root, `${direct}.tsx`))) return `${direct}.tsx`;
  }
  return `${direct}.ts`;
};

const stripImportMetaGlob = (source: string): string =>
  source
    .replace(/import\.meta\.glob(?:<[^>]*>)?\([\s\S]*?\)/g, "({})")
    .replace(/import\.meta\.env\.DEV/g, "false")
    .replace(/import\.meta\.env\.PROD/g, "true")
    .replace(/import\.meta\.env\.MODE/g, '"production"');

export const readSource = (relativePath: string, era: "legacy" | "port"): string => {
  if (era === "legacy") {
    const gitObject = resolveGitObjectPath(relativePath);
    return gitText(gitObject);
  }
  const absolute = path.join(root, relativePath);
  if (!existsSync(absolute)) {
    throw new Error(`port tree missing file: ${relativePath}`);
  }
  return readFileSync(absolute, "utf8");
};

const uiStubNames = [
  "Popover",
  "PopoverTrigger",
  "PopoverContent",
  "PopoverAnchor",
  "Button",
  "Card",
  "CardContent",
  "CardDescription",
  "CardFooter",
  "CardHeader",
  "CardTitle",
  "Checkbox",
  "DialogTrigger",
  "Dialog",
  "DialogContent",
  "DialogHeader",
  "DialogTitle",
  "DialogDescription",
  "DialogFooter",
  "Sheet",
  "SheetContent",
  "SheetDescription",
  "SheetHeader",
  "SheetTitle",
  "SheetTrigger",
  "SheetClose",
  "SheetFooter",
  "DropdownMenu",
  "DropdownMenuTrigger",
  "DropdownMenuContent",
  "DropdownMenuItem",
  "DropdownMenuSeparator",
  "DropdownMenuRadioGroup",
  "DropdownMenuRadioItem",
  "DropdownMenuCheckboxItem",
  "Input",
  "Badge",
  "Select",
  "SelectTrigger",
  "SelectContent",
  "SelectItem",
  "SelectValue",
  "Tooltip",
  "TooltipTrigger",
  "TooltipContent",
  "ScrollArea",
  "ScrollBar",
  "ContextMenu",
  "ContextMenuTrigger",
  "ContextMenuContent",
  "ContextMenuItem",
  "ContextMenuSub",
  "ContextMenuSubTrigger",
  "ContextMenuSubContent",
  "ContextMenuCheckboxItem",
  "ContextMenuRadioItem",
  "ContextMenuRadioGroup",
  "TooltipProvider",
  "ContextMenuLabel",
  "ContextMenuSeparator",
  "Item",
  "ItemContent",
  "ItemTitle",
  "ItemDescription",
  "ItemActions",
  "ItemGroup",
  "ItemSeparator",
  "Label",
  "Switch",
  "Tabs",
  "TabsList",
  "TabsTrigger",
  "TabsContent",
  "Accordion",
  "AccordionItem",
  "AccordionTrigger",
  "AccordionContent",
  "Alert",
  "AlertTitle",
  "AlertDescription",
  "Separator",
  "Textarea",
  "FeedbackLinkButtons",
  "AlertCircle",
  "DownloadEmptyState",
  "DownloadFilterBar",
  "DownloadQueueStatus",
  "DownloadSelectionToolbar",
  "TimeRangeOptions",
  "RadioGroup",
  "RadioGroupItem",
  "TabItem",
  "TabsList",
  "DownloadPlatformIcon",
  "DownloadRecordContextMenuItems",
  "Progress",
  "ListMarqueeBox",
  "default",
];
const stubUiProxy = `const React=require("react");
const Choice=React.createContext(null);
const DialogOpen=React.createContext(true);
const pass=(tag)=>(props)=>{
 const {children,onClick,onValueChange,onCheckedChange,onToggle,onChange,value,checked,label,...rest}=props||{};
 const choice=React.useContext(Choice);
 const dialogOpen=React.useContext(DialogOpen);
 if(tag==="Select"||tag==="Tabs"||tag==="RadioGroup")
   return React.createElement(Choice.Provider,{value:{value,onValueChange}},React.createElement("div",{"data-ui-stub":tag},children));
 if(tag==="ScrollArea"){const {viewportRef,viewportProps,...outer}=rest;return React.createElement("div",{"data-ui-stub":tag,...outer},React.createElement("div",{...viewportProps,ref:viewportRef,"data-radix-scroll-area-viewport":""},children));}
 if(tag==="Dialog") return React.createElement(DialogOpen.Provider,{value:props.open!==false},React.createElement("div",{"data-ui-stub":tag},children));
 if(tag==="DialogContent" && !dialogOpen)return null;
 const attrs={"data-ui-stub":tag,...rest};
 if(tag==="Input"||tag==="Textarea") return React.createElement(tag==="Input"?"input":"textarea",{...attrs,value,onChange,onInput:onChange});
 if(tag==="Checkbox"||tag==="Switch") return React.createElement("button",{...attrs,type:"button",role:"checkbox","aria-checked":checked,onClick:(e)=>{onCheckedChange?.(!checked);onToggle?.();onClick?.(e);}},children);
 if(tag==="SelectItem"||tag==="TabItem"||tag==="TabsTrigger"||tag==="RadioGroupItem")
   return React.createElement("button",{...attrs,type:"button","data-value":value,onClick:(e)=>{choice?.onValueChange?.(value);onClick?.(e);}},children??label);
 return React.createElement(tag==="Button"?"button":"div",{...attrs,...(tag==="Button"?{type:"button"}:{}),onClick},children);
};
const exportsObject={};
for (const name of ${JSON.stringify(uiStubNames)}) exportsObject[name]=pass(name);
module.exports=exportsObject;`;

const seededAtoms = `const {atom}=require("jotai");
const seed=globalThis.__downloadParitySeed;
const receipt=(name,value)=>globalThis.__downloadParity.trace.push(["store-write",name,value]);
const seeded=(name,value)=>{const backing=atom(value);return atom(g=>g(backing),(g,s,input)=>{const next=typeof input==="function"?input(g(backing)):input;receipt(name,next);s(backing,next);});};
const action=(name,notify)=>{const written=atom(null);return atom(g=>g(written),(_g,s,value)=>{receipt(name,value);s(written,value);notify?.(value);});};
`;

const stubModules: Record<string, string> = {
  "@vidbee/ui/components/ui/remote-image": `const React=require("react");
exports.RemoteImage=(props)=>{
 const probe=globalThis.__downloadParity.seed.imageProbe;
 globalThis.__downloadParity.trace.push(["image-props",props.src,props.alt,props.localUrlPrefixes]);
 const prior=React.useRef(props.cacheResolver);
 if(probe) globalThis.__downloadParity.trace.push(["resolver-stable",prior.current===props.cacheResolver]);
 prior.current=props.cacheResolver;
 const [src,setSrc]=React.useState(props.src);
 React.useEffect(()=>{
  if(!probe)return;
  let active=true;
  props.cacheResolver(props.src).then(value=>{globalThis.__downloadParity.trace.push(["image-result",active,value]);if(active)setSrc(value);});
  return ()=>{active=false;};
 },[props.cacheResolver,props.src]);
 return React.createElement("img",{"data-remote-image":src||"",className:props.className||"",alt:props.alt||"",onLoad:props.onLoad,onError:props.onError});
};
exports.RemoteImageProvider=({children,localUrlPrefixes})=>{globalThis.__downloadParity.trace.push(["image-provider",localUrlPrefixes]);return children;};`,
  "react-i18next": `const t=(key,opts)=>opts===undefined?key:\`\${key}:\${JSON.stringify(opts)}\`; exports.useTranslation=()=>({t,i18n:{language:"en"}});
exports.Trans=({children})=>children;`,
  sonner: `exports.toast={success:(msg)=>{globalThis.__downloadParity.trace.push(["toast-success",msg]);},error:(msg)=>{globalThis.__downloadParity.trace.push(["toast-error",msg]);},info:(msg)=>{globalThis.__downloadParity.trace.push(["toast-info",msg]);}};`,
  "lucide-react": `const React=require("react");
const Icon=(name)=>(props)=>React.createElement("span",{"data-lucide":name,...(props||{})});
const names=["AlertCircle", "AlertTriangle", "AlignLeft", "Archive", "ArrowDown", "ArrowDownIcon", "ArrowLeft", "ArrowRight", "ArrowRightLeft", "ArrowUp", "AudioLines", "Bell", "BookOpen", "Brain", "Calendar", "Camera", "Captions", "CaptionsOff", "Check", "CheckIcon", "ChevronDown", "ChevronDownIcon", "ChevronLeft", "ChevronRight", "ChevronRightIcon", "ChevronUp", "ChevronsUpDown", "Circle", "CircleAlert", "CircleIcon", "CirclePlus", "ClipboardList", "Clock", "Cookie", "Copy", "CopyPlus", "CornerDownLeft", "CornerDownRight", "Dot", "Download", "Edit", "Ellipsis", "EllipsisVertical", "ExternalLink", "Eye", "Facebook", "File", "FileAudio", "FileOutput", "FilePenLine", "FileText", "FileVideo", "Film", "Flame", "Folder", "FolderOpen", "Github", "Globe", "GripVertical", "GripVerticalIcon", "Heart", "History", "Home", "Hourglass", "Image", "ImageIcon", "Images", "Inbox", "Info", "Instagram", "KeyRound", "Languages", "Layers", "LayoutDashboard", "LayoutGrid", "Lightbulb", "Link", "List", "ListChecks", "ListFilter", "ListMusic", "ListPlus", "ListVideo", "Loader", "Loader2", "LoaderCircle", "Lock", "LockKeyhole", "Mail", "Maximize2", "Menu", "MessageCircle", "MessageSquare", "Mic", "Minimize2", "Minus", "MinusIcon", "Monitor", "Moon", "MoreHorizontal", "MoreVertical", "Music", "NotebookPen", "NotebookText", "Paintbrush", "Palette", "PanelLeft", "PanelRight", "PanelRightClose", "PanelRightOpen", "Pause", "Pencil", "Pipette", "Play", "Plus", "PlusIcon", "Power", "Puzzle", "RectangleHorizontal", "RefreshCw", "Rocket", "RotateCcw", "RotateCw", "Rss", "Scaling", "Scissors", "Search", "Settings", "Settings2", "Share2", "Shield", "SkipForward", "SlidersHorizontal", "Sparkles", "Square", "SquareLibrary", "SquarePen", "Star", "Sun", "Terminal", "TextSearch", "ThumbsDown", "Trash2", "Twitter", "Upload", "User", "UserRound", "Users", "UsersRound", "Video", "Volume1", "Volume2", "VolumeX", "Wrench", "X", "XIcon"];
const out={};
for (const n of names) out[n]=Icon(n);
module.exports=new Proxy(out,{get:(target,key)=>Reflect.get(target,key)??Icon(String(key))});`,
  icon: `module.exports=()=>null;`,
  i18next: `const api={use:()=>api,init:()=>Promise.resolve(),t:(key)=>key,on:()=>api,off:()=>api,dir:()=>"ltr",language:"en"};
api.default=api;
module.exports=api;
module.exports.default=api;`,
  "renderer-i18n": `const api={on:()=>api,off:()=>api,use:()=>api,init:()=>Promise.resolve(),t:(k)=>k,language:"en"}; module.exports={default:api}; module.exports.default=api;`,
  "@renderer/lib/ipc": `exports.ipcEvents={on:(channel)=>{globalThis.__downloadParity.trace.push(["ipc-on",channel]);return ()=>globalThis.__downloadParity.trace.push(["ipc-off",channel]);},removeListener:(channel)=>globalThis.__downloadParity.trace.push(["ipc-off",channel]),send:(channel,...args)=>globalThis.__downloadParity.trace.push(["ipc-send",channel,...args])}; exports.ipcServices={
history:{getHistoryItems:()=>Promise.resolve([]),removeHistoryItems:(ids)=>{globalThis.__downloadParity.trace.push(["ipc-remove",ids]); return Promise.resolve();},removeHistoryByPlaylistId:()=>Promise.resolve(),deleteHistoryFiles:()=>Promise.resolve()},
download:{listSocialProfiles:()=>Promise.resolve([]),listOnlyFansProfiles:()=>Promise.resolve([]),retryDownload:(id)=>{globalThis.__downloadParity.trace.push(["ipc-retry",id]); return Promise.resolve(true);}},
thumbnail:{getThumbnailPath:(url)=>{globalThis.__downloadParity.trace.push(["thumbnail",url]); if(globalThis.__downloadParity.seed.imageProbe)return new Promise(resolve=>globalThis.__downloadParity.seed.pendingThumbnails.push(resolve));return Promise.resolve("/cache");}},
ai:{createAgentThread:(args)=>{globalThis.__downloadParity.trace.push(["create-thread",args]); return Promise.resolve({id:"thread-1"});},
sendAgentMessage:(args)=>{globalThis.__downloadParity.trace.push(["send-message",args]); return Promise.resolve();}},
filesystem:{openPath:(p)=>{globalThis.__downloadParity.trace.push(["open-path",p]); return Promise.resolve("");}},
settings:{openCookiesPane:()=>{globalThis.__downloadParity.trace.push(["open-cookies"]); return Promise.resolve();}},
browserCookies:{inspectCookieHealth:(input)=>{globalThis.__downloadParity.trace.push(["cookie-health",input]); return Promise.resolve({status:"ok",source:"file",sites:[]});},writeCookiesFile:()=>Promise.resolve(true),getExtensionConnection:()=>Promise.resolve({connected:false,sites:[],sources:[]}),setExtensionSourceOrder:(order)=>{globalThis.__downloadParity.trace.push(["extension-order",order]); return Promise.resolve({connected:false,sites:[],sources:[{id:"b",browser:"firefox",variant:"default",legacy:false,connected:false,sites:[]},{id:"a",browser:"chromium",variant:"default",legacy:false,connected:false,sites:[]}]});},removeExtensionSource:(id)=>{globalThis.__downloadParity.trace.push(["extension-remove",id]); return Promise.resolve({connected:false,sites:[],sources:[]});},getBrowserProfilePath:(browser)=>{globalThis.__downloadParity.trace.push(["profile-path",browser]);return Promise.resolve("/tmp/cookies");},getBrowserProfiles:()=>Promise.resolve([]),listInstalledBrowsers:()=>Promise.resolve(["chromium"]),validateBrowserProfilePath:()=>Promise.resolve({valid:true})},
fs:{deleteFile:()=>Promise.resolve(true),openExternal:()=>Promise.resolve(),openMacFilesAndFoldersSettings:()=>{globalThis.__downloadParity.trace.push(["open-files-settings"]); return Promise.resolve(true);},openFile:()=>Promise.resolve(true),openPath:(p)=>{globalThis.__downloadParity.trace.push(["open-path",p]); return Promise.resolve("");}},
};
for(const [service,methods] of Object.entries(exports.ipcServices)){
 for(const [method,invoke] of Object.entries(methods)){
  methods[method]=(...args)=>{globalThis.__downloadParity.trace.push(["ipc-call",service,method,args]);if(globalThis.__downloadParity.seed.failures?.includes(service+"."+method))return Promise.reject(new Error(service+"."+method+" sentinel"));if(Object.hasOwn(globalThis.__downloadParity.seed.results??{},service+"."+method))return Promise.resolve(globalThis.__downloadParity.seed.results[service+"."+method]);return invoke(...args);};
 }
}
// A RemoteImage outside the visible provider reads the raw positional thumbnail port that
// lib/ipc captures from the decorator proxy. It is the same thumbnail.getThumbnailPath IPC
// that the git-base RemoteImage invoked, so it shares the instrumented method and its pending seed.
exports.visibleLegacyPorts=()=>({hiddenThumbnail:(...args)=>exports.ipcServices.thumbnail.getThumbnailPath(...args)});
`,
  "@renderer/lib/foundation": `exports.logger={error:(...args)=>globalThis.__downloadParity.trace.push(["log-error",...args]),warn:(...args)=>globalThis.__downloadParity.trace.push(["log-warn",...args]),info:()=>{},debug:()=>{}}; exports.foundationClients={
app:{getPlatform:()=>Promise.resolve("linux"),getVersion:()=>Promise.resolve("0.0.0"),getOsVersion:()=>Promise.resolve(""),getDownloaderStatus:()=>Promise.resolve({ready:true}),getYtDlpKernelStatus:()=>Promise.resolve({ready:true}),retryYtDlpKernelPreparation:()=>Promise.resolve(),quit:()=>Promise.resolve(),showMessageBox:()=>Promise.resolve({response:0}),getSiteIcon:()=>Promise.resolve("")},
window:{openUrl:(url)=>{globalThis.__downloadParity.trace.push(["open-url",url]);},minimize:()=>Promise.resolve(),maximize:()=>Promise.resolve(),close:()=>Promise.resolve(),isMaximized:()=>Promise.resolve(false),setAlwaysOnTop:()=>Promise.resolve()},
settings:{getAll:()=>Promise.resolve({}),get:()=>Promise.resolve(""),set:()=>Promise.resolve(),setAll:()=>Promise.resolve(),reset:()=>Promise.resolve(),shouldPromptWhatsNew:()=>Promise.resolve(false),markWhatsNewSeen:()=>Promise.resolve()}};
exports.loadFoundationAppInfo=()=>Promise.resolve({appVersion:"0.0.0",osVersion:""});
exports.foundationEffects=()=>({settings:{},app:{},window:{}});
exports.runFoundationEffect=async(_effect,recover)=>{if(recover){return recover(new Error("parity-foundation-recover"));}return undefined;};
exports.isFoundationDeparture=()=>false;`,
  "@renderer/components/settings/ai-provider-icon": `const React=require("react");
const make=(tag)=>(props)=>React.createElement("span",{"data-ai-icon":tag,...(props||{})});
exports.aiModelIconComponent=()=>make("model");
exports.aiProviderIconComponent=()=>make("provider");
exports.AiProviderIcon=make("provider");`,
  "next-themes": `exports.useTheme=()=>({theme:"light"});`,
  streamdown: `const React=require("react");
exports.defaultRemarkPlugins=[];
exports.Streamdown=({children,components={},remarkPlugins=[],plugins={}})=>{
 globalThis.__downloadParity.trace.push(["streamdown",children,remarkPlugins.map(p=>p.name),Object.keys(plugins)]);
 const text=String(children??"");
 const parts=[];let cursor=0;
 const pattern=/(!?)\\[([^\\]]*)\\]\\(([^)]+)\\)/g;
 for(const match of text.matchAll(pattern)){
  parts.push(text.slice(cursor,match.index));
  const image=match[1]==="!";
  parts.push(React.createElement(image?(components.img??"img"):(components.a??"a"),image?{key:match.index,src:match[3],alt:match[2]}:{key:match.index,href:match[3]},image?undefined:match[2]));
  cursor=match.index+match[0].length;
 }
 parts.push(text.slice(cursor));
 return React.createElement("div",{"data-streamdown":"boundary"},...parts);
};`,
  "@vidbee/ui/components/ui/sheet": stubUiProxy,
  "@vidbee/ui/proxy": stubUiProxy,
  "parity-downloads":
    seededAtoms +
    `
module.exports={
 downloadRecordsAtom:seeded("downloadRecords",seed.recordMap),
 downloadsArrayAtom:seeded("downloadsArray",seed.records),
 historyDownloadsArrayAtom:seeded("historyDownloadsArray",seed.historyRecords),
 activeDownloadsArrayAtom:seeded("activeDownloadsArray",seed.activeRecords),
 downloadStatsAtom:seeded("downloadStats",seed.downloadStats),
 historyStatsAtom:seeded("historyStats",seed.historyStats),
 recordsRevisionAtom:seeded("recordsRevision",0),
 addDownloadAtom:action("addDownload",value=>globalThis.__downloadParity.onAddDownload?.(value)),removeDownloadAtom:action("removeDownload"),
 replaceHistoryRecordsAtom:action("replaceHistoryRecords"),clearHistoryRecordsAtom:action("clearHistoryRecords"),
 clearHistoryRecordsByStatusAtom:action("clearHistoryRecordsByStatus"),removeHistoryRecordsAtom:action("removeHistoryRecords"),
 downloadLivePatchesAtom:seeded("downloadLivePatches",seed.livePatches),
 ledgerIfBridged:()=>undefined,bindDownloadLedger:()=>undefined,onLedgerBind:()=>undefined,publishLedgerWrite:()=>undefined
};`,
  "parity-store":
    seededAtoms +
    `
const settingsAtom=seeded("settings",seed.settings);
module.exports={
 settingsAtom,settingsLoadedAtom:seeded("settingsLoaded",true),
 saveSettingAtom:atom(null,(g,s,input)=>{receipt("saveSetting",input);s(settingsAtom,{...g(settingsAtom),[input.key]:input.value});}),
 saveAllSettingsAtom:action("saveAllSettings"),loadSettingsAtom:action("loadSettings"),
 enableDownloadNotificationsAtom:seeded("enableDownloadNotifications",true),
 cookieSetupRequestAtom:seeded("cookieSetupRequest",seed.cookieSetupRequest??null),
 cookieSetupAutoPromptedAtom:seeded("cookieSetupAutoPrompted",false),
 extensionConnectionAtom:seeded("extensionConnection",null)
};`,
  "parity-transcripts":
    seededAtoms +
    `module.exports={transcriptMapAtom:seeded("transcriptMap",seed.transcripts),loadTranscriptMapAtom:action("loadTranscriptMap")};`,
  "parity-live-patch": `${seededAtoms}
const patches=seeded("downloadLivePatches",seed.livePatches);
globalThis.__downloadParity.setLivePatches=input=>globalThis.__downloadParity.store.set(patches,input);
module.exports={downloadLivePatchesAtom:patches};`,
  "@vidbee/ui/components/ui/list-marquee-box": stubUiProxy,
  "parity-agent-tasks": `${seededAtoms}
module.exports={
 agentTaskMapAtom:seeded("agentTaskMap",{}),
 agentTasksByDownloadAtom:seeded("agentTasksByDownload",{}),
 agentApprovalPendingAtom:seeded("agentApprovalPending",false),
 agentTaskAiSnapshotAtom:seeded("agentTaskAiSnapshot",null)
};`,
};

export type ParitySandbox = {
  readonly trace: unknown[];
  readonly seed: Record<string, unknown>;
  onAddDownload?: (record: unknown) => void;
  store?: ReturnType<typeof createStore>;
  setLivePatches?: (patches: ReadonlyMap<string, unknown>) => void;
};

export const createParitySandbox = (seed?: Record<string, unknown>): ParitySandbox => ({
  trace: [],
  seed: {
    records: defaultRecords,
    recordMap: new Map([
      ["history:h1", defaultRecords[0]],
      ["active:q1", defaultRecords[1]],
      ["history:h2", defaultRecords[2]],
    ]),
    historyRecords: [defaultRecords[0], defaultRecords[2]],
    activeRecords: [defaultRecords[1]],
    downloadStats: { total: 3, active: 1, completed: 1, error: 1, cancelled: 0 },
    historyStats: { total: 2, completed: 1, error: 1, cancelled: 0 },
    livePatches: new Map(),
    transcripts: {},
    settings: { browserForCookies: "chromium:Default", cookiesPath: "/tmp/cookies" },
    ...seed,
    pendingThumbnails: [],
  },
});

export const defaultRecords = [
  {
    id: "h1",
    entryType: "history",
    origin: "manual",
    url: "https://example.test/a",
    status: "completed",
    title: "A",
  },
  { id: "q1", entryType: "active", origin: "manual", url: "https://example.test/q", status: "pending", title: "Q" },
  { id: "h2", entryType: "history", origin: "agent", url: "https://example.test/b", status: "error", title: "B" },
];

export const bundleDownloadTsx = async (
  entry: string,
  era: "legacy" | "port",
  transform: (source: string, file: string) => string = (source) => source
): Promise<string> => {
  const diskModule = (relative: string): string => {
    const stem = relative.replace(/\.(tsx|ts|js)$/, "");
    for (const candidate of [
      relative,
      `${stem}.tsx`,
      `${stem}.ts`,
      `${stem}.js`,
      `${stem}.json`,
      `${stem}/index.tsx`,
      `${stem}/index.ts`,
    ]) {
      if (existsSync(path.join(root, candidate))) return path.join(root, candidate);
    }
    throw new Error(`missing port module ${relative}`);
  };
  const providers: Record<string, string> = {
    "react-i18next": "react-i18next",
    sonner: "sonner",
    "lucide-react": "lucide-react",
    i18next: "i18next",
    "next-themes": "next-themes",
    streamdown: "streamdown",
    "apps/desktop/src/renderer/src/lib/ipc": "@renderer/lib/ipc",
    "apps/desktop/src/renderer/src/lib/logger": "@renderer/lib/foundation",
    "apps/desktop/src/renderer/src/lib/foundation": "@renderer/lib/foundation",
    "apps/desktop/src/renderer/src/i18n": "renderer-i18n",
    "apps/desktop/src/renderer/src/store/settings": "parity-store",
    "apps/desktop/src/renderer/src/store/cookie-setup": "parity-store",
    "apps/desktop/src/renderer/src/store/downloads": "parity-downloads",
    "apps/desktop/src/renderer/src/store/download-ledger-bridge": "parity-downloads",
    "apps/desktop/src/renderer/src/store/download-live-patch": "parity-live-patch",
    "apps/desktop/src/renderer/src/store/transcripts": "parity-transcripts",
    "apps/desktop/src/renderer/src/store/agent-tasks": "parity-agent-tasks",
    "apps/desktop/src/renderer/src/components/settings/ai-provider-icon":
      "@renderer/components/settings/ai-provider-icon",
  };
  const primitives = [
    "popover",
    "button",
    "card",
    "checkbox",
    "dialog",
    "input",
    "label",
    "select",
    "tabs",
    "tooltip",
    "context-menu",
    "dropdown-menu",
    "radio-group",
    "separator",
    "badge",
    "progress",
    "switch",
    "scroll-area",
    "sheet",
    "accordion",
    "alert",
  ];
  const external = (id: string) =>
    [
      "react",
      "react/jsx-runtime",
      "react-dom/client",
      "jotai",
      "jotai/utils",
      "jotai/vanilla",
      "@tanstack/react-router",
    ].includes(id) ||
    id === "effect" ||
    id.startsWith("effect/");
  const built = await esbuild.build({
    absWorkingDir: root,
    stdin: {
      contents: stripImportMetaGlob(transform(readSource(entry, era), entry)),
      resolveDir: path.join(root, path.dirname(entry)),
      sourcefile: entry,
      loader: "tsx",
    },
    bundle: true,
    format: "cjs",
    platform: "node",
    write: false,
    logLevel: "silent",
    jsx: "automatic",
    define: { "import.meta.env.DEV": "false", "import.meta.env.PROD": "true", "import.meta.env.MODE": '"production"' },
    plugins: [
      {
        name: "download-tsx-parity",
        setup(build) {
          build.onResolve({ filter: /.*/ }, (args) => {
            const id = args.path;
            if (external(id)) return { path: id, external: true };
            if (id.startsWith("~")) return { path: "icon", namespace: "stub" };
            if (providers[id] !== undefined) return { path: providers[id], namespace: "stub" };
            if (stubModules[id] !== undefined) return { path: id, namespace: "stub" };
            let relative: string;
            if (id.startsWith("@renderer/")) relative = `apps/desktop/src/renderer/src/${id.slice(10)}`;
            else if (id.startsWith("@shared/")) relative = `apps/desktop/src/shared/${id.slice(8)}`;
            else if (id.startsWith("@vidbee/")) {
              const sub = id.slice(8);
              const slash = sub.indexOf("/");
              const pkg = slash < 0 ? sub : sub.slice(0, slash);
              const rest = slash < 0 ? "" : sub.slice(slash + 1);
              relative = vidbeePackageEntry(pkg, rest, era);
            } else if (id.startsWith(".") || path.isAbsolute(id)) {
              relative = repoRelativePath(path.resolve(args.resolveDir, id));
              if (relative.includes("node_modules/") || relative.startsWith("/")) return undefined;
            } else return undefined;
            relative = relative.replaceAll(path.sep, "/");
            const bare = relative.replace(/\.(tsx|ts|js)$/, "");
            if (providers[bare] !== undefined) return { path: providers[bare], namespace: "stub" };
            if (relative.startsWith("packages/ui/src/components/ui/") && primitives.includes(path.basename(bare)))
              return { path: "@vidbee/ui/proxy", namespace: "stub" };
            if (/\.png(?:\?inline)?$/.test(relative))
              return { path: relative.replace(/\?inline$/, ""), namespace: "asset" };
            return era === "legacy"
              ? { path: resolveGitObjectPath(relative), namespace: "git" }
              : { path: diskModule(relative) };
          });
          build.onLoad({ filter: /\.[cm]?[tj]sx?$/, namespace: "file" }, (args) => {
            if (args.path.includes("/node_modules/")) return undefined;
            return {
              contents: stripImportMetaGlob(transform(readFileSync(args.path, "utf8"), repoRelativePath(args.path))),
              loader: args.path.endsWith(".tsx") ? "tsx" : "ts",
            };
          });
          build.onLoad({ filter: /.*/, namespace: "stub" }, (args) => ({
            contents: stubModules[args.path] ?? stubUiProxy,
            loader: "js",
          }));
          build.onLoad({ filter: /.*/, namespace: "asset" }, (args) => {
            const data =
              era === "legacy"
                ? execFileSync("git", ["show", `${base}:${args.path}`], { cwd: root })
                : readFileSync(path.join(root, args.path));
            return {
              contents: `export default ${JSON.stringify(`data:image/png;base64,${data.toString("base64")}`)}`,
              loader: "js",
            };
          });
          build.onLoad({ filter: /\.[cm]?[tj]sx?$/, namespace: "file" }, (args) => {
            if (args.path.includes("/node_modules/")) return undefined;
            return {
              contents: stripImportMetaGlob(transform(readFileSync(args.path, "utf8"), repoRelativePath(args.path))),
              loader: args.path.endsWith(".tsx") ? "tsx" : "ts",
            };
          });
          build.onLoad({ filter: /.*/, namespace: "git" }, (args) => ({
            contents: stripImportMetaGlob(transform(gitText(args.path), args.path)),
            loader: args.path.endsWith(".json") ? "json" : args.path.endsWith(".tsx") ? "tsx" : "ts",
            resolveDir: path.dirname(path.join(root, args.path)),
          }));
        },
      },
    ],
  });
  const output = built.outputFiles[0]?.text;
  if (output === undefined) throw new Error(`empty bundle ${entry}`);
  return output;
};

const vmDom = (width = 1200, height = 800): Window => {
  const dom = new Window({ url: "https://vidbee.local/" });
  Object.defineProperties(dom.HTMLElement.prototype, {
    offsetHeight: { get: () => height },
    offsetWidth: { get: () => width },
    clientHeight: { get: () => height },
    clientWidth: { get: () => width },
  });
  dom.HTMLElement.prototype.getBoundingClientRect = () => new dom.DOMRect(0, 0, width, height);
  Object.assign(dom.window, {
    IS_REACT_ACT_ENVIRONMENT: true,
    electron: { ipcRenderer: { invoke: async () => undefined, on: () => undefined, removeListener: () => undefined } },
    api: { on: () => undefined, removeListener: () => undefined, send: () => undefined, getPathForFile: () => null },
  });
  return dom;
};
export type MountResult = { markup: string; trace: unknown[] };
const loadBundledExport = (
  code: string,
  exportName: string,
  sandbox: ParitySandbox,
  props: Record<string, unknown>,
  dom: Window
): React.ComponentType<Record<string, unknown>> => {
  const module = { exports: {} as Record<string, unknown> };
  const globals = {
    window: dom.window,
    document: dom.document,
    Event: dom.Event,
    KeyboardEvent: dom.KeyboardEvent,
    MouseEvent: dom.MouseEvent,
    PointerEvent: dom.PointerEvent,
    Node: dom.Node,
    Element: dom.Element,
    HTMLElement: dom.HTMLElement,
    ResizeObserver: dom.ResizeObserver,
    CSS: dom.CSS,
    navigator: dom.navigator,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    __downloadParity: sandbox,
    __downloadParitySeed: sandbox.seed,
    __props: props,
  };
  const context = vm.createContext({
    module,
    exports: module.exports,
    require: (id: string) => (id === "@tanstack/react-router" ? TanStackRouter : require(id)),
    console,
    process,
    Date: ParityDate,
    Error,
    TypeError,
    Buffer,
    URL,
    URLSearchParams,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance,
    ...globals,
    globalThis: globals,
  });
  vm.runInContext(code, context, { filename: "download-tsx-parity.cjs" });
  const component = module.exports[exportName];
  if (
    !(
      typeof component === "function" ||
      (typeof component === "object" && component !== null && "$$typeof" in component)
    )
  )
    throw new Error(`missing export ${exportName}`);
  return component as React.ComponentType<Record<string, unknown>>;
};
const withDom = async <T>(dom: Window, run: () => Promise<T>): Promise<T> => {
  const host = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prior = host.IS_REACT_ACT_ENVIRONMENT;
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.document,
    HTMLElement: dom.HTMLElement,
    HTMLInputElement: dom.HTMLInputElement,
    HTMLButtonElement: dom.HTMLButtonElement,
    Event: dom.Event,
    KeyboardEvent: dom.KeyboardEvent,
    MouseEvent: dom.MouseEvent,
    PointerEvent: dom.PointerEvent,
    Node: dom.Node,
    Element: dom.Element,
    ResizeObserver: dom.ResizeObserver,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    scrollTo: () => undefined,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  try {
    return await run();
  } finally {
    host.IS_REACT_ACT_ENVIRONMENT = prior;
  }
};
export const mountBundledStrict = async (
  code: string,
  exportName: string,
  props: Record<string, unknown>,
  sandbox: ParitySandbox,
  drive?: (document: Document, trace: unknown[]) => Promise<void> | void,
  entry?: string
): Promise<MountResult> => {
  currentClock = typeof sandbox.seed.clock === "number" ? sandbox.seed.clock : 1700000000000;
  const dom = vmDom(
    typeof sandbox.seed.width === "number" ? sandbox.seed.width : 1200,
    typeof sandbox.seed.height === "number" ? sandbox.seed.height : 800
  );
  Object.defineProperty(dom.navigator, "clipboard", {
    value: {
      writeText: async (text: string) => {
        sandbox.trace.push(["clipboard", text]);
        if (sandbox.seed.clipboardFailure) throw new Error("clipboard sentinel");
      },
    },
  });
  const fixtureStore = createStore();
  sandbox.store = fixtureStore;
  const Component = loadBundledExport(code, exportName, sandbox, props, dom);
  return withDom(dom, async () => {
    Object.assign(globalThis, { __downloadParity: sandbox, __downloadParitySeed: sandbox.seed });
    const host = dom.document.createElement("div");
    host.id = "parity-root";
    dom.document.body.appendChild(host);
    const renderErrors: unknown[] = [];
    const root: Root = createRoot(host, {
      onCaughtError: (error) => renderErrors.push(error),
      onUncaughtError: (error) => renderErrors.push(error),
    });
    const history = TanStackRouter.createMemoryHistory({ initialEntries: ["/"] });
    const Scenario = () => {
      const [version, setVersion] = React.useState(0);
      const [live, setLive] = React.useState(props);
      const liveRef = React.useRef(props);
      const publications = React.useRef(0);
      const write = React.useCallback((key: string, value: unknown) => {
        const next = typeof value === "function" ? Reflect.apply(value, undefined, [liveRef.current[key]]) : value;
        sandbox.trace.push(["prop-write", key, next]);
        liveRef.current = { ...liveRef.current, [key]: next };
        setLive(liveRef.current);
      }, []);
      React.useEffect(() => {
        if (!sandbox.seed.observePending) return;
        sandbox.onAddDownload = (record) => write("records", [record]);
        return () => {
          delete sandbox.onAddDownload;
        };
      }, [write]);
      const onStateChange = React.useCallback(
        (patch: Record<string, unknown>) => {
          publications.current++;
          assert.ok(publications.current <= 32, "controlled video publication budget exceeded: unexpected reselection");
          const original = props.onStateChange;
          if (typeof original === "function") Reflect.apply(original, undefined, [patch]);
          write("state", (previous: Record<string, unknown>) => ({ ...previous, ...patch }));
        },
        [write]
      );
      const playlistSetters = React.useMemo(
        () => ({
          setSelectedEntryIds: (value: unknown) => write("selectedEntryIds", value),
          setStartIndex: (value: unknown) => write("startIndex", value),
          setEndIndex: (value: unknown) => write("endIndex", value),
          setDownloadType: (value: unknown) => write("downloadType", value),
        }),
        [write]
      );
      React.useEffect(() => {
        if (sandbox.seed.imageProbe) setVersion(1);
      }, []);
      return React.createElement(Component, {
        ...live,
        ...(sandbox.seed.controlledVideo ? { onStateChange } : {}),
        ...(sandbox.seed.controlledPlaylist ? playlistSetters : {}),
        ...(sandbox.seed.imageProbe ? { probeVersion: version } : {}),
      });
    };
    const route = TanStackRouter.createRootRoute({
      component: Scenario,
      errorComponent: ({ error }) => {
        throw error;
      },
    });
    const routeTree = route.addChildren([
      TanStackRouter.createRoute({ getParentRoute: () => route, path: "/", component: () => null }),
      TanStackRouter.createRoute({ getParentRoute: () => route, path: "/chat", component: () => null }),
      TanStackRouter.createRoute({
        getParentRoute: () => route,
        path: "/downloads/$downloadId/transcript",
        component: () => null,
      }),
    ]);
    const router = TanStackRouter.createRouter({ routeTree, history });
    history.subscribe(({ location }) => sandbox.trace.push(["router-location", location.href]));
    await router.load();
    const tree = React.createElement(
      Provider,
      { store: fixtureStore },
      React.createElement(React.StrictMode, null, React.createElement(TanStackRouter.RouterProvider, { router }))
    );
    try {
      await act(async () => {
        root.render(tree);
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      if (!host.innerHTML.trim()) throw new Error(`empty initial markup for ${exportName}`);
      if (renderErrors.length > 0) throw renderErrors[0];
      if (drive) await drive(dom.document, sandbox.trace);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });
      const markup = host.innerHTML;
      if (renderErrors.length > 0) throw renderErrors[0];
      if (markup.includes("Something went wrong!")) throw new Error(`router render failed for ${exportName}`);
      await act(async () => root.unmount());
      return { markup, trace: [...sandbox.trace] };
    } finally {
      await act(async () => root.unmount());
    }
  });
};
export const mountParityPair = async (
  entry: string,
  exportName: string,
  props: Record<string, unknown>,
  drive?: (document: Document, trace: unknown[]) => Promise<void> | void,
  seed?: Record<string, unknown>
): Promise<{ legacy: MountResult; port: MountResult }> => {
  const legacySandbox = createParitySandbox(seed);
  const legacy = await mountBundledStrict(
    await bundleDownloadTsx(entry, "legacy"),
    exportName,
    props,
    legacySandbox,
    drive,
    entry
  );
  const portSandbox = createParitySandbox(seed);
  const port = await mountBundledStrict(
    await bundleDownloadTsx(entry, "port"),
    exportName,
    props,
    portSandbox,
    drive,
    entry
  );
  return { legacy, port };
};
export const normalizeMarkup = (markup: string): string => {
  let normalized = markup.replace(/<!--(?: |) ?-->/g, "");
  const idByValue = new Map<string, string>();
  let nextId = 1;
  const canonicalId = (value: string): string => {
    const generated = /^([_:]r[_:]?[a-zA-Z0-9]+[_:])(.*)$/.exec(value);
    if (!generated) return value;
    const prefix = generated[1];
    const suffix = generated[2] ?? "";
    if (prefix === undefined) return value;
    const existing = idByValue.get(prefix);
    if (existing !== undefined) return existing + suffix;
    const token = `:id${nextId}:`;
    idByValue.set(prefix, token);
    nextId++;
    return token + suffix;
  };
  normalized = normalized.replace(/\sid="([^"]*)"/g, (_match, value: string) => ` id="${canonicalId(value)}"`);
  normalized = normalized.replace(/\sfor="([^"]*)"/g, (_match, value: string) => ` for="${canonicalId(value)}"`);
  normalized = normalized.replace(
    /(aria-(?:describedby|labelledby|controls))="([^"]*)"/g,
    (_match, attribute: string, value: string) => `${attribute}="${value.split(" ").map(canonicalId).join(" ")}"`
  );
  return normalized.trim();
};
