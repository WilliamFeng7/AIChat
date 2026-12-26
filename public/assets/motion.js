const preference = matchMedia("(prefers-reduced-motion: reduce)");
const active = new Map();

function canAnimate() {
  return !preference.matches && !document.hidden && typeof Element.prototype.animate === "function";
}

function play(element, frames, durationToken, id) {
  const styles = getComputedStyle(document.documentElement);
  const duration = Number.parseFloat(styles.getPropertyValue(durationToken));
  if (!Number.isFinite(duration) || duration <= 0) return;
  const animation = element.animate(frames, {
    id,
    duration,
    easing: styles.getPropertyValue("--ease-enter").trim(),
  });
  active.set(element, animation);
  const release = () => {
    if (active.get(element) === animation) active.delete(element);
  };
  animation.finished.then(release, release);
}

// Commit layout once, then move the existing elements from their last visible positions.
// Measuring before cancellation keeps a rapid reversal continuous.
export function moveLayout(elements, change) {
  const nodes = elements.filter(Boolean);
  const before = canAnimate() ? nodes.map((node) => node.getBoundingClientRect()) : [];
  nodes.forEach((node) => active.get(node)?.cancel());
  change();
  if (!before.length) return;
  const after = nodes.map((node) => node.getBoundingClientRect());
  nodes.forEach((node, index) => {
    const start = before[index],
      end = after[index];
    if (!start.width || !start.height || !end.width || !end.height) return;
    const x = start.left - end.left,
      y = start.top - end.top;
    if (Math.abs(x) < 1 && Math.abs(y) < 1) return;
    play(
      node,
      [{ transform: "translate(" + x + "px, " + y + "px)" }, { transform: "none" }],
      "--motion-layout",
      "chat-layout",
    );
  });
}

export function revealContent(element) {
  if (!element || !canAnimate()) return;
  const opacity = active.has(element) ? getComputedStyle(element).opacity : 0.48;
  active.get(element)?.cancel();
  play(element, [{ opacity }, { opacity: 1 }], "--motion-enter", "chat-reveal");
}

// Grow the drawing slot once. Slider input and subsequent text chunks reuse the mounted figure.
export function revealFigure(slot, previousHeight) {
  if (!slot.isConnected || !canAnimate()) return;
  const figure = slot.firstElementChild;
  if (!figure) return;
  const height = slot.offsetHeight;
  figure.classList.add("live-figure");
  if (previousHeight && Math.abs(height - previousHeight) > 4) {
    play(
      slot,
      [
        { height: previousHeight + "px", overflow: "clip" },
        { height: height + "px", overflow: "clip" },
      ],
      "--motion-panel",
      "figure-arrive",
    );
  }
  figure.addEventListener("animationend", () => figure.classList.remove("live-figure"), { once: true });
}

preference.addEventListener("change", () => {
  if (preference.matches) for (const animation of active.values()) animation.cancel();
});
