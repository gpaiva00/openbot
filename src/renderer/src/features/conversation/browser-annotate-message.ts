import type { BrowserAnnotatePin, BrowserAnnotateResult, PageComment } from "@openbot/contracts/ipc";
import type { AppTranslate } from "@openbot/i18n";

const ANNOTATE_PICTURE_FILE_NAME = "page-comments.png";
const ANNOTATE_TEXT_FILE_NAME = "page-comments.txt";

export function browserAnnotateFiles(
  t: AppTranslate,
  result: BrowserAnnotateResult,
  notes: Record<string, string>,
): File[] {
  const text = new File([browserAnnotateText(t, result, notes)], ANNOTATE_TEXT_FILE_NAME, { type: "text/plain" });
  const picture = annotatePictureFile(result.image);
  return picture ? [picture, text] : [text];
}

export function pageCommentNumber(comments: readonly PageComment[], commentId: string): number {
  const ordered = [...comments].sort(
    (left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt) || left.id.localeCompare(right.id),
  );
  const unresolved = ordered.filter((comment) => comment.state !== "resolved");
  const index = unresolved.findIndex((comment) => comment.id === commentId);
  return index >= 0 ? index + 1 : 0;
}

export function browserCommentFiles(
  t: AppTranslate,
  page: string | null,
  comments: readonly PageComment[],
  numbers: Readonly<Record<string, number>>,
  image: string | null,
): File[] {
  const text = new File([browserCommentText(t, page, comments, numbers)], ANNOTATE_TEXT_FILE_NAME, {
    type: "text/plain",
  });
  const picture = annotatePictureFile(image);
  return picture ? [picture, text] : [text];
}

export function browserCommentText(
  t: AppTranslate,
  page: string | null,
  comments: readonly PageComment[],
  numbers: Readonly<Record<string, number>>,
): string {
  const lines: string[] = [];
  const address = annotatePageText(page);
  if (address !== null) lines.push(address);
  for (const comment of comments) {
    const number = numbers[comment.id] ?? 0;
    const id = annotateLineText(comment.id);
    const role = annotateLineText(comment.role ?? "");
    const name = annotateLineText(comment.name ?? "");
    const body = annotateLineText(comment.text);
    lines.push(commentLine(t, number, id, role, name, body));
    for (const [index, reply] of comment.replies.entries()) {
      const author = reply.author === "user" ? t("browser.comment.you") : t("browser.comment.agent");
      lines.push(
        t("browser.comment.line.reply", {
          number: index + 1,
          author: annotateLineText(author),
          text: annotateLineText(reply.text),
        }),
      );
    }
  }
  return lines.join("\n");
}

function commentLine(t: AppTranslate, number: number, id: string, role: string, name: string, text: string): string {
  if (role !== "" && name !== "") return t("browser.comment.line.target", { number, id, role, name, text });
  if (role !== "") return t("browser.comment.line.role", { number, id, role, text });
  if (name !== "") return t("browser.comment.line.name", { number, id, name, text });
  return t("browser.comment.line", { number, id, text });
}

export function browserAnnotateText(
  t: AppTranslate,
  result: BrowserAnnotateResult,
  notes: Record<string, string>,
): string {
  const lines: string[] = [];
  const page = annotatePageText(result.page);
  if (page !== null) lines.push(page);
  result.pins.forEach((pin, index) => {
    const line = annotatePinLine(t, pin, index + 1);
    const note = annotateLineText(notes[pin.id] ?? "");
    lines.push(note === "" ? line : t("browser.annotate.line.note", { line, note }));
  });
  return lines.join("\n");
}

function annotatePinLine(t: AppTranslate, pin: BrowserAnnotatePin, number: number): string {
  const role = annotateLineText(pin.role ?? "");
  const name = annotateLineText(pin.name ?? "");
  if (role !== "" && name !== "") return t("browser.annotate.line.target", { number, role, name });
  if (role !== "") return t("browser.annotate.line.role", { number, role });
  if (name !== "") return t("browser.annotate.line.name", { number, name });
  return t("browser.annotate.line.pin", { number });
}

function annotateLineText(text: string): string {
  return text.replaceAll(/[\s\u0085]+/gu, " ").trim();
}

function annotatePageText(page: string | null): string | null {
  if (page === null || !URL.canParse(page)) return null;
  const url = new URL(page);
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.hostname.length === 0) return null;
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";
  return url.href;
}

function annotatePictureFile(image: string | null): File | undefined {
  if (image === null) return undefined;
  const base64 = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/u.exec(image)?.[1];
  if (base64 === undefined) return undefined;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new File([bytes], ANNOTATE_PICTURE_FILE_NAME, { type: "image/png" });
}
