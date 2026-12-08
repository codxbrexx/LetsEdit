/**
 * Merge & Page Organization Operations
 * Handles appending blank pages, merging external PDFs, multi-document batch merge,
 * Table of Contents (TOC) page generation, PDF bookmark outline trees (/Outlines),
 * interactive AcroForm merging, cross-page Link annotation remapping,
 * cover page creation, continuous page numbering, and page reordering/rotation/deletion.
 */

import {
  PDFDocument,
  PDFPage,
  PDFObjectCopier,
  PDFName,
  PDFDict,
  PDFArray,
  PDFString,
  PDFHexString,
  PDFNumber,
  PDFBool,
  PDFNull,
  PDFRef,
  StandardFonts,
  rgb,
  degrees
} from 'pdf-lib';
import '../safe-text.js';

const TOC_ROWS_PER_PAGE = 26;
const MAX_TREE_DEPTH = 100;
const ACROFORM_DR_CATEGORIES = ['Font', 'XObject', 'ExtGState', 'ColorSpace', 'Pattern', 'Shading', 'Properties', 'ProcSet'];

function decodeTextObj(obj) {
  if (!obj) return '';
  if (obj instanceof PDFHexString || obj instanceof PDFString || obj instanceof PDFName) {
    return obj.decodeText();
  }
  if (typeof obj.decodeText === 'function') return obj.decodeText();
  if (typeof obj.value === 'string') return obj.value;
  return '';
}

function getDictString(context, dict, keyName) {
  if (!(dict instanceof PDFDict)) return null;
  const val = context.lookup(dict.get(PDFName.of(keyName)));
  if (val instanceof PDFHexString || val instanceof PDFString) return val.decodeText();
  return null;
}

/**
 * Copies all pages from srcDoc into destDoc while pre-seeding srcPage.ref -> destPageRef
 * in the PDFObjectCopier so widget /P references, internal /Link destinations, and shared
 * field references resolve directly to the copied pages without creating orphan page copies.
 */
async function copyPagesWithMapping(srcDoc, destDoc) {
  await srcDoc.flush();
  const srcPages = srcDoc.getPages();
  const copier = PDFObjectCopier.for(srcDoc.context, destDoc.context);
  const destPageRefs = srcPages.map(() => destDoc.context.nextRef());
  const pageRefMap = new Map();
  const validDestPageRefSet = new Set();

  for (let i = 0; i < srcPages.length; i++) {
    const srcRef = srcPages[i].ref;
    if (!copier.traversedObjects.has(srcRef)) {
      copier.traversedObjects.set(srcRef, destPageRefs[i]);
    }
    pageRefMap.set(srcRef.toString(), destPageRefs[i]);
    validDestPageRefSet.add(destPageRefs[i].toString());
  }

  const copiedPages = new Array(srcPages.length);
  for (let i = 0; i < srcPages.length; i++) {
    const copiedNode = copier.copy(srcPages[i].node);
    destDoc.context.assign(destPageRefs[i], copiedNode);
    copiedPages[i] = PDFPage.of(copiedNode, destPageRefs[i], destDoc);
  }

  return { copiedPages, destPageRefs, pageRefMap, validDestPageRefSet, copier };
}

function derefDestArray(context, rawVal) {
  const resolved = context.lookup(rawVal);
  if (resolved instanceof PDFArray) return resolved;
  if (resolved instanceof PDFDict) {
    const d = context.lookup(resolved.get(PDFName.of('D')));
    if (d instanceof PDFArray) return d;
  }
  return null;
}

/**
 * Extracts named destinations from both /Catalog /Dests (PDF 1.1) and
 * /Catalog /Names /Dests name tree (PDF 1.2+) with cycle protection.
 */
function extractNamedDestinations(srcDoc) {
  const byName = new Map();
  const byString = new Map();

  const catalogDests = srcDoc.catalog.lookupMaybe(PDFName.of('Dests'), PDFDict);
  if (catalogDests) {
    for (const [key, rawVal] of catalogDests.entries()) {
      const destArr = derefDestArray(srcDoc.context, rawVal);
      if (destArr) {
        const keyStr = key instanceof PDFName ? key.decodeText() : decodeTextObj(key);
        if (keyStr) byName.set(keyStr, destArr);
      }
    }
  }

  const namesDict = srcDoc.catalog.lookupMaybe(PDFName.of('Names'), PDFDict);
  const destsTree = namesDict?.lookupMaybe(PDFName.of('Dests'), PDFDict);
  if (destsTree) {
    const visited = new Set();
    const walkTree = (entry, depth = 0) => {
      if (!entry || depth > MAX_TREE_DEPTH) return;
      if (entry instanceof PDFRef) {
        const refKey = entry.toString();
        if (visited.has(refKey)) return;
        visited.add(refKey);
      }
      const node = srcDoc.context.lookup(entry);
      if (!(node instanceof PDFDict) || visited.has(node)) return;
      visited.add(node);

      const namesArr = node.lookupMaybe(PDFName.of('Names'), PDFArray);
      if (namesArr) {
        for (let i = 0; i + 1 < namesArr.size(); i += 2) {
          const keyObj = srcDoc.context.lookup(namesArr.get(i));
          const destArr = derefDestArray(srcDoc.context, namesArr.get(i + 1));
          const keyStr = decodeTextObj(keyObj);
          if (destArr && keyStr) byString.set(keyStr, destArr);
        }
      }

      const kidsArr = node.lookupMaybe(PDFName.of('Kids'), PDFArray);
      if (kidsArr) {
        for (let i = 0; i < kidsArr.size(); i++) {
          walkTree(kidsArr.get(i), depth + 1);
        }
      }
    };
    walkTree(destsTree);
  }

  return { byName, byString };
}

function lookupNamedDest(namedDests, destObj) {
  if (!namedDests) return null;
  const key = decodeTextObj(destObj);
  if (!key) return null;
  if (destObj instanceof PDFName) {
    return namedDests.byName.get(key) ?? namedDests.byString.get(key) ?? null;
  }
  return namedDests.byString.get(key) ?? namedDests.byName.get(key) ?? null;
}

/**
 * Resolves a source destination (explicit PDFArray or named PDFName/PDFString/PDFHexString)
 * into a fresh explicit PDFArray in destDoc pointing to the copied page PDFRef.
 */
function resolveDestinationArray(rawDest, srcDoc, destDoc, pageRefMap, destPageRefs, namedDests) {
  let dest = srcDoc.context.lookup(rawDest);
  if (dest instanceof PDFName || dest instanceof PDFString || dest instanceof PDFHexString) {
    dest = lookupNamedDest(namedDests, dest);
  }
  if (!(dest instanceof PDFArray) || dest.size() === 0) return null;

  const rawTarget = dest.get(0);
  let destPageRef = null;
  if (rawTarget instanceof PDFRef) {
    destPageRef = pageRefMap.get(rawTarget.toString()) || null;
  } else {
    const derefTarget = srcDoc.context.lookup(rawTarget);
    if (derefTarget instanceof PDFNumber) {
      const idx = derefTarget.asNumber();
      if (Number.isInteger(idx) && idx >= 0 && idx < destPageRefs.length) {
        destPageRef = destPageRefs[idx];
      }
    }
  }
  if (!destPageRef) return null;

  const elements = [destPageRef];
  if (dest.size() === 1) {
    elements.push(PDFName.of('Fit'));
  } else {
    const fitObj = srcDoc.context.lookup(dest.get(1));
    if (fitObj instanceof PDFName) {
      elements.push(fitObj);
      for (let i = 2; i < dest.size(); i++) {
        const arg = srcDoc.context.lookup(dest.get(i));
        if (arg instanceof PDFNumber) elements.push(PDFNumber.of(arg.asNumber()));
        else elements.push(PDFNull);
      }
    } else {
      elements.push(PDFName.of('Fit'));
    }
  }

  return destDoc.context.obj(elements);
}

