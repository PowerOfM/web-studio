/**
 * Web Studio Visual Bridge (v4 — Multi-Site)
 * Served directly from Web Studio (/bridge.js) and loaded dynamically by client
 * websites ONLY when embedded inside an authorized Web Studio iframe.
 *
 * Features:
 * - Zero-layout-shift inline editing with hovering formatting toolbar
 * - Floating "Change Background Photo" buttons on hero & CTA background sections
 * - Generic collection pills + optional site-specific DOM renderers via window.__WEB_STUDIO_SITE__
 * - Live evaluation of [data-show-if] conditional blocks & live CSS preview
 */
(function () {
  if (window.self === window.top) return;

  let editorMode = "edit"; // "edit" | "navigate"
  let activeEditEl = null;
  let hoverOutline = null;
  let hoverBadge = null;
  let floatingToolbar = null;
  const lastCollectionSigs = {};

  // Official Remix Icon SVGs (24x24 viewBox, fill-based)
  const ICON_LIST_SVG =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 4H21V6H8V4ZM4.5 6.5C3.67157 6.5 3 5.82843 3 5C3 4.17157 3.67157 3.5 4.5 3.5C5.32843 3.5 6 4.17157 6 5C6 5.82843 5.32843 6.5 4.5 6.5ZM4.5 13.5C3.67157 13.5 3 12.8284 3 12C3 11.1716 3.67157 10.5 4.5 10.5C5.32843 10.5 6 11.1716 6 12C6 12.8284 5.32843 13.5 4.5 13.5ZM4.5 20.4C3.67157 20.4 3 19.7284 3 18.9C3 18.0716 3.67157 17.4 4.5 17.4C5.32843 17.4 6 18.0716 6 18.9C6 19.7284 5.32843 20.4 4.5 20.4ZM8 11H21V13H8V11ZM8 18H21V20H8V18Z"/></svg>';
  const ICON_MEDIA_IMAGE_SVG =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M2.9918 21C2.44405 21 2 20.5551 2 20.0066V3.9934C2 3.44476 2.45531 3 2.9918 3H21.0082C21.556 3 22 3.44495 22 3.9934V20.0066C22 20.5552 21.5447 21 21.0082 21H2.9918ZM20 15V5H4V19L14 9L20 15ZM20 17.8284L14 11.8284L6.82843 19H20V17.8284ZM8 11C6.89543 11 6 10.1046 6 9C6 7.89543 6.89543 7 8 7C9.10457 7 10 7.89543 10 9C10 10.1046 9.10457 11 8 11Z"/></svg>';
  const ICON_CHECK_SVG =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M9.9997 15.1709L19.1921 5.97852L20.6063 7.39273L9.9997 17.9993L3.63574 11.6354L5.04996 10.2212L9.9997 15.1709Z"/></svg>';

  function getSiteConfig() {
    return window.__WEB_STUDIO_SITE__ || {};
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function notifyParent(type, payload) {
    window.parent.postMessage(
      Object.assign({ source: "web-studio-bridge", type }, payload || {}),
      "*"
    );
  }

  function isAssetOrExternalHref(href) {
    if (!href) return true;
    if (
      href.startsWith("mailto:") ||
      href.startsWith("tel:") ||
      href.startsWith("http://") ||
      href.startsWith("https://") ||
      href.startsWith("#")
    ) {
      return true;
    }
    if (href.startsWith("/assets/") || href.startsWith("/favicon")) {
      return true;
    }
    if (
      /\.(jpe?g|png|webp|gif|svg|pdf|ico|xml|webmanifest)(\?.*)?$/i.test(href)
    ) {
      return true;
    }
    return false;
  }

  function ensureOverlayUI() {
    if (hoverOutline) return;

    const style = document.createElement("style");
    style.id = "web-studio-bridge-styles";
    style.textContent = `
      body.web-studio-active [data-edit] {
        cursor: pointer;
      }
      body.web-studio-active [data-edit][contenteditable="true"] {
        cursor: text;
        outline: 2px solid #2563eb !important;
        outline-offset: 4px;
        border-radius: 4px;
      }
      body.web-studio-active [data-edit-collection] {
        position: relative;
      }
      .we-collection-bar {
        display: none;
        position: absolute;
        top: -14px;
        right: 12px;
        z-index: 2147483640;
        background: #0f172a;
        color: #ffffff;
        font: 600 11px/1 system-ui, -apple-system, sans-serif;
        padding: 5px 10px;
        border-radius: 999px;
        box-shadow: 0 4px 12px rgba(15, 23, 42, 0.25);
        cursor: pointer;
        border: 1px solid rgba(255,255,255,0.18);
        align-items: center;
        gap: 6px;
        transition: transform 0.12s ease, background 0.12s ease;
      }
      .we-collection-bar:hover {
        background: #1d4ed8;
        transform: translateY(-1px);
      }
      body.web-studio-active .we-collection-bar {
        display: inline-flex;
      }
      .we-bg-photo-btn {
        display: none;
        position: absolute;
        bottom: 14px;
        right: 16px;
        z-index: 30;
        background: rgba(15, 23, 42, 0.86);
        backdrop-filter: blur(6px);
        color: #ffffff;
        font: 600 12px/1 system-ui, -apple-system, sans-serif;
        padding: 7px 12px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.28);
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.3);
        cursor: pointer;
        align-items: center;
        gap: 6px;
        transition: background 0.12s ease, transform 0.12s ease;
      }
      .we-bg-photo-btn:hover {
        background: #1d4ed8;
        border-color: #93c5fd;
        transform: translateY(-1px);
      }
      body.web-studio-active .we-bg-photo-btn {
        display: inline-flex;
      }
      body.web-studio-active [data-edit-collection="gallery"] [data-edit-item] {
        cursor: pointer;
        position: relative;
      }
      #__we-hover-box {
        position: fixed;
        pointer-events: none;
        z-index: 2147483645;
        border: 2px solid #3b82f6;
        border-radius: 6px;
        background: rgba(59, 130, 246, 0.04);
        display: none;
      }
      #__we-hover-badge {
        position: fixed;
        pointer-events: none;
        z-index: 2147483646;
        background: #1d4ed8;
        color: #ffffff;
        font: 600 11px/1.2 system-ui, -apple-system, sans-serif;
        padding: 3px 8px;
        border-radius: 4px;
        white-space: nowrap;
        box-shadow: 0 2px 6px rgba(0,0,0,0.22);
        display: none;
      }
      #__we-float-toolbar {
        position: fixed;
        z-index: 2147483647;
        background: #0f172a;
        color: #f8fafc;
        border: 1px solid #334155;
        border-radius: 8px;
        padding: 4px 6px;
        display: none;
        align-items: center;
        gap: 3px;
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.35);
        font: 600 12px/1 system-ui, -apple-system, sans-serif;
      }
      #__we-float-toolbar button {
        background: transparent;
        border: none;
        color: #e2e8f0;
        padding: 5px 7px;
        border-radius: 5px;
        font: inherit;
        cursor: pointer;
      }
      #__we-float-toolbar button:hover {
        background: #1e293b;
        color: #ffffff;
      }
      #__we-float-toolbar .we-sep {
        width: 1px;
        height: 16px;
        background: #334155;
        margin: 0 2px;
      }
    `;
    document.head.appendChild(style);

    hoverOutline = document.createElement("div");
    hoverOutline.id = "__we-hover-box";
    document.body.appendChild(hoverOutline);

    hoverBadge = document.createElement("div");
    hoverBadge.id = "__we-hover-badge";
    document.body.appendChild(hoverBadge);

    floatingToolbar = document.createElement("div");
    floatingToolbar.id = "__we-float-toolbar";
    floatingToolbar.addEventListener("mousedown", function (e) {
      e.preventDefault();
    });
    document.body.appendChild(floatingToolbar);

    document.body.classList.add("web-studio-active");
    mountCollectionPills();
    mountBackgroundImageButtons();
  }

  function formatCollectionLabel(colId, container) {
    const attrLabel = container.getAttribute("data-edit-collection-label");
    if (attrLabel) return attrLabel;
    const labels = getSiteConfig().collectionLabels || {};
    if (labels[colId]) return labels[colId];
    return colId
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function mountCollectionPills() {
    document.querySelectorAll("[data-edit-collection]").forEach((container) => {
      if (container.querySelector(":scope > .we-collection-bar")) return;
      const colId = container.getAttribute("data-edit-collection") || "";
      const label = formatCollectionLabel(colId, container);
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "we-collection-bar";
      pill.innerHTML = `${ICON_LIST_SVG}<span>Manage ${escapeHtml(label)}</span>`;
      pill.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        notifyParent("OPEN_COLLECTION", { collection: colId });
      });
      container.insertBefore(pill, container.firstChild);
    });
  }

  /**
   * Detects background images covered by gradient/content overlays (e.g. hero, CTA)
   * and mounts a floating "Change Background Photo" button in the section corner.
   */
  function mountBackgroundImageButtons() {
    document
      .querySelectorAll('img[data-edit][data-edit-type="image"]')
      .forEach((img) => {
        const parent = img.parentElement;
        if (!parent) return;
        const parentStyle = window.getComputedStyle(parent);
        const imgStyle = window.getComputedStyle(img);
        const isBackgroundLayer =
          parentStyle.position === "absolute" ||
          imgStyle.position === "absolute" ||
          parent.className.includes("-bg");

        if (!isBackgroundLayer) return;

        const section =
          img.closest("section") || parent.parentElement || parent;
        if (!section || section.querySelector(":scope > .we-bg-photo-btn")) {
          return;
        }

        if (window.getComputedStyle(section).position === "static") {
          section.style.position = "relative";
        }

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "we-bg-photo-btn";
        btn.innerHTML = `${ICON_MEDIA_IMAGE_SVG}<span>Change Background Photo</span>`;
        btn.addEventListener("click", function (e) {
          e.preventDefault();
          e.stopPropagation();
          finishInlineEdit();
          notifyParent("IMAGE_CLICKED", {
            editKey: img.getAttribute("data-edit"),
            currentValue: img.getAttribute("src") || "",
          });
        });
        section.appendChild(btn);
      });
  }

  function positionFloatingToolbar(el) {
    if (!floatingToolbar || !el) return;
    const editType = el.getAttribute("data-edit-type") || "text";
    if (editType === "text") {
      floatingToolbar.style.display = "none";
      return;
    }

    floatingToolbar.innerHTML = "";
    const addBtn = (label, title, onClick) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = label;
      btn.title = title;
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        onClick();
        emitCurrentInlineValue(el);
      });
      floatingToolbar.appendChild(btn);
    };
    const addSep = () => {
      const s = document.createElement("span");
      s.className = "we-sep";
      floatingToolbar.appendChild(s);
    };

    addBtn("B", "Bold", () => document.execCommand("bold"));
    addBtn("I", "Italic", () => document.execCommand("italic"));
    addBtn("Link", "Insert Link", () => {
      const url = prompt(
        "Link URL (e.g. /contact or https://...):",
        "https://"
      );
      if (url) document.execCommand("createLink", false, url);
    });

    if (editType === "html") {
      addBtn("↵ Break", "Insert line break", () =>
        document.execCommand("insertHTML", false, "<br />")
      );
    }

    addSep();
    const doneBtn = document.createElement("button");
    doneBtn.type = "button";
    doneBtn.innerHTML = `${ICON_CHECK_SVG}<span>Done</span>`;
    doneBtn.style.display = "inline-flex";
    doneBtn.style.alignItems = "center";
    doneBtn.style.gap = "4px";
    doneBtn.style.color = "#4ade80";
    doneBtn.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      finishInlineEdit();
    });
    floatingToolbar.appendChild(doneBtn);

    const rect = el.getBoundingClientRect();
    floatingToolbar.style.display = "flex";
    const topPos = rect.top > 50 ? rect.top - 42 : rect.bottom + 8;
    floatingToolbar.style.top = `${Math.max(6, topPos)}px`;
    floatingToolbar.style.left = `${Math.max(
      8,
      Math.min(window.innerWidth - 280, rect.left)
    )}px`;
  }

  function friendlyLabel(editKey, editType) {
    if (editType === "image") return "Click to change photo";
    if (editType === "markdown") return "Click to edit section content";
    const prop =
      ((editKey || "").split("#")[1] || "").split(".").pop() || "text";
    return `Click to edit ${prop}`;
  }

  function positionOverlay(el, customLabel) {
    if (!hoverOutline || !hoverBadge || !el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      hideOverlay();
      return;
    }
    hoverOutline.style.display = "block";
    hoverOutline.style.top = `${rect.top - 2}px`;
    hoverOutline.style.left = `${rect.left - 2}px`;
    hoverOutline.style.width = `${rect.width + 4}px`;
    hoverOutline.style.height = `${rect.height + 4}px`;

    hoverBadge.textContent =
      customLabel ||
      friendlyLabel(
        el.getAttribute("data-edit"),
        el.getAttribute("data-edit-type") || "text"
      );
    hoverBadge.style.display = "block";
    hoverBadge.style.top = `${Math.max(4, rect.top - 24)}px`;
    hoverBadge.style.left = `${Math.max(4, rect.left)}px`;
  }

  function hideOverlay() {
    if (hoverOutline) hoverOutline.style.display = "none";
    if (hoverBadge) hoverBadge.style.display = "none";
  }

  function collectEditables() {
    const items = [];
    document.querySelectorAll("[data-edit]").forEach((el) => {
      const editKey = el.getAttribute("data-edit");
      const editType = el.getAttribute("data-edit-type") || "text";
      if (editKey) {
        items.push({ editKey, editType, tagName: el.tagName.toLowerCase() });
      }
    });
    return items;
  }

  function collectConditions() {
    const keys = new Set();
    document.querySelectorAll("[data-show-if]").forEach((el) => {
      const expr = el.getAttribute("data-show-if") || "";
      const key = expr.split(/==|!=/)[0];
      if (key) keys.add(key.trim());
    });
    return Array.from(keys);
  }

  function applyConditions(valuesMap) {
    if (!valuesMap) return;
    document.querySelectorAll("[data-show-if]").forEach((el) => {
      const expr = el.getAttribute("data-show-if") || "";
      if (expr.includes("!=")) {
        const [key, expected] = expr.split("!=");
        const actual = valuesMap[key.trim()];
        if (actual !== undefined) {
          el.hidden = String(actual) === expected.trim();
        }
      } else if (expr.includes("==")) {
        const [key, expected] = expr.split("==");
        const actual = valuesMap[key.trim()];
        if (actual !== undefined) {
          el.hidden = String(actual) !== expected.trim();
        }
      }
    });
  }

  function emitCurrentInlineValue(editable) {
    const editKey = editable.getAttribute("data-edit");
    const editType = editable.getAttribute("data-edit-type") || "text";
    const value =
      editType === "html" ? editable.innerHTML : editable.innerText;

    document
      .querySelectorAll(`[data-edit="${CSS.escape(editKey)}"]`)
      .forEach((el) => {
        if (el === editable) return;
        if (editType === "html") {
          el.innerHTML = editable.innerHTML;
        } else {
          el.textContent = value;
        }
      });

    notifyParent("INLINE_EDIT", { editKey, editType, value });
  }

  function finishInlineEdit() {
    if (!activeEditEl) return;
    activeEditEl.removeAttribute("contenteditable");
    activeEditEl = null;
    if (floatingToolbar) floatingToolbar.style.display = "none";
  }

  /**
   * Rewrites data-edit / data-edit-item attributes on a cloned item node
   * from oldItemKey (e.g. "src/data/events/01-old.md" or "src/data/list.json#0")
   * to newItemKey so newly added items inherit the page's exact HTML & CSS.
   */
  function rewriteClonedItemKeys(node, oldItemKey, newItemKey) {
    node.setAttribute("data-edit-item", newItemKey);
    const oldIsIndex = oldItemKey.includes("#");
    const targets = [
      ...(node.hasAttribute("data-edit") ? [node] : []),
      ...Array.from(node.querySelectorAll("[data-edit]")),
    ];
    targets.forEach((el) => {
      const editAttr = el.getAttribute("data-edit");
      if (!editAttr) return;
      if (oldIsIndex) {
        if (editAttr === oldItemKey || editAttr.startsWith(oldItemKey + ".")) {
          el.setAttribute(
            "data-edit",
            newItemKey + editAttr.slice(oldItemKey.length)
          );
        }
      } else if (editAttr.startsWith(oldItemKey + "#")) {
        el.setAttribute(
          "data-edit",
          newItemKey + editAttr.slice(oldItemKey.length)
        );
      }
    });
  }

  /**
   * Generic DOM fallback for any [data-edit-collection="<id>"] container without
   * a site-specific renderer: reorders existing [data-edit-item] nodes in place,
   * removes deleted items, and clones a sibling (or <template data-edit-template>)
   * for newly added items. Field values on cloned items are populated by APPLY_PATCHES.
   */
  function syncGenericCollectionContainer(container, items) {
    if (!container || (activeEditEl && container.contains(activeEditEl))) {
      return false;
    }

    const existingNodes = Array.from(
      container.querySelectorAll("[data-edit-item]")
    ).filter((el) => el.closest("[data-edit-collection]") === container);

    const existingMap = new Map();
    existingNodes.forEach((el) => {
      const key = el.getAttribute("data-edit-item");
      if (key && !existingMap.has(key)) existingMap.set(key, el);
    });

    // Capture a reusable template node on first sync (survives deleting all items)
    if (!container.__wsItemTemplate) {
      const tpl = container.querySelector(":scope > template[data-edit-template]");
      if (tpl && tpl.content && tpl.content.firstElementChild) {
        container.__wsItemTemplate = tpl.content.firstElementChild.cloneNode(true);
      } else if (existingNodes.length > 0) {
        container.__wsItemTemplate = existingNodes[0].cloneNode(true);
      }
    }

    const itemParent =
      existingNodes.length > 0
        ? existingNodes[0].parentElement || container
        : container;
    const templateNode = container.__wsItemTemplate || null;
    const templateKey = templateNode
      ? templateNode.getAttribute("data-edit-item") || ""
      : "";

    const desiredKeys = items
      .map((it) => (it && (it.itemKey || it.filePath)) || "")
      .filter(Boolean);

    // Nothing to reconcile if no nodes exist and no template is available
    if (existingNodes.length === 0 && !templateNode) return false;

    const currentOrder = existingNodes.map(
      (el) => el.getAttribute("data-edit-item") || ""
    );
    const sameOrderAndKeys =
      currentOrder.length === desiredKeys.length &&
      currentOrder.every((k, i) => k === desiredKeys[i]);
    if (sameOrderAndKeys) return false;

    const nextNodes = [];
    desiredKeys.forEach((key) => {
      if (existingMap.has(key)) {
        nextNodes.push(existingMap.get(key));
      } else if (templateNode && templateKey) {
        const clone = templateNode.cloneNode(true);
        rewriteClonedItemKeys(clone, templateKey, key);
        nextNodes.push(clone);
      }
    });

    // Remove stale nodes that are no longer in items
    const desiredSet = new Set(desiredKeys);
    existingNodes.forEach((el) => {
      const k = el.getAttribute("data-edit-item") || "";
      if (!desiredSet.has(k) && el.parentElement) {
        el.parentElement.removeChild(el);
      }
    });

    // Append in desired order (moves existing nodes without destroying listeners/styles)
    nextNodes.forEach((node) => {
      itemParent.appendChild(node);
    });

    return true;
  }

  /**
   * Synchronizes live collections from Web Studio.
   * Uses an optional site-specific renderer from window.__WEB_STUDIO_SITE__.collectionRenderers
   * when registered; otherwise falls back to generic DOM reorder/delete/clone sync.
   */
  function syncDynamicCollections(payload) {
    if (!payload) return;
    const renderers = getSiteConfig().collectionRenderers || {};
    let domReplaced = false;

    const ctx = {
      escapeHtml,
      activeEditEl,
    };

    Object.keys(payload).forEach((key) => {
      const items = payload[key];
      if (!Array.isArray(items)) return;

      const sig = JSON.stringify(items);
      if (sig === lastCollectionSigs[key]) return;

      const renderFn = renderers[key];
      if (typeof renderFn === "function") {
        if (renderFn(items, ctx)) {
          lastCollectionSigs[key] = sig;
          domReplaced = true;
        }
        return;
      }

      // Skip helper keys (like calendarGroups) and gallery (handled by SYNC_GALLERY)
      if (key === "gallery" || key.endsWith("Groups")) return;

      const containers = document.querySelectorAll(
        `[data-edit-collection="${CSS.escape(key)}"]`
      );
      if (!containers.length) return;

      let containerChanged = false;
      containers.forEach((container) => {
        if (syncGenericCollectionContainer(container, items)) {
          containerChanged = true;
        }
      });
      lastCollectionSigs[key] = sig;
      if (containerChanged) {
        domReplaced = true;
      }
    });

    if (domReplaced) {
      mountCollectionPills();
      notifyParent("EDITABLES_UPDATED", { editables: collectEditables() });
    }
  }

  document.addEventListener("mousemove", function (e) {
    if (editorMode !== "edit") {
      hideOverlay();
      return;
    }
    if (!(e.target instanceof Element)) return;
    if (
      e.target.closest("#__we-float-toolbar") ||
      e.target.closest(".we-collection-bar") ||
      e.target.closest(".we-bg-photo-btn")
    ) {
      hideOverlay();
      return;
    }

    const target = e.target.closest("[data-edit]");
    if (target) {
      if (target === activeEditEl) {
        hideOverlay();
        return;
      }
      ensureOverlayUI();
      positionOverlay(target);
      return;
    }

    const galleryItem = e.target.closest(
      '[data-edit-collection="gallery"] [data-edit-item]'
    );
    if (galleryItem) {
      ensureOverlayUI();
      positionOverlay(galleryItem, "Gallery Photo • Click to select in sidebar");
      return;
    }

    hideOverlay();
  });

  document.addEventListener(
    "scroll",
    function () {
      hideOverlay();
      if (activeEditEl) positionFloatingToolbar(activeEditEl);
    },
    { passive: true }
  );

  document.addEventListener(
    "click",
    function (e) {
      if (!(e.target instanceof Element)) return;
      if (
        e.target.closest("#__we-float-toolbar") ||
        e.target.closest(".we-collection-bar") ||
        e.target.closest(".we-bg-photo-btn")
      ) {
        return;
      }

      if (editorMode === "edit") {
        const editable = e.target.closest("[data-edit]");
        if (editable) {
          e.preventDefault();
          e.stopPropagation();

          const editKey = editable.getAttribute("data-edit");
          const editType = editable.getAttribute("data-edit-type") || "text";

          if (editType === "image") {
            finishInlineEdit();
            notifyParent("IMAGE_CLICKED", {
              editKey,
              currentValue: editable.getAttribute("src") || "",
            });
            return;
          }

          if (editType === "markdown") {
            finishInlineEdit();
            hideOverlay();
            const rect = editable.getBoundingClientRect();
            notifyParent("MARKDOWN_CLICKED", {
              editKey,
              rect: {
                top: rect.top,
                left: rect.left,
                width: rect.width,
                height: rect.height,
              },
            });
            return;
          }

          if (activeEditEl && activeEditEl !== editable) {
            finishInlineEdit();
          }
          activeEditEl = editable;
          editable.setAttribute("contenteditable", "true");
          editable.focus();
          hideOverlay();
          positionFloatingToolbar(editable);
          return;
        }

        const collectionItem = e.target.closest("[data-edit-item]");
        if (collectionItem) {
          const collectionContainer = collectionItem.closest(
            "[data-edit-collection]"
          );
          const colId = collectionContainer
            ? collectionContainer.getAttribute("data-edit-collection")
            : null;
          if (colId === "gallery") {
            e.preventDefault();
            e.stopPropagation();
          }
          notifyParent("COLLECTION_ITEM_SELECTED", {
            collection: colId,
            itemKey: collectionItem.getAttribute("data-edit-item"),
          });
          if (colId === "gallery") return;
        }

        const link = e.target.closest("a[href]");
        if (link) {
          const href = link.getAttribute("href") || "";
          if (isAssetOrExternalHref(href)) {
            e.preventDefault();
            return;
          }
          if (href.startsWith("/") && !e.metaKey && !e.ctrlKey) {
            e.preventDefault();
            finishInlineEdit();
            notifyParent("NAVIGATE_REQUEST", { href });
          }
        }
      }
    },
    true
  );

  document.addEventListener("input", function (e) {
    if (!(e.target instanceof Element)) return;
    const editable = e.target.closest('[data-edit][contenteditable="true"]');
    if (!editable) return;
    emitCurrentInlineValue(editable);
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && activeEditEl) {
      activeEditEl.blur();
      finishInlineEdit();
    }
    if (
      e.key === "Enter" &&
      activeEditEl &&
      (activeEditEl.getAttribute("data-edit-type") || "text") === "text" &&
      !e.shiftKey
    ) {
      e.preventDefault();
      activeEditEl.blur();
      finishInlineEdit();
    }
  });

  document.addEventListener("focusout", function (e) {
    if (activeEditEl && e.target === activeEditEl) {
      setTimeout(() => {
        if (
          document.activeElement &&
          document.activeElement.closest &&
          document.activeElement.closest("#__we-float-toolbar")
        ) {
          return;
        }
        finishInlineEdit();
      }, 80);
    }
  });

  window.addEventListener("message", function (event) {
    const msg = event.data;
    if (!msg || msg.target !== "web-studio-bridge") return;

    ensureOverlayUI();
    mountCollectionPills();
    mountBackgroundImageButtons();

    if (msg.type === "SET_MODE") {
      editorMode = msg.mode === "navigate" ? "navigate" : "edit";
      finishInlineEdit();
      hideOverlay();
      document.body.classList.toggle(
        "web-studio-active",
        editorMode === "edit"
      );
    } else if (msg.type === "PING") {
      notifyParent("BRIDGE_READY", {
        pathname: window.location.pathname,
        title: document.title,
        editables: collectEditables(),
        conditionKeys: collectConditions(),
      });
    } else if (msg.type === "SYNC_COLLECTIONS") {
      syncDynamicCollections(msg.collections);
    } else if (msg.type === "APPLY_PATCHES") {
      const patches = Array.isArray(msg.patches) ? msg.patches : [];
      patches.forEach((p) => {
        if (!p || !p.editKey) return;
        const nodes = document.querySelectorAll(
          `[data-edit="${CSS.escape(p.editKey)}"]`
        );
        nodes.forEach((node) => {
          if (node === activeEditEl) return;
          const t = p.editType || node.getAttribute("data-edit-type") || "text";
          if (t === "image") {
            node.setAttribute("src", p.value);
          } else if (t === "markdown") {
            node.innerHTML =
              p.renderedHtml != null ? p.renderedHtml : p.value;
          } else if (t === "html") {
            node.innerHTML = p.value;
          } else {
            node.textContent = p.value;
          }
        });
      });
      if (msg.conditions) {
        applyConditions(msg.conditions);
      }
    } else if (msg.type === "SYNC_GALLERY") {
      const galleryGrid = document.querySelector(
        '[data-edit-collection="gallery"]'
      );
      if (galleryGrid && Array.isArray(msg.items)) {
        const pill = galleryGrid.querySelector(":scope > .we-collection-bar");
        galleryGrid.innerHTML = "";
        if (pill) galleryGrid.appendChild(pill);
        msg.items.forEach((item) => {
          const a = document.createElement("a");
          a.href = item.publicUrl;
          a.className = "gallery-item";
          a.setAttribute("data-edit-item", item.repoPath);
          const img = document.createElement("img");
          img.src = item.previewSrc;
          img.alt = "";
          img.loading = "lazy";
          a.appendChild(img);
          galleryGrid.appendChild(a);
        });
      }
    } else if (msg.type === "APPLY_CSS") {
      const { path, cssText } = msg;
      if (!path) return;
      let tag = document.querySelector(
        `style[data-we-css="${CSS.escape(path)}"]`
      );
      if (!tag) {
        tag = document.createElement("style");
        tag.setAttribute("data-we-css", path);
        document.head.appendChild(tag);
      }
      tag.textContent = cssText || "";
    }
  });

  function init() {
    ensureOverlayUI();
    notifyParent("BRIDGE_READY", {
      pathname: window.location.pathname,
      title: document.title,
      editables: collectEditables(),
      conditionKeys: collectConditions(),
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
