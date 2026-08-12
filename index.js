const { Plugin, openTab, showMessage, getFrontend, getAllEditor, fetchSyncPost } = require("siyuan");

const STORAGE_FILE = "quick-access.json";
const DOCK_TYPE = "siyuan-plugin-quick-access-dock";
const PIN_ATTR = "data-sqa-pin";

async function apiPost(url, data = {}) {
    if (typeof fetchSyncPost === "function") {
        return fetchSyncPost(url, data);
    }
    const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
    });
    return resp.json();
}

const ICONS = `
<symbol id="iconSQALightning" viewBox="0 0 24 24">
  <path d="M13 3.2 5.2 13.8c-.25.34-.01.85.42.85h5.05l-.95 6.15c-.1.66.74 1.05 1.2.55L19.9 10.2c.28-.35.03-.9-.42-.9h-5.2l1.05-5.45c.12-.64-.72-1.03-1.18-.55L13 3.2z" fill="currentColor"></path>
</symbol>
<symbol id="iconSQARefresh" viewBox="0 0 24 24">
  <path d="M17.65 6.35A7.95 7.95 0 0 0 12 4a8 8 0 1 0 7.75 10h-2.1A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z" fill="currentColor"></path>
</symbol>
<symbol id="iconSQAClose" viewBox="0 0 24 24">
  <path d="M18.3 5.71 12 12.01 5.7 5.7 4.29 7.11 10.59 13.4 4.29 19.7l1.41 1.41L12 14.82l6.29 6.29 1.41-1.41-6.29-6.3 6.3-6.28z" fill="currentColor"></path>
</symbol>
`;

const DEFAULT_EMOJI = ["📄", "📝", "📒", "📌", "✨", "💡", "🗂️", "⭐"];

function svgUse(id, className = "") {
    const cls = className ? ` class="${className}"` : "";
    return `<svg${cls}><use xlink:href="#${id}"></use></svg>`;
}