function remapActionDict(actionRefOrDict, srcDoc, destDoc, copier, pageRefMap, destPageRefs, namedDests, visited = new Set()) {
  if (!actionRefOrDict) return null;
  if (actionRefOrDict instanceof PDFRef) {
    const key = actionRefOrDict.toString();
    if (visited.has(key)) return null;
    visited.add(key);
  }
  const srcAction = srcDoc.context.lookup(actionRefOrDict);
  if (!(srcAction instanceof PDFDict) || visited.has(srcAction)) return null;
  visited.add(srcAction);

  const sObj = srcDoc.context.lookup(srcAction.get(PDFName.of('S')));
  if (!(sObj instanceof PDFName)) return null;
  const sName = sObj.decodeText();

  let newAction = null;
  if (sName === 'GoTo') {
    const resolvedDest = resolveDestinationArray(srcAction.get(PDFName.of('D')), srcDoc, destDoc, pageRefMap, destPageRefs, namedDests);
    if (!resolvedDest) return null;
    newAction = destDoc.context.obj({
      Type: 'Action',
      S: 'GoTo',
      D: resolvedDest
    });
  } else if (sName === 'URI') {
    const uriObj = srcDoc.context.lookup(srcAction.get(PDFName.of('URI')));
    if (!(uriObj instanceof PDFString || uriObj instanceof PDFHexString || uriObj instanceof PDFName)) return null;
    newAction = destDoc.context.obj({
      Type: 'Action',
      S: 'URI',
      URI: uriObj.clone()
    });
    if (srcAction.has(PDFName.of('IsMap'))) {
      const isMap = srcDoc.context.lookup(srcAction.get(PDFName.of('IsMap')));
      if (isMap instanceof PDFBool) newAction.set(PDFName.of('IsMap'), isMap);
    }
  } else if (sName === 'GoToR') {
    newAction = destDoc.context.obj({ Type: 'Action', S: 'GoToR' });
    if (srcAction.has(PDFName.of('F'))) newAction.set(PDFName.of('F'), copier.copy(srcAction.get(PDFName.of('F'))));
    if (srcAction.has(PDFName.of('D'))) newAction.set(PDFName.of('D'), copier.copy(srcAction.get(PDFName.of('D'))));
    if (srcAction.has(PDFName.of('NewWindow'))) {
      const nw = srcDoc.context.lookup(srcAction.get(PDFName.of('NewWindow')));
      if (nw instanceof PDFBool) newAction.set(PDFName.of('NewWindow'), nw);
    }
  } else if (sName === 'Named') {
    const nObj = srcDoc.context.lookup(srcAction.get(PDFName.of('N')));
    if (!(nObj instanceof PDFName)) return null;
    newAction = destDoc.context.obj({ Type: 'Action', S: 'Named', N: nObj });
  } else {
    newAction = copier.copy(srcAction);
    if (newAction instanceof PDFDict) {
      newAction.delete(PDFName.of('Next'));
    }
  }

  if (newAction instanceof PDFDict && srcAction.has(PDFName.of('Next'))) {
    const rawNext = srcAction.get(PDFName.of('Next'));
    const nextVal = srcDoc.context.lookup(rawNext);
    if (nextVal instanceof PDFArray) {
      const remappedNext = [];
      for (let i = 0; i < nextVal.size(); i++) {
        const sub = remapActionDict(nextVal.get(i), srcDoc, destDoc, copier, pageRefMap, destPageRefs, namedDests, visited);
        if (sub) remappedNext.push(sub);
      }
      if (remappedNext.length > 0) newAction.set(PDFName.of('Next'), destDoc.context.obj(remappedNext));
    } else {
      const remappedNext = remapActionDict(rawNext, srcDoc, destDoc, copier, pageRefMap, destPageRefs, namedDests, visited);
      if (remappedNext) newAction.set(PDFName.of('Next'), remappedNext);
    }
  }

  return newAction;
}

/**
 * Remaps copied /Link annotations (including named destinations, integer page destinations,
 * and /GoTo actions) and ensures widget /P references point to their owning copied page.
 */
function remapCopiedPagesAnnotations(copiedPages, srcDoc, destDoc, pageRefMap, destPageRefs, validDestPageRefSet, namedDests) {
  const resolveCopiedDest = (destEntry) => {
    const destObj = destDoc.context.lookup(destEntry);
    if (destObj instanceof PDFName || destObj instanceof PDFString || destObj instanceof PDFHexString) {
      const srcNamed = lookupNamedDest(namedDests, destObj);
      if (!srcNamed) return null;
      return resolveDestinationArray(srcNamed, srcDoc, destDoc, pageRefMap, destPageRefs, namedDests);
    }

    if (destObj instanceof PDFArray && destObj.size() > 0) {
      const target = destObj.get(0);
      if (target instanceof PDFRef) {
        if (!validDestPageRefSet.has(target.toString())) return false; // broken/dangling page ref
        if (destObj.size() === 1) destObj.push(PDFName.of('Fit'));
        return undefined; // already mapped by PDFObjectCopier
      }
      const derefTarget = destDoc.context.lookup(target);
      if (derefTarget instanceof PDFNumber) {
        const idx = derefTarget.asNumber();
        if (!Number.isInteger(idx) || idx < 0 || idx >= destPageRefs.length) return false;
        const elements = [destPageRefs[idx]];
        for (let j = 1; j < destObj.size(); j++) elements.push(destObj.get(j));
        if (elements.length === 1) elements.push(PDFName.of('Fit'));
        return destDoc.context.obj(elements);
      }
      return false;
    }

    return false;
  };

  for (const page of copiedPages) {
    const annots = page.node.Annots();
    if (!annots) continue;

    for (let i = 0; i < annots.size(); i++) {
      const annotDict = destDoc.context.lookup(annots.get(i));
      if (!(annotDict instanceof PDFDict)) continue;
      const subtype = destDoc.context.lookup(annotDict.get(PDFName.of('Subtype')));

      if (subtype === PDFName.of('Widget')) {
        annotDict.set(PDFName.of('P'), page.ref);
      } else if (subtype !== PDFName.of('Link')) {
        continue;
      } else if (annotDict.has(PDFName.of('P'))) {
        annotDict.set(PDFName.of('P'), page.ref);
      }

      if (annotDict.has(PDFName.of('A'))) {
        const visitedActions = new Set();
        const fixAction = (entry) => {
          if (entry instanceof PDFRef) {
            const k = entry.toString();
            if (visitedActions.has(k)) return;
            visitedActions.add(k);
          }
          const action = destDoc.context.lookup(entry);
          if (!(action instanceof PDFDict) || visitedActions.has(action)) return;
          visitedActions.add(action);

          const s = destDoc.context.lookup(action.get(PDFName.of('S')));
          if (s === PDFName.of('GoTo') && action.has(PDFName.of('D'))) {
            const remapped = resolveCopiedDest(action.get(PDFName.of('D')));
            if (remapped instanceof PDFArray) {
              action.set(PDFName.of('D'), remapped);
            } else if (remapped === false) {
              action.delete(PDFName.of('D'));
            }
          }

          if (action.has(PDFName.of('Next'))) {
            const nextObj = destDoc.context.lookup(action.get(PDFName.of('Next')));
            if (nextObj instanceof PDFArray) {
              for (let j = 0; j < nextObj.size(); j++) fixAction(nextObj.get(j));
            } else if (nextObj) {
              fixAction(action.get(PDFName.of('Next')));
            }
          }
        };
        fixAction(annotDict.get(PDFName.of('A')));
      }

      if (annotDict.has(PDFName.of('Dest'))) {
        const remapped = resolveCopiedDest(annotDict.get(PDFName.of('Dest')));
        if (remapped instanceof PDFArray) {
          annotDict.set(PDFName.of('Dest'), remapped);
        } else if (remapped === false) {
          annotDict.delete(PDFName.of('Dest'));
        }
      }
    }
  }
}

