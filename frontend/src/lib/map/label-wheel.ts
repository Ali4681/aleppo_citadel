/** Keep place labels clickable while their wheel gestures reach the map controls. */
export function forwardLabelWheel(labels: HTMLElement, canvas: HTMLCanvasElement): () => void {
  const onWheel = (event: WheelEvent) => {
    if (!(event.target instanceof Element) || !event.target.closest('.map-label') || !canvas.isConnected) return;
    // Includes Ctrl+wheel / trackpad pinch: prevent browser page zoom here.
    event.preventDefault();
    event.stopPropagation();
    canvas.dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: event.clientX,
        clientY: event.clientY,
        screenX: event.screenX,
        screenY: event.screenY,
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        deltaZ: event.deltaZ,
        deltaMode: event.deltaMode,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
      }),
    );
  };
  labels.addEventListener('wheel', onWheel, { passive: false });
  return () => labels.removeEventListener('wheel', onWheel);
}