module.exports = class QuickAccessPlugin extends Plugin {
    items = [];
    dockRoot = null;
    currentRootId = "";
    isMobile = false;

    async onload() {
        const frontend = getFrontend();
        this.isMobile = frontend === "mobile" || frontend === "browser-mobile";

        this.addIcons(ICONS);
        await this.loadItems();

        this.addCommand({
            langKey: "pin",
            hotkey: "",
            callback: () => this.toggleCurrentDocument(),
        });

        this.eventBus.on("loaded-protyle-static", this.onProtyleEvent);
        this.eventBus.on("switch-protyle", this.onProtyleEvent);
        this.eventBus.on("ws-main", this.onWsMain);

        this.addDock({
            config: {
                position: "LeftTop",
                size: { width: 232, height: 0 },
                icon: "iconSQALightning",
                title: this.i18n.dockTitle,
                hotkey: "⌥⌘Q",
            },
            data: { plugin: this },
            type: DOCK_TYPE,
            init() {
                this.data.plugin.mountDock(this.element);
            },
            destroy() {
                this.data.plugin.dockRoot = null;
            },
        });

        this.addTopBar({
            icon: "iconSQALightning",
            title: this.i18n.topBarTitle,
            position: "right",
            callback: () => this.toggleCurrentDocument(),
        });
    }

    onLayoutReady() {
        this.refreshAllPinButtons();
        this.renderDock();
    }

    onunload() {
        this.eventBus.off("loaded-protyle-static", this.onProtyleEvent);
        this.eventBus.off("switch-protyle", this.onProtyleEvent);
        this.eventBus.off("ws-main", this.onWsMain);
        document.querySelectorAll(`[${PIN_ATTR}]`).forEach((el) => el.remove());
        this.dockRoot = null;
    }

    onProtyleEvent = (event) => {
        const protyle = event?.detail?.protyle;
        if (!protyle) return;
        this.currentRootId = protyle.block?.rootID || "";
        this.injectPinButton(protyle);
        this.renderDock();
    };

    onWsMain = (event) => {
        const cmd = event?.detail?.cmd;
        if (!["rename", "removeDoc", "moveDoc"].includes(cmd)) return;
        this.refreshItemMeta().then(() => {
            this.refreshAllPinButtons();
            this.renderDock();
        });
    };

    async loadItems() {
        const data = await this.loadData(STORAGE_FILE);
        if (Array.isArray(data?.items)) {
            this.items = data.items.filter((item) => item && item.id);
        } else {
            this.items = [];
        }
    }

    async saveItems() {
        await this.saveData(STORAGE_FILE, { items: this.items });
    }

    isPinned(id) {
        return this.items.some((item) => item.id === id);
    }

    async fetchDocMeta(id) {
        try {
            const res = await apiPost("/api/block/getBlockInfo", { id });
            if (res?.code === 0 && res.data) {
                return {
                    id,
                    title: res.data.rootTitle || res.data.title || id,
                    icon: res.data.rootIcon || "",
                };
            }
        } catch (e) {
            console.warn("[quick-access] getBlockInfo failed", id, e);
        }
        try {
            const res = await apiPost("/api/attr/getBlockAttrs", { id });
            if (res?.code === 0 && res.data) {
                return {
                    id,
                    title: res.data.title || id,
                    icon: res.data["title-img"] || res.data.icon || "",
                };
            }
        } catch (e) {
            console.warn("[quick-access] getBlockAttrs failed", id, e);
        }
        return { id, title: id, icon: "" };
    }

    async refreshItemMeta() {
        const next = [];
        for (const item of this.items) {
            const meta = await this.fetchDocMeta(item.id);
            // keep entry even if title falls back to id; remove only when block truly gone later on open
            next.push({
                id: item.id,
                title: meta.title || item.title || item.id,
                icon: meta.icon || item.icon || "",
            });
        }
        this.items = next;
        await this.saveItems();
    }

    getCurrentRootId() {
        if (this.currentRootId) return this.currentRootId;
        const editors = getAllEditor();
        for (const editor of editors) {
            const rootId = editor?.protyle?.block?.rootID;
            if (rootId && !editor.protyle.element?.classList?.contains("fn__none")) {
                return rootId;
            }
        }
        return editors[0]?.protyle?.block?.rootID || "";
    }

    async toggleCurrentDocument() {
        const id = this.getCurrentRootId();
        if (!id) {
            showMessage(this.i18n.emptyHint, 3000, "info");
            return;
        }
        await this.togglePin(id);
    }

    async togglePin(id) {
        if (!id) return;
        if (this.isPinned(id)) {
            this.items = this.items.filter((item) => item.id !== id);
            await this.saveItems();
            showMessage(this.i18n.unpinned, 2000, "info");
        } else {
            const meta = await this.fetchDocMeta(id);
            this.items.push(meta);
            await this.saveItems();
            showMessage(this.i18n.pinned, 2000, "info");
        }
        this.refreshAllPinButtons();
        this.renderDock();
    }

    async removeItem(id) {
        this.items = this.items.filter((item) => item.id !== id);
        await this.saveItems();
        this.refreshAllPinButtons();
        this.renderDock();
        showMessage(this.i18n.unpinned, 2000, "info");
    }

    async moveItem(id, delta) {
        const index = this.items.findIndex((item) => item.id === id);
        if (index < 0) return;
        const next = index + delta;
        if (next < 0 || next >= this.items.length) return;
        const copy = this.items.slice();
        const [item] = copy.splice(index, 1);
        copy.splice(next, 0, item);
        this.items = copy;
        await this.saveItems();
        this.renderDock();
    }

    openDoc(id) {
        try {
            openTab({
                app: this.app,
                doc: { id },
            });
        } catch (e) {
            console.error(e);
            showMessage(this.i18n.openFailed, 3000, "error");
        }
    }

    injectPinButton(protyle) {
        if (!protyle?.element) return;
        const breadcrumb = protyle.element.querySelector(".protyle-breadcrumb");
        if (!breadcrumb) return;

        let btn = breadcrumb.querySelector(`[${PIN_ATTR}]`);
        if (!btn) {
            btn = document.createElement("button");
            btn.className = "sqa-pin-btn b3-tooltips b3-tooltips__w";
            btn.setAttribute(PIN_ATTR, "1");
            btn.innerHTML = svgUse("iconSQALightning");
            btn.addEventListener("click", (event) => {
                event.preventDefault();
                event.stopPropagation();
                const rootId = protyle.block?.rootID;
                if (rootId) this.togglePin(rootId);
            });
            breadcrumb.appendChild(btn);
        }

        const rootId = protyle.block?.rootID || "";
        const active = !!rootId && this.isPinned(rootId);
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-label", active ? this.i18n.unpin : this.i18n.pin);
        btn.setAttribute("aria-pressed", active ? "true" : "false");
    }

    refreshAllPinButtons() {
        const editors = getAllEditor();
        editors.forEach((editor) => {
            if (editor?.protyle) this.injectPinButton(editor.protyle);
        });
    }

    mountDock(element) {
        this.dockRoot = element;
        element.classList.add("sqa-dock");
        this.renderDock();
    }

    renderDock() {
        if (!this.dockRoot) return;

        const header = `
            <div class="sqa-dock__header">
                <span class="sqa-dock__header-title">${this.escapeHtml(this.i18n.dockTitle)}</span>
                <button class="sqa-dock__refresh b3-tooltips b3-tooltips__w" aria-label="${this.escapeHtml(this.i18n.refresh)}" data-action="refresh">
                    ${svgUse("iconSQARefresh")}
                </button>
            </div>
        `;

        let body;
        if (!this.items.length) {
            body = `
                <div class="sqa-dock__empty">
                    <div class="sqa-dock__empty-icon">${svgUse("iconSQALightning")}</div>
                    <div class="sqa-dock__empty-title">${this.escapeHtml(this.i18n.empty)}</div>
                    <div class="sqa-dock__empty-hint">${this.escapeHtml(this.i18n.emptyHint)}</div>
                </div>
            `;
        } else {
            body = `<div class="sqa-dock__list">${this.items.map((item, index) => this.renderItem(item, index)).join("")}</div>`;
        }

        this.dockRoot.innerHTML = header + body;
        this.bindDockEvents();
    }

    renderItem(item, index) {
        const active = item.id === this.currentRootId ? " is-active" : "";
        const iconHtml = `<span class="sqa-item__icon">${this.renderIcon(item.icon, index)}</span>`;

        return `
            <div class="sqa-item${active}" draggable="true" data-id="${this.escapeAttr(item.id)}" data-index="${index}">
                ${iconHtml}
                <span class="sqa-item__title" title="${this.escapeAttr(item.title)}">${this.escapeHtml(item.title)}</span>
                <button class="sqa-item__remove b3-tooltips b3-tooltips__w" data-action="remove" aria-label="${this.escapeHtml(this.i18n.remove)}">
                    ${svgUse("iconSQAClose")}
                </button>
            </div>
        `;
    }

    renderIcon(icon, index = 0) {
        // SiYuan icon may be emoji, "1f4a1", or theme icon name
        if (!icon) {
            return DEFAULT_EMOJI[index % DEFAULT_EMOJI.length];
        }
        if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(icon) || (icon.length <= 4 && /[^\x00-\x7F]/.test(icon))) {
            return this.escapeHtml(icon);
        }
        if (/^[0-9a-fA-F-]{4,}$/.test(icon)) {
            try {
                const emoji = String.fromCodePoint(...icon.split("-").map((x) => parseInt(x, 16)));
                return this.escapeHtml(emoji);
            } catch (e) {
                return DEFAULT_EMOJI[index % DEFAULT_EMOJI.length];
            }
        }
        return this.escapeHtml(icon);
    }

    bindDockEvents() {
        if (!this.dockRoot) return;

        const refreshBtn = this.dockRoot.querySelector('[data-action="refresh"]');
        refreshBtn?.addEventListener("click", async (e) => {
            e.stopPropagation();
            await this.refreshItemMeta();
            this.refreshAllPinButtons();
            this.renderDock();
        });

        this.dockRoot.querySelectorAll(".sqa-item").forEach((el) => {
            const id = el.getAttribute("data-id");

            el.addEventListener("click", (e) => {
                if (e.target.closest("[data-action]")) return;
                this.openDoc(id);
            });

            el.querySelector('[data-action="remove"]')?.addEventListener("click", (e) => {
                e.stopPropagation();
                this.removeItem(id);
            });

            el.addEventListener("dragstart", (e) => {
                el.classList.add("is-dragging");
                e.dataTransfer?.setData("text/plain", id);
                e.dataTransfer.effectAllowed = "move";
            });
            el.addEventListener("dragend", () => {
                el.classList.remove("is-dragging");
                this.dockRoot?.querySelectorAll(".sqa-item.is-drag-over").forEach((n) => n.classList.remove("is-drag-over"));
            });
            el.addEventListener("dragover", (e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                el.classList.add("is-drag-over");
            });
            el.addEventListener("dragleave", () => el.classList.remove("is-drag-over"));
            el.addEventListener("drop", async (e) => {
                e.preventDefault();
                e.stopPropagation();
                el.classList.remove("is-drag-over");
                const fromId = e.dataTransfer?.getData("text/plain");
                const toId = id;
                if (!fromId || fromId === toId) return;
                const from = this.items.findIndex((x) => x.id === fromId);
                const to = this.items.findIndex((x) => x.id === toId);
                if (from < 0 || to < 0) return;
                const copy = this.items.slice();
                const [moved] = copy.splice(from, 1);
                copy.splice(to, 0, moved);
                this.items = copy;
                await this.saveItems();
                this.renderDock();
            });
        });
    }

    escapeHtml(text) {
        return String(text ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    escapeAttr(text) {
        return this.escapeHtml(text).replace(/'/g, "&#39;");
    }
};