/**
 * Extracts a normalized outline node hierarchy from srcDoc with cycle/malformed guards
 * and destinations already mapped to destDoc's copied pages.
 */
function extractOutlineTree(srcDoc, destDoc, copier, pageRefMap, destPageRefs, namedDests) {
  const srcOutlines = srcDoc.catalog.lookupMaybe(PDFName.of('Outlines'), PDFDict);
  if (!srcOutlines || !srcOutlines.has(PDFName.of('First'))) return [];

  const visitedRefs = new Set();
  const visitedDicts = new Set();

  const walkLevel = (startEntry, depth = 0) => {
    if (!startEntry || depth > MAX_TREE_DEPTH) return [];
    const nodes = [];
    let cur = startEntry;

    while (cur) {
      if (cur instanceof PDFRef) {
        const key = cur.toString();
        if (visitedRefs.has(key)) break;
        visitedRefs.add(key);
      }

      const dict = srcDoc.context.lookup(cur);
      if (!(dict instanceof PDFDict) || visitedDicts.has(dict)) break;
      visitedDicts.add(dict);

      let title = '';
      const hasTitle = dict.has(PDFName.of('Title'));
      if (hasTitle) {
        const rawTitle = srcDoc.context.lookup(dict.get(PDFName.of('Title')));
        title = decodeTextObj(rawTitle);
      }

      let action = null;
      let dest = null;
      try {
        if (dict.has(PDFName.of('A'))) {
          action = remapActionDict(dict.get(PDFName.of('A')), srcDoc, destDoc, copier, pageRefMap, destPageRefs, namedDests);
        }
        if (!action && dict.has(PDFName.of('Dest'))) {
          dest = resolveDestinationArray(dict.get(PDFName.of('Dest')), srcDoc, destDoc, pageRefMap, destPageRefs, namedDests);
        }
      } catch {
        // Malformed destination or action; keep item as plain section bookmark if titled
      }

      let flags = null;
      if (dict.has(PDFName.of('F'))) {
        const fObj = srcDoc.context.lookup(dict.get(PDFName.of('F')));
        if (fObj instanceof PDFNumber && Number.isFinite(fObj.asNumber())) {
          flags = fObj.asNumber();
        }
      }

      let color = null;
      if (dict.has(PDFName.of('C'))) {
        const cObj = srcDoc.context.lookup(dict.get(PDFName.of('C')));
        if (cObj instanceof PDFArray && cObj.size() >= 3) {
          const r = srcDoc.context.lookup(cObj.get(0));
          const g = srcDoc.context.lookup(cObj.get(1));
          const b = srcDoc.context.lookup(cObj.get(2));
          if (r instanceof PDFNumber && g instanceof PDFNumber && b instanceof PDFNumber) {
            color = destDoc.context.obj([r.asNumber(), g.asNumber(), b.asNumber()]);
          }
        }
      }

      let closed = false;
      if (dict.has(PDFName.of('Count'))) {
        const cntObj = srcDoc.context.lookup(dict.get(PDFName.of('Count')));
        if (cntObj instanceof PDFNumber && cntObj.asNumber() < 0) {
          closed = true;
        }
      }

      const children = dict.has(PDFName.of('First'))
        ? walkLevel(dict.get(PDFName.of('First')), depth + 1)
        : [];

      if (hasTitle || dest || action || children.length > 0) {
        nodes.push({ title, dest, action, color, flags, closed, children });
      }

      cur = dict.has(PDFName.of('Next')) ? dict.get(PDFName.of('Next')) : null;
    }

    return nodes;
  };

  return walkLevel(srcOutlines.get(PDFName.of('First')), 0);
}

function writeOutlineLevel(ctx, nodes, parentRef) {
  if (!nodes || nodes.length === 0) return null;
  const refs = nodes.map(() => ctx.nextRef());
  let visibleCount = 0;

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const ref = refs[i];
    const itemDict = ctx.obj({
      Title: PDFHexString.fromText(node.title || ''),
      Parent: parentRef
    });

    if (node.dest) itemDict.set(PDFName.of('Dest'), node.dest);
    else if (node.action) itemDict.set(PDFName.of('A'), node.action);

    if (node.color) itemDict.set(PDFName.of('C'), node.color);
    if (typeof node.flags === 'number' && node.flags !== 0) {
      itemDict.set(PDFName.of('F'), PDFNumber.of(node.flags));
    }

    if (i > 0) itemDict.set(PDFName.of('Prev'), refs[i - 1]);
    if (i < nodes.length - 1) itemDict.set(PDFName.of('Next'), refs[i + 1]);

    if (node.children && node.children.length > 0) {
      const childRes = writeOutlineLevel(ctx, node.children, ref);
      if (childRes) {
        itemDict.set(PDFName.of('First'), childRes.firstRef);
        itemDict.set(PDFName.of('Last'), childRes.lastRef);
        itemDict.set(PDFName.of('Count'), PDFNumber.of(node.closed ? -childRes.visibleCount : childRes.visibleCount));
        visibleCount += 1 + (node.closed ? 0 : childRes.visibleCount);
      } else {
        visibleCount += 1;
      }
    } else {
      visibleCount += 1;
    }

    ctx.assign(ref, itemDict);
  }

  return {
    firstRef: refs[0],
    lastRef: refs[refs.length - 1],
    visibleCount
  };
}

