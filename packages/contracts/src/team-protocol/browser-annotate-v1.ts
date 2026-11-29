import { isDynamicRecord, isString } from "../runtime-values";
import {
  type AdminDecoder,
  adminRoute,
  boolean,
  empty,
  fields,
  identifier,
  list,
  nullable,
  type OptionalRouteCodec,
  string,
} from "./admin-wire";

export const BROWSER_ANNOTATE_CAPABILITY = "browser-annotate-v1";
export const BROWSER_ANNOTATE_ROUTES = {
  start: "/v1/browser/annotate/start",
  pins: "/v1/browser/annotate/pins",
  remove: "/v1/browser/annotate/remove",
  stop: "/v1/browser/annotate/stop",
} as const;

export const BROWSER_ANNOTATE_MAX_PINS = 20;
export const BROWSER_ANNOTATE_MAX_IMAGE_CHARACTERS = 1_400_000;

const TEXT_LIMIT = 120;
const IMAGE_DATA_URL = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/u;

const exactFields =
  (decode: AdminDecoder, ...keys: string[]): AdminDecoder =>
  (input) => {
    if (!isDynamicRecord(input) || Object.keys(input).some((key) => !keys.includes(key)))
      throw new Error("Invalid browser annotate request.");
    return decode(input);
  };
const point: AdminDecoder = (value) => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    throw new Error("Invalid browser annotate point.");
  return value;
};
const page: AdminDecoder = (value) => {
  if (!isString(value) || !URL.canParse(value)) throw new Error("Invalid browser annotate page.");
  const url = new URL(value);
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.search.length > 0 ||
    url.hash.length > 0 ||
    value.includes("?") ||
    value.includes("#")
  )
    throw new Error("Invalid browser annotate page.");
  return value;
};
const image: AdminDecoder = (value) => {
  const decoded = string(BROWSER_ANNOTATE_MAX_IMAGE_CHARACTERS)(value);
  if (!isString(decoded) || !IMAGE_DATA_URL.test(decoded)) throw new Error("Invalid browser annotate image.");
  return decoded;
};
const text = string(TEXT_LIMIT);
const pin = fields({ id: identifier, x: point, y: point }, { role: text, name: text });
const pins = fields({ pins: list(pin, BROWSER_ANNOTATE_MAX_PINS) });
const result = fields({
  page: nullable(page),
  pins: list(pin, BROWSER_ANNOTATE_MAX_PINS),
  image: nullable(image),
});

export const BROWSER_ANNOTATE_CODECS: ReadonlyMap<string, OptionalRouteCodec> = new Map([
  [BROWSER_ANNOTATE_ROUTES.start, adminRoute(exactFields(fields({ tabId: identifier }), "tabId"), empty)],
  [BROWSER_ANNOTATE_ROUTES.pins, adminRoute(exactFields(fields({ tabId: identifier }), "tabId"), pins)],
  [
    BROWSER_ANNOTATE_ROUTES.remove,
    adminRoute(exactFields(fields({ tabId: identifier, pinId: identifier }), "tabId", "pinId"), pins),
  ],
  [
    BROWSER_ANNOTATE_ROUTES.stop,
    adminRoute(exactFields(fields({ tabId: identifier, save: boolean }), "tabId", "save"), result),
  ],
]);

export interface BrowserAnnotateWirePin {
  id: string;
  x: number;
  y: number;
  role?: string;
  name?: string;
}

export interface BrowserAnnotateWireResult {
  page: string | null;
  pins: BrowserAnnotateWirePin[];
  image: string | null;
}

function wirePin(value: unknown): BrowserAnnotateWirePin {
  if (!isDynamicRecord(value) || !isString(value.id) || typeof value.x !== "number" || typeof value.y !== "number")
    throw new Error("Invalid browser annotate pin.");
  return {
    id: value.id,
    x: value.x,
    y: value.y,
    ...(isString(value.role) ? { role: value.role } : {}),
    ...(isString(value.name) ? { name: value.name } : {}),
  };
}

function wirePins(value: unknown): BrowserAnnotateWirePin[] {
  if (!Array.isArray(value)) throw new Error("Invalid browser annotate pins.");
  return value.map((item) => wirePin(item));
}

export function decodeBrowserAnnotatePins(input: unknown): BrowserAnnotateWirePin[] {
  const decoded = pins(input);
  if (!isDynamicRecord(decoded) || !Array.isArray(decoded.pins)) throw new Error("Invalid browser annotate pins.");
  return wirePins(decoded.pins);
}

export function decodeBrowserAnnotateResult(input: unknown): BrowserAnnotateWireResult {
  const decoded = result(input);
  if (!isDynamicRecord(decoded) || !Array.isArray(decoded.pins)) throw new Error("Invalid browser annotate result.");
  const pageValue = decoded.page === null || isString(decoded.page) ? decoded.page : undefined;
  const imageValue = decoded.image === null || isString(decoded.image) ? decoded.image : undefined;
  if (pageValue === undefined || imageValue === undefined) throw new Error("Invalid browser annotate result.");
  return { page: pageValue, pins: wirePins(decoded.pins), image: imageValue };
}
