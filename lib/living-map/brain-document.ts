export const decisionChapter = "1BdZkSM-xQZrUFpFvNwiVzhQPin08TTl4g0dyTlxqffo";
export const decisionTab = "t.0";
export const decisionSection = "Threadflo Control Room decision records";
export const decisionPrefix = "THREADFLO_DECISION_V1 ";
type TextRun = { content?: string; suggestedInsertionIds?: string[]; suggestedDeletionIds?: string[] };
type Segment = { endIndex?: number; paragraph?: {
  elements?: { textRun?: TextRun; suggestedInsertionIds?: string[]; suggestedDeletionIds?: string[] }[];
  paragraphStyle?: { headingId?: string; namedStyleType?: string };
} };
type Tab = { tabProperties?: { tabId: string }; tabId?: string; childTabs?: Tab[];
  documentTab?: { body?: { content: Segment[] } }; body?: { content: Segment[] } };
type BrainDocument = { documentId?: string; revisionId?: string; tabs?: Tab[] };

export function readDecisionDocument(document: BrainDocument, tabId = decisionTab) {
  if (document.documentId !== decisionChapter || typeof document.revisionId !== "string" ||
      !/^[\w.-]{1,250}$/.test(document.revisionId) || tabId !== decisionTab) throw new Error("brain_revision_unavailable");
  const queue = [...(document.tabs ?? [])];
  const matches: Tab[] = [];
  for (let i = 0; i < queue.length && i < 100; i++) {
    const tab = queue[i];
    if ((tab.tabProperties?.tabId ?? tab.tabId) === tabId) matches.push(tab);
    queue.push(...(tab.childTabs ?? []));
  }
  const [tab] = matches;
  const content = tab?.documentTab?.body?.content ?? tab?.body?.content;
  const insertAt = (content?.at(-1)?.endIndex ?? 0) - 1;
  if (matches.length !== 1 || !content || !Number.isSafeInteger(insertAt) || insertAt < 1) throw new Error("brain_revision_unavailable");
  const paragraphs = content.flatMap(item => {
    const paragraph = item.paragraph;
    if (!paragraph) return [];
    const runs = paragraph.elements ?? [];
    const text = runs.map(item => item.textRun?.content ?? "").join("").replace(/\n$/, "");
    const suggested = runs.some(item => [item, item.textRun].some(run =>
      run?.suggestedInsertionIds?.length || run?.suggestedDeletionIds?.length));
    return [{ text, heading: paragraph.paragraphStyle?.headingId, style: paragraph.paragraphStyle?.namedStyleType, suggested }];
  });
  const markers = content.flatMap((item, index) => {
    const text = item.paragraph?.elements?.map(run => run.textRun?.content ?? "").join("").trimEnd();
    return text === decisionSection ? [index] : [];
  });
  const tail = markers.length === 1 ? content.slice(markers[0] + 1) : [];
  const sectionReady = markers.length === 1 && Boolean(content.at(-1)?.paragraph) &&
    !paragraphs.some(row => row.suggested && (row.text.trimEnd() === decisionSection || row.text.startsWith(decisionPrefix))) &&
    tail.every(item => item.paragraph && (!item.paragraph.paragraphStyle?.namedStyleType ||
      item.paragraph.paragraphStyle.namedStyleType === "NORMAL_TEXT") &&
      (item.paragraph.elements ?? []).every(run => run.textRun) &&
      (item.paragraph.elements ?? []).map(run => run.textRun?.content ?? "").join("").trimEnd().match(/^(?:THREADFLO_DECISION_V1 .+)?$/));
  const last = content.at(-1)?.paragraph;
  const blankNormalTail = Boolean(last && (!last.paragraphStyle?.namedStyleType || last.paragraphStyle.namedStyleType === "NORMAL_TEXT") &&
    last.elements?.length && last.elements.every(run => run.textRun) && paragraphs.at(-1)?.text === "" && !paragraphs.at(-1)?.suggested);
  return { revision: document.revisionId, paragraphs, insertAt, sectionReady, markerCount: markers.length, blankNormalTail,
    lines: paragraphs.filter(row => !row.suggested).map(row => row.text) };
}

// Produce a review packet only. This module never calls the Docs write API.
export function prepareDecisionSection(document: ReturnType<typeof readDecisionDocument>) {
  if (document.markerCount !== 0 || !document.blankNormalTail) throw new Error("brain_section_requires_manual_review");
  return {
    documentId: decisionChapter,
    tabId: decisionTab,
    requestBody: {
      writeControl: { requiredRevisionId: document.revision },
      requests: [{ insertText: { location: { tabId: decisionTab, index: document.insertAt }, text: decisionSection + "\n" } }],
    },
  };
}