function writeOutlinesRoot(doc, rootNodes) {
  if (!rootNodes || rootNodes.length === 0) return;
  const ctx = doc.context;
  const outlinesDict = ctx.obj({ Type: 'Outlines' });
  const outlinesRef = ctx.register(outlinesDict);
  const topRes = writeOutlineLevel(ctx, rootNodes, outlinesRef);
  if (!topRes) return;
  outlinesDict.set(PDFName.of('First'), topRes.firstRef);
  outlinesDict.set(PDFName.of('Last'), topRes.lastRef);
  outlinesDict.set(PDFName.of('Count'), PDFNumber.of(topRes.visibleCount));
  doc.catalog.set(PDFName.of('Outlines'), outlinesRef);
}

function appendOutlinesToDoc(doc, newNodes) {
  if (!newNodes || newNodes.length === 0) return;
  const ctx = doc.context;
  let outlinesRef = doc.catalog.get(PDFName.of('Outlines'));
  const existingOutlines = ctx.lookup(outlinesRef);

  if (!(existingOutlines instanceof PDFDict) || !existingOutlines.has(PDFName.of('First'))) {
    writeOutlinesRoot(doc, newNodes);
    return;
  }

  if (!(outlinesRef instanceof PDFRef)) {
    outlinesRef = ctx.register(existingOutlines);
    doc.catalog.set(PDFName.of('Outlines'), outlinesRef);
  }

  // Safely walk existing outline items to find true last top-level sibling and visible count
  const visitedRefs = new Set();
  const visitedDicts = new Set();

  const countVisible = (firstEntry, depth = 0) => {
    if (!firstEntry || depth > MAX_TREE_DEPTH) return { count: 0, lastRef: null, lastDict: null };
    let count = 0;
    let cur = firstEntry;
    let lastRef = null;
    let lastDict = null;

    while (cur) {
      if (cur instanceof PDFRef) {
        const key = cur.toString();
        if (visitedRefs.has(key)) break;
        visitedRefs.add(key);
      }
      const dict = ctx.lookup(cur);
      if (!(dict instanceof PDFDict) || visitedDicts.has(dict)) break;
      visitedDicts.add(dict);

      if (cur instanceof PDFRef) {
        lastRef = cur;
        lastDict = dict;
      }

      count += 1;
      if (dict.has(PDFName.of('First'))) {
        const cntObj = ctx.lookup(dict.get(PDFName.of('Count')));
        const isClosed = cntObj instanceof PDFNumber && cntObj.asNumber() < 0;
        const sub = countVisible(dict.get(PDFName.of('First')), depth + 1);
        if (!isClosed) count += sub.count;
      }

      cur = dict.has(PDFName.of('Next')) ? dict.get(PDFName.of('Next')) : null;
    }

    return { count, lastRef, lastDict };
  };

  const existing = countVisible(existingOutlines.get(PDFName.of('First')));
  if (!existing.lastRef || !existing.lastDict) {
    writeOutlinesRoot(doc, newNodes);
    return;
  }

  const appended = writeOutlineLevel(ctx, newNodes, outlinesRef);
  if (!appended) return;

  const extFirstDict = ctx.lookup(appended.firstRef);
  existing.lastDict.set(PDFName.of('Next'), appended.firstRef);
  if (extFirstDict instanceof PDFDict) {
    extFirstDict.set(PDFName.of('Prev'), existing.lastRef);
  }
  existingOutlines.set(PDFName.of('Last'), appended.lastRef);
  existingOutlines.set(PDFName.of('Count'), PDFNumber.of(existing.count + appended.visibleCount));
}

function getFieldPartialName(context, fieldDict) {
  const tObj = context.lookup(fieldDict.get(PDFName.of('T')));
  if (tObj instanceof PDFHexString || tObj instanceof PDFString) return tObj.decodeText();
  return null;
}

function collectRelativeFieldPaths(context, fieldDict) {
  const leafSuffixes = [];
  const prefixSuffixes = [];
  const visited = new Set([fieldDict]);

  const walk = (dict, relPrefix) => {
    const kids = context.lookupMaybe(dict.get(PDFName.of('Kids')), PDFArray);
    let hasChildField = false;
    if (kids) {
      for (let i = 0; i < kids.size(); i++) {
        const kidDict = context.lookup(kids.get(i));
        if (!(kidDict instanceof PDFDict) || visited.has(kidDict)) continue;
        const kidName = getFieldPartialName(context, kidDict);
        const kidHasKids = kidDict.has(PDFName.of('Kids'));
        if (kidName !== null || kidHasKids) {
          hasChildField = true;
          visited.add(kidDict);
          const nextRel = kidName ? (relPrefix ? `${relPrefix}.${kidName}` : kidName) : relPrefix;
          walk(kidDict, nextRel);
        }
      }
    }
    if (hasChildField) {
      prefixSuffixes.push(relPrefix);
    } else {
      leafSuffixes.push(relPrefix);
    }
  };

  walk(fieldDict, '');
  return { leafSuffixes, prefixSuffixes };
}

function initAcroFormState(doc) {
  const state = {
    acroFormDict: null,
    usedExactPaths: new Set(),
    usedPrefixPaths: new Set(),
    copiedFieldRefs: new Set(),
    sigFlags: 0
  };

  let acroFormRef = doc.catalog.get(PDFName.of('AcroForm'));
  const existing = doc.context.lookup(acroFormRef);
  if (!(existing instanceof PDFDict)) return state;

  if (!(acroFormRef instanceof PDFRef)) {
    acroFormRef = doc.context.register(existing);
    doc.catalog.set(PDFName.of('AcroForm'), acroFormRef);
  }
  state.acroFormDict = existing;

  const sf = existing.lookupMaybe(PDFName.of('SigFlags'), PDFNumber);
  if (sf) state.sigFlags = sf.asNumber();

  const fieldsArr = existing.lookupMaybe(PDFName.of('Fields'), PDFArray);
  if (fieldsArr) {
    for (let i = 0; i < fieldsArr.size(); i++) {
      const entry = fieldsArr.get(i);
      if (entry instanceof PDFRef) state.copiedFieldRefs.add(entry.toString());
      const dict = doc.context.lookup(entry);
      if (!(dict instanceof PDFDict)) continue;
      const partial = getFieldPartialName(doc.context, dict);
      if (!partial) continue;
      const { leafSuffixes, prefixSuffixes } = collectRelativeFieldPaths(doc.context, dict);
      for (const sub of leafSuffixes) {
        const full = sub ? `${partial}.${sub}` : partial;
        state.usedExactPaths.add(full);
        const parts = full.split('.');
        for (let p = 1; p < parts.length; p++) state.usedPrefixPaths.add(parts.slice(0, p).join('.'));
      }
      for (const sub of prefixSuffixes) {
        const full = sub ? `${partial}.${sub}` : partial;
        state.usedPrefixPaths.add(full);
        const parts = full.split('.');
        for (let p = 1; p < parts.length; p++) state.usedPrefixPaths.add(parts.slice(0, p).join('.'));
      }
    }
  }

  return state;
}

