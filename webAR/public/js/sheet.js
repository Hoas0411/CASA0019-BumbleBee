// Phone layout (<= 768 px wide): the charts panel becomes a bottom sheet with three resting heights.
//   peek  - a summary strip (score, status, four weather values); always visible, the model keeps almost the whole screen
//   half  - tabs and cards, with the model still visible above it
//   full  - for reading the 24 h / 7 d charts
// Drag the grip (or tap it) to move between them. The sheet height is written to the CSS variable --sheet-h, which the timeline dock
// follows, and to the ViewportController, which keeps the 3D model centred in the part of the screen the sheet leaves free.
// On wider screens nothing here is active and the side drawer works as before.

const PEEK_BASE = 108;          // px: handle + summary row + chips (the home-bar safe area is added)
const HALF = 0.5, FULL = 0.88;  // fractions of the window height
const SNAP_MS = 300;
const TAP_PX = 6, TAP_MS = 350;
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export class BottomSheet {
  constructor({ hudRoot, grip, viewport, dock }) {
    this.hudRoot = hudRoot;
    this.grip = grip;
    this.viewport = viewport;
    this.dock = dock;
    this.mq = window.matchMedia("(max-width: 768px)");
    this.state = "peek";
    this.h = 0;
    this.anim = null;
    this.drag = null;

    // measures env(safe-area-inset-bottom) (iPhone home bar) in px
    this.probe = document.createElement("div");
    this.probe.style.cssText = "position:fixed;left:0;bottom:0;width:0;height:0;visibility:hidden;padding-bottom:env(safe-area-inset-bottom,0px)";
    document.body.appendChild(this.probe);

    grip.addEventListener("pointerdown", (e) => this._down(e));
    grip.addEventListener("pointermove", (e) => this._move(e));
    grip.addEventListener("pointerup", (e) => this._up(e));
    grip.addEventListener("pointercancel", (e) => this._up(e, true));
    grip.addEventListener("keydown", (e) => this._key(e));
    this.mq.addEventListener?.("change", () => this.sync(false));
    window.addEventListener("resize", () => this.sync(false));
    viewport.attachSheet(this);
    this.sync(false);
  }

  get active() { return this.mq.matches; }

  heights() {
    const H = window.innerHeight;
    const safe = parseFloat(getComputedStyle(this.probe).paddingBottom) || 0;
    return { peek: Math.round(PEEK_BASE + safe), half: Math.round(H * HALF), full: Math.round(H * FULL) };
  }

  /** Re-apply the layout for the current breakpoint (called at start, on resize and on rotation). */
  sync(animate = false) {
    if (!this.active) {
      this._cancel();
      const root = this.hudRoot;
      root.style.removeProperty("--sheet-h");
      root.style.removeProperty("--dock-o");
      root.removeAttribute("data-sheet");
      root.classList.remove("dock-off", "sheet-dragging");
      this.grip.setAttribute("aria-expanded", String(this.viewport.isOpen));
      this.viewport.progress = this.viewport.isOpen ? 1 : 0;     // back to the side drawer
      this.viewport.setSheet(0, 0);
      return;
    }
    this.hudRoot.dataset.sheet = this.state;
    this.hudRoot.classList.toggle("panel-open", this.state !== "peek");
    this.viewport.isOpen = this.state !== "peek";
    const target = this.heights()[this.state];
    if (animate) this._animateTo(target); else { this._cancel(); this._apply(target); }
  }

  setState(name, animate = true) {
    if (!this.active || !["peek", "half", "full"].includes(name)) return;
    this.state = name;
    this.hudRoot.dataset.sheet = name;
    this.hudRoot.classList.toggle("panel-open", name !== "peek");
    this.viewport.isOpen = name !== "peek";
    this.grip.setAttribute("aria-expanded", String(name !== "peek"));
    const target = this.heights()[name];
    if (animate) this._animateTo(target); else { this._cancel(); this._apply(target); }
  }

  /** open() / close() are what the old side-drawer buttons mean on a phone. */
  open() { if (this.state === "peek") this.setState("half"); }
  close() { this.setState("peek"); }

  _apply(h) {
    this.h = h;
    const hs = this.heights();
    // the timeline dock sits right above the sheet; it fades out as the sheet grows past half height, so it never crowds the top of the screen
    const o = clamp(1 - (h - hs.half) / ((hs.full - hs.half) * 0.45), 0, 1);
    const root = this.hudRoot;
    root.style.setProperty("--sheet-h", `${h}px`);
    root.style.setProperty("--dock-o", o.toFixed(2));
    root.classList.toggle("dock-off", o < 0.3);
    const dockPx = o > 0.3 && this.dock ? this.dock.offsetHeight + 10 : 0;
    this.viewport.setSheet(h, dockPx);
  }

  _animateTo(target) {
    this._cancel();
    const from = this.h, start = performance.now();
    if (Math.abs(from - target) < 1) { this._apply(target); return; }
    const step = (now) => {
      const t = Math.min(1, (now - start) / SNAP_MS);
      this._apply(from + (target - from) * easeOutCubic(t));
      this.anim = t < 1 ? requestAnimationFrame(step) : null;
    };
    this.anim = requestAnimationFrame(step);
  }

  _cancel() { if (this.anim) cancelAnimationFrame(this.anim); this.anim = null; }

  _down(e) {
    if (!this.active || (e.pointerType === "mouse" && e.button !== 0)) return;
    this._cancel();
    this.grip.setPointerCapture?.(e.pointerId);
    this.drag = { id: e.pointerId, y0: e.clientY, h0: this.h, t0: performance.now(), y: e.clientY, t: performance.now(), v: 0, moved: false };
  }

  _move(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    const dy = d.y0 - e.clientY;                         // up = taller
    if (!d.moved && Math.abs(dy) > TAP_PX) { d.moved = true; this.hudRoot.classList.add("sheet-dragging"); }
    if (!d.moved) return;
    const now = performance.now(), dt = now - d.t;
    if (dt > 0) d.v = 0.6 * d.v + 0.4 * ((d.y - e.clientY) / dt);     // px/ms, up positive, smoothed
    d.y = e.clientY; d.t = now;
    const hs = this.heights();
    this._apply(clamp(d.h0 + dy, hs.peek * 0.92, hs.full));
  }

  _up(e, cancelled = false) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    this.hudRoot.classList.remove("sheet-dragging");
    this.grip.releasePointerCapture?.(e.pointerId);
    const hs = this.heights();
    if (!d.moved) {                                      // a tap: closed -> half, open -> closed
      if (!cancelled) this.setState(this.state === "peek" ? "half" : "peek");
      return;
    }
    // flick: aim a little past where the finger left it; otherwise the nearest resting height
    const aim = this.h + d.v * 220;
    let best = "peek", bestD = Infinity;
    for (const name of ["peek", "half", "full"]) {
      const dist = Math.abs(hs[name] - aim);
      if (dist < bestD) { bestD = dist; best = name; }
    }
    this.setState(best);
  }

  _key(e) {
    if (!this.active) return;
    const order = ["peek", "half", "full"], i = order.indexOf(this.state);
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this.setState(this.state === "peek" ? "half" : "peek"); }
    else if (e.key === "ArrowUp") { e.preventDefault(); this.setState(order[Math.min(2, i + 1)]); }
    else if (e.key === "ArrowDown" || e.key === "Escape") { e.preventDefault(); this.setState(order[Math.max(0, i - 1)]); }
  }
}
