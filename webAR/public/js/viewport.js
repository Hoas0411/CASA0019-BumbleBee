// camera offsets & zoom whenever the left charts opens or closes

const ANIM_MS = 380;
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

export class ViewportController {
  constructor(hudRootEl, sidePanelEl) {
    this.hudRoot = hudRootEl;
    this.sidePanel = sidePanelEl;
    this.isOpen = hudRootEl.classList.contains("panel-open");
    this.progress = this.isOpen ? 1 : 0; // 0 = closed (dead center), 1 = open (shifted right & zoomed out)
    this.rafId = null;
    this.sheet = null;                       // BottomSheet (phones), see sheet.js
    this.sheetPx = 0;                        // phones: height of the bottom sheet, plus the timeline dock above it, in px
    this.current = this._computeState(this.progress);

    window.addEventListener("resize", () => this._emit(this.progress));
  }

  attachSheet(sheet) { this.sheet = sheet; }

  /** Phones: the sheet reports how much of the bottom of the screen it (and the timeline dock) covers. */
  setSheet(sheetPx, dockPx = 0) {
    this.sheetPx = sheetPx + dockPx;
    this._emit(this.progress);
  }

  toggle(forceState) {
    const next = typeof forceState === "boolean" ? forceState : !this.isOpen;
    if (this.sheet?.active) { next ? this.sheet.open() : this.sheet.close(); return; }
    if (next === this.isOpen) return;

    this.isOpen = next;
    this.hudRoot.classList.toggle("panel-open", this.isOpen);

    const startVal = this.progress;
    const endVal = this.isOpen ? 1 : 0;
    const startTime = performance.now();

    if (this.rafId) cancelAnimationFrame(this.rafId);

    const step = (now) => {
      const t = Math.min(1, (now - startTime) / ANIM_MS);
      this.progress = startVal + (endVal - startVal) * easeOutCubic(t);
      this._emit(this.progress);
      if (t < 1) {
        this.rafId = requestAnimationFrame(step);
      } else {
        this.rafId = null;
      }
    };

    this.rafId = requestAnimationFrame(step);
  }

  _computeState(p) {
    const fullW = window.innerWidth;
    const fullH = window.innerHeight;
    const isMobile = window.matchMedia("(max-width: 768px)").matches;      // the same breakpoint as the CSS

    const panelW = isMobile ? 0 : (this.sidePanel?.offsetWidth || 344) * p;
    // phones: keep the model in the strip the sheet leaves free, but never squeeze it into less than ~38% of the screen
    const panelH = isMobile ? Math.min(this.sheetPx, fullH * 0.62) : 0;

    const safeW = Math.max(120, fullW - panelW);
    const safeH = Math.max(120, fullH - panelH);

    const centerShiftPxX = panelW / 2;
    const centerShiftPxY = -panelH / 2;

    const widthRatio = safeW / fullW;
    const heightRatio = safeH / fullH;
    const recommendedZoom = isMobile
      ? Math.max(0.76, Math.min(1.0, heightRatio * 1.15))
      : Math.max(0.80, Math.min(1.0, 0.35 + widthRatio * 0.65));

    return {
      panelOpen: this.isOpen,
      progress: isMobile ? Math.min(1, panelH / (fullH * 0.5)) : p,
      isMobile,
      fullWidth: fullW,
      fullHeight: fullH,
      safeRect: { x: panelW, y: 0, width: safeW, height: safeH },
      centerShiftPxX,
      centerShiftPxY,
      recommendedZoom,
    };
  }

  _emit(p) {
    this.current = this._computeState(p);
    window.dispatchEvent(new CustomEvent("pollinator:viewport", { detail: this.current }));
  }
}

export function applyViewportToThreeCamera(camera, vp) {
  if (!camera || !vp) return;
  const { fullWidth, fullHeight, centerShiftPxX, centerShiftPxY, recommendedZoom } = vp;

  if (Math.abs(centerShiftPxX) < 0.5 && Math.abs(centerShiftPxY) < 0.5) {
    camera.clearViewOffset();
  } else {
    camera.setViewOffset(
      fullWidth,
      fullHeight,
      -centerShiftPxX,
      -centerShiftPxY,
      fullWidth,
      fullHeight
    );
  }

  camera.zoom = recommendedZoom;
  camera.updateProjectionMatrix();
}

export function applyViewportToStageGroup(group, vp, maxWorldShiftX = 1.1) {
  if (!group || !vp) return;
  group.position.x = vp.isMobile ? 0 : vp.progress * maxWorldShiftX;
  group.position.y = vp.isMobile ? vp.progress * 0.45 : 0;
  group.scale.setScalar(vp.recommendedZoom);
}