function isIdenticalStandardType1Font(srcContext, srcFontVal, destContext, destFontVal) {
  const sf = srcContext.lookup(srcFontVal);
  const df = destContext.lookup(destFontVal);
  if (!(sf instanceof PDFDict) || !(df instanceof PDFDict)) return false;
  if (srcContext.lookup(sf.get(PDFName.of('Subtype'))) !== PDFName.of('Type1')) return false;
  if (destContext.lookup(df.get(PDFName.of('Subtype'))) !== PDFName.of('Type1')) return false;
  if (sf.has(PDFName.of('FontDescriptor')) || df.has(PDFName.of('FontDescriptor'))) return false;
  if (sf.has(PDFName.of('Widths')) || df.has(PDFName.of('Widths'))) return false;
  if (sf.has(PDFName.of('ToUnicode')) || df.has(PDFName.of('ToUnicode'))) return false;
  const sBase = srcContext.lookup(sf.get(PDFName.of('BaseFont')));
  const dBase = destContext.lookup(df.get(PDFName.of('BaseFont')));
  if (!(sBase instanceof PDFName) || sBase !== dBase) return false;
  const sEnc = srcContext.lookup(sf.get(PDFName.of('Encoding')));
  const dEnc = destContext.lookup(df.get(PDFName.of('Encoding')));
  return sEnc === dEnc;
}

function mergeAcroFormDR(srcDoc, destDoc, srcAcroForm, destAcroForm, copier) {
  const fontRenameMap = new Map();
  const srcDR = srcAcroForm.lookupMaybe(PDFName.of('DR'), PDFDict);
  if (!srcDR) return fontRenameMap;

  let destDR = destAcroForm.lookupMaybe(PDFName.of('DR'), PDFDict);
  if (!destDR) {
    destDR = destDoc.context.obj({});
    destAcroForm.set(PDFName.of('DR'), destDR);
  }

  for (const [catKey, rawCatVal] of srcDR.entries()) {
    const catName = catKey instanceof PDFName ? catKey.decodeText() : '';
    if (!ACROFORM_DR_CATEGORIES.includes(catName) && !catName) continue;
    const srcCat = srcDoc.context.lookup(rawCatVal);
    if (!(srcCat instanceof PDFDict)) {
      if (!destDR.has(catKey)) destDR.set(catKey, copier.copy(rawCatVal));
      continue;
    }

    let destCat = destDR.lookupMaybe(catKey, PDFDict);
    if (!destCat) {
      destCat = destDoc.context.obj({});
      destDR.set(catKey, destCat);
    }

    for (const [resKey, rawResVal] of srcCat.entries()) {
      if (!destCat.has(resKey)) {
        destCat.set(resKey, copier.copy(rawResVal));
        continue;
      }

      if (catName === 'Font') {
        if (isIdenticalStandardType1Font(srcDoc.context, rawResVal, destDoc.context, destCat.get(resKey))) {
          continue;
        }
        const baseName = resKey.decodeText();
        let suffix = 2;
        let nextKey = PDFName.of(`${baseName}_${suffix}`);
        while (destCat.has(nextKey)) {
          suffix++;
          nextKey = PDFName.of(`${baseName}_${suffix}`);
        }
        destCat.set(nextKey, copier.copy(rawResVal));
        fontRenameMap.set(baseName, `${baseName}_${suffix}`);
      }
    }
  }

  return fontRenameMap;
}

function rewriteDaFonts(daStr, fontRenameMap) {
  if (!daStr || fontRenameMap.size === 0) return daStr;
  return daStr.replace(/\/([^\s\x00/<>\[\]()]+)(?=[\s\x00]+(?:\d*\.\d+|\d+)[\s\x00]+Tf(?:\s|\x00|$))/g, (match, name) => {
    const mapped = fontRenameMap.get(name);
    return mapped ? `/${mapped}` : match;
  });
}

function resolveFieldCollision(context, fieldDict, state, docExactPaths, docPrefixPaths) {
  const partial = getFieldPartialName(context, fieldDict);
  if (!partial) return;

  const { leafSuffixes, prefixSuffixes } = collectRelativeFieldPaths(context, fieldDict);
  const collides = (candidate) => {
    const allSubs = [...leafSuffixes, ...prefixSuffixes];
    for (const sub of allSubs) {
      const full = sub ? `${candidate}.${sub}` : candidate;
      if (
        state.usedExactPaths.has(full) ||
        state.usedPrefixPaths.has(full) ||
        docExactPaths.has(full) ||
        docPrefixPaths.has(full)
      ) {
        return true;
      }
    }
    return false;
  };

  let candidate = partial;
  let suffix = 2;
  while (collides(candidate)) {
    candidate = `${partial}_${suffix++}`;
  }

  if (candidate !== partial) {
    fieldDict.set(PDFName.of('T'), PDFHexString.fromText(candidate));
  }

  for (const sub of leafSuffixes) {
    const full = sub ? `${candidate}.${sub}` : candidate;
    docExactPaths.add(full);
    const parts = full.split('.');
    for (let p = 1; p < parts.length; p++) docPrefixPaths.add(parts.slice(0, p).join('.'));
  }
  for (const sub of prefixSuffixes) {
    const full = sub ? `${candidate}.${sub}` : candidate;
    docPrefixPaths.add(full);
    const parts = full.split('.');
    for (let p = 1; p < parts.length; p++) docPrefixPaths.add(parts.slice(0, p).join('.'));
  }
}

function propagateFieldDefaults(context, rootFieldDict, fontRenameMap, fallbackDA, fallbackQ) {
  const visited = new Set();

  const walk = (dict, curFallbackDA, curFallbackQ) => {
    if (!(dict instanceof PDFDict) || visited.has(dict)) return;
    visited.add(dict);

    const kids = context.lookupMaybe(dict.get(PDFName.of('Kids')), PDFArray);
    const childFieldDicts = [];
    if (kids) {
      for (let i = 0; i < kids.size(); i++) {
        const kid = context.lookup(kids.get(i));
        if (kid instanceof PDFDict) childFieldDicts.push(kid);
      }
    }
    const isTerminalField = !childFieldDicts.some(
      kid => kid.has(PDFName.of('T')) || kid.has(PDFName.of('FT'))
    );

    let childFallbackDA = curFallbackDA;
    if (dict.has(PDFName.of('DA'))) {
      if (fontRenameMap.size > 0) {
        const rawDA = getDictString(context, dict, 'DA');
        if (rawDA !== null) {
          const rewritten = rewriteDaFonts(rawDA, fontRenameMap);
          if (rewritten !== rawDA) dict.set(PDFName.of('DA'), PDFString.of(rewritten));
        }
      }
      childFallbackDA = getDictString(context, dict, 'DA') ?? curFallbackDA;
    } else if (curFallbackDA && isTerminalField) {
      dict.set(PDFName.of('DA'), PDFString.of(curFallbackDA));
    }

    let childFallbackQ = curFallbackQ;
    if (dict.has(PDFName.of('Q'))) {
      const qObj = context.lookupMaybe(dict.get(PDFName.of('Q')), PDFNumber);
      childFallbackQ = qObj ? qObj.asNumber() : curFallbackQ;
    } else if (curFallbackQ !== null && isTerminalField) {
      dict.set(PDFName.of('Q'), PDFNumber.of(curFallbackQ));
    }

    for (const kid of childFieldDicts) {
      if (kid.has(PDFName.of('T')) || kid.has(PDFName.of('FT')) || kid.has(PDFName.of('DA'))) {
        walk(kid, childFallbackDA, childFallbackQ);
      }
    }
  };

  walk(rootFieldDict, fallbackDA, fallbackQ);
}

function ensureDestAcroForm(destDoc, state) {
  if (!state.acroFormDict) {
    state.acroFormDict = destDoc.context.obj({ Fields: [] });
    const ref = destDoc.context.register(state.acroFormDict);
    destDoc.catalog.set(PDFName.of('AcroForm'), ref);
  }
  let destFieldsArr = state.acroFormDict.lookupMaybe(PDFName.of('Fields'), PDFArray);
  if (!destFieldsArr) {
    destFieldsArr = destDoc.context.obj([]);
    state.acroFormDict.set(PDFName.of('Fields'), destFieldsArr);
  }
  return destFieldsArr;
}

/**
 * Merges srcDoc's /AcroForm fields, resources (/DR), default appearance (/DA),
 * /NeedAppearances, /CO, /SigFlags, /Q, and any orphan widget fields into destDoc.
 */
function mergeAcroForm(srcDoc, destDoc, copier, copiedPages, state) {
  const srcAcroForm = srcDoc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  if (srcAcroForm) {
    const srcFieldsArr = srcAcroForm.lookupMaybe(PDFName.of('Fields'), PDFArray);
    if (srcFieldsArr && srcFieldsArr.size() > 0) {
      const destFieldsArr = ensureDestAcroForm(destDoc, state);
      const fontRenameMap = mergeAcroFormDR(srcDoc, destDoc, srcAcroForm, state.acroFormDict, copier);

      const rawSrcDA = getDictString(srcDoc.context, srcAcroForm, 'DA');
      const srcDA = rawSrcDA ? rewriteDaFonts(rawSrcDA, fontRenameMap) : null;
      if (srcDA && !state.acroFormDict.has(PDFName.of('DA'))) {
        state.acroFormDict.set(PDFName.of('DA'), PDFString.of(srcDA));
      }
      const destDA = getDictString(destDoc.context, state.acroFormDict, 'DA');

      const srcQObj = srcAcroForm.lookupMaybe(PDFName.of('Q'), PDFNumber);
      const srcQ = srcQObj ? srcQObj.asNumber() : null;
      if (srcQ !== null && !state.acroFormDict.has(PDFName.of('Q'))) {
        state.acroFormDict.set(PDFName.of('Q'), PDFNumber.of(srcQ));
      }
      const destQObj = state.acroFormDict.lookupMaybe(PDFName.of('Q'), PDFNumber);
      const destQ = destQObj ? destQObj.asNumber() : null;

      const needApp = srcAcroForm.lookup(PDFName.of('NeedAppearances'));
      if (needApp === PDFBool.True || needApp?.asBoolean?.() === true) {
        state.acroFormDict.set(PDFName.of('NeedAppearances'), PDFBool.True);
      }

      const sf = srcAcroForm.lookupMaybe(PDFName.of('SigFlags'), PDFNumber);
      if (sf) {
        state.sigFlags |= sf.asNumber();
        state.acroFormDict.set(PDFName.of('SigFlags'), PDFNumber.of(state.sigFlags));
      }

      const docExactPaths = new Set();
      const docPrefixPaths = new Set();
      const needsInheritedDA = Boolean(srcDA && (fontRenameMap.size > 0 || (destDA && srcDA !== destDA)));
      const needsInheritedQ = Boolean(srcQ !== null && destQ !== null && srcQ !== destQ);

      for (let i = 0; i < srcFieldsArr.size(); i++) {
        let destFieldEntry = copier.copy(srcFieldsArr.get(i));
        if (destFieldEntry instanceof PDFDict) {
          destFieldEntry = destDoc.context.register(destFieldEntry);
        }
        if (!(destFieldEntry instanceof PDFRef)) continue;
        const destFieldDict = destDoc.context.lookup(destFieldEntry);
        if (!(destFieldDict instanceof PDFDict)) continue;
        if (state.copiedFieldRefs.has(destFieldEntry.toString())) continue;
        state.copiedFieldRefs.add(destFieldEntry.toString());

        resolveFieldCollision(destDoc.context, destFieldDict, state, docExactPaths, docPrefixPaths);
        propagateFieldDefaults(
          destDoc.context,
          destFieldDict,
          fontRenameMap,
          needsInheritedDA ? srcDA : null,
          needsInheritedQ ? srcQ : null
        );

        destFieldsArr.push(destFieldEntry);
      }

      for (const p of docExactPaths) state.usedExactPaths.add(p);
      for (const p of docPrefixPaths) state.usedPrefixPaths.add(p);

      const srcCO = srcAcroForm.lookupMaybe(PDFName.of('CO'), PDFArray);
      if (srcCO && srcCO.size() > 0) {
        let destCO = state.acroFormDict.lookupMaybe(PDFName.of('CO'), PDFArray);
        if (!destCO) {
          destCO = destDoc.context.obj([]);
          state.acroFormDict.set(PDFName.of('CO'), destCO);
        }
        for (let i = 0; i < srcCO.size(); i++) {
          const copiedCo = copier.copy(srcCO.get(i));
          if (copiedCo instanceof PDFRef && state.copiedFieldRefs.has(copiedCo.toString())) {
            destCO.push(copiedCo);
          }
        }
      }
    }
  }

  // Sweep copied pages for any standalone widget fields omitted from source /AcroForm /Fields
  for (const page of copiedPages) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      const entry = annots.get(i);
      if (entry instanceof PDFRef && state.copiedFieldRefs.has(entry.toString())) continue;
      const dict = destDoc.context.lookup(entry);
      if (!(dict instanceof PDFDict)) continue;
      const subtype = destDoc.context.lookup(dict.get(PDFName.of('Subtype')));
      if (subtype !== PDFName.of('Widget')) continue;
      if (dict.has(PDFName.of('Parent')) || !dict.has(PDFName.of('FT'))) continue;

      let ref = entry;
      if (!(ref instanceof PDFRef)) {
        ref = destDoc.context.register(dict);
        annots.set(i, ref);
      }
      if (state.copiedFieldRefs.has(ref.toString())) continue;
      state.copiedFieldRefs.add(ref.toString());

      const destFieldsArr = ensureDestAcroForm(destDoc, state);
      const docExact = new Set();
      const docPrefix = new Set();
      resolveFieldCollision(destDoc.context, dict, state, docExact, docPrefix);
      for (const p of docExact) state.usedExactPaths.add(p);
      for (const p of docPrefix) state.usedPrefixPaths.add(p);
      destFieldsArr.push(ref);
    }
  }
}

export class MergeOps {
  /**
   * Appends a blank page to the given rawBytes.
   */
  static async appendBlankPage(rawBytes, width = 595.28, height = 841.89) {
    if (!rawBytes) throw new Error('No PDF loaded');
    const doc = await PDFDocument.load(rawBytes);
    doc.addPage([width, height]);
    return await doc.save();
  }

  /**
   * Inserts a blank page after the specified 0-indexed page index into rawBytes.
   */
  static async insertBlankPage(rawBytes, afterPageIndex = null, width = 595.28, height = 841.89) {
    if (!rawBytes) throw new Error('No PDF loaded');
    const doc = await PDFDocument.load(rawBytes);
    const numPages = doc.getPageCount();
    const insertIdx = (afterPageIndex === null || afterPageIndex >= numPages - 1)
      ? numPages
      : Math.max(0, afterPageIndex + 1);
    doc.insertPage(insertIdx, [width, height]);
    return await doc.save();
  }

  /**
   * Duplicates a page at the specified 0-indexed page index in rawBytes.
   */
  static async duplicatePage(rawBytes, pageIndex) {
    if (!rawBytes) throw new Error('No PDF loaded');
    const doc = await PDFDocument.load(rawBytes);
    const numPages = doc.getPageCount();
    const idx = Math.max(0, Math.min(numPages - 1, pageIndex));
    const [copiedPage] = await doc.copyPages(doc, [idx]);
    doc.insertPage(idx + 1, copiedPage);
    return await doc.save();
  }

  /**
   * Merges an external PDF into rawBytes, inheriting outlines, AcroForm fields, and cross-page links.
   */
  static async mergeExternalPdf(rawBytes, externalBytes) {
    if (!rawBytes) throw new Error('No PDF loaded');
    const primaryDoc = await PDFDocument.load(rawBytes);
    const extDoc = await PDFDocument.load(externalBytes);
    const acroState = initAcroFormState(primaryDoc);

    const { copiedPages, destPageRefs, pageRefMap, validDestPageRefSet, copier } =
      await copyPagesWithMapping(extDoc, primaryDoc);
    copiedPages.forEach(p => primaryDoc.addPage(p));

    const namedDests = extractNamedDestinations(extDoc);
    remapCopiedPagesAnnotations(copiedPages, extDoc, primaryDoc, pageRefMap, destPageRefs, validDestPageRefSet, namedDests);
    mergeAcroForm(extDoc, primaryDoc, copier, copiedPages, acroState);

    const extOutlines = extractOutlineTree(extDoc, primaryDoc, copier, pageRefMap, destPageRefs, namedDests);
    appendOutlinesToDoc(primaryDoc, extOutlines);

    return await primaryDoc.save();
  }

  /**
   * Standard merge delegating to mergePdfAdvanced.
   */
  static async mergePdf(fileList, options = {}) {
    return await this.mergePdfAdvanced(fileList, options);
  }

  /**
   * Advanced multi-document merge supporting:
   * - Table of Contents (TOC) page with dot leaders
   * - PDF Outline Bookmark tree (/Outlines) with inherited source outlines
   * - Interactive AcroForm merging with collision resolution
   * - Cross-page /Link annotation preservation & remapping
   * - Cover Page with title & subtitle
   * - Continuous footer page numbering
   */
  static async mergePdfAdvanced(fileList, options = {}) {
    if (!Array.isArray(fileList) || fileList.length === 0) {
      throw new Error('No files provided to merge');
    }

    const finalDoc = await PDFDocument.create();
    const font = await finalDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await finalDoc.embedFont(StandardFonts.HelveticaBold);

    const generateToc = Boolean(options.generateToc);
    const includeBookmarks = options.includeBookmarks !== false;
    const inheritOutlines = options.inheritOutlines !== false;
    const addPageNumbers = Boolean(options.addPageNumbers);
    const addCoverPage = Boolean(options.addCoverPage);

    // Calculate preface page offset for accurate page numbers and destinations
    const docEntries = [];
    let prefacePageCount = 0;
    if (addCoverPage) prefacePageCount++;
    const tocPageCount = generateToc ? Math.ceil(fileList.length / TOC_ROWS_PER_PAGE) : 0;
    prefacePageCount += tocPageCount;

    const acroState = initAcroFormState(finalDoc);
    let runningPageNum = prefacePageCount + 1;

    for (let i = 0; i < fileList.length; i++) {
      const item = fileList[i];
      const bytes = item.bytes || item;
      const u8 = new Uint8Array(bytes);
      const isPdf = u8.length >= 4 && u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46;

      const rawName = item.name || `Document_${i + 1}.pdf`;
      const docTitle = rawName.replace(/\.[^/.]+$/, '').replace(/_/g, ' ');
      const startPageIdx = finalDoc.getPageCount();
      const rotation = item.rotation || 0;

      if (isPdf) {
        const doc = await PDFDocument.load(bytes);
        const { copiedPages, destPageRefs, pageRefMap, validDestPageRefSet, copier } =
          await copyPagesWithMapping(doc, finalDoc);

        for (const page of copiedPages) {
          if (rotation) page.setRotation(degrees((page.getRotation().angle + rotation) % 360));
          finalDoc.addPage(page);
        }

        const namedDests = extractNamedDestinations(doc);
        remapCopiedPagesAnnotations(copiedPages, doc, finalDoc, pageRefMap, destPageRefs, validDestPageRefSet, namedDests);
        mergeAcroForm(doc, finalDoc, copier, copiedPages, acroState);

        const inheritedOutlines = inheritOutlines
          ? extractOutlineTree(doc, finalDoc, copier, pageRefMap, destPageRefs, namedDests)
          : [];

        docEntries.push({
          title: docTitle,
          targetPageNum: runningPageNum,
          startPageIdx: startPageIdx + prefacePageCount,
          pageCount: copiedPages.length,
          firstPageRef: copiedPages[0]?.ref || null,
          inheritedOutlines
        });
        runningPageNum += copiedPages.length;
      } else {
        // Embed image file (PNG or JPG/JPEG)
        const isJpg = (u8[0] === 0xFF && u8[1] === 0xD8) || (item.name && /\.(jpe?g)$/i.test(item.name));
        let embeddedImg;
        try {
          embeddedImg = isJpg ? await finalDoc.embedJpg(bytes) : await finalDoc.embedPng(bytes);
        } catch {
          embeddedImg = isJpg ? await finalDoc.embedPng(bytes) : await finalDoc.embedJpg(bytes);
        }
        const pageW = 595.28;
        const pageH = 841.89;
        const dims = embeddedImg.scale(1.0);
        const scale = Math.min((pageW - 40) / dims.width, (pageH - 40) / dims.height);
        const scaledW = dims.width * scale;
        const scaledH = dims.height * scale;
        const page = finalDoc.addPage([pageW, pageH]);
        if (rotation) page.setRotation(degrees(rotation));
        page.drawImage(embeddedImg, {
          x: (pageW - scaledW) / 2,
          y: (pageH - scaledH) / 2,
          width: scaledW,
          height: scaledH
        });
        docEntries.push({
          title: docTitle,
          targetPageNum: runningPageNum,
          startPageIdx: startPageIdx + prefacePageCount,
          pageCount: 1,
          firstPageRef: page.ref,
          inheritedOutlines: []
        });
        runningPageNum += 1;
      }

      if (typeof options.onProgress === 'function') {
        options.onProgress({
          current: i + 1,
          total: fileList.length,
          item,
          percent: Math.round(((i + 1) / fileList.length) * 100)
        });
      }
    }

    // Insert Table of Contents if requested
    for (let tocIndex = 0; tocIndex < tocPageCount; tocIndex++) {
      const tocPage = finalDoc.insertPage(tocIndex, [595.28, 841.89]);
      const { width, height } = tocPage.getSize();

      // Top decorative header banner
      tocPage.drawRectangle({
        x: 0,
        y: height - 10,
        width,
        height: 10,
        color: rgb(0.188, 0.02, 0.051) // brand primary #30050d
      });

      const tocTitle = options.tocTitle || 'Table of Contents';
      tocPage.drawText(tocTitle, {
        x: 50,
        y: height - 65,
        size: 22,
        font: fontBold,
        color: rgb(0.1, 0.1, 0.1)
      });

      tocPage.drawLine({
        start: { x: 50, y: height - 80 },
        end: { x: width - 50, y: height - 80 },
        thickness: 1.5,
        color: rgb(0.85, 0.85, 0.85)
      });

      let lineY = height - 115;
      const start = tocIndex * TOC_ROWS_PER_PAGE;
      const end = Math.min(start + TOC_ROWS_PER_PAGE, docEntries.length);
      for (let idx = start; idx < end; idx++) {
        const entry = docEntries[idx];
        const numLabel = `${idx + 1}.`;
        const titleText = entry.title.length > 40 ? entry.title.substring(0, 37) + '...' : entry.title;
        const pageLabel = `Page ${entry.targetPageNum}`;

        tocPage.drawText(numLabel, { x: 50, y: lineY, size: 10.5, font: fontBold, color: rgb(0.3, 0.3, 0.3) });
        tocPage.drawText(titleText, { x: 70, y: lineY, size: 10.5, font, color: rgb(0.1, 0.1, 0.1) });

        const titleWidth = font.widthOfTextAtSize(titleText, 10.5);
        const pageWidth = font.widthOfTextAtSize(pageLabel, 10.5);
        const dotStart = 75 + titleWidth + 6;
        const dotEnd = width - 50 - pageWidth - 8;

        if (dotEnd > dotStart) {
          const dots = '.'.repeat(Math.floor((dotEnd - dotStart) / 4));
          tocPage.drawText(dots, { x: dotStart, y: lineY, size: 10, font, color: rgb(0.65, 0.65, 0.65) });
        }

        tocPage.drawText(pageLabel, { x: width - 50 - pageWidth, y: lineY, size: 10.5, font: fontBold, color: rgb(0.188, 0.02, 0.051) });
        lineY -= 26;
      }
    }

    // Insert Cover Page if requested
    if (addCoverPage) {
      const coverPage = finalDoc.insertPage(0, [595.28, 841.89]);
      const { width, height } = coverPage.getSize();

      coverPage.drawRectangle({
        x: 0,
        y: height - 180,
        width,
        height: 180,
        color: rgb(0.188, 0.02, 0.051)
      });

      const coverTitle = options.coverTitle || 'Combined Document Package';
      const coverSubtitle = options.coverSubtitle || 'Compiled with LetsEdit PDF Studio';
      const coverAuthor = options.coverAuthor || 'PDF Studio Document Engine';

      coverPage.drawText(coverTitle, {
        x: 50,
        y: height - 90,
        size: 24,
        font: fontBold,
        color: rgb(1, 1, 1)
      });

      coverPage.drawText(coverSubtitle, {
        x: 50,
        y: height - 125,
        size: 13,
        font,
        color: rgb(0.9, 0.85, 0.85)
      });

      coverPage.drawText(`Date Compiled: ${new Date().toLocaleDateString()}`, {
        x: 50,
        y: 80,
        size: 10,
        font,
        color: rgb(0.45, 0.45, 0.45)
      });
      coverPage.drawText(`Prepared By: ${coverAuthor}`, {
        x: 50,
        y: 65,
        size: 10,
        font,
        color: rgb(0.45, 0.45, 0.45)
      });
    }

    // Inject PDF Outline Bookmarks (top-level document bookmarks when includeBookmarks !== false,
    // plus inherited source PDF outline trees)
    try {
      const allPages = finalDoc.getPages();
      let rootOutlineNodes = [];
      if (includeBookmarks && docEntries.length > 0 && allPages.length > 0) {
        rootOutlineNodes = docEntries.map((entry) => {
          const fallbackPage = allPages[Math.min(entry.startPageIdx, allPages.length - 1)];
          const targetRef = entry.firstPageRef || fallbackPage?.ref;
          return {
            title: entry.title,
            dest: targetRef ? finalDoc.context.obj([targetRef, PDFName.of('Fit')]) : null,
            action: null,
            color: null,
            flags: null,
            closed: false,
            children: entry.inheritedOutlines || []
          };
        });
      } else if (!includeBookmarks && inheritOutlines) {
        rootOutlineNodes = docEntries.flatMap(entry => entry.inheritedOutlines || []);
      }

      if (rootOutlineNodes.length > 0) {
        writeOutlinesRoot(finalDoc, rootOutlineNodes);
      }
    } catch (bookmarkErr) {
      console.warn('PDF Outline bookmark generation skipped:', bookmarkErr);
    }

    // Continuous page numbering
    if (addPageNumbers) {
      const allPages = finalDoc.getPages();
      const totalPages = allPages.length;
      const startNumberingIndex = prefacePageCount;

      for (let i = startNumberingIndex; i < totalPages; i++) {
        const page = allPages[i];
        const { width } = page.getSize();
        const pageLabel = `Page ${i + 1 - startNumberingIndex} of ${totalPages - startNumberingIndex}`;
        const labelWidth = font.widthOfTextAtSize(pageLabel, 9);
        page.drawText(pageLabel, {
          x: (width - labelWidth) / 2,
          y: 20,
          size: 9,
          font,
          color: rgb(0.35, 0.35, 0.35)
        });
      }
    }

    return await finalDoc.save();
  }

  /**
   * Reorders, deletes, and rotates pages in a PDF document according to pageList.
   */
  static async organizePages(rawBytes, pageList) {
    if (!rawBytes) throw new Error('No PDF loaded to organize');
    if (!Array.isArray(pageList) || pageList.length === 0) {
      throw new Error('No pages specified to organize');
    }

    const srcDoc = await PDFDocument.load(rawBytes);
    const totalPages = srcDoc.getPageCount();
    const finalDoc = await PDFDocument.create();

    const items = pageList.map(item => {
      if (typeof item === 'number') {
        return { index: item, rotation: 0 };
      }
      return {
        index: typeof item.index === 'number' ? item.index : 0,
        rotation: parseInt(item.rotation, 10) || 0
      };
    }).filter(item => item.index >= 0 && item.index < totalPages);

    if (items.length === 0) {
      throw new Error('All pages in organize list were out of bounds');
    }

    const indicesToCopy = items.map(it => it.index);
    const copiedPages = await finalDoc.copyPages(srcDoc, indicesToCopy);

    for (let i = 0; i < copiedPages.length; i++) {
      const page = copiedPages[i];
      const rot = items[i].rotation;
      if (rot !== 0) {
        const curRot = page.getRotation().angle;
        page.setRotation(degrees((curRot + rot) % 360));
      }
      finalDoc.addPage(page);
    }

    return await finalDoc.save();
  }
}